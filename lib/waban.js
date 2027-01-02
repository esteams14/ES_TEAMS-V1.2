'use strict';
/*
 * ".waban <number>": a Premium/Business Premium feature for reporting a scammer.
 *
 * It sends five WhatsApp spam reports through the same spam_list IQ that WhatsApp Web uses, then blocks and
 * unblocks the number three times. Report failures are counted and shown instead of being reported as success.
 */
const { isConfiguredOwner } = require('./ownerIdentity');
const { reportTarget } = require('./spamReport');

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

async function runReports(sock, pending, deps) {
	const attempts = Number.isInteger(deps.reportAttempts) ? deps.reportAttempts : 5;
	let sent = 0;
	let lastError = null;
	for (let attempt = 0; attempt < attempts; attempt++) {
		try {
			await reportTarget(sock, pending.reportJid || pending.jid);
			sent++;
		} catch (error) {
			lastError = error;
		}
		if (attempt < attempts - 1) await pause(deps.reportWait ?? 1200);
	}
	return { attempts, sent, lastError };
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
		const report = await runReports(sock, pending, deps);
		await runCycles(sock, pending, deps);
		const reportLine = report.sent === report.attempts
			? `Reports sent: ${report.sent}/${report.attempts}`
			: `Reports sent: ${report.sent}/${report.attempts}${report.lastError ? ` (last error: ${report.lastError.message})` : ''}`;
		return m.reply(`*ES TEAMS WABAN*\n\n✅ Done.\nTarget: ${pending.number}\n${reportLine}\nAction: blocked and unblocked 3 times.`);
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
	entry.wabanPending = { number: raw, jid: found.jid, reportJid: jid, chat: m.chat, requestedBy: who(m), at: Date.now() };
	await global.saveBotSettings?.();

	const body = `*ES TEAMS WABAN*\n\nTarget: ${raw}\n\nThis will report this number 5 times, then block and unblock it 3 times.`;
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
