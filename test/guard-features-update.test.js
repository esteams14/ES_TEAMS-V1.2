// Group guard, live feature settings and the self-update command.
const test = require('node:test');
const assert = require('node:assert/strict');
const guard = require('../lib/guard');
const features = require('../lib/featureSettings');
const selfUpdate = require('../lib/selfUpdate');

const BOT = '999@s.whatsapp.net';
const OWNER = '2349000000000@s.whatsapp.net';
const MEMBER = '2348000000000@s.whatsapp.net';
const CHAT = '120363000000@g.us';
const GROUP = { id: CHAT, participants: [{ id: BOT, admin: 'admin' }, { id: MEMBER }] };

const makeSock = () => {
        const sent = [];
        return {
                sent,
                user: { id: BOT },
                authState: { creds: { me: { id: BOT } } },
                decodeJid: (jid) => jid,
                groupMetadata: async () => GROUP,
                groupFetchAllParticipating: async () => ({ [CHAT]: { id: CHAT, subject: 'Test group' } }),
                sendMessage: async (...args) => { sent.push(args); return {}; },
                groupParticipantsUpdate: async (...args) => { sent.push(['remove', ...args]); return {}; },
                sendPresenceUpdate: async () => {},
        };
};
const setupGuard = (settings = {}) => {
        global.db = { settings: {}, groups: { [CHAT]: { guard: settings } } };
        global.ownernumber = [];
        global.creator = undefined;
};
const message = (text, id = 'M1') => ({ key: { remoteJid: CHAT, participant: MEMBER, id }, message: { conversation: text } });

test.afterEach(() => {
        delete global.db;
        delete global.ownernumber;
        delete global.creator;
        for (const key of ['OWNER_UID', 'OWNER_TOKEN', 'OWNER_BOT_ID', 'SITE_ORIGIN']) delete process.env[key];
});

test('scam detection needs more than one sign and recognises a code request', () => {
        assert.equal(guard.scamCheck('hello everyone', {}), '');
        assert.equal(guard.scamCheck('send me your OTP verification code', {}), 'a request for a security code');
        assert.equal(guard.scamCheck('https://paypal-secure.xyz/login', {}), 'a likely phishing link');
        assert.equal(guard.scamCheck('https://paypal-secure.xyz/login', { trusted: ['paypal-secure.xyz'] }), '');
});

test('group guard deletes a scam message and keeps ordinary messages', async () => {
        setupGuard({ scam: { on: true, action: 'delete', trusted: [], blocked: [] } });
        const sock = makeSock();
        const removed = await guard.screen(sock, { type: 'notify', messages: [message('send me your OTP verification code')] });
        assert.equal(removed.messages.length, 0);
        assert.ok(sock.sent.some((args) => args[1] && args[1].delete));

        const kept = await guard.screen(sock, { type: 'notify', messages: [message('hello everyone')] });
        assert.equal(kept.messages.length, 1);
});

test('warn mode reports without deleting', async () => {
        setupGuard({ scam: { on: true, action: 'warn', trusted: [], blocked: [] } });
        const sock = makeSock();
        const kept = await guard.screen(sock, { type: 'notify', messages: [message('send me your OTP verification code')] });
        assert.equal(kept.messages.length, 1);
        assert.ok(!sock.sent.some((args) => args[1] && args[1].delete));
});

test('the bot ban list matches the sender and never the configured owner', () => {
        setupGuard();
        global.db.settings.botBans = { '2348000000000': { reason: 'test' } };
        assert.equal(guard.isBanned({ sender: MEMBER, key: {} }), true);
        global.ownernumber = ['2349000000000'];
        assert.equal(guard.isBanned({ sender: OWNER, key: {} }), false);
});

test('live settings validate values and save only on success', async () => {
        global.db = { settings: {}, groups: {} };
        const sock = makeSock();
        const out = await features.set(sock, { changes: [
                { key: 'public', value: false },
                { key: 'channelJid', value: '12345@newsletter' },
        ] }, { reserved: () => false });
        assert.equal(out.owner.find((f) => f.key === 'public').value, false);
        assert.equal(global.db.settings[BOT].public, false);
        assert.equal(global.db.settings.channel.jid, '12345@newsletter');

        await assert.rejects(features.set(sock, { changes: [{ key: 'public', value: 'yes' }] }, { reserved: () => false }), /Invalid value/);
        assert.equal(global.db.settings[BOT].public, false, 'a rejected change is not written');
});

test('live group settings are saved under the group guard', async () => {
        global.db = { settings: {}, groups: {} };
        const sock = makeSock();
        const out = await features.set(sock, { group: CHAT, changes: [{ key: 'slowmode', value: 5 }] }, { reserved: () => false });
        assert.equal(out.group.fields.find((f) => f.key === 'slowmode').value, 5);
        assert.equal(global.db.groups[CHAT].guard.slowmode, 5);
});

test('self update is limited to the linked number and the website-hosted bot', async () => {
        global.db = { settings: {} };
        const sock = makeSock();
        const replies = [];
        const m = { key: { fromMe: false }, sender: MEMBER, chat: '2348000000000@s.whatsapp.net', reply: async (text) => { replies.push(text); } };
        await assert.rejects(selfUpdate.update(sock, m, { sm: {} }), /linked to/);
        process.env.OWNER_UID = 'u';
        process.env.OWNER_TOKEN = 't';
        process.env.OWNER_BOT_ID = 'b';
        const owner = { key: { fromMe: true }, sender: BOT, chat: '2348000000000@s.whatsapp.net', reply: async (text) => { replies.push(text); } };
        const calls = [];
        const sm = {
                updateCheck: async () => ({ upToDate: false, latest: 'abc1234' }),
                updateServer: async (id) => { calls.push(id); return { ok: true }; },
        };
        await selfUpdate.update(sock, owner, { sm, every: 60000 });
        assert.deepEqual(calls, ['b']);
        assert.match(replies[0], /Redeploying now/);
        assert.ok(global.db.settings[BOT].pendingUpdate);
});
