'use strict';
/*
 * ".form": a three-step WhatsApp form posted in a group. Each answer is removed from the group (the bot must be an admin)
 * and forwarded to the bot owner's own chat. The form says so, so members know where their details go.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const FORM_LIFE_MS = 24 * 60 * 60 * 1000;
const forms = new Map(); // form code -> { chat, at, seen }
let listening = null; // { sock, listener }
const lastSent = new Map();

async function onAnswers(sock, event) {
	for (const msg of event?.messages || []) {
		try {
			if (!msg.key || msg.key.fromMe) continue;
			const message = msg.message;
			const inner = message?.interactiveResponseMessage || message?.ephemeralMessage?.message?.interactiveResponseMessage || message?.viewOnceMessage?.message?.interactiveResponseMessage;
			const flow = inner?.nativeFlowResponseMessage;
			if (!flow || flow.name !== 'form_message') continue;
			let answers = {};
			try { answers = JSON.parse(flow.paramsJson || '{}'); } catch {}
			if (answers && Object.keys(answers).length === 1 && typeof answers.response === 'string') { try { answers = JSON.parse(answers.response); } catch {} }
			const code = [...forms.keys()].find((s) => Object.keys(answers || {}).some((k) => k.endsWith('_' + s)));
			const form = code && forms.get(code);
			if (!form || form.chat !== msg.key.remoteJid || form.seen.has(msg.key.id) || Date.now() - form.at > FORM_LIFE_MS) continue;
			form.seen.add(msg.key.id);
			let removed = 'yes';
			try { await sock.sendMessage(msg.key.remoteJid, { delete: msg.key }); } catch (e) { removed = 'no (' + String(e?.message || e).slice(0, 80) + ')'; }
			const who = msg.key.participantAlt || msg.key.participant || 'unknown';
			const lines = Object.entries(answers).map(([k, v]) => k.replace('_' + code, '') + ': ' + String(Array.isArray(v) ? v.join(', ') : v).slice(0, 300));
			const self = String(sock.user.id).split(':')[0].split('@')[0] + '@s.whatsapp.net';
			await sock.sendMessage(self, { text: '*ES TEAMS FORM ANSWER*\n\nFrom: ' + String(who).split('@')[0] + '\nRemoved from group: ' + removed + '\n\n' + lines.join('\n') });
		} catch (error) {
			console.warn('[form] answer:', error.message);
		}
	}
}

function listen(sock) {
	if (listening?.sock === sock) return;
	if (listening) { try { listening.sock.ev.off('messages.upsert', listening.listener); } catch {} }
	const listener = (event) => onAnswers(sock, event);
	sock.ev.on('messages.upsert', listener);
	listening = { sock, listener };
}

function components(s) {
	const id = (n) => n + '_' + s;
	const pick = (name, label, options, variant = 'mutuallyExclusive') => ({ id: id(name), component: 'ChoicePicker', variant, label, allow_custom_answer: false, options: options.map(([value, title]) => ({ id: value, title })) });
	return [
		{ id: 'form', component: 'form', children: [id('rating'), id('item'), 'step_3'] },
		{ ...pick('rating', 'Rate ES TEAMS V1.2', [['great', 'Great'], ['okay', 'Okay'], ['bad', 'Bad']]), default_id: 'great', button: 'Next' },
		{ id: id('item'), component: 'CompositePillWithChoicePicker', variant: 'mutuallyExclusive', label: 'Pick one', allow_custom_answer: false, button: 'Next', options: [
			{ id: 'shirt', title: 'Shirt', children: [pick('size', 'Size?', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']])] },
			{ id: 'mug', title: 'Mug', children: [pick('color', 'Colors?', [['black', 'Black'], ['orange', 'Orange'], ['white', 'White']], 'multipleSelection')] },
		] },
		{ id: 'step_3', component: 'InputFields', label: 'About you', button: 'Submit', fields: [['name', 'Name', true], ['age', 'Age (number)', true], ['city', 'City', true], ['email', 'Email', false], ['note', 'Note', false]].map(([name, label, required]) => ({ id: id(name), label, type: 'text', required })) },
	];
}

async function animate(image) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'es-form-'));
	try {
		const input = path.join(dir, 'in.img');
		const output = path.join(dir, 'out.mp4');
		fs.writeFileSync(input, image);
		let ffmpeg = 'ffmpeg';
		try { ffmpeg = require('@ffmpeg-installer/ffmpeg').path; } catch {}
		await new Promise((resolve, reject) => execFile(ffmpeg, ['-y', '-loop', '1', '-i', input, '-vf', "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,zoompan=z='1+0.12*sin(on/18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=72:s=720x1280:fps=24,format=yuv420p", '-t', '3', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-movflags', '+faststart', output], { timeout: 120000 }, (e) => (e ? reject(e) : resolve())));
		return fs.readFileSync(output);
	} finally {
		try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
	}
}

async function send(sock, m, deps = {}) {
	const from = m.chat;
	if (!m.isGroup) return m.reply('ES TEAMS FORM: run this in a group.');
	if (Date.now() - (lastSent.get(from) || 0) < 30000) return m.reply('ES TEAMS FORM: wait a moment before sending another.');
	lastSent.set(from, Date.now());
	const { proto, generateWAMessageFromContent, prepareWAMessageMedia } = deps.baileys || require('@whiskeysockets/baileys');
	const fetchImage = deps.fetchImage || (async () => (await require('axios').get(global.botImage, { responseType: 'arraybuffer', timeout: 15000, maxContentLength: 5 * 1024 * 1024 })).data);
	const Interactive = proto.Message.InteractiveMessage;
	const s = Date.now().toString(36);
	const image = Buffer.from(await fetchImage());
	let media;
	try {
		const { videoMessage } = await prepareWAMessageMedia({ video: await (deps.animate || animate)(image) }, { upload: sock.waUploadToServer });
		Object.assign(videoMessage, { gifPlayback: true, seconds: 3, width: 720, height: 1280, mimetype: 'video/mp4' });
		media = { videoMessage };
	} catch (error) {
		console.warn('[form] animation unavailable, using the picture:', error.message);
		media = { imageMessage: (await prepareWAMessageMedia({ image }, { upload: sock.waUploadToServer })).imageMessage };
	}
	for (const [code, form] of forms) if (Date.now() - form.at > FORM_LIFE_MS) forms.delete(code);
	forms.set(s, { chat: from, at: Date.now(), seen: new Set() });
	listen(sock);
	const payload = { version: '2', payload: { type: 'a2ui_form', data: { root: 'form', components: components(s) } } };
	const generated = generateWAMessageFromContent(from, { interactiveMessage: Interactive.create({
		header: Interactive.Header.create({ title: 'ES TEAMS TECH', subtitle: 'ES TEAMS FORM', hasMediaAttachment: true, ...media }),
		body: Interactive.Body.create({ text: '3 steps: rating, pills, details.\n\nYour answers go privately to the bot owner.' }),
		footer: Interactive.Footer.create({ text: String(global.wm || 'ES TEAMS V1.2') }),
		nativeFlowMessage: Interactive.NativeFlowMessage.create({ messageVersion: 1, messageParamsJson: JSON.stringify(payload), buttons: [{ name: 'form_message', buttonParamsJson: JSON.stringify({ display_text: 'ES TEAMS FORM' }) }] }),
	}) }, { userJid: sock.user.id });
	await sock.relayMessage(from, generated.message, { messageId: generated.key.id, additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { name: 'form_message' } }] }] }] });
	return m.reply('ES TEAMS FORM sent. Answers will arrive in your own chat.');
}

module.exports = { send, _test: { forms, lastSent, onAnswers } };
