// The I/O side of a review: Bitbucket reads/comments and the Forge LLMs call.
import { chat } from '@forge/llm';
import { summarize } from './diffparse.js';
import { assess } from './risk.js';
import { MAX_OUTPUT_TOKENS, REVIEW_SYSTEM, buildUserPrompt, extractJson, textOf, validateReview } from './llm.js';
import { planReview, maskForModel, reviewableFiles, toStoredResult, SUMMARY_HEADING, AI_BUDGET_REACHED, AI_DISABLED } from './review.js';
import { saveReview, takeAiBudget, getSettings } from './store.js';
import * as bitbucket from './bitbucket.js';

function addUsage(a, b = {}) {
  return {
    input_tokens: (a.input_tokens ?? 0) + (b.input_tokens ?? 0),
    output_tokens: (a.output_tokens ?? 0) + (b.output_tokens ?? 0),
  };
}

// One model call, plus one repair attempt if the reply is not valid JSON.
async function reviewWithLlm(input, model) {
  const messages = [
    { role: 'system', content: REVIEW_SYSTEM },
    { role: 'user', content: buildUserPrompt(input) },
  ];
  const first = await chat({ model, max_completion_tokens: MAX_OUTPUT_TOKENS, messages });
  let usage = addUsage({}, first?.usage);
  const text = textOf(first);
  try {
    return { review: validateReview(extractJson(text)), usage };
  } catch (e) {
    console.warn(`Model JSON invalid (finish_reason=${first?.choices?.[0]?.finish_reason}): ${e.message}`);
    const retry = await chat({
      model,
      max_completion_tokens: MAX_OUTPUT_TOKENS,
      messages: [
        ...messages,
        { role: 'assistant', content: text },
        {
          role: 'user',
          content: `That was not valid JSON (${e.message}). Reply again with ONLY the JSON object. Keep comment bodies short, escape double quotes inside strings, and do not quote code.`,
        },
      ],
    });
    usage = addUsage(usage, retry?.usage);
    return { review: validateReview(extractJson(textOf(retry))), usage };
  }
}

function inlineOf(c) {
  return c.inline?.path && c.inline?.to ? { id: c.id, path: c.inline.path, line: c.inline.to, body: c.content?.raw ?? '' } : null;
}

export async function runReview({ workspaceId, repoId, prId, force = false }) {
  const settings = await getSettings();
  if (settings.paused) return { skipped: 'paused in workspace settings' };
  const pr = await bitbucket.getPullRequest(workspaceId, repoId, prId);
  if (pr.state !== 'OPEN') return { skipped: `state ${pr.state}` };
  const commit = pr.source?.commit?.hash ?? '';

  const own = await bitbucket.listOwnComments(workspaceId, repoId, prId);
  const summaryComment = own.find((c) => (c.content?.raw ?? '').startsWith(SUMMARY_HEADING));
  if (!force && commit && summaryComment?.content?.raw?.includes(`Reviewed commit \`${commit.slice(0, 12)}\``)) {
    return { skipped: 'commit already reviewed' };
  }

  const title = pr.title ?? '';
  const description = pr.description ?? pr.summary?.raw ?? '';
  const { text: diffText, cut: diffCut } = await bitbucket.getDiff(workspaceId, repoId, prId);
  let aiSawPart = false;
  const { files } = reviewableFiles(diffText, settings.ignorePaths);

  let llm = null;
  let llmError = null;
  let usage = {};
  if (files.length && !settings.aiEnabled) {
    llmError = AI_DISABLED;
  } else if (files.length && !(await takeAiBudget(settings.dailyAiReviews))) {
    llmError = AI_BUDGET_REACHED;
  } else if (files.length) {
    try {
      const safe = maskForModel(title, description, files);
      const view = summarize(safe.files);
      aiSawPart = view.truncated;
      const out = await reviewWithLlm(
        { title: safe.title, description: safe.description, diffSummary: view.text, ruleFindings: assess(files) },
        settings.aiModel,
      );
      llm = out.review;
      usage = out.usage;
    } catch (e) {
      llmError = e?.context?.responseText ?? e?.message ?? String(e);
      console.error('LLM review failed:', llmError);
    }
  }

  const plan = planReview({ title, description, diffText, commit, llm, llmError, existingInline: own.map(inlineOf).filter(Boolean), ignore: settings.ignorePaths, model: settings.aiModel, aiSawPart, diffCut });

  let posted = 0;
  for (const c of plan.inline) {
    try {
      if (c.replaceId) await bitbucket.updateComment(workspaceId, repoId, prId, c.replaceId, c.body);
      else await bitbucket.postComment(workspaceId, repoId, prId, c.body, { path: c.path, line: c.line });
      posted += 1;
    } catch (e) {
      console.error(`Inline comment on ${c.path}:${c.line} failed:`, e.message);
    }
  }
  if (summaryComment) await bitbucket.updateComment(workspaceId, repoId, prId, summaryComment.id, plan.summary);
  else await bitbucket.postComment(workspaceId, repoId, prId, plan.summary);

  const stored = toStoredResult(plan, { commit, llm, llmError, usage, prUrl: pr.links?.html?.href, model: settings.aiModel });
  await saveReview(repoId, prId, stored);

  return { risk: plan.risk, inline: posted, injections: plan.injections.length, findings: plan.findings.length, usage, llmError };
}
