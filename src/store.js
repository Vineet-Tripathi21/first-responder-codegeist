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

export async function getSettings() {
  return normalizeSettings((await kvs.get(SETTINGS_KEY)) ?? {});
}

export async function saveSettings(input) {
  const settings = normalizeSettings(input);
  await kvs.set(SETTINGS_KEY, settings);
  return settings;
}

export async function aiReviewsToday() {
  return (await kvs.get(budgetKey(today()))) ?? 0;
}

// Returns true and counts the review if today's budget allows another AI review.
// Past the cap, reviews still run the rule checks; only the AI part is skipped.
export async function takeAiBudget(limit) {
  const key = budgetKey(today());
  const used = (await kvs.get(key)) ?? 0;
  if (used >= limit) return false;
  await kvs.set(key, used + 1);
  return true;
}
