// Always online, auto read and auto status view: each stays off unless its own switch is on.
const test = require('node:test');
const assert = require('node:assert/strict');
const automation = require('../lib/automation');

const makeSock = (extra = {}) => {
        const read = [], sent = [], presence = [];
        return {
                read, sent, presence,
                user: { id: 'me' }, decodeJid: (jid) => jid,
                readMessages: async (keys) => { read.push(keys); },
                sendMessage: async (jid, content, options) => { sent.push({ jid, content, options }); },
                sendPresenceUpdate: async (state) => { presence.push(state); },
                ...extra,
        };
};
const textMessage = (id, key = {}, message = { conversation: 'hello' }) => ({ key: { id, remoteJid: '5@s.whatsapp.net', ...key }, message });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test.afterEach(() => { delete global.db; });

test('always online keeps sending available, but not while Incognito Chat is on', async () => {
        global.db = { settings: { me: { alwaysonline: true } }, groups: {} };
        const sock = makeSock();
        automation.keepOnline(sock, { every: 10 });
        await wait(35);
        assert.ok(sock.presence.length > 0);
        assert.ok(sock.presence.every((state) => state === 'available'));

        global.db.settings.me.alwaysonline = false;
        const stopped = sock.presence.length;
        await wait(35);
        assert.equal(sock.presence.length, stopped);

        global.db.settings.me.alwaysonline = true;
        global.db.settings.me.incognitochat = true;
        automation.keepOnline(sock, { every: 10 });
        const before = sock.presence.length;
        await wait(35);
        assert.equal(sock.presence.length, before);
});

test('auto read marks incoming chats read and skips own, protocol and reaction messages', async () => {
        global.db = { settings: { me: { autoread: true } }, groups: {} };
        const sock = makeSock();
        await automation.handleUpsert(sock, { type: 'notify', messages: [
                textMessage('1'),
                textMessage('2', { fromMe: true }),
                textMessage('3', {}, { protocolMessage: { type: 0, key: { id: '1' } } }),
                textMessage('4', {}, { reactionMessage: {} }),
                textMessage('5', { remoteJid: '9@g.us' }),
        ] });
        assert.deepEqual(sock.read.map((keys) => keys[0].id), ['1', '5']);
});

test('auto status view reads without reacting, and auto status react still reacts', async () => {
        global.db = { settings: { me: { autostatusview: true } }, groups: {} };
        const sock = makeSock();
        const status = { key: { id: 's1', remoteJid: 'status@broadcast', participant: '5@s.whatsapp.net' }, message: { conversation: 'status' } };
        await automation.handleUpsert(sock, { type: 'notify', messages: [status] }, { statusDelayMs: 0 });
        await wait(10);
        assert.deepEqual(sock.read.map((keys) => keys[0].id), ['s1']);
        assert.equal(sock.sent.length, 0);

        global.db.settings.me.autostatusreact = true;
        sock.read.length = 0;
        await automation.handleUpsert(sock, { type: 'notify', messages: [status] }, { statusDelayMs: 0 });
        await wait(10);
        assert.deepEqual(sock.read.map((keys) => keys[0].id), ['s1']);
        assert.equal(sock.sent.length, 1);
        assert.equal(sock.sent[0].jid, 'status@broadcast');
        assert.ok(sock.sent[0].content.react);
});
