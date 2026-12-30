import fs from 'node:fs';
import { askJSON } from './llm.js';

const SYSTEM = `You are a QA lead writing a bug report from an automated test run.
Use ONLY the evidence given (steps, failed validations, console errors, network failures, screenshot).
Never invent behaviour you can't see.

Return JSON:
{
  "title": "concise bug title: what is broken, where",
  "classification": "product_bug" | "test_issue" | "environment_issue",
  "severity": "critical" | "major" | "minor" | "trivial",
  "priority": "P1" | "P2" | "P3" | "P4",
  "summary": "2-3 sentences",
  "stepsToReproduce": ["numbered, human-readable steps a developer can follow manually"],
  "expectedResult": "...",
  "actualResult": "...",
  "evidence": ["specific observations: error text, URL, console/network errors"],
  "possibleCause": "short hypothesis, clearly marked as a guess",
  "suggestedFix": "short suggestion or next debugging step"
}

classification guide:
- product_bug: the site behaved wrongly (validation failed against reasonable expectations, JS errors, 5xx).
- test_issue: the agent could not find/use elements, ran out of steps, or the instruction was ambiguous.
- environment_issue: site unreachable, timeouts, network/DNS problems.`;

export async function writeBugReport(result, screenshotPath) {
  const evidence = {
    instruction: result.instruction,
    testCase: result.plan,
    verdict: { status: result.status, reason: result.reason, agentSummary: result.agentSummary },
    steps: result.steps.map((s) => ({ n: s.n, action: s.action, detail: s.detail, status: s.status, error: s.error, url: s.url })),
    failedValidations: result.validations.filter((v) => v.status === 'failed'),
    passedValidations: result.validations.filter((v) => v.status === 'passed').map((v) => v.description),
    consoleErrors: result.consoleErrors,
    networkFailures: result.networkFailures,
    finalUrl: result.finalUrl,
    environment: result.environment,
  };

  let imageBase64;
  if (screenshotPath && fs.existsSync(screenshotPath)) {
    imageBase64 = fs.readFileSync(screenshotPath).toString('base64');
  }

  const report = await askJSON({
    purpose: 'bug_report',
    system: SYSTEM,
    user: `Test run evidence:\n${JSON.stringify(evidence, null, 2)}${imageBase64 ? '\n\nThe attached screenshot shows the page at the moment of failure.' : ''}`,
    imageBase64,
  });
  report.screenshot = screenshotPath ? screenshotPath.split(/[\\/]/).slice(-2).join('/') : null;
  return report;
}
