'use strict';
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const config = require('./src/config');
const { Store } = require('./src/store');
const { createPipeline } = require('./src/pipeline');
const { validateLead } = require('./src/validate');
const { createRelay } = require('./src/relay');
const log = require('./src/log');

const PUBLIC_DIR = path.join(__dirname, 'public');

function secretOk(req) {
  const secret = config.leadSecret;
  const given = req.get('x-lead-secret');
  if (!secret || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

const auth = (req, res, next) => (secretOk(req) ? next() : res.status(401).json({ error: 'unauthorized' }));

function summarize(rec) {
  return {
    id: rec.id,
    status: rec.status,
    receivedAt: rec.receivedAt,
    name: rec.lead.name,
    classification: rec.decision && rec.decision.classification,
    reason: rec.decision && rec.decision.reason,
    approval: rec.approval.state,
    send: rec.send.state,
    notices: rec.notices.map((n) => `${n.kind}:${n.state}`),
    failures: rec.failures.length,
  };
}

const needsAttention = (rec) =>
  rec.status === 'failed' ||
  rec.status === 'needs_reconcile' ||
  rec.notices.some((n) => n.state === 'failed' || n.state === 'pending');

function createApp({ store, pipeline, selfBase, relayLimit }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Railway terminates TLS in front of us; needed for the real client IP
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Public: Railway healthcheck. Details only with the secret.
  app.get('/health', (req, res) => {
    if (!secretOk(req)) return res.json({ ok: true });
    const recs = store.all();
    const mode = config.calibrationMode ? 'calibration' : config.sendRulesApproved ? 'live' : 'live-blocked-rules-not-approved';
    res.json({
      ok: true,
      mode,
      bookingLinkSet: Boolean(config.bookingLink),
      leads: recs.length,
      needingAttention: recs.filter(needsAttention).length,
    });
  });

  // Public test form + its script. Static, contains no secrets.
  const formHeaders = (res) => {
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
  };
  app.get(['/', '/test-form'], (req, res) => {
    formHeaders(res);
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
  app.get('/form.js', (req, res) => {
    formHeaders(res);
    res.sendFile(path.join(PUBLIC_DIR, 'form.js'));
  });

  app.use('/relay', createRelay({ selfBase, limit: relayLimit }));

  // Protected: everything below requires x-lead-secret.
  app.post('/lead', auth, express.json({ limit: '20kb' }), async (req, res) => {
    const body = req.body || {};
    const v = validateLead(body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    const sourceId =
      req.get('x-request-id') || req.get('idempotency-key') || (typeof body.request_id === 'string' ? body.request_id : '');
    try {
      const r = await pipeline.intake(v.lead, sourceId);
      res.status(r.duplicate ? 200 : 202).json({ ok: true, id: r.rec.id, duplicate: r.duplicate, status: r.rec.status });
      log('info', 'Lead Accepted', { id: r.rec.id, duplicate: r.duplicate, status: r.rec.status });
    } catch (err) {
      log('error', 'intake failed', { error: err.message });
      res.status(500).json({ error: 'storage_failure' }); // nothing was kept, so the source may safely retry
    }
  });

  app.get('/leads', auth, (req, res) => {
    let recs = store.all();
    if (req.query.all !== '1') recs = recs.filter(needsAttention);
    recs.sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
    res.json({ count: recs.length, leads: recs.slice(0, 200).map(summarize) });
  });

  app.get('/lead/:id', auth, (req, res) => {
    const rec = store.get(req.params.id);
    if (!rec) return res.status(404).json({ error: 'not found' });
    res.json(rec);
  });

  app.post('/lead/:id/reconcile', auth, express.json({ limit: '2kb' }), async (req, res) => {
    const r = await pipeline.reconcile(req.params.id, (req.body || {}).outcome);
    if (r.error) return res.status(r.code).json({ error: r.error });
    res.json(summarize(r.rec));
  });

  app.use((req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too large' });
    log('error', 'request error', { error: err.message });
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}

function start() {
  if (!config.leadSecret) {
    log('error', 'LEAD_SECRET is not set. Refusing to start.');
    process.exit(1);
  }
  const missing = ['ANTHROPIC_API_KEY', 'RESEND_API_KEY', 'FROM_EMAIL', 'OWNER_EMAIL'].filter((k) => !process.env[k]);
  if (missing.length) log('warn', 'missing env vars, affected steps will be recorded as failures', { missing });
  if (!config.bookingLink) log('warn', 'BOOKING_LINK is not set (or not https): no reply can be sent to a lead');
  log('info', 'starting', {
    mode: config.calibrationMode ? 'calibration (SEND replies held for owner)' : config.sendRulesApproved ? 'live' : 'live blocked: SEND_RULES_APPROVED is not true',
    dataDir: config.dataDir,
  });

  const store = new Store(config.dataDir);
  store.load();
  const pipeline = createPipeline(store);
  const app = createApp({ store, pipeline, selfBase: () => `http://127.0.0.1:${config.port}` });
  const server = app.listen(config.port, () => log('info', 'listening', { port: config.port }));
  pipeline.recover();
  setInterval(() => pipeline.sweep(), 5 * 60 * 1000).unref();

  let closing = false;
  const shutdown = (sig) => {
    if (closing) return;
    closing = true;
    log('info', 'shutting down', { sig });
    server.close();
    pipeline.drain(10000).then(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  // Rejections are logged and alerted, and the server keeps running.
  process.on('unhandledRejection', (reason) => {
    log('error', 'unhandledRejection', { error: String((reason && reason.message) || reason) });
    pipeline.alertGlobal('Listener error', `Unhandled rejection: ${(reason && reason.stack) || reason}`).catch(() => {});
  });
  // After an uncaught exception state is unreliable: alert, then exit so Railway restarts us.
  // Every lead is persisted first and recover() resumes on boot, so nothing is lost.
  process.on('uncaughtException', (err) => {
    log('error', 'uncaughtException', { error: err.message });
    Promise.race([pipeline.alertGlobal('Listener crashed', err.stack || err.message), new Promise((r) => setTimeout(r, 3000))]).finally(() =>
      process.exit(1),
    );
  });
}

if (require.main === module) start();

module.exports = { createApp };
