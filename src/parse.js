'use strict';

const CLASSES = ['SEND', 'QUEUE', 'FLAG'];

// Finds the first balanced {...} that parses as JSON, ignoring braces inside strings.
function extractObject(text) {
  for (let s = text.indexOf('{'); s !== -1; s = text.indexOf('{', s + 1)) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = s; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(s, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

function parseDecision(text) {
  const cleaned = String(text || '').replace(/^﻿/, '').trim();
  let obj = null;
  try { obj = JSON.parse(cleaned); } catch { /* fall through */ }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) obj = extractObject(cleaned);
  if (!obj) return { ok: false, error: 'no JSON object in model output' };

  const cls = typeof obj.classification === 'string' ? obj.classification.trim().toUpperCase() : '';
  if (!CLASSES.includes(cls)) {
    return { ok: false, error: `invalid classification: ${String(obj.classification).slice(0, 40)}` };
  }
  let reply = typeof obj.reply === 'string' ? obj.reply.trim() : null;
  if (reply === '') reply = null;
  const reason = typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 500) : '';
  return { ok: true, value: { classification: cls, reply, reason } };
}

module.exports = { parseDecision, extractObject };
