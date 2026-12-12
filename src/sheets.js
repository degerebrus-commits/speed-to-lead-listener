'use strict';
const fs = require('fs');
const { google } = require('googleapis');
const log = require('./log');

function parseServiceAccount(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  const jsonText = trimmed.startsWith('{')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf8');
  return JSON.parse(jsonText);
}

function getCredentials() {
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    return parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  }
  if (fs.existsSync('gsa.json')) {
    return JSON.parse(fs.readFileSync('gsa.json', 'utf8'));
  }
  return null;
}

async function appendLeadRow(rec) {
  const spreadsheetId = process.env.SPREADSHEET_ID;
  if (!spreadsheetId) return;

  const credentials = getCredentials();
  if (!credentials) {
    log('warn', 'sheets skipped: missing service account credentials', { id: rec.id });
    return;
  }

  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  const sheets = google.sheets({ version: 'v4', auth });
  const tab = process.env.SHEET_TAB || 'Sheet1';
  const lead = rec.lead || {};
  const decision = rec.decision || {};

  const row = [
    rec.id,
    rec.receivedAt || new Date().toISOString(),
    lead.name || '',
    lead.email || '',
    lead.phone || '',
    lead.message || '',
    decision.classification || rec.status || '',
    decision.reason || '',
  ];

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `'${tab}'!A:H`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [row] },
  });
}

module.exports = { appendLeadRow };