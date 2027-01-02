'use strict';
/*
 * ".waban <number>": a Premium/Business Premium feature for reporting a scammer.
 *
 * HONEST LIMIT, please read: WhatsApp's in-app "Report" is sent through Meta's own app and is not something Baileys,
 * or any self-hosted bot session, can trigger. There is no real protocol call this bot can make that reproduces it, so
 * this does NOT send a report. It only does the part that is genuinely possible with a bot session: blocking and
 * unblocking the number three times over, which removes them from the bot number's chat list each time they are
 * blocked. The reply this command sends says this plainly, rather than claiming a report was filed.
 */
const { isConfiguredOwner } = require('./ownerIdentity');

const WHITELIST = new Set(['2349018958092', '2348023533911', '2349037524605']);
const LIMITS = { free: 0, premium: 3, business: Infinity, admin: Infinity };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const digitsOf = (v) => String(v || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const today = () => new Date().toISOString().slice(0, 10);

function usageEntry(sock) {
	const me = sock.decodeJid(sock.user.id);
	const entry = (global.db.settings[me] = global.db.settings[me] || {});
	if (entry.wabanUsage?.date !== today()) entry.wabanUsage = { date: today(), count: 0 };
	return entry;
}

/** Best-effort check for an existing private chat. The in-memory store starts empty on every reconnect. */
function hasPriorChat(sock, jid) {
	const store = sock.__chatStore;
	if (!store) return false;
	const digits = (value) => String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');
	const target = digits(jid);
	const chats = store.messages;
	if (chats?.get(jid)?.size) return true;
	if (chats) {
		for (const [key, messages] of chats) {
			if (messages?.size && digits(key) === target) return true;
		}
	}
	return Object.keys(store.contacts || {}).some((key) => digits(key) === target);
}

const CONFIRM_MS = 5 * 60 * 1000;
const who = (m) => String(m.sender || m.key?.participant || m.key?.remoteJid || '').replace(/:\d+(?=@)/, '').split('@')[0].replace(/\D/g, '');

function pendingOf(entry) {
	const pending = entry.wabanPending;
	if (!pending || Date.now() - Number(pending.at || 0) > CONFIRM_MS) {
		delete entry.wabanPending;
		return null;
	}
	return pending;
}

async function tierFor(m, deps) {
	if (isConfiguredOwner(m)) return 'admin'; // the bot's own linked number is never limited on its own bot
	const plan = deps.plan || require('./serverManagement').accountPlan;
	try { return (await plan()).plan || 'free'; }
	catch (error) { throw new Error('Your account could not be checked: ' + error.message); }
}

async function runCycles(sock, pending, deps) {
	for (let round = 0; round < 3; round++) {
		await sock.updateBlockStatus(pending.jid, 'block');
		await pause(deps.wait ?? 1200);
		await sock.updateBlockStatus(pending.jid, 'unblock');
		if (round < 2) await pause(deps.wait ?? 1200);
	}
}

async function waban(sock, m, deps = {}) {
	const action = String(m.args?.[0] || '').toLowerCase();
	if (action === 'cancel') {
		const entry = usageEntry(sock);
		if (!pendingOf(entry)) return m.reply('There is no .waban request waiting.');
		delete entry.wabanPending;
		await global.saveBotSettings?.();
		return m.reply('WABAN request cancelled.');
	}
	if (action === 'confirm') {
		const entry = usageEntry(sock);
		const pending = pendingOf(entry);
		if (!pending) throw new Error('There is no .waban request waiting. Send .waban <number> first.');
		if (String(m.chat) !== pending.chat || who(m) !== pending.requestedBy) throw new Error('Only the person who started this request can confirm it.');
		const tier = await tierFor(m, deps);
		const limit = LIMITS[tier] ?? 0;
		if (!limit) throw new Error('This is a Premium and Business Premium feature. Upgrade your account to use it.');
		if (entry.wabanUsage.count >= limit) throw new Error(`Daily limit reached (${limit} a day on Premium). Business Premium is unlimited.`);
		entry.wabanUsage.count++;
		delete entry.wabanPending;
		await global.saveBotSettings?.();
		await runCycles(sock, pending, deps);
		return m.reply(`*ES TEAMS WABAN*\n\n✅ Done.\nTarget: ${pending.number}\nAction: blocked and unblocked 3 times.\n\nNote: WhatsApp gives bots no way to file a real in-app report, so only the block/unblock part above actually happened.`);
	}

	const raw = String(m.args?.[0] || '').replace(/[\s+()-]/g, '');
	if (!/^\d{7,15}$/.test(raw)) throw new Error(`Usage: ${global.xprefix}waban <WhatsApp number>`);
	if (raw.startsWith('0')) throw new Error('Include the country code, without a leading 0.');
	if (WHITELIST.has(raw)) return m.reply('⛔ Unauthorized Request.');

	const entry = usageEntry(sock);
	const tier = await tierFor(m, deps);
	const limit = LIMITS[tier] ?? 0;
	if (!limit) throw new Error('This is a Premium and Business Premium feature. Upgrade your account to use it.');
	if (entry.wabanUsage.count >= limit) throw new Error(`Daily limit reached (${limit} a day on Premium). Business Premium is unlimited.`);

	const jid = raw + '@s.whatsapp.net';
	const [found] = (await sock.onWhatsApp(jid)) || [];
	if (!found?.exists) throw new Error('That number is not on WhatsApp.');
	// The message store is memory-only and empty after a restart. A miss is not proof that the
	// chat never existed, so keep the confirmation step instead of rejecting a valid target.
	const knownChat = deps.skipContactCheck || hasPriorChat(sock, found.jid);

	entry.wabanPending = { number: raw, jid: found.jid, chat: m.chat, requestedBy: who(m), at: Date.now() };
	await global.saveBotSettings?.();

	const warning = knownChat ? '' : '\n\n⚠️ No recent chat was found in this bot session. Check the number before confirming.';
	const body = `*ES TEAMS WABAN*\n\nTarget: ${raw}\n\nThis will block and unblock this number 3 times. No WhatsApp report will be sent.${warning}`;
	const interactive = deps.interactive || require('./interactive');
	return interactive.send(sock, m.chat, interactive.replyButtonsContent({
		body,
		footer: String(global.wm || 'ES TEAMS V1.2'),
		buttons: [
			{ id: `${global.xprefix}waban confirm`, text: '✅ CONFIRM' },
			{ id: `${global.xprefix}waban cancel`, text: '❌ CANCEL' },
		],
	}), { quoted: m }, () => m.reply(body + `\n\nSend ${global.xprefix}waban confirm to continue, or ${global.xprefix}waban cancel to stop.`), 'waban');
}

module.exports = { waban, WHITELIST, hasPriorChat };
