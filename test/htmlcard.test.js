'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const genai = require('../lib/genaiMessage');
const experimental = require('../lib/experimental');

test('HTML card content encodes the title, HTML and trusted source, and survives protocol encoding', async () => {
	const { proto } = await import('@whiskeysockets/baileys');
	const content = genai.buildHtmlCardContent('My Title', '<b>hi</b>', { trustedSource: 'nixel.dev' });
	const out = proto.Message.decode(proto.Message.encode(proto.Message.fromObject(content)).finish());
	const rich = out.botForwardedMessage.message.richResponseMessage;
	assert.equal(rich.submessages[0].messageText, 'My Title');
	const data = JSON.parse(Buffer.from(rich.unifiedResponse.data).toString());
	assert.equal(data.sections[0].view_model.primitive.payload, '<b>hi</b>');
	assert.deepEqual(data.sections[0].view_model.primitive.trusted_sources, ['nixel.dev']);
});

test('sendHtmlCard relays the card then an edit replay, with unique ids', async () => {
	const relayed = [];
	const sock = { relayMessage: async (jid, content, opts) => relayed.push({ jid, content, opts }) };
	await genai.sendHtmlCard(sock, '1@s.whatsapp.net', 'T', '<i>x</i>');
	assert.equal(relayed.length, 2);
	assert.ok(relayed[0].opts.messageId.startsWith('3EB0'));
	assert.notEqual(relayed[0].opts.messageId, relayed[1].opts.messageId);
	assert.equal(relayed[1].content.botForwardedMessage.message.protocolMessage.type, 14);
	assert.equal(relayed[1].content.botForwardedMessage.message.protocolMessage.key.id, relayed[0].opts.messageId);
});

test('.htmlcard requires a title | html split and reports send failures without throwing', async () => {
	const replies = [];
	const m = { chat: 'c', args: ['no', 'bar', 'here'], reply: async (t) => replies.push(t) };
	const requireOwner = () => {};
	await assert.rejects(experimental.handle('htmlcard', { sock: {}, m, requireOwner }), /title.*\|.*html/i);
	m.args = ['Title', '|', '<b>x</b>'];
	const sock = { relayMessage: async () => { throw new Error('refused'); } };
	await experimental.handle('htmlcard', { sock, m, requireOwner });
	assert.match(replies[0], /HTML card failed/);
});
