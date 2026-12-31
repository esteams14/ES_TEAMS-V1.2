'use strict';
/*
 * ".update": redeploys this bot's own server through the website's existing redeploy pipeline.
 * The redeploy restarts the bot, so the request is saved and the new process reports the result.
 */
const isConfigured = () => !!(process.env.OWNER_UID && process.env.OWNER_TOKEN && process.env.OWNER_BOT_ID);
const BOOT = `${process.pid}-${Date.now()}`;
const digits = (v) => String(v || '').split('@')[0].split(':')[0].replace(/\D/g, '');
let timer;

const myEntry = (sock) => {
	const me = sock.decodeJid(sock.user.id);
	global.db.settings[me] = global.db.settings[me] || {};
	return global.db.settings[me];
};

function watch(sock, { sm = require('./serverManagement'), every = 30000, limit = 20 * 60000 } = {}) {
	clearTimeout(timer);
	const check = async () => {
		const entry = myEntry(sock);
		const pending = entry.pendingUpdate;
		if (!pending) return;
		let state = null;
		try { state = await sm.updateCheck(process.env.OWNER_BOT_ID); } catch {}
		let message = '';
		// Success is only reported by a process started after the request: the old one is still the old version.
		if (state?.upToDate && pending.boot !== BOOT) message = `✅ Update finished. Your server now runs version ${state.current}.`;
		else if (state?.failed && !state.deploying) message = '❌ The update failed. Open the server on the website to see the console, then try again.';
		else if (Date.now() - pending.at > limit) message = '⚠️ The update has not been confirmed. Check the server on the website.';
		if (message) {
			delete entry.pendingUpdate;
			await global.saveBotSettings?.();
			await sock.sendMessage(pending.chat, { text: '*ES TEAMS V1.2 UPDATE*\n\n' + message }).catch(() => {});
			return;
		}
		timer = setTimeout(check, every);
		timer.unref?.();
	};
	timer = setTimeout(check, every);
	timer.unref?.();
}

// Only the linked account itself: the number this bot is paired with.
const isLinkedAccount = (sock, m) => !!m.key?.fromMe || [m.sender, m.key?.participantAlt, m.key?.remoteJidAlt].some((id) => digits(id) && digits(id) === digits(sock.user.id));

async function update(sock, m, deps = {}) {
	const sm = deps.sm || require('./serverManagement');
	if (!isLinkedAccount(sock, m)) throw new Error('Only the number this bot is linked to can update it.');
	if (!isConfigured()) throw new Error('This bot is not a website server, so it cannot update itself. Redeploy it where you host it.');
	const id = process.env.OWNER_BOT_ID;
	const state = await sm.updateCheck(id);
	if (state.deploying) return m.reply('⏳ An update is already in progress.');
	if (state.upToDate) return m.reply(`✅ Already up to date (version ${state.current}).`);
	const entry = myEntry(sock);
	entry.pendingUpdate = { chat: m.chat, at: Date.now(), boot: BOOT };
	await global.saveBotSettings?.();
	await m.reply(`🚀 ${state.failed ? 'Rebuilding your server' : 'Update found'}${state.latest ? ' (' + state.latest + ')' : ''}. Redeploying now.\nYour session and settings are kept. The bot will restart, then confirm here.`);
	try {
		const result = await sm.updateServer(id);
		if (result?.upToDate) { delete entry.pendingUpdate; return m.reply('✅ Already up to date.'); }
	} catch (error) {
		delete entry.pendingUpdate;
		await global.saveBotSettings?.();
		throw error;
	}
	watch(sock, deps);
}

/** Called on every connection: finishes reporting an update that restarted the bot. */
const resume = (sock, deps) => { if (myEntry(sock).pendingUpdate) watch(sock, deps); };

module.exports = { update, resume, isLinkedAccount };
