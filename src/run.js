// The I/O side of a review: Bitbucket reads/comments and the Forge LLMs call.
import { chat } from '@forge/llm';
import { assess } from './risk.js';
import { aiReview } from './ai.js';
import { planReview, reviewableFiles, toStoredResult, stopGuard, textHash, alreadyReviewed, SUMMARY_HEADING } from './review.js';
import { saveReview, getReview, takeAiBudget, getSettings, getStopEpoch, logEvent } from './store.js';
import * as bitbucket from './bitbucket.js';

function inlineOf(c) {
  return c.inline?.path && c.inline?.to ? { id: c.id, path: c.inline.path, line: c.inline.to, body: c.content?.raw ?? '' } : null;
}

export async function runReview({ workspaceId, repoId, prId, force = false }) {
  const [startEpoch, settings, previous] = await Promise.all([getStopEpoch(), getSettings(), getReview(repoId, prId)]);
  if (settings.paused) return { skipped: 'paused in workspace settings' };
  const pr = await bitbucket.getPullRequest(workspaceId, repoId, prId);
  if (pr.state !== 'OPEN') return { skipped: `state ${pr.state}` };
  const commit = pr.source?.commit?.hash ?? '';
  const where = { repo: pr.destination?.repository?.full_name ?? '', prId, commit: commit.slice(0, 12), prUrl: pr.links?.html?.href ?? '' };

  // Throws ReviewStopped if an admin paused since this review started. Checked before every write.
  let posted = 0;
  const guard = stopGuard(startEpoch, () => getStopEpoch());
  const live = async () => {
    try {
      await guard();
    } catch (e) {
      await logEvent({ ...where, outcome: 'stopped', note: `${e.message}; ${posted} comment(s) were already posted, nothing after` });
      throw e;
    }
  };

  const title = pr.title ?? '';
  const description = pr.description ?? pr.summary?.raw ?? '';
  const hash = textHash(title, description);
  const own = await bitbucket.listOwnComments(workspaceId, repoId, prId);
  const summaryComment = own.find((c) => (c.content?.raw ?? '').startsWith(SUMMARY_HEADING));
  if (!force && summaryComment && alreadyReviewed(previous, commit, hash)) {
    return { skipped: 'commit and description already reviewed' };
  }
  const { text: diffText, cut: diffCut } = await bitbucket.getDiff(workspaceId, repoId, prId);
  const { files } = reviewableFiles(diffText, settings.ignorePaths);
  const { llm, llmError, usage, aiSawPart, triage } = await aiReview({
    chat, takeBudget: takeAiBudget, settings, title, description, files, findings: assess(files),
  });

  const plan = planReview({ title, description, diffText, commit, llm, llmError, existingInline: own.map(inlineOf).filter(Boolean), ignore: settings.ignorePaths, model: settings.aiModel, aiSawPart, diffCut, triage });

  for (const c of plan.inline) {
    await live();
    try {
      if (c.replaceId) await bitbucket.updateComment(workspaceId, repoId, prId, c.replaceId, c.body);
      else await bitbucket.postComment(workspaceId, repoId, prId, c.body, { path: c.path, line: c.line });
      posted += 1;
    } catch (e) {
      console.error(`Inline comment on ${c.path}:${c.line} failed:`, e.message);
    }
  }
  for (const c of plan.outdated) {
    await live();
    try {
      await bitbucket.updateComment(workspaceId, repoId, prId, c.replaceId, c.body);
    } catch (e) {
      console.error(`Marking comment ${c.replaceId} outdated failed:`, e.message);
    }
  }
  await live();
  if (summaryComment) await bitbucket.updateComment(workspaceId, repoId, prId, summaryComment.id, plan.summary);
  else await bitbucket.postComment(workspaceId, repoId, prId, plan.summary);

  const stored = toStoredResult(plan, { commit, textHash: hash, llm, llmError, usage, prUrl: pr.links?.html?.href, model: settings.aiModel });
  await saveReview(repoId, prId, stored);
  await logEvent({ ...where, outcome: stored.needsHuman ? 'needs a human' : 'reviewed', risk: stored.risk, ai: stored.ai === 'ok' ? stored.model : stored.ai, tokens: stored.tokens, note: stored.needsHuman || (stored.injectionSources.length ? `prompt injection in ${stored.injectionSources.join(', ')}` : '') });

  return { risk: plan.risk, inline: posted, injections: plan.injections.length, findings: plan.findings.length, usage, llmError };
}
