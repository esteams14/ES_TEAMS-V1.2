'use strict';
/*
 * ".ptag", ".codepoll", ".livephoto" and ".products": WhatsApp message types the normal send helpers do not cover.
 * Each works only in groups and only for the number the bot is linked to (checked where the commands are registered).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { randomBytes } = require('crypto');

const MAX_MEDIA = 16 * 1024 * 1024;
const uid = (j) => String(j || '').split(':')[0].split('@')[0];
const newId = () => '3EB0' + randomBytes(18).toString('hex').toUpperCase();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const locks = new Map();
const busy = (key, ms) => { if (Date.now() - (locks.get(key) || 0) < ms) return true; locks.set(key, Date.now()); return false; };
const load = (deps) => deps.baileys || require('@whiskeysockets/baileys');
const groupOnly = (m, name) => { if (!m.isGroup) throw new Error(`${name} works in groups only.`); };
// The words typed after the command, with their line breaks.
const typed = (m) => (m.body ? String(m.body).replace(/^\S+\s*/, '') : (m.args || []).join(' ')).trim();

const botImage = async (deps) => Buffer.from(deps.fetchImage ? await deps.fetchImage() : (await require('axios').get(global.botImage, { responseType: 'arraybuffer', timeout: 15000, maxContentLength: MAX_MEDIA })).data);

// ---------------------------------------------------------------------------------------- .ptag
// Each member receives the group message addressed to their own name. Everyone gets the same words.
async function ptag(sock, m, deps = {}) {
	groupOnly(m, '.ptag');
	const groupAdmin = require('./groupAdmin');
	const from = m.chat;
	const meta = await sock.groupMetadata(from);
	if (!groupAdmin.isBotAdmin(sock, meta)) throw new Error('This number must be a group admin to tag everyone.');
	const words = typed(m).slice(0, 500) || 'you have been tagged by ES TEAMS TECH';
	const mode = meta.addressingMode || 'lid';
	const mePn = uid(sock.user.id);
	const meLid = sock.user.lid ? uid(sock.user.lid) : null;
	const meIds = [mePn, meLid].filter(Boolean);
	const idsOf = (p) => [p.id, p.lid, p.phoneNumber].filter(Boolean).map(uid);
	const others = meta.participants.filter((p) => !idsOf(p).some((j) => meIds.includes(j)));
	if (others.length > 256) throw new Error('This group is too large for .ptag (256 members at most).');
	if (busy('ptag:' + from, 60000)) throw new Error('Wait a minute before tagging this group again.');
	const targetOf = (p) => (mode === 'lid' ? p.lid || p.id : p.phoneNumber || p.id);
	const meForGroup = mode === 'lid' && meLid ? meLid + '@lid' : mePn + '@s.whatsapp.net';
	const devices = (await sock.getUSyncDevices([...others.map(targetOf), meForGroup], true, false)).map((d) => d.jid).filter((j) => j !== sock.user.id && j !== sock.user.lid);
	const msgId = newId();
	let reached = 0, failed = 0;
	for (let start = 0; start < others.length; start += 12) {
		const chunk = others.slice(start, start + 12);
		const nodes = [];
		let identity = false;
		const mine = (p) => devices.filter((j) => idsOf(p).includes(uid(j)));
		try { await sock.assertSessions(chunk.flatMap(mine)); } catch (error) { console.warn('[ptag] sessions:', error.message); }
		for (const p of chunk) {
			const own = mine(p);
			if (!own.length) { failed++; continue; }
			const target = targetOf(p);
			try {
				const made = await sock.createParticipantNodes(own, { extendedTextMessage: { text: `Hey @${uid(target)} ${words}`, contextInfo: { mentionedJid: [target] } } });
				nodes.push(...made.nodes);
				identity = identity || made.shouldIncludeDeviceIdentity;
				reached++;
			} catch (error) {
				failed++;
				console.warn('[ptag] member:', error.message);
			}
		}
		if (start === 0) {
			const linked = devices.filter((j) => meIds.includes(uid(j)));
			if (linked.length) {
				try {
					await sock.assertSessions(linked);
					const made = await sock.createParticipantNodes(linked, { deviceSentMessage: { destinationJid: from, message: { extendedTextMessage: { text: `Hey @everyone ${words}` } } } });
					nodes.push(...made.nodes);
					identity = identity || made.shouldIncludeDeviceIdentity;
				} catch (error) { console.warn('[ptag] own devices:', error.message); }
			}
		}
		if (!nodes.length) continue;
		const content = [{ tag: 'enc', attrs: { v: '2', type: 'skmsg' } }, { tag: 'participants', attrs: {}, content: nodes }];
		if (identity) content.push({ tag: 'device-identity', attrs: {}, content: load(deps).encodeSignedDeviceIdentity(sock.authState.creds.account, true) });
		await sock.sendNode({ tag: 'message', attrs: { id: msgId, to: from, type: 'text', addressing_mode: mode }, content });
		if (start + 12 < others.length) await pause(deps.wait ?? 1500);
	}
	return m.reply(`ES TEAMS TAG sent to ${reached} of ${others.length} members.${failed ? ` ${failed} could not be reached.` : ''}`);
}

