'use strict';
/*
 * Small icons beside button text, using WhatsApp's native buttons. Off until the owner turns it on with ".buttonstyle on".
 * ".buttonstyle preview" sends sample buttons with icons in any chat, so they can be checked on a real phone first.
 */
const meOf = (sock) => String(sock.user?.id || '').replace(/:\d+(?=@)/, '');
const isOn = (sock) => !!global.db?.settings?.[meOf(sock)]?.buttonstyle;

const iconFor = (name, text) => (name === 'cta_copy' ? 'DOCUMENT' : name === 'cta_url' ? 'PROMOTION' : /✅|⭐|review|confirm/i.test(text) ? 'REVIEW' : 'DEFAULT');

function native(button) {
	if (button.name) {
		let params = {};
		try { params = JSON.parse(button.buttonParamsJson || '{}'); } catch { return button; }
		if (!['quick_reply', 'cta_url', 'cta_copy', 'cta_call'].includes(button.name)) return button; // lists keep their own look
		return { name: button.name, buttonParamsJson: JSON.stringify({ icon: iconFor(button.name, params.display_text), ...params }) };
	}
	const name = button.type || 'quick_reply';
	const params = { display_text: button.text, icon: iconFor(name, button.text) };
	if (name === 'quick_reply') params.id = button.id;
	else if (name === 'cta_url') Object.assign(params, { url: button.url, merchant_url: button.url });
	else if (name === 'cta_copy') params.copy_code = button.copyText || button.copyCode || button.code;
	else if (name === 'cta_call') params.phone_number = button.phoneNumber;
	else return button;
	if (name === 'cta_copy' && !params.copy_code) return button;
	return { name, buttonParamsJson: JSON.stringify(params) };
}

/** The same message with icons, or unchanged when the style is off or the message has no buttons. */
function decorate(sock, content, { force = false } = {}) {
	if (!force && !isOn(sock)) return content;
	if (content?.replyButtons) {
		const { replyButtons, ...rest } = content;
		const { buttons, ...parts } = replyButtons;
		return { ...rest, interactive: { ...parts, nativeFlow: { buttons: buttons.map(native) } } };
	}
	const flow = content?.interactive?.nativeFlow;
	if (!flow?.buttons) return content;
	return { ...content, interactive: { ...content.interactive, nativeFlow: { ...flow, buttons: flow.buttons.map(native) } } };
}

/** Shows the bot's own buttons with icons, sent the same way as every other button message, whether the style is on or off. */
async function preview(sock, m) {
	const interactive = require('./interactive');
	const prefix = global.xprefix;
	const show = (content, fallback) => interactive.send(sock, m.chat, decorate(sock, content, { force: true }), { quoted: m }, () => m.reply(fallback), 'button style preview');
	const body = '*ES TEAMS BUTTON PREVIEW*\n\nThis is how the bot\'s buttons look with icons ON. If you see no difference, your WhatsApp is not showing the icons.';
	await show(interactive.replyButtonsContent({ body, footer: String(global.wm), buttons: [{ id: `${prefix}buttonstyle on`, text: '✅ TURN ON' }, { id: `${prefix}buttonstyle off`, text: '❌ TURN OFF' }, { id: `${prefix}menu list`, text: '📂 OPEN MENU' }] }), body + `\n\nButtons could not be shown here. Type ${prefix}buttonstyle on or off.`);
	const { ok } = interactive.splitLinkButtons([{ displayText: 'OPEN LINK', url: global.channelUrl || 'https://whatsapp.com' }]);
	if (ok.length) await show(interactive.linkButtonsContent({ body: '*Link button sample*', footer: String(global.wm), buttons: ok }), 'Link buttons could not be shown here.');
}

module.exports = { decorate, preview, isOn };
