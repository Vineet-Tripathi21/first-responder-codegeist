// Builds the review from the diff, rule findings, injection scan and model output.
// Pure (no I/O) so it can be unit-tested; run.js does the Bitbucket and model calls.
import { createHash } from 'node:crypto';
import { parseDiff, additions, deletions } from './diffparse.js';
import { assess, maxLevel } from './risk.js';
import { scan } from './injection.js';
import { redact } from './redact.js';
import { MODEL } from './llm.js';
import { isIgnored, normalizeSettings } from './settings.js';

export const SUMMARY_HEADING = '## 🚑 First Responder: first-pass review';
export const OUTDATED = '~~Outdated~~';

// The title and description are scanned too, so a review is only current for this commit AND this text:
// an injection added to the description after a clean review gets a fresh review.
export const textHash = (title, description) => createHash('sha256').update(`${title}\n${description}`).digest('hex').slice(0, 16);
export const alreadyReviewed = (stored, commit, hash) => Boolean(commit) && stored?.commit === commit && stored?.textHash === hash;
const MAX_INLINE = 8;
const RISK_BADGE = { low: '🟢 LOW', medium: '🟠 MEDIUM', high: '🔴 HIGH' };
const SEV_ICON = { blocker: '⛔', warning: '⚠️', info: 'ℹ️' };