// ------------------------------------------------------------------------------------ .codepoll
// The newer poll type: ends after 24 hours, hides voter names and lets members add options.
async function codepoll(sock, m, deps = {}) {
	groupOnly(m, '.codepoll');
	const { proto, prepareWAMessageMedia } = load(deps);
	const parts = typed(m).split('|').map((s) => s.trim()).filter(Boolean);
	if (parts.length && (parts.length < 3 || parts.length > 13)) throw new Error(`Usage: ${global.xprefix}codepoll Question | option 1 | option 2`);
	const [name, ...options] = parts.length ? parts.map((s) => s.slice(0, 100)) : ['Which code should I share next?', 'New feature code', 'Bug fix code', 'Full bot code'];
	if (busy('poll:' + m.chat, 30000)) throw new Error('Wait a moment before sending another poll.');
	const from = m.chat;
	const line = 'ES TEAMS TECH — I will be sharing new codes here, vote for what you want next.';
	const { imageMessage } = await prepareWAMessageMedia({ image: await botImage(deps), caption: line }, { upload: sock.waUploadToServer });
	if (!imageMessage?.fileSha256) throw new Error('The picture could not be prepared.');
	const image = { ...imageMessage, caption: line };
	// The quoted picture above the poll, shown as sent by this number.
	const ciBytes = proto.ContextInfo.encode(proto.ContextInfo.fromObject({ stanzaId: newId(), participant: uid(sock.user.id) + '@s.whatsapp.net', remoteJid: from, quotedMessage: { imageMessage: image } })).finish();
	const content = { pollCreationMessageV6: { name, options: options.map((optionName) => ({ optionName })), selectableOptionsCount: 1, ciBytes, endTime: Date.now() + 24 * 60 * 60 * 1000, hideParticipantName: true, allowAddOption: true }, messageContextInfo: { messageSecret: randomBytes(32) } };

	// This Baileys version cannot encode that poll, so it is added by hand for this one send and then restored.
	const M = proto.Message;
	try { M.encode({}).finish(); } catch {}
	const encode = M.encode, fromObject = M.fromObject;
	const wrappedFrom = function (object) { const msg = fromObject.call(this, object); if (object?.pollCreationMessageV6) msg.pollCreationMessageV6 = object.pollCreationMessageV6; return msg; };
	const wrappedEncode = function (message, writer) {
		const poll = message?.pollCreationMessageV6;
		if (poll?.ciBytes !== ciBytes) return encode.call(this, message, writer); // every other message is untouched
		delete message.pollCreationMessageV6;
		const w = encode.call(this, message, writer);
		message.pollCreationMessageV6 = poll;
		const sub = w.uint32(954).fork();
		sub.uint32(18).string(poll.name);
		for (const o of poll.options) { const option = sub.uint32(26).fork(); option.uint32(10).string(o.optionName); option.ldelim(); }
		sub.uint32(32).uint32(1);
		sub.uint32(42).bytes(poll.ciBytes);
		sub.uint32(72).int64(poll.endTime);
		sub.uint32(80).bool(true);
		sub.uint32(88).bool(true);
		sub.ldelim();
		return w;
	};
	M.fromObject = wrappedFrom;
	M.encode = wrappedEncode;
	try {
		await sock.relayMessage(from, content, { additionalNodes: [{ tag: 'meta', attrs: { polltype: 'creation' } }] });
	} finally {
		if (M.encode === wrappedEncode) M.encode = encode;
		if (M.fromObject === wrappedFrom) M.fromObject = fromObject;
	}
	return m.reply('ES TEAMS POLL sent. It ends in 24 hours, names are hidden and members can add options.');
}

