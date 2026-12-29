// .fakemsg: the group-admin gate, the two relay calls, and cleanup that never deletes the quoted message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fakeEditMessage = require('../lib/fakeEditMessage');

const GROUP = '12345@g.us';
const TARGET = 'TARGET';
const PLACEHOLDER = 'TEMP';

const fakeSock = () => {
        const relayed = [], sent = [];
        return {
                relayed, sent,
                relayMessage: async (...args) => {
                        relayed.push(args);
                        return args[2]?.messageId || PLACEHOLDER;
                },
                sendMessage: async (...args) => { sent.push(args); return {}; },
        };
};
const quoted = () => ({ id: TARGET, key: { id: TARGET, remoteJid: GROUP, fromMe: false }, sender: '222@s.whatsapp.net' });
const message = (args, withQuote = true) => ({
        chat: GROUP, isGroup: true, args,
        quoted: withQuote ? quoted() : null,
        reply: async () => {},
});
const options = (requireGroupAdmin = async () => {}) => ({ bold: (t) => t, requireGroupAdmin });

test.before(() => Object.assign(global, { xprefix: '.', wm: 'wm' }));

test('checks the group admin gate before sending anything', async () => {
        const sock = fakeSock();
        await assert.rejects(
                fakeEditMessage.handle(sock, message(['new text']), options(async () => { throw new Error('This command is for group admins only.'); })),
                /group admins only/,
        );
        assert.equal(sock.relayed.length, 0);
        assert.equal(sock.sent.length, 0);
});

test('relays a blank placeholder then an edit under the quoted message id', async () => {
        const sock = fakeSock();
        await fakeEditMessage.handle(sock, message(['Hello', 'world']), options());
        assert.equal(sock.relayed.length, 2);

        const [firstJid, firstContent, firstOptions] = sock.relayed[0];
        assert.equal(firstJid, GROUP);
        assert.equal(firstContent.extendedTextMessage.text, '');
        assert.equal(firstContent.extendedTextMessage.contextInfo.isGroupStatus, true);
        assert.deepEqual(firstOptions, {});

        const [secondJid, secondContent, secondOptions] = sock.relayed[1];
        assert.equal(secondJid, GROUP);
        assert.equal(secondContent.protocolMessage.type, 14);
        assert.equal(secondContent.protocolMessage.key.remoteJid, GROUP);
        assert.equal(secondContent.protocolMessage.key.id, PLACEHOLDER);
        assert.equal(secondContent.protocolMessage.editedMessage.extendedTextMessage.text, 'Hello world');
        assert.equal(secondContent.protocolMessage.editedMessage.extendedTextMessage.contextInfo.isGroupStatus, false);
        assert.equal(secondOptions.messageId, TARGET);
});

test('deletes the placeholder but never the quoted message', async () => {
        const sock = fakeSock();
        await fakeEditMessage.handle(sock, message(['new text']), options());
        const deletes = sock.sent
                .map(([, content]) => content && content.delete)
                .filter(Boolean);
        assert.deepEqual(deletes, [{ remoteJid: GROUP, id: PLACEHOLDER, fromMe: true }]);
});

test('without a quoted message it sends help and relays nothing', async () => {
        const sock = fakeSock();
        await fakeEditMessage.handle(sock, message([], false), options());
        assert.equal(sock.relayed.length, 0);
        const help = sock.sent.find(([, content]) => content && content.replyButtons);
        assert.ok(help);
        assert.deepEqual(help[1].replyButtons.buttons.map((button) => button.id), ['.menu list']);
});

test('without new text it refuses', async () => {
        const sock = fakeSock();
        await assert.rejects(fakeEditMessage.handle(sock, message([]), options()), /Provide the new text/);
        assert.equal(sock.relayed.length, 0);
});

test('the command is wired through the shared group admin gate', () => {
        const source = fs.readFileSync(require.resolve('../ES_TEAMS-V1.js'), 'utf8');
        const start = source.indexOf('case "fakemsg"');
        assert.ok(start > -1);
        const block = source.slice(start, source.indexOf('break;', start));
        assert.match(block, /case "fake":/);
        assert.match(block, /case "editmsg":/);
        assert.match(block, /fakeEditMessage\.handle\(sock, m, \{ bold, requireGroupAdmin \}\)/);
});
