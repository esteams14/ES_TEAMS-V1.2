'use strict';
/*
 * ".ptag", ".codepoll", ".livephoto", ".products" and friends: WhatsApp message types the normal send helpers do not cover.
 * ".ptag" and ".codepoll" are for groups; ".livephoto" and ".products" work in any chat. Permissions are checked where they are registered.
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

async function quotedMedia(m, deps, kinds = ['video', 'image']) {
	let node = m.msg?.contextInfo?.quotedMessage || m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
	for (let i = 0; node && i < 5; i++) {
		if (node.viewOnceMessage || node.viewOnceMessageV2 || node.viewOnceMessageV2Extension) throw new Error('View Once media cannot be reused.');
		const kind = kinds.find((k) => node[k + 'Message']);
		const media = kind && node[kind + 'Message'];
		if (media) {
			if (media.viewOnce) throw new Error('View Once media cannot be reused.');
			if (Number(media.fileLength) > MAX_MEDIA) throw new Error('Use a file under 16 MB.');
			const chunks = [];
			let size = 0;
			for await (const chunk of await load(deps).downloadContentFromMessage(media, kind)) {
				size += chunk.length;
				if (size > MAX_MEDIA) throw new Error('Use a file under 16 MB.');
				chunks.push(chunk);
			}
			return { kind, data: Buffer.concat(chunks), seconds: media.seconds };
		}
		node = (node.ephemeralMessage || node.documentWithCaptionMessage || node.associatedChildMessage)?.message;
	}
	return null;
}

async function livephoto(sock, m, deps = {}) {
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
// A tappable list of this number's WhatsApp Business products. WhatsApp currently refuses Baileys' catalogue request
// for your own account, so products can also be saved once from their catalogue links.
const saved = (sock) => {
	const me = uid(sock.user.id) + '@s.whatsapp.net';
	global.db.settings[me] = global.db.settings[me] || {};
	return global.db.settings[me];
};
const HOW = () => `Open WhatsApp Business > Catalogue, tap a product, share it and copy its link. Then send:\n${global.xprefix}products add https://wa.me/p/123456/234800... Product name`;

async function products(sock, m, deps = {}) {
	const args = (m.args || []).filter(Boolean);
	const sub = String(args[0] || '').toLowerCase();
	const mine = uid(sock.user.id);
	if (sub === 'add') {
		const link = String(args[1] || '').match(/^(?:https?:\/\/)?wa\.me\/p\/(\d{5,25})\/(\d{7,15})\/?(?:\?\S*)?$/i);
		if (!link) throw new Error(HOW());
		if (link[2] !== mine) throw new Error('That product belongs to another number. Use a link from this bot number\'s own catalogue.');
		const entry = saved(sock);
		const name = args.slice(2).join(' ').slice(0, 60) || 'Product ' + link[1].slice(-4);
		entry.products = [...(entry.products || []).filter((p) => p.id !== link[1]), { id: link[1], name }].slice(-30);
		await global.saveBotSettings?.();
		return m.reply(`Saved "${name}". Send ${global.xprefix}products to show the list.`);
	}
	if (sub === 'remove' || sub === 'list') {
		const entry = saved(sock);
		const list = entry.products || [];
		if (sub === 'remove') {
			const index = Number(args[1]) - 1;
			if (!list[index]) throw new Error(`Usage: ${global.xprefix}products remove <number from ${global.xprefix}products list>`);
			entry.products = list.filter((_, i) => i !== index);
			await global.saveBotSettings?.();
		}
		return m.reply('*ES TEAMS TECH PRODUCTS*\n\n' + ((entry.products || []).map((p, i) => `${i + 1}. ${p.name}`).join('\n') || 'None saved.'));
	}
	const jid = mine + '@s.whatsapp.net';
	let items = [];
	try { items = ((await sock.getCatalog?.({ jid, limit: 30 }))?.products || []).filter((p) => p?.id && !p.isHidden).slice(0, 30); }
	catch (error) { console.warn('[products] catalogue read failed, using the saved list:', error.message); }
	if (!items.length) items = saved(sock).products || [];
	if (!items.length) return m.reply('*ES TEAMS TECH PRODUCTS*\n\nWhatsApp would not let the bot read your catalogue, and no products are saved yet.\n\n' + HOW());
	if (busy('products:' + m.chat, 30000)) throw new Error('Wait a moment before sending the list again.');
	const { prepareWAMessageMedia, generateWAMessageFromContent } = load(deps);
	const { imageMessage } = await prepareWAMessageMedia({ image: await botImage(deps) }, { upload: sock.waUploadToServer });
	const thumb = imageMessage?.jpegThumbnail ? Buffer.from(imageMessage.jpegThumbnail) : undefined;
	const content = { listMessage: { title: 'ES TEAMS TECH Products', description: 'ES TEAMS TECH\nChoose a product from the list', buttonText: 'View products', footerText: 'ES TEAMS TECH', listType: 2, productListInfo: { headerImage: thumb ? { jpegThumbnail: thumb } : undefined, businessOwnerJid: jid, productSections: [{ title: 'ES TEAMS TECH', products: items.map((p) => ({ productId: String(p.id) })) }] } } };
	const msg = generateWAMessageFromContent(m.chat, content, { userJid: sock.user.id });
	await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id, additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { v: '2', type: 'product_list' } }] }] });
	return m.reply(`ES TEAMS PRODUCT LIST sent with ${items.length} products.`);
}

// ----------------------------------------------------------------------------------- .replytest
// A message followed by five threaded "comment" replies.
async function replytest(sock, m, deps = {}) {
	const { proto, generateWAMessageFromContent } = load(deps);
	const { createCipheriv, hkdfSync } = require('crypto');
	const from = m.chat;
	if (busy('replies:' + from, 60000)) throw new Error('Wait a minute before running this again.');
	const me = String(sock.user.id).replace(/:\d+@/, '@');
	const secret = randomBytes(32);
	const parent = generateWAMessageFromContent(from, { conversation: '🔥 ES TEAMS TECH', messageContextInfo: { messageSecret: secret } }, { userJid: sock.user.id });
	await sock.relayMessage(from, parent.message, { messageId: parent.key.id });
	const parentId = parent.key.id;
	let sent = 0;
	for (let i = 0; i < 5; i++) {
		const inner = proto.Message.encode({ conversation: '🔥', messageContextInfo: { messageSecret: randomBytes(32) } }).finish();
		const key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(32), Buffer.from(parentId + me + me + 'Enc Comment', 'utf8'), 32));
		const iv = randomBytes(12);
		const cipher = createCipheriv('aes-256-gcm', key, iv);
		const encPayload = Buffer.concat([cipher.update(inner), cipher.final(), cipher.getAuthTag()]);
		const reply = generateWAMessageFromContent(from, { encCommentMessage: { targetMessageKey: { remoteJid: from, fromMe: true, id: parentId, participant: me }, encPayload, encIv: iv } }, { userJid: sock.user.id });
		await sock.relayMessage(from, reply.message, { messageId: reply.key.id });
		sent++;
		if (i < 4) await pause(deps.wait ?? 1600);
	}
	return m.reply(`ES TEAMS REPLIES sent: ${sent}.`);
}

// ------------------------------------------------------------------------------------ .wavenote
// A replied audio sent again as a voice note with a drawn waveform. The length shown is the real one.
const clamp = (v) => Math.max(2, Math.min(100, Math.round(v)));
const wave = (fn) => Buffer.from(Array.from({ length: 64 }, (_, i) => clamp(fn(i, Math.abs((i - 31.5) / 31.5)))));
const DESIGNS = [
	wave((i, x) => 6 + 94 * Math.pow(1 - x, 1.35)),
	wave((i) => 8 + 92 * Math.pow(Math.abs(Math.sin((i / 63) * Math.PI * 2)), 1.4)),
	wave((i, x) => (18 + 82 * Math.pow(1 - x, 1.2)) * (0.68 + 0.32 * Math.sin((i / 63) * Math.PI * 6))),
	wave((i, x) => { const p = i % 16; const spike = p === 0 || p === 8 ? 26 : p === 4 || p === 12 ? 16 : 0; return 8 + 72 * Math.pow(1 - x, 1.3) + spike * (1 - x); }),
	wave((i) => 8 + 92 * Math.pow(Math.abs(Math.sin((i / 63) * Math.PI * 3)), 1.5)),
];

async function toVoice(source, run = ffmpegRun) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-wave-'));
	try {
		const input = path.join(dir, 'in'), output = path.join(dir, 'out.ogg');
		fs.writeFileSync(input, source);
		await run(['-y', '-v', 'error', '-i', input, '-vn', '-t', '600', '-af', 'aresample=48000', '-c:a', 'libopus', '-b:a', '48k', '-ac', '1', '-ar', '48000', '-f', 'ogg', output]);
		return fs.readFileSync(output);
	} finally {
		try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
	}
}

async function wavenote(sock, m, deps = {}) {
	const choice = String(m.args?.[0] || 'all').toLowerCase();
	if (choice !== 'all' && !DESIGNS[Number(choice) - 1]) throw new Error(`Usage: reply to an audio with ${global.xprefix}wavenote 1-5, or ${global.xprefix}wavenote all`);
	const quoted = await quotedMedia(m, deps, ['audio']);
	if (!quoted) throw new Error('Reply to a voice note or audio file.');
	if (busy('wave:' + m.chat, 30000)) throw new Error('Wait a moment before sending more voice notes.');
	const { generateWAMessageFromContent, prepareWAMessageMedia } = load(deps);
	const ogg = await (deps.toVoice || toVoice)(quoted.data);
	const designs = choice === 'all' ? DESIGNS : [DESIGNS[Number(choice) - 1]];
	for (let i = 0; i < designs.length; i++) {
		const { audioMessage } = await prepareWAMessageMedia({ audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { upload: sock.waUploadToServer });
		Object.assign(audioMessage, { ptt: true, mimetype: 'audio/ogg; codecs=opus', waveform: designs[i], seconds: Math.max(1, Math.min(600, Number(quoted.seconds) || audioMessage.seconds || 1)) });
		const msg = generateWAMessageFromContent(m.chat, { audioMessage }, { userJid: sock.user.id });
		await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
		if (i < designs.length - 1) await pause(deps.wait ?? 1200);
	}
}

// -------------------------------------------------------------------------------------- .imgdoc
// A picture sent as a file (full quality) with a large preview. "test" sends the other layouts to compare.
async function thumbnail(image, run = ffmpegRun) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-doc-'));
	try {
		const input = path.join(dir, 'in'), output = path.join(dir, 'thumb.jpg');
		fs.writeFileSync(input, image);
		await run(['-y', '-v', 'error', '-i', input, '-vf', 'scale=720:720:force_original_aspect_ratio=increase,crop=720:720', '-frames:v', '1', '-q:v', '5', output]);
		return fs.readFileSync(output);
	} finally {
		try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
	}
}

async function imgdoc(sock, m, deps = {}) {
	if (busy('doc:' + m.chat, 30000)) throw new Error('Wait a moment before sending another.');
	const { generateWAMessageFromContent, prepareWAMessageMedia } = load(deps);
	const quoted = await quotedMedia(m, deps, ['image']);
	const image = quoted?.data || await botImage(deps);
	const thumb = await (deps.thumbnail || thumbnail)(image);
	// WhatsApp photos are JPEG; the bot image may be PNG, so the name and type follow the real bytes.
	const png = image.subarray(1, 4).toString() === 'PNG';
	const mimetype = png ? 'image/png' : 'image/jpeg', fileName = 'ES TEAMS TECH.' + (png ? 'png' : 'jpg');
	const makeDoc = async () => {
		const { documentMessage } = await prepareWAMessageMedia({ document: image, mimetype, fileName }, { upload: sock.waUploadToServer });
		return Object.assign(documentMessage, { mimetype, fileName, title: fileName, jpegThumbnail: thumb, thumbnailHeight: 720, thumbnailWidth: 720, caption: 'ES TEAMS TECH' });
	};
	const relay = async (content) => {
		const msg = generateWAMessageFromContent(m.chat, content, { userJid: sock.user.id });
		await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
		await pause(deps.wait ?? 1200);
	};
	await relay({ documentMessage: await makeDoc() });
	if (String(m.args?.[0] || '').toLowerCase() !== 'test') return;
	await relay({ documentWithCaptionMessage: { message: { documentMessage: await makeDoc() } } });
	const { imageMessage } = await prepareWAMessageMedia({ image }, { upload: sock.waUploadToServer });
	const linked = await makeDoc();
	Object.assign(linked, { thumbnailDirectPath: imageMessage.thumbnailDirectPath, thumbnailSha256: imageMessage.thumbnailSha256, thumbnailEncSha256: imageMessage.thumbnailEncSha256 });
	await relay({ documentMessage: linked });
	await relay({ interactiveMessage: { header: { title: 'ES TEAMS TECH', hasMediaAttachment: true, documentMessage: await makeDoc() }, body: { text: 'ES TEAMS TECH' }, footer: { text: 'ES TEAMS V1.2' }, nativeFlowMessage: { buttons: [{ name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'OPEN MENU', id: global.xprefix + 'menu' }) }], messageParamsJson: '' } } });
}

// --------------------------------------------------------------------- .upgrade and .webview
// Link buttons that ask WhatsApp to open the page inside the app. Where it does not, they open the browser.
const site = () => (process.env.SITE_ORIGIN || String(global.deployUrl || 'https://esteamstv.devs.surf/deploy-bot').replace(/\/deploy-bot\/?$/, '')).replace(/\/+$/, '');

async function openPages(sock, m, body, pages, deps = {}) {
	const plain = () => m.reply(body + '\n\n' + pages.map(([label, url]) => label + ': ' + url).join('\n'));
	if (String(process.env.INTERACTIVE_MESSAGES).toLowerCase() === 'false') return plain();
	try {
		const { proto, generateWAMessageFromContent } = load(deps);
		const I = proto.Message.InteractiveMessage;
		const msg = generateWAMessageFromContent(m.chat, { interactiveMessage: I.create({
			header: I.Header.create({ title: 'ES TEAMS TECH', hasMediaAttachment: false }),
			body: I.Body.create({ text: body }),
			footer: I.Footer.create({ text: String(global.wm || 'ES TEAMS V1.2') }),
			nativeFlowMessage: I.NativeFlowMessage.create({ messageVersion: 1, messageParamsJson: JSON.stringify({ landing_page_url: pages[0][1], webview_interaction: true }), buttons: pages.map(([display_text, url]) => ({ name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text, url, merchant_url: url, webview_interaction: true, in_app_webview: true }) })) }),
		}) }, { userJid: sock.user.id });
		await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id, additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }] });
	} catch (error) {
		console.warn('[webview]', error.message);
		return plain();
	}
}

const upgrade = (sock, m, deps) => openPages(sock, m, 'Upgrade to Premium or get your own bot.', [['UPGRADE PREMIUM', site() + '/account?premium=1'], ['GET A BOT', site() + '/deploy-bot']], deps);

// Opens any page of your own website, never another site.
async function webview(sock, m, deps) {
	const base = new URL(site());
	let url;
	try { url = new URL(String(m.args?.[0] || '/'), base); } catch {}
	if (!url || url.protocol !== 'https:' || url.hostname !== base.hostname || url.username || url.password) throw new Error(`Use a page on your own site, e.g. ${global.xprefix}webview /movies`);
	return openPages(sock, m, 'Tap to open the page.', [['OPEN PAGE', url.href]], deps);
}

module.exports = { ptag, codepoll, livephoto, products, replytest, wavenote, imgdoc, upgrade, webview, renderLive, toVoice, thumbnail, _test: { locks } };
