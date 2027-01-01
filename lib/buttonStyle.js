'use strict';
/*
 * Small icons beside button text, using WhatsApp's native buttons. Off until the owner turns it on with ".buttonstyle on".
 * ".buttonstyle preview" posts three sample messages in any chat, so the icons can be checked on a real phone first.
 */
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
function decorate(sock, content) {
	if (!isOn(sock)) return content;
	if (content?.replyButtons) {
		const { replyButtons, ...rest } = content;
		const { buttons, ...parts } = replyButtons;
		return { ...rest, interactive: { ...parts, nativeFlow: { buttons: buttons.map(native) } } };
	}
	const flow = content?.interactive?.nativeFlow;
	if (!flow?.buttons) return content;
	return { ...content, interactive: { ...content.interactive, nativeFlow: { ...flow, buttons: flow.buttons.map(native) } } };
}

async function preview(sock, m, deps = {}) {
	const { proto, generateWAMessageFromContent } = deps.baileys || require('@whiskeysockets/baileys');
	const Interactive = proto.Message.InteractiveMessage;
	const from = m.chat;
	const prefix = global.xprefix;
	const send = async (label, buttons) => {
		const generated = generateWAMessageFromContent(from, { interactiveMessage: Interactive.create({
			header: Interactive.Header.create({ title: 'ES TEAMS TECH ' + label, subtitle: 'Custom button icon', hasMediaAttachment: false }),
			body: Interactive.Body.create({ text: label + ' ES TEAMS TECH\nCheck icon left of button text' }),
			footer: Interactive.Footer.create({ text: 'ES TEAMS V1.2' }),
			nativeFlowMessage: Interactive.NativeFlowMessage.create({ messageVersion: 1, buttons }),
		}) }, { userJid: sock.user.id });
		await sock.relayMessage(from, generated.message, { messageId: generated.key.id, additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { name: 'mixed' } }] }] }] });
	};
	const button = (name, params) => ({ name, buttonParamsJson: JSON.stringify(params) });
	const reply = (display_text, icon, extra) => button('quick_reply', { display_text, id: prefix + 'menu', icon, ...extra });
	await send('A', [reply('A Review Icon', 'REVIEW'), reply('A Default Icon', 'DEFAULT'), reply('A Promotion Icon', 'PROMOTION')]);
	await pause(deps.wait ?? 1200);
	await send('B', [button('cta_copy', { display_text: 'B Copy Review', copy_code: 'ES TEAMS TECH', icon: 'REVIEW' }), button('cta_copy', { display_text: 'B Copy Document', copy_code: 'ES TEAMS V1.2', icon: 'DOCUMENT' })]);
	await pause(deps.wait ?? 1200);
	const url = global.botImage;
	await send('C', [reply('C Custom Image', 'DEFAULT', { icon_url: url, button_icon: url, icon_image_url: url }), button('quick_reply', { display_text: 'C Icon Object', id: prefix + 'menu', icon: { url } })]);
}

module.exports = { decorate, preview, isOn };
