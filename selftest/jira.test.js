import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { jiraConfig, handleJira } from '../src/jira.js';

test('Jira configuration and browser syntax', () => {
  assert.equal(jiraConfig({}), null);
  new Function(fs.readFileSync('public/index.html','utf8').split('<script>')[1].split('</script>')[0]);
});

test('local Jira endpoint with simulated Cloud responses', async t => {
  const config = jiraConfig({ JIRA_BASE_URL: 'https://demo.atlassian.net/', JIRA_EMAIL: 'test@example.com',
    JIRA_API_TOKEN: 'dummy-token', JIRA_PROJECT_KEY: 'QA' });
  const client = global.fetch;
  let sent;
  global.fetch = async (url, options) => {
    sent = { url, ...options };
    return Response.json({ key: 'QA-42' }, { status: 201 });
  };
  const server = http.createServer((req,res) => handleJira(req,res,config,server.address().port));
  t.after(() => { global.fetch = client; server.close(); server.closeAllConnections(); });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const endpoint = origin + '/api/jira';
  assert.deepEqual(await (await client(endpoint)).json(), { project: 'QA', issueType: 'Bug' });
  const post = (summary, source = origin) => client(endpoint, {
    method: 'POST', headers: { origin: source, 'Content-Type': 'application/json' },
    body: JSON.stringify({ summary, description: 'Expected\nActual', project: 'OTHER' })
  });
  assert.equal((await post('Test','https://example.org')).status,403);
  assert.equal((await post('')).status,400);
  assert.equal(sent,undefined);
  assert.deepEqual(await (await post('Edited title')).json(), { key:'QA-42', url:config.site + '/browse/QA-42' });
  assert.equal(sent.url,config.site + '/rest/api/3/issue');
  const { fields } = JSON.parse(sent.body);
  assert.equal(fields.summary,'Edited title');
  assert.equal(fields.project.key,'QA');
  assert.equal(fields.description.content[1].content[0].text,'Actual');
  global.fetch = async () => new Response('', { status:401 });
  assert.match((await (await post('Test')).json()).error,/401/);
});
