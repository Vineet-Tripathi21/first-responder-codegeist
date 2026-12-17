// Pause as a kill switch: a review already running must stop before its next write, and a
// review stopped this way must stay stopped after Resume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopGuard, ReviewStopped } from '../src/review.js';
import { saveSettings, getStopEpoch } from '../src/store.js';

function memoryStore() {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v) };
}

// Mimics run.js: check before each write, stop at the first refusal.
async function postAll(live, comments, posted) {
  for (const c of comments) {
    await live();
    posted.push(c);
  }
}

test('pausing bumps the stop counter; resuming and other saves do not', async () => {
  const store = memoryStore();
  await saveSettings({ paused: false }, store);
  assert.equal(await getStopEpoch(store), 0);
  await saveSettings({ paused: true }, store);
  assert.equal(await getStopEpoch(store), 1);
  await saveSettings({ paused: true, dailyAiReviews: 5 }, store);
  assert.equal(await getStopEpoch(store), 1, 'saving while already paused is not a new stop');
  await saveSettings({ paused: false }, store);
  assert.equal(await getStopEpoch(store), 1);
});

test('a pause mid-review stops the next write; nothing after it is posted', async () => {
  const store = memoryStore();
  const live = stopGuard(await getStopEpoch(store), () => getStopEpoch(store));
  const posted = [];
  const comments = ['a', 'b', 'c', 'summary'];
  const run = (async () => {
    await live();
    posted.push(comments[0]);
    await saveSettings({ paused: true }, store); // admin clicks Pause after the first comment
    await postAll(live, comments.slice(1), posted);
  })();
  await assert.rejects(run, ReviewStopped);
  assert.deepEqual(posted, ['a']);
});

test('pausing bumps the counter before saving paused, so the counter alone tells a review to stop', async () => {
  const writes = [];
  const store = memoryStore();
  const spy = { get: store.get, set: async (k, v) => (writes.push(k), store.set(k, v)) };
  await saveSettings({ paused: true }, spy);
  assert.deepEqual(writes, ['stop-epoch', 'settings']);
});

test('a review stopped by a pause stays stopped after Resume; a new review runs', async () => {
  const store = memoryStore();
  const read = () => getStopEpoch(store);
  const old = stopGuard(await getStopEpoch(store), read);
  await saveSettings({ paused: true }, store);
  await saveSettings({ paused: false }, store);
  await assert.rejects(old(), ReviewStopped);
  const fresh = stopGuard(await getStopEpoch(store), read);
  await fresh(); // does not throw
});
