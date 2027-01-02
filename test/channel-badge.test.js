const test = require('node:test');
const assert = require('node:assert/strict');
const { patchSendMessage } = require('../lib/channelBadge');
const { noteForwardedPost, channelFromReply } = require('../lib/channelStatus');

test.afterEach(() => { for (const key of ['channelJid', 'channelName', 'ownername', 'wagcJid', 'db']) delete global[key]; });

function fakeSock() {
	const sent = [];
	const sock = { sendMessage: async (jid, content, options) => { sent.push({ jid, content, options }); return {}; } };
	patchSendMessage(sock);
	return { sock, sent };
}
const badgeId = (item) => item.content.contextInfo?.forwardedNewsletterMessageInfo?.newsletterJid;

test('the View channel badge uses a saved or configured ID without any WhatsApp lookup', async () => {
	const { sock, sent } = fakeSock();
	global.wagcJid = '111111@newsletter';
	await sock.sendMessage('1@s.whatsapp.net', { text: 'a' });
	global.db = { settings: { channel: { jid: '222222@newsletter' } } };
	await sock.sendMessage('1@s.whatsapp.net', { text: 'b' });
	assert.deepEqual(sent.map(badgeId), ['111111@newsletter', '222222@newsletter']);
});

test('stickers, polls and reactions are left as they were', async () => {
	const { sock, sent } = fakeSock();
	global.channelJid = '111111@newsletter';
	for (const content of [{ sticker: {} }, { poll: {} }, { react: {} }]) await sock.sendMessage('1@s.whatsapp.net', content);
	assert.deepEqual(sent.map(badgeId), [undefined, undefined, undefined]);
});

test('.setchannel can read the ID from a forwarded channel post', () => {
	const info = { forwardedNewsletterMessageInfo: { newsletterJid: '333333@newsletter', newsletterName: 'ES' } };
	assert.equal(channelFromReply({ quoted: { contextInfo: info } }).jid, '333333@newsletter');
	noteForwardedPost({ key: { id: 'A' }, msg: { contextInfo: info } });
	assert.equal(channelFromReply({ quoted: { id: 'A' } }).jid, '333333@newsletter');
	assert.equal(channelFromReply({ quoted: { id: 'B' } }), null);
});
