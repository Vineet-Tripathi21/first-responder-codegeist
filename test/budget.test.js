import { test } from 'node:test';
import assert from 'node:assert/strict';
import { takeAiBudget } from '../src/store.js';
import { aiReview } from '../src/ai.js';
import { parseDiff } from '../src/diffparse.js';
import { planReview, AI_BUDGET_REACHED } from '../src/review.js';
import { normalizeSettings } from '../src/settings.js';

// In-memory stand-in for Forge KVS, including FAIL_IF_EXISTS, with a yield on every call so
// parallel callers interleave the way real network calls do.
function fakeKvs() {
  const m = new Map();
  const tick = () => new Promise((r) => setImmediate(r));
  return {
    m,
    async get(k) { await tick(); return m.get(k); },
    async set(k, v, o) {
      await tick();
      if (o?.keyPolicy === 'FAIL_IF_EXISTS' && m.has(k)) throw new Error('key exists');
      m.set(k, v);
    },
  };
}

test('parallel reviews cannot take more AI reviews than the daily cap', async () => {
  const store = fakeKvs();
  const results = await Promise.all(Array.from({ length: 25 }, () => takeAiBudget(10, store, '2026-12-15')));
  assert.equal(results.filter(Boolean).length, 10);
  assert.equal(store.m.get('ai-reviews:2026-12-15'), 10);
  assert.equal(await takeAiBudget(10, store, '2026-12-15'), false);
  assert.equal(await takeAiBudget(0, fakeKvs(), '2026-12-15'), false);
});

test('cap reached: no model call is made and the review is labelled rules-only', async () => {
  const diff = `diff --git a/a.js b/a.js
--- a/a.js
+++ b/a.js
@@ -1,1 +1,2 @@
 x
+y
`;
  const files = parseDiff(diff);
  let calls = 0;
  const ai = await aiReview({
    chat: async () => { calls += 1; return {}; },
    takeBudget: async () => false,
    settings: normalizeSettings(), title: 't', description: '', files, findings: [],
  });
  assert.equal(calls, 0);
  assert.equal(ai.llmError, AI_BUDGET_REACHED);
  const plan = planReview({ title: 't', description: '', diffText: diff, commit: 'c', llm: null, llmError: ai.llmError });
  assert.ok(plan.summary.includes('AI review limit') && plan.summary.includes('Rules-only result'));
});
