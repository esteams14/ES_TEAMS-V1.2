// .adminbadge: the payload, checked on the bytes the installed Baileys really encodes, and the ON/OFF buttons.
const test = require('node:test');
const assert = require('node:assert/strict');
const { proto } = require('@whiskeysockets/baileys');
const adminBadge = require('../lib/adminBadge');

const GROUP = '12345@g.us';
const BADGE = Buffer.from([0x18, 0x01]); // field 3 = true
const fakeSock = () => {
	const sent = [], relayed = [];
	return { user: { id: '999:1@s.whatsapp.net' }, sent, relayed, sendMessage: async (...a) => { sent.push(a); return {}; }, relayMessage: async (...a) => { relayed.push(a); return 'ID'; } };
};
const message = (args, replies = []) => ({ chat: GROUP, args, reply: async (text) => { replies.push(text); } });
const options = { bold: (t) => t, group: { participants: [{ id: '999@s.whatsapp.net', admin: 'admin' }] } };
const bytes = (content) => Buffer.from(proto.Message.encode(content).finish());

test.before(() => Object.assign(global, { xprefix: '.', wm: 'wm' }));

test('ON puts showAdminBadge into the encoded message', async () => {
	const sock = fakeSock();
	await adminBadge.handle(sock, message(['on']), options);
	const [jid, content] = sock.relayed[0];
	assert.equal(jid, GROUP);
	assert.equal(content.protocolMessage.type, 30);
	assert.equal(content.protocolMessage.memberLabel.label, adminBadge.BADGE_LABEL);
	assert.ok(bytes(content).includes(BADGE));
});

test('OFF leaves the field out and empties the tag', async () => {
	const sock = fakeSock();
	await adminBadge.handle(sock, message(['off']), options);
	const label = sock.relayed[0][1].protocolMessage.memberLabel;
	assert.equal(label.label, '');
	assert.equal('showAdminBadge' in label, false);
});

test('no argument sends the two buttons and changes nothing', async () => {
	const sock = fakeSock();
	await adminBadge.handle(sock, message([]), options);
	assert.equal(sock.relayed.length, 0);
	assert.deepEqual(sock.sent[0][1].replyButtons.buttons.map((b) => b.id), ['.adminbadge on', '.adminbadge off']);
});

test('any other argument is a usage error', async () => {
	await assert.rejects(adminBadge.handle(fakeSock(), message(['maybe']), options), /^Error: Usage:/);
});

test('a bot that is not an admin is refused and nothing is sent', async () => {
	const sock = fakeSock();
	const group = { participants: [{ id: '999@s.whatsapp.net', admin: null }] };
	await assert.rejects(adminBadge.handle(sock, message(['on']), { ...options, group }), /I need to be an admin/);
	assert.equal(sock.relayed.length + sock.sent.length, 0);
});
