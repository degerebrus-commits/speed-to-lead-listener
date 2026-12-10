'use strict';
const config = require('./config');
const { SYSTEM_PROMPT, userMessage } = require('./prompt');
const { parseDecision } = require('./parse');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 529]);

async function callOnce(lead) {
  const body = {
    model: config.model,
    max_tokens: 700,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userMessage(lead) }],
  };
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(1500);
    let res;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': config.anthropicKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } catch (err) {
      lastErr = new Error(`anthropic network error: ${err.name}`);
      continue;
    }
    if (res.ok) {
      const json = await res.json();
      return (json.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    }
    let detail = '';
    try { detail = (await res.json()).error.message; } catch { /* ignore */ }
    lastErr = new Error(`anthropic ${res.status}: ${String(detail).slice(0, 200)}`);
    if (!RETRY_STATUS.has(res.status)) throw lastErr;
  }
  throw lastErr;
}

// Returns { ok: true, value } or { ok: false, error }. Transport failures throw.
async function classifyLead(lead) {
  if (!config.anthropicKey) throw new Error('ANTHROPIC_API_KEY is not set');
  let lastErr = 'unknown';
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await callOnce(lead);
    const parsed = parseDecision(text);
    if (parsed.ok) return { ok: true, value: parsed.value };
    lastErr = parsed.error;
  }
  return { ok: false, error: `unparseable model output (${lastErr})` };
}

module.exports = { classifyLead };
