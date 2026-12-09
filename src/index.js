import { Queue } from '@forge/events';
import { runReview } from './run.js';

const queue = new Queue({ key: 'fr-review-queue' });

// Trigger: runs when a pull request is created or updated. It only queues a job, because
// trigger functions have a short time limit and a review (diff + model call) can take longer.
export async function onPullRequest(event) {
  const workspaceId = event.workspace?.uuid;
  const repoId = event.repository?.uuid;
  const prId = event.pullrequest?.id;
  console.log(`${event.eventType}: workspace=${workspaceId} repo=${repoId} pr=${prId}`);
  if (!workspaceId || !repoId || !prId) {
    console.error('Missing ids in event payload');
    return;
  }
  const { jobId } = await queue.push({ body: { workspaceId, repoId, prId } });
  console.log(`Queued review job ${jobId}`);
}

// Queue consumer: does the review. Skips commits it already reviewed, so repeated
// "updated" events (title or description edits) don't produce duplicate comments.
export async function reviewWorker(event) {
  const { workspaceId, repoId, prId } = event.body ?? {};
  try {
    const result = await runReview({ workspaceId, repoId, prId });
    console.log(`Review pr=${prId}:`, JSON.stringify(result));
  } catch (e) {
    console.error(`Review pr=${prId} failed:`, e?.message ?? String(e));
  }
}
