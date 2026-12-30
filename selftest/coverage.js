import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startMockSite } from './mock-site.js';
import { setLLMOverride } from '../src/llm.js';
import { config } from '../src/config.js';

process.env.PORT = '0';
const { server } = await import('../src/server.js');
const site = await startMockSite();
const browser = await chromium.launch({ executablePath: config.browser.executablePath });
const login = { title: 'Login screen', category: 'Positive', steps: ['Open the login page'],
  expectedResults: ['Login is visible'], testData: { password: 'dummy-password' } };
let decisions = 0;
let requests = 0;
let multi = true;
const features = ['Login', 'Add to cart', 'Product page'];
setLLMOverride(({ purpose, user }) => {
  if (purpose === 'features') return { features: multi ? features : ['Login'] };
  if (purpose === 'coverage' && multi) {
    const { feature, existingTitles, gaps } = JSON.parse(user);
    assert(features.includes(feature));
    if (existingTitles.length) assert.deepEqual(gaps, { total: 2, Boundary: 2 });
    const categories = existingTitles.length ? ['Boundary','Boundary'] : ['Positive','Positive','Negative','Negative','UI and usability'];
    return { cases: categories.map((category,i) => {
      const title = feature + ' ' + category + ' ' + i;
      return { ...login, title, category, steps: [title] };
    }) };
  }
  if (purpose === 'coverage') {
    const { snapshot, coverage } = JSON.parse(user);
    assert.match(snapshot, /login-button/);
    requests++;
    if (coverage.length > 3) return '{"cases":[{"title":"cut off"}';
    if (!coverage.includes('Positive')) return '{"cases":[]}';
    const response = JSON.stringify({ cases: [login, login,
      { ...login, title: 'Navigation', steps: ['Check navigation'] },
      { ...login, title: 'Missing fixture', steps: ['Use test account'], blockedReason: 'No fixture' },
      { ...login, title: 'Incomplete checks', expectedResults: ['Login is visible', 'URL is correct'] },
      { ...login, title: 'Filtered', category: 'Edge', steps: ['Other'] }] });
    const comma = response.indexOf(',"category"');
    const malformed = response.slice(0, comma).padEnd(4915) + response.slice(comma + 1);
    assert.throws(() => JSON.parse(malformed), /position 4915|column 4916/);
    return malformed;
  }
  if (purpose === 'bug_report') return {};
  assert.equal(purpose, 'decide');
  return decisions++ % 2 ? { action: 'finish', status: 'passed' }
    : { action: 'assert_text_visible', expected: 'Login', resultIndex: 1 };
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', console.error);
  await page.goto('http://localhost:' + server.address().port);
  await page.selectOption('#mode', 'suite');
  await page.fill('#ins', 'check the login, add to cart and product page');
  await page.fill('#url', site.url);
  await page.route('**/api/generate', async route => {
    const cases = [{ caseId: 'TC-001', instruction: 'Check login', plan: login }];
    await route.fulfill({ json: { id: 'legacy', cases } });
  }, { times: 1 });
  await page.click('#generate');
  await page.waitForFunction(() => !document.querySelector('#generate').disabled);
  assert.equal(await page.innerText('#log'), '');
  assert.equal(await page.locator('#preview thead th').count(), 8);
  assert.equal(await page.locator('#preview tbody td').count(), 8);
  assert.equal(await page.innerText('#preview td:nth-child(3)'), login.title);
  assert(!(await page.innerText('#preview')).includes('dummy-password'));
  await page.click('#generate');
  await page.waitForSelector('#review');
  assert.equal(await page.locator('#preview thead th').count(), 8);
  assert.equal(await page.locator('#preview tbody').count(), 3);
  assert.equal(await page.locator('#preview input').count(), 21);
  for (const group of await page.locator('#preview tbody').all()) {
    assert.equal(await group.locator('input').count(), 7);
    assert.equal(await group.locator('td:nth-child(2)').filter({ hasText:'Boundary (BVA)' }).count(), 2);
    assert.equal(await group.locator('td:nth-child(2)').filter({ hasText:'Negative' }).count(), 2);
  }
  assert.equal(await page.innerText('#gaps'), '');
  multi = false;
  await page.fill('#ins', 'Test login');
  await page.fill('#url', site.url);
  await page.uncheck('#coverage input[value=Edge]');
  await page.click('#generate');
  await page.waitForSelector('#review');
  assert.equal(requests, 9);
  assert.match(await page.innerText('#gaps'), /3 more cases/);
  assert.equal(await page.locator('#preview input').count(), 4);
  assert.equal(await page.locator('#preview input:disabled').count(), 1);
  assert(!(await page.locator('#preview').textContent()).includes('dummy-password'));
  await page.click('#none');
  assert(await page.isDisabled('#selected'));
  await page.click('#all');
  await page.uncheck('#preview input[value=TC-002]');
  await page.click('#selected');
  await page.waitForSelector('#out a[download]');
  const workbook = await page.request.get(await page.locator('#out a[download]').evaluate(a => a.href));
  assert.equal((await workbook.body()).subarray(0,2).toString(), 'PK');
  await page.goto(await page.locator('#out a').nth(1).evaluate(a => a.href));
  assert.equal(await page.locator('.case-grid th').count(), 8);
  const states = await page.locator('.case-grid tbody td:last-child').allTextContents();
  assert.deepEqual(states.map(s => s.split('\n')[0]), ['PASSED','SKIPPED','BLOCKED','ERROR']);
  assert.match(states[3], /Missing evidence/);
  assert.equal(decisions, 4);
  console.log('Coverage UI, selection, evidence and export OK');
} finally {
  await browser.close();
  site.server.close();
  server.close();
  server.closeAllConnections();
}
