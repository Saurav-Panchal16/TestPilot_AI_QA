import { caseRow } from './workbook.js';
import { formats } from './replay.js';
import fs from 'node:fs';
import path from 'node:path';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ms = (n) => (n >= 60000 ? `${(n / 60000).toFixed(1)} min` : `${(n / 1000).toFixed(1)} s`);

/** Writes summary.json + report.html for one run (one or more tests). Returns the HTML path. */
export function writeRunReport(runDir, results) {
  const summary = {
    generatedAt: new Date().toISOString(),
    total: results.length,
    passed: results.filter((r) => r.status === 'passed').length,
    failed: results.filter((r) => r.status === 'failed').length,
    blocked: results.filter(r => r.status === 'blocked').length,
    skipped: results.filter(r => r.status === 'skipped').length,
    features: [...new Set(results.map(r => r.plan?.feature).filter(Boolean))].map(feature => ({
      feature, count: results.filter(r => r.plan?.feature === feature).length,
    })),
    coverage: [...new Set(results.map(r => r.plan?.category).filter(Boolean))].map(category => ({
      category, count: results.filter(r => r.plan?.category === category).length,
    })),
    errors: results.filter((r) => r.status === 'error').length,
    durationMs: results.reduce((a, r) => a + (r.durationMs || 0), 0),
    tests: results.map((r) => ({ id: r.id, feature: r.plan?.feature, category: r.plan?.category, title: r.title, status: r.status, reason: r.reason, durationMs: r.durationMs, bugTitle: r.bugReport?.title || null })),
  };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));
  const file = path.join(runDir, 'report.html');
  fs.writeFileSync(file, html(summary, results));
  return file;
}

function badge(status) {
  return `<span class="badge ${esc(status)}">${esc(status)}</span>`;
}

function testCase(r, index) {
  const [id, ...cells] = caseRow(r, index);
  return '<tr><td><a href="#' + esc(r.id) + '">' + id + '</a></td>' +
    cells.map(cell => '<td>' + esc(cell) + '</td>').join('') + '</tr>';
}

