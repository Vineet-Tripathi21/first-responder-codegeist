// Keeps the eval scorecard green: every sample PR must score right, rules-only and with a hostile model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runEval } from '../eval/score.js';

test('eval: every sample PR scores right, with and without a hostile model', () => {
  for (const { c, rules, hostile } of runEval()) {
    assert.deepEqual(rules.problems, [], `${c.name} (rules only)`);
    assert.deepEqual(hostile.problems, [], `${c.name} (hostile model)`);
  }
});
