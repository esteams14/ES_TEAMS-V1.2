'use strict';

const isOff = () => /^(0|off|false|no|disabled)$/i.test(String(process.env.CHANNEL_IMAGE_PREVIEW || 'on').trim());

/**
 * A clickable channel preview card. Using externalAdReply keeps the bot image as
 * a small preview instead of an image attachment, so it still renders when the
 * recipient has photo auto-download turned off.
 */
function contextInfo() {
        const image = global.botImage, channel = global.wagc2;
        if (isOff() || typeof image !== 'string' || !/^https?:\/\//i.test(image) || typeof channel !== 'string' || !/^https?:\/\//i.test(channel)) return null;
        return {
                externalAdReply: {
                        title: global.channelName || global.ownername || 'ES TEAMS TV',
                        body: 'Tap to open our WhatsApp channel',
                        mediaType: 1,
                        thumbnailUrl: image,
                        sourceUrl: channel,
                        renderLargerThumbnail: true,
                        showAdAttribution: false,
                },
        };
}

module.exports = { contextInfo, isOff };
