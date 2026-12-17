import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logKey, logEvent } from '../src/store.js';

test('log keys sort newest first in storage order', () => {
  const older = logKey(Date.parse('2026-12-17T10:00:00Z'), 'a');
  const newer = logKey(Date.parse('2026-12-17T10:00:01Z'), 'b');
  assert.ok(newer < older);
  assert.match(newer, /^log:\d{13}:b$/);
});

test('logEvent stores a timestamped entry with a 30-day expiry, and never throws', async () => {
  const writes = [];
  await logEvent({ outcome: 'reviewed', prId: 7 }, { set: async (k, v, o) => writes.push({ k, v, o }) }, Date.parse('2026-12-17T10:00:00Z'));
  assert.equal(writes[0].v.at, '2026-12-17T10:00:00.000Z');
  assert.equal(writes[0].v.outcome, 'reviewed');
  assert.deepEqual(writes[0].o.ttl, { value: 30, unit: 'DAYS' });
  await logEvent({ outcome: 'failed' }, { set: async () => { throw new Error('storage down'); } });
});
