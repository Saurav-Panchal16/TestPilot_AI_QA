import OpenAI from 'openai';
import { jsonrepair } from 'jsonrepair';
import { config } from './config.js';

let client;
let override = null; // lets tests swap in a scripted model

export function setLLMOverride(fn) {
  override = fn;
}

function getClient() {
  if (!client) {
    if (!config.llm.apiKey) {
      throw new Error('No LLM API key. Set OPENAI_API_KEY (or LLM_API_KEY + LLM_BASE_URL for another provider) in .env');
    }
    client = new OpenAI({ apiKey: config.llm.apiKey, baseURL: config.llm.baseURL });
  }
  return client;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * How long the provider wants us to wait before retrying, in ms, or null if it didn't say.
 * Handles the `retry-after` header and Gemini's RetryInfo / "Please retry in 23.6s" body.
 */
function providerRetryWaitMs(err) {
  const header = err?.headers?.['retry-after'] ?? err?.headers?.get?.('retry-after');
  if (header && !Number.isNaN(Number(header))) return Number(header) * 1000;

  const body = String(err?.message ?? '');
  const retryInfo = body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  if (retryInfo) return Number(retryInfo[1]) * 1000;

  const prose = body.match(/retry in (?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (prose) {
    const [, h = 0, m = 0, s = 0] = prose;
    return ((Number(h) * 3600) + (Number(m) * 60) + Number(s)) * 1000;
  }
  return null;
}

/** Throttle: keep at least config.llm.minIntervalMs between outgoing calls. */
let nextAllowedAt = 0;
async function waitForSlot() {
  const gap = config.llm.minIntervalMs;
  if (!gap) return;
  const wait = nextAllowedAt - Date.now();
  if (wait > 0) await sleep(wait);
  nextAllowedAt = Date.now() + gap;
}

/** Pull the first JSON object out of a model reply (handles ```json fences and chatter). */
export function extractJSON(text, repairPreview = false) {
  if (!text) throw new Error('Empty LLM response');
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  if (start === -1) throw new Error(`LLM did not return JSON: ${text.slice(0, 200)}`);

  // Walk the braces (ignoring any inside strings) and stop at the first COMPLETE
  // object. Slicing to the last '}' instead breaks when a model emits two objects
  // back to back, which Gemini does occasionally.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { if (inString) escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      const object = body.slice(start, i + 1);
      try {
        return JSON.parse(object);
      } catch (error) {
        // Only repair complete, reviewable previews. Never guess browser actions.
        if (!repairPreview) throw error;
        return JSON.parse(jsonrepair(object));
      }
    }
  }

  throw new SyntaxError('Incomplete model response');
}

export class InvalidModelResponse extends Error {}

function decodeReply(text, purpose, finishReason) {
  try {
    if (finishReason !== 'length') {
      const reply = extractJSON(text, purpose === 'coverage');
      if (purpose !== 'coverage' || Array.isArray(reply.cases)) return reply;
    }
  } catch {
    // Avoid exposing provider output or raw parser errors in the UI.
  }
  throw new InvalidModelResponse(purpose === 'coverage'
    ? 'The AI returned an incomplete test suite. Try generating fewer coverage categories at a time.'
    : 'The AI returned an invalid response. Please retry the request.');
}

/**
 * Ask the model for a JSON object.
 * @param {object} opts
 * @param {string} opts.system
 * @param {string} opts.user
 * @param {string} [opts.imageBase64] PNG screenshot for vision models
 * @param {string} opts.purpose  label used by test overrides ("plan" | "decide" | "bug_report")
 */
export async function askJSON({ system, user, imageBase64, purpose }) {
  if (override) {
    const reply = await override({ system, user, imageBase64, purpose });
    return typeof reply === 'string' ? decodeReply(reply, purpose) : reply;
  }

  const content = imageBase64 && config.llm.vision
    ? [
        { type: 'text', text: user },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${imageBase64}` } },
      ]
    : user;

  const messages = [
    { role: 'system', content: `${system}\n\nRespond with a single JSON object only.` },
    { role: 'user', content },
  ];

  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await waitForSlot();
      const res = await getClient().chat.completions.create({
        model: config.llm.model,
        temperature: config.llm.temperature,
        response_format: { type: 'json_object' },
        messages,
      });
      const choice = res.choices?.[0];
      return decodeReply(choice?.message?.content, purpose, choice?.finish_reason);
    } catch (err) {
      // An invalid provider envelope can fail in the SDK before decodeReply runs.
      if (err instanceof InvalidModelResponse || err instanceof SyntaxError) {
        const invalid = err instanceof InvalidModelResponse ? err
          : new InvalidModelResponse('The AI provider returned an unreadable response. Please retry.');
        if (purpose === 'coverage' || attempt === 3) throw invalid;
        messages[0].content += '\nReturn compact valid JSON. Escape quotes inside strings.';
        continue;
      }
      lastErr = err;
      // Model can't take images → retry as text only.
      if (Array.isArray(content) && /image|vision|multimodal/i.test(String(err.message))) {
        messages[1].content = user;
        continue;
      }
      if (err.status && err.status < 500 && err.status !== 429) break;

      // Honour the provider's own backoff hint (Gemini's free tier asks for ~24s).
      let waitMs = 800 * attempt;
      const asked = providerRetryWaitMs(err);
      if (asked !== null) {
        if (asked > config.llm.maxRetryWaitMs) {
          lastErr = new Error(
            `LLM quota exhausted for model ${config.llm.model}: provider asks to retry in `
              + `${Math.round(asked / 1000)}s. Switch LLM_MODEL, wait for the quota to reset, `
              + `or upgrade the plan. Original: ${String(err.message).slice(0, 200)}`
          );
          break;
        }
        waitMs = asked + 500;
      }
      await sleep(waitMs);
    }
  }
  throw lastErr;
}
