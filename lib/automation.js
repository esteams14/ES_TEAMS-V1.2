'use strict';
// The automatic features: anti-delete, anti view once, auto status react and anti-call. Each does nothing while OFF.
const { inspectMediaMessage, downloadQuotedMedia } = require('./viewOnceMedia');
const groupAdmin = require('./groupAdmin');

const STATUS_EMOJIS = ['❤️', '🔥', '😍', '👏', '😂', '💯', '🙌', '✨', '😎', '🎉', '👍', '🤩'];
const KEEP_MESSAGES = 1000;
const GROUP_META_TTL_MS = 5 * 60 * 1000;
const groupMetaCache = new Map();
const kept = new Map(); // messages that can still be shown if deleted (in memory, only while anti-delete is ON)
let mediaQueue = Promise.resolve();

const meOf = (sock) => sock.decodeJid(sock.user.id);
const settingsOf = (sock) => global.db?.settings?.[meOf(sock)] || {};
const numberOf = (jid) => String(jid || '').split('@')[0].split(':')[0];
const senderOf = (key) => key.participantAlt || key.participant || key.remoteJidAlt || key.remoteJid;
/*
 * Group Status is a real, officially supported Baileys 7.3.0 feature (see WhiskeySockets/Baileys PR #3032,
 * "feat(messages): send and receive group statuses"): sendMessage(groupJid, content, { groupStatus: true })
 * posts one, wrapped in groupStatusMessageV2 with contextInfo.isGroupStatus on the content -- and the same PR
 * documents that a group status can also be deleted. WhatsApp's own servers decide whether a delete-for-everyone
 * is honored: a member's revoke of someone else's post is refused unless the revoking account is itself a group
 * admin (confirmed by Baileys' own admin-revoke handling and multiple independent implementations of it) -- so
 * this can only ever work in groups where the bot itself holds admin, and WhatsApp enforces that, not this code.
 * This never assumes an attempted revoke succeeded; it only reports what WhatsApp actually acknowledges.
 */
async function groupMetadataCached(sock, jid) {
	const cached = groupMetaCache.get(jid);
	if (cached && Date.now() - cached.time < GROUP_META_TTL_MS) return cached.data;
	const data = await sock.groupMetadata(jid);
	groupMetaCache.set(jid, { data, time: Date.now() });
	return data;
}
async function onGroupStatus(sock, msg) {
	const jid = msg.key.remoteJid;
	const metadata = await groupMetadataCached(sock, jid);
	if (groupAdmin.isAdmin(metadata, [msg.key.participant, msg.key.participantAlt, senderOf(msg.key)].filter(Boolean))) return; // admins are unaffected
	if (!groupAdmin.isBotAdmin(sock, metadata)) {
		// Cannot be enforced here: WhatsApp only honors a delete-for-everyone from an admin, and the bot is not one.
		console.warn('[antigcstatus] A non-admin posted a group status in ' + jid + ', but the bot is not an admin there, so it cannot be removed.');
		return;
	}
	try {
		await sock.sendMessage(jid, { delete: { ...msg.key, participant: msg.key.participant || senderOf(msg.key) } }, { groupStatus: true });
	} catch (error) {
		console.warn('[antigcstatus] WhatsApp refused to remove a non-admin group status in ' + jid + ':', error.message);
	}
}

const textOf = (message) => {
	const m = message?.ephemeralMessage?.message || message || {};
	return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || m.documentMessage?.caption || m.documentWithCaptionMessage?.message?.documentMessage?.caption || '';
};

async function onDelete(sock, msg, revoke) {
	const original = kept.get(revoke.key?.id);
	if (!original || msg.key.fromMe) return;
	kept.delete(revoke.key.id);
	const me = meOf(sock);
	const who = senderOf(original.key);
	const where = original.key.remoteJid.endsWith('@g.us') ? 'a group (' + numberOf(original.key.remoteJid) + ')' : 'your private chat';
	const text = original.text ?? textOf(original.message);
	await sock.sendMessage(me, { text: '🗑️ *Deleted message*\n👤 @' + numberOf(who) + (original.pushName ? ' (' + original.pushName + ')' : '') + '\n💬 From: ' + where + (text ? '\n\n' + text : ''), mentions: [who] });
	const plain = original.message.conversation || original.message.extendedTextMessage;
	if (!plain) await sock.sendMessage(me, { forward: { key: original.key, message: original.message } });
}

/** Edits arrive as a protocol message, sometimes inside an editedMessage wrapper. */
const protocolOf = (message) => message?.protocolMessage || message?.editedMessage?.message?.protocolMessage || message?.ephemeralMessage?.message?.protocolMessage;

