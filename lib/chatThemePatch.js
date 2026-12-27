'use strict';
/*
 * Baileys does not label chat theme messages, so one line is added to the function(s) that pick a message's media type.
 * Baileys 7.2.1+ uses getEncMediaType for chats and groups; older builds use getMediaType, so both are handled.
 * start.js applies this before the bot loads Baileys, so no extra restart is needed.
 */
const fs = require('node:fs');
const path = require('node:path');

const DECLARATION_RE = /(?:const\s+get(?:Enc)?MediaType\s*=\s*\(\s*(\w+)[^)]*\)\s*=>\s*\{|function\s+get(?:Enc)?MediaType\s*\(\s*(\w+)[^)]*\)\s*\{)/g;

const addBranch = (source) => source.replace(DECLARATION_RE, (whole, a, b) => `${whole}\nif (${a || b}?.protocolMessage?.type === 34) { return 'chat_theme'; }`);

/* Incognito Chat: answer an incoming message with a plain protocol ack instead of this linked device's delivery receipt.
 * The hook reads the live setting, so switching it on or off needs no restart. */
function patchIncognito(base) {
	try {
		const file = path.join(base, 'Socket/messages-recv.js');
		const source = fs.readFileSync(file, 'utf8');
		if (source.includes('__esIncognito')) return 'present';
		const next = source.replace(/answerDecrypted\(node, \(\) => sendReceipt\(/g,
			"answerDecrypted(node, () => (!msg.key.fromMe && node.attrs.category !== 'peer' && globalThis.__esIncognito?.()) ? sendMessageAck(node) : sendReceipt(");
		if (next === source) return 'failed: receipt call not found';
		fs.writeFileSync(file, next);
		return 'present';
	} catch (error) {
		return `failed: ${error.message}`;
	}
}

function patchChatTheme(root) {
	try {
		const base = root || path.dirname(require.resolve('@whiskeysockets/baileys'));
		const incognito = patchIncognito(base);
		if (incognito !== 'present') console.warn('Incognito receipt support:', incognito);
		const files = ['Socket/messages-send.js', 'Utils/messages.js', 'Utils/enc-media-type.js'].map((f) => path.join(base, f)).filter((f) => fs.existsSync(f));
		let present = false;
		let patched = false;
		for (const file of files) {
			const source = fs.readFileSync(file, 'utf8');
			if (source.includes("return 'chat_theme';")) { present = true; continue; }
			const next = addBranch(source);
			if (next !== source) { fs.writeFileSync(file, next); patched = true; }
		}
		// 'present' for both: this runs before Baileys is loaded, so a fresh patch is already in effect.
		return present || patched ? 'present' : 'failed: media type function not found';
	} catch (error) {
		return `failed: ${error.message}`;
	}
}

module.exports = { patchChatTheme, patchIncognito };
