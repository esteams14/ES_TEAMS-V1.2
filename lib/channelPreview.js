'use strict';
/*
 * Replies WITHOUT buttons get a large tappable channel card with the bot image. No link is added to the text.
 * Messages with buttons or lists are left alone and keep their normal image header.
 * Turn off with CHANNEL_IMAGE_PREVIEW=off.
 */
const isOff = () => /^(0|off|false|no|disabled)$/i.test(String(process.env.CHANNEL_IMAGE_PREVIEW || 'on').trim());
const { channelName } = require('./channelStatus');
const isUrl = (value) => typeof value === 'string' && /^https?:\/\/\S+$/i.test(value);

const CACHE_MS = 6 * 60 * 60 * 1000;

async function fetchImage(url) {
	const res = await require('axios').get(url, { responseType: 'arraybuffer', timeout: 10000, maxContentLength: 5 * 1024 * 1024 });
	return Buffer.from(res.data);
}

let cache = null; // { url, expires, promise }

async function buildThumbnail(url) {
	const Jimp = require('jimp');
	const image = await Jimp.read(await module.exports.fetchImage(url));
	// The picture itself travels inside the message, so it shows without the phone fetching any link.
	return image.scaleToFit(800, 1000).quality(75).getBufferAsync(Jimp.MIME_JPEG);
}

function thumbnail(url) {
	if (cache && cache.url === url && cache.expires > Date.now()) return cache.promise;
	const entry = { url, expires: Date.now() + CACHE_MS };
	entry.promise = buildThumbnail(url).catch((error) => { if (cache === entry) cache = null; throw error; });
	cache = entry;
	return entry.promise;
}

/** Plain text replies, and replies whose only picture is the bot banner. */
function eligible(jid, content, options) {
	if (isOff() || !options?.quoted || options.skipChannelBadge || /@newsletter$|^status@broadcast$/.test(String(jid || ''))) return false;
	if (!isUrl(global.botImage) || !isUrl(global.wagc2)) return false;
	if (!content || content.edit || content.linkPreview !== undefined || content.contextInfo?.externalAdReply) return false;
	if (typeof content.text === 'string') return !!content.text.trim();
	return content.image?.url === global.botImage && !content.viewOnce;
}

/** The same reply with the channel card. On any failure the original message is returned unchanged. */
async function toPreview(content) {
	try {
		const picture = await thumbnail(global.botImage);
		const { image, caption, text, contextInfo, ...rest } = content;
		return {
			...rest,
			text: String((image ? caption : text) || ' '),
			linkPreview: null, // no second, automatic preview for links already in the reply
			contextInfo: {
				...(contextInfo || {}),
				externalAdReply: {
					title: channelName(),
					body: 'Tap to open our WhatsApp channel',
					mediaType: 1,
					thumbnail: picture,
					sourceUrl: global.wagc2,
					renderLargerThumbnail: true,
					showAdAttribution: false,
				},
			},
		};
	} catch (error) {
		console.warn('[preview] could not build the channel card, sending normally: ' + (error.message || error));
		return content;
	}
}

module.exports = { eligible, toPreview, isOff, fetchImage };
