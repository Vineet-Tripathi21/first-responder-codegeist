// Review results and the daily AI budget, kept in Forge's key-value store (per installation).
import { kvs } from '@forge/kvs';

// Reviews per day that may call the model. Each review makes 1 call, 2 if the JSON needs a repair.
// Past the cap, reviews still run the rule checks; only the AI part is skipped.
export const DAILY_AI_REVIEWS = 100;

// Bitbucket UUIDs come wrapped in {}; storage keys don't allow braces.
export const bare = (uuid) => String(uuid ?? '').replace(/[{}]/g, '');

const reviewKey = (repoId, prId) => `review:${bare(repoId)}:${prId}`;
const budgetKey = (date) => `ai-reviews:${date}`;
const today = () => new Date().toISOString().slice(0, 10);

export async function saveReview(repoId, prId, result) {
  await kvs.set(reviewKey(repoId, prId), result);
}

export async function getReview(repoId, prId) {
  return (await kvs.get(reviewKey(repoId, prId))) ?? null;
}

// Returns true and counts the review if today's budget allows another AI review.
export async function takeAiBudget() {
  const key = budgetKey(today());
  const used = (await kvs.get(key)) ?? 0;
  if (used >= DAILY_AI_REVIEWS) return false;
  await kvs.set(key, used + 1);
  return true;
}
