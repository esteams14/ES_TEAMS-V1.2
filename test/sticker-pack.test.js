const test = require('node:test');
const assert = require('node:assert/strict');
const pack = require('../lib/stickerPack');

test('the aura pack describes all 30 stickers', () => {
        const stickers = pack.stickers();
        assert.equal(stickers.length, 30);
        for (const [i, sticker] of stickers.entries()) {
                assert.equal(sticker.fileName, `sticker-${i + 1}.webp`);
                assert.equal(sticker.mimetype, 'image/webp');
                assert.ok(sticker.accessibilityLabel.startsWith('ES TEAMS TECH '));
        }
});

test('the aura pack uploads the bundled zip and sends one message', async () => {
        const sent = [];
        const deps = {
                baileys: {
                        MEDIA_HKDF_KEY_MAPPING: {},
                        MEDIA_PATH_MAP: {},
                        encryptedStream: async () => ({ encFilePath: '/tmp/es-aura-does-not-exist', fileLength: 123, fileSha256: Buffer.alloc(32, 1), fileEncSha256: Buffer.alloc(32, 2), mediaKey: Buffer.alloc(32, 3) }),
                        generateWAMessageFromContent: (jid, content) => ({ key: { id: 'aura-1' }, message: content }),
                },
        };
        const sock = { user: { id: '999@s.whatsapp.net' }, waUploadToServer: async () => ({ directPath: '/direct' }), relayMessage: async (jid, message) => { sent.push([jid, message]); } };
        const m = { chat: 'group@g.us', reply: async (text) => { sent.push(['reply', text]); } };
        await pack.send(sock, m, deps);
        assert.equal(sent[0][0], 'group@g.us');
        assert.equal(sent[0][1].stickerPackMessage.stickers.length, 30);
        assert.match(sent[1][1], /30 stickers, 16 animated/);
});
