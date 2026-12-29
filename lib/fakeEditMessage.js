'use strict';
/*
 * .fakemsg / .fake / .editmsg: replace the text of the message being replied to.
 *
 * The trick is a blank placeholder message followed by an edit protocol message relayed
 * under the quoted message's id. The caller must be a group admin and the bot must be an
 * admin in that group; the shared requireGroupAdmin() check enforces both.
 */
const interactive = require('./interactive');

const PROTOCOL_MESSAGE_EDIT = 14;

const targetIdOf = (m) => m.quoted?.key?.id || m.quoted?.id || null;

const helpBody = (bold) => {
        const prefix = global.xprefix;
        return bold('ES TEAMS V1.2 FAKEMSG') + '\n\nReply to the message you want to replace, then send:\n' +
                prefix + 'fakemsg <new text>\n\nAliases: ' + prefix + 'fake, ' + prefix + 'editmsg';
};

async function sendHelp(sock, m, bold) {
        const body = helpBody(bold);
        const content = interactive.replyButtonsContent({
                body,
                footer: String(global.wm),
                buttons: [{ id: global.xprefix + 'menu list', text: '\u{1F4C2} OPEN MENU' }],
        });
        await interactive.send(sock, m.chat, content, { quoted: m }, () => m.reply(body), 'fakemsg help');
}

async function sendSuccess(sock, m, bold) {
        const body = bold('ES TEAMS V1.2 FAKEMSG') + '\n\n\u2705 Message replaced successfully!';
        const content = interactive.replyButtonsContent({
                body,
                footer: String(global.wm),
                buttons: [{ id: global.xprefix + 'menu list', text: '\u{1F4C2} OPEN MENU' }],
        });
        await interactive.send(sock, m.chat, content, { quoted: m }, () => m.reply(body), 'fakemsg success');
}

async function handle(sock, m, { bold, requireGroupAdmin }) {
        await requireGroupAdmin(sock, m);
        const prefix = global.xprefix;
        const text = String((m.args || []).join(' ')).trim();
        const targetId = targetIdOf(m);
        if (!targetId) {
                await sendHelp(sock, m, bold);
                return { ok: false, reason: 'no-quoted' };
        }
        if (!text) throw new Error('Provide the new text.\n\nUsage: ' + prefix + 'fakemsg <new text> (reply to a message)');

        let tempId;
        try {
                tempId = await sock.relayMessage(m.chat, {
                        extendedTextMessage: {
                                text: '',
                                contextInfo: { isGroupStatus: true },
                        },
                }, {});
                if (!tempId) throw new Error('WhatsApp did not return a temporary message id.');
                await sock.relayMessage(m.chat, {
                        protocolMessage: {
                                key: { remoteJid: m.chat, fromMe: true, id: tempId },
                                type: PROTOCOL_MESSAGE_EDIT,
                                editedMessage: {
                                        extendedTextMessage: {
                                                text,
                                                contextInfo: { isGroupStatus: false },
                                        },
                                },
                        },
                }, { messageId: targetId });
        } finally {
                // The edit stanza deliberately carries the quoted message's id, so deleting
                // that id would delete the message we just replaced. Only remove the placeholder.
                if (tempId && tempId !== targetId) {
                        await new Promise((resolve) => setTimeout(resolve, 100));
                        await sock.sendMessage(m.chat, {
                                delete: { remoteJid: m.chat, id: tempId, fromMe: true },
                        }).catch(() => {});
                }
        }
        await sendSuccess(sock, m, bold);
        return { ok: true };
}

module.exports = { handle, targetIdOf, PROTOCOL_MESSAGE_EDIT };
