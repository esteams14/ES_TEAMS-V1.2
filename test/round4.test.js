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

test('.addmeta checks permissions first and never changes group settings', async () => {
	const replies = [];
	let group;
	let outcome;
	let attempts = 0;
	const sock = {
		user: { id: '234:7@s.whatsapp.net', lid: '99:7@lid' },
		groupMetadata: async () => group,
		groupParticipantsUpdate: async () => { attempts++; if (outcome === 'throw') throw new Error('forbidden'); return [{ status: outcome }]; },
		groupSettingUpdate: async () => assert.fail('settings must not change'),
	};
	const run = () => experimental.handle('addmeta', { sock, m: { isGroup: true, fromMe: true, chat: '9@g.us', reply: async (t) => replies.push(t) } });
	group = { memberAddMode: false, participants: [{ id: '99@lid', admin: null }] };
	await assert.rejects(run(), /not an admin/);
	assert.equal(attempts, 0);
	group = { memberAddMode: false, participants: [{ id: '99@lid', admin: 'admin' }] };
	outcome = '200';
	await run();
	assert.match(replies[0], /added/);
	outcome = 'throw';
	await assert.rejects(run(), /Advanced chat privacy/);
	assert.equal(attempts, 2);
	await assert.rejects(experimental.handle('addmeta', { sock, m: { isGroup: false } }), /only be used in a group/);
});
