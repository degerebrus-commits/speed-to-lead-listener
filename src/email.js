'use strict';
const config = require('./config');
const log = require('./log');

const cleanSubject = (s) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200);

// Result: { ok, id } on success.
// On failure: definitive=true means the provider rejected it and nothing was sent.
// definitive=false means the outcome is unknown (timeout, 5xx, network) and the message may have gone out.
async function sendEmail({ to, bcc, subject, text, replyTo, idempotencyKey }) {
  if (!config.resendKey || !config.fromEmail || !to) {
    return { ok: false, definitive: true, retryable: false, error: 'email not configured (RESEND_API_KEY, FROM_EMAIL, recipient)' };
  }
  const payload = { from: config.fromEmail, to: [to], subject: cleanSubject(subject), text };
  if (bcc) payload.bcc = [bcc];
  if (replyTo) payload.reply_to = replyTo;
  const headers = { Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  let res;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    return { ok: false, definitive: false, retryable: true, error: `network: ${err.name}` };
  }
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }

    if (res.ok) {
    if (data && data.id) {
      log('info', 'email sent', { id: data.id, key: idempotencyKey || null });
      return { ok: true, id: data.id };
    }
    return { ok: false, definitive: false, retryable: true, error: '2xx without a message id' };
  }

  const detail = data && (data.message || data.name) ? String(data.message || data.name).slice(0, 200) : 'error';
  const definitive = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 409;
  return {
    ok: false,
    definitive,
    retryable: !definitive || res.status === 429,
    error: `resend ${res.status}: ${detail}`,
  };
}

module.exports = { sendEmail };
