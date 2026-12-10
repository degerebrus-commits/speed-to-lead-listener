'use strict';

const LIMITS = { name: 200, email: 254, phone: 50, message: 5000 };
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

const clean = (v) =>
  typeof v === 'string' ? v.replace(/\u0000/g, '').trim() : typeof v === 'number' ? String(v) : '';

function validateLead(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'JSON body required' };
  }
  const lead = {
    name: clean(body.name),
    email: clean(body.email),
    phone: clean(body.phone),
    message: clean(body.message),
  };
  for (const k of Object.keys(LIMITS)) {
    if (lead[k].length > LIMITS[k]) return { ok: false, error: `${k} is too long` };
  }
  if (!lead.message) return { ok: false, error: 'message is required' };
  if (!lead.email && !lead.phone) return { ok: false, error: 'email or phone is required' };
  if (lead.email && !EMAIL_RE.test(lead.email)) return { ok: false, error: 'email looks invalid' };
  return { ok: true, lead };
}

module.exports = { validateLead, EMAIL_RE };