function testSection(r) {
  const base = esc(r.id);
  if (['blocked','skipped'].includes(r.status)) return `<section class="test" id="${base}"><h3>${esc(r.title)}</h3>${badge(r.status)} <span>${esc(r.reason)}</span></section>`;
  const steps = r.steps.map((s) => `
      <tr class="${esc(s.status)}">
        <td>${s.n}</td>
        <td><code>${esc(s.action)}</code></td>
        <td>${esc(s.detail)}${s.error ? `<div class="err">${esc(s.error)}</div>` : ''}${s.thought ? `<div class="thought">🧠 ${esc(s.thought)}</div>` : ''}</td>
        <td>${badge(s.status)}</td>
        <td>${s.screenshot ? `<a href="${base}/${esc(s.screenshot)}" target="_blank"><img src="${base}/${esc(s.screenshot)}" alt="screenshot"></a>` : ''}</td>
      </tr>`).join('');

  const validations = r.validations.length
    ? r.validations.map((v) => `<li class="${esc(v.status)}">${v.status === 'passed' ? '✔' : '✘'} ${esc(v.description)}${v.status === 'failed' ? ` <span class="muted">— actual: ${esc(v.actual)}</span>` : ''}</li>`).join('')
    : '<li class="muted">No validations recorded</li>';

  const b = r.bugReport;
  const bug = b && !b.error ? `
    <div class="bug">
      <h4>🐞 AI bug report</h4>
      <p class="bug-title">${esc(b.title)}</p>
      <p><span class="chip">${esc(b.classification)}</span><span class="chip sev-${esc(b.severity)}">${esc(b.severity)}</span><span class="chip">${esc(b.priority)}</span></p>
      <p>${esc(b.summary)}</p>
      <div class="cols">
        <div><h5>Steps to reproduce</h5><ol>${(b.stepsToReproduce || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>
        <div><h5>Expected</h5><p>${esc(b.expectedResult)}</p><h5>Actual</h5><p>${esc(b.actualResult)}</p></div>
      </div>
      ${b.evidence?.length ? `<h5>Evidence</h5><ul>${b.evidence.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${b.possibleCause ? `<h5>Possible cause</h5><p>${esc(b.possibleCause)}</p>` : ''}
      ${b.suggestedFix ? `<h5>Suggested next step</h5><p>${esc(b.suggestedFix)}</p>` : ''}
      ${b.screenshot ? `<a href="${base}/${esc(b.screenshot)}" target="_blank"><img class="bigshot" src="${base}/${esc(b.screenshot)}" alt="failure screenshot"></a>` : ''}
    </div>` : b?.error ? `<div class="bug"><h4>🐞 Bug report</h4><p class="err">Could not generate: ${esc(b.error)}</p></div>` : '';

  const logs = (r.consoleErrors.length || r.networkFailures.length) ? `
    <details><summary>Console & network (${r.consoleErrors.length + r.networkFailures.length})</summary>
      <pre>${esc([...r.consoleErrors.map((x) => `console: ${x}`), ...r.networkFailures.map((x) => `network: ${x}`)].join('\n'))}</pre>
    </details>` : '';

  return `
  <section class="test ${esc(r.status)}" id="${base}">
    <header>
      <div><h3>${esc(r.title)}</h3><p class="muted">“${esc(r.instruction)}”</p></div>
      <div class="right">${badge(r.status)}<div class="muted">${ms(r.durationMs)} · ${r.steps.length} steps</div></div>
    </header>
    <p class="reason">${esc(r.reason)}</p>
    <div class="cols">
      <div><h5>Understood as</h5><p>${esc(r.plan?.objective)}</p><ol>${(r.plan?.steps || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>
      <div><h5>Validations</h5><ul class="checks">${validations}</ul></div>
    </div>
    ${bug}
    <details ${r.status !== 'passed' ? 'open' : ''}><summary>Execution log</summary>
      <table><thead><tr><th>#</th><th>Action</th><th>Detail</th><th>Result</th><th>Screenshot</th></tr></thead><tbody>${steps}</tbody></table>
    </details>
    ${logs}
    ${r.scriptFile ? `<p><a download href="${base}/${esc(r.scriptFile)}">Download ${formats[r.scriptLanguage].name} script (${esc(r.scriptFile)})</a></p>` : ""}
    <details><summary>Replayable Playwright test</summary><pre>${esc(r.playwrightSpec)}</pre></details>
  </section>`;
}

function html(summary, results) {
  const attempted = summary.total - summary.blocked - summary.skipped;
  const rate = attempted ? Math.round((summary.passed / attempted) * 100) : 0;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>TestPilot AI Report · ${summary.passed}/${summary.total} passed</title>
<style>
  :root { --bg:#0f1115; --card:#171a21; --line:#262b36; --text:#e6e8ee; --muted:#8b93a7; --pass:#22c55e; --fail:#ef4444; --err:#f59e0b; --accent:#60a5fa; }
  * { box-sizing:border-box } body { margin:0; font:14px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text) }
  main { max-width:1100px; margin:0 auto; padding:32px 20px 80px }
  h1 { font-size:22px; margin:0 0 4px } h3 { margin:0 0 2px; font-size:17px } h4 { margin:0 0 8px } h5 { margin:14px 0 6px; font-size:12px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted) }
  .muted { color:var(--muted) } code { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:12px }
  .stats { display:grid; grid-template-columns:repeat(7,1fr); gap:12px; margin:22px 0 28px }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px 16px } .stat b { display:block; font-size:24px }
  .stat.p b { color:var(--pass) } .stat.f b { color:var(--fail) } .stat.e b { color:var(--err) }
  .bar { height:6px; background:var(--line); border-radius:3px; overflow:hidden; margin-top:8px } .bar i { display:block; height:100%; background:var(--pass) }
  .test { background:var(--card); border:1px solid var(--line); border-left:4px solid var(--line); border-radius:10px; padding:18px 20px; margin-bottom:18px }
  .test.passed { border-left-color:var(--pass) } .test.failed { border-left-color:var(--fail) } .test.error { border-left-color:var(--err) }
  .test header { display:flex; justify-content:space-between; gap:16px } .right { text-align:right; white-space:nowrap }
  .reason { margin:10px 0 0; font-weight:500 }
  .badge { display:inline-block; padding:2px 9px; border-radius:999px; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.04em }
  .badge.passed { background:#14532d; color:#86efac } .badge.failed { background:#7f1d1d; color:#fecaca } .badge.error { background:#78350f; color:#fde68a }
  .cols { display:grid; grid-template-columns:1fr 1fr; gap:24px } ol,ul { margin:0; padding-left:20px }
  .checks { list-style:none; padding:0 } .checks li.passed { color:#86efac } .checks li.failed { color:#fca5a5 }
  .bug { margin-top:16px; background:#1f1416; border:1px solid #4c1d1d; border-radius:8px; padding:14px 16px }
  .bug-title { font-size:15px; font-weight:600; margin:0 0 6px }
  .chip { display:inline-block; margin-right:6px; padding:1px 8px; border:1px solid var(--line); border-radius:6px; font-size:12px; color:var(--muted) }
  .chip.sev-critical,.chip.sev-major { border-color:var(--fail); color:#fca5a5 }
  details { margin-top:14px } summary { cursor:pointer; color:var(--accent) }
  table { width:100%; border-collapse:collapse; margin-top:10px } th,td { text-align:left; padding:8px; border-top:1px solid var(--line); vertical-align:top }
  th { font-size:12px; color:var(--muted); font-weight:500 } tr.failed td, tr.error td { background:#1f1416 }
  td img { width:120px; border-radius:4px; border:1px solid var(--line) } .bigshot { max-width:100%; margin-top:12px; border-radius:6px; border:1px solid var(--line) }
  .err { color:#fca5a5; font-size:12px; margin-top:4px } .thought { color:var(--muted); font-size:12px; margin-top:4px }
  pre { background:#0b0d11; border:1px solid var(--line); border-radius:6px; padding:12px; overflow:auto; font-size:12px }
  @media (max-width:720px) { .stats { grid-template-columns:repeat(2,1fr) } .cols { grid-template-columns:1fr } }
  #test-cases { display:none; overflow-wrap:anywhere }
  #test-cases:target { display:block }
  #test-cases:target ~ #results { display:none }
  main:has(#test-cases:target) { max-width:none }
  .case-grid { overflow:auto }
  .case-grid table { min-width:1180px; table-layout:fixed; background:white; color:#111; font:13px/1.5 Arial,sans-serif }
  .case-grid :is(th,td) { border:1px solid #222; padding:8px 10px }
  .case-grid td { white-space:pre-line }
  .case-grid th { background:#c9daf8; color:#111; font-weight:bold; vertical-align:middle }
  .case-grid :is(th,td):first-child { width:72px; text-align:center }
  .case-grid th:nth-child(5) { width:18% }
  .case-grid a { color:#164e99 }
</style></head>
<body><main>
  <h1>TestPilot AI · Test Report</h1>
  <div class="muted">Generated ${esc(new Date(summary.generatedAt).toLocaleString())}</div>
  <div class="stats">
    <div class="stat"><span class="muted">Total</span><b>${summary.total}</b></div>
    <div class="stat p"><span class="muted">Passed</span><b>${summary.passed}</b></div>
    <div class="stat f"><span class="muted">Failed</span><b>${summary.failed}</b></div>
    <div class="stat"><span class="muted">Skipped</span><b>${summary.skipped}</b></div>
    <div class="stat"><span class="muted">Blocked</span><b>${summary.blocked}</b></div>
    <div class="stat e"><span class="muted">Errors</span><b>${summary.errors}</b></div>
    <div class="stat"><span class="muted">Pass rate (attempted)</span><b>${rate}%</b><div class="bar"><i style="width:${rate}%"></i></div></div>
  </div>
  <p>${summary.coverage.map(c => esc(c.category) + ' (' + c.count + ')').join(' &middot; ')}</p>
  <a download href="test-cases.xlsx">Download Excel</a>
  <div id="test-cases">
    <a href="#">← Full report</a>
    <h2>Test cases</h2>
    <p>${summary.features.map(f => esc(f.feature) + ' (' + f.count + ')').join(' &middot; ')}</p><a download href="test-cases.xlsx">Download Excel</a>
    <div class="case-grid">
      <table aria-label="Test cases">
        <thead><tr>
          <th>Test case ID</th><th>Test Scenario</th><th>Test Cases Title</th><th>Pre requisites</th>
          <th>Test Steps</th><th>Test Data</th><th>Expected Results</th><th>Actual Results</th>
        </tr></thead>
        <tbody>${results.map(testCase).join('\n')}</tbody>
      </table>
    </div>
  </div>
  <div id="results">
    <a href="#test-cases">View test cases →</a>
    ${results.map(testSection).join('\n')}
  </div>
</main></body></html>`;
}
