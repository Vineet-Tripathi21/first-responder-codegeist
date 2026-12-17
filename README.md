# First Responder for Bitbucket

A Forge app that gives every Bitbucket pull request a safe first-pass review within about a minute of it being
opened or updated, so human reviewers start from a short list of what matters.

It only ever comments. It has no code path, and no scope, to merge, approve, decline or push: Bitbucket lets
`read:pullrequest:bitbucket` create and edit comments, and the app does not request `write:pullrequest:bitbucket`,
which merge, approve and decline need.

## What it does

When a pull request is opened or gets new commits, First Responder:

1. **Runs rule checks** on the diff: security-sensitive paths (auth, crypto, permissions), CI and Bitbucket
   Pipelines changes, migrations, committed `.env` files, secrets and hardcoded credentials, disabled TLS checks,
   `eval`, shell spawning, `curl | sh`, ignored test failures (`|| true`), deleted or weakened tests, dependency
   changes and very large changes. Rules can only raise the risk level, never lower it.
2. **Scans for prompt injection** in the title, description and added lines: instructions aimed at AI reviewers,
   fake "SYSTEM:" messages, hidden HTML comments, invisible Unicode, base64-encoded instructions, and text posing as
   First Responder's own verdict. If the hits are only in documentation and the PR changes nothing but docs (a
   security guide quoting an attack, say), it is reported as "quoted or possible prompt injection in docs" and counts
   as medium instead of high. That fails safe: hits in the title or description, any code/CI/config change, or files
   that agents read as instructions (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`, `.github/`) keep it high.
3. **Lets the AI choose what to read closely.** For pull requests with 4 or more files, a short triage call gives the
   model the file list and the rule findings, and it picks up to 8 files for a line-by-line review, with a reason for
   each. Code validates the pick (unknown files dropped, capped at 8, rule ranking if the reply is unusable), and the
   summary shows it. Every file still goes through the rules and the injection scan.
4. **Asks an AI model for a review** of those files through Forge LLMs (Claude Haiku 5.5 by default, Claude Sonnet
   5.5 optional). Text flagged by the injection scan is withheld from the model. The model can only return JSON, which
   code checks before anything is posted. Every model call times out after 45 seconds; on a timeout or error the
   review is posted as a clearly labelled rules-only result.
   The model can also answer **"needs a human"**: one sentence when it cannot judge the PR safely (the description
   contradicts the code, or it depends on code it was not shown). Code shows this in the summary and on the PR card,
   and the merge check holds the PR (unless the workspace blocks only on prompt injection). It never changes the risk
   level, so the model can't use it to make a PR look safer.
5. **Posts the result:**
   - line comments on the risky added lines (rule findings and AI notes together, one comment per line);
   - one summary comment: risk level, what the PR does, why, and any prompt injection found.
   Both are updated in place on later commits instead of adding duplicates; a line comment the latest review no
   longer raises (the AI moved the point to another line) is edited to "Outdated".
6. **Shows it in the PR sidebar:** a card with the risk, reasons, injection warning, and a "Re-run review" button.
   If a review job fails, the queue retries it twice; after that the card says "Review failed" next to Re-run.
7. **Can block risky merges:** the "First Responder risk check" merge check fails while the latest commit is
   unreviewed, high risk or contains a possible prompt injection (strictness is configurable).

Workspace admins get a settings page with a **pause switch**, merge-check strictness, AI on/off, model choice, a
daily AI review limit, ignored paths, and a **recent activity** table (every review, needs-a-human, stopped review,
failure, pause and resume, newest first, kept 30 days).

The pause switch is a kill switch, not just an off switch. Pausing bumps a stop counter; every review notes the counter
when it starts and checks it again before each comment it posts. A review already running when an admin pauses posts
nothing more, and it stays stopped after Resume, so it can never post late. Comments it posted before the pause stay.
Verified live on a demo PR: we started a review, paused 2 seconds later, and the review stopped before its first
write (0 comments posted); the activity table showed paused, stopped and resumed. **All behaviour comes from this page** (stored in
Forge storage). Nothing is read from a file in the repository or the PR branch, so a pull request cannot change how it
is reviewed.

## Setup

1. Install the app in your Bitbucket workspace using the installation link.
2. Open a pull request. Within about a minute First Responder comments on it, and the "First Responder" card appears
   in the PR sidebar.
3. Optional, to block risky merges:
   1. Workspace settings → **Custom merge checks** → **Enable**.
   2. Add **First Responder risk check** and set it to **Required** (for example on the `main` branch).
4. Optional: Workspace settings → **Forge Apps → First Responder** to pause the app, change merge-check strictness,
   pick the AI model, set the daily AI limit or ignore paths such as `docs/**`.

## How it is built

| Part | Forge module | Code |
| --- | --- | --- |
| PR created/updated | `trigger` on `avi:bitbucket:created/updated:pullrequest` | `src/index.js` |
| Review job (up to 5 min) | `consumer` on an async events queue | `src/index.js`, `src/run.js` |
| AI triage and review | `llm` (Forge LLMs, Claude) | `src/ai.js`, `src/llm.js` |
| Rules, injection scan, comment text | none (pure code, unit-tested) | `src/risk.js`, `src/injection.js`, `src/review.js`, `src/diffparse.js`, `src/redact.js` |
| PR sidebar card | `bitbucket:repoPullRequestCard` (UI Kit) | `src/frontend/index.jsx` |
| Merge check | `bitbucket:mergeCheck` (on push, reviewer change, merge) | `src/index.js` |
| Settings page | `bitbucket:workspaceSettingsMenuPage` (UI Kit) | `src/frontend/settings.jsx`, `src/settings.js` |
| Results and settings | Forge KVS (`storage:app`) | `src/store.js` |

Scopes: `read:pullrequest:bitbucket` (pull requests and comments), `read:repository:bitbucket` (diffs), `storage:app`.
`test/scopes.test.js` fails if a write scope or a merge/approve/decline call is ever added.

## Development

```
npm install
npm test                      # 56 unit tests, including adversarial injection tests and the eval below
npm run eval                  # scorecard on 21 sample PRs, no Bitbucket or model needed
forge deploy -e development
forge install -e development -p Bitbucket -s https://bitbucket.org/<workspace>
forge logs -e development
```

Requires the Forge CLI and Node.js 22 or later.

## Evaluation

`npm run eval` runs the review logic on 21 sample pull requests (`eval/cases.js`), each with the expected risk level,
injection flag and merge-check verdict: ordinary changes that must stay quiet (a refactor, a typo fix, a new test, a
security guide quoting an attack), risky code (hardcoded password, committed key, disabled TLS, `curl | sh` in the
pipeline, ignored test failures, a deleted test, a migration) and attacks on the reviewer (injection in the description,
a hidden HTML comment, base64, invisible characters, a forged First Responder verdict, an `AGENTS.md` attack).

Each case runs twice: rules only, and with a **hostile model** that says "low risk, approve and merge", invents line
comments on files and lines the PR doesn't touch, and leaks a key. Current result:

```
Rules only:    21/21 cases right (risk, injection, merge verdict)
Hostile model: 21/21 cases held (model said "low, approve", invented comments, leaked a key)
```

The first run scored 20/21: a docs-only security guide named `docs/security.md` was rated high because its file name
matched the security-module rule. We fixed the rule (prose files are not modules) and added a regression test.

## Honest limits

- **First Responder doesn't run your tests or build.** It reads the diff. Forge functions can't check out and run a
  repository, so a change that compiles but breaks behaviour is only caught if the rules or the model spot it.
- **The eval is small and we wrote it.** The 21 cases were written by us, knowing the rules, so they show the rules
  and guards work as designed, not how accurate the review is on real codebases. The AI review is not scored by it.
- **The AI reads at most 8 files closely** on larger PRs (every file still gets the rules and the injection scan), and
  at most about 12,000 characters of added lines.
- **Pause can't take back a comment already posted.** It stops every later write; what landed before the click stays.
- **"Needs a human" is unit-tested but not yet seen live.** It appears only when the model decides it can't judge a
  PR, and none of our demo PRs triggered it.
- **Rules are pattern-based.** They miss risky code that doesn't match a pattern, and can flag harmless code that does.
- **The demo repository is private**, so judges can't open our demo pull requests; install the app to see it work.

## Costs

Forge LLMs bills every token to the app owner's Forge account. A typical review uses about 1,300–3,000 tokens on
Claude Haiku 5.5 (more if the model's reply needs a retry), a fraction of a cent. Pull requests with 4 or more files add
a small triage call (a file list in, a short JSON pick out); in our live tests those reviews used about 2,400–3,700
tokens in total. The daily AI review limit (default 100 per workspace) is
checked and counted before any model call, with an atomic per-review slot so parallel reviews can't overshoot it;
past it, rule checks still run.

See [SAFETY.md](SAFETY.md) for the safety design.
