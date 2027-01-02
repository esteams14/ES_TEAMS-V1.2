# Bot repair notes (deploy AFTER the website and bot service)
Destination: root of the bot repository (the one saved in Admin). Copy these files over it, keeping folders.
No new dependencies, lockfile changes or migrations. Commit, then redeploy each server.

- `.pair <number>` puts a bot on an empty server; `.pair` alone resumes one that already has a number.
- View Once delivery: WhatsApp normally withholds it from web-type linked devices. The bot now uses a web identity
  for the first link and reconnects as Android after registration (`WA_BROWSER_PROFILE=android-after-pairing`, the
  default). Existing links may need one Re-pair from the website before WhatsApp treats them as Android. Set
  `WA_BROWSER_PROFILE=windows-firefox` to restore the old web-only identity.
- Incognito stops this device's receipts only. The phone's own receipts cannot be suppressed by the bot.
- Tests: `npm test` (mocked).

## Experimental features (not yet verified on real WhatsApp)
GenAI replies: send `.genai test`, look from ANOTHER phone, then `.genai use <letter>` and `.genai on`. `.genai off` reverts.
A send that WhatsApp accepts but does not draw cannot be detected, so the fallback only covers send errors.
Premium sticker: the built-in link expired on 23 Oct 2026. Reply to a premium sticker with `.stickerprem set` once, then
reply to any message with `.stickerprem react`.

## Settings and protections
`.settings` lists every ON/OFF setting. New: antiedit, anticallvoice, anticallvideo, antibug (alerts only).
Settings survive restarts only when MONGODB_URI / SESSION_MONGO_URI is set.
Always on: unsafe-payload filter and send pacing (20 per chat and 60 total per minute, repeat and mass-send blocking).
Commands that call relayMessage directly (some sticker features) are not paced. No tool can guarantee against a ban.
Anti-delete/edit only recovers messages received since the bot last started (last 1000, held in memory).
GenAI variants changed: run `.genai test` again (A-D). Default is B.

## Latest changes
- Anti-edit now also listens to messages.update (where Baileys reports edits). Copies go to your own DM, like anti-delete.
- `.addmeta`: group only; sender and bot must be admins. WhatsApp may refuse it by account or region.
- Reply ❤️ to a View Once: same as .vv, nothing is sent to the chat. Failures are reported in your own DM.

## HTML Cards (.htmlcard) -- new
`.htmlcard <title> | <html>` sends your existing GenAI rich-response envelope with an HTML primitive instead of
plain text. Whether any WhatsApp client renders the HTML, or honors "nixel.dev" as a trusted source, is unverified --
check on a real device. ".fakemsg"/".fake"/".editmsg" (message forgery targeting another message's own ID) was not
implemented; see the chat reply for why.
