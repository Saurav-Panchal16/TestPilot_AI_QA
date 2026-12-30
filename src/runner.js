import { writeWorkbook } from './workbook.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { runTest } from './agent.js';
import { writeRunReport } from './reporter.js';

/**
 * Runs tests one after another and writes one combined report.
 * @param {{instruction:string, url?:string, plan?:object, skipped?:boolean}[]} tests
 */
export async function runSuite(tests, { scriptLanguage, onEvent = () => {} } = {}) {
  const runDir = path.join(config.reportsDir, `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(runDir, { recursive: true });
  const results = [];

  for (const [i, t] of tests.entries()) {
    let reason = t.plan?.blockedReason || (t.skipped ? 'Not selected' : '');
    if (!reason) {
      try {
        onEvent({ type: 'test-start', index: i + 1, total: tests.length, instruction: t.plan?.title || t.instruction });
        results.push(await runTest(t.instruction, { plan: t.plan, url: t.url, scriptLanguage, runDir, index: i + 1, onEvent }));
        continue;
      } catch (err) {
        reason = err.message.split('\n')[0];
      }
    }
    const id = `${String(i + 1).padStart(2, '0')}-details`;
    const result = {
      id, title: t.plan?.title || t.instruction.slice(0, 60), instruction: t.instruction, plan: t.plan || null,
      status: t.plan?.blockedReason ? 'blocked' : t.skipped ? 'skipped' : 'error',
      reason, durationMs: 0, steps: [], validations: [],
      consoleErrors: [], networkFailures: [], screenshots: [], bugReport: null, playwrightSpec: '',
    };
    fs.mkdirSync(path.join(runDir, id), { recursive: true });
    fs.writeFileSync(path.join(runDir, id, 'result.json'), JSON.stringify(result, null, 2));
    results.push(result);
    onEvent({ type: 'done', result });
  }

  await writeWorkbook(runDir, results);
  const reportPath = writeRunReport(runDir, results);
  return { runDir, reportPath, results };
}
