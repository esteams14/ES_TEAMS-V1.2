const test = require('node:test');
const assert = require('node:assert/strict');
const Jimp = require('jimp');
const { generateWAMessageContent } = require('@whiskeysockets/baileys');
const preview = require('../lib/channelPreview');
const { patchSendMessage } = require('../lib/channelBadge');
const interactive = require('../lib/interactive');

const IMAGE = 'https://img.test/bot.png';
const CHANNEL = 'https://whatsapp.com/channel/abc';
const realFetch = preview.fetchImage;

test.beforeEach(async () => {
	Object.assign(global, { botImage: IMAGE, wagc2: CHANNEL, ownername: 'ES TEAMS', channelJid: '123456@newsletter' });
	const png = await new Jimp(800, 400, 0x336699ff).getBufferAsync(Jimp.MIME_PNG);
	preview.fetchImage = async () => png;
});
test.afterEach(() => {
	preview.fetchImage = realFetch;
	for (const key of ['botImage', 'wagc2', 'ownername', 'channelJid']) delete global[key];
});

function fakeSock() {
	const sent = [];
	const sock = { sendMessage: async (jid, content) => { sent.push(content); return {}; } };
	patchSendMessage(sock);
	return { sock, sent };
}
const quoted = { quoted: { key: { id: 'q' } } };

test('text and banner replies get a large channel card and no link in the text', async () => {
	const { sock, sent } = fakeSock();
	await sock.sendMessage('1@s.whatsapp.net', { text: 'Invalid input.' }, quoted);
	await sock.sendMessage('1@s.whatsapp.net', { image: { url: IMAGE }, caption: 'Menu' }, quoted);
	assert.deepEqual(sent.map((c) => c.text), ['Invalid input.', 'Menu']);
	for (const content of sent) {
		assert.equal(content.image, undefined);
		assert.ok(content.contextInfo.externalAdReply.thumbnail.length > 0);
		assert.equal(content.contextInfo.externalAdReply.renderLargerThumbnail, true);
		assert.equal(content.contextInfo.forwardedNewsletterMessageInfo.newsletterJid, '123456@newsletter');
	}
	// what Baileys actually puts on the wire
	const wire = (await generateWAMessageContent(sent[0], {})).extendedTextMessage;
	assert.equal(wire.text, 'Invalid input.');
	assert.ok(wire.contextInfo.externalAdReply.thumbnail.length > 0);
});

test('button messages keep their image header, and other media is untouched', async () => {
	const { sock, sent } = fakeSock();
	const buttons = interactive.linkButtonsContent({ body: 'b', image: IMAGE, buttons: [{ type: 'cta_url', text: 'Open', url: CHANNEL }] });
	await sock.sendMessage('1@s.whatsapp.net', buttons, quoted);
	await sock.sendMessage('1@s.whatsapp.net', { image: { url: 'https://img.test/other.png' } }, quoted);
	await sock.sendMessage('1@s.whatsapp.net', { text: 'x', edit: {} }, quoted);
	assert.deepEqual(sent[0].interactive.header, { image: { url: IMAGE } });
	assert.equal(sent[0].contextInfo.externalAdReply, undefined);
	assert.equal(sent[1].image.url, 'https://img.test/other.png');
	assert.equal(sent[2].contextInfo.externalAdReply, undefined);
});

test('if the picture cannot be fetched the reply is sent normally', async () => {
	preview.fetchImage = async () => { throw new Error('offline'); };
	global.botImage = IMAGE + '?broken';
	const { sock, sent } = fakeSock();
	await sock.sendMessage('1@s.whatsapp.net', { text: 'hi' }, quoted);
	assert.equal(sent[0].text, 'hi');
});
