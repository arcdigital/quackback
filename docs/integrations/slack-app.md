# Slack workspace assistant

Quackback answers linked teammates in channel threads and DMs, and proposes feedback posts or internal tickets for a teammate to approve. Workspace assistant knowledge, tools, and instructions are internally managed defaults; the only tenant control is **AI assistant in Slack** on the Slack integration card. Customer support and Copilot settings remain separate. The Slack deployment is off by default.

## Self-hosted setup

1. Create a Slack app from [the manifest](./slack-app-manifest.json). Replace `https://YOUR_HOST` in the OAuth redirect URL with your browser-facing `BASE_URL`.
2. Replace `https://YOUR_WEBHOOK_HOST` in all four request URLs with `WEBHOOK_BASE_URL` (or `BASE_URL` when unset). Slack sends signed POSTs to `/api/integrations/slack/hooks/{events,interactions,commands,options}`.
3. Under Settings → Integrations → Slack, save the app's Client ID, Client Secret and Signing Secret. Leave `INTEGRATION_OAUTH_GATEWAY_URL` unset. Single tenancy accepts direct Slack signatures without gateway authentication.
4. Connect Slack. If already connected, reconnect to grant the assistant scopes. Enable **AI assistant in Slack** on the integration card.
5. Invite the app to a channel and mention it in a thread, DM it, or use `/quackback` or `/icshelpbot`. The **Send to Quackback** message shortcut proposes feedback. Both slash commands reply only to the person who invoked them.

A Slack user's email must match exactly one verified Quackback member or administrator. Existing links are checked against current membership on every turn. Deleted users, bots, ambiguous emails and former members do not gain team knowledge. Custom Quackback permissions govern assistant use and approval. Manual linking and public answers for unlinked users are not included.

The **Approve** and **Reject** buttons check the acting member's permissions. Writes always require approval. Conversation-only controls and connector writes are unavailable on Slack in this release. Tickets created from Slack are internal back-office tickets. Feedback citations and links respect the tenant host.

## Changelog notifications

In **Settings → Integrations → Slack → Notification routing**, add or expand a channel and enable **Changelog published**. Under **Changelog categories**, select any labels that should go to that channel. An entry matching several selected labels goes to the channel once. **All categories** includes unlabeled entries and is the default for existing channels. Each channel has its own selection.

Announcements link to the release and include the full notes, featured and inline images, and portal-visible linked feedback. Long releases continue in a thread. For private Quackback uploads, grant the bot `files:write`, reinstall the Slack app and reconnect it in Quackback. Allow HTTPS egress to `files.slack.com` for uploads. Supported PNG, JPEG, and GIF images are stored in Slack. Other stored images link back to the release.

## Slack platform configuration

The manifest uses `features.agent_view.agent_description`; the current manifest reference does not list an `enabled` field. Enable the agent experience in the Slack console and confirm the app has `assistant:write`. OAuth requests explicitly include and validate `assistant:write` alongside the other required bot scopes.

Status calls use `agents.sessions.setStatus` with `channel_id`. Suggested prompts use `assistant.threads.setSuggestedPrompts` without `thread_ts` for the agent view. Feedback buttons use `context_actions`. References checked 2026-09-05: [manifest](https://docs.slack.dev/reference/app-manifest/), [agent sessions](https://docs.slack.dev/ai/agent-sessions/), [suggested prompts](https://docs.slack.dev/reference/methods/assistant.threads.setSuggestedPrompts/), [feedback buttons](https://docs.slack.dev/reference/block-kit/block-elements/feedback-buttons-element/).

`agent_session_stopped` is subscribed so Slack shows a native Stop button while the session is `processing`. The HTTP ack aborts the in-flight turn immediately (the `slack-hook` queue is serial and would otherwise wait). The worker then sets the session `active` and confirms. Native title-change and contextual channel events remain omitted rather than displaying controls with no handler. Options return an empty synchronous list because v1 has no remote-select controls. Enterprise Grid org installs, token rotation and Socket Mode are disabled.

## Cloud deployment

See [the integration gateway runbook](./integration-gateway-rollout.md). The shared app uses `app.quackback.io` URLs in place of `YOUR_HOST`. Every workspace database keeps its own assistant configuration, member links, pending actions and deduplication receipts. Shared OAuth client/signing credentials are Railway environment variables on CP and the fleet. Tenant installation tokens remain isolated in workspace databases.
