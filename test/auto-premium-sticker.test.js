const test = require('node:test');
const assert = require('node:assert/strict');
const premium = require('../lib/autoPremiumSticker');

test('premium stickers only touch fresh stickers sent by the bot owner', async () => {
        assert.equal(await premium.onSticker({}, { key: { fromMe: false }, message: { stickerMessage: {} } }), false);
        assert.equal(await premium.onSticker({}, { key: { fromMe: true }, message: {} }), false);
        assert.equal(await premium.onSticker({}, { key: { fromMe: true }, message: { stickerMessage: { isLottie: true } } }), false);
});

test('a sound sticker is resent as a premium audio sticker with its audio preserved', async () => {
        const baileys = require('@whiskeysockets/baileys');
        const prepared = [], relayed = [], deleted = [];
        const fake = {
                proto: baileys.proto,
                normalizeMessageContent: (message) => message?.audioStickerMessage?.message || message,
                downloadMediaMessage: async ({ message }) => (message.audioMessage ? Buffer.from('sound') : Buffer.from('sticker')),
                prepareWAMessageMedia: async (content) => {
                        prepared.push(content);
                        return { stickerMessage: { audioMessage: content.sound ? { seconds: 3 } : undefined } };
                },
                generateWAMessageFromContent: (chat, content) => ({ key: { id: 'out-sound' }, message: content }),
        };
        const sock = {
                user: { id: '999@s.whatsapp.net' },
                relayMessage: async (chat, message) => relayed.push({ chat, message }),
                sendMessage: async (chat, message) => deleted.push({ chat, message }),
                updateMediaMessage: async () => {},
        };
        const msg = {
                key: { fromMe: true, id: 'in-sound', remoteJid: '123@s.whatsapp.net' },
                messageTimestamp: Math.floor(Date.now() / 1000),
                message: {
                        audioStickerMessage: { message: { stickerMessage: {
                                audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds: 3 },
                                isAnimated: false, width: 512, height: 512,
                        } } },
                },
        };
        assert.equal(await premium.onSticker(sock, msg, { baileys: fake }), true);
        assert.ok(prepared[0].sound, 'the audio bytes are passed to the sticker/media preparation');
        assert.equal(relayed[0].message.audioStickerMessage.message.stickerMessage.premium, 1);
        assert.ok(relayed[0].message.audioStickerMessage.message.stickerMessage.audioMessage);
        assert.deepEqual(deleted[0].message, { delete: msg.key });
});

test('the sound sticker wrapper and premium flag survive protobuf encoding', () => {
        const baileys = require('@whiskeysockets/baileys');
        premium.ensurePremiumField(baileys.proto);
        premium.ensureAudioStickerFields(baileys.proto);
        const out = baileys.generateWAMessageFromContent('123@s.whatsapp.net', {
                audioStickerMessage: { message: { stickerMessage: {
                        url: 'https://mmg.whatsapp.net/sticker', mediaKey: Buffer.alloc(32), mimetype: 'image/webp', premium: 1,
                        audioMessage: { url: 'https://mmg.whatsapp.net/sound', mediaKey: Buffer.alloc(32), mimetype: 'audio/ogg; codecs=opus', seconds: 3 },
                } } },
                messageContextInfo: { messageSecret: Buffer.alloc(32) },
        }, { userJid: '999@s.whatsapp.net' });
        const decoded = baileys.proto.Message.decode(baileys.proto.Message.encode(out.message).finish());
        const sticker = decoded.audioStickerMessage?.message?.stickerMessage;
        assert.equal(sticker?.premium, 1);
        assert.ok(sticker?.audioMessage);
});
