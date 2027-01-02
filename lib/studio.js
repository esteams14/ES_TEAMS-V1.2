'use strict';
/*
 * ".studio <chat>": stickers and voice notes you send to your own "Message yourself" chat are converted (premium sticker,
 * designed voice note) and delivered to the chosen chat. The chosen chat only ever receives the converted copy.
 */
const interactive = require('./interactive');

const bare = (jid) => String(jid || '').replace(/:\d+(?=@)/, '');
const me = (sock) => sock.decodeJid(sock.user.id);
const inner = (message) => message?.ephemeralMessage?.message || message?.audioStickerMessage?.message || message;
const isOwnChat = (sock, key) => {
	const mine = [sock.user?.id, sock.user?.lid].map(bare).filter(Boolean);
	return [key.remoteJid, key.remoteJidAlt].map(bare).some((jid) => jid && mine.includes(jid));
};

/** True when the message belongs to the studio, so the normal send-then-replace conversion leaves it alone. */
function handle(sock, msg, settings, deps = {}) {
	const target = settings.studio;
	const content = inner(msg.message);
	const sticker = content?.stickerMessage;
	const voice = content?.audioMessage?.ptt && content.audioMessage;
	if (!target?.jid || (!sticker && !voice) || !isOwnChat(sock, msg.key)) return false;
	const run = async () => {
		const expiration = target.jid.endsWith('@g.us') ? (await sock.groupMetadata(target.jid)).ephemeralDuration : 0;
		const options = { ...deps, to: target.jid, expiration };
		if (sticker) return (deps.sticker || require('./autoPremiumSticker').onSticker)(sock, msg, options);
		return (deps.voice || require('./autoVoice').onVoice)(sock, msg, settings, options);
	};
	run().catch((error) => console.warn('[studio]', error.message));
	return true;
}

async function command(sock, m, { card }) {
	const input = m.args.filter(Boolean).join(' ').trim();
	const entry = (global.db.settings[me(sock)] = global.db.settings[me(sock)] || {});
	const px = global.xprefix;
	if (input.toLowerCase() === 'off') {
		delete entry.studio;
		await global.saveBotSettings?.();
		return m.reply('ES TEAMS STUDIO is off.');
	}
	if (input) {
		const digits = input.replace(/[\s+()-]/g, '');
		if (/^\d{7,15}$/.test(digits)) {
			if (digits.startsWith('0')) throw new Error('Include the country code, without a leading 0.');
			const [found] = (await sock.onWhatsApp(digits + '@s.whatsapp.net')) || [];
			if (!found?.exists) throw new Error('That number is not on WhatsApp.');
			entry.studio = { jid: found.jid, name: digits };
		} else {
			const groups = Object.values(await sock.groupFetchAllParticipating());
			const exact = groups.filter((g) => g.subject?.toLowerCase() === input.toLowerCase());
			const matches = exact.length ? exact : groups.filter((g) => g.subject?.toLowerCase().includes(input.toLowerCase()));
			if (matches.length !== 1) throw new Error(matches.length ? 'More than one group matches:\n' + matches.slice(0, 10).map((g) => g.subject).join('\n') : 'No group with that name.');
			entry.studio = { jid: matches[0].id, name: matches[0].subject };
		}
		await global.saveBotSettings?.();
	}
	const on = entry.studio;
	const body = card('STUDIO', [['Sending to', on ? on.name : 'Off']], on ? 'Record a voice note or send a sticker in your own "Message yourself" chat. Only the converted copy goes to them.' : `Choose where to send:\n${px}studio 2348012345678\n${px}studio group name`);
	const buttons = [...(on ? [{ id: `${px}studio off`, text: '❌ TURN OFF' }] : []), { id: `${px}menu list`, text: '📂 OPEN MENU' }];
	await interactive.send(sock, m.chat, interactive.replyButtonsContent({ body, footer: String(global.wm), buttons }), { quoted: m }, () => m.reply(body), 'studio');
}

module.exports = { handle, command, isOwnChat };
