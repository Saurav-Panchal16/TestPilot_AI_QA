#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { config } from './config.js';
import { runSuite } from './runner.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    suite: { type: 'string', short: 's' },
    url: { type: 'string', short: 'u' },
    headed: { type: 'boolean' },
    'max-steps': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help || (!values.suite && !positionals.length)) {
  console.log(`
TestPilot AI — describe a test in plain English, get a Playwright run and a bug report.

Usage:
  node src/cli.js "Open SauceDemo, log in, add a product to the cart, and verify the checkout process"
  node src/cli.js --url https://example.com "Check that the contact form shows an error for an invalid email"
  node src/cli.js --suite tests/saucedemo.json

Options:
  -s, --suite <file>     JSON file: [{ "instruction": "...", "url": "optional" }]
  -u, --url <url>        start URL (otherwise the AI works it out from the instruction)
      --headed           show the browser window
      --max-steps <n>    action budget per test (default ${config.agent.maxSteps})
`);
  process.exit(0);
}

if (values.headed) config.browser.headless = false;
if (values['max-steps']) config.agent.maxSteps = Number(values['max-steps']);

const tests = values.suite
  ? JSON.parse(fs.readFileSync(values.suite, 'utf8')).map((t) => (typeof t === 'string' ? { instruction: t } : t))
  : [{ instruction: positionals.join(' '), url: values.url }];

const icon = { passed: '✅', failed: '❌', error: '⚠️ ' };

const { reportPath, results } = await runSuite(tests, {
  onEvent(e) {
    if (e.type === 'test-start') console.log(`\n▶ [${e.index}/${e.total}] ${e.instruction}`);
    if (e.type === 'status') console.log(`  … ${e.message}`);
    if (e.type === 'plan') console.log(`  📋 ${e.plan.title} → ${e.plan.startUrl}\n     expects: ${e.plan.expectedResults.join(' | ')}`);
    if (e.type === 'step') {
      const s = e.step;
      const mark = s.status === 'passed' ? '✓' : s.status === 'failed' ? '✗' : '!';
      console.log(`  ${mark} ${String(s.n).padStart(2)} ${s.action.padEnd(22)} ${s.detail}${s.error ? `  — ${s.error}` : ''}`);
    }
    if (e.type === 'done') {
      const r = e.result;
      console.log(`  ${icon[r.status]} ${r.status.toUpperCase()}: ${r.reason}`);
      if (r.bugReport?.title) console.log(`  🐞 ${r.bugReport.title} [${r.bugReport.severity}/${r.bugReport.classification}]`);
    }
  },
});

const passed = results.filter((r) => r.status === 'passed').length;
console.log(`\n${passed}/${results.length} passed · report: ${reportPath}`);
process.exit(passed === results.length ? 0 : 1);
