'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sm = require('../lib/serverManagement');
const interactive = require('../lib/interactive');
const create = require('../lib/esteamsCommands');

// Website and WhatsApp are mocked.
test('.otplock: premium button, list buttons and owner flag', async () => {
	global.xprefix = '.'; global.botImage = 'https://example.com/a.png';
	const sent = []; const calls = [];
	interactive.send = async (sock, jid, content) => { sent.push(content); };
	const { handlers } = create({ api: {}, bold: (s) => `*${s}*`, sendBrandedReply: async (s, m, o) => sent.push(o), requireArg: () => '', requireQuotedImage: () => null, channelInfo: () => ({}) });
	const m = (args, fromMe = true) => ({ args, fromMe, key: { fromMe }, chat: 'c', sender: '2347000000000@s.whatsapp.net', reply: async () => {} });

	sm.otpLock = async (body) => { calls.push(body); throw Object.assign(new Error('This command requires a Premium account from ES Teams TV.'), { code: 'premium/required' }); };
	await handlers.otplock({}, m(['2348011111111'], false));
	assert.equal(calls[0].isOwner, false);
	assert.equal(calls[0].action, 'add');
	assert.match(JSON.stringify(sent[0]), /GET PREMIUM.*account\?premium=1/);

	sm.otpLock = async () => ({ entries: [{ number: '2348011111111', active: true, createdAt: 0, lastEvent: null }] });
	await handlers.otplock({}, m(['listnumbers']));
	const text = JSON.stringify(sent[1]);
	for (const label of ['TURN ON', 'TURN OFF', 'LAST ATTEMPT', 'REFRESH', 'ACTIVE']) assert.match(text, new RegExp(label));
});
