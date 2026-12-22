From 585c89f03f6469a1a3bde2c22fca5f50c76ef561 Mon Sep 17 00:00:00 2001
From: Claude <noreply@anthropic.com>
Date: Tue, 22 Dec 2026 19:18:38 +0800
Subject: [PATCH] Flag existing-customer problems in guard; allow
 returning-customer SEND

- Complaint or prior work plus a reported defect now becomes FLAG (no draft).
- Mentioning prior work alone no longer counts as a complaint.
- Budget and negated-HOA checks kept; negated "no HOA" no longer routes as commercial.
- Challenge test: refund complaint expects FLAG per prompt rules.

Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01P7dTsWEpHVjgKjZV8s2T9y
---
 scripts/guard.challenge.test.js |  2 +-
 src/guard.js                    | 21 ++++++++++++++++++---
 2 files changed, 19 insertions(+), 4 deletions(-)

diff --git a/scripts/guard.challenge.test.js b/scripts/guard.challenge.test.js
index 766ba16..126d37b 100644
--- a/scripts/guard.challenge.test.js
+++ b/scripts/guard.challenge.test.js
@@ -39,7 +39,7 @@ const currentTests = [
   {
     name: 'Existing customer complaint',
     message: 'You installed my fence and I want a refund.',
-    expected: 'QUEUE'
+    expected: 'FLAG'
   }
 ];
  
diff --git a/src/guard.js b/src/guard.js
index 01b2caf..bdab1c3 100644
--- a/src/guard.js
+++ b/src/guard.js
@@ -15,7 +15,10 @@ const PROMISE = /\b(?:guarantee[ds]?|definitely|my crew|our crew|start date|can
 const BUDGET_QUESTION =/\b(?:what(?:'s| is) your budget|do you have a budget|what are you looking to spend|how much (?:are you|were you) (?:looking|planning) to spend)\b/i;
 const ROBOTIC = /\b(?:thank you for reaching out|thanks for reaching out|we received your|your inquiry)\b/i;
 const COMMERCIAL = /\b(?:hoa|homeowners'? association|property manage(?:r|ment)|commercial|apartment complex|apartments?|\d+[\s-]*units?|multi[\s-]?family|rental propert(?:y|ies)|warehouse|business park|strip mall|restaurant|industrial|developer|subdivision|parking lot|church|school district|municipal|city of|county of)\b/i;
-const COMPLAINT = /\b(?:chargeback|disput(?:e|ed|ing) (?:the|this|my)|refund|lawyer|attorney|small claims|better business bureau|bbb|(?:never|not|nobody|no one)\b[^.]{0,30}\b(?:called|returned|got) (?:me )?back|still waiting on|unacceptable|not happy|unhappy|warranty|you (?:guys )?(?:installed|built|put up))\b/i;
+const COMPLAINT = /\b(?:chargeback|disput(?:e|ed|ing) (?:the|this|my)|refund|lawyer|attorney|small claims|better business bureau|bbb|(?:never|not|nobody|no one)\b[^.]{0,30}\b(?:called|returned|got) (?:me )?back|still waiting on|unacceptable|not happy|unhappy|warranty)\b/i;
+// Mentioning prior work is not a complaint by itself. It becomes one only with a reported problem.
+const PRIOR_WORK = /\b(?:you (?:guys )?(?:installed|built|put up|repaired|fixed)|your (?:crew|team)|luis (?:built|installed|repaired)|(?:last|past) (?:year|month|week)|before)\b/i;
+const DEFECT = /\b(?:falling apart|coming loose|came loose|coming apart|loose|leaning|sagging|broken|broke|not working|same issue|issue is back|fix (?:it|this|that)|rotting|rotted|warped)\b/i;
 
 function lintReply(reply) {
   const issues = [];
@@ -55,8 +58,20 @@ function guardDecision(value, lead) {
 
   if (classification === 'SEND') {
     const msg = lead.message || '';
-    if (COMMERCIAL.test(msg)) issues.push('message mentions commercial, HOA, or property manager work');
-    if (COMPLAINT.test(msg)) issues.push('message may be a complaint, check whether this is an existing customer');
+    // An existing customer reporting a problem gets FLAG: the owner handles it, and no draft is written.
+    const existingProblem = COMPLAINT.test(msg) || (PRIOR_WORK.test(msg) && DEFECT.test(msg));
+    if (existingProblem) {
+      return {
+        classification: 'FLAG',
+        reply: null,
+        reason: `${reason} [flagged: existing customer reporting a problem with prior work]`.slice(0, 700),
+        downgraded: true,
+        issues: ['existing customer reporting a problem'],
+      };
+    }
+    // Negated mentions ("no HOA", "without an HOA") describe a homeowner, not commercial work.
+    const msgNoNegatedHoa = msg.replace(/\b(?:no|without|not)\s+(?:an?\s+)?(?:hoa|homeowners'?\s+association)\b/gi, '');
+    if (COMMERCIAL.test(msgNoNegatedHoa)) issues.push('message mentions commercial, HOA, or property manager work');
   }
 
   if (!issues.length) return { classification, reply, reason, downgraded: false, issues };
-- 
2.43.0