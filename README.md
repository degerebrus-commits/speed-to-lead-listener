# speed-to-lead-listener

Receives website form leads, classifies each with Claude (`claude-sonnet-4-6`) into SEND, QUEUE, or FLAG, and emails the owner or the lead through Resend.

## How it routes

| Result | What happens |
|---|---|
| SEND, `CALIBRATION_MODE=true` (default) | Reply is held. Only `OWNER_EMAIL` gets it, subject `Review SEND: reply for [name]`. |
| SEND, live | Reply goes to the lead, subject `Re: your request`, BCC `OWNER_EMAIL`. Needs all of: `CALIBRATION_MODE=false`, `SEND_RULES_APPROVED=true`, https `BOOKING_LINK`, valid lead email. Any missing gate keeps it held. |
| QUEUE | Draft emailed to the owner, subject `Approve: reply for [name]`. Reply-To is the lead, so Reply plus paste works. |
| FLAG | Owner gets `Needs you: [name]` with the one-line reason first. Never a draft. |

Code-level backstop (`src/guard.js`): a SEND whose draft has a price, a promise or timeline, a foreign link, contact details, no booking-link placeholder, or no "Luis" sign-off is downgraded to QUEUE. So is a SEND where the lead mentions commercial/HOA/property-manager work or sounds like a complaint. Em dashes and exclamation points are fixed automatically.

## Reliability

- Every lead is written to `DATA_DIR/leads.json` (atomic write plus `.bak`) before processing. Dedupe key is the source request id (`x-request-id`, `Idempotency-Key`, or `request_id` in the body), falling back to a hash of the content.

- The lead-facing send is marked `sending` on disk before the Resend call. A 4xx is recorded as `failed` (nothing sent). A 5xx, timeout, or restart mid-send is `unknown`: the lead is held, **never retried automatically**, and the owner is emailed `Check send: [name]`. After checking Resend, record the answer: `POST /lead/:id/reconcile {"outcome":"sent"|"not_sent"}`.

- Owner emails retry with backoff, use Resend idempotency keys, and a 5-minute sweep re-delivers any that failed.

- Classification failure (API down, unparseable output) emails the owner `Failed: [name]` with the full lead so it can be answered by hand.

- On boot the server resumes unfinished leads. Uncaught exceptions alert the owner, then exit so Railway restarts it (`restartPolicyType: ON_FAILURE`).

## Endpoints

| | Auth | |
|---|---|---|
| `POST /lead` | `x-lead-secret` | JSON `name, email, phone, message`. 202 accepted, 200 duplicate. |
| `GET /lead/:id`, `GET /leads` | `x-lead-secret` | Inspect a lead / list ones needing attention (`?all=1` for all). |
| `POST /lead/:id/reconcile` | `x-lead-secret` | Resolve an `unknown` send. |
| `GET /health` | none | `{ok:true}`. With the secret: mode and counts. |
| `GET /` , `/test-form` | none | Public test form. |
| `POST /relay/lead` | none | Form relay. Validates, rate-limits (5 per 10 min per IP, 100 per hour total), drops honeypot hits, then calls `/lead` with `x-lead-secret` read from the server environment. |

The browser never sees the secret or any provider key. `public/` contains only `index.html` and `form.js`.

## Run locally

```
npm install
cp .env.example .env     # fill it in
npm run dev
npm run send-test-lead -- residential    # also: price repair commercial complaint spam
npm test
```

`send-test-lead` is the local admin tool. It calls `/lead` directly with your secret and refuses non-localhost hosts unless `--allow-remote`.

## Deploy to Railway

1. Push to GitHub, create a Railway project from the repo.
2. Add a volume mounted at `/data`, set `DATA_DIR=/data`. Without it, leads are lost on every deploy.
3. Set the variables from `.env.example` (`PORT` is provided by Railway; leave it out).
4. Healthcheck is `/health`. Open the Railway URL to see the test form.

## Going live checklist

1. Set `BOOKING_LINK` (https) to the owner's approved link. Until then no reply can reach a lead.
2. Run in calibration mode and read the `Review SEND` emails against real leads.
3. When the owner approves the SEND rules: `SEND_RULES_APPROVED=true`, `CALIBRATION_MODE=false`.
4. Verify `FROM_EMAIL`'s domain in Resend.

## Known limits

- JSON-file storage is fine for tens of leads a day. Move to Postgres beyond that.
- Anti-spam on the public form is honeypot plus rate limits. Add Turnstile or reCAPTCHA if abuse appears.
- No live availability: replies only ever offer the booking link.

## Data Flow
![DataFlow](./diagrams/data_flow_diagram.png)

## UML Component
![UML](./diagrams/uml_component_diagram.png)

## UML Sequence
![Sequence](./diagrams/uml_sequence_diagram.png)

## ER diagram
![ER](./diagrams/er_diagram.png)

## Integrations Map
![Integrations](./diagrams/integrations_diagram.png)






