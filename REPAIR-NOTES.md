# Bot repair notes (deploy AFTER the website and bot service)
Destination: root of the bot repository (the one saved in Admin). Copy these files over it, keeping folders.
No new dependencies, lockfile changes or migrations. Commit, then redeploy each server.

- `.pair <number>` puts a bot on an empty server; `.pair` alone resumes one that already has a number.
- View Once delivery: WhatsApp normally withholds it from web-type linked devices. To try the experimental Android
  identity, set `WA_BROWSER_PROFILE=android` on the BOT SERVICE, redeploy the server, then use Re-pair on the website.
  It applies to every server redeployed while set, and existing links keep their old identity until re-paired.
- Incognito stops this device's receipts only. The phone's own receipts cannot be suppressed by the bot.
- Tests: `npm test` (mocked).

## Experimental features (not yet verified on real WhatsApp)
GenAI replies: send `.genai test`, look from ANOTHER phone, then `.genai use <letter>` and `.genai on`. `.genai off` reverts.
A send that WhatsApp accepts but does not draw cannot be detected, so the fallback only covers send errors.
Premium sticker: the built-in link expired on 23 Oct 2026. Reply to a premium sticker with `.stickerprem set` once, then
reply to any message with `.stickerprem react`.
