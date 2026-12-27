# Bot repair notes (deploy AFTER the website and bot service)
Destination: root of the bot repository (the one saved in Admin). Copy these files over it, keeping folders.
No new dependencies, lockfile changes or migrations. Commit, then redeploy each server.

- `.pair <number>` puts a bot on an empty server; `.pair` alone resumes one that already has a number.
- View Once delivery: WhatsApp normally withholds it from web-type linked devices. To try the experimental Android
  identity, set `WA_BROWSER_PROFILE=android` on the BOT SERVICE, redeploy the server, then use Re-pair on the website.
  It applies to every server redeployed while set, and existing links keep their old identity until re-paired.
- Incognito stops this device's receipts only. The phone's own receipts cannot be suppressed by the bot.
- Tests: `npm test` (mocked).
