'use strict';
/*
 * Replies WITHOUT buttons go out as a real WhatsApp link preview: the bot image plus a visible, tappable channel link.
 * Messages with buttons or lists are left alone and keep their normal image header.
 * Turn off with CHANNEL_IMAGE_PREVIEW=off.
 */
const isOff = () => /^(0|off|false|no|disabled)$/i.test(String(process.env.CHANNEL_IMAGE_PREVIEW || 'on').trim());
const isUrl = (value) => typeof value === 'string' && /^https?:\/\/\S+$/i.test(value);

const CACHE_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
let cache = null; // { key, expires, promise }

async function fetchImage(url) {
	const res = await require('axios').get(url, { responseType: 'arraybuffer', timeout: 10000, maxContentLength: 5 * 1024 * 1024 });
	return Buffer.from(res.data);
}

async function buildThumbnails(sock, url) {
	const Jimp = require('jimp');
	const source = await Jimp.read(await module.exports.fetchImage(url));
	const jpeg = (image, quality) => image.quality(quality).getBufferAsync(Jimp.MIME_JPEG);
	const small = await jpeg(source.clone().scaleToFit(300, 300), 60);
	let large;
	// The large card needs the picture uploaded to WhatsApp. If that fails, the small preview is still sent.
	if (sock.waUploadToServer) {
		try {
			const full = source.clone().scaleToFit(1200, 1200);
			const { width, height } = full.bitmap;
			const { prepareWAMessageMedia } = require('@whiskeysockets/baileys');
			const { imageMessage } = await prepareWAMessageMedia(
				{ image: await jpeg(full, 85), jpegThumbnail: small.toString('base64'), width, height },
				{ upload: sock.waUploadToServer, mediaTypeOverride: 'thumbnail-link' },
			);
			large = imageMessage;
		} catch (error) {
			console.warn('[preview] large thumbnail upload failed: ' + (error.message || error));
		}
	}
	return { small, large };
}

function thumbnails(sock, url) {
	if (cache && cache.key === url && cache.expires > Date.now()) return cache.promise;
	const entry = { key: url, expires: Date.now() + CACHE_MS };
	entry.promise = buildThumbnails(sock, url).then(
		(result) => { if (!result.large) entry.expires = Date.now() + RETRY_MS; return result; },
		(error) => { if (cache === entry) cache = null; throw error; },
	);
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

/** The same reply as a link preview. On any failure the original message is returned unchanged. */
async function toPreview(sock, content) {
	try {
		const { small, large } = await thumbnails(sock, global.botImage);
		const { image, caption, text, ...rest } = content;
		const body = String((image ? caption : text) || '');
		const url = global.wagc2;
		return {
			...rest,
			text: body.includes(url) ? body : (body ? body + '\n\n' : '') + url,
			linkPreview: {
				'matched-text': url,
				title: global.channelName || global.ownername || 'ES TEAMS',
				description: 'Tap to open our WhatsApp channel',
				jpegThumbnail: small,
				highQualityThumbnail: large,
			},
		};
	} catch (error) {
		console.warn('[preview] could not build the link preview, sending normally: ' + (error.message || error));
		return content;
	}
}

module.exports = { eligible, toPreview, isOff, fetchImage };
