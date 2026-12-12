'use strict';
const crypto = require('crypto');
const config = require('./config');
const { classifyLead } = require('./claude');
const { guardDecision } = require('./guard');
const { sendEmail } = require('./email');
const { EMAIL_RE } = require('./validate');
const log = require('./log');
const { appendLeadRow } = require('./sheets');

const MAX_NOTICE_ATTEMPTS = 36;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

const label = (lead) =>
  String(lead.name || lead.email || lead.phone || 'unknown').replace(/[\r\n\t]+/g, ' ').slice(0, 100);
const finalReply = (reply) => reply.split(config.placeholder).join(config.bookingLink);

function leadBlock(rec) {
  const l = rec.lead;
  return [
    'Lead',
    `Name: ${l.name || '(none)'}`,
    `Email: ${l.email || '(none)'}`,
    `Phone: ${l.phone || '(none)'}`,
    'Message:',
    l.message,
    '',
    `Ref: ${rec.id}`,
  ].join('\n');
}

function makeId(lead, sourceId) {
  if (sourceId && /^[A-Za-z0-9._:-]{8,128}$/.test(sourceId)) {
    return { id: `req_${sourceId}`, source: 'request_id' };
  }
  // No usable request id from the source: fall back to the content, so a resubmitted identical form dedupes.
  const h = crypto
    .createHash('sha256')
    .update([lead.name, lead.email, lead.phone, lead.message].map((s) => s.toLowerCase()).join('\u0001'))
    .digest('hex')
    .slice(0, 32);
  return { id: `hash_${h}`, source: 'content_hash' };
}

