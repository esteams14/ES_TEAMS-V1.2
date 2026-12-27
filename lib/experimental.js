'use strict';
const botSettings = require('./botSettings');
const genai = require('./genaiMessage');
const premium = require('./premiumSticker');

const NAMES = ['genai', 'stickerprem'];

async function handle(command, { sock, m, requireOwner }) {
	if (!NAMES.includes(command)) return false;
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
		await genai.sendGenAIMessage(sock, m.chat, m.args.join(' '), { variant: settings.genaiVariant || 'a', viewer: true });
		return true;
	}
	await global.saveBotSettings?.();
	await m.reply('GenAI replies (experimental): ' + (settings.genai ? 'ON' : 'OFF') + ', variant ' + (settings.genaiVariant || 'a').toUpperCase() + '\n' + prefix + 'genai test | use <letter> | on | off | <text>', { linkPreview: null });
	return true;
}

module.exports = { NAMES, handle };
