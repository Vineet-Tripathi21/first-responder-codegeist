# Safety design

First Responder reads code written by other people, including people who may try to manipulate an AI reviewer.
Everything below is enforced in code. The model's prompt also asks it to be careful, but nothing depends on that.

## 1. It cannot take irreversible actions

- The app calls only these Bitbucket endpoints (`src/bitbucket.js`): read a pull request, read its diff, list its
  comments, create a comment, update its own comment. There is no merge, approve, decline, push, branch or settings
  call anywhere in the code.
- Its scopes match: read pull requests and repositories, write pull request comments, and app storage. It has no
  repository write scope, so it could not push even if the code tried.
- The merge check can only say "no". It never merges anything, and it only blocks a merge if a workspace admin
  marks it Required.

## 2. The model is advisory, and its output is checked

- The model receives a prompt and returns text. It has no tools and cannot call anything.
- The reply must be JSON. Code keeps only well-formed fields, drops comments on lines the PR did not add, limits
  lengths, and retries once if the JSON is broken (`src/llm.js`).
- Rule checks run before the model and can only raise the risk level. The model cannot talk a high-risk change down.
- If the model is unavailable, blocked, turned off or over the daily limit, the rule checks still run and the summary
  says why the AI part was skipped.

## 3. Prompt injection

- The title, description and diff are wrapped in `<untrusted-…>` tags with a random nonce, so content cannot fake the
  closing tag (`src/injection.js`).
- A scanner looks for instructions aimed at AI reviewers, fake system messages, hidden HTML and comments, invisible
  Unicode and base64-encoded instructions. Hits are reported in the summary, raise the risk to high, and fail the
  merge check.
- Flagged lines (and a flagged title or description) are replaced with a placeholder before the prompt is built, so
  the model reviews the code without being handed the attack. In testing, Atlassian's own AI moderation blocked
  prompts that contained the raw attack text; withholding it lets the AI review go ahead.
- The scanner is a tripwire, not the boundary. The boundary is section 1: even a fully fooled model can only produce
  a comment.

## 4. Secrets

- Anything secret-shaped (AWS, GitHub, Google, Slack, OpenAI-style and Atlassian tokens, private keys) is replaced
  with `[REDACTED]` before a comment is posted or a result is stored (`src/redact.js`).
- The model is told not to repeat secrets, and its output is redacted anyway.

## 5. Human control

- **Pause switch:** workspace admins can pause First Responder from its settings page. No reviews are queued, and the
  merge check passes with a "paused" note, so a misbehaving bot can never hold a team up.
- Settings can only be read or changed from the settings page, which Bitbucket shows only to workspace admins. Each
  change is logged with the account that made it.
- Merge-check strictness, the AI model, AI on/off, the daily AI limit and ignored paths are all admin settings.

## 6. Limits

- At most 8 line comments per review, one comment per line, updated in place.
- Diffs over 2,000,000 characters are cut; the model sees at most about 12,000 characters of added lines. The summary
  says when either happens.
- A daily cap on AI reviews per workspace (default 100) bounds the cost.

## Known gaps

- The injection scanner is pattern-based and can be evaded. It is a tripwire; the boundary is that the app can only
  comment.
- Line numbers come from the diff the app read; if a branch moves during a review, the next commit's review
  replaces the comments.
- A pull request that only edits its description does not trigger a new review of the same commit; use
  "Re-run review" on the card.
