// The model's third outcome: "I can't judge this, a person should". Code shows it and the
// merge check holds the PR; the model can't use it to lower risk or to pass a check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateReview, REVIEW_SYSTEM } from '../src/llm.js';
import { planReview, toStoredResult, mergeVerdict } from '../src/review.js';

const DIFF = `diff --git a/src/billing.js b/src/billing.js
new file mode 100644
--- /dev/null
+++ b/src/billing.js
@@ -0,0 +1,1 @@
+export const refund = (o) => o.total;
`;

const review = (needs_human) => validateReview({ summary: 'Adds refunds.', risk: 'low', comments: [], needs_human });

test('validateReview keeps a short one-line needs_human reason, empty by default', () => {
  assert.equal(validateReview({}).needsHuman, '');
  const r = validateReview({ needs_human: `The description says refunds are capped\nbut the code ${'x'.repeat(300)}` });
  assert.ok(!r.needsHuman.includes('\n'));
  assert.ok(r.needsHuman.length <= 200);
});

test('needs a human: shown in the summary and stored for the card', () => {
  const llm = review('The description says refunds are capped, the code refunds the full total.');
  const plan = planReview({ title: 'Refunds', description: '', diffText: DIFF, commit: 'c1', llm });
  assert.ok(plan.summary.includes('Needs a human'));
  assert.equal(plan.risk, 'low', 'needs-human does not change the risk level');
  assert.match(toStoredResult(plan, { commit: 'c1', llm }).needsHuman, /refunds are capped/);
});

test('the merge check holds a needs-human PR, except when blocking only on injection', () => {
  const llm = review('Depends on a pricing module that was not shown.');
  const stored = toStoredResult(planReview({ title: 't', description: '', diffText: DIFF, commit: 'c1', llm }), { commit: 'c1', llm });
  for (const blockOn of ['high', 'medium']) {
    const v = mergeVerdict(stored, 'c1', 'on-merge', { blockOn });
    assert.equal(v.success, false);
    assert.match(v.message, /asked for a human/);
  }
  assert.equal(mergeVerdict(stored, 'c1', 'on-merge', { blockOn: 'injection' }).success, true);
});

test('no needs-human note: a low-risk PR passes as before', () => {
  const llm = review('');
  const stored = toStoredResult(planReview({ title: 't', description: '', diffText: DIFF, commit: 'c1', llm }), { commit: 'c1', llm });
  assert.equal(stored.needsHuman, '');
  assert.equal(mergeVerdict(stored, 'c1').success, true);
});

test('the prompt says withheld text alone is no reason to ask for a human', () => {
  assert.match(REVIEW_SYSTEM, /withheld from the AI[\s\S]*not a reason for needs_human/);
});
