'use strict';
/*
 * Voice picker TTS and voice cloning (Nicevoice by Omegatech), and Facebook search (PakiDev).
 * Audio addresses are downloaded by the bot itself, with private networks blocked, so no user-supplied link reaches the voice service.
 */
const axios = require('axios');
const dns = require('node:dns');
const https = require('node:https');
const net = require('node:net');
const interactive = require('./interactive');
const botSettings = require('./botSettings');

const API_BASE = 'https://api.omegatech.app/api/ai/Nicevoice';
const CATEGORIES = [['system', '🎙 System'], ['anime', '🌸 Anime / Genshin'], ['character', '🎬 Characters'], ['celebrity', '⭐ Celebrity'], ['assistant', '🤖 Assistants'], ['all', '📚 All voices']];
const ANIME = ['anime', 'genshin', 'vocaloid', 'demon-slayer', 'one-piece', 'dbz'];
const PAGE = 8;
const MAX_AUDIO = 10 * 1024 * 1024;
const SESSION_MS = 10 * 60 * 1000;

// ---------------------------------------------------------------------------------------------- safe downloads
const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(ip, bits, 'ipv4');
// Only ordinary global IPv6 addresses are allowed, minus the tunnel, benchmark and documentation ranges.
const global6 = new net.BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
for (const [ip, bits] of [['2001::', 32], ['2001:2::', 48], ['2001:10::', 28], ['2001:20::', 28], ['2001:db8::', 32], ['2002::', 16]]) blocked.addSubnet(ip, bits, 'ipv6');

const isPublicIp = (ip) => net.isIPv4(ip) ? !blocked.check(ip, 'ipv4') : net.isIPv6(ip) && global6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');

// Checks the address actually being connected to, so a name cannot resolve to something private after the check.
function safeLookup(hostname, options, callback) {
	dns.lookup(hostname, { all: true }, (error, addresses) => {
		if (error) return callback(error);
		if (!addresses.length || addresses.some((a) => !isPublicIp(a.address))) return callback(new Error('That address is not allowed.'));
		return options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
	});
}

function safeDownload(link, hops = 0) {
	return new Promise((resolve, reject) => {
		let url;
		try { url = new URL(link); } catch { return reject(new Error('That is not a valid link.')); }
		const host = url.hostname.replace(/^\[|\]$/g, '');
		if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || (net.isIP(host) && !isPublicIp(host))) return reject(new Error('Only public https links are allowed.'));
		const request = https.get(url, { lookup: safeLookup, signal: AbortSignal.timeout(30000) }, (res) => {
			if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 3) {
				res.resume();
				return resolve(safeDownload(new URL(res.headers.location, url).href, hops + 1));
			}
			if (res.statusCode !== 200) { res.resume(); return reject(new Error('The audio could not be downloaded.')); }
			const chunks = [];
			let size = 0;
			res.on('data', (chunk) => {
				size += chunk.length;
				if (size > MAX_AUDIO) request.destroy(new Error('The audio is too large (10 MB limit).'));
				else chunks.push(chunk);
			});
			res.on('end', () => resolve(Buffer.concat(chunks)));
			res.on('error', reject);
		});
		request.on('error', (error) => reject(/allowed|large/.test(error.message) ? error : new Error('The audio could not be downloaded.')));
	});
}

