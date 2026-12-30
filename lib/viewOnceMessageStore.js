'use strict';

const { inspectMediaMessage } = require('./viewOnceMedia');

const MESSAGE_STORE_LIMIT = 1500;
const MESSAGE_TTL_MS = 24 * 60 * 60 * 1000;
let arrival = 0; // arrival order, which the Map loses once an entry is read again

function messageJidAliases(jids, normalizeJid = (jid) => jid) {
	const aliases = new Set();
	for (const jid of jids || []) {
		if (typeof jid !== 'string' || !jid) continue;
		aliases.add(jid);
		aliases.add(jid.replace(/:\d+(?=@)/, ''));
		try {
			const normalized = normalizeJid(jid);
			if (normalized) {
				aliases.add(normalized);
				aliases.add(normalized.replace(/:\d+(?=@)/, ''));
			}
		} catch {}
	}
	return aliases;
}

function rememberWAMessage(store, message, { limit = MESSAGE_STORE_LIMIT, normalizeJid } = {}) {
	const id = message?.key?.id;
	if (!(store instanceof Map) || !id || !message.message || typeof message.message !== 'object') return false;
	const jids = messageJidAliases([message.key.remoteJid, message.key.remoteJidAlt], normalizeJid);
	const seq = store.get(id)?.seq || ++arrival;
	store.delete(id);
	store.set(id, { message: message.message, jids, at: Date.now(), seq, fromMe: !!message.key.fromMe, participants: [message.key.participant, message.key.participantAlt].filter(Boolean) });
	while (store.size > limit) store.delete(store.keys().next().value);
	return true;
}

/** Preserve only recognized View Once originals before Anti-Bug filtering can discard the upsert. */
function rememberViewOnceMessages(store, messages, options = {}) {
	let remembered = 0;
	for (const message of messages || []) {
		if (!message?.message) continue;
		try {
			if (inspectMediaMessage(message.message).viewOnce && rememberWAMessage(store, message, options)) remembered++;
		} catch {}
	}
	return remembered;
}

function getStoredWAMessage(store, key, { normalizeJid } = {}) {
	const id = key?.id;
	const entry = id && store instanceof Map ? store.get(id) : null;
	if (!entry) return undefined;
	if (entry.at && Date.now() - entry.at > MESSAGE_TTL_MS) { store.delete(id); return undefined; }
	const requestedJids = messageJidAliases([key.remoteJid, key.remoteJidAlt], normalizeJid);
	if (requestedJids.size && entry.jids.size && ![...requestedJids].some((jid) => entry.jids.has(jid))) return undefined;
	store.delete(id);
	store.set(id, entry);
	return entry.message;
}

module.exports = {
	MESSAGE_STORE_LIMIT,
	messageJidAliases,
	rememberWAMessage,
	rememberViewOnceMessages,
	getStoredWAMessage,
};
