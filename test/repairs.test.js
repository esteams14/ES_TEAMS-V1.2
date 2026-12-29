'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectMediaMessage } = require('../lib/viewOnceMedia');
const { rememberWAMessage, rememberViewOnceMessages, getStoredWAMessage } = require('../lib/viewOnceMessageStore');
const sm = require('../lib/serverManagement');
const interactive = require('../lib/interactive');

test('View Once is recognised for every type, wrapper and inline flag', () => {
	const inner = [{ conversation: 'secret' }, { imageMessage: { mimetype: 'image/jpeg' } }, { videoMessage: { mimetype: 'video/mp4' } }, { audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true } }];
	for (const content of inner) {
		for (const wrapper of ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']) {
			assert.equal(inspectMediaMessage({ ephemeralMessage: { message: { [wrapper]: { message: content } } } }).status, 'view-once');
		}
	}
	assert.equal(inspectMediaMessage({ extendedTextMessage: { text: 'x', viewOnce: true } }).kind, 'text');
	assert.equal(inspectMediaMessage({ audioMessage: { mimetype: 'audio/ogg', viewOnce: true } }).status, 'view-once');
	assert.notEqual(inspectMediaMessage({ conversation: 'plain' }).status, 'view-once');
});

test('cached messages stay in their own chat and expire after 24h', (t) => {
	const store = new Map();
	rememberWAMessage(store, { key: { id: 'A', remoteJid: '1@s.whatsapp.net' }, message: { conversation: 'x' } });
	assert.equal(getStoredWAMessage(store, { id: 'A', remoteJid: '2@s.whatsapp.net' }), undefined);
	assert.ok(getStoredWAMessage(store, { id: 'A', remoteJid: '1@s.whatsapp.net' }));
	const now = Date.now();
	t.mock.method(Date, 'now', () => now + 25 * 3600e3);
	assert.equal(getStoredWAMessage(store, { id: 'A', remoteJid: '1@s.whatsapp.net' }), undefined);
});

test('pre-filter View Once caching preserves the original media payload and ignores ordinary messages', () => {
	const store = new Map();
	const viewOnce = { key: { id: 'VO1', remoteJid: '1@s.whatsapp.net' }, message: { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg', mediaKey: Buffer.from('key') } } } } };
	const ordinary = { key: { id: 'N1', remoteJid: '1@s.whatsapp.net' }, message: { imageMessage: { mimetype: 'image/jpeg', mediaKey: Buffer.from('key') } } };
	assert.equal(rememberViewOnceMessages(store, [viewOnce, ordinary]), 1);
	assert.equal(getStoredWAMessage(store, { id: 'VO1', remoteJid: '1@s.whatsapp.net' }).viewOnceMessageV2.message.imageMessage.mediaKey.toString(), 'key');
	assert.equal(getStoredWAMessage(store, { id: 'N1', remoteJid: '1@s.whatsapp.net' }), undefined);
});

async function run(command, args, mocks) {
	const sent = [];
	Object.assign(sm, mocks);
	interactive.send = async (sock, jid, content) => sent.push(JSON.stringify(content));
	const handlers = require('../lib/esteamsCommands')({ api: {}, bold: (s) => s, sendBrandedReply: async (sock, m, c) => sent.push(c.body), requireArg() {}, requireQuotedImage() {}, channelInfo: () => ({}) });
	const sock = { sendMessage: async (jid, c) => sent.push(JSON.stringify(c)) };
	await (handlers.handlers || handlers)[command](sock, { fromMe: true, key: { fromMe: true }, chat: 'c', args, reply: async (x) => sent.push(x) });
	return sent.join('\n');
}
global.xprefix = '.';
process.env.PAIR_POLL_MS = '1';

test('.pair puts a number on an empty server and returns the code with a copy button', async () => {
	let deployed;
	let polls = 0;
	const out = await run('pair', ['234', '8000000000'], {
		listServers: async () => [{ id: 's1', name: 'Server 1', status: 'unassigned' }],
		deployServer: async (id, n) => { deployed = [id, n]; },
		pairServer: async () => (++polls < 3 ? { status: 'starting' } : { status: 'pairing', pairingCode: 'ABCD1234' }),
	});
	assert.deepEqual(deployed, ['s1', '2348000000000']);
	assert.match(out, /ABCD1234/);
	assert.match(out, /"type":"cta_copy"/);
	assert.match(out, /"text":"Copy code"/);
	assert.match(out, /"code":"ABCD1234"/);
	assert.match(out, /"copyButtonFormat":"interactive"/);
});

test('.pair stops with the real reason when the server crashes', async () => {
	const out = await run('pair', [], {
		listServers: async () => [{ id: 's1', name: 'Server 1', status: 'starting', phoneNumber: '1' }],
		pairServer: async () => ({ status: 'crashed', lastError: 'The build failed.' }),
	});
	assert.match(out, /The build failed/);
});

test('.server is one list message and insufficient coins shows BUY COINS', async () => {
	const list = await run('server', [], { listServers: async () => [{ id: 's1', name: 'Server 1', status: 'connected' }] });
	assert.match(list, /OPEN SERVERS/);
	assert.match(list, /CREATE SERVER/);
	const coins = await run('servercreate', ['heroku-premium-28'], { createServer: async () => { throw Object.assign(new Error('x'), { code: 'coins/insufficient' }); } });
	assert.match(coins, /BUY COINS/);
	assert.match(coins, /buy=coins#buy-coins/);
});
