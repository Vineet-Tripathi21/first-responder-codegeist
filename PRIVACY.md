# First Responder for Bitbucket: Privacy Policy

Last updated: 9 December 2026

First Responder is a Forge app for Bitbucket Cloud. It reviews pull requests and posts comments on them. This
policy explains what data it uses and where that data goes.

## Where the app runs

First Responder runs entirely on Atlassian's Forge platform ("Runs on Atlassian"). It does not send data to any
server outside Atlassian, and it has no external network access configured.

## What data the app reads

When a pull request is opened or updated in a workspace where the app is installed, the app reads:

- the pull request's title, description, state, source commit and link;
- the pull request's diff (the changed code);
- the app's own earlier comments on that pull request.

## What the app does with it

- **Rule checks and a prompt-injection scan** run in the app's Forge functions.
- **AI review:** unless a workspace admin turns AI review off, the title, description and added lines of the diff
  (with any text flagged as a possible prompt injection removed) are sent to an Atlassian-hosted large language model
  through Forge LLMs. Atlassian provides and operates that model; see Atlassian's own privacy policy and Forge
  documentation for how Forge LLMs handles requests.
- **Comments:** the app posts its review as comments on the pull request. Secret-shaped strings (such as API keys and
  private keys) are replaced with `[REDACTED]` before posting.

## What the app stores

In Forge storage, inside the Atlassian app's data location and partitioned per installation, the app keeps:

- for each reviewed pull request: the reviewed commit, risk level, the reasons for it, a short summary, the names of
  places where possible prompt injection was found, the number of line comments, the AI model used, token counts,
  the review time and the pull request link;
- the workspace's First Responder settings (pause, merge-check strictness, AI on/off, model, daily AI limit,
  ignored paths);
- a daily count of AI reviews.

The app does not store user account IDs, email addresses or other personal profile data. Forge's platform logs
record which account saved the settings, for troubleshooting.

## Retention

Stored data stays in Forge storage while the app is installed. When the app is uninstalled, Forge storage is
handled under Atlassian's Forge data-retention rules.

## Sharing

The app does not sell or share data with anyone. Data is processed only by Atlassian's Forge platform, as described
above.

## Contact

Questions about this policy: SUPPORT_CONTACT_TO_FILL_IN
