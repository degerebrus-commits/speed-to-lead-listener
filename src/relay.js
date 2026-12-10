'use strict';
const express = require('express');
const crypto = require('crypto');
const config = require('./config');
const { validateLead } = require('./validate');
const log = require('./log');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makeLimiter({ perIp, windowMs, global }) {
  const hits = new Map();
  let globalHits = [];
  return {
    allow(ip) {
      const t = Date.now();
      globalHits = globalHits.filter((x) => t - x < 3600000);
      if (globalHits.length >= global) return false;
      const arr = (hits.get(ip) || []).filter((x) => t - x < windowMs);
      if (arr.length >= perIp) {
        hits.set(ip, arr);
        return false;
      }
      arr.push(t);
      hits.set(ip, arr);
      globalHits.push(t);
      if (hits.size > 5000) {
        for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] > windowMs) hits.delete(k);
      }
      return true;
    },
  };
}

// The only place the shared secret is attached to a request, and only on the server.
// The browser talks to /relay/lead; it never sees, sends, or needs x-lead-secret.
function createRelay({ selfBase, limit }) {
  const router = express.Router();
  const limiter = makeLimiter({ perIp: 5, windowMs: 10 * 60 * 1000, global: 100, ...(limit || {}) });

  router.post(
    '/lead',
    express.json({ limit: '20kb' }),
    express.urlencoded({ extended: false, limit: '20kb' }),
    async (req, res) => {
      const b = req.body || {};
      if (!limiter.allow(req.ip)) {
        return res.status(429).json({ ok: false, error: 'Too many submissions. Please try again later.' });
      }
      // Honeypot: real visitors never see this field. Pretend success so bots learn nothing.
      if (typeof b.website === 'string' && b.website.trim() !== '') return res.json({ ok: true });

      const v = validateLead(b);
      if (!v.ok) return res.status(400).json({ ok: false, error: v.error });
      const secret = config.leadSecret;
      if (!secret) return res.status(503).json({ ok: false, error: 'Temporarily unavailable.' });

      const requestId = typeof b.request_id === 'string' && UUID_RE.test(b.request_id) ? b.request_id : crypto.randomUUID();
      try {
        const r = await fetch(`${selfBase()}/lead`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-lead-secret': secret, 'x-request-id': requestId },
          body: JSON.stringify(v.lead),
          signal: AbortSignal.timeout(10000),
        });
        if (r.status === 200 || r.status === 202) return res.json({ ok: true });
        log('error', 'relay: /lead rejected the request', { status: r.status });
      } catch (err) {
        log('error', 'relay: /lead unreachable', { error: err.name });
      }
      return res.status(502).json({ ok: false, error: 'We could not submit that just now. Please try again in a minute.' });
    },
  );

  return router;
}

module.exports = { createRelay };
