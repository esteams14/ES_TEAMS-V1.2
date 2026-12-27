'use strict';
/*
 * EXPERIMENTAL: WhatsApp "GenAI" rich responses. WhatsApp does not document or support this for third-party clients, and a
 * successful send says nothing about how the recipient's app draws it. So it is OFF until the owner turns it on, and the
 * variants below exist to find out which one (if any) renders natively on real devices: see .genai test
 */
const crypto = require('node:crypto');
const { rememberWAMessage } = require('./viewOnceMessageStore');

const VARIANTS = {
	a: 'AI metadata and rendering config',
	b: 'A, then replayed as an edit',
	c: 'B plus the <bot> stanza node',
	d: 'your original payload',
};
const DEFAULT_VARIANT = 'b';
// Taken from public Baileys forks; WhatsApp can change it at any time.
const RENDER_CONFIG = { bloksVersioningId: 'b95615ba78ad09529ba5e8540450c3d35292592ccff1aaf72016b43cac22838b', pixelDensity: 2 };
const MAX_TEXT = 4000;
const VIEWER = /\{\{viewer\}\}(.*?)\{\{\/viewer\}\}/g;
const plainText = (text) => String(text).replace(VIEWER, '$1');

/** viewer: true greets the reader by name; a text may also place {{viewer}}fallback{{/viewer}} itself. */
function buildGenAIContent(text, { viewer = false, variant = DEFAULT_VARIANT, quoted } = {}) {
	let body = String(text);
	if (viewer && !body.includes('{{viewer}}')) body = 'Hello {{viewer}}friend{{/viewer}}!\n\n' + body;
	const primitive = { __typename: 'GenAIMarkdownTextUXPrimitive', text: body };
	if (body.includes('{{viewer}}')) {
		primitive.inline_entities = [{ __typename: 'GenAITextInlineEntity', key: 'viewer', metadata: { __typename: 'GenAIClientResolvedValueItem', value_type: 'VIEWER_NAME' } }];
	}
	const responseId = crypto.randomUUID();
	const unified = { __typename: 'GenAIUnifiedResponse', response_id: responseId, sections: [{ __typename: 'GenAIUnifiedResponseSection', view_model: { __typename: 'GenAISingleLayoutViewModel', primitive } }] };
	const contextInfo = { isForwarded: true, forwardOrigin: 4 };
	if (quoted?.key?.id && quoted.message) {
		Object.assign(contextInfo, { stanzaId: quoted.key.id, participant: quoted.key.participant || quoted.key.remoteJid, quotedMessage: quoted.message });
	}
	const rich = { messageType: 1, unifiedResponse: { data: Buffer.from(JSON.stringify(unified)) }, contextInfo };
	if (variant === 'd') return { content: { botForwardedMessage: { message: { richResponseMessage: rich } } }, options: {}, replay: false };
	rich.submessages = [{ messageType: 2, messageText: plainText(body) }];
	Object.assign(contextInfo, { forwardingScore: 1, forwardedAiBotMessageInfo: { botJid: '867051314767696@bot' } });
	const content = {
		messageContextInfo: { messageSecret: crypto.randomBytes(32), botMetadata: { pluginMetadata: {}, botRenderingConfigMetadata: RENDER_CONFIG, botResponseId: responseId } },
		botForwardedMessage: { message: { richResponseMessage: rich } },
	};
	return { content, options: variant === 'c' ? { additionalNodes: [{ tag: 'bot', attrs: { biz_bot: '1' } }] } : {}, replay: variant !== 'a' };
}

/*
 * EXPERIMENTAL: an HTML "card" rendered the same way the GenAI variants are: a botForwardedMessage carrying a
 * richResponseMessage, then an edit replay. Whether any client actually renders arbitrary HTML this way is unverified;
 * WhatsApp may ignore trusted_sources entirely, or may only honor it for sources Meta itself recognizes.
 */
