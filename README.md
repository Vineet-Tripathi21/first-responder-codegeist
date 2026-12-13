# First Responder for Bitbucket

A Forge app that gives every Bitbucket pull request a safe first-pass review within about a minute of it being
opened or updated, so human reviewers start from a short list of what matters.

It only ever comments. It has no code path, and no permission, to merge, approve, decline or push.

## What it does

When a pull request is opened or gets new commits, First Responder:

1. **Runs rule checks** on the diff: security-sensitive paths (auth, crypto, permissions), CI and Bitbucket
   Pipelines changes, migrations, committed `.env` files, secrets and hardcoded credentials, disabled TLS checks,
   `eval`, shell spawning, `curl | sh`, ignored test failures (`|| true`), deleted or weakened tests, dependency
   changes and very large changes. Rules can only raise the risk level, never lower it.
2. **Scans for prompt injection** in the title, description and added lines: instructions aimed at AI reviewers,
   fake "SYSTEM:" messages, hidden HTML comments, invisible Unicode, and base64-encoded instructions.
3. **Asks an AI model for a review** through Forge LLMs (Claude Haiku 5.5 by default, Claude Sonnet 5.5 optional).
   Text flagged by the injection scan is withheld from the model. The model can only return JSON, which code checks
   before anything is posted.
4. **Posts the result:**
   - line comments on the risky added lines (rule findings and AI notes together, one comment per line);
   - one summary comment: risk level, what the PR does, why, and any prompt injection found.
   Both are updated in place on later commits instead of adding duplicates.
5. **Shows it in the PR sidebar:** a card with the risk, reasons, injection warning, and a "Re-run review" button.
6. **Can block risky merges:** the "First Responder risk check" merge check fails while the latest commit is
   unreviewed, high risk or contains a possible prompt injection (strictness is configurable).

Workspace admins get a settings page with a **pause switch** (stops all reviews at once), merge-check strictness,
AI on/off, model choice, a daily AI review limit, and ignored paths.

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
| AI review | `llm` (Forge LLMs, Claude) | `src/llm.js`, `src/run.js` |
| Rules, injection scan, comment text | none (pure code, unit-tested) | `src/risk.js`, `src/injection.js`, `src/review.js`, `src/diffparse.js`, `src/redact.js` |
| PR sidebar card | `bitbucket:repoPullRequestCard` (UI Kit) | `src/frontend/index.jsx` |
| Merge check | `bitbucket:mergeCheck` (on push, reviewer change, merge) | `src/index.js` |
| Settings page | `bitbucket:workspaceSettingsMenuPage` (UI Kit) | `src/frontend/settings.jsx`, `src/settings.js` |
| Results and settings | Forge KVS (`storage:app`) | `src/store.js` |

Scopes: `read:pullrequest:bitbucket`, `write:pullrequest:bitbucket` (comments), `read:repository:bitbucket` (diffs),
`storage:app`.

## Development

```
npm install
npm test                      # unit tests for the pure logic
forge deploy -e development
forge install -e development -p Bitbucket -s https://bitbucket.org/<workspace>
forge logs -e development
```

Requires the Forge CLI and Node.js 22 or later.

## Costs

Forge LLMs bills every token to the app owner's Forge account. A typical review uses about 1,300–3,000 tokens on
Claude Haiku 5.5 (more if the model's reply needs a retry), a fraction of a cent. The daily AI review limit (default 100 per workspace) caps the spend;
past it, rule checks still run.

See [SAFETY.md](SAFETY.md) for the safety design.
