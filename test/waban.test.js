const test = require('node:test');
const assert = require('node:assert/strict');
const { waban, WHITELIST } = require('../lib/waban');

test.afterEach(() => { delete global.db; });

test('waban blocks and unblocks three times without claiming a report was sent', async () => {
        global.db = { settings: { '999@s.whatsapp.net': {} } };
        global.xprefix = '.';
        const calls = [], replies = [];
        const sock = {
                user: { id: '999:1@s.whatsapp.net' },
                decodeJid: () => '999@s.whatsapp.net',
                onWhatsApp: async () => [{ exists: true, jid: '2348012345678@s.whatsapp.net' }],
                updateBlockStatus: async (jid, action) => calls.push(action),
        };
        const m = { args: ['2348012345678'], reply: async (text) => replies.push(text) };
        await waban(sock, m, { plan: async () => ({ plan: 'premium' }), skipContactCheck: true, wait: 0 });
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