function buildHtmlCardContent(title, html, { trustedSource = 'nixel.dev' } = {}) {
	const responseId = Date.now().toString(36) + Math.random().toString(36).slice(2);
	const unified = {
		response_id: responseId,
		sections: [{
			view_model: {
				primitive: { __typename: 'GenAIaeacdsnwHtmlPrimitive', payload: String(html), trusted_sources: [trustedSource] },
				__typename: 'GenAISingleLayoutViewModel',
			},
		}],
	};
	const rich = {
		messageType: 1,
		submessages: [{ messageType: 2, messageText: String(title) }],
		unifiedResponse: { data: Buffer.from(JSON.stringify(unified)) },
		contextInfo: { forwardingScore: 1, isForwarded: true, forwardedAiBotMessageInfo: { botJid: '867051314767696@bot' }, forwardOrigin: 4 },
	};
	const content = {
		messageContextInfo: { deviceListMetadataVersion: 2, botMetadata: { messageDisclaimerText: '', botResponseId: responseId } },
		botForwardedMessage: { message: { richResponseMessage: rich } },
	};
	return content;
}

async function sendHtmlCard(sock, jid, title, html, options) {
	if (!jid || !String(html || '').trim()) throw new Error('A recipient and some HTML are needed.');
	const content = buildHtmlCardContent(title, html, options);
	const msgId = '3EB0' + crypto.randomBytes(18).toString('hex').toUpperCase();
	await sock.relayMessage(jid, content, { messageId: msgId });
	const editId = '3EB0' + crypto.randomBytes(18).toString('hex').toUpperCase();
	const edit = { botForwardedMessage: { message: { protocolMessage: { key: { remoteJid: jid, fromMe: true, id: msgId }, type: 14, editedMessage: content } } } };
	await sock.relayMessage(jid, edit, { messageId: editId }).catch((error) => console.warn('[htmlcard] edit replay failed:', error.message));
	return { key: { remoteJid: jid, fromMe: true, id: msgId } };
}

async function sendGenAIMessage(sock, jid, text, options = {}) {
	if (!jid || !String(text || '').trim()) throw new Error('A recipient and some text are needed.');
	const { content, options: relayOptions, replay } = buildGenAIContent(text, options);
	const id = await sock.relayMessage(jid, content, relayOptions);
	if (replay) {
		const edit = { botForwardedMessage: { message: { protocolMessage: { key: { remoteJid: jid, fromMe: true, id }, type: 14, editedMessage: content } } } };
		// The message is already delivered, so a refused replay must not trigger a second, plain copy.
		await sock.relayMessage(jid, edit, relayOptions).catch((error) => console.warn('[genai] edit replay failed:', error.message));
	}
	const key = { remoteJid: jid, id, fromMe: true };
	// Kept so a device that asks for a resend can be answered.
	if (sock.__viewOnceMessageStore) rememberWAMessage(sock.__viewOnceMessageStore, { key, message: content });
	return { key, message: content };
}

const settingsOf = (sock) => global.db?.settings?.[sock.decodeJid ? sock.decodeJid(sock.user?.id) : sock.user?.id] || {};

/** Only plain text replies: anything with buttons, media, mentions, links, cards, edits or reactions is left alone. */
function isPlainTextReply(jid, content, options) {
	if (!/@(s\.whatsapp\.net|lid|g\.us)$/.test(String(jid))) return false;
	if (!content || typeof content.text !== 'string' || !content.text.trim() || content.text.length > MAX_TEXT) return false;
	if (Object.keys(content).some((key) => !['text', 'contextInfo', 'mentions'].includes(key))) return false;
	if (content.mentions?.length || content.contextInfo?.mentionedJid?.length || content.contextInfo?.externalAdReply) return false;
	if (/https?:\/\//i.test(content.text)) return false;
	return !Object.keys(options || {}).some((key) => key !== 'quoted');
}

/** The one place bot text replies are converted. If the GenAI send throws, the ordinary message is sent. */
function installGenAI(sock) {
	if (sock.__genaiInstalled) return sock;
	const send = sock.sendMessage.bind(sock);
	sock.sendMessage = async (jid, content, options) => {
		const settings = settingsOf(sock);
		if (settings.genai && isPlainTextReply(jid, content, options)) {
			try {
				return await sendGenAIMessage(sock, jid, content.text, { variant: settings.genaiVariant, quoted: options?.quoted });
			} catch (error) {
				console.warn('[genai] send failed, using a normal message:', error.message);
			}
		}
		return send(jid, content, options);
	};
	sock.__genaiInstalled = true;
	return sock;
}

module.exports = { VARIANTS, buildGenAIContent, sendGenAIMessage, installGenAI, isPlainTextReply, buildHtmlCardContent, sendHtmlCard };