// Decided from the file's own bytes, never from the name or the sender's label.
function audioType(b) {
	if (!b || b.length < 500) return null;
	if (b.subarray(0, 4).toString() === 'OggS') return { contentType: 'audio/ogg', mimetype: 'audio/ogg; codecs=opus', ext: 'ogg' };
	if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WAVE') return { contentType: 'audio/wav', mimetype: 'audio/wav', ext: 'wav' };
	if (b.subarray(0, 3).toString() === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { contentType: 'audio/mpeg', mimetype: 'audio/mpeg', ext: 'mp3' };
	if (b.subarray(4, 8).toString() === 'ftyp') return { contentType: 'audio/mp4', mimetype: 'audio/mp4', ext: 'm4a' };
	return null;
}

module.exports = function createVoiceCommands(h) {
	const { card, send, buttons, isOwner, channelInfo, classicTts } = h;
	const defaults = { timeout: 30000, validateStatus: () => true };
	const http = h.http || {
		get: (url, options) => axios.get(url, { ...defaults, ...options }),
		post: (url, body) => axios.post(url, body, { ...defaults, maxBodyLength: 20 * 1024 * 1024 }),
	};
	const download = h.download || safeDownload;
	const sleep = h.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const now = h.now || Date.now;
	const px = () => global.xprefix;

	const sessions = new Map(); // picker state and clones waiting for consent, per person and chat
	const busy = new Set();
	const used = new Map();
	let catalog = { at: 0, voices: [] };

	const who = (m) => String(m.sender).replace(/:\d+(?=@)/, '');
	const slot = (m) => who(m) + '|' + m.chat;
	const session = (m) => {
		const s = sessions.get(slot(m));
		if (s && now() - s.at > SESSION_MS) sessions.delete(slot(m));
		return sessions.get(slot(m));
	};
	const remember = (m, value) => {
		for (const [key, s] of sessions) if (now() - s.at > SESSION_MS) sessions.delete(key);
		sessions.set(slot(m), { ...value, at: now() });
	};
	const clip = (text, max) => String(text).slice(0, max);

	const clones = (m) => global.db.clonedVoices?.[who(m)] || [];
	async function saveClone(m, entry) {
		const list = clones(m).filter((v) => v.referenceId !== entry.referenceId && v.name.toLowerCase() !== entry.name.toLowerCase());
		global.db.clonedVoices = global.db.clonedVoices || {};
		global.db.clonedVoices[who(m)] = [entry, ...list].slice(0, 20);
		await botSettings.saveVoices();
	}

	// One job at a time per person, and five in ten minutes, to protect the shared voice service and this number.
	async function limited(m, job) {
		const id = who(m);
		if (busy.has(id)) throw new Error('Your last voice request is still running.');
		const recent = (used.get(id) || []).filter((t) => now() - t < SESSION_MS);
		if (!isOwner(m) && recent.length >= 5) throw new Error('Voice limit reached (5 in 10 minutes). Try again shortly.');
		if (busy.size >= 3) throw new Error('The voice studio is busy. Try again in a minute.');
		busy.add(id);
		used.set(id, [...recent, now()]);
		try { return await job(); } finally { busy.delete(id); }
	}

	async function api(method, params) {
		let res;
		try {
			res = method === 'post' ? await http.post(API_BASE, params) : await http.get(API_BASE, { params });
		} catch {
			throw Object.assign(new Error('The voice service did not respond.'), { temporary: true });
		}
		if (res.status === 429) throw Object.assign(new Error('The voice service is rate limited. Try again later.'), { temporary: true });
		const body = res.data;
		if (!body?.success) {
			const detail = [body?.error, body?.error?.message, body?.detail?.msg?.toast, body?.message].find((v) => typeof v === 'string' && v);
			throw Object.assign(new Error(detail ? 'Voice service: ' + clip(detail.replace(/https?:\/\/\S+/g, ''), 200) : 'The voice service refused the request.'), { temporary: !(res.status >= 400 && res.status < 500) });
		}
		return body.data || {};
	}

	const sessionParams = (s) => Object.fromEntries(Object.entries({ account: s?.account, token: s?.token }).filter(([, v]) => v));

	async function generate(text, referenceId, voice, auth, onStatus) {
		const start = await api('get', { action: 'generate', text: clip(text, 200), wait: 'false', ...(referenceId ? { referenceId } : { voice }), ...sessionParams(auth) });
		if (start.ok === false && start.apiCode) throw new Error('The voice service refused this text or voice.');
		if (!start.taskSn) throw new Error('No voice task was started. Try another voice.');
		const next = { account: start.account || auth?.account, token: start.token || auth?.token };
		const deadline = now() + 150000;
		let delay = 2500, errors = 0;
		for (let attempt = 1; attempt <= 40 && now() < deadline; attempt++) {
			await sleep(delay);
			if (attempt >= 20) delay = Math.min(delay + 500, 8000);
			let result;
			try {
				result = await api('get', { action: 'result', taskSn: start.taskSn, wait: 'false', ...sessionParams(next) });
				errors = 0;
			} catch (error) {
				if (!error.temporary || ++errors >= 5) throw error;
				continue;
			}
			if (/fail|error/i.test(result.statusStr || '')) throw new Error('The voice service could not generate that audio.');
			if (result.audioUrl) return { audioUrl: result.audioUrl, account: result.account || next.account, token: result.token || next.token };
			if (attempt % 4 === 0) await onStatus(attempt);
		}
		throw new Error('Voice generation took too long. Try again.');
	}

	async function status(sock, m, text) {
		const sent = await sock.sendMessage(m.chat, { text, ...channelInfo() }, { quoted: m }).catch(() => null);
		return (next) => sock.sendMessage(m.chat, sent?.key ? { text: next, edit: sent.key } : { text: next }).catch(() => {});
	}

	async function speak(sock, m, text, voice) {
		await limited(m, async () => {
			const head = card('TEXT TO SPEECH', [['Voice', voice.name], ['Text', clip(text, 80)]]);
			const update = await status(sock, m, head + '\n\n⏳ Generating...');
			try {
				const done = await generate(text, voice.referenceId, voice.slug, voice, (n) => update(head + `\n\n⏳ Still generating (check ${n})...`));
				const audio = await download(done.audioUrl);
				const type = audioType(audio);
				if (!type) throw new Error('The voice service returned an unsupported audio file.');
				await sock.sendMessage(m.chat, { audio, mimetype: type.mimetype, ptt: false, fileName: `es-teams-voice.${type.ext}` }, { quoted: m });
				if (voice.mine && done.account && done.token) await saveClone(m, { ...voice.mine, account: done.account, token: done.token });
				await update(head + '\n\n✅ Speech ready');
			} catch (error) {
				await update(head + '\n\n❌ Failed');
				throw error;
			}
		});
	}

	// ------------------------------------------------------------------------------------------ catalogue and picker
	async function voices() {
		if (catalog.voices.length && now() - catalog.at < SESSION_MS) return catalog.voices;
		const data = await api('get', { action: 'list' });
		const list = (Array.isArray(data.voices) ? data.voices : []).filter((v) => v && (v.referenceId || v.slug));
		if (!list.length) throw new Error('No voices are available right now.');
		catalog = { at: now(), voices: list };
		return list;
	}
	const inCategory = (list, id) => id === 'all' ? list : list.filter((v) => (v.tags || []).map((t) => String(t).toLowerCase()).some((t) => (id === 'anime' ? ANIME.includes(t) : t === id)));

	function openList(sock, m, body, buttonText, rows, plain) {
		const content = interactive.listContent({ body, footer: String(global.wm), buttonText, sections: [{ title: 'ES TEAMS TECH', rows }] });
		return interactive.send(sock, m.chat, content, { quoted: m }, () => m.reply(body + '\n\n' + plain), 'voice list');
	}

	async function categories(sock, m, text) {
		const list = await voices();
		remember(m, { text, voices: list });
		const rows = CATEGORIES.map(([id, label]) => [id, label, inCategory(list, id).length]).filter(([, , n]) => n)
			.map(([id, label, n]) => ({ id: `${px()}tts --cat ${id}`, title: label, description: `${n} voices` }));
		const body = card('CHOOSE A CATEGORY', [['Text', clip(text, 120)]]);
		await openList(sock, m, body, 'OPEN CATEGORIES', rows, rows.map((r) => `${r.title}: ${r.id}`).join('\n'));
	}

	async function page(sock, m, category, number) {
		const s = session(m);
		if (!s?.text) throw new Error(`Selection expired. Send ${px()}tts <text> again.`);
		const list = inCategory(await voices(), category);
		if (!list.length) throw new Error('No voices in that category.');
		const pages = Math.ceil(list.length / PAGE);
		const current = Math.min(Math.max(1, parseInt(number, 10) || 1), pages);
		remember(m, { text: s.text, voices: list, category });
		const rows = list.slice((current - 1) * PAGE, current * PAGE).map((v, i) => {
			const n = (current - 1) * PAGE + i + 1;
			return { id: `${px()}tts --voice ${n}`, title: `${n}. ${v.name || v.slug}`, description: [v.slug, v.gender].filter(Boolean).join(' · ') };
		});
		const picks = rows.map((r) => `${r.title}: ${r.id}`).join('\n');
		if (current > 1) rows.push({ id: `${px()}tts --page ${current - 1}`, title: '⬅️ Previous', description: `Page ${current - 1} of ${pages}` });
		if (current < pages) rows.push({ id: `${px()}tts --page ${current + 1}`, title: 'More ➡️', description: `Page ${current + 1} of ${pages}` });
		const body = card('CHOOSE A VOICE', [['Text', clip(s.text, 100)], ['Page', `${current} of ${pages}`]]);
		await openList(sock, m, body, 'OPEN VOICES', rows, picks);
	}

	async function pick(sock, m, number) {
		const s = session(m);
		if (!s?.voices) throw new Error(`Selection expired. Send ${px()}tts <text> again.`);
		const voice = s.voices[number - 1];
		if (!voice) throw new Error(`Voice #${number} was not found.`);
		await speak(sock, m, s.text, { name: voice.name || voice.slug, slug: voice.slug, referenceId: voice.referenceId });
	}

	async function tts(sock, m) {
		const args = m.args.filter(Boolean);
		const input = args.join(' ').trim();
		// "<text> | <voice>" is the bot's earlier form and still works as before.
		if (!input || /\s\|\s/.test(input)) return classicTts(sock, m);
		if (args[0] === '--cat') return page(sock, m, String(args[1]), 1);
		if (args[0] === '--page') return page(sock, m, session(m)?.category || 'all', args[1]);
		if (args[0] === '--voice') return pick(sock, m, parseInt(args[1], 10));
		if (args.length > 1 && /^\d{1,3}$/.test(args[args.length - 1])) {
			const text = args.slice(0, -1).join(' ');
			const cached = session(m)?.voices;
			remember(m, { ...session(m), text, voices: cached || await voices() });
			return pick(sock, m, Number(args[args.length - 1]));
		}
		if (input.length > 200) throw new Error('Text is too long for the voice studio (200 characters).');
		try {
			await categories(sock, m, input);
		} catch (error) {
			await m.reply(`⚠️ The voice studio is unavailable (${error.message}). Using the standard voice.`);
			await classicTts(sock, m);
		}
	}

	// ---------------------------------------------------------------------------------------------------- cloning
	function quotedAudio(m) {
		let node = m.msg?.contextInfo?.quotedMessage || m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
		for (let depth = 0; node && depth < 8; depth++) {
			if (node.audioMessage) return node.audioMessage.viewOnce ? null : node.audioMessage;
			if (node.viewOnceMessage || node.viewOnceMessageV2 || node.viewOnceMessageV2Extension) return null;
			node = (node.ephemeralMessage || node.documentWithCaptionMessage || node.associatedChildMessage)?.message;
		}
		return null;
	}

	async function quotedBuffer(message) {
		if (Number(message.seconds) > 120 || Number(message.fileLength) > MAX_AUDIO) throw new Error('Use a sample under 2 minutes and 10 MB.');
		if (h.downloadQuoted) return h.downloadQuoted(message);
		const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
		const chunks = [];
		let size = 0;
		for await (const chunk of await downloadContentFromMessage(message, 'audio')) {
			size += chunk.length;
			if (size > MAX_AUDIO) throw new Error('The audio is too large (10 MB limit).');
			chunks.push(chunk);
		}
		return Buffer.concat(chunks);
	}

	async function clone(sock, m) {
		const args = m.args.filter(Boolean);
		if (args[0] === '--cancel') { sessions.delete(slot(m)); return m.reply('Cloning cancelled.'); }
		if (args[0] === '--confirm') {
			const s = session(m);
			if (!s?.pending) throw new Error(`Nothing is waiting to be cloned. Start again with ${px()}clone.`);
			const { audio, link, name } = s.pending;
			sessions.delete(slot(m));
			return limited(m, async () => {
				const update = await status(sock, m, card('VOICE CLONE', [['Name', name]], '⏳ Cloning...'));
				try {
					const sample = audio ? await quotedBuffer(audio) : await download(link);
					const type = audioType(sample);
					if (!type) throw new Error('That file is not supported audio (mp3, ogg, wav or m4a).');
					const data = await api('post', { action: 'clone', name, text: 'This is a voice sample used for cloning.', wait: 'false', audio_base64: sample.toString('base64'), contentType: type.contentType });
					if (!data.referenceId) throw new Error('The voice service did not return a voice ID.');
					await saveClone(m, { referenceId: String(data.referenceId), name, account: data.account, token: data.token, ts: now() });
					await update(card('VOICE CLONED', [['Name', name], ['ID', data.referenceId]], `${px()}ttsclone ${name} Hello`));
				} catch (error) {
					await update(card('VOICE CLONE', [['Name', name]], '❌ Failed'));
					throw error;
				}
			});
		}
		const audio = quotedAudio(m);
		const link = !audio && /^https?:\/\//i.test(args[0] || '') ? args[0] : '';
		if (!audio && !link) throw new Error(`Usage: reply to a voice note with ${px()}clone [name]\nOr: ${px()}clone https://site/audio.mp3 [name]`);
		const name = (args.slice(link ? 1 : 0).join('-').replace(/[^\p{L}\p{N}_-]/gu, '') || 'MyClone').slice(0, 30);
		remember(m, { pending: { audio, link, name } });
		const body = card('VOICE CONSENT', [['Name', name]], 'Only clone your own voice, or one whose owner has clearly agreed. Never use it to impersonate or deceive anyone.\n\nThe sample is sent to the Omegatech voice service.');
		const content = interactive.replyButtonsContent({ body, footer: String(global.wm), buttons: [{ id: `${px()}clone --confirm`, text: '✅ I HAVE CONSENT' }, { id: `${px()}clone --cancel`, text: '❌ CANCEL' }] });
		await interactive.send(sock, m.chat, content, { quoted: m }, () => m.reply(body + `\n\nType ${px()}clone --confirm to continue.`), 'voice consent');
	}

	async function myvoices(sock, m) {
		const list = clones(m);
		if (!list.length) return m.reply(`No saved voices yet. Reply to a voice note with ${px()}clone MyName`);
		const rows = list.map((v, i) => ({ id: `${px()}ttsclone ${v.referenceId}`, title: `${i + 1}. ${v.name}`, description: new Date(v.ts).toISOString().slice(0, 10) }));
		const body = card('MY VOICES', [['Saved', String(list.length)]], `Speak with one: ${px()}ttsclone <name> <text>`);
		await openList(sock, m, body, 'OPEN MY VOICES', rows.slice(0, 10), list.map((v, i) => `${i + 1}. ${v.name}`).join('\n'));
	}

	async function ttsclone(sock, m) {
		const [key, ...words] = m.args.filter(Boolean);
		const list = clones(m); // only the sender's own voices are ever searched
		const found = key && (list.find((v) => v.referenceId === key || v.name.toLowerCase() === key.toLowerCase()) || (/^\d{1,2}$/.test(key) ? list[Number(key) - 1] : null));
		if (key && !found) throw new Error(`Voice not found. See ${px()}myvoices`);
		const text = words.join(' ').trim();
		if (!found || !text) throw new Error(`Usage: ${px()}ttsclone ${found ? found.name : '<name|id>'} <text>`);
		if (text.length > 200) throw new Error('Text is too long (200 characters).');
		await speak(sock, m, text, { name: found.name, referenceId: found.referenceId, account: found.account, token: found.token, mine: found });
	}

	// ------------------------------------------------------------------------------------------- Facebook search
	async function fbsearch(sock, m) {
		const query = m.args.join(' ').trim();
		if (!query || query.length > 100) throw new Error(`Usage: ${px()}fbsearch <words> (up to 100 characters)`);
		const key = String(process.env.PAKIDEV_API_KEY || '').trim();
		let url;
		try { url = new URL(String(process.env.PAKIDEV_FB_SEARCH_URL || '').replace('{q}', encodeURIComponent(query))); } catch {}
		// The key only ever goes to PakiDev over https.
		if (!key || !url || url.protocol !== 'https:' || url.hostname !== 'api.pakidev.com' || !String(process.env.PAKIDEV_FB_SEARCH_URL).includes('{q}')) throw new Error('Facebook search is not set up on this bot yet.');
		let res;
		try { res = await http.get(url.href, { headers: { 'x-api-key': key }, maxRedirects: 0 }); } catch { throw new Error('Facebook search did not respond. Try again.'); }
		if (res.status === 429) throw new Error('Facebook search is rate limited. Try again later.');
		if (res.status !== 200 || !res.data?.ok || !Array.isArray(res.data?.data?.results)) throw new Error('Facebook search failed. Try again later.');
		const results = res.data.data.results.filter((r) => /^https:\/\/([a-z0-9-]+\.)?(facebook\.com|fb\.watch)\/[^\s]*$/i.test(r?.url)).slice(0, 5);
		if (!results.length) return m.reply(`No Facebook results for "${query}".`);
		const lines = results.map((r, i) => `${i + 1}. ${clip(r.title || r.type || 'Result', 60)}\n${r.url}`).join('\n\n');
		await send(sock, m, card('FACEBOOK SEARCH', [['Query', query]], lines), undefined, buttons(...results.slice(0, 3).map((r, i) => [`OPEN ${i + 1}`, r.url])));
	}

	return { tts, speak: tts, texttospeech: tts, clone, voiceclone: clone, myvoices, clonedvoices: myvoices, ttsclone, speakclone: ttsclone, fbsearch, facebooksearch: fbsearch };
};
module.exports.isPublicIp = isPublicIp;
module.exports.safeDownload = safeDownload;
module.exports.audioType = audioType;
