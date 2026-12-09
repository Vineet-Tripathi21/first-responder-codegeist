import { Queue } from '@forge/events';
import * as resolverPkg from '@forge/resolver';
import { runReview } from './run.js';
import { getPullRequest } from './bitbucket.js';
import { getReview, getSettings, saveSettings, aiReviewsToday } from './store.js';
import { mergeVerdict } from './review.js';
import { BLOCK_ON } from './settings.js';
import { MODELS } from './llm.js';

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
  if ((await getSettings()).paused) {
    console.log('Paused in workspace settings: no review queued');
    return;
  }
  const { jobId } = await queue.push({ body: { workspaceId, repoId, prId } });
  console.log(`Queued review job ${jobId}`);
}

// Queue consumer: does the review. Skips commits it already reviewed (unless forced by the
// card's "Re-run review" button), so repeated "updated" events don't duplicate comments.
export async function reviewWorker(event) {
  const { workspaceId, repoId, prId, force } = event.body ?? {};
  try {
    const result = await runReview({ workspaceId, repoId, prId, force: Boolean(force) });
    console.log(`Review pr=${prId}:`, JSON.stringify(result));
  } catch (e) {
    console.error(`Review pr=${prId} failed:`, e?.message ?? String(e));
  }
}

// Merge check: says no while the latest commit is unreviewed, high risk, or contains a
// possible prompt injection. It only blocks a merge if an admin marks the check Required.
export async function mergeCheck(event) {
  const workspaceId = event.workspace?.uuid;
  const repoId = event.repository?.uuid;
  const prId = event.pullrequest?.id;
  try {
    const settings = await getSettings();
    if (settings.paused) return mergeVerdict(null, null, event.trigger?.type, settings);
    const pr = await getPullRequest(workspaceId, repoId, prId);
    const commit = pr.source?.commit?.hash;
    // On a push this check starts seconds after the push, while the review (~10 s) is still
    // running. Wait for it briefly so the PR shows the real verdict, not a stale "reviewing".
    let stored = await getReview(repoId, prId);
    const deadline = Date.now() + 18000;
    while ((!stored || stored.commit !== commit) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      stored = await getReview(repoId, prId);
    }
    const verdict = mergeVerdict(stored, commit, event.trigger?.type, settings);
    console.log(`Merge check pr=${prId} (${event.trigger?.type}):`, JSON.stringify(verdict));
    return verdict;
  } catch (e) {
    console.error(`Merge check pr=${prId} failed:`, e?.message ?? String(e));
    return { success: false, message: 'First Responder could not check this pull request. Try again.' };
  }
}

// Backend for the pull request sidebar card and the workspace settings page.
// @forge/resolver is CommonJS; with "type": "module" the class can sit one or two "default"s deep.
const Resolver = resolverPkg.default?.default ?? resolverPkg.default ?? resolverPkg;
const resolver = new Resolver();

function prContext(context) {
  const ext = context?.extension ?? {};
  return {
    workspaceId: ext.workspace?.uuid ?? context?.workspaceId,
    repoId: ext.repository?.uuid,
    prId: ext.pullRequest?.id,
  };
}

resolver.define('getReview', async ({ context }) => {
  const { repoId, prId } = prContext(context);
  if (!repoId || !prId) {
    console.error('Card context missing ids:', JSON.stringify(context?.extension ?? {}));
    return { error: 'Could not read this pull request from the page.' };
  }
  const [review, settings] = await Promise.all([getReview(repoId, prId), getSettings()]);
  return { review, paused: settings.paused };
});

resolver.define('rerun', async ({ context }) => {
  const { workspaceId, repoId, prId } = prContext(context);
  if ((await getSettings()).paused) return { error: 'First Responder is paused in the workspace settings.' };
  if (!workspaceId || !repoId || !prId) return { error: 'Could not read this pull request from the page.' };
  const ws = String(workspaceId).startsWith('{') ? workspaceId : `{${workspaceId}}`;
  const { jobId } = await queue.push({ body: { workspaceId: ws, repoId, prId, force: true } });
  console.log(`Re-run requested from card: pr=${prId} job=${jobId}`);
  return { queued: true };
});

// Settings can only be read or changed from the settings page, which Bitbucket shows only to
// workspace admins. Calls from any other module (such as the PR card) are refused.
const fromSettingsPage = (context) => {
  const ok = String(context?.moduleKey ?? '').endsWith('fr-settings') || context?.extension?.type === 'bitbucket:workspaceSettingsMenuPage';
  if (!ok) console.warn('Settings call refused; context:', JSON.stringify({ moduleKey: context?.moduleKey, type: context?.extension?.type }));
  return ok;
};

resolver.define('getSettings', async ({ context }) => {
  if (!fromSettingsPage(context)) return { error: 'Not allowed here.' };
  const [settings, usedToday] = await Promise.all([getSettings(), aiReviewsToday()]);
  return { settings, usedToday, blockOptions: BLOCK_ON, modelOptions: MODELS };
});

resolver.define('saveSettings', async ({ payload, context }) => {
  if (!fromSettingsPage(context)) return { error: 'Not allowed here.' };
  const settings = await saveSettings(payload?.settings);
  console.log(`Settings saved by ${context?.accountId}:`, JSON.stringify(settings));
  return { settings };
});

export const cardResolver = resolver.getDefinitions();
