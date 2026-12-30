'use strict';
/*
 * Live test of the two APIs for the planned Facebook Search and Voice Clone commands. Needs Node 18+, no packages.
 *
 *   node scripts/check-new-apis.js [your-voice-sample.mp3]
 *
 * Optional environment variables:
 *   PAKIDEV_API_KEY   your PakiDev key (sent only to api.pakidev.com)
 *   FB_SEARCH_URL     the exact Facebook search address if you have it, with {q} where the words go
 * Use a recording of your own voice (5 to 30 seconds). It is uploaded to the Omegatech service.
 * Keys and account tokens are never printed.
 */
const fs = require('fs');
const path = require('path');

const VOICE_URL = process.env.NICEVOICE_URL || 'https://api.omegatech.app/api/ai/Nicevoice';
const PAKI = (process.env.PAKIDEV_BASE_URL || 'https://api.pakidev.com').replace(/\/+$/, '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clip = (value) => String(typeof value === 'string' ? value : JSON.stringify(value) || '').replace(/\s+/g, ' ').replace(/("(?:token|account)":\s*)("[^"]*"|\{[^}]*\})/g, '$1"[hidden]"').slice(0, 300);

async function call(url, options = {}) {
	const started = Date.now();
	const res = await fetch(url, { ...options, signal: AbortSignal.timeout(45000) });
	const text = await res.text();
	let body = null;
	try { body = JSON.parse(text); } catch {}
	return { status: res.status, type: res.headers.get('content-type') || '', body, text, ms: Date.now() - started };
}

async function facebook() {
	console.log('\n=== FACEBOOK SEARCH ===');
	const key = String(process.env.PAKIDEV_API_KEY || '').trim();
	// The sample you sent has no request address, so the likely ones are tried. A custom FB_SEARCH_URL never gets the key.
	const candidates = process.env.FB_SEARCH_URL ? [process.env.FB_SEARCH_URL] : [
		'/v1/search?q={q}&platform=facebook&type=videos', '/v1/fbsearch?q={q}', '/v1/facebooksearch?q={q}', '/v1/facebook/search?q={q}',
	].map((route) => PAKI + route);
	const links = (r) => (r.body?.data?.results || []).map((item) => item?.url).filter((u) => /^https:\/\/([a-z]+\.)?facebook\.com\//i.test(u));
	const headers = key && !process.env.FB_SEARCH_URL ? { 'x-api-key': key } : {};
	for (const template of candidates) {
		const ask = (words) => call(template.replace('{q}', encodeURIComponent(words)), { headers });
		try {
			const first = await ask('funny cats');
			console.log(`GET ${template} -> HTTP ${first.status} (${first.ms}ms) ${clip(first.body || first.text)}`);
			if (first.status !== 200 || !links(first).length) continue;
			const second = await ask('lagos street food');
			const different = links(second).length > 0 && links(second).join() !== links(first).join();
			console.log(different ? `PASS  real results, ${links(first).length} links, different words give different results` : 'FAIL  a second search did not give different results');
			return different;
		} catch (err) {
			console.log(`GET ${template} -> ${err.cause?.code || err.message}`);
		}
	}
	console.log('FAIL  no address returned Facebook results' + (key ? '' : ' (PAKIDEV_API_KEY is not set)'));
	return false;
}

const audioKind = (b) => (b.subarray(0, 3).toString() === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) ? 'mp3'
	: b.subarray(0, 4).toString() === 'OggS' ? 'ogg' : b.subarray(0, 4).toString() === 'RIFF' ? 'wav' : b.subarray(4, 8).toString() === 'ftyp' ? 'm4a' : '';

const api = async (params, post) => {
	const r = post
		? await call(VOICE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) })
		: await call(`${VOICE_URL}?${new URLSearchParams(params)}`);
	console.log(`${post ? 'POST' : 'GET'} action=${params.action} -> HTTP ${r.status} (${r.ms}ms)`);
	if (!r.body?.success) throw new Error(clip(r.body || r.text));
	return r.body.data || {};
};

async function speak(referenceId, session, file) {
	const auth = Object.fromEntries(Object.entries({ account: session.account, token: session.token }).filter(([, v]) => typeof v === 'string' && v));
	const start = await api({ action: 'generate', text: 'Hello from ES TEAMS. This is a voice test.', referenceId, wait: 'false', ...auth });
	if (!start.taskSn) throw new Error('no taskSn: ' + clip(start));
	const poll = Object.fromEntries(Object.entries({ account: start.account || auth.account, token: start.token || auth.token }).filter(([, v]) => typeof v === 'string' && v));
	for (let i = 0; i < 40; i++) {
		await sleep(Number(process.env.POLL_MS) || 3000);
		const result = await api({ action: 'result', taskSn: start.taskSn, wait: 'false', ...poll });
		if (!result.audioUrl) continue;
		const res = await fetch(result.audioUrl, { signal: AbortSignal.timeout(45000) });
		const audio = Buffer.from(await res.arrayBuffer());
		const kind = audioKind(audio);
		if (!res.ok || !kind || audio.length < 1000) throw new Error(`audioUrl did not return audio (HTTP ${res.status}, ${audio.length} bytes)`);
		fs.writeFileSync(`${file}.${kind}`, audio);
		console.log(`PASS  ${kind}, ${audio.length} bytes, content-type ${res.headers.get('content-type')} -> saved ${file}.${kind} (play it to check the voice)`);
		return true;
	}
	throw new Error('no audio after 40 checks');
}

async function voice(sample) {
	console.log('\n=== VOICE CLONE ===');
	try {
		const list = await api({ action: 'list' });
		const first = (list.voices || []).find((v) => v.referenceId);
		console.log(`voices: ${(list.voices || []).length}, fields: ${Object.keys(first || {}).join(', ')}`);
		if (!first) throw new Error('the voice list has no referenceId');
		await speak(first.referenceId, {}, 'check-catalog-voice');
		if (!sample) { console.log('SKIPPED cloning: give a recording of your voice as the first argument'); return false; }
		const contentType = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.m4a': 'audio/mp4' }[path.extname(sample).toLowerCase()] || 'audio/mpeg';
		const clone = await api({ action: 'clone', name: 'api-check', text: 'This is a voice sample used for cloning.', wait: 'false', audio_base64: fs.readFileSync(sample).toString('base64'), contentType }, true);
		if (!clone.referenceId) throw new Error('no referenceId: ' + clip(clone));
		console.log(`cloned, fields: ${Object.keys(clone).join(', ')}`);
		return await speak(clone.referenceId, clone, 'check-cloned-voice');
	} catch (err) {
		console.log('FAIL  ' + (err.cause?.code || err.message));
		return false;
	}
}

(async () => {
	const fb = await facebook();
	const vc = await voice(process.argv[2]);
	console.log(`\nFacebook search: ${fb ? 'PASS' : 'NOT PASSED'}\nVoice clone: ${vc ? 'PASS' : 'NOT PASSED'}`);
	process.exit(fb && vc ? 0 : 1);
})();
