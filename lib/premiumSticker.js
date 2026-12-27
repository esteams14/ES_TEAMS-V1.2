'use strict';
/*
 * EXPERIMENTAL: sends an animated premium sticker attached to another message (association type 11).
 * WhatsApp media links expire, so the owner can capture a sticker once (.stickerprem set); it is then uploaded again
 * for every use and never depends on an old link.
 */
const { getStoredWAMessage } = require('./viewOnceMessageStore');

const MAX_BYTES = 1024 * 1024;
const DEFAULT_STICKER = {
	url: 'https://mmg.whatsapp.net/v/t62.15575-24/818766779_1129097639778153_6590267083545743956_n.enc?ccb=11-4&oh=01_Q5Aa5gHNe2HdbLE-cWkJXND2kbQ-dPCK_OUE8yMZftwYLe7BsQ&oe=6ADAC196&_nc_sid=5e03e0&mms3=true',
	fileSha256: 'Uoa2mnXeustnlPHuKU4SBDRzKn/Tfi7Yn8zDAbYCnos=',
	fileEncSha256: 'L2lSGKLAk7SXkVhBHuNwy2gyET1OhAcR8O7hTmFx0Ss=',
	mediaKey: 'rsI+FYArjYdzSdlGH4R6G5OUviYNZmBrFvoAitAlI7U=',
	mimetype: 'application/was',
	directPath: '/v/t62.15575-24/818766779_1129097639778153_6590267083545743956_n.enc?ccb=11-4&oh=01_Q5Aa5gHNe2HdbLE-cWkJXND2kbQ-dPCK_OUE8yMZftwYLe7BsQ&oe=6ADAC196&_nc_sid=5e03e0',
	isLottie: true,
};
const linkExpired = (url, now = Date.now()) => {
	const hex = /[?&]oe=([0-9a-f]+)/i.exec(url || '')?.[1];
	return !!hex && parseInt(hex, 16) * 1000 <= now;
};

function contextOf(m) {
	return [m.msg?.contextInfo, ...Object.values(m.message || {}).map((c) => c?.contextInfo)].find((c) => c?.stanzaId);
}

/** The key of the message being replied to, not of the command itself. */
function targetKey(sock, m, ctx, jidNormalizedUser) {
	const mine = [sock.user?.id, sock.user?.lid].filter(Boolean).map((id) => jidNormalizedUser(id));
	return {
		remoteJid: m.chat,
		fromMe: !!ctx.participant && mine.includes(jidNormalizedUser(ctx.participant)),
		id: ctx.stanzaId,
		...(m.isGroup && ctx.participant ? { participant: ctx.participant } : {}),
	};
}

const stickerIn = (message) => {
	const inner = message?.ephemeralMessage?.message || message;
	const lottie = inner?.lottieStickerMessage?.message?.stickerMessage;
	return lottie ? { sticker: lottie, wrapped: true } : inner?.stickerMessage ? { sticker: inner.stickerMessage, wrapped: false } : null;
};

async function capture(sock, m, baileys) {
	const ctx = contextOf(m);
	const stored = ctx && getStoredWAMessage(sock.__viewOnceMessageStore, { remoteJid: m.chat, id: ctx.stanzaId });
	const found = stickerIn(stored) || stickerIn(ctx?.quotedMessage);
	if (!found) throw new Error('Reply to the premium sticker you want to save with .stickerprem set');
	if (!found.sticker.mediaKey) throw new Error('That sticker copy has no media key. Forward the sticker to this chat and reply to the new copy.');
	let data;
	try {
		data = await baileys.downloadMediaMessage({ key: { remoteJid: m.chat, id: ctx.stanzaId, participant: ctx.participant }, message: { stickerMessage: found.sticker } }, 'buffer', {}, { logger: { info() {} }, reuploadRequest: sock.updateMediaMessage });
	} catch (error) {
		throw new Error('Could not download that sticker (the link may have expired): ' + error.message);
	}
	if (!data?.length || data.length > MAX_BYTES) throw new Error('That sticker is empty or larger than 1 MB.');
	const { mimetype, isLottie, isAnimated, premium, width, height } = found.sticker;
	return { data: data.toString('base64'), wrapped: found.wrapped, fields: { mimetype, isLottie: !!isLottie, isAnimated: !!isAnimated, premium: premium || 0, width, height } };
}

async function buildSticker(sock, saved, baileys, now) {
	if (!saved) {
		if (linkExpired(DEFAULT_STICKER.url, now)) throw new Error('The built-in sticker link has expired. Reply to a premium sticker with .stickerprem set, then try again.');
		const bytes = ['fileSha256', 'fileEncSha256', 'mediaKey'];
		return { stickerMessage: { ...DEFAULT_STICKER, ...Object.fromEntries(bytes.map((k) => [k, Buffer.from(DEFAULT_STICKER[k], 'base64')])) } };
	}
	const prepared = await baileys.prepareWAMessageMedia({ sticker: Buffer.from(saved.data, 'base64'), mimetype: saved.fields.mimetype }, { upload: sock.waUploadToServer });
	const stickerMessage = Object.assign(prepared.stickerMessage, Object.fromEntries(Object.entries(saved.fields).filter(([, v]) => v !== undefined && v !== null)));
	return saved.wrapped ? { lottieStickerMessage: { message: { stickerMessage } } } : { stickerMessage };
}

async function react(sock, m, saved, baileys, now = Date.now()) {
	const ctx = contextOf(m);
	if (!ctx) throw new Error('Reply to the message you want to react to with .stickerprem react');
	const content = {
		messageContextInfo: { messageAssociation: { associationType: 11, parentMessageKey: targetKey(sock, m, ctx, baileys.jidNormalizedUser) } },
		...(await buildSticker(sock, saved, baileys, now)),
	};
	await sock.relayMessage(m.chat, content, {});
}

module.exports = { capture, react, linkExpired, DEFAULT_STICKER };
