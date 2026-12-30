import { askJSON } from './llm.js';

const SYSTEM = `You are a senior QA engineer. Turn a plain-English testing instruction into a structured test case.

Return JSON:
{
  "title": "short test name",
  "startUrl": "absolute https URL to open first",
  "objective": "one sentence: what this test proves",
  "prerequisites": ["conditions required before starting the test, or an empty array if none"],
  "steps": ["ordered high-level user steps"],
  "expectedResults": ["concrete, checkable outcomes the agent must verify"],
  "testData": { "key": "value" },
  "testType": "positive" | "negative"
}

Rules:
- If the instruction names a well-known demo site (e.g. SauceDemo = https://www.saucedemo.com), use its real URL.
- Expected results must be observable in the browser (visible text, URL, element state, counts).
- For a negative test (e.g. "verify a locked user cannot log in"), the expected result is the error, and seeing it means PASS.
- Do not invent credentials if the site shows them on the page; put "read from page" instead.`;

export async function planTest(instruction, { url } = {}) {
  const plan = await askJSON({
    purpose: 'plan',
    system: SYSTEM,
    user: `Instruction: ${instruction}${url ? `\nStart URL (use this exactly): ${url}` : ''}`,
  });
  if (url) plan.startUrl = url;
  if (!plan.startUrl || !/^https?:\/\//.test(plan.startUrl)) {
    throw new Error(`Could not work out which website to test. Add a URL to the instruction or pass --url. Got: ${plan.startUrl}`);
  }
  plan.steps ||= [];
  plan.expectedResults ||= [];
  plan.title ||= instruction.slice(0, 60);
  return plan;
}