const bare = (jid) => String(jid || '').replace(/:\d+(?=@)/, '');
// WhatsApp may name one person by phone number in one event and by LID in the next, so compare every form.
const authorsOf = (key) => (key.remoteJid?.endsWith('@g.us') ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt]).filter(Boolean).map(bare);

async function onEdit(sock, editorKey, targetId, edited) {
	const original = kept.get(targetId);
	// Only the author can edit, so anything else is not shown as their words.
	if (!original || editorKey.fromMe || !authorsOf(editorKey).some((id) => authorsOf(original.key).includes(id))) return;
	const before = original.text ?? textOf(original.message);
	const after = textOf(edited);
	if (before === after) return; // also covers the same edit arriving through two events
	original.text = after;
	const me = meOf(sock);
	const who = senderOf(original.key);
	const where = original.key.remoteJid.endsWith('@g.us') ? 'a group (' + numberOf(original.key.remoteJid) + ')' : 'your private chat';
	await sock.sendMessage(me, { text: '✏️ *Edited message*\n👤 @' + numberOf(who) + (original.pushName ? ' (' + original.pushName + ')' : '') + '\n💬 From: ' + where + '\n\n*Before:*\n' + (before || '(no text)') + '\n\n*After:*\n' + (after || '(no text)'), mentions: [who] });
	// Media and other non-text messages are sent again as they originally were.
	if (!original.message.conversation && !original.message.extendedTextMessage) await sock.sendMessage(me, { forward: { key: original.key, message: original.message } });
}

/** Baileys reports edits here, including the encrypted kind it has to decrypt first. */
async function handleUpdates(sock, updates) {
	if (!settingsOf(sock).antiedit) return;
	for (const { key, update } of updates || []) {
		const edited = update?.message?.editedMessage?.message;
		if (!edited) continue;
		try { await onEdit(sock, key, key.id, edited); } catch (error) { console.warn('[antiedit]', error.message); }
	}
}

async function onViewOnce(sock, msg, baileys) {
	const found = inspectMediaMessage(msg.message);
	if (found.viewOnce && found.kind === 'text') {
		await sock.sendMessage(meOf(sock), { text: '🔓 View Once text\n👤 Sender: ' + numberOf(senderOf(msg.key)) + '\n\n' + found.text });
		return;
	}
	if (!found.viewOnce || !found.media) return;
	const buffer = await downloadQuotedMedia({ sock, rawMessage: msg.message, quoteKey: msg.key, downloadMediaMessage: baileys.downloadMediaMessage, downloadContentFromMessage: baileys.downloadContentFromMessage });
	const me = meOf(sock);
	const caption = '🔓 View Once saved\n👤 Sender: ' + numberOf(senderOf(msg.key)) + (found.media.caption ? '\n📝 ' + String(found.media.caption).slice(0, 1024) : '');
	if (found.kind === 'audio') {
		await sock.sendMessage(me, { audio: buffer, mimetype: found.media.mimetype || 'audio/ogg; codecs=opus', ptt: !!found.media.ptt });
		await sock.sendMessage(me, { text: caption });
	} else {
		await sock.sendMessage(me, { [found.kind]: buffer, caption, mimetype: found.media.mimetype });
	}
}

async function onStatus(sock, msg, delayMs) {
	const author = msg.key.participant || msg.key.participantAlt;
	if (!author || msg.message.protocolMessage || msg.message.reactionMessage) return;
	await new Promise((resolve) => setTimeout(resolve, delayMs));
	const { autostatusreact, autostatusview } = settingsOf(sock);
	if (!autostatusreact && !autostatusview) return;
	await sock.readMessages([msg.key]);
	if (!autostatusreact) return;
	const text = STATUS_EMOJIS[Math.floor(Math.random() * STATUS_EMOJIS.length)];
	await sock.sendMessage('status@broadcast', { react: { text, key: msg.key } }, { statusJidList: [author, meOf(sock)] });
}

