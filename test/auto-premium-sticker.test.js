const test = require('node:test');
const assert = require('node:assert/strict');
const premium = require('../lib/autoPremiumSticker');

test('premium stickers only touch fresh stickers sent by the bot owner', async () => {
        assert.equal(await premium.onSticker({}, { key: { fromMe: false }, message: { stickerMessage: {} } }), false);
        assert.equal(await premium.onSticker({}, { key: { fromMe: true }, message: {} }), false);
        assert.equal(await premium.onSticker({}, { key: { fromMe: true }, message: { stickerMessage: { isLottie: true } } }), false);
});