// ----------------------------------------------------------------------------------- .livephoto
function ffmpegRun(args) {
	let ffmpeg = 'ffmpeg';
	try { ffmpeg = require('@ffmpeg-installer/ffmpeg').path; } catch {}
	return new Promise((resolve, reject) => execFile(ffmpeg, args, { timeout: 90000 }, (e) => (e ? reject(e) : resolve())));
}

/** A 3 second 720x720 clip and its still, from a video (keeping its sound) or a picture (silent). */
async function renderLive(source, isVideo, run = ffmpegRun) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-live-'));
	try {
		const input = path.join(dir, 'in'), clip = path.join(dir, 'live.mp4'), still = path.join(dir, 'still.jpg');
		fs.writeFileSync(input, source);
		const square = 'scale=720:720:force_original_aspect_ratio=increase,crop=720:720';
		const output = ['-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '128k', clip];
		const silent = ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo'];
		if (isVideo) {
			// A video without sound gets a silent track, which a live photo needs.
			await run(['-y', '-v', 'error', '-i', input, '-vf', square, '-map', '0:v:0', '-map', '0:a:0', ...output])
				.catch(() => run(['-y', '-v', 'error', '-i', input, ...silent, '-vf', square, '-map', '0:v:0', '-map', '1:a:0', ...output]));
		} else {
			await run(['-y', '-v', 'error', '-loop', '1', '-framerate', '30', '-i', input, ...silent, '-vf', "scale=1440:1440:force_original_aspect_ratio=increase,crop=1440:1440,zoompan=z='min(1+0.0022*on,1.20)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=90:s=720x720:fps=30", '-map', '0:v:0', '-map', '1:a:0', ...output]);
		}
		await run(['-y', '-v', 'error', '-i', isVideo ? clip : input, '-vf', square, '-frames:v', '1', '-q:v', '3', still]);
		return { clip: fs.readFileSync(clip), still: fs.readFileSync(still) };
	} finally {
		try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
	}
}

async function quotedMedia(m, deps) {
	let node = m.msg?.contextInfo?.quotedMessage || m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
	for (let i = 0; node && i < 5; i++) {
		if (node.viewOnceMessage || node.viewOnceMessageV2 || node.viewOnceMessageV2Extension) throw new Error('View Once media cannot be reused.');
		const media = node.videoMessage || node.imageMessage;
		if (media) {
			const kind = node.videoMessage ? 'video' : 'image';
			if (media.viewOnce) throw new Error('View Once media cannot be reused.');
			if (Number(media.fileLength) > MAX_MEDIA) throw new Error('Use a file under 16 MB.');
			const chunks = [];
			let size = 0;
			for await (const chunk of await load(deps).downloadContentFromMessage(media, kind)) {
				size += chunk.length;
				if (size > MAX_MEDIA) throw new Error('Use a file under 16 MB.');
				chunks.push(chunk);
			}
			return { kind, data: Buffer.concat(chunks) };
		}
		node = (node.ephemeralMessage || node.documentWithCaptionMessage || node.associatedChildMessage)?.message;
	}
	return null;
}

