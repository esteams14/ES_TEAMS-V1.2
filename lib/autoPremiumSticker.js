'use strict';
/*
 * ".premsticker on": every sticker the owner sends from their phone is sent again marked premium, and the ordinary
 * copy is deleted. Sound stickers are wrapped in audioStickerMessage and keep their audio. Nothing is replied in
 * the chat. If anything fails, the original sticker is simply left as it is.
 */
const { randomBytes } = require('node:crypto');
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

// A sound sticker is Message.audioStickerMessage, whose inner sticker has StickerMessage.audioMessage.
// Add those two protobuf fields when the installed Baileys build does not already know them.
function ensureAudioStickerFields(proto) {
        const Message = proto.Message;
        if (!Message || Message.__esAudioSticker || Message.asPatched) return;
        Message.__esAudioSticker = true;
        const Sticker = Message.StickerMessage;
        if (Sticker) {
                const encodeSticker = Sticker.encode.bind(Sticker);
                Sticker.encode = (message, writer) => {
                        const audio = message?.audioMessage;
                        if (audio && Object.prototype.hasOwnProperty.call(message, 'audioMessage')) delete message.audioMessage;
                        const out = encodeSticker(message, writer);
                        if (audio && Message.AudioMessage) {
                                message.audioMessage = audio;
                                Message.AudioMessage.encode(audio, (writer || out).uint32(210).fork()).ldelim();
                        }
                        return out;
                };
                if (typeof Sticker.fromObject === 'function') {
                        const fromObject = Sticker.fromObject.bind(Sticker);
                        Sticker.fromObject = (object) => {
                                const out = fromObject(object);
                                if (object?.audioMessage && Message.AudioMessage) out.audioMessage = Message.AudioMessage.fromObject(object.audioMessage);
                                return out;
                        };
                }
        }
        const encodeMessage = Message.encode.bind(Message);
        Message.encode = (message, writer) => {
                const audioSticker = message?.audioStickerMessage;
                if (audioSticker) {
                        if (Object.prototype.hasOwnProperty.call(message, 'stickerMessage')) delete message.stickerMessage;
                        if (Object.prototype.hasOwnProperty.call(message, 'audioStickerMessage')) delete message.audioStickerMessage;
                }
                const out = encodeMessage(message, writer);
                if (audioSticker && Message.FutureProofMessage) {
                        message.audioStickerMessage = audioSticker;
                        Message.FutureProofMessage.encode(audioSticker, (writer || out).uint32(1074).fork()).ldelim();
                }
                return out;
        };
        if (typeof Message.fromObject === 'function') {
                const fromObject = Message.fromObject.bind(Message);
                Message.fromObject = (object) => {
                        const out = fromObject(object);
                        if (object?.audioStickerMessage) {
                                const inner = object.audioStickerMessage.message || object.audioStickerMessage;
                                out.audioStickerMessage = { message: inner };
                                delete out.stickerMessage;
                        }
                        return out;
                };
        }
}

const isViewOnce = (message) => {
        let current = message;
        for (let i = 0; i < 5 && current; i++) {
                if (current.viewOnceMessage || current.viewOnceMessageV2 || current.viewOnceMessageV2Extension) return true;
                current = current.ephemeralMessage?.message || current.audioStickerMessage?.message || current.documentWithCaptionMessage?.message || current.editedMessage?.message;
        }
        return false;
};

const stickerOf = (message, baileys) => {
        const content = baileys?.normalizeMessageContent ? baileys.normalizeMessageContent(message) : message;
        return content?.stickerMessage || message?.audioStickerMessage?.message?.stickerMessage || message?.audioStickerMessage?.stickerMessage;
};

const audioOf = (message, sticker) => sticker?.audioMessage
        || message?.audioStickerMessage?.message?.audioMessage
        || message?.audioStickerMessage?.audioMessage
        || message?.audioMessage;

async function onSticker(sock, msg, deps = {}) {
        const baileys = deps.baileys || require('@whiskeysockets/baileys');
        // Lottie stickers are a different format, and View Once is never resent.
        if (isViewOnce(msg.message)) return false;
        const sticker = stickerOf(msg.message, baileys);
        if (!sticker || !msg.key?.fromMe || sticker.isLottie || sticker.premium || handled.has(msg.key.id)) return false;
        const sentAt = Number(msg.messageTimestamp) * 1000;
        if (sentAt && Date.now() - sentAt > FRESH_MS) return false; // never rework old stickers after a reconnect
        handled.add(msg.key.id);
        if (handled.size > 500) handled.delete(handled.values().next().value);

        const chat = deps.to || msg.key.remoteJid;
        const audio = audioOf(msg.message, sticker);
        const sound = !!audio;
        ensurePremiumField(baileys.proto);
        if (sound) ensureAudioStickerFields(baileys.proto);
        const logger = { info() {}, warn() {}, error() {}, debug() {}, trace() {}, child() { return this; } };
        const download = (message) => baileys.downloadMediaMessage({ key: msg.key, message }, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
        const data = await download({ stickerMessage: sticker });
        const prepared = await baileys.prepareWAMessageMedia({ sticker: data, isAnimated: !!sticker.isAnimated }, { upload: sock.waUploadToServer });
        const { stickerMessage } = prepared;
        Object.assign(stickerMessage, { isAnimated: !!sticker.isAnimated, premium: 1 });
        if (sound) {
                try {
                        const audioData = await download({ audioMessage: audio });
                        const preparedAudio = await baileys.prepareWAMessageMedia({ audio: audioData, mimetype: audio.mimetype, ptt: !!audio.ptt }, { upload: sock.waUploadToServer });
                        const audioMessage = preparedAudio.audioMessage;
                        for (const key of ['ptt', 'mimetype', 'seconds', 'waveform', 'audioEndTs', 'encoding']) {
                                if (audio[key] !== undefined) audioMessage[key] = audio[key];
                        }
                        stickerMessage.audioMessage = audioMessage;
                } catch (error) {
                        // The original audio is already uploaded and can still ride along with the new sticker.
                        if (!audio.url && !audio.directPath) throw error;
                        stickerMessage.audioMessage = { ...audio };
                }
        }
        if (sticker.width) stickerMessage.width = sticker.width;
        if (sticker.height) stickerMessage.height = sticker.height;
        // Keeps a reply a reply, and a disappearing message disappearing.
        if (!deps.to && sticker.contextInfo) stickerMessage.contextInfo = sticker.contextInfo;
        const expiration = deps.to ? deps.expiration : sticker.contextInfo?.expiration;
        const content = sound
                ? { audioStickerMessage: { message: { stickerMessage } }, messageContextInfo: { messageSecret: randomBytes(32) } }
                : { stickerMessage };
        const out = baileys.generateWAMessageFromContent(chat, content, { userJid: sock.user.id, ...(expiration ? { ephemeralExpiration: expiration } : {}) });
        handled.add(out.key.id);
        await sock.relayMessage(chat, out.message, { messageId: out.key.id });
        if (!deps.to) await sock.sendMessage(chat, { delete: msg.key });
        return true;
}

module.exports = { onSticker, ensurePremiumField, ensureAudioStickerFields };
