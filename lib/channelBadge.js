const { fromLegacyButtons } = require('./interactive');

function getChannelBadge() {
        if (!global.channelJid) return null;
        return {
                forwardingScore: 999,
                isForwarded: true,
                forwardedNewsletterMessageInfo: {
                        newsletterJid: global.channelJid,
                        newsletterName: global.channelName || global.ownername,
                        serverMessageId: -1,
                },
        };
}

function channelInfo() {
        const badge = getChannelBadge();
        return badge ? { contextInfo: badge } : {};
}

// Reactions and deletes have no message body to carry a channel badge.
const UNBADGEABLE_KEYS = ['delete', 'react'];
const WRAPPER_KEYS = new Set(['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'editedMessage', 'audioStickerMessage']);
const NON_CONTENT_KEYS = new Set(['messageContextInfo', 'senderKeyDistributionMessage', 'protocolMessage', 'deviceSentMessage']);

function withMessageBadge(message, badge) {
        if (!message || typeof message !== 'object') return message;
        if (message.contextInfo?.forwardedNewsletterMessageInfo) return message;
        for (const key of Object.keys(message)) {
                if (NON_CONTENT_KEYS.has(key)) continue;
                const value = message[key];
                if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
                if (WRAPPER_KEYS.has(key)) {
                        const inner = withMessageBadge(value.message, badge);
                        if (inner !== value.message) return { ...message, [key]: { ...value, message: inner } };
                        continue;
                }
                return { ...message, [key]: { ...value, contextInfo: { ...badge, ...(value.contextInfo || {}) } } };
        }
        return message;
}

function patchSendMessage(Esteams) {
        if (Esteams.__esTeamsChannelBadgePatched) return Esteams;
        const rawSendMessage = Esteams.sendMessage.bind(Esteams);
        Esteams.sendMessage = (jid, original = {}, options = {}) => {
                const content = fromLegacyButtons(original);
                const badge = getChannelBadge();
                const { skipChannelBadge, ...baileysOptions } = options || {};
                if (skipChannelBadge || /@newsletter$/.test(String(jid || '')) || !badge || UNBADGEABLE_KEYS.some((key) => content[key])) {
                        return rawSendMessage(jid, content, baileysOptions);
                }
                const contextInfo = content.contextInfo || {};
                return rawSendMessage(jid, { ...content, contextInfo: { ...badge, ...contextInfo } }, baileysOptions);
        };
        Esteams.__esTeamsChannelBadgePatched = true;
        return Esteams;
}

function patchRelayMessage(Esteams) {
        if (Esteams.__esTeamsChannelRelayPatched) return Esteams;
        const rawRelayMessage = Esteams.relayMessage.bind(Esteams);
        Esteams.relayMessage = (jid, message, options = {}) => {
                const badge = getChannelBadge();
                if (!badge || options?.skipChannelBadge || /@newsletter$/.test(String(jid || ''))) return rawRelayMessage(jid, message, options);
                const { skipChannelBadge, ...relayOptions } = options || {};
                return rawRelayMessage(jid, withMessageBadge(message, badge), relayOptions);
        };
        Esteams.__esTeamsChannelRelayPatched = true;
        return Esteams;
}

module.exports = { channelInfo, patchSendMessage, patchRelayMessage };
