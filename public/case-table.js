export const headers = ['Test case ID', 'Test Scenario', 'Test Cases Title', 'Pre requisites',
  'Test Steps', 'Test Data', 'Expected Results', 'Actual Results'];

export function caseRow(r, index) {
  const p = r.plan || {};
  const data = Object.entries(p.testData || {}).map(([name,value]) =>
    name + ': ' + (/password|passwd|secret|token|api.?key|pin\b/i.test(name) || typeof value === 'object' ? '[hidden]' : value));
  const list = values => Array.isArray(values) ? values : [values];
  return [
    'TC-' + String(index + 1).padStart(3, '0'),
    [p.feature, p.category === 'Boundary' ? 'Boundary (BVA)' : p.category, p.feature ? p.objective : r.instruction].filter(Boolean).join('\n'),
    r.title,
    [p.startUrl,...list(p.prerequisites)].filter(Boolean).join('\n'),
    list(p.steps).filter(Boolean).map((v,i) => (i + 1) + '. ' + v).join('\n'),
    data.join('\n'),
    list(p.expectedResults).filter(Boolean).join('\n'),
    [r.status.toUpperCase(), r.reason, ...r.validations.map(v => v.status + ' · ' + v.description)].join('\n'),
  ].map(v => String(v || '—'));
}

