'use strict';
/*
 * .adminbadge: the "Admin" badge WhatsApp shows next to a group admin's name, sent together with the bot's own member tag.
 *
 * ON  = a member-label change with showAdminBadge: true.
 * OFF = a member-label change WITHOUT the field (that is how WhatsApp itself switches it off), with an empty tag.
 *
 * showAdminBadge is field 3 of MemberLabel. Baileys 7.3.0 does not know the field and would drop it without any error,
 * so ensureBadgeSupport() adds it to the encoder and checks that it really reaches the bytes. On a Baileys release that
 * already has the field, nothing is patched.
 */
const interactive = require('./interactive');

const BADGE_LABEL = 'XvnSynC'; // the member tag sent with the badge (30 characters at most)
const GROUP_MEMBER_LABEL_CHANGE = 30;
const SHOW_ADMIN_BADGE_KEY = (3 << 3) | 0; // protobuf field 3, varint

const encodedSize = (proto, extra) => proto.Message.encode({ protocolMessage: { type: GROUP_MEMBER_LABEL_CHANGE, memberLabel: { label: 'x', labelTimestamp: 1, ...extra } } }).finish().length;
const writesBadge = (proto) => encodedSize(proto, { showAdminBadge: true }) > encodedSize(proto, {});

function ensureBadgeSupport(proto = require('@whiskeysockets/baileys').proto) {
	if (writesBadge(proto)) return;
	const MemberLabel = proto.Message.MemberLabel;
	const original = MemberLabel.encode;
	MemberLabel.encode = function (message, ...rest) {
		const writer = original.call(this, message, ...rest);
		if (message.showAdminBadge === true) writer.uint32(SHOW_ADMIN_BADGE_KEY).bool(true);
		return writer;
	};
	if (!writesBadge(proto)) {
		MemberLabel.encode = original;
		throw new Error('This WhatsApp library version cannot send the admin badge. Nothing was changed.');
	}
}

async function setAdminBadge(sock, jid, on) {
	if (on) ensureBadgeSupport();
	const memberLabel = { label: on ? BADGE_LABEL : '', labelTimestamp: Math.floor(Date.now() / 1000) };
	if (on) memberLabel.showAdminBadge = true;
	await sock.relayMessage(jid, { protocolMessage: { type: GROUP_MEMBER_LABEL_CHANGE, memberLabel } }, {
		// The same stanza node Baileys' own updateMemberLabel() sends.
		additionalNodes: [{ tag: 'meta', attrs: { tag_reason: 'user_update', appdata: 'member_tag' }, content: undefined }],
	});
}

// The shared group check lets the command through when it cannot find the bot in the member list (IDs such as "234...:1@..."
// carry a device number the list does not have), so the bot's own admin role is confirmed here.
const bare = (jid) => String(jid || '').replace(/:\d+(?=@)/, '');
function isBotAdmin(sock, group) {
	const me = sock.authState?.creds?.me || {};
	const mine = [sock.user?.id, sock.user?.lid, sock.user?.phoneNumber, me.id, me.lid, me.phoneNumber].filter(Boolean).map(bare);
	return group.participants.some((p) => (p.admin === 'admin' || p.admin === 'superadmin') && [p.id, p.lid, p.phoneNumber].filter(Boolean).some((id) => mine.includes(bare(id))));
}

/** The caller has already checked: group chat and sender is admin. `group` is the group's metadata. */
async function handle(sock, m, { bold, group }) {
	if (!isBotAdmin(sock, group)) throw new Error('I need to be an admin in this group to do that.');
	const prefix = global.xprefix;
	const wanted = String(m.args?.[0] || '').toLowerCase();
	if (wanted === 'on' || wanted === 'off') {
		await setAdminBadge(sock, m.chat, wanted === 'on');
		await m.reply(wanted === 'on'
			? '✅ Admin badge turned ON.\nIt shows next to my name on my messages. WhatsApp Web does not display it.'
			: '✅ Admin badge turned OFF.');
		return;
	}
	if (wanted) throw new Error('Usage: ' + prefix + 'adminbadge on | ' + prefix + 'adminbadge off');
	const body = bold('ES TEAMS V1.2 ADMINBADGE') + '\n\nShow the Admin badge next to my name in this group?';
	const content = interactive.replyButtonsContent({ body, footer: String(global.wm), buttons: [{ id: prefix + 'adminbadge on', text: '✅ ON' }, { id: prefix + 'adminbadge off', text: '❌ OFF' }] });
	await interactive.send(sock, m.chat, content, { quoted: m }, () => m.reply(body + '\n\nType ' + prefix + 'adminbadge on or ' + prefix + 'adminbadge off.'), 'admin badge buttons');
}

module.exports = { handle, setAdminBadge, ensureBadgeSupport, BADGE_LABEL };
