import fs from 'node:fs';
import path from 'node:path';

// Tiny .env loader so the project needs no extra dependency.
const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const num = (v, d) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  llm: {
    apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY,
    // Any OpenAI-compatible endpoint works: OpenAI, Groq, OpenRouter, Ollama, Gemini's OpenAI endpoint...
    baseURL: process.env.LLM_BASE_URL || undefined,
    model: process.env.LLM_MODEL || 'gpt-4o-mini',
    vision: (process.env.LLM_VISION ?? 'true') !== 'false',
    temperature: num(process.env.LLM_TEMPERATURE, 0),
    // Minimum gap between LLM calls, to stay under free-tier per-minute limits.
    minIntervalMs: num(process.env.LLM_MIN_INTERVAL_MS, 0),
    // Give up instead of sleeping when the provider asks us to wait longer than this.
    maxRetryWaitMs: num(process.env.LLM_MAX_RETRY_WAIT_MS, 90000),
  },
  agent: {
    maxSteps: num(process.env.MAX_STEPS, 30),
    maxConsecutiveErrors: num(process.env.MAX_CONSECUTIVE_ERRORS, 3),
    actionTimeoutMs: num(process.env.ACTION_TIMEOUT_MS, 8000),
    assertTimeoutMs: num(process.env.ASSERT_TIMEOUT_MS, 5000),
    screenshotEveryStep: process.env.SCREENSHOT_EVERY_STEP === 'true',
  },
  browser: {
    headless: process.env.HEADLESS !== 'false',
    executablePath: process.env.CHROME_PATH || undefined,
    slowMo: num(process.env.SLOW_MO, 0),
  },
  reportsDir: path.resolve(process.cwd(), process.env.REPORTS_DIR || 'reports'),
};
