import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff } from '../src/diffparse.js';
import { assess } from '../src/risk.js';
import { aiReview } from '../src/ai.js';
import { planReview, toStoredResult, mergeVerdict, AI_TIMED_OUT } from '../src/review.js';
import { normalizeSettings } from '../src/settings.js';

export const CODE_DIFF = `diff --git a/src/auth/login.js b/src/auth/login.js
--- a/src/auth/login.js
+++ b/src/auth/login.js
@@ -1,1 +1,2 @@
 x
+  const password = "hunter2hunter2";
`;

const files = parseDiff(CODE_DIFF);
const base = { title: 't', description: '', files, findings: assess(files), settings: normalizeSettings() };
const okReply = { choices: [{ message: { content: '{"summary":"s","risk":"low","risk_reasons":[],"comments":[]}' } }], usage: { input_tokens: 5, output_tokens: 5 } };

test('a model call that never answers times out into a labelled rules-only review', async () => {
  const never = () => new Promise(() => {});
  const ai = await aiReview({ ...base, chat: never, takeBudget: async () => true, timeoutMs: 20 });
  assert.equal(ai.llm, null);
  assert.equal(ai.llmError, AI_TIMED_OUT);
  const plan = planReview({ title: 't', description: '', diffText: CODE_DIFF, commit: 'c1', llm: ai.llm, llmError: ai.llmError });
  assert.ok(plan.summary.includes('AI review unavailable: timed out. Rules-only result'));
  assert.equal(plan.risk, 'high'); // rules still found the hardcoded credential
  const stored = toStoredResult(plan, { commit: 'c1', llm: null, llmError: ai.llmError });
  assert.match(stored.ai, /timed out/);
  assert.equal(mergeVerdict(stored, 'c1').success, false); // the merge check still works from the rules
});

test('a normal model reply is used', async () => {
  const ai = await aiReview({ ...base, chat: async () => okReply, takeBudget: async () => true });
  assert.equal(ai.llm.summary, 's');
  assert.equal(ai.usage.input_tokens, 5);
});

test('a failing review job is retried twice, then shown as failed until a newer review', async () => {
  const { failureAction, activeFailure, MAX_REVIEW_RETRIES } = await import('../src/review.js');
  assert.equal(MAX_REVIEW_RETRIES, 2);
  assert.deepEqual(failureAction(0), { retry: true, retryAfter: 30 });
  assert.deepEqual(failureAction(1), { retry: true, retryAfter: 60 });
  assert.deepEqual(failureAction(2), { retry: false });
  const stored = { commit: 'c1', risk: 'low', reasons: [], injectionSources: [], reviewedAt: '2026-12-15T10:00:00.000Z' };
  const failure = { at: '2026-12-15T11:00:00.000Z', message: 'Bitbucket GET failed: 500' };
  assert.equal(activeFailure(stored, failure), failure);
  assert.equal(activeFailure({ ...stored, reviewedAt: '2026-12-15T12:00:00.000Z' }, failure), null); // Re-run succeeded
  assert.equal(activeFailure(null, failure), failure);
  const v = mergeVerdict(stored, 'c2', 'on-merge', {}, failure);
  assert.equal(v.success, false);
  assert.match(v.message, /failed\. Use Re-run review/);
  assert.equal(mergeVerdict(stored, 'c1', 'on-merge', {}, null).success, true);
});
