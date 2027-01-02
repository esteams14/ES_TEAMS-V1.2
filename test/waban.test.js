const test = require('node:test');
const assert = require('node:assert/strict');
const { waban, WHITELIST, hasPriorChat } = require('../lib/waban');

test.afterEach(() => { delete global.db; });

test('waban asks for confirmation, then blocks and unblocks three times without claiming a report was sent', async () => {
        global.db = { settings: { '999@s.whatsapp.net': {} } };
        global.xprefix = '.';
        const calls = [], replies = [], prompts = [];
        const sock = {
                user: { id: '999:1@s.whatsapp.net' },
                decodeJid: () => '999@s.whatsapp.net',
                onWhatsApp: async () => [{ exists: true, jid: '2348012345678@s.whatsapp.net' }],
                updateBlockStatus: async (jid, action) => calls.push(action),
        };
        const interactive = {
                replyButtonsContent: (content) => content,
                send: async (sock, jid, content) => { prompts.push(content); },
        };
        const deps = { plan: async () => ({ plan: 'premium' }), skipContactCheck: true, wait: 0, interactive };
        await waban(sock, { args: ['2348012345678'], chat: '999@s.whatsapp.net', sender: '999@s.whatsapp.net', reply: async (text) => replies.push(text) }, deps);
        assert.deepEqual(calls, []);
        assert.match(prompts[0].body, /block and unblock this number 3 times/);
        assert.match(prompts[0].body, /No WhatsApp report will be sent/);
        assert.equal(prompts[0].buttons.length, 2);

        await waban(sock, { args: ['confirm'], chat: '999@s.whatsapp.net', sender: '999@s.whatsapp.net', reply: async (text) => replies.push(text) }, deps);
        assert.deepEqual(calls, ['block', 'unblock', 'block', 'unblock', 'block', 'unblock']);
        assert.match(replies[0], /blocked and unblocked 3 times/);
        assert.match(replies[0], /no way to file a real in-app report/);
});

test('waban refuses a whitelisted number before checking the plan', async () => {
        const [number] = [...WHITELIST];
        const replies = [];
        await waban({}, { args: [number], reply: async (text) => replies.push(text) });
        assert.equal(replies[0], '⛔ Unauthorized Request.');
});

test('waban allows a target when the memory-only chat store has no history, but warns before confirmation', async () => {
        global.db = { settings: { '999@s.whatsapp.net': {} } };
        global.xprefix = '.';
        const prompts = [];
        const sock = {
                user: { id: '999:1@s.whatsapp.net' },
                decodeJid: () => '999@s.whatsapp.net',
                onWhatsApp: async () => [{ exists: true, jid: '2348012345678@s.whatsapp.net' }],
        };
        const interactive = { replyButtonsContent: (content) => content, send: async (sock, jid, content) => prompts.push(content) };
        await waban(sock, { args: ['2348012345678'], chat: '999@s.whatsapp.net', sender: '999@s.whatsapp.net', reply: async () => {} }, { plan: async () => ({ plan: 'premium' }), wait: 0, interactive });
        assert.match(prompts[0].body, /No recent chat was found/);
});

test('hasPriorChat recognises an alternate phone JID in the same chat store', async () => {
        const sock = { __chatStore: { messages: new Map([['2348012345678:3@s.whatsapp.net', new Map([['m1', {}]])]]), contacts: {} } };
        assert.equal(hasPriorChat(sock, '2348012345678@s.whatsapp.net'), true);
});
