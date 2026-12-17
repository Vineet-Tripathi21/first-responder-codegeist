// Review results, workspace settings and the daily AI budget, kept in Forge's key-value
// store. Storage is per installation, so each workspace has its own.
import { kvs } from '@forge/kvs';
import { normalizeSettings } from './settings.js';

// Bitbucket UUIDs come wrapped in {}; storage keys don't allow braces.
export const bare = (uuid) => String(uuid ?? '').replace(/[{}]/g, '');

const reviewKey = (repoId, prId) => `review:${bare(repoId)}:${prId}`;
const budgetKey = (date) => `ai-reviews:${date}`;
const SETTINGS_KEY = 'settings';
const today = () => new Date().toISOString().slice(0, 10);

export async function saveReview(repoId, prId, result) {
  await kvs.set(reviewKey(repoId, prId), result);
}

export async function getReview(repoId, prId) {
  return (await kvs.get(reviewKey(repoId, prId))) ?? null;
}

// The last review attempt that failed after its retries, shown on the card.
const failureKey = (repoId, prId) => `failed:${bare(repoId)}:${prId}`;

export async function saveFailure(repoId, prId, failure) {
  await kvs.set(failureKey(repoId, prId), failure);
}

export async function getFailure(repoId, prId) {
  return (await kvs.get(failureKey(repoId, prId))) ?? null;
}

export async function getSettings(store = kvs) {
  return normalizeSettings((await store.get(SETTINGS_KEY)) ?? {});
}

// Bumped on every pause; see stopGuard in review.js.
const STOP_KEY = 'stop-epoch';
export async function getStopEpoch(store = kvs) {
  return (await store.get(STOP_KEY)) ?? 0;
}

export async function saveSettings(input, store = kvs) {
  const settings = normalizeSettings(input);
  const wasPaused = (await getSettings(store)).paused;
  // Bump before saving, so a review that sees the old settings still sees the new counter.
  if (settings.paused && !wasPaused) await store.set(STOP_KEY, (await getStopEpoch(store)) + 1);
  await store.set(SETTINGS_KEY, settings);
  return settings;
}

export async function aiReviewsToday() {
  return (await kvs.get(budgetKey(today()))) ?? 0;
}

// Returns true and counts the review if today's budget allows another AI review. Called
// before any model call. Each review claims a numbered slot for the day with a write that
// fails if the slot is already taken, so reviews running in parallel can't overshoot the cap.
// Past the cap, reviews still run the rule checks; only the AI part is skipped.
export async function takeAiBudget(limit, store = kvs, date = today()) {
  const counter = budgetKey(date);
  for (let n = ((await store.get(counter)) ?? 0) + 1; n <= limit; n++) {
    const slot = `${counter}:${n}`;
    try {
      await store.set(slot, 1, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 2, unit: 'DAYS' } });
    } catch (e) {
      if ((await store.get(slot)) !== undefined) continue; // another review took this slot
      throw e;
    }
    // The plain counter is only a fast starting point and the settings page's "used today".
    if (((await store.get(counter)) ?? 0) < n) await store.set(counter, n);
    return true;
  }
  return false;
}