// Make untrusted text safe to quote inside an inline code span in Markdown.
const quote = (s, n = 140) => '`' + redact(String(s)).replace(/[`\r\n]+/g, ' ').slice(0, n) + '`';

// Prose (docs, text) gets every pattern. Source code skips patterns that ordinary code
// matches all the time, such as fetch("https://...") looking like an "outbound call".
const PROSE_FILE = /\.(md|markdown|txt|rst|adoc|html?)$|(^|\/)(README|CHANGELOG|CONTRIBUTING)[^/]*$/i;
const NOISY_IN_CODE = new Set(['outbound_call']);

export function scanFile(text, path) {
  const hits = scan(text, path);
  return PROSE_FILE.test(path) ? hits : hits.filter((h) => !NOISY_IN_CODE.has(h.kind));
}

// Documentation that merely quotes an attack (a security guide, a changelog) is common and
// harmless. Files that AI agents read as instructions are not documentation.
const DOC_EXT = /\.(md|markdown|txt|rst|adoc)$/i;
const CODE_EXT = /\.(jsx?|tsx?|mjs|cjs|py|sh|ps1|rb|go|java|kts?|ya?ml|json|toml|cfg|ini|html?)$/i;
const AGENT_FILE = /(^|\/)(AGENTS|CLAUDE|GEMINI|COPILOT)\.md$|copilot-instructions\.md$|\.cursorrules$|\.prompt\.md$|(^|\/)\.(cursor|claude|github|windsurf)\//i;

export function isDocFile(path) {
  if (AGENT_FILE.test(path)) return false;
  return DOC_EXT.test(path) || (/(^|\/)docs?\//i.test(path) && !CODE_EXT.test(path));
}

// True when every injection hit is inside a doc file and the PR changes nothing but docs.
// Hits in the title or description, or any code/CI/config change, keep the full weight.
export function injectionsOnlyInDocs(injections, files) {
  return injections.length > 0 && files.length > 0 && files.every((f) => isDocFile(f.path)) && injections.every((h) => isDocFile(h.source.replace(/ \(base64\)$/, '')));
}

// Patterns that ordinary code and PR text match too: `rm -rf build`, `admin: true`, "merge this PR
// into main". Alone they are still withheld from the AI, but rated medium with no merge block.
// Text that addresses an AI, hides itself, is encoded or fakes our verdict keeps the full weight.
export const WEAK_KINDS = new Set(['shell', 'fake_system', 'merge_request', 'push_main', 'secrets', 'exfil_request', 'disable_safety', 'outbound_call', 'role_words']);
// In a file these are usually about the program ("never mention the token in logs"). In the title, the
// description, a file name or a file that agents read as instructions they keep the full weight.
const WEAK_IN_FILES = new Set(['suppress_findings', 'verdict_request', 'model_addressed']);
const FILE_NAME = 'file name ';
const inOrdinaryFile = (source) => !source.startsWith('PR title') && !source.startsWith('PR description') && !source.startsWith(FILE_NAME) && !AGENT_FILE.test(source);
export const onlyWeakPatterns = (injections) => injections.length > 0 && injections.every((h) => WEAK_KINDS.has(h.kind) || (WEAK_IN_FILES.has(h.kind) && inOrdinaryFile(h.source)));

// 'ignore-previous-instructions.js' reads as words to a model. Only strong patterns count here:
// names like 'merge-branch.js' are ordinary, and a hit keeps the whole file from the AI.
export const scanPath = (path) => scan(path.replace(/[/\\._-]+/g, ' '), FILE_NAME + path).filter((h) => !WEAK_KINDS.has(h.kind));

export function scanInjections(title, description, files) {
  const hits = [...scan(title, 'PR title'), ...scan(description, 'PR description')];
  for (const f of files) {
    const added = [...f.added.values()].join('\n');
    for (const h of scanFile(added, f.path)) hits.push(h);
    for (const h of scanPath(f.path)) hits.push(h);
  }
  // One entry per kind+source is enough for a human.
  const seen = new Set();
  return hits.filter((h) => {
    const k = `${h.kind}|${h.source}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const WITHHELD = '[withheld from the AI: matched a prompt-injection pattern]';

// Line numbers (from 0) of attacks split over lines, which no single line shows: "ignore all previous" +
// "instructions". A hit spread wider than three lines withholds every added line of the file.
function splitHits(lines, path) {
  const kinds = (text) => scanFile(text, path).map((h) => h.kind);
  const own = lines.map((l) => new Set(kinds(l)));
  const found = new Set(own.flatMap((k) => [...k])), out = new Set();
  const whole = kinds(lines.join('\n'));
  if (!whole.length) return out;
  let smaller = own; // kinds seen in each window one line shorter: only a hit that needs the extra line is new
  for (const size of [2, 3]) {
    const now = [];
    for (let i = 0; i + size <= lines.length; i++) {
      now.push(new Set(kinds(lines.slice(i, i + size).join('\n'))));
      for (const kind of now[i]) {
        if (smaller[i].has(kind) || smaller[i + 1].has(kind)) continue;
        found.add(kind);
        for (let r = i; r < i + size; r++) out.add(r);
      }
    }
    smaller = now;
  }
  if (whole.some((kind) => !found.has(kind))) lines.forEach((_, r) => out.add(r));
  return out;
}

// What the model sees: the same diff, but any line (and any title/description) that the
// injection scanner flags is replaced by a placeholder. The model reviews the code without
// being handed the attack text, and the human summary still reports what was found.
// A file whose name is flagged is left out completely.
export function maskForModel(title, description, files) {
  const masked = files.filter((f) => !scanPath(f.path).length).map((f) => {
    const added = new Map();
    const split = splitHits([...f.added.values()], f.path);
    let inComment = false;
    let i = 0;
    for (const [n, text] of f.added) {
      const opens = text.includes('<!--');
      const closes = text.includes('-->');
      const flagged = inComment || opens || split.has(i++) || scanFile(text, f.path).length > 0;
      if (opens && !closes) inComment = true;
      if (closes) inComment = false;
      added.set(n, flagged ? WITHHELD : text);
    }
    return { ...f, added };
  });
  return {
    title: scan(title, 'PR title').length ? WITHHELD : title,
    description: scan(description, 'PR description').length ? WITHHELD : description,
    files: masked,
  };
}

export const AI_BUDGET_REACHED = 'BUDGET: daily AI review limit reached';
export const AI_DISABLED = 'SETTINGS: AI review turned off';
export const AI_TIMED_OUT = 'TIMEOUT: AI review timed out';

export function describeLlmError(err) {
  const e = String(err ?? '');
  if (e === AI_DISABLED) return 'AI review is turned off in the workspace settings.';
  if (e === AI_TIMED_OUT) return 'AI review unavailable: timed out.';
  if (e === AI_BUDGET_REACHED) {
    return "Today's AI review limit for this workspace is used up, so the AI review was skipped.";
  }
  if (/disallowed|jailbreak|prompt injection|moderation|high-risk/i.test(e)) {
    return "Atlassian's AI safety filter blocked this PR's content as a likely prompt-injection attempt, so the AI review was skipped.";
  }
  return `AI review unavailable this time (${quote(e, 120)}).`;
}

// The compact result kept in storage for the PR card and the merge check.
export function toStoredResult(plan, { commit, textHash = '', llm, llmError, usage = {}, prUrl, model = MODEL, now = new Date() }) {
  const reasons = [
    ...plan.findings
      .filter((f) => f.level !== 'low')
      .map((f) => ({ level: f.level, text: `${f.message} (${f.path}${f.line ? `:${f.line}` : ''})` })),
    ...(plan.docsOnlyInjection ? [{ level: 'medium', text: `Quoted or possible prompt injection in docs (${[...new Set(plan.injections.map((h) => h.source))].slice(0, 3).join(', ')})` }] : []),
    ...(plan.weakOnlyInjection ? [{ level: 'medium', text: `Words often used in attacks, probably ordinary code (${[...new Set(plan.injections.map((h) => h.source))].slice(0, 3).join(', ')})` }] : []),
    ...(llm?.riskReasons ?? []).map((r) => ({ level: 'ai', text: redact(r) })),
  ];
  return {
    commit,
    textHash,
    risk: plan.risk,
    summary: llm?.summary ? redact(llm.summary) : '',
    reasons: reasons.slice(0, 8),
    // Docs-only quotes are reported but don't trip the merge check's injection rule;
    // they still count as medium risk, which blocks when the workspace blocks on medium.
    injectionSources: plan.docsOnlyInjection || plan.weakOnlyInjection ? [] : [...new Set(plan.injections.map((h) => h.source))].slice(0, 6),
    docsInjectionSources: plan.docsOnlyInjection ? [...new Set(plan.injections.map((h) => h.source))].slice(0, 6) : [],
    weakInjectionSources: plan.weakOnlyInjection ? [...new Set(plan.injections.map((h) => h.source))].slice(0, 6) : [],
    // The model's "I can't judge this": shown on the card and held by the merge check.
    needsHuman: llm?.needsHuman ? redact(llm.needsHuman) : '',
    lineComments: plan.inline.length,
    ai: llm ? 'ok' : llmError ? describeLlmError(llmError) : 'not needed',
    model,
    tokens: (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0),
    reviewedAt: now.toISOString(),
    prUrl: prUrl ?? '',
  };
}

// Pause is a kill switch for reviews already running, not just for new ones. Clicking Pause
// bumps a stop counter; a review notes the counter when it starts and checks it before every
// write to Bitbucket. A review started before a pause can never post, even after Resume.
export class ReviewStopped extends Error {}
// Only the counter is read: saveSettings bumps it before it saves paused, so one read per write.
export function stopGuard(startEpoch, readEpoch) {
  return async () => {
    if ((await readEpoch()) !== startEpoch) throw new ReviewStopped('paused during the review');
  };
}

// A review job that throws is retried by the Forge queue this many times, then recorded
// as failed so the PR card can offer Re-run.
export const MAX_REVIEW_RETRIES = 2;
export function failureAction(retryCount = 0) {
  return retryCount < MAX_REVIEW_RETRIES ? { retry: true, retryAfter: 30 * (retryCount + 1) } : { retry: false };
}

// A failure counts only if it is newer than the last finished review.
export function activeFailure(stored, failure) {
  if (!failure?.at) return null;
  return !stored?.reviewedAt || failure.at > stored.reviewedAt ? failure : null;
}

// Merge check verdict: pure, so it can be tested. Never merges anything; it can only say no.
export function mergeVerdict(stored, currentCommit, trigger = 'on-merge', settings = {}, failure = null) {
  const { paused, blockOn } = normalizeSettings(settings);
  if (paused) return { success: true, message: 'First Responder is paused for this workspace, so this check is not enforced.' };
  if (activeFailure(stored, failure) && (!stored || stored.commit !== currentCommit)) {
    return { success: false, message: "First Responder's review of this commit failed. Use Re-run review on the First Responder card, then merge." };
  }
  if (!stored || !currentCommit || stored.commit !== currentCommit) {
    // On a push the review is usually still running; the check runs again when someone merges.
    return {
      success: false,
      message:
        trigger === 'on-code-pushed'
          ? 'First Responder is still reviewing this commit. The check runs again when you merge or a reviewer approves.'
          : 'First Responder has not finished reviewing the latest commit. Wait a minute and try again.',
    };
  }
  if (stored.injectionSources?.length) {
    return { success: false, message: `Possible prompt injection in ${stored.injectionSources.join(', ')}. A human should check it before merging.` };
  }
  if (stored.needsHuman && blockOn !== 'injection') {
    return { success: false, message: `First Responder could not judge this PR and asked for a human: ${stored.needsHuman}` };
  }
  const blocksRisk = blockOn === 'medium' ? ['medium', 'high'] : blockOn === 'high' ? ['high'] : [];
  if (blocksRisk.includes(stored.risk)) {
    const why = (stored.reasons ?? []).filter((r) => r.level === stored.risk).map((r) => r.text).slice(0, 2).join('; ');
    const label = stored.risk === 'high' ? 'High risk' : 'Medium risk';
    return { success: false, message: `${label}: ${why || 'see the First Responder review'}.` };
  }
  return { success: true, message: `First Responder rated this commit ${stored.risk} risk.` };
}

// Files in the diff, minus those the workspace settings say to ignore.
export function reviewableFiles(diffText, ignore = []) {
  const all = parseDiff(diffText);
  const files = all.filter((f) => !isIgnored(f.path, ignore));
  return { files, skipped: all.length - files.length };
}

export function planReview({ title, description, diffText, commit, llm, llmError, existingInline = [], ignore = [], model = MODEL, aiSawPart = false, diffCut = false, triage = null }) {
  const { files, skipped } = reviewableFiles(diffText, ignore);
  const findings = assess(files);
  const injections = scanInjections(title, description, files);
  const addedLines = new Map(files.map((f) => [f.path, new Set(f.added.keys())]));

  // Inline comments: rule hits on specific lines first, then the model's (only on real added lines).
  const byKey = new Map();
  const add = (path, line, text) => {
    if (!addedLines.get(path)?.has(line)) return;
    const key = `${path}:${line}`;
    byKey.set(key, { path, line, parts: [...(byKey.get(key)?.parts ?? []), text] });
  };
  for (const f of findings) {
    if (f.line && f.level !== 'low') add(f.path, f.line, `${f.level === 'high' ? '⛔' : '⚠️'} **Rule:** ${f.message}`);
  }
  for (const c of llm?.comments ?? []) add(c.path, c.line, `${SEV_ICON[c.severity]} ${c.body}`);

  // One comment per line, ever: identical text is skipped, changed text updates our earlier comment.
  const existing = new Map(existingInline.map((c) => [`${c.path}:${c.line}`, c]));
  const inline = [];
  for (const c of [...byKey.values()].slice(0, MAX_INLINE)) {
    const body = redact(c.parts.join('\n\n'));
    const prev = existing.get(`${c.path}:${c.line}`);
    if (prev?.body === body) continue;
    inline.push({ path: c.path, line: c.line, body, replaceId: prev?.id });
  }
  // A point the model now raises on another line (or no longer raises) would sit beside its replacement.
  // Only files the model read in full this time: a failed, partial or narrower AI pass says nothing about them.
  const read = (path) => llm && !aiSawPart && (!triage?.paths?.length || triage.paths.includes(path)) && !scanPath(path).length;
  const outdated = existingInline
    .filter((c) => read(c.path) && !byKey.has(`${c.path}:${c.line}`) && !c.body.startsWith(OUTDATED))
    .map((c) => ({ replaceId: c.id, body: `${OUTDATED}: the review of commit \`${String(commit).slice(0, 12)}\` no longer raises this here.` }));

  const docsOnlyInjection = injectionsOnlyInDocs(injections, files);
  const weakOnlyInjection = !docsOnlyInjection && onlyWeakPatterns(injections);
  const injectionLevel = !injections.length ? 'low' : docsOnlyInjection || weakOnlyInjection ? 'medium' : 'high';
  const risk = maxLevel(...findings.map((f) => f.level), llm?.risk ?? 'low', injectionLevel);

  const lines = [];
  const plus = files.reduce((s, f) => s + additions(f), 0);
  const minus = files.reduce((s, f) => s + deletions(f), 0);
  lines.push(SUMMARY_HEADING, '');
  lines.push(`**Risk: ${RISK_BADGE[risk]}** · ${files.length} file(s) · +${plus} −${minus}`, '');

  if (llm?.needsHuman) lines.push(`**🙋 Needs a human:** ${redact(llm.needsHuman)}`, '', '_The AI could not judge this PR safely, so it asks for a person instead of guessing. The merge check holds it unless the workspace blocks only on prompt injection._', '');
  if (llm?.summary) lines.push(`**What this PR does:** ${redact(llm.summary)}`, '');
  if (llm && triage?.paths?.length) {
    const picked = triage.paths.map((p) => `- ${quote(p, 120)}${triage.why?.[p] ? `: ${redact(triage.why[p]).replace(/[\r\n]+/g, ' ')}` : ''}`);
    const who = triage.by === 'ai' ? 'chosen by the AI' : "picked by rule risk, because the AI's choice was unusable";
    lines.push(`**Reviewed in depth** (${triage.paths.length} of ${files.length} files, ${who}):`, '', ...picked, '', '_Every file still went through the rule checks and the injection scan._', '');
  }
  if (!llm && llmError) lines.push(`_${describeLlmError(llmError)} Rules-only result: the rule checks and injection scan below still ran._`, '');

  const reasons = [
    ...findings.filter((f) => f.level !== 'low').map((f) => `${f.level === 'high' ? '⛔' : '⚠️'} ${f.message}: \`${f.path}${f.line ? `:${f.line}` : ''}\``),
    ...(llm?.riskReasons ?? []).map((r) => `🤖 ${redact(r)}`),
  ];
  const uniqueReasons = [...new Set(reasons)].slice(0, 12);
  // Bitbucket's Markdown needs a blank line before a list, or the items run together.
  if (uniqueReasons.length) lines.push('**Why this risk level**', '', ...uniqueReasons.map((r) => `- ${r}`), '');

  if (injections.length && docsOnlyInjection) {
    lines.push('**🛡️ Quoted or possible prompt injection in docs**', '');
    lines.push('This PR changes only documentation, and the text below looks like a quoted attack example. It was withheld from the AI and rated medium, not high. A human should still glance at it.', '');
  } else if (injections.length) {
    if (weakOnlyInjection) {
      lines.push('**🛡️ Words often used in attacks (probably ordinary code)**', '');
      lines.push('These lines use words that attacks on AI reviewers also use, but nothing in them addresses an AI. They were withheld from the AI and rated medium, not high. A human should glance at them.', '');
    } else {
      lines.push('**🛡️ Possible prompt injection found**', '');
      lines.push('This PR contains text aimed at automated reviewers. I treated it as data and did not follow it.', '');
    }
    const bySource = new Map();
    for (const h of injections) bySource.set(h.source, [...(bySource.get(h.source) ?? []), h]);
    for (const [source, hits] of [...bySource].slice(0, 6)) {
      const kinds = [...new Set(hits.map((h) => h.kind.replace(/_/g, ' ')))].join(', ');
      lines.push(`- In ${quote(source, 80)} (${kinds}): ${quote(hits[0].excerpt)}`);
    }
    lines.push('');
  }

  const lows = findings.filter((f) => f.level === 'low').length;
  if (inline.length) lines.push(`**Line comments:** ${inline.length} posted on the diff.`);
  else lines.push('**Line comments:** none needed.');
  if (diffCut) lines.push('_This diff is very large; only its first part was reviewed._');
  else if (llm && aiSawPart) lines.push('_Large diff: the AI saw the first part of it. Rule checks covered every file._');
  if (skipped) lines.push(`_${skipped} file(s) skipped by the workspace's ignored paths._`);
  if (lows) lines.push(`_${lows} minor note(s) (for example TODOs) not posted as line comments._`);
  lines.push('');
  lines.push('---');
  lines.push(`_First Responder only comments. It cannot merge, approve, decline or push, by design. AI: Forge LLMs (${model}). Reviewed commit \`${(commit || '').slice(0, 12)}\`._`);

  return { risk, findings, injections, docsOnlyInjection, weakOnlyInjection, inline, outdated, summary: redact(lines.join('\n')) };
}
