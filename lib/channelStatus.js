'use strict';

const channels = require('./newsletter');

const CHANNEL_INVITE_URL = /https?:\/\/chat\.whatsapp\.com\/[^\s]+/i;

function normalizeChannelJid(value) {
	const raw = String(value || '').trim().replace(/^['"`]+|['"`]+$/g, '');
	const match = raw.match(/(\d{5,25})@newsletter$/i);
	return match ? `${match[1]}@newsletter` : '';
}

function channelInviteCode() {
	return String(global.wagc2 || '').split('/channel/')[1]?.split(/[?#/\s]/)[0] || '';
}

/*
 * Posting to a channel (sock.sendMessage(channelJid, {...})) is a plain, well-supported Baileys call -- confirmed
 * current in the library's own docs as of Baileys 7.3.0. The historical failure here was never that call; it was
 * resolving WHICH channel to post to. That resolution used to depend, every single time, on a GraphQL-style "mex"
 * query (newsletterMetadata) that WhatsApp has repeatedly changed shape on (see the long comment in lib/newsletter.js).
 * One failed query meant "channel is not available yet" even though the channel itself was fine.
 *
 * Fix: resolve the JID at most once per deployment. A JID set with .setchannel, or once successfully discovered from
 * the invite link, is saved via botSettings (survives restarts) and is used directly from then on -- the mex query
 * is only ever needed again if the saved JID is deliberately cleared.
 */
const botSettings = require('./botSettings');

function savedChannelJid() {
	return normalizeChannelJid(global.db?.settings?.channel?.jid);
}

/** The channel ID available without asking WhatsApp: saved by .setchannel, the environment, or settings.js. */
function knownChannelJid() {
	return savedChannelJid() || normalizeChannelJid(process.env.WHATSAPP_CHANNEL_JID) || normalizeChannelJid(global.wagcJid);
}

/** Real name fetched from WhatsApp when available, otherwise the one in settings.js. */
const channelName = () => global.channelName || global.db?.settings?.channel?.name || global.wagcName || global.ownername;

/** Asks WhatsApp for the channel's name using its ID, and remembers it. */
async function refreshChannelName(sock) {
	const jid = global.channelJid || knownChannelJid();
	if (!jid) return null;
	const metadata = await channels.newsletterMetadata(sock, 'jid', jid);
	const name = metadata?.name || metadata?.thread_metadata?.name?.text;
	if (name) await saveChannelJid(jid, name);
	return name || null;
}

/** Channel ID from a forwarded channel post, if the message carries one. */
const forwardedChannel = (contextInfo) => {
	const info = contextInfo?.forwardedNewsletterMessageInfo;
	const jid = normalizeChannelJid(info?.newsletterJid);
	return jid ? { jid, name: info.newsletterName } : null;
};

// WhatsApp can drop forwarding details from a quoted copy, so the owner's last forwarded post is remembered too.
let lastForwarded = null;
function noteForwardedPost(m) {
	const found = forwardedChannel(m?.msg?.contextInfo);
	if (found) lastForwarded = { ...found, id: m.key?.id };
}

function channelFromReply(m) {
	if (!m?.quoted) return null;
	const direct = forwardedChannel(m.quoted.contextInfo || m.quoted.msg?.contextInfo);
	if (direct) return direct;
	return lastForwarded && lastForwarded.id === m.quoted.id ? lastForwarded : null;
}

async function saveChannelJid(jid, name) {
	global.db.settings = global.db.settings || {};
	global.db.settings.channel = { jid, name: name || global.db.settings.channel?.name };
	global.channelJid = jid;
	if (name) global.channelName = name;
	await botSettings.save().catch(() => {});
}

async function resolveChannelJid(sock) {
	if (global.channelJid) return global.channelJid;
	const saved = savedChannelJid();
	if (saved) {
		global.channelJid = saved;
		global.channelName = global.db.settings.channel.name || global.ownername;
		return saved;
	}
	const configuredJid = knownChannelJid();
	if (configuredJid) {
		await saveChannelJid(configuredJid);
		return configuredJid;
	}
	const invite = channelInviteCode();
	if (!invite) return null;
	const metadata = await channels.newsletterMetadata(sock, 'invite', invite);
	if (!metadata?.id) return null;
	const name = metadata.name || metadata.thread_metadata?.name?.text || global.ownername;
	await saveChannelJid(metadata.id, name);
	return metadata.id;
}

function stripChannelInvite(text) {
	return String(text || '').replace(CHANNEL_INVITE_URL, '').replace(/\s{2,}/g, ' ').trim();
}

async function postToChannel(sock, { text, media, mimetype, caption } = {}) {
	const jid = await resolveChannelJid(sock);
	if (!jid) throw new Error('The WhatsApp channel is not available yet. Set WHATSAPP_CHANNEL_JID or wait for channel metadata to load.');
	const body = media
		? { [String(mimetype || '').startsWith('video/') ? 'video' : 'image']: media, ...(caption ? { caption } : {}) }
		: { text: String(text || '') };
	if (!body.text && !body.image && !body.video) throw new Error('Add text or reply to an image/video.');
	return sock.sendMessage(jid, body, { skipChannelBadge: true });
}

module.exports = { postToChannel, resolveChannelJid, stripChannelInvite, normalizeChannelJid, saveChannelJid, savedChannelJid, knownChannelJid, noteForwardedPost, channelFromReply, channelName, refreshChannelName };
