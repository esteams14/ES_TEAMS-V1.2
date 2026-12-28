'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { apply, snapshot } = require('../lib/siteSettings');

test('website anti-call setting controls both voice and video calls and reports its state', () => {
  const settings = {};
  apply(settings, { ANTI_CALL: 'true' });
  assert.equal(settings.anticall, true);
  assert.equal(settings.anticallvoice, true);
  assert.equal(settings.anticallvideo, true);
  assert.equal(snapshot(settings).ANTI_CALL, true);
  apply(settings, { ANTI_CALL: false });
  assert.equal(settings.anticallvoice, false);
  assert.equal(settings.anticallvideo, false);
  assert.equal(snapshot(settings).ANTI_CALL, false);
});

test('website anti-call reports off if voice or video rejection has been disabled separately', () => {
  assert.equal(snapshot({ anticallvoice: true, anticallvideo: false }).ANTI_CALL, false);
});
