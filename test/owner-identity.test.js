'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isConfiguredOwner, getConfiguredOwnerNumber } = require('../lib/ownerIdentity');

test.beforeEach(() => {
	global.ownernumber = ['+234 901 895 8092'];
	global.creator = '2349018958092@s.whatsapp.net';
});

test('normalizes and returns the configured owner number for the vCard', () => {
	assert.equal(getConfiguredOwnerNumber(), '2349018958092');
});

test('recognizes the owner in a direct chat and a group by sender identity', () => {
	assert.equal(isConfiguredOwner({ fromMe: false, chat: '2349018958092@s.whatsapp.net', sender: '2349018958092:12@s.whatsapp.net' }), true);
	assert.equal(isConfiguredOwner({ fromMe: false, chat: '120363000000@g.us', sender: '2349018958092@s.whatsapp.net' }), true);
});

test('does not grant owner access to another sender or an unrelated group chat', () => {
	assert.equal(isConfiguredOwner({ fromMe: false, chat: '2348111111111@s.whatsapp.net', sender: '2348111111111@s.whatsapp.net' }), false);
	assert.equal(isConfiguredOwner({ fromMe: false, chat: '120363000000@g.us', sender: '111@s.whatsapp.net' }), false);
});

test('preserves bot-self owner recognition', () => {
	assert.equal(isConfiguredOwner({ fromMe: true, key: { fromMe: true } }), true);
});