function createPipeline(store, opts = {}) {
  const retryDelays = opts.retryDelays || [1000, 4000];
  const inflight = new Set();
  const pending = new Set();
  const globalAlertAt = new Map();

  async function persist(rec) {
    try { await store.save(rec); } catch (err) { log('error', 'persist failed', { id: rec.id, error: err.message }); }
  }

  function recordFailure(rec, stage, message) {
    const m = String(message).slice(0, 500);
    rec.failures.push({ at: now(), stage, message: m });
    log('error', 'lead_failure', { id: rec.id, stage, message: m.slice(0, 200) });
  }

  function addNotice(rec, kind, subject, text, replyTo) {
    const n = {
      id: `${kind}-${rec.notices.length + 1}`,
      kind,
      subject,
      text,
      replyTo: replyTo && EMAIL_RE.test(replyTo) ? replyTo : undefined,
      state: 'pending',
      attempts: 0,
    };
    rec.notices.push(n);
    return n;
  }

  // ---- owner email delivery (idempotent, so retries cannot double-send) ----
  async function deliver(rec, n) {
    n.state = 'sending';
    await persist(rec);
    for (let i = 0; i <= retryDelays.length; i++) {
      n.attempts++;
      const r = await sendEmail({
        to: config.ownerEmail,
        subject: n.subject,
        text: n.text,
        replyTo: n.replyTo,
        idempotencyKey: `owner-${rec.id}-${n.id}`,
      });
      if (r.ok) {
        n.state = 'sent';
        n.providerId = r.id;
        n.sentAt = now();
        delete n.error;
        break;
      }
      n.error = r.error;
      if (!r.retryable) break;
      if (i < retryDelays.length) await sleep(retryDelays[i]);
    }
    if (n.state !== 'sent') {
      n.state = 'failed';
      log('error', 'owner notice not delivered', { id: rec.id, kind: n.kind, error: n.error });
    }
    await persist(rec);
  }

  async function flushNotices(rec) {
    for (const n of rec.notices) {
      if (n.state === 'pending' || (n.state === 'failed' && n.attempts < MAX_NOTICE_ATTEMPTS)) {
        await deliver(rec, n);
      }
    }
  }

  // ---- steps ----
  async function classifyStep(rec) {
    let result;
    try {
      result = await classifyLead(rec.lead);
    } catch (err) {
      result = { ok: false, error: err.message };
    }
    if (!result.ok) {
      rec.status = 'failed';
      recordFailure(rec, 'classify', result.error);
      addNotice(
        rec,
        'failure',
        `Failed: ${label(rec.lead)}`,
        `This lead could not be classified automatically (${result.error}). Please answer it by hand.\n\n${leadBlock(rec)}`,
        rec.lead.email,
      );
      await persist(rec);
      return;
    }
    const g = guardDecision(result.value, rec.lead);
    rec.decision = {
      classification: g.classification,
      reply: g.reply,
      reason: g.reason,
      modelClassification: result.value.classification,
      downgraded: g.downgraded,
      issues: g.issues,
    };
    rec.status = 'classified';
    await persist(rec);
  }

  // Returns the reason a SEND must stay held, or null when it may go to the lead.
  function sendGate(rec) {
    if (config.calibrationMode) return 'CALIBRATION_MODE is on';
    if (!config.sendRulesApproved) return 'SEND_RULES_APPROVED is not true';
    if (!config.bookingLink) return 'BOOKING_LINK is missing or not https';
    if (!config.resendKey || !config.fromEmail || !config.ownerEmail) return 'RESEND_API_KEY, FROM_EMAIL or OWNER_EMAIL is missing';
    if (!EMAIL_RE.test(rec.lead.email)) return 'the lead gave no valid email address';
    if (!rec.decision.reply) return 'there is no draft';
    return null;
  }

  function draftBlock(rec) {
    const d = rec.decision;
    if (!d.reply) return '(no draft was produced, write one by hand)';
    const text = finalReply(d.reply);
    return config.bookingLink
      ? text
      : `${text}\n\nNote: BOOKING_LINK is not set, so the draft still shows ${config.placeholder}. Replace it before sending.`;
  }

  async function liveSend(rec) {
    const body = finalReply(rec.decision.reply);
    rec.approval = { state: 'auto_approved_by_rules', at: now() };
    rec.send = { state: 'sending', attempts: 1, startedAt: now(), body };
    try {
      await store.save(rec); // must be durable BEFORE the provider call
    } catch (err) {
      rec.send = { state: 'none' };
      rec.approval = { state: 'pending_classification' };
      throw err;
    }
    const to = rec.lead.email;
    const r = await sendEmail({
      to,
      bcc: config.ownerEmail,
      subject: 'Re: your request',
      text: body,
      replyTo: config.ownerEmail,
      idempotencyKey: `lead-${rec.id}-reply`,
    });
    const l = label(rec.lead);
    if (r.ok) {
      rec.send = { ...rec.send, state: 'sent', providerId: r.id, at: now() };
      rec.status = 'routed';
      try {
        await appendLeadRow(rec);
      } catch (err) {
        log('error', 'google sheets append failed', { id: rec.id, error: err.message });
      }
    } else if (r.definitive) {
      rec.send = { ...rec.send, state: 'failed', error: r.error, at: now() };
      rec.status = 'failed';
      recordFailure(rec, 'send', r.error);
      addNotice(rec, 'failure', `Not sent: ${l}`,
        `The provider rejected this reply (${r.error}). Nothing went to the lead. Send it by hand.\n\nDraft:\n${body}\n\n${leadBlock(rec)}`, to);
    } else {
      // Unknown outcome: it may have been delivered. Never retry automatically.
      rec.send = { ...rec.send, state: 'unknown', error: r.error, at: now() };
      rec.status = 'needs_reconcile';
      recordFailure(rec, 'send', r.error);
      addNotice(rec, 'failure', `Check send: ${l}`, unknownSendText(rec, body, r.error), to);
    }
    await persist(rec);
  }

  function unknownSendText(rec, body, error) {
    return [
      `The provider did not confirm whether this reply went out (${error}).`,
      'It was NOT retried, so the lead cannot get it twice.',
      `Check the Resend dashboard for a message to ${rec.lead.email}, then record what you found:`,
      `POST /lead/${rec.id}/reconcile with {"outcome":"sent"} or {"outcome":"not_sent"} (x-lead-secret header).`,
      '',
      'Reply that was being sent:',
      body,
      '',
      leadBlock(rec),
    ].join('\n');
  }

  async function route(rec) {
    const d = rec.decision;
    const l = label(rec.lead);

    if (d.classification === 'FLAG') {
      rec.approval = { state: 'not_required', note: 'flagged for the owner, no draft' };
      rec.send = { state: 'not_applicable' };
      addNotice(rec, 'route', `Needs you: ${l}`, `${d.reason}\n\n${leadBlock(rec)}`, rec.lead.email);
      rec.status = 'routed';
      try {
        await appendLeadRow(rec);
      } catch (err) {
        log('error', 'google sheets append failed', { id: rec.id, error: err.message });
      }
      await persist(rec);
      return;
    }

    if (d.classification === 'QUEUE') {
      rec.approval = { state: 'pending_owner', note: 'owner reads, edits, and sends' };
      rec.send = { state: 'held', reason: 'QUEUE: owner approves and sends' };
      addNotice(rec, 'route', `Approve: reply for ${l}`,
        `Why queued: ${d.reason}\n\nDraft reply to ${rec.lead.email || `the lead (no email, phone ${rec.lead.phone})`}:\n\n${draftBlock(rec)}\n\n${leadBlock(rec)}`,
        rec.lead.email);
      rec.status = 'routed';
      try {
        await appendLeadRow(rec);
      } catch (err) {
        log('error', 'google sheets append failed', { id: rec.id, error: err.message });
      }
      await persist(rec);
      return;
    }

    // SEND
    const gate = sendGate(rec);
    if (gate) {
      rec.approval = { state: 'held_for_owner_review', note: gate };
      rec.send = { state: 'held', reason: gate };
      addNotice(rec, 'route', `Review SEND: reply for ${l}`,
        `Held, not sent to the lead (${gate}).\nWhy SEND: ${d.reason}\n\nDraft reply to ${rec.lead.email || 'the lead'}:\n\n${draftBlock(rec)}\n\n${leadBlock(rec)}`,
        rec.lead.email);
      rec.status = 'routed';
      try {
        await appendLeadRow(rec);
      } catch (err) {
        log('error', 'google sheets append failed', { id: rec.id, error: err.message });
      }
      await persist(rec);
      return;
    }
    await liveSend(rec);
  }

  async function run(id) {
    if (inflight.has(id)) return;
    inflight.add(id);
    try {
      const rec = store.get(id);
      if (!rec) return;
      if (!rec.decision && rec.status === 'received') await classifyStep(rec);
      if (rec.decision && rec.status === 'classified') await route(rec);
      await flushNotices(rec);
    } finally {
      inflight.delete(id);
    }
  }

  function schedule(id) {
    const p = run(id)
      .catch(async (err) => {
        log('error', 'pipeline error', { id, error: err.message });
        const rec = store.get(id);
        if (!rec) return;
        recordFailure(rec, 'runtime', err.message);
        if (rec.status !== 'routed' && rec.status !== 'needs_reconcile') rec.status = 'failed';
        if (!rec.notices.some((n) => n.kind === 'failure')) {
          addNotice(rec, 'failure', `Failed: ${label(rec.lead)}`,
            `Something went wrong handling this lead (${err.message}). Please check it by hand.\n\n${leadBlock(rec)}`, rec.lead.email);
        }
        await persist(rec);
        await flushNotices(rec).catch(() => {});
      })
      .finally(() => pending.delete(p));
    pending.add(p);
    return p;
  }

  // ---- public API ----
  async function intake(lead, sourceId) {
    const { id, source } = makeId(lead, sourceId);
    const existing = store.get(id);
    if (existing) return { duplicate: true, rec: existing };
    const rec = {
      id,
      idSource: source,
      receivedAt: now(),
      updatedAt: now(),
      lead,
      status: 'received',
      decision: null,
      approval: { state: 'pending_classification' },
      send: { state: 'none' },
      notices: [],
      failures: [],
    };
    try {
      await store.save(rec); // memory is set synchronously, so concurrent duplicates see it
    } catch (err) {
      store.remove(id);
      throw err;
    }
    schedule(id);
    return { duplicate: false, rec };
  }

  function needsRun(rec) {
    if (inflight.has(rec.id)) return false;
    if (!rec.decision && rec.status === 'received') return true;
    if (rec.decision && rec.status === 'classified') return true;
    return rec.notices.some((n) => n.state === 'pending' || (n.state === 'failed' && n.attempts < MAX_NOTICE_ATTEMPTS));
  }

  function sweep() {
    for (const rec of store.all()) if (needsRun(rec)) schedule(rec.id);
  }

  // On boot: a send that was in flight has an unknown outcome and is held for reconciliation.
  function recover() {
    for (const rec of store.all()) {
      for (const n of rec.notices) if (n.state === 'sending') n.state = 'pending';
      if (rec.send && rec.send.state === 'sending') {
        rec.send.state = 'unknown';
        rec.send.error = 'process stopped while the send was in flight';
        rec.status = 'needs_reconcile';
        recordFailure(rec, 'send', rec.send.error);
        addNotice(rec, 'failure', `Check send: ${label(rec.lead)}`,
          unknownSendText(rec, rec.send.body || '(unknown)', rec.send.error), rec.lead.email);
      }
    }
    sweep();
    return store.flush().catch((err) => log('error', 'recover flush failed', { error: err.message }));
  }

  async function reconcile(id, outcome) {
    const rec = store.get(id);
    if (!rec) return { code: 404, error: 'not found' };
    if (!rec.send || rec.send.state !== 'unknown') return { code: 409, error: 'lead is not awaiting reconciliation' };
    if (outcome !== 'sent' && outcome !== 'not_sent') return { code: 400, error: 'outcome must be "sent" or "not_sent"' };
    rec.send.state = outcome === 'sent' ? 'sent_confirmed' : 'not_sent_confirmed';
    rec.send.reconciledAt = now();
    rec.status = 'routed';
    await store.save(rec);
    return { code: 200, rec };
  }

  // Alert for failures that are not tied to one lead. Throttled so a crash loop cannot flood the inbox.
  async function alertGlobal(subject, text) {
    const last = globalAlertAt.get(subject) || 0;
    if (Date.now() - last < 10 * 60 * 1000) return;
    globalAlertAt.set(subject, Date.now());
    const r = await sendEmail({ to: config.ownerEmail, subject, text: String(text).slice(0, 4000) });
    if (!r.ok) log('error', 'global alert not delivered', { error: r.error });
  }

  async function drain(ms) {
    await Promise.race([Promise.allSettled([...pending]), sleep(ms)]);
  }

  return { intake, sweep, recover, reconcile, alertGlobal, drain };
}

module.exports = { createPipeline, makeId, label };