'use strict';
/*
 * Who is an admin in a group.
 *
 * One person can appear as a phone-number ID (234...@s.whatsapp.net) or a LID (...@lid), with or without a device number
 * (234...:1@...). Every known ID is compared, with the device number removed. Someone who is not found is NOT an admin.
 */
const bare = (jid) => String(jid || '').replace(/:\d+(?=@)/, '');
const isAdminEntry = (p) => p?.admin === 'admin' || p?.admin === 'superadmin';

const findParticipant = (group, ids) => {
	const wanted = new Set(ids.filter(Boolean).map(bare));
	return group.participants.find((p) => [p.id, p.lid, p.phoneNumber, p.jid].some((id) => id && wanted.has(bare(id))));
};

const botIds = (sock) => {
	const me = sock.authState?.creds?.me || {};
	return [sock.user?.id, sock.user?.lid, sock.user?.phoneNumber, me.id, me.lid, me.phoneNumber].filter(Boolean);
};

// A command typed on the bot's own number is sent by the bot, so all of the bot's IDs count for it.
const senderIds = (sock, m) => [m.sender, m.key?.participant, m.key?.participantAlt, ...(m.key?.fromMe ? botIds(sock) : [])].filter(Boolean);

const isAdmin = (group, ids) => isAdminEntry(findParticipant(group, ids));
const isBotAdmin = (sock, group) => isAdmin(group, botIds(sock));

module.exports = { bare, findParticipant, botIds, senderIds, isAdmin, isBotAdmin };
