'use strict';
const { inspectMediaMessage } = require('./viewOnceMedia');
/*
 * Always-on protections. Anti-Bug: oversized or absurdly nested incoming payloads are not processed by the bot.
 * Anti-Ban: the bot's own sending is paced, repeats are dropped and mass sending of one text is paused.
 * Neither can stop a message reaching the phone, nor stop WhatsApp acting on reports.
 */
const LIMITS = { depth: 30, nodes: 6000, chars: 100000, array: 2000, perChat: 20, total: 60, window: 60000, maxWait: 65000, repeats: 2, repeatWindow: 10000, fanout: 8, pause: 600000 };

function inspectPayload(message) {
	const stack = [[message, 0]];
	let nodes = 0;
	let chars = 0;
	while (stack.length) {
		const [value, depth] = stack.pop();
		if (typeof value === 'string') { chars += value.length; if (chars > LIMITS.chars) return 'oversized text'; continue; }
		if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || /thumbnail|waveform/i.test(value.constructor?.name)) continue;
		if (++nodes > LIMITS.nodes) return 'too many fields';
		if (depth > LIMITS.depth) return 'too deeply nested';
		if (Array.isArray(value) && value.length > LIMITS.array) return 'oversized list';
		for (const [key, child] of Object.entries(value)) {
			if (!/thumbnail|waveform|streamingSidecar/i.test(key)) stack.push([child, depth + 1]);
		}
	}
	return null;
}

let lastAlert = 0;
function alertOwner(sock, text, now = Date.now()) {
	console.warn('[shield] ' + text);
	const me = sock.user?.id && (sock.decodeJid ? sock.decodeJid(sock.user.id) : sock.user.id);
	if (!me || now - lastAlert < 60000 || global.db?.settings?.[me]?.antibug === false) return;
	lastAlert = now;
	(sock.__rawSend || sock.sendMessage)(me, { text: '🛡️ ES TEAMS protection: ' + text }).catch(() => {});
}

/** Drops unsafe incoming messages from an upsert. Message contents are never logged. */
function filterIncoming(sock, upsert) {
	const messages = (upsert.messages || []).filter((msg) => {
		let reason;
		try {
			const descriptor = inspectMediaMessage(msg.message);
			// The bounded View Once saver needs WhatsApp's actual media key; the quoted stub alone cannot recover it.
			const recoverableViewOnce = descriptor.viewOnce && !!descriptor.media?.mediaKey;
			reason = msg.key?.fromMe || recoverableViewOnce ? null : inspectPayload(msg.message);
		} catch { reason = 'unreadable payload'; }
		if (reason) alertOwner(sock, 'ignored a suspicious message (' + reason + ') from ' + String(msg.key?.remoteJid || '').split('@')[0] + '. Do not open it if it looks unusual.');
		return !reason;
	});
	return { ...upsert, messages };
}

function guardSending(sock, { now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
	if (sock.__shielded) return sock;
	const send = sock.sendMessage.bind(sock);
	sock.__rawSend = send;
	let sent = [];
	let texts = [];
	let pausedUntil = 0;
	sock.sendMessage = async (jid, content = {}, options) => {
		if (global.db?.settings?.[sock.user?.id?.replace(/:\d+(?=@)/, '')]?.antiban === false) return send(jid, content, options);
		if (content.react || content.delete) return send(jid, content, options);
		const text = typeof content.text === 'string' ? content.text : '';
		if (text) {
			texts = texts.filter((t) => now() - t.at < LIMITS.window);
			const same = texts.filter((t) => t.text === text);
			if (same.filter((t) => t.jid === jid && now() - t.at < LIMITS.repeatWindow).length >= LIMITS.repeats) {
				console.warn('[shield] dropped a repeated message');
				return undefined;
			}
			const chats = new Set(same.map((t) => t.jid).concat(jid));
			if (text.length > 20 && chats.size > LIMITS.fanout) {
				if (now() >= pausedUntil) { pausedUntil = now() + LIMITS.pause; alertOwner(sock, 'the same text was going to many chats. Repeated sending is paused for 10 minutes.', now()); }
				throw new Error('Sending this text to many chats is paused to protect your account.');
			}
			texts.push({ text, jid, at: now() });
		}
		for (let waited = 0; ;) {
			sent = sent.filter((s) => now() - s.at < LIMITS.window);
			const inChat = sent.filter((s) => s.jid === jid);
			const full = inChat.length >= LIMITS.perChat ? inChat[0] : sent.length >= LIMITS.total ? sent[0] : null;
			if (!full) break;
			const wait = full.at + LIMITS.window - now() + 50;
			if (waited + wait > LIMITS.maxWait) { alertOwner(sock, 'sending limit reached; a message was not sent.', now()); throw new Error('Sending limit reached. Try again in a minute.'); }
			await sleep(wait);
			waited += wait;
		}
		sent.push({ jid, at: now() });
		return send(jid, content, options);
	};
	sock.__shielded = true;
	return sock;
}

module.exports = { LIMITS, inspectPayload, filterIncoming, guardSending };