async function livephoto(sock, m, deps = {}) {
	groupOnly(m, '.livephoto');
	if (busy('live:' + m.chat, 30000)) throw new Error('Wait a moment before sending another live photo.');
	const { proto, prepareWAMessageMedia, generateWAMessageFromContent } = load(deps);
	const from = m.chat;
	const quoted = await quotedMedia(m, deps);
	const source = quoted?.data || await botImage(deps);
	const { clip, still } = await (deps.render || renderLive)(source, quoted?.kind === 'video');
	const { videoMessage } = await prepareWAMessageMedia({ video: clip }, { upload: sock.waUploadToServer });
	const { imageMessage } = await prepareWAMessageMedia({ image: still }, { upload: sock.waUploadToServer });
	if (!videoMessage || !imageMessage) throw new Error('The media could not be prepared.');
	imageMessage.caption = typed(m).slice(0, 200) || 'ES TEAMS TECH';
	const assoc = proto.MessageAssociation?.AssociationType?.MOTION_PHOTO || 12;
	const parent = generateWAMessageFromContent(from, { imageMessage }, { userJid: sock.user.id });
	const childContent = proto.Message.fromObject({ videoMessage: { ...videoMessage, motionPhotoPresentationOffsetMs: 1500, gifPlayback: false }, messageContextInfo: { messageAssociation: { associationType: assoc, parentMessageKey: parent.key } } });
	const child = generateWAMessageFromContent(from, childContent, { userJid: sock.user.id });
	await sock.relayMessage(from, parent.message, { messageId: parent.key.id });
	await pause(deps.wait ?? 600);
	await sock.relayMessage(from, child.message, { messageId: child.key.id });
	return m.reply('ES TEAMS LIVE PHOTO sent. Long-press the photo to play it.');
}

// ------------------------------------------------------------------------------------ .products
// A tappable list of this number's own WhatsApp Business catalogue.
async function products(sock, m, deps = {}) {
	groupOnly(m, '.products');
	if (typeof sock.getCatalog !== 'function') throw new Error('This bot version cannot read a catalogue.');
	const jid = uid(sock.user.id) + '@s.whatsapp.net';
	let items;
	try { items = ((await sock.getCatalog({ jid, limit: 30 }))?.products || []).filter((p) => p?.id && !p.isHidden).slice(0, 30); }
	catch (error) { throw new Error('The catalogue could not be read: ' + String(error?.message || error).slice(0, 80)); }
	if (!items.length) throw new Error('No products found. Add products to this number\'s WhatsApp Business catalogue first.');
	if (busy('products:' + m.chat, 30000)) throw new Error('Wait a moment before sending the list again.');
	const { prepareWAMessageMedia, generateWAMessageFromContent } = load(deps);
	const { imageMessage } = await prepareWAMessageMedia({ image: await botImage(deps) }, { upload: sock.waUploadToServer });
	const thumb = imageMessage?.jpegThumbnail ? Buffer.from(imageMessage.jpegThumbnail) : undefined;
	const content = { listMessage: { title: 'ES TEAMS TECH Products', description: 'ES TEAMS TECH\nChoose a product from the list', buttonText: 'View products', footerText: 'ES TEAMS TECH', listType: 2, productListInfo: { headerImage: thumb ? { jpegThumbnail: thumb } : undefined, businessOwnerJid: jid, productSections: [{ title: 'ES TEAMS TECH', products: items.map((p) => ({ productId: String(p.id) })) }] } } };
	const msg = generateWAMessageFromContent(m.chat, content, { userJid: sock.user.id });
	await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id, additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { v: '2', type: 'product_list' } }] }] });
	return m.reply(`ES TEAMS PRODUCT LIST sent with ${items.length} products.`);
}

module.exports = { ptag, codepoll, livephoto, products, renderLive, _test: { locks } };
