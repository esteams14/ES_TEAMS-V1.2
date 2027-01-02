const { fromLegacyButtons } = require('./interactive');
const { knownChannelJid } = require('./channelStatus');
const channelPreview = require('./channelPreview');

function getChannelBadge() {
	const jid = global.channelJid || knownChannelJid();
	if (!jid) return null;
	return {
		forwardingScore: 999,
		isForwarded: true,
		forwardedNewsletterMessageInfo: {
			newsletterJid: jid,
			newsletterName: global.channelName || global.ownername,
			serverMessageId: -1,
		},
	};
}

function channelInfo() {
	const badge = getChannelBadge();
	return badge ? { contextInfo: badge } : {};
}

const UNBADGEABLE_KEYS = ['delete', 'react', 'poll', 'sticker', 'contacts'];

function patchSendMessage(Esteams) {
	if (Esteams.__esTeamsChannelBadgePatched) return Esteams;
	const rawSendMessage = Esteams.sendMessage.bind(Esteams);
	Esteams.sendMessage = (jid, original = {}, options = {}) => {
		const content = fromLegacyButtons(original);
		const badge = getChannelBadge();
		const { skipChannelBadge, ...baileysOptions } = options || {};
		const plainSend = skipChannelBadge || /@newsletter$/.test(String(jid || '')) || !badge || UNBADGEABLE_KEYS.some((key) => content[key]);
		const deliver = (body) => rawSendMessage(jid, plainSend ? body : { ...body, contextInfo: { ...badge, ...(body.contextInfo || {}) } }, baileysOptions);
		if (!channelPreview.eligible(jid, content, options)) return deliver(content);
		return channelPreview.toPreview(Esteams, content).then(deliver);
	};
	Esteams.__esTeamsChannelBadgePatched = true;
	return Esteams;
}

module.exports = { channelInfo, patchSendMessage };
