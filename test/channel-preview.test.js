const test = require('node:test');
const assert = require('node:assert/strict');
const preview = require('../lib/channelPreview');

test.afterEach(() => {
        delete global.botImage;
        delete global.wagc2;
        delete global.channelName;
        delete global.ownername;
        delete process.env.CHANNEL_IMAGE_PREVIEW;
});

test('the bot image becomes a clickable channel preview card', () => {
        Object.assign(global, { botImage: 'https://cdn.test/bot.jpg', wagc2: 'https://whatsapp.com/channel/abc', channelName: 'ES TEAMS TV' });
        const info = preview.contextInfo();
        assert.deepEqual(info.externalAdReply, {
                title: 'ES TEAMS TV',
                body: 'Tap to open our WhatsApp channel',
                mediaType: 1,
                thumbnailUrl: 'https://cdn.test/bot.jpg',
                sourceUrl: 'https://whatsapp.com/channel/abc',
                renderLargerThumbnail: true,
                showAdAttribution: false,
        });
});

test('the preview can be turned off or skipped when there is no image URL', () => {
        Object.assign(global, { botImage: 'https://cdn.test/bot.jpg', wagc2: 'https://whatsapp.com/channel/abc' });
        process.env.CHANNEL_IMAGE_PREVIEW = 'off';
        assert.equal(preview.contextInfo(), null);
        delete process.env.CHANNEL_IMAGE_PREVIEW;
        global.botImage = './local.jpg';
        assert.equal(preview.contextInfo(), null);
});
