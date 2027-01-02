'use strict';
/*
 * ".autovoice on": every voice note the owner records on their phone is sent again with a designed waveform and the
 * very long display length, and the ordinary copy is deleted. Nothing is replied. If sending fails, the original stays.
 */
const { DESIGNS, LONG_SECONDS } = require('./extraSends');

const handled = new Set();
const FRESH_MS = 2 * 60 * 1000;
let turn = 0;

const voiceOf = (message) => (message?.ephemeralMessage?.message || message)?.audioMessage;

async function onVoice(sock, msg, settings = {}, deps = {}) {
	const voice = voiceOf(msg.message);
	// Only voice notes recorded by the owner: not audio files, forwards or View Once.
	if (!voice?.ptt || !msg.key?.fromMe || voice.viewOnce || voice.contextInfo?.isForwarded || handled.has(msg.key.id)) return false;
	const sentAt = Number(msg.messageTimestamp) * 1000;
	if (sentAt && Date.now() - sentAt > FRESH_MS) return false; // never rework old voice notes after a reconnect
	handled.add(msg.key.id);
	if (handled.size > 500) handled.delete(handled.values().next().value);

	const baileys = deps.baileys || require('@whiskeysockets/baileys');
	const chat = deps.to || msg.key.remoteJid;
	const data = await baileys.downloadMediaMessage({ key: msg.key, message: { audioMessage: voice } }, 'buffer', {}, { logger: { info() {}, warn() {}, error() {}, debug() {}, trace() {}, child() { return this; } }, reuploadRequest: sock.updateMediaMessage });
	const mimetype = 'audio/ogg; codecs=opus';
	const { audioMessage } = await baileys.prepareWAMessageMedia({ audio: data, mimetype, ptt: true }, { upload: sock.waUploadToServer });
	const waveform = DESIGNS[Number(settings.voiceDesign) - 1] || DESIGNS[turn++ % DESIGNS.length];
	Object.assign(audioMessage, { ptt: true, mimetype, waveform, seconds: LONG_SECONDS });
	// Keeps a reply a reply, and a disappearing message disappearing.
	if (!deps.to && voice.contextInfo) audioMessage.contextInfo = voice.contextInfo;
	const expiration = deps.to ? deps.expiration : voice.contextInfo?.expiration;
	const out = baileys.generateWAMessageFromContent(chat, { audioMessage }, { userJid: sock.user.id, ...(expiration ? { ephemeralExpiration: expiration } : {}) });
	handled.add(out.key.id);
	await sock.relayMessage(chat, out.message, { messageId: out.key.id });
	if (!deps.to) await sock.sendMessage(chat, { delete: msg.key });
	return true;
}

module.exports = { onVoice };
