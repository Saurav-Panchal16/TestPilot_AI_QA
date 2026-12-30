export function jiraConfig(env) {
  const site = env.JIRA_BASE_URL?.trim().replace(/\/$/, '');
  const project = env.JIRA_PROJECT_KEY?.trim();
  const email = env.JIRA_EMAIL?.trim();
  const token = env.JIRA_API_TOKEN?.trim();
  if (!/^https:\/\/[a-z0-9-]+\.atlassian\.net$/i.test(site) || !project || !email || !token) return null;
  return { site, project, email, token, issueType: env.JIRA_ISSUE_TYPE?.trim() || 'Bug' };
}

export async function createIssue(config, draft, request = fetch) {
  const { site, project, email, token, issueType } = config;
  const fields = {
    project: { key: project }, issuetype: { name: issueType }, summary: draft.summary,
    description: {
      type: 'doc', version: 1,
      content: draft.description.split(/\r?\n/).filter(Boolean).map(text => ({
        type: 'paragraph', content: [{ type: 'text', text }]
      }))
    }
  };
  const response = await request(site + '/rest/api/3/issue', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Basic ' + Buffer.from(email + ':' + token).toString('base64'),
      'Content-Type': 'application/json', Accept: 'application/json'
    },
    body: JSON.stringify({ fields })
  });
  if (!response.ok) {
    const hint = {
      400: 'Check the project key, issue type and required fields.',
      401: 'Check the Jira email and API token.',
      403: 'Check project access and Create Issues permission.',
      429: 'Wait before retrying.'
    }[response.status] || 'Check Jira before retrying.';
    return { error: 'Jira HTTP ' + response.status + '. ' + hint };
  }
  const { key } = await response.json();
  if (!key) throw new Error('Missing issue key');
  return { key, url: site + '/browse/' + encodeURIComponent(key) };
}

export async function handleJira(req, res, config, port) {
  const send = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    && ['localhost', '127.0.0.1', '[::1]'].some(host => req.headers.host === host + ':' + port);
  if (!local) return send(403, { error: 'Open TestPilot on localhost to use Jira.' });
  if (req.method === 'GET') return send(200, config ? { project: config.project, issueType: config.issueType } : {});
  if (req.method !== 'POST' || req.headers.origin !== 'http://' + req.headers.host ||
      req.headers['content-type'] !== 'application/json') return send(403, { error: 'Invalid request origin or format.' });
  if (!config) return send(503, { error: 'Configure Jira Cloud in .env and restart.' });
  let draft;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 128000) return send(413, { error: 'Shorten the description.' });
      chunks.push(chunk);
    }
    draft = JSON.parse(Buffer.concat(chunks).toString());
    if (!draft.summary.trim() || draft.summary.length > 255 || !draft.description.trim() ||
        draft.description.length > 30000) throw new Error();
  } catch {
    return send(400, { error: 'Provide a summary (255 characters) and description (30000 characters maximum).' });
  }
  try {
    const result = await createIssue(config, draft);
    send(result.error ? 502 : 201, result);
  } catch {
    send(502, { error: 'Could not confirm creation. Check Jira before retrying.' });
  }
}
