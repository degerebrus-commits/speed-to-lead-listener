'use strict';
// Runs the synthetic evaluation cases through a running Listener in CALIBRATION mode
// and writes the results back out as CSV.
//
// Usage (from the speed-to-lead-listener repo, with `npm run dev` running in another terminal):
//   node --env-file=.env /path/to/run_calibration.js EVAL/"JSON Test Dataset.json" results.csv
//
// Safety: refuses to run unless /health reports calibration mode, so no reply can reach a lead.
// Each run uses fresh request ids, because the server dedupes on request id and would
// otherwise return the old record for the same case.

const fs = require('fs');
const path = require('path');

const datasetPath = process.argv[2];
const outPath = process.argv[3] || 'calibration_results.csv';
const base = (process.env.LISTENER_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
const secret = process.env.LEAD_SECRET;

const SETTLED_STATUS = ['routed', 'failed', 'needs_reconcile'];

function csvCell(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function getJson(url, init = {}) {
  const res = await fetch(url, init);
  let body = null;
  try { body = await res.json(); } catch (_) { /* non-JSON body */ }
  return { status: res.status, body };
}

async function waitSettled(id, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { body: rec } = await getJson(`${base}/lead/${encodeURIComponent(id)}`, { headers: { 'x-lead-secret': secret } });
    if (rec && SETTLED_STATUS.includes(rec.status) && rec.notices.every((n) => ['sent', 'failed'].includes(n.state))) {
      return rec;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`timed out waiting for ${id}`);
}

function finalAction(rec) {
  const c = rec.decision && rec.decision.classification;
  if (c === 'FLAG') return 'owner notified: needs you (no draft)';
  if (c === 'QUEUE') return 'draft emailed to owner for approval';
  if (c === 'SEND') return rec.send && rec.send.state === 'sent' ? 'reply sent to lead (LIVE)' : `held for owner (${rec.send && rec.send.reason ? rec.send.reason : rec.send && rec.send.state})`;
  return `status ${rec.status}`;
}

async function main() {
  if (!secret) throw new Error('LEAD_SECRET is not set. Run with: node --env-file=.env ...');
  if (!datasetPath) throw new Error('Pass the dataset path as the first argument.');

  const health = await getJson(`${base}/health`, { headers: { 'x-lead-secret': secret } });
  if (!health.body || !health.body.mode) throw new Error(`Listener not reachable or secret rejected at ${base} (HTTP ${health.status}).`);
  if (health.body.mode !== 'calibration') throw new Error(`Refusing to run: Listener mode is "${health.body.mode}", not "calibration".`);
  console.log(`Listener ${base} is in calibration mode. Starting run.`);

  const cases = JSON.parse(fs.readFileSync(path.resolve(datasetPath), 'utf8'));
  const runId = Date.now().toString(36);
  const rows = [];

  for (const c of cases) {
    const requestId = `calib-${runId}-${c.id}`;
    const post = await getJson(`${base}/lead`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-lead-secret': secret, 'x-request-id': requestId },
      body: JSON.stringify({ name: c.name, email: c.email, phone: c.phone, message: c.message }),
    });
    if (!post.body || !post.body.id) {
      rows.push({ ...c, actual: '', guard: '', action: '', pass: 'ERROR', notes: `POST failed HTTP ${post.status}` });
      console.log(`${c.id} POST failed: HTTP ${post.status}`);
      continue;
    }
    const rec = await waitSettled(post.body.id);
    const actual = (rec.decision && rec.decision.classification) || '';
    const guard = rec.decision && rec.decision.downgraded
      ? `downgraded from ${rec.decision.modelClassification} to ${actual}: ${rec.decision.reason || ''}`
      : 'no change';
    const pass = actual === c.expected_classification ? 'PASS' : 'FAIL';
    rows.push({
      ...c,
      actual,
      guard,
      action: finalAction(rec),
      pass,
      notes: rec.decision && rec.decision.reason ? rec.decision.reason : '',
    });
    console.log(`${c.id} expected=${c.expected_classification} actual=${actual} ${pass}`);
  }

  const header = ['id', 'category', 'name', 'email', 'phone', 'message', 'expected_classification', 'rule_reason', 'actual_classification', 'guardrail_result', 'final_action', 'pass_fail', 'notes'];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push([r.id, r.category, r.name, r.email, r.phone, r.message, r.expected_classification, r.rule_reason, r.actual, r.guard, r.action, r.pass, r.notes].map(csvCell).join(','));
  }
  fs.writeFileSync(outPath, lines.join('\n') + '\n');

  const pass = rows.filter((r) => r.pass === 'PASS').length;
  const mismatches = rows.filter((r) => r.pass !== 'PASS');
  console.log(`\n${pass}/${rows.length} passed. Results written to ${outPath}`);
  for (const m of mismatches) console.log(`  ${m.id}: expected ${m.expected_classification}, got ${m.actual || m.pass}. ${m.notes}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
