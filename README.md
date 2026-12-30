# TestPilot AI

Describe a test in plain English. The agent opens the site in a real browser, carries the test out step by step, checks the expected results, takes screenshots when something fails, and writes a bug report.

```
node src/cli.js "Open SauceDemo, log in, add a product to the cart, and verify the checkout process"
```

```
▶ [1/1] Open SauceDemo, log in, add a product to the cart, and verify the checkout process
  📋 SauceDemo checkout flow → https://www.saucedemo.com
  ✓  1 navigate               Opened https://www.saucedemo.com
  ✓  2 fill                   Typed "standard_user" into input "Username"
  ✓  3 fill                   Typed "••••" into input "Password"
  ✓  4 click                  Clicked input "Login"
  ✓  5 assert_url_contains    URL contains "/inventory"
  ...
  ✓ 14 assert_text_visible    Text "Thank you for your order" is visible
  ✅ PASSED: Checkout completed and confirmation shown
```

## How it works

```
instruction ──► 1. Planner (LLM)        plain English → structured test case (URL, steps, expected results)
                2. Observe              page → compact list of visible elements with ids + visible text
                3. Decide (LLM)         picks ONE next action: click / fill / select / assert_* / finish
                4. Act (Playwright)     runs it, waits for the page to settle, records the result
                   ↺ repeat 2–4 until finished, out of steps, or 3 errors in a row
                5. Verdict              decided from evidence (assertions), not just the model's say-so
                6. Bug report (LLM)     failure screenshot + steps + console/network errors → structured report
                7. Reports              result.json, report.html, replay.spec.js
```

Design points worth talking about in an interview:

- **Observe → decide → act loop** instead of generating one script up front, so the agent adapts to what the page really shows (popups, errors, changed layouts).
- **The model can't mark a test as passed on its own.** A test passes only if at least one assertion ran and none failed.
- **Agent errors and product bugs are kept apart.** A failed assertion means `failed`; the agent being unable to act means `error`. The bug report also says whether the problem is `product_bug`, `test_issue` or `environment_issue`.
- **Self-healing.** When an action fails, the error goes back to the model along with a fresh snapshot, so it can try another element.
- **Replayable output.** Each run is also saved as a plain Playwright test (`replay.spec.js`) that uses stable selectors (`data-test` › `id` › `name` › text). The AI explores once, and CI replays the test for free.
- **Guardrails.** Navigation stays on the site under test, password values are masked in logs, and there is a cap on the number of steps.
- **Works with any OpenAI-compatible LLM**: OpenAI, Groq, Gemini, OpenRouter or local Ollama.

## Setup

```bash
npm install                 # also installs Playwright's Chromium
cp .env.example .env        # add your API key
```

## Usage

```bash
# one test
node src/cli.js "Open SauceDemo and verify locked_out_user cannot log in"

# any site
node src/cli.js --url https://your-app.com "Sign up with an invalid email and verify an error is shown"

# a suite (JSON array of { instruction, url? })
npm run suite

# watch the browser
node src/cli.js --headed "..."

# web UI with live step stream
npm run ui                  # → http://localhost:4321

# offline self-test (no API key or internet needed: mock shop + scripted model)
npm run selftest
```

The exit code is `0` only when every test passes, so you can use it in CI.

## Output

```
reports/run-<timestamp>/
├── report.html              dashboard for the whole run
├── summary.json             totals + per-test status
└── 01-open-saucedemo-log-in-.../
    ├── result.json          full machine-readable result (steps, validations, logs, bug report)
    ├── replay.spec.js       deterministic Playwright test
    └── screenshots/         step-NN-failed-*.png, step-NN-final-state.png
```

## Project structure

```
src/
├── cli.js         command-line entry
├── server.js      web UI + Server-Sent Events stream (no framework)
├── runner.js      runs a list of tests, writes the combined report
├── agent.js       the observe → decide → act loop, assertions, screenshots, verdict
├── planner.js     instruction → structured test case
├── observer.js    DOM → compact snapshot for the LLM + stable selectors
├── bugReport.js   evidence (+ screenshot for vision models) → bug report
├── reporter.js    HTML / JSON reports
├── llm.js         OpenAI-compatible client, JSON parsing, retries
└── config.js      settings from .env
public/index.html  UI
tests/             example suites
selftest/          mock shop + scripted model for offline testing
```

## Ideas to extend

- Run tests in parallel (one browser context per test)
- Save runs to PostgreSQL and show pass-rate trends over time
- Post the bug report straight to GitHub Issues or Jira
- Visual regression: diff screenshots against a baseline
- Record a video or trace (`context.tracing`) for every failed test

## Playwright script languages

Choose a language before clicking **Run test**. The selection applies to every instruction in the run. Open the HTML report to preview or download each test's script.

| Language | File | Replay requirements |
| --- | --- | --- |
| JavaScript (default) | replay.spec.js | Playwright Test |
| Python | test_replay.py | pytest-playwright and Chromium |
| Java | ReplayTest.java | Playwright for Java, JUnit 5 and Chromium |

The agent runs in Node.js for all three choices. Review scripts before sharing them because they can include form values such as passwords. The optional POST /api/run JSON field scriptLanguage accepts javascript, python or java.

Run the offline generation checks with npm run selftest, npm run selftest -- python or npm run selftest -- java.

## Jira Cloud

Copy the JIRA_ entries from .env.example into your local .env. Set JIRA_BASE_URL to your site (https://your-team.atlassian.net), JIRA_EMAIL to your Atlassian account email, JIRA_API_TOKEN to a [standard API token without scopes](https://id.atlassian.com/manage-profile/security/api-tokens), and JIRA_PROJECT_KEY to the project key (for example QA). Set JIRA_ISSUE_TYPE to an available issue type such as Bug or Task. Keep the token private. The account needs Browse Projects and Create Issues permissions. Projects requiring additional fields may reject creation.

Restart with npm run ui and open http://localhost:4321 (or your configured port). After a failed test, expand Review Jira issue, edit the text to remove sensitive information, and click Create. Only the summary and description are sent with the project and issue type. Screenshots stay local. Open the returned issue link before starting another run, which clears the log. CLI runs do not create tickets.

Run node --test selftest/jira.test.js for offline integration checks.
## Comprehensive testing in the web UI

Run `npm run ui` and choose **Comprehensive testing**. Enter one flow, such as
“Test login and error recovery”, and provide the start URL of a test environment.
Choose coverage categories and click **Generate test cases**. TestPilot opens the
starting page in headless Chromium and sends its text and controls to the configured
model. Avoid production data and secrets. Generation does not sign in or explore
later screens. Include any known requirements for those screens in your instruction.

The preview groups the eight-column table by feature. TestPilot targets seven or more cases per feature,
including two negative and two boundary value analysis cases when selected. After up to two
follow-up rounds it flags any remaining shortfalls. Counts include blocked cases.
Review the steps and expected results before running. Use **Run selected** or
**Run all runnable cases**. Each case uses a new browser context. Changes to the
application's server-side data can persist across cases. Use disposable fixtures.
Only the latest preview is retained in server memory. Changing the flow, URL or
coverage requires regeneration. The number of model calls increases with case count.

The report and Excel download include blocked and unselected (skipped) cases.
Category counts describe generated cases, not a measure of exhaustive coverage.
Use **Single test** for the original one-instruction-per-line workflow.
Run `npm run selftest:coverage` to exercise the UI against a local site with scripted model replies.

