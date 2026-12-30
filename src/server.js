import { randomUUID } from 'node:crypto';
import { headers, caseRow } from './workbook.js';
import { generateSuite, categories, coverageGaps } from './coverage.js';
import { formats } from './replay.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { runSuite } from './runner.js';
import { handleJira, jiraConfig } from './jira.js';

const jira = jiraConfig(process.env);

const PORT = Number(process.env.PORT || 4321);
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const clients = new Set();
let running = false;
let generating = false;
let preview;

const types = { '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css' };

function broadcast(event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(data);
}

function serveFile(res, file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/api/jira') return handleJira(req, res, jira, PORT);

  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ type: 'hello', running })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/categories') {
    return res.end(JSON.stringify(categories));
  }

  if (req.method === 'POST' && ['/api/run', '/api/generate'].includes(url.pathname)) {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json' && url.pathname === '/api/generate')
      return res.writeHead(415).end(JSON.stringify({ error: 'Expected JSON' }));
    if (running) return res.writeHead(409).end(JSON.stringify({ error: 'A run is already in progress' }));
    req.setEncoding('utf8');
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      if (running || generating) return res.writeHead(409).end(JSON.stringify({ error: 'A request is already in progress' }));
      let tests, scriptLanguage;
      try {
        const { instructions, url: startUrl, scriptLanguage: language = 'javascript', coverage, previewId, selected } = JSON.parse(body || '{}');
        if (url.pathname === '/api/generate') {
          generating = true;
          try {
            const cases = await generateSuite(String(instructions || '').trim(), startUrl, coverage,
              message => broadcast({ type: 'status', message }));
            preview = { id: randomUUID(), cases };
            const groups = [...new Set(cases.map(t => t.plan.feature))].map(feature => {
              const plans = cases.filter(t => t.plan.feature === feature).map(t => t.plan);
              return { feature, count: plans.length, gaps: coverageGaps(plans, coverage) };
            });
            const rows = cases.map(({ instruction, plan }, i) => caseRow({
              instruction, plan, title: plan.title, validations: [],
              status: plan.blockedReason ? 'blocked' : 'pending', reason: plan.blockedReason,
            }, i));
            res.end(JSON.stringify({ ...preview, headers, rows, groups }));
            return;
          } finally { generating = false; }
        }
        if (typeof language !== 'string' || !Object.hasOwn(formats, language)) throw new Error('Unsupported script language');
        scriptLanguage = language;
        if (previewId) {
          if (previewId !== preview?.id) throw Error('Preview expired. Generate the cases again.');
          if (!Array.isArray(selected)) throw Error('Select tests first.');
          tests = preview.cases.map(t => ({ ...t, skipped: !selected.includes(t.caseId) }));
          if (!tests.some(t => !t.skipped && !t.plan.blockedReason)) throw Error('Select a runnable case.');
        } else {
          tests = String(instructions || '').split('\n').map(s => s.trim()).filter(Boolean)
            .map(instruction => ({ instruction, url: startUrl || undefined }));
        }
        if (!tests.length) throw new Error('Write at least one instruction');
      } catch (e) {
        return res.writeHead(400).end(JSON.stringify({ error: e.message }));
      }
      res.writeHead(202, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, count: tests.length }));
      running = true;
      try {
        const { runDir } = await runSuite(tests, { onEvent: broadcast, scriptLanguage });
        broadcast({ type: 'run-complete', report: `/reports/${path.basename(runDir)}/report.html` });
      } catch (e) {
        broadcast({ type: 'run-error', message: e.message });
      } finally {
        running = false;
      }
    });
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/reports/')) {
    const file = path.normalize(path.join(config.reportsDir, decodeURIComponent(url.pathname.slice('/reports/'.length))));
    if (!file.startsWith(config.reportsDir)) return res.writeHead(403).end();
    return serveFile(res, file);
  }

  if (req.method === 'GET') {
    const file = path.normalize(path.join(publicDir, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(publicDir)) return res.writeHead(403).end();
    return serveFile(res, file);
  }

  res.writeHead(405).end();
});

server.on('error', async (error) => {
  if (error.code !== 'EADDRINUSE') throw error;

  const url = `http://localhost:${PORT}`;
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    const index = await fs.promises.readFile(path.join(publicDir, 'index.html'), 'utf8');
    if (response.ok && await response.text() === index) {
      console.log(`TestPilot AI is already running at ${url}`);
      return;
    }
  } catch {
    // The listener may not be an HTTP server.
  }
  console.error(`Port ${PORT} is busy. Could not verify TestPilot AI at ${url}. Set PORT to a free port and retry.`);
  process.exitCode = 1;
});

server.listen(PORT, () => console.log(`TestPilot AI UI → http://localhost:${PORT}`));
