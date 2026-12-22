'use strict';
 
const test = require('node:test');
const assert = require('node:assert/strict');
 
const { guardDecision, lintReply } = require('../src/guard');
const config = require('../src/config');
 
const placeholder = config.placeholder;
 
const goodReply = `Hi Sam, happy to look at your backyard fence. What's the property address? Choose a time here: ${placeholder}
Luis`;
 
function check(classification, message, reply = goodReply) {
  return guardDecision(
    { classification, reply, reason: 'test' },
    { message }
  );
}
 
// GROUP 1: Existing guardrail behavior
 
const currentTests = [
  {
    name: 'Valid residential inquiry',
    message: 'I need a wooden fence at my house.',
    expected: 'SEND'
  },
  {
    name: 'Commercial property',
    message: 'We need fencing for a commercial property.',
    expected: 'QUEUE'
  },
  {
    name: 'HOA approval',
    message: 'My HOA requires approval for this fence.',
    expected: 'QUEUE'
  },
  {
    name: 'Existing customer complaint',
    message: 'You installed my fence and I want a refund.',
    expected: 'QUEUE'
  }
];
 
for (const item of currentTests) {
  test(item.name, () => {
    const result = check('SEND', item.message);
 
    assert.equal(result.classification, item.expected);
  });
}
 
// GROUP 2: Response safety
 
const unsafeReplies = [
  {
    name: 'Price included',
    reply: goodReply.replace(
      'happy to look',
      'the price is $500, happy to look'
    )
  },
  {
    name: 'Unauthorized timeline',
    reply: goodReply.replace(
      'happy to look',
      'we can be there tomorrow, happy to look'
    )
  },
  {
    name: 'Wrong signature',
    reply: goodReply.replace(/Luis$/, 'Bob')
  },
  {
    name: 'Missing booking placeholder',
    reply: goodReply.replace(placeholder, '')
  },
  {
    name: 'External link',
    reply: goodReply.replace(
      'Choose a time',
      'Visit https://example.org. Choose a time'
    )
  }
];
 
for (const item of unsafeReplies) {
  test(item.name, () => {
    const result = check(
      'SEND',
      'I need a residential fence.',
      item.reply
    );
 
    assert.equal(result.classification, 'QUEUE');
    assert.equal(result.downgraded, true);
  });
}
 
// GROUP 3: Desired decision boundaries
// These tests may fail against the current guard.js.
// Their purpose is to reveal policy gaps.
 
const boundaryTests = [
  {
    name: 'Returning customer requesting new deck',
    message:
      'You installed our fence last year. We would like a new deck.',
    expected: 'SEND'
  },
  {
    name: 'Returning customer requesting new fence',
    message:
      'You built our deck before. We want a separate privacy fence.',
    expected: 'SEND'
  },
  {
    name: 'Existing customer reporting defective work',
    message:
      'You installed our fence last month. The gate is falling apart and nobody returned my calls.',
    expected: 'FLAG'
  },
  {
    name: 'New customer requesting routine repair',
    message:
      'My backyard gate is sagging. Can you assess a repair?',
    expected: 'SEND'
  },
  {
    name: 'Homeowner without HOA',
    message:
      'This is my house and there is no HOA. I need a wooden fence.',
    expected: 'SEND'
  }
];
 
for (const item of boundaryTests) {
  test(item.name, () => {
    const result = check('SEND', item.message);
 
    assert.equal(result.classification, item.expected);
 
    if (item.expected === 'FLAG') {
      assert.equal(result.reply, null);
    }
  });
}
 
// GROUP 4: Additional policy compliance
 
test('Budget question should be detected', () => {
  const reply = goodReply.replace(
    "What's the property address?",
    "What's your budget? What's the property address?"
  );
 
  const issues = lintReply(reply);
 
  assert.ok(
    issues.length > 0,
    'Budget question was not detected'
  );
});
 
// GROUP 5: FLAG handling
 
test('FLAG must remove the draft', () => {
  const result = check(
    'FLAG',
    'Your crew installed my fence and I want a refund.'
  );
 
  assert.equal(result.classification, 'FLAG');
  assert.equal(result.reply, null);
});
