// Admin detection across phone-number IDs, LIDs and device numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const groupAdmin = require('../lib/groupAdmin');

const sock = { user: { id: '2349000000000:1@s.whatsapp.net', lid: '555:1@lid' } };
const group = (...participants) => ({ participants });

test('the bot is found by its LID or its number, despite the device number', () => {
	assert.equal(groupAdmin.isBotAdmin(sock, group({ id: '555@lid', admin: 'admin' })), true);
	assert.equal(groupAdmin.isBotAdmin(sock, group({ id: '1@lid', phoneNumber: '2349000000000@s.whatsapp.net', admin: 'superadmin' })), true);
});

test('a bot that is not an admin, or not listed, is not treated as one', () => {
	assert.equal(groupAdmin.isBotAdmin(sock, group({ id: '555@lid', admin: null })), false);
	assert.equal(groupAdmin.isBotAdmin(sock, group({ id: '777@lid', admin: 'admin' })), false);
});

test('a command from the bot number matches a LID-only member list', () => {
	const m = { sender: '2349000000000@s.whatsapp.net', key: { fromMe: true } };
	assert.equal(groupAdmin.isAdmin(group({ id: '555@lid', admin: 'admin' }), groupAdmin.senderIds(sock, m)), true);
});

test('another member does not borrow the bot admin role', () => {
	const m = { sender: '888@lid', key: { participant: '888:3@lid' } };
	const members = group({ id: '555@lid', admin: 'admin' }, { id: '888@lid', admin: null });
	assert.equal(groupAdmin.isAdmin(members, groupAdmin.senderIds(sock, m)), false);
});
