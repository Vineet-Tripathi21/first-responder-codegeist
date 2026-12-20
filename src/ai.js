// The AI part of a review, with its limits enforced in code: on/off switch, daily budget,
// masking, and a timeout on every model call. The Forge chat call and the budget counter are
// passed in, so tests can use fakes. Any AI failure leaves a rules-only review, never none.
import { MAX_OUTPUT_TOKENS, REVIEW_SYSTEM, buildUserPrompt, extractJson, textOf, validateReview, TRIAGE_SYSTEM, TRIAGE_MAX_OUTPUT_TOKENS, buildTriagePrompt, validateTriage } from './llm.js';
import { summarize } from './diffparse.js';
import { maskForModel, AI_BUDGET_REACHED, AI_DISABLED, AI_TIMED_OUT } from './review.js';

export const AI_TIMEOUT_MS = 45_000;
// Small PRs go straight to the deep review; triage only pays off when there is a choice.
export const TRIAGE_MIN_FILES = 4;

export function withTimeout(promise, ms = AI_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(AI_TIMED_OUT)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function addUsage(a, b = {}) {
  return {
    input_tokens: (a.input_tokens ?? 0) + (b.input_tokens ?? 0),
    output_tokens: (a.output_tokens ?? 0) + (b.output_tokens ?? 0),
  };
}

// One model call, plus one repair attempt if the reply is not valid JSON.
async function reviewWithLlm(chat, input, model, timeoutMs) {
  const messages = [
    { role: 'system', content: REVIEW_SYSTEM },
    { role: 'user', content: buildUserPrompt(input) },
  ];
  const first = await withTimeout(chat({ model, max_completion_tokens: MAX_OUTPUT_TOKENS, messages }), timeoutMs);
  let usage = addUsage({}, first?.usage);
  const text = textOf(first);
  try {
    return { review: validateReview(extractJson(text)), usage };
  } catch (e) {
    console.warn(`Model JSON invalid (finish_reason=${first?.choices?.[0]?.finish_reason}): ${e.message}`);
    const retry = await withTimeout(
      chat({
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
      }),
      timeoutMs,
    );
    usage = addUsage(usage, retry?.usage);
    return { review: validateReview(extractJson(textOf(retry))), usage };
  }
}

// The triage call. A reply that isn't usable JSON falls back to the rule ranking; a timeout or
// error is thrown, so the whole AI part becomes a labelled rules-only review.
async function triage(chat, model, files, findings, timeoutMs) {
  const res = await withTimeout(
    chat({
      model,
      max_completion_tokens: TRIAGE_MAX_OUTPUT_TOKENS,
      messages: [
        { role: 'system', content: TRIAGE_SYSTEM },
        { role: 'user', content: buildTriagePrompt(files, findings) },
      ],
    }),
    timeoutMs,
  );
  let raw = null;
  try {
    raw = extractJson(textOf(res));
  } catch (e) {
    console.warn(`Triage JSON invalid, using rule ranking: ${e.message}`);
  }
  return { pick: validateTriage(raw, files, findings), usage: addUsage({}, res?.usage) };
}

// Returns { llm, llmError, usage, aiSawPart, triage }. llm is null whenever the AI part did not run.
export async function aiReview({ chat, takeBudget, settings, title, description, files, findings, timeoutMs = AI_TIMEOUT_MS }) {
  const none = { llm: null, llmError: null, usage: {}, aiSawPart: false, triage: null };
  if (!files.length) return none;
  if (!settings.aiEnabled) return { ...none, llmError: AI_DISABLED };
  const safe = maskForModel(title, description, files);
  if (!safe.files.length) return { ...none, llmError: 'every changed file has a name that looks like an order to the AI' };
  const shown = findings.filter((r) => r.path === '*' || safe.files.some((f) => f.path === r.path));
  // The budget is checked and counted before any model call, so a full budget costs nothing.
  if (!(await takeBudget(settings.dailyAiReviews))) return { ...none, llmError: AI_BUDGET_REACHED };
  try {
    let pick = null;
    let usage = {};
    let deep = safe.files;
    if (safe.files.length >= TRIAGE_MIN_FILES) {
      const t = await triage(chat, settings.aiModel, safe.files, shown, timeoutMs);
      pick = t.pick;
      usage = t.usage;
      deep = pick.paths.map((p) => safe.files.find((f) => f.path === p));
    }
    const view = summarize(deep);
    const out = await reviewWithLlm(
      chat,
      {
        title: safe.title,
        description: safe.description,
        diffSummary: view.text,
        ruleFindings: shown,
        notShown: safe.files.filter((f) => !deep.includes(f)).map((f) => f.path),
      },
      settings.aiModel,
      timeoutMs,
    );
    return { llm: out.review, llmError: null, usage: addUsage(usage, out.usage), aiSawPart: view.truncated, triage: pick };
  } catch (e) {
    const llmError = e?.context?.responseText ?? e?.message ?? String(e);
    console.error('LLM review failed:', llmError);
    return { ...none, llmError };
  }
}
