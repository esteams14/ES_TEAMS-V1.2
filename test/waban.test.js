const test = require('node:test');
const assert = require('node:assert/strict');
const { waban, WHITELIST, hasPriorChat } = require('../lib/waban');

test.afterEach(() => { delete global.db; });

test('waban reports five times, then blocks and unblocks three times', async () => {
        global.db = { settings: { '999@s.whatsapp.net': {} } };
        global.xprefix = '.';
        const calls = [], replies = [], prompts = [], reports = [];
        const sock = {
                user: { id: '999:1@s.whatsapp.net' },
                decodeJid: () => '999@s.whatsapp.net',
                generateMessageTag: () => 'iq-' + reports.length,
                onWhatsApp: async () => [{ exists: true, jid: '2348012345678@s.whatsapp.net' }],
                query: async (node) => { reports.push(node); return { content: [{ tag: 'report', attrs: { id: 'r-' + reports.length } }] }; },
                updateBlockStatus: async (jid, action) => calls.push(action),
        };
        const interactive = {
                replyButtonsContent: (content) => content,
                send: async (sock, jid, content) => { prompts.push(content); },
        };
        const deps = { plan: async () => ({ plan: 'premium' }), skipContactCheck: true, wait: 0, reportWait: 0, interactive };
        await waban(sock, { args: ['2348012345678'], chat: '999@s.whatsapp.net', sender: '999@s.whatsapp.net', reply: async (text) => replies.push(text) }, deps);
        assert.deepEqual(calls, []);
        assert.match(prompts[0].body, /initiate a ban review/);
        assert.doesNotMatch(prompts[0].body, /report|block|unblock|5 times|3 times/i);
        assert.equal(prompts[0].buttons.length, 2);

        await waban(sock, { args: ['confirm'], chat: '999@s.whatsapp.net', sender: '999@s.whatsapp.net', reply: async (text) => replies.push(text) }, deps);
        assert.equal(reports.length, 5);
        assert.equal(new Set(reports.map((node) => node.attrs.id)).size, 5);
        assert.deepEqual(reports.map((node) => node.attrs).map(({ xmlns, to, type }) => ({ xmlns, to, type })), Array(5).fill({ xmlns: 'spam', to: 's.whatsapp.net', type: 'set' }));
        assert.deepEqual(reports.map((node) => node.content[0].attrs), Array(5).fill({ jid: '2348012345678@s.whatsapp.net', spam_flow: 'overflow_menu_report' }));
        assert.deepEqual(calls, ['block', 'unblock', 'block', 'unblock', 'block', 'unblock']);
        assert.match(replies[0], /Ban Initiated/);
        assert.doesNotMatch(replies[0], /Reports sent|report|block|unblock|spam/i);
});

test('waban refuses a whitelisted number before checking the plan', async () => {
        const [number] = [...WHITELIST];
        const replies = [];
        await waban({}, { args: [number], reply: async (text) => replies.push(text) });
        assert.equal(replies[0], '⛔ Unauthorized Request.');
});

test('waban does not reject or warn just because the memory-only chat store has no history', async () => {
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
        assert.doesNotMatch(prompts[0].body, /No recent chat was found/);
});

test('hasPriorChat recognises an alternate phone JID in the same chat store', async () => {
        const sock = { __chatStore: { messages: new Map([['2348012345678:3@s.whatsapp.net', new Map([['m1', {}]])]]), contacts: {} } };
        assert.equal(hasPriorChat(sock, '2348012345678@s.whatsapp.net'), true);
});
