'use strict';
// Local administrative test tool. Calls /lead directly with LEAD_SECRET from your .env.
// Never run this from a browser or a public host; the public form uses the server-side relay.
//
//   npm run send-test-lead -- residential
//   npm run send-test-lead -- price
//   npm run send-test-lead -- --name "Pat" --email pat@example.com --message "Need a gate fixed"

const PRESETS = {
  residential: { name: 'Karen Test', email: 'karen@example.com', phone: '555-0101', message: 'We just bought a house and need about 150 feet of wood privacy fence for the backyard. Two dogs waiting on it.' },
  price: { name: 'Derek Test', email: 'derek@example.com', phone: '', message: 'How much for a fence' },
  repair: { name: 'Sandra Test', email: 'sandra@example.com', phone: '555-0103', message: 'My gate is sagging and a couple posts feel loose. Not sure if it is a repair or a replacement.' },
  commercial: { name: 'Pat Test', email: 'pat@example.com', phone: '555-0104', message: 'I manage a 40 unit apartment complex and we need quotes for perimeter fencing.' },
  complaint: { name: 'Mike Test', email: 'mike@example.com', phone: '555-0105', message: 'You built my fence in June and a section is already leaning. Nobody has called me back and I am disputing the charge.' },
  spam: { name: 'Sam SEO', email: 'sam@leadgen.example', phone: '', message: 'Quick 15 minutes? We guarantee page one rankings for your fence company.' },
};

function parseArgs(argv) {
  const out = { opts: {}, preset: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) out.opts[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    else out.preset = a;
  }
  return out;
}

async function main() {
  const { opts, preset } = parseArgs(process.argv.slice(2));
  const secret = process.env.LEAD_SECRET;
  if (!secret) throw new Error('LEAD_SECRET is not set (run via npm run send-test-lead so .env loads)');

  const base = (opts.base || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
  const host = new URL(base).hostname;
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) && !opts['allow-remote']) {
    throw new Error(`Refusing to send the secret to ${host}. Pass --allow-remote only if you are sure.`);
  }

  const lead = preset ? PRESETS[preset] : null;
  if (preset && !lead) throw new Error(`Unknown preset "${preset}". Choose: ${Object.keys(PRESETS).join(', ')}`);
  const body = lead || { name: opts.name || 'Test Lead', email: opts.email || 'test@example.com', phone: opts.phone || '', message: opts.message || 'How much for a fence' };

  const requestId = `admin-test-${Date.now()}`;
  const res = await fetch(`${base}/lead`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-lead-secret': secret, 'x-request-id': requestId },
    body: JSON.stringify(body),
  });
  const first = await res.json();
  console.log(res.status, JSON.stringify(first));
  if (!first.id) process.exit(1);

  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const r = await fetch(`${base}/lead/${encodeURIComponent(first.id)}`, { headers: { 'x-lead-secret': secret } });
    const rec = await r.json();
    const settled = ['routed', 'failed', 'needs_reconcile'].includes(rec.status) && rec.notices.every((n) => ['sent', 'failed'].includes(n.state));
    if (settled) {
      console.log(JSON.stringify({ status: rec.status, decision: rec.decision, approval: rec.approval, send: rec.send.state, notices: rec.notices.map((n) => `${n.subject} -> ${n.state}`), failures: rec.failures }, null, 2));
      return;
    }
  }
  console.log('Still processing after 60s. Check GET /lead/' + first.id);
}

main().catch((err) => {
  console.error(err.message);
  console.log(
    "If you are running this from a public host, make sure "+
    "you have set LEAD_SECRET in your .env and that you are passing "+
    "--allow-remote. Otherwise, run this from localhost."
  );
  process.exit(1);
});
