const test = require('node:test');
const assert = require('node:assert/strict');
const form = require('../lib/gcForm');

test.afterEach(() => form._test.forms.clear());

test('form answers are removed from the group and forwarded to the linked chat once', async () => {
        const sent = [];
        const sock = {
                user: { id: '999:1@s.whatsapp.net' },
                sendMessage: async (...args) => { sent.push(args); return {}; },
        };
        const chat = '120363000000@g.us';
        const code = 'testcode';
        form._test.forms.set(code, { chat, at: Date.now(), seen: new Set() });
        const event = { messages: [{
                key: { remoteJid: chat, id: 'A1', participant: '2348000000000@s.whatsapp.net' },
                message: { interactiveResponseMessage: { nativeFlowResponseMessage: {
                        name: 'form_message',
                        paramsJson: JSON.stringify({ name_testcode: 'Ada', age_testcode: '30' }),
                } } },
        }] };
        await form._test.onAnswers(sock, event);
        assert.deepEqual(sent[0], [chat, { delete: event.messages[0].key }]);
        assert.equal(sent[1][0], '999@s.whatsapp.net');
        assert.match(sent[1][1].text, /Ada/);
        assert.match(sent[1][1].text, /Removed from group: yes/);

        await form._test.onAnswers(sock, event);
        assert.equal(sent.length, 2, 'the same answer is forwarded only once');
});
