'use strict';
/*
 * ".premsticker on": every sticker the owner sends from their phone is sent again marked premium, and the ordinary
 * copy is deleted. Nothing is replied in the chat. If anything fails, the original sticker is simply left as it is.
 */
const handled = new Set();
const FRESH_MS = 2 * 60 * 1000;

// Older protocol definitions do not know "premium", so it is added to the encoder only when it would be lost.
function ensurePremiumField(proto) {
	const Sticker = proto.Message.StickerMessage;
	if (Sticker.__esPremium) return;
	Sticker.__esPremium = true;
	if (Sticker.encode(Sticker.fromObject({ premium: 1 })).finish().length) return;
	const encode = Sticker.encode.bind(Sticker);
	const fromObject = Sticker.fromObject.bind(Sticker);
	Sticker.encode = (message, writer) => {
		const out = encode(message, writer);
		if (message?.premium) out.uint32(192).int32(message.premium);
		return out;
	};
	Sticker.fromObject = (object) => {
		const out = fromObject(object);
		if (object?.premium) out.premium = object.premium;
		return out;
	};
}

const stickerOf = (message) => (message?.ephemeralMessage?.message || message)?.stickerMessage;

async function onSticker(sock, msg, deps = {}) {
	const sticker = stickerOf(msg.message);
	// Lottie stickers are a different format, and View Once is never resent.
	if (!sticker || !msg.key?.fromMe || sticker.isLottie || sticker.premium || handled.has(msg.key.id)) return false;
	const sentAt = Number(msg.messageTimestamp) * 1000;
	if (sentAt && Date.now() - sentAt > FRESH_MS) return false; // never rework old stickers after a reconnect
	handled.add(msg.key.id);
	if (handled.size > 500) handled.delete(handled.values().next().value);

	const baileys = deps.baileys || require('@whiskeysockets/baileys');
	const chat = deps.to || msg.key.remoteJid;
	ensurePremiumField(baileys.proto);
	const data = await baileys.downloadMediaMessage({ key: msg.key, message: { stickerMessage: sticker } }, 'buffer', {}, { logger: { info() {}, warn() {}, error() {}, debug() {}, trace() {}, child() { return this; } }, reuploadRequest: sock.updateMediaMessage });
	const { stickerMessage } = await baileys.prepareWAMessageMedia({ sticker: data, isAnimated: !!sticker.isAnimated }, { upload: sock.waUploadToServer });
	Object.assign(stickerMessage, { isAnimated: !!sticker.isAnimated, premium: 1 });
	if (sticker.width) stickerMessage.width = sticker.width;
	if (sticker.height) stickerMessage.height = sticker.height;
	// Keeps a reply a reply, and a disappearing message disappearing.
	if (!deps.to && sticker.contextInfo) stickerMessage.contextInfo = sticker.contextInfo;
	const expiration = deps.to ? deps.expiration : sticker.contextInfo?.expiration;
	const out = baileys.generateWAMessageFromContent(chat, { stickerMessage }, { userJid: sock.user.id, ...(expiration ? { ephemeralExpiration: expiration } : {}) });
	handled.add(out.key.id);
	await sock.relayMessage(chat, out.message, { messageId: out.key.id });
	if (!deps.to) await sock.sendMessage(chat, { delete: msg.key });
	return true;
}

module.exports = { onSticker, ensurePremiumField };
