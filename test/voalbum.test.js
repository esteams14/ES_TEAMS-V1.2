// .voalbum: picks the last normal photos in a chat and relays them as one View Once album.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const baileysStub = {
        proto: {},
        prepareWAMessageMedia: async ({ image }) => ({ imageMessage: { mimetype: 'image/jpeg', mediaKey: Buffer.from('mk'), url: 'https://x/' + image.toString() } }),
        normalizeMessageContent: (content) => {
                let current = content;
                for (let i = 0; i < 5 && current; i++) {
                        const inner = current.associatedChildMessage?.message || current.viewOnceMessageV2?.message || current.viewOnceMessage?.message;
                        if (!inner) break;
                        current = inner;
                }
                return current;
        },
        downloadMediaMessage: async ({ key }) => Buffer.from('IMG:' + key.id),
        jidNormalizedUser: (jid) => String(jid || '').replace(/:\d+(?=@)/, ''),
        generateMessageIDV2: () => 'ID',
        generateWAMessageFromContent: (jid, content) => ({ key: { id: 'GEN' + Math.random().toString(36).slice(2), remoteJid: jid, fromMe: true }, message: content }),
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
        if (request === '@whiskeysockets/baileys') return baileysStub;
        return originalLoad.apply(this, arguments);
};
global.xprefix = '.';
global.wm = 'wm';

const pasted = require('../lib/pastedCommands');
const { rememberWAMessage } = require('../lib/viewOnceMessageStore');

const GROUP = '12345@g.us';
const USER = '222@s.whatsapp.net';
const image = (id, viewOnce = false) => ({ imageMessage: { mediaKey: Buffer.from(id), url: 'https://x/' + id, mimetype: 'image/jpeg', viewOnce } });
const entry = (id, seq, viewOnce = false) => ({ message: image(id, viewOnce), jids: new Set([GROUP]), at: Date.now(), seq, fromMe: false, participants: [USER] });
const makeSock = (store) => {
        const relayed = [], sent = [];
        return {
                relayed, sent,
                user: { id: '999:1@s.whatsapp.net', lid: '999@lid' },
                __viewOnceMessageStore: store,
                waUploadToServer: async () => ({}),
                updateMediaMessage: async () => ({}),
                relayMessage: async (jid, content, opts) => { relayed.push({ jid, content, opts }); return opts?.messageId || 'TEMP'; },
                sendMessage: async (jid, content, opts) => { sent.push({ jid, content, opts }); return {}; },
        };
};
const makeM = (quoted = null, args = []) => {
        const contextInfo = quoted ? { stanzaId: 'Q', participant: USER, quotedMessage: quoted } : {};
        const m = {
                chat: GROUP, isGroup: true, args, key: { id: 'CMD', remoteJid: GROUP },
                msg: { contextInfo }, message: { extendedTextMessage: { text: '.voalbum', contextInfo } },
                replies: [], reply: async (text) => { m.replies.push(text); },
        };
        return m;
};
const run = (sock, m) => pasted.handle('voalbum', { sock, m, isOwner: false, requireOwner: () => {}, requireGroupAdmin: async () => {} });

test.after(() => { Module._load = originalLoad; });

test('builds one album from the quoted photo and earlier photos, oldest first', async () => {
        const sock = makeSock(new Map([['Q', entry('Q', 5)], ['E1', entry('E1', 4)], ['E2', entry('E2', 3)]]));
        await run(sock, makeM(image('Q')));
        assert.equal(sock.relayed.length, 4, 'album parent plus three children');
        assert.equal(sock.relayed[0].content.albumMessage.expectedImageCount, 3);
        const children = sock.relayed.slice(1).map((item) => item.content);
        assert.deepEqual(children.map((child) => child.imageMessage.url), ['https://x/IMG:E2', 'https://x/IMG:E1', 'https://x/IMG:Q']);
        assert.ok(children.every((child) => child.imageMessage.viewOnce === true));
        assert.ok(children.every((child) => child.messageContextInfo.messageAssociation.associationType === 1));
});

test('the optional count keeps only the newest photos', async () => {
        const sock = makeSock(new Map([['Q', entry('Q', 5)], ['E1', entry('E1', 4)], ['E2', entry('E2', 3)]]));
        await run(sock, makeM(image('Q'), ['2']));
        assert.equal(sock.relayed.length, 3);
        assert.equal(sock.relayed[0].content.albumMessage.expectedImageCount, 2);
        assert.deepEqual(sock.relayed.slice(1).map((item) => item.content.imageMessage.url), ['https://x/IMG:E1', 'https://x/IMG:Q']);
});

test('without a quoted photo it sends help and relays nothing', async () => {
        const sock = makeSock(new Map());
        await run(sock, makeM(null));
        assert.equal(sock.relayed.length, 0);
        assert.ok(sock.sent.some((item) => item.content.replyButtons));
});

test('a View Once photo is never re-sent', async () => {
        const sock = makeSock(new Map([['Q', entry('Q', 5, true)]]));
        const m = makeM(image('Q', true));
        await run(sock, m);
        assert.equal(sock.relayed.length, 0);
        assert.match(m.replies.join(' '), /View Once/);
});

test('one photo is not enough for an album', async () => {
        const sock = makeSock(new Map([['Q', entry('Q', 5)]]));
        const m = makeM(image('Q'));
        await run(sock, m);
        assert.equal(sock.relayed.length, 0);
        assert.match(m.replies.join(' '), /Only 1 image found/);
});

test('the message store keeps arrival order and author details for album lookups', () => {
        const store = new Map();
        rememberWAMessage(store, { key: { id: 'A', remoteJid: GROUP, participant: USER, fromMe: false }, message: image('A') });
        rememberWAMessage(store, { key: { id: 'B', remoteJid: GROUP, participant: USER, fromMe: false }, message: image('B') });
        assert.ok(store.get('A').seq < store.get('B').seq);
        assert.deepEqual(store.get('A').participants, [USER]);
        assert.equal(store.get('A').fromMe, false);
});
