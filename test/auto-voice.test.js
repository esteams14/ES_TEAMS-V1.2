const test = require('node:test');
const assert = require('node:assert/strict');
const autoVoice = require('../lib/autoVoice');

test('auto voice only touches fresh voice notes recorded by the owner', async () => {
        assert.equal(await autoVoice.onVoice({}, { key: { fromMe: false }, message: { audioMessage: { ptt: true } } }), false);
        assert.equal(await autoVoice.onVoice({}, { key: { fromMe: true }, message: { audioMessage: { ptt: false } } }), false);
        assert.equal(await autoVoice.onVoice({}, { key: { fromMe: true }, message: { audioMessage: { ptt: true, contextInfo: { isForwarded: true } } } }), false);
});
