'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { inspectMediaMessage } = require('../lib/viewOnceMedia');

const source = fs.readFileSync(require.resolve('../ES_TEAMS-V1.js'), 'utf8');
const body = source.slice(source.indexOf('async function handleHeartViewOnce'), source.indexOf('module.exports = async (sock, m)'));
const calls = [];
const heart = new Function('getStoredWAMessage', 'inspectMediaMessage', 'getConfiguredCommand', 'handleOwnerMediaCommand', body + 'return handleHeartViewOnce;')(
	() => undefined, inspectMediaMessage, () => 'vv', async (sock, m, command) => { await m.reply('should be silent'); calls.push(command); });

test('only the owner replying with a lone heart to a View Once runs .vv, silently', async () => {
	global.db = { settings: {} };
	const sock = { user: { id: 'me' }, decodeJid: (j) => j };
	const message = (text, quotedMessage, fromMe = true) => ({ fromMe, key: { fromMe }, chat: 'c', body: text, reply: () => assert.fail('nothing may be sent'), message: { extendedTextMessage: { contextInfo: { stanzaId: 'Q', quotedMessage } } } });
	const viewOnce = { imageMessage: { viewOnce: true, mimetype: 'image/jpeg' } };
	assert.equal(await heart(sock, message('❤️', viewOnce)), true);
	assert.equal(await heart(sock, message('❤️', { conversation: 'hi' })), false);
	assert.equal(await heart(sock, message('😂', viewOnce)), false);
	assert.equal(await heart(sock, message('❤️ nice', viewOnce)), false);
	assert.equal(await heart(sock, message('❤️', viewOnce, false)), false);
	assert.deepEqual(calls, ['vv']);
});
