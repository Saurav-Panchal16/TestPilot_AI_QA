import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
// Offline self-test: real browser + real agent loop + real reports, with a scripted stand-in for the LLM.
// Run: npm run selftest   (no API key or internet needed)
import { startMockSite } from './mock-site.js';
import { setLLMOverride } from '../src/llm.js';
import { runSuite } from '../src/runner.js';

const { server, url } = await startMockSite();

// Each script is the sequence of decisions a model would make. {dt} is resolved to the element's [id].
const scripts = {
  checkout: [
    { action: 'fill', dt: 'username', value: 'standard_user' },
    { action: 'fill', dt: 'password', value: 'secret_sauce' },
    { action: 'click', dt: 'login-button' },
    { action: 'assert_url_contains', expected: '/inventory' },
    { action: 'click', dt: 'add-to-cart-backpack' },
    { action: 'assert_element_text', dt: 'shopping-cart-badge', expected: '1' },
    { action: 'click', dt: 'shopping-cart-link' },
    { action: 'click', dt: 'checkout' },
    { action: 'fill', dt: 'firstName', value: 'Test' },
    { action: 'fill', dt: 'lastName', value: 'User' },
    { action: 'fill', dt: 'postalCode', value: '122001' },
    { action: 'click', dt: 'continue' },
    { action: 'click', dt: 'finish' },
    { action: 'assert_text_visible', expected: 'Thank you for your order' },
    { action: 'finish', status: 'passed', summary: 'Checkout completed and confirmation shown' },
  ],
  locked: [
    { action: 'fill', dt: 'username', value: 'locked_out_user' },
    { action: 'fill', dt: 'password', value: 'secret_sauce' },
    { action: 'click', dt: 'login-button' },
    { action: 'assert_text_visible', expected: 'locked out' },
    { action: 'assert_url_contains', expected: 'localhost' },
    { action: 'finish', status: 'passed', summary: 'Locked user blocked with error' },
  ],
  problem: [
    { action: 'fill', dt: 'username', value: 'problem_user' },
    { action: 'fill', dt: 'password', value: 'secret_sauce' },
    { action: 'click', dt: 'login-button' },
    { action: 'click', dt: 'add-to-cart-backpack' },
    { action: 'click', dt: 'shopping-cart-link' },
    { action: 'click', dt: 'checkout' },
    { action: 'fill', dt: 'firstName', value: 'Test' },
    { action: 'fill', dt: 'lastName', value: 'User' },
    { action: 'fill', dt: 'postalCode', value: '122001' },
    { action: 'click', dt: 'continue' },
    { action: 'assert_url_contains', expected: '/checkout-step-two' },
    { action: 'finish', status: 'failed', summary: 'Could not reach the overview page' },
  ],
  flaky: [
    { action: 'click', elementId: '999' },
    { action: 'click', elementId: '998' },
    { action: 'click', elementId: '997' },
  ],
};

const tests = [
  { instruction: 'checkout: log in, add a product to the cart and verify checkout', url },
  { instruction: 'locked: verify locked_out_user cannot log in', url },
  { instruction: 'problem: problem_user completes the checkout form', url },
  { instruction: 'flaky: agent clicks elements that do not exist', url },
];

const queues = {};
let current;
setLLMOverride(async ({ purpose, user }) => {
  const key = (user.match(/(?:Instruction|ORIGINAL INSTRUCTION): (\w+):/) || [])[1];
  if (purpose === 'plan') {
    current = key;
    queues[key] = [...scripts[key]];
    return { title: `Mock ${key} test`, startUrl: url, objective: `Self-test: ${key}`, steps: ['scripted'], expectedResults: ['scripted'], testType: key === 'locked' ? 'negative' : 'positive' };
  }
  if (purpose === 'decide') {
    const next = queues[current].shift() || { action: 'finish', status: 'failed', summary: 'script exhausted' };
    const d = { thought: `scripted ${next.action}`, ...next };
    if (next.dt) {
      const m = user.match(new RegExp(`\\[(\\d+)\\][^\\n]*data-test=${next.dt}(?:\\s|$)`, 'm'));
      d.elementId = m ? m[1] : 'missing';
      if (!m && process.env.DEBUG) console.log(user.split('CURRENT PAGE:')[1]);
      delete d.dt;
    }
    return d;
  }
  if (purpose === 'bug_report') {
    const failed = user.includes('"failedValidations": [\n    {');
    return {
      title: failed ? 'Checkout blocked: Last Name field clears input for problem_user' : 'Agent could not locate target elements',
      classification: failed ? 'product_bug' : 'test_issue', severity: failed ? 'major' : 'minor', priority: failed ? 'P2' : 'P4',
      summary: '(scripted bug report in self-test)', stepsToReproduce: ['Log in as problem_user', 'Add item, checkout', 'Type a last name'],
      expectedResult: 'Overview page opens', actualResult: 'Error: Last Name is required', evidence: ['scripted'], possibleCause: 'Guess: input handler resets value', suggestedFix: 'Check the lastName input handler',
    };
  }
});

const { reportPath, results } = await runSuite(tests, {
  scriptLanguage: process.argv[2],
  onEvent: (e) => e.type === 'done' && console.log(`${e.result.status.padEnd(7)} ${e.result.title} — ${e.result.reason}`),
});
server.close();

const [file, assertion] = {
  javascript: ['replay.spec.js', 'await expect(page).toHaveURL('],
  python: ['test_replay.py', 'expect(page).to_have_url('],
  java: ['ReplayTest.java', 'assertThat(page).hasURL('],
}[process.argv[2] || 'javascript'];
const checkout = results[0];
assert.equal(checkout.scriptFile, file);
assert.ok(checkout.playwrightSpec.includes(assertion));
assert.equal(fs.readFileSync(path.join(path.dirname(reportPath), checkout.id, file), 'utf8'), checkout.playwrightSpec);
assert.ok(fs.readFileSync(reportPath, 'utf8').includes('download href="' + checkout.id + '/' + file + '"'));

const expected = ['passed', 'passed', 'failed', 'error'];
const ok = results.every((r, i) => r.status === expected[i]);
console.log(`\nReport: ${reportPath}\n${ok ? 'SELFTEST OK' : `SELFTEST MISMATCH: got ${results.map((r) => r.status)} expected ${expected}`}`);
process.exit(ok ? 0 : 1);
