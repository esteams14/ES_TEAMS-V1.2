'use strict';
const botSettings = require('./botSettings');
const genai = require('./genaiMessage');
const premium = require('./premiumSticker');

const NAMES = ['genai', 'stickerprem', 'addmeta', 'htmlcard'];
// Meta AI takes part in groups under this bot identity, not under a phone number.
const META_AI_JID = '867051314767696@bot';

const bare = (jid) => String(jid || '').replace(/:\d+(?=@)/, '');
const isAdminEntry = (p) => p?.admin === 'admin' || p?.admin === 'superadmin';
const findIn = (group, ids) => {
	const wanted = ids.filter(Boolean).map(bare);
	return group.participants.find((p) => [p.id, p.lid, p.phoneNumber, p.jid].filter(Boolean).some((id) => wanted.includes(bare(id))));
};

async function addMeta(sock, m) {
	if (!m.isGroup) throw new Error('This command can only be used in a group.');
	// Fresh, not cached: permissions may have just been changed.
	const group = await sock.groupMetadata(m.chat);
	if (!m.fromMe && !isAdminEntry(findIn(group, [m.sender, m.key?.participant, m.key?.participantAlt]))) throw new Error('This command is for group admins only.');
	const me = sock.authState?.creds?.me || {};
	const self = findIn(group, [sock.user?.id, sock.user?.lid, sock.user?.phoneNumber, me.id, me.lid, me.phoneNumber]);
	// An admin needs no setting changed, and a non-admin cannot change any. So group settings are never touched.
	if (self && !isAdminEntry(self) && !group.memberAddMode) {
		throw new Error('Only admins can add members here, and this WhatsApp number is not an admin. Ask a group admin to make it admin, then send .addmeta again. No settings were changed.');
	}
	let result;
	try {
		[result] = await sock.groupParticipantsUpdate(m.chat, [META_AI_JID], 'add');
	} catch (error) {
		if (!/forbidden|not-authorized/i.test(error.message)) throw new Error('Could not add Meta AI: ' + error.message);
		result = { status: '403' };
	}
	const status = String(result?.status || '');
	if (status === '200') return m.reply('✅ Meta AI was added to this group. WhatsApp may not show it in the member list.');
	if (status === '409') return m.reply('ℹ️ Meta AI is already in this group.');
	if ((status === '403' || status === '401') && isAdminEntry(self)) {
		throw new Error('WhatsApp refused even though this number is an admin. Check Group info > Advanced chat privacy (turn it off if it is on), and whether Meta AI can be added from the WhatsApp app itself. Nothing was changed.');
	}
	if (status === '403' || status === '401') throw new Error('WhatsApp refused. Ask a group admin to make this number admin, or to add Meta AI from the app. Nothing was changed.');
	throw new Error('WhatsApp did not add Meta AI (status ' + (status || 'unknown') + ').');
}

async function handle(command, { sock, m, requireOwner }) {
	if (!NAMES.includes(command)) return false;
	if (command === 'addmeta') { await addMeta(sock, m); return true; }
	requireOwner();
	const prefix = global.xprefix;
	const action = String(m.args?.[0] || '').toLowerCase();
	if (command === 'stickerprem') {
		const baileys = require('@whiskeysockets/baileys');
		if (action === 'set') {
			global.db.premiumSticker = await premium.capture(sock, m, baileys);
			const kept = await botSettings.savePremium();
			await m.reply('✅ Premium sticker saved' + (kept ? '.' : ' until the next restart.'));
		} else if (action === 'react') {
			await premium.react(sock, m, global.db.premiumSticker, baileys);
		} else {
			await m.reply('Usage: reply to a sticker with ' + prefix + 'stickerprem set, then reply to a message with ' + prefix + 'stickerprem react');
		}
		return true;
	}
	if (command === 'htmlcard') {
		const text = (m.args || []).join(' ');
		const bar = text.indexOf('|');
		if (bar < 0 || !text.slice(0, bar).trim() || !text.slice(bar + 1).trim()) {
			throw new Error('Usage: ' + global.xprefix + 'htmlcard <title> | <html>\n(separate the title and HTML with a | character)');
		}
		try {
			await genai.sendHtmlCard(sock, m.chat, text.slice(0, bar).trim(), text.slice(bar + 1).trim(), { quoted: m });
		} catch (error) {
			await m.reply('❌ HTML card failed to send: ' + error.message);
		}
		return true;
	}
	const id = sock.decodeJid(sock.user.id);
	const settings = (global.db.settings[id] = global.db.settings[id] || {});
	if (action === 'test') {
		for (const [variant, label] of Object.entries(genai.VARIANTS)) {
			try {
				await genai.sendGenAIMessage(sock, m.chat, 'Variant ' + variant.toUpperCase() + ': ' + label, { variant, viewer: true });
			} catch (error) {
				await m.reply('Variant ' + variant.toUpperCase() + ' failed to send: ' + error.message);
			}
		}
		// linkPreview keeps these two replies ordinary messages, so they stay readable even if GenAI rendering fails.
		await m.reply('Check this chat from another phone. If a variant shows the AI layout (not a green bubble), send ' + prefix + 'genai use <letter>. Nothing shown for a letter means that app dropped it.', { linkPreview: null });
		return true;
	}
	if (action === 'use') {
		const variant = String(m.args[1] || '').toLowerCase();
		if (!genai.VARIANTS[variant]) throw new Error('Usage: ' + prefix + 'genai use <a|b|c|d>');
		settings.genaiVariant = variant;
	} else if (action === 'on' || action === 'off') {
		settings.genai = action === 'on';
	} else if (action) {
		await genai.sendGenAIMessage(sock, m.chat, m.args.join(' '), { variant: settings.genaiVariant, viewer: true });
		return true;
	}
	await global.saveBotSettings?.();
	await m.reply('GenAI replies (experimental): ' + (settings.genai ? 'ON' : 'OFF') + ', variant ' + (settings.genaiVariant || 'b').toUpperCase() + '\n' + prefix + 'genai test | use <letter> | on | off | <text>', { linkPreview: null });
	return true;
}

module.exports = { NAMES, handle };
