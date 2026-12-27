'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const automation = require('../lib/automation');
const experimental = require('../lib/experimental');

test('anti-edit works from messages.update across PN/LID, once, for text and media; anti-delete still works', async () => {
	const sent = [];
	const sock = { user: { id: 'me' }, decodeJid: (j) => j, sendMessage: async (j, c) => sent.push(c) };
	global.db = { settings: { me: { antiedit: true, antidelete: true } }, groups: {} };
	const key = { id: 'A', remoteJid: '9@g.us', participant: '7@lid', participantAlt: '234@s.whatsapp.net' };
	await automation.handleUpsert(sock, { type: 'notify', messages: [{ key, message: { imageMessage: { caption: 'first' } } }] });
	const update = [{ key: { id: 'A', remoteJid: '9@g.us', participant: '234@s.whatsapp.net' }, update: { message: { editedMessage: { message: { imageMessage: { caption: 'second' } } } } } }];
	await automation.handleUpdates(sock, update);
	await automation.handleUpdates(sock, update);
	assert.equal(sent.length, 2);
	assert.match(sent[0].text, /first[\s\S]*second/);
	assert.equal(sent[1].forward.message.imageMessage.caption, 'first');
	await automation.handleUpsert(sock, { type: 'notify', messages: [{ key: { ...key, id: 'D' }, message: { protocolMessage: { type: 0, key } } }] });
	assert.match(sent[2].text, /Deleted message[\s\S]*second/);
});

test('.addmeta adds the bot identity and explains refusals', async () => {
	const replies = [];
	let status = '200';
	const sock = { groupParticipantsUpdate: async (jid, list) => { assert.deepEqual(list, ['867051314767696@bot']); return [{ status }]; } };
	const m = { chat: '9@g.us', reply: async (t) => replies.push(t) };
	const run = (guard = async () => {}) => experimental.handle('addmeta', { sock, m, requireGroupAdmin: guard });
	await run();
	assert.match(replies[0], /added/);
	status = '403';
	await assert.rejects(run(), /refused/);
	await assert.rejects(run(async () => { throw new Error('This command can only be used in a group.'); }), /only be used in a group/);
});
