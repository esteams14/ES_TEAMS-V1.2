'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const shield = require('../lib/shield');
const automation = require('../lib/automation');
const genai = require('../lib/genaiMessage');

test('anti-bug rejects huge and deeply nested payloads but not normal ones', () => {
	assert.equal(shield.inspectPayload({ conversation: 'hello' }), null);
	assert.ok(shield.inspectPayload({ conversation: 'x'.repeat(200000) }));
	let deep = {};
	for (let i = 0; i < 60; i++) deep = { m: deep };
	assert.ok(shield.inspectPayload(deep));
});

test('anti-bug keeps recoverable View Once media available to .vv and Anti-VV', () => {
	let deep = {};
	for (let i = 0; i < 60; i++) deep = { nested: deep };
	const media = { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg', mediaKey: Buffer.from('secret-key') } } }, unrelated: deep };
	const unrecoverable = { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg' } } }, unrelated: deep };
	const sock = { user: { id: 'bot' }, sendMessage: async () => {} };
	assert.equal(shield.filterIncoming(sock, { messages: [{ key: { id: 'good', remoteJid: '1@s.whatsapp.net' }, message: media }] }).messages.length, 1);
	assert.equal(shield.filterIncoming(sock, { messages: [{ key: { id: 'bad', remoteJid: '1@s.whatsapp.net' }, message: unrecoverable }] }).messages.length, 0);
});

test('anti-ban drops repeats, paces a chat and stops mass sending', async () => {
	let clock = 0;
	let count = 0;
	const sock = { sendMessage: async () => { count++; } };
	shield.guardSending(sock, { now: () => clock, sleep: async (ms) => { clock += ms; } });
	for (let i = 0; i < 4; i++) await sock.sendMessage('a', { text: 'same' });
	assert.equal(count, 2);
	for (let i = 0; i < 30; i++) await sock.sendMessage('a', { image: {} });
	assert.ok(clock > 0 && count === 32);
	await assert.rejects(async () => { for (let i = 0; i < 12; i++) await sock.sendMessage('c' + i, { text: 'a long broadcast text for everyone' }); }, /paused/);
});

test('anti-edit, anti-delete and per-type anti-call', async () => {
	const sent = [];
	const sock = { user: { id: 'me' }, decodeJid: (j) => j, sendMessage: async (j, c) => sent.push(c.text), rejectCall: async (id) => sent.push('rejected ' + id) };
	global.db = { settings: { me: { antiedit: true, antidelete: true, anticallvideo: true } }, groups: {} };
	const key = { id: '1', remoteJid: '5@s.whatsapp.net' };
	const run = (message, id) => automation.handleUpsert(sock, { type: 'notify', messages: [{ key: { ...key, id }, message }] });
	await run({ conversation: 'first' }, '1');
	await run({ protocolMessage: { type: 14, key, editedMessage: { conversation: 'second' } } }, 'e');
	assert.match(sent[0], /first[\s\S]*second/);
	await run({ protocolMessage: { type: 0, key } }, 'd');
	assert.match(sent[1], /second/);
	sent.length = 0;
	const call = (id, isVideo) => ({ id, isVideo, status: 'offer', from: '5' });
	await automation.handleCalls(sock, [call('v', false), call('w', true), call('w', true), call('x', true)]);
	assert.deepEqual(sent, ['rejected w', 'This user has restricted calls.', 'rejected x']);
});

test('GenAI variants encode with the rendering config and edit replay', async () => {
	const { proto } = await import('@whiskeysockets/baileys');
	const relayed = [];
	await genai.sendGenAIMessage({ relayMessage: async (j, c) => { relayed.push(proto.Message.decode(proto.Message.encode(c).finish())); return 'ID'; } }, '1@s.whatsapp.net', 'hi', { variant: 'b' });
	assert.equal(relayed.length, 2);
	assert.ok(relayed[0].messageContextInfo.botMetadata.botRenderingConfigMetadata.bloksVersioningId);
	assert.equal(relayed[1].botForwardedMessage.message.protocolMessage.type, 14);
});
