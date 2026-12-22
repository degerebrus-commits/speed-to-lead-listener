'use strict';
const config = require('./config');

// Code-level backstop. The prompt is the policy; this makes sure one bad model output
// (or a lead trying to talk the model into something) cannot become an email to a customer.

const PRICE = [
  /\$\s*\d/,
  /\b\d[\d,.]*\s*(?:k\b|usd|dollars?|bucks)/i,
  /\b(?:per|a)\s+(?:linear\s+)?(?:foot|ft)\b/i,
  /\/\s*(?:ft|foot)\b/i,
  /\b(?:ballpark|starting (?:at|from)|starts at|as low as|ranges? (?:from|between)|usually runs|typically runs|runs around|runs about)\b/i,
];
const PROMISE = /\b(?:guarantee[ds]?|definitely|my crew|our crew|start date|can be there|this week|next week|tomorrow|within \d+\s*(?:days?|weeks?|hours?)|as soon as|quot(?:e|ed|es|ing)|make sure (?:it|they)\b|will last|built to last)\b/i;
const BUDGET_QUESTION =/\b(?:what(?:'s| is) your budget|do you have a budget|what are you looking to spend|how much (?:are you|were you) (?:looking|planning) to spend)\b/i;
const ROBOTIC = /\b(?:thank you for reaching out|thanks for reaching out|we received your|your inquiry)\b/i;
const COMMERCIAL = /\b(?:hoa|homeowners'? association|property manage(?:r|ment)|commercial|apartment complex|apartments?|\d+[\s-]*units?|multi[\s-]?family|rental propert(?:y|ies)|warehouse|business park|strip mall|restaurant|industrial|developer|subdivision|parking lot|church|school district|municipal|city of|county of)\b/i;
const COMPLAINT = /\b(?:chargeback|disput(?:e|ed|ing) (?:the|this|my)|refund|lawyer|attorney|small claims|better business bureau|bbb|(?:never|not|nobody|no one)\b[^.]{0,30}\b(?:called|returned|got) (?:me )?back|still waiting on|unacceptable|not happy|unhappy|warranty)\b/i;
// Mentioning prior work is not a complaint by itself. It becomes one only with a reported problem.
const PRIOR_WORK = /\b(?:you (?:guys )?(?:installed|built|put up|repaired|fixed)|your (?:crew|team)|luis (?:built|installed|repaired)|(?:last|past) (?:year|month|week)|before)\b/i;
const DEFECT = /\b(?:falling apart|coming loose|came loose|coming apart|loose|leaning|sagging|broken|broke|not working|same issue|issue is back|fix (?:it|this|that)|rotting|rotted|warped)\b/i;

function lintReply(reply) {
  const issues = [];
  if (!reply.includes(config.placeholder)) issues.push('missing booking link placeholder');
  if (PRICE.some((re) => re.test(reply))) issues.push('contains a price or range');
  if (PROMISE.test(reply)) issues.push('contains a promise or timeline');
  if (ROBOTIC.test(reply)) issues.push('sounds automated');
  if (BUDGET_QUESTION.test(reply)) issues.push('asks for customer budget');
  if (/https?:\/\/|www\./i.test(reply)) issues.push('contains a link other than the placeholder');
  if (/@/.test(reply) || /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/.test(reply)) issues.push('contains contact details');
  if (/^\s*[-*•]\s/m.test(reply)) issues.push('uses bullet points');
  if (reply.length > 800) issues.push('too long');
  if (!/(?:^|\n)\s*Luis\s*$/.test(reply)) issues.push('not signed as Luis');
  return issues;
}

// Returns { classification, reply, reason, downgraded, issues }.
function guardDecision(value, lead) {
  let { classification, reply, reason } = value;
  if (classification === 'FLAG') {
    return { classification, reply: null, reason, downgraded: false, issues: [] };
  }

  const issues = [];
  if (!reply) {
    issues.push('model returned no draft');
  } else {
    // Cosmetic voice fixes that cannot change meaning.
    reply = reply.replace(/\s*[—–]\s*/g, ', ').replace(/!+/g, '.').replace(/\.{2,}/g, '.');
    // Models sometimes alter the placeholder (case, NBSP, zero-width characters, markdown wrapping).
    // Restore the exact token so the real link can be swapped in later.
    reply = reply
      .replace(/[​-‍⁠﻿]/g, '')
      .replace(/\[\s*BUSINESS[\s_]+BOOKING[\s_]+LINK\s*\](?:\(\s*[^)]*\))?/gi, config.placeholder);
    issues.push(...lintReply(reply));
  }

  if (classification === 'SEND') {
    const msg = lead.message || '';
    // An existing customer reporting a problem gets FLAG: the owner handles it, and no draft is written.
    const existingProblem = COMPLAINT.test(msg) || (PRIOR_WORK.test(msg) && DEFECT.test(msg));
    if (existingProblem) {
      return {
        classification: 'FLAG',
        reply: null,
        reason: `${reason} [flagged: existing customer reporting a problem with prior work]`.slice(0, 700),
        downgraded: true,
        issues: ['existing customer reporting a problem'],
      };
    }
    // Negated mentions ("no HOA", "without an HOA") describe a homeowner, not commercial work.
    const msgNoNegatedHoa = msg.replace(/\b(?:no|without|not)\s+(?:an?\s+)?(?:hoa|homeowners'?\s+association)\b/gi, '');
    if (COMMERCIAL.test(msgNoNegatedHoa)) issues.push('message mentions commercial, HOA, or property manager work');
  }

  if (!issues.length) return { classification, reply, reason, downgraded: false, issues };

  if (classification === 'SEND') {
    return {
      classification: 'QUEUE',
      reply,
      reason: `${reason} [held for review: ${issues.join('; ')}]`.slice(0, 700),
      downgraded: true,
      issues,
    };
  }
  return {
    classification,
    reply,
    reason: `${reason} [draft needs an edit: ${issues.join('; ')}]`.slice(0, 700),
    downgraded: false,
    issues,
  };
}

module.exports = { guardDecision, lintReply };