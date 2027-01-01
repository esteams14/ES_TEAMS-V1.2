const test = require('node:test');
const assert = require('node:assert/strict');
const extra = require('../lib/extraSends');

test.afterEach(() => { delete global.db; delete process.env.SITE_ORIGIN; });

test('webview only opens pages on the bot site', async () => {
        process.env.SITE_ORIGIN = 'https://example.com';
        await assert.rejects(extra.webview({}, { args: ['https://evil.example.net'] }, {}), /Use a page on your own site/);
        await assert.rejects(extra.webview({}, { args: ['javascript:alert(1)'] }, {}), /Use a page on your own site/);
});

test('products add explains the catalogue link format', async () => {
        await assert.rejects(extra.products({ user: { id: '999@s.whatsapp.net' } }, { args: ['add', 'not-a-link'] }), /wa\.me\/p/);
});

test('products list shows the products saved for this number', async () => {
        global.db = { settings: { '999@s.whatsapp.net': { products: [{ id: '123456', name: 'Tea' }] } } };
        const replies = [];
        await extra.products({ user: { id: '999@s.whatsapp.net' } }, { args: ['list'], reply: async (text) => replies.push(text) });
        assert.match(replies[0], /1\. Tea/);
});

test('wavenote rejects an unknown design before reading media', async () => {
        await assert.rejects(extra.wavenote({}, { args: ['9'] }), /Usage/);
});
