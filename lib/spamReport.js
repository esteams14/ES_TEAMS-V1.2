'use strict';

let sequence = 0;
const nextId = (sock) => (typeof sock?.generateMessageTag === 'function' ? sock.generateMessageTag() : `${Date.now()}-${++sequence}`);

/** The spam_list IQ used by WhatsApp Web's individual "report" flow. */
function buildSpamReportStanza({ jid, id, spamFlow = 'overflow_menu_report' }) {
        return {
                tag: 'iq',
                attrs: { id: id || `${Date.now()}-${++sequence}`, type: 'set', to: 's.whatsapp.net', xmlns: 'spam' },
                content: [{
                        tag: 'spam_list',
                        attrs: { jid, spam_flow: spamFlow },
                        content: [],
                }],
        };
}

/** Sends one report for a number. Does not block; waban performs the block cycles separately. */
async function reportTarget(sock, jid, options = {}) {
        if (!sock || typeof sock.query !== 'function') throw new Error('This WhatsApp session cannot send a spam report.');
        const result = await sock.query(buildSpamReportStanza({ jid, id: nextId(sock), spamFlow: options.spamFlow }));
        const report = (result?.content || []).find((node) => node?.tag === 'report');
        return { reportId: report?.attrs?.id };
}

module.exports = { buildSpamReportStanza, reportTarget };
