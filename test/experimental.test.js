'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const genai = require('../lib/genaiMessage');
const premium = require('../lib/premiumSticker');

const baileys = { jidNormalizedUser: (j) => String(j).replace(/:\d+(?=@)/, '') };

test('every GenAI variant and the sticker reaction survive protocol encoding', async () => {
	const { proto } = await import('@whiskeysockets/baileys');
	const round = (c) => proto.Message.decode(proto.Message.encode(proto.Message.fromObject(c)).finish());
	for (const variant of Object.keys(genai.VARIANTS)) {
		const { content } = genai.buildGenAIContent('hi', { variant, viewer: true });
		const out = round(content);
		const rich = out.richResponseMessage || out.botForwardedMessage.message.richResponseMessage;
		assert.match(Buffer.from(rich.unifiedResponse.data).toString(), /VIEWER_NAME/);
	}
	let sent;
	const sock = { user: { id: '1:2@s.whatsapp.net', lid: '7@lid' }, relayMessage: async (j, c) => { sent = c; } };
	const m = { chat: '9@g.us', isGroup: true, message: { extendedTextMessage: { contextInfo: { stanzaId: 'Q', participant: '7@lid' } } }, key: { id: 'CMD' } };
	await premium.react(sock, m, null, baileys, Date.parse('2026-10-01'));
	const link = round(sent).messageContextInfo.messageAssociation;
	assert.equal(link.associationType, 11);
	assert.equal(link.parentMessageKey.id, 'Q');
	assert.equal(link.parentMessageKey.fromMe, true);
});

test('premium sticker: expired link and missing reply are explained, nothing is sent', async () => {
	const sock = { user: { id: '1@s.whatsapp.net' }, relayMessage: async () => assert.fail('nothing should be sent') };
	const quoted = { chat: 'c', message: { extendedTextMessage: { contextInfo: { stanzaId: 'Q' } } } };
	await assert.rejects(premium.react(sock, quoted, null, baileys, Date.parse('2026-12-27')), /expired/);
	await assert.rejects(premium.react(sock, { chat: 'c', message: {} }, null, baileys), /Reply to the message/);
});

test('only plain text replies are converted, and a failed send falls back', async () => {
	const sent = [];
	global.db = { settings: { me: { genai: true } } };
	const sock = { user: { id: 'me' }, sendMessage: async (j, c) => sent.push(c), relayMessage: async () => { throw new Error('refused'); } };
	genai.installGenAI(sock);
	await sock.sendMessage('1@s.whatsapp.net', { text: 'hi' });
	assert.equal(sent.length, 1);
	for (const content of [{ text: 'a', mentions: ['x'] }, { image: {} }, { react: {} }, { text: 'a', edit: {} }, { text: 'see https://x.y' }]) {
		assert.equal(genai.isPlainTextReply('1@s.whatsapp.net', content), false);
	}
});
