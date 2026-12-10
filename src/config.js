'use strict';
const path = require('path');
const e = process.env;

// Getters so tests and late-set env vars are read fresh.
const bool = (v, d) =>
  v === undefined || v === '' ? d : !['false', '0', 'no', 'off'].includes(String(v).toLowerCase());

module.exports = {
  model: 'claude-sonnet-4-6',
  placeholder: '[BUSINESS BOOKING LINK]',
  get port() { return Number(e.PORT) || 3000; },
  get leadSecret() { return e.LEAD_SECRET || ''; },
  get anthropicKey() { return e.ANTHROPIC_API_KEY || ''; },
  get resendKey() { return e.RESEND_API_KEY || ''; },
  get fromEmail() { return e.FROM_EMAIL || ''; },
  get ownerEmail() { return e.OWNER_EMAIL || ''; },
  // Defaults to true: anything other than an explicit false keeps replies held.
  get calibrationMode() { return bool(e.CALIBRATION_MODE, true); },
  get sendRulesApproved() { return bool(e.SEND_RULES_APPROVED, false); },
  get bookingLink() {
    const v = (e.BOOKING_LINK || '').trim();
    return /^https:\/\/\S+$/.test(v) ? v : '';
  },
  get dataDir() { return e.DATA_DIR || path.join(__dirname, '..', 'data'); },
};
