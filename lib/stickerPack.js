'use strict';
/*
 * ".aurapack": sends the 30-sticker ES TEAMS pack kept in assets/aura-pack.zip.
 * To change the pictures, replace that file and keep the same file names and the same animated slots.
 */
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');

const LOCAL = path.join(__dirname, '..', 'assets', 'aura-pack.zip');
const MAX = 20 * 1024 * 1024;

const LABELS = ['Hello', 'Good morning', 'Online', 'Good night', 'Loading', 'Thank you', 'Deployed', 'Done', 'No way', 'On fire', 'LOL', 'Love it', 'Boom', 'Wait', 'Winner', 'Turn up', 'Shine', 'What', 'Boss', 'Secured', 'Power', 'Coffee time', 'New code', 'Busy', "Let's go", 'Bot active', 'Celebrate', 'Premium', 'GG', 'ES TEAMS'];
const ANIMATED = new Set([3, 5, 7, 10, 12, 13, 16, 17, 19, 21, 23, 25, 26, 27, 28, 30]);

const stickers = () => LABELS.map((label, i) => ({ fileName: `sticker-${i + 1}.webp`, isAnimated: ANIMATED.has(i + 1), emojis: [], accessibilityLabel: 'ES TEAMS TECH ' + label, isLottie: false, mimetype: 'image/webp' }));

async function loadZip(deps) {
	let zip;
	if (deps.fetchZip) zip = await deps.fetchZip();
	else if (fs.existsSync(LOCAL)) zip = fs.readFileSync(LOCAL);
	else throw new Error('The sticker pack file assets/aura-pack.zip is missing.');
	zip = Buffer.from(zip);
	// A zip lists its file names in plain text, so a wrong file is caught before anything is sent.
	if (zip.length > MAX || zip.subarray(0, 2).toString() !== 'PK' || stickers().some((s) => !zip.includes(s.fileName)) || !zip.includes('tray_icon.webp')) throw new Error('The sticker pack file is missing or not the expected one.');
	return zip;
}

let sending = false;

async function send(sock, m, deps = {}) {
	if (sending) throw new Error('A sticker pack is already being sent.');
	sending = true;
	try {
		const B = deps.baileys || require('@whiskeysockets/baileys');
		const zip = await loadZip(deps);
		if (B.MEDIA_HKDF_KEY_MAPPING) B.MEDIA_HKDF_KEY_MAPPING['sticker-pack'] = 'Sticker Pack';
		B.MEDIA_PATH_MAP['sticker-pack'] = '/mms/sticker-pack';
		const enc = await B.encryptedStream(zip, 'sticker-pack', { logger: sock.logger || console });
		let up;
		try { up = await sock.waUploadToServer(enc.encFilePath, { mediaType: 'sticker-pack', fileEncSha256B64: enc.fileEncSha256.toString('base64') }); }
		finally { try { fs.unlinkSync(enc.encFilePath); } catch {} }
		const msg = B.generateWAMessageFromContent(m.chat, { stickerPackMessage: {
			stickerPackId: 'es-teams-aura-v2-' + randomBytes(4).toString('hex'), name: 'ES TEAMS TECH', publisher: 'ES TEAMS TECH', stickers: stickers(),
			fileLength: enc.fileLength, fileSha256: enc.fileSha256, fileEncSha256: enc.fileEncSha256, mediaKey: enc.mediaKey, directPath: up.directPath,
			packDescription: 'ES TEAMS TECH animated sticker pack', mediaKeyTimestamp: Math.floor(Date.now() / 1000), trayIconFileName: 'tray_icon.webp', stickerPackSize: zip.length, stickerPackOrigin: 2,
		} }, { userJid: sock.user.id });
		await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
		return m.reply(`ES TEAMS aura pack sent: ${LABELS.length} stickers, ${ANIMATED.size} animated.`);
	} finally {
		sending = false;
	}
}

module.exports = { send, stickers };