async function handleUpsert(sock, upsert, { baileys, statusDelayMs } = {}) {
	if (upsert.type !== 'notify') return;
	for (const msg of upsert.messages || []) {
		try {
			const jid = msg.key?.remoteJid;
			// WhatsApp can send this device only a notice that a View Once exists, with no content to save.
			if (jid && msg.key.isViewOnce && !msg.message) {
				const withheld = (sock.__withheldViewOnce ||= new Set());
				withheld.add(msg.key.id);
				if (withheld.size > 500) withheld.delete(withheld.values().next().value);
				if (settingsOf(sock).antiviewonce && !msg.key.fromMe) await sock.sendMessage(meOf(sock), { text: 'ℹ️ ' + numberOf(senderOf(msg.key)) + ' sent a View Once, but WhatsApp did not deliver its content to this linked device. Open it on your phone.' });
				continue;
			}
			if (!msg.message || !jid || jid.endsWith('@newsletter')) continue;
			const settings = settingsOf(sock);
			if (msg.message.groupStatusMessageV2 && jid.endsWith('@g.us') && !msg.key.fromMe && (global.db.groups?.[jid] || {}).antigcstatus) {
				onGroupStatus(sock, msg).catch((e) => console.warn('[antigcstatus]', e.message));
				continue;
			}
			if (jid === 'status@broadcast') {
				if ((settings.autostatusreact || settings.autostatusview) && !msg.key.fromMe) onStatus(sock, msg, statusDelayMs ?? 2000 + Math.random() * 4000).catch((e) => console.warn('[autostatusreact]', e.message));
				continue;
			}
			const protocol = protocolOf(msg.message);
			// readMessages does nothing while Incognito Chat is on.
			if (settings.autoread && !msg.key.fromMe && !protocol && !msg.message.reactionMessage) sock.readMessages([msg.key]).catch((e) => console.warn('[autoread]', e.message));
			// Made in your own chat while a studio target is set: only the converted copy goes to that chat.
			if (settings.studio && msg.key.fromMe && require('./studio').handle(sock, msg, settings)) continue;
			if (settings.premsticker && msg.key.fromMe) require('./autoPremiumSticker').onSticker(sock, msg).catch((e) => console.warn('[premsticker]', e.message));
			if (settings.autovoice && msg.key.fromMe) require('./autoVoice').onVoice(sock, msg, settings).catch((e) => console.warn('[autovoice]', e.message));
			if (!settings.antidelete && !settings.antiedit) kept.clear();
			else if (protocol) {
				if (settings.antidelete && (protocol.type === 0 || protocol.type === 'REVOKE')) await onDelete(sock, msg, protocol);
				if (settings.antiedit && (protocol.type === 14 || protocol.type === 'MESSAGE_EDIT')) await onEdit(sock, msg.key, protocol.key?.id, protocol.editedMessage);
			} else if (!msg.key.fromMe && !msg.message.secretEncryptedMessage && !inspectMediaMessage(msg.message).viewOnce) {
				kept.set(msg.key.id, { key: msg.key, message: msg.message, pushName: msg.pushName });
				if (kept.size > KEEP_MESSAGES) kept.delete(kept.keys().next().value);
			}
			if (settings.antiviewonce && !msg.key.fromMe) {
				// One download at a time: the media helper refuses parallel downloads.
				mediaQueue = mediaQueue.then(() => onViewOnce(sock, msg, baileys || require('@whiskeysockets/baileys'))).catch((e) => console.warn('[antiviewonce]', e.message));
			}
		} catch (error) {
			console.warn('[automation]', error.message);
		}
	}
	await mediaQueue;
}

const seenCalls = new Set();
const callNotices = new Map();
async function handleCalls(sock, calls) {
	const settings = settingsOf(sock);
	for (const call of calls) {
		if (call.status !== 'offer' || seenCalls.has(call.id)) continue;
		if (!((call.isVideo ? settings.anticallvideo : settings.anticallvoice) ?? settings.anticall)) continue;
		seenCalls.add(call.id);
		if (seenCalls.size > 500) seenCalls.delete(seenCalls.values().next().value);
		try {
			await sock.rejectCall(call.id, call.from);
			if (call.isGroup || Date.now() - (callNotices.get(call.from) || 0) < 5 * 60 * 1000) continue;
			callNotices.set(call.from, Date.now());
			await sock.sendMessage(call.from, { text: 'This user has restricted calls.' });
		} catch (error) {
			console.warn('[anticall]', error.message);
		}
	}
}

// WhatsApp lets "online" lapse, so it is repeated while Always online is on. One timer, for the current connection.
let presenceTimer;
function keepOnline(sock, { every = 30000 } = {}) {
	const beat = () => {
		const settings = settingsOf(sock);
		if (settings.alwaysonline && !settings.incognitochat) sock.sendPresenceUpdate('available').catch(() => {});
	};
	clearInterval(presenceTimer);
	presenceTimer = setInterval(beat, every);
	presenceTimer.unref?.();
	beat();
}

module.exports = { handleUpdates, handleUpsert, handleCalls, keepOnline, STATUS_EMOJIS };
