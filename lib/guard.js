'use strict';
/*
 * Group protection: slow mode, Group Guard, Antiflood Pro, Antiscam, Antispam, Country Lock and the bot-level ban list.
 *
 * Every incoming group message is judged once (screen), so two protections never warn or act twice on the same message.
 * Settings live in global.db.groups[chat].guard and are saved with the bot's other settings; timers and counters stay in memory.
 */
const groupAdmin = require('./groupAdmin');
const interactive = require('./interactive');
const { isConfiguredOwner } = require('./ownerIdentity');

const INVITE = /chat\.whatsapp\.com\/[A-Za-z0-9]{10,}/i;
const ACTIONS = ['warn', 'delete', 'restrict', 'kick'];
const GUARD_PARTS = {
	links: 'Suspicious links', spam: 'Spam and repeats', flood: 'Message flooding', activity: 'Suspicious activity (join waves)',
	settings: 'Group setting changes', promos: 'Unwanted promotions', tags: 'Mass tagging',
};
const FLOOD_NUMBERS = { max: [3, 60, 8, 'Messages allowed per period'], seconds: [3, 120, 10, 'Period (seconds)'], repeat: [3, 20, 5, 'Same message limit (per minute)'], cooldown: [10, 3600, 60, 'Restriction time (seconds)'], strikes: [2, 10, 3, 'Offences before removal (kick action)'] };

const state = { slow: new Map(), flood: new Map(), repeats: new Map(), restricted: new Map(), notices: new Map(), strikes: new Map(), albums: new Map(), joins: new Map() };
let clock = () => Date.now();

const bare = (jid) => String(jid || '').replace(/:\d+(?=@)/, '');
const digits = (value) => String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const save = () => global.saveBotSettings?.();

function guardOf(chat) {
	global.db.groups[chat] = global.db.groups[chat] || {};
	const g = (global.db.groups[chat].guard = global.db.groups[chat].guard || {});
	g.slowmode = g.slowmode || 0;
	g.groupguard = { on: false, action: 'delete', ...g.groupguard };
	for (const part of Object.keys(GUARD_PARTS)) if (g.groupguard[part] === undefined) g.groupguard[part] = true;
	g.flood = { on: false, action: 'delete', ...Object.fromEntries(Object.entries(FLOOD_NUMBERS).map(([k, v]) => [k, v[2]])), ...g.flood };
	g.scam = { on: false, action: 'delete', trusted: [], blocked: [], ...g.scam };
	g.spam = { on: false, action: 'delete', ...g.spam };
	g.country = { on: false, allow: [], deny: [], ...g.country };
	g.exempt = g.exempt || [];
	return g;
}
const active = (g) => !!(g.slowmode || g.groupguard.on || g.flood.on || g.scam.on || g.spam.on);

// -------------------------------------------------------------------------------------------------- reading messages
function unwrap(message) {
	let node = message;
	for (let i = 0; node && i < 6; i++) {
		const inner = node.ephemeralMessage || node.viewOnceMessage || node.viewOnceMessageV2 || node.documentWithCaptionMessage || node.associatedChildMessage || node.groupMentionedMessage;
		if (!inner?.message) break;
		node = inner.message;
	}
	return node || {};
}

function read(msg) {
	const content = unwrap(msg.message);
	const type = Object.keys(content).find((k) => k !== 'messageContextInfo' && k !== 'senderKeyDistributionMessage') || '';
	const body = content[type] || {};
	const context = body.contextInfo || {};
	const text = String(content.conversation || body.text || body.caption || body.selectedDisplayText || body.name || '');
	const media = body.fileSha256 ? Buffer.from(body.fileSha256).toString('base64') : '';
	return { content, type, text, media, context, album: (msg.message?.messageContextInfo || content.messageContextInfo)?.messageAssociation?.parentMessageKey?.id };
}

// -------------------------------------------------------------------------------------------------------- detectors
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|xyz|top|click|info|live|icu|shop|site|online|link|ng|io|me|ly|gd|cc|tk|ml|ga|cf)(?:\/[^\s<>"']*)?/gi;
const hosts = (text) => (String(text).match(URL_RE) || []).map((raw) => {
	try { const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'http://' + raw); return { raw, host: url.hostname.toLowerCase().replace(/^www\./, ''), user: url.username }; } catch { return null; }
}).filter(Boolean);
const under = (host, domain) => host === domain || host.endsWith('.' + domain);
const BRANDS = { whatsapp: ['whatsapp.com', 'wa.me', 'whatsapp.net'], facebook: ['facebook.com', 'fb.com', 'fb.watch'], instagram: ['instagram.com'], paypal: ['paypal.com', 'paypal.me'], binance: ['binance.com', 'binance.org'], opay: ['opayweb.com', 'opay.com'], palmpay: ['palmpay.com'], telegram: ['telegram.org', 'telegram.me', 't.me'] };
const SHORTENERS = ['bit.ly', 'tinyurl.com', 'is.gd', 'cutt.ly', 'rb.gy', 't.ly', 'shorturl.at'];
const PHRASES = [
	/\b(send|share|forward)\b[^.\n]{0,30}\b(otp|verification code|6[- ]digit code|pin|seed phrase|recovery phrase)\b/i,
	/\b(you('ve| have)? won|claim (your|the) (prize|reward|gift|bonus)|free (data|airtime|giveaway))\b/i,
	/\b(double|triple) your (money|investment|bitcoin|crypto)\b|\bguaranteed (profit|returns)\b/i,
	/\b(verify|confirm|secure) your account\b[^\n]{0,60}\b(suspend|block|ban|expire)|\baccount (will be|has been) (suspended|blocked)\b/i,
];

// A link is only called a scam when several signs agree; an unfamiliar link alone never is.
function scamCheck(text, scam = {}) {
	const links = hosts(text).filter((l) => !(scam.trusted || []).some((d) => under(l.host, d)));
	if (links.some((l) => (scam.blocked || []).some((d) => under(l.host, d)))) return 'a link this group has blocked';
	const phrases = PHRASES.filter((p) => p.test(text)).length;
	let worst = 0;
	for (const l of links) {
		let score = 0;
		if (l.user) score += 3;
		if (/^\d{1,3}(\.\d{1,3}){3}$/.test(l.host)) score += 2;
		if (l.host.split('.').some((label) => label.startsWith('xn--'))) score += 2;
		if (Object.entries(BRANDS).some(([brand, real]) => l.host.includes(brand) && !real.some((d) => under(l.host, d)))) score += 3;
		if (SHORTENERS.includes(l.host)) score += 1;
		if (/\.(xyz|top|click|icu|tk|ml|ga|cf)$/.test(l.host)) score += 1;
		worst = Math.max(worst, score);
	}
	if (worst >= 3) return 'a likely phishing link';
	if (worst + phrases * 2 >= 3) return 'a likely scam message';
	return /\b(send|share|forward)\b[^.\n]{0,30}\b(otp|verification code|seed phrase|recovery phrase)\b/i.test(text) ? 'a request for a security code' : '';
}

const PROMO = [/\b(buy now|order now|dm me|inbox me|for sale|promo|discount|cheap price|we sell|i sell|available for|earn \$?\d+|invest(ment)? (now|plan))\b/i, /\b(join (my|our)|follow (my|our)|subscribe)\b/i, /(\+?\d[\d\s-]{9,}\d)/, /whatsapp\.com\/channel\/|t\.me\/|chat\.whatsapp\.com\//i];
const isPromo = (text) => PROMO.filter((p) => p.test(text)).length >= 2 || /whatsapp\.com\/channel\//i.test(text);

function recent(map, key, windowMs, value) {
	const now = clock();
	const list = (map.get(key) || []).filter((e) => now - e.at < windowMs);
	list.push({ at: now, value });
	map.set(key, list.slice(-80));
	return list;
}

/** The single verdict for one message: { rule, reason, action } or null. Order: scam, flood, spam, tagging. */
function judge(chat, sender, info, g) {
	const who = chat + '|' + sender;
	const guard = g.groupguard.on ? g.groupguard : {};
	const hit = (rule, reason, action) => ({ rule, reason, action });
	if (g.scam.on || guard.links) {
		const reason = scamCheck(info.text, g.scam);
		if (reason) return hit('ANTISCAM', reason, g.scam.on ? g.scam.action : guard.action);
	}
	const normal = info.text.toLowerCase().replace(/\s+/g, ' ').trim();
	if (g.flood.on || guard.flood) {
		const f = g.flood;
		const burst = recent(state.flood, who, f.seconds * 1000).length > f.max;
		// Short everyday replies ("ok", "lol") are not counted as repeats.
		const same = normal.length > 5 && recent(state.repeats, who + '|flood', 60000, normal).filter((e) => e.value === normal).length >= f.repeat;
		if (burst || same) return hit('ANTIFLOOD', burst ? 'sending messages too fast' : 'repeating the same message', f.on ? f.action : guard.action);
	}
	if (g.spam.on || guard.spam || guard.promos) {
		const action = g.spam.on ? g.spam.action : guard.action;
		if (g.spam.on || guard.spam) {
			const key = info.media || (normal.length > 12 ? normal : '');
			if (key && recent(state.repeats, who + '|spam', 10 * 60000, key).filter((e) => e.value === key).length >= 3) return hit('ANTISPAM', info.media ? 'repeating the same sticker or media' : 'repeated messages', action);
			if (Number(info.context.forwardingScore) >= 127 && hosts(info.text).length) return hit('ANTISPAM', 'a mass-forwarded link', action);
		}
		if ((g.spam.on || guard.promos) && isPromo(info.text) && !(g.scam.trusted || []).some((d) => info.text.toLowerCase().includes(d))) return hit('ANTISPAM', 'unwanted advertising', action);
	}
	const tagged = info.context.mentionedJid?.length || 0;
	if (guard.tags && (tagged >= 10 || info.context.nonJidMentions || info.context.groupMentions?.length)) return hit('GROUPGUARD', 'mass tagging', guard.action);
	return null;
}

// ----------------------------------------------------------------------------------------------------- enforcement
const adminCache = new Map();
async function metadata(sock, chat, fresh) {
	const hit = adminCache.get(chat);
	if (!fresh && hit && clock() - hit.at < 30000) return hit.data;
	const data = await sock.groupMetadata(chat);
	adminCache.set(chat, { at: clock(), data });
	return data;
}

async function notify(sock, chat, sender, rule, text, admins = []) {
	const key = chat + '|' + sender + '|' + rule;
	if (clock() - (state.notices.get(key) || 0) < 30000) return;
	state.notices.set(key, clock());
	const mentions = [sender, ...admins].filter((j) => String(j).includes('@'));
	const tagAdmins = admins.length ? '\n\nAdmins: ' + admins.map((a) => '@' + digits(a)).join(' ') : '';
	await sock.sendMessage(chat, { text: `*ES TEAMS V1.2 ${rule}*\n\n@${digits(sender)} ${text}${tagAdmins}`, mentions }).catch(() => {});
}

async function enforce(sock, msg, chat, sender, group, verdict, g) {
	const botAdmin = groupAdmin.isBotAdmin(sock, group);
	const admins = verdict.rule === 'ANTISCAM' ? group.participants.filter((p) => p.admin).map((p) => p.id).slice(0, 8) : [];
	if (verdict.action === 'warn' || !botAdmin) {
		await notify(sock, chat, sender, verdict.rule, `please stop: ${verdict.reason}.`, admins);
		return false;
	}
	await sock.sendMessage(chat, { delete: msg.key }).catch((e) => console.warn('[guard] delete failed:', e.message));
	const who = chat + '|' + sender;
	let outcome = `your message was removed: ${verdict.reason}.`;
	if (verdict.action === 'restrict') {
		state.restricted.set(who, clock() + g.flood.cooldown * 1000);
		outcome += ` Your messages will be removed for ${g.flood.cooldown} seconds.`;
	}
	if (verdict.action === 'kick') {
		// One burst is one offence: strikes are counted at most every 30 seconds.
		const strike = state.strikes.get(who) || { count: 0, at: 0 };
		if (clock() - strike.at > 30000) Object.assign(strike, { count: clock() - strike.at > 3600000 ? 1 : strike.count + 1, at: clock() });
		state.strikes.set(who, strike);
		if (strike.count >= g.flood.strikes) {
			await sock.groupParticipantsUpdate(chat, [sender], 'remove').catch((e) => console.warn('[guard] remove failed:', e.message));
			state.strikes.delete(who);
			outcome = `was removed after repeated offences: ${verdict.reason}.`;
		} else outcome += ` Offence ${strike.count} of ${g.flood.strikes}.`;
	}
	await notify(sock, chat, sender, verdict.rule, outcome, admins);
	return true;
}

/** Returns true when the message was removed and must not run any command. */
async function screenOne(sock, msg) {
	const chat = msg.key?.remoteJid;
	if (!chat?.endsWith('@g.us') || msg.key.fromMe || !msg.message || !global.db?.groups?.[chat]?.guard) return false;
	const g = guardOf(chat);
	if (!active(g)) return false;
	const info = read(msg);
	if (!info.type || ['reactionMessage', 'protocolMessage', 'pollUpdateMessage', 'encReactionMessage', 'keepInChatMessage', 'pinInChatMessage'].includes(info.type)) return false;
	const sender = bare(msg.key.participant || msg.key.participantAlt);
	if (!sender) return false;
	const ids = [msg.key.participant, msg.key.participantAlt].filter(Boolean);
	if (ids.some((id) => g.exempt.includes(digits(id))) || global.db.groups[chat].mutedUsers?.[sender]) return false;
	if (isConfiguredOwner({ sender, key: msg.key, chat, isGroup: true, fromMe: false })) return false;
	// Group invite links stay with the existing Anti-link, so they are never handled twice.
	if (global.db.groups[chat].antilink && INVITE.test(info.text)) return false;
	let group;
	try { group = await metadata(sock, chat); } catch { return false; }
	if (groupAdmin.isAdmin(group, ids)) return false;
	const who = chat + '|' + sender;
	const remove = async () => { if (groupAdmin.isBotAdmin(sock, group)) await sock.sendMessage(chat, { delete: msg.key }).catch(() => {}); return groupAdmin.isBotAdmin(sock, group); };
	// The photos of one album count as one message and share its fate.
	if (info.album && state.albums.has(chat + '|' + info.album)) return state.albums.get(chat + '|' + info.album) ? remove() : false;
	const album = (blocked) => {
		if (info.type === 'albumMessage') state.albums.set(chat + '|' + msg.key.id, blocked);
		if (state.albums.size > 500) state.albums.delete(state.albums.keys().next().value);
		return blocked;
	};
	if ((state.restricted.get(who) || 0) > clock()) return album(await remove());
	if (g.slowmode) {
		const wait = Math.ceil(((state.slow.get(who) || -Infinity) + g.slowmode * 1000 - clock()) / 1000);
		if (wait > 0) {
			const removed = await remove();
			await notify(sock, chat, sender, 'SLOWMODE', `slow mode is on. Wait ${wait} more second${wait === 1 ? '' : 's'} before your next message.`);
			return album(removed);
		}
		state.slow.set(who, clock());
	}
	const verdict = judge(chat, sender, info, g);
	return album(verdict ? await enforce(sock, msg, chat, sender, group, verdict, g) : false);
}

/** Judges the messages in order and returns the upsert without the removed ones. A failure never blocks messages. */
async function screen(sock, upsert) {
	if (upsert?.type !== 'notify') return upsert;
	const kept = [];
	for (const msg of upsert.messages) {
		let removed = false;
		try { removed = await screenOne(sock, msg); } catch (error) { console.warn('[guard]', error.message); }
		if (!removed) kept.push(msg);
	}
	return { ...upsert, messages: kept };
}

// ------------------------------------------------------------------------------------------- joins, changes, countries
let phoneLibrary;
const phones = () => phoneLibrary || (phoneLibrary = require('awesome-phonenumber'));
const regionOf = (number) => { try { return new (phones())('+' + number).getRegionCode() || ''; } catch { return ''; } };
const validCountry = (code) => /^[A-Z]{2}$/.test(code) && phones().getSupportedRegionCodes().includes(code);
const countryAllowed = (rules, region) => !region || (!rules.deny.includes(region) && (!rules.allow.length || rules.allow.includes(region)));

async function onParticipants(sock, { id, participants = [], action, author }) {
	try {
		if (!global.db?.groups?.[id]?.guard) return;
		adminCache.delete(id);
		const g = guardOf(id);
		if (action === 'add' && g.country.on) {
			const group = await metadata(sock, id, true);
			if (groupAdmin.isBotAdmin(sock, group)) {
				for (const p of participants) {
					const jid = typeof p === 'string' ? p : p.id;
					const known = groupAdmin.findParticipant(group, [jid]);
					const phone = [p?.phoneNumber, known?.phoneNumber, jid].find((v) => String(v || '').endsWith('@s.whatsapp.net'));
					// A member whose number WhatsApp does not share is left alone rather than guessed.
					if (!phone || groupAdmin.botIds(sock).some((b) => digits(b) === digits(phone)) || g.exempt.includes(digits(phone))) continue;
					const region = regionOf(digits(phone));
					if (countryAllowed(g.country, region)) continue;
					await sock.groupParticipantsUpdate(id, [jid], 'remove');
					await notify(sock, id, jid, 'COUNTRYLOCK', `was removed: numbers registered in ${region} are not allowed in this group.`);
				}
			}
		}
		if (!g.groupguard.on) return;
		if (action === 'add' && g.groupguard.activity) {
			const joins = recent(state.joins, id, 60000, participants.length).reduce((sum, e) => sum + e.value, 0);
			if (joins >= 5) await notify(sock, id, 'group', 'GROUPGUARD', `⚠️ ${joins} members joined within a minute. Admins, please check.`);
		}
		if ((action === 'promote' || action === 'demote') && g.groupguard.settings) {
			const names = participants.map((p) => '@' + digits(typeof p === 'string' ? p : p.phoneNumber || p.id)).join(' ');
			await sock.sendMessage(id, { text: `*ES TEAMS V1.2 GROUPGUARD*\n\n${names} ${action}d${author ? ' by @' + digits(author) : ''}.`, mentions: [...participants.map((p) => (typeof p === 'string' ? p : p.id)), author].filter(Boolean) });
		}
	} catch (error) {
		console.warn('[guard] participants:', error.message);
	}
}

async function onGroupUpdate(sock, updates = []) {
	for (const u of updates) {
		try {
			if (!u.id || !global.db?.groups?.[u.id]?.guard) continue;
			const g = guardOf(u.id);
			const changed = [['subject', 'name'], ['desc', 'description'], ['announce', 'who can send messages'], ['restrict', 'who can edit group info']].filter(([k]) => u[k] !== undefined).map(([, label]) => label);
			if (g.groupguard.on && g.groupguard.settings && changed.length) await sock.sendMessage(u.id, { text: `*ES TEAMS V1.2 GROUPGUARD*\n\nGroup setting changed: ${changed.join(', ')}${u.author ? ' by @' + digits(u.author) : ''}.`, mentions: u.author ? [u.author] : [] });
		} catch (error) {
			console.warn('[guard] group update:', error.message);
		}
	}
}

// --------------------------------------------------------------------------------------------------- bot-level bans
const bans = () => ((global.db.settings.botBans = global.db.settings.botBans || {}), global.db.settings.botBans);
const banLog = () => ((global.db.settings.botBanLog = global.db.settings.botBanLog || { entries: [] }), global.db.settings.botBanLog.entries);
const isBanned = (m) => {
	const list = global.db?.settings?.botBans;
	return !!list && !isConfiguredOwner(m) && [m.sender, m.key?.participant, m.key?.participantAlt, m.isGroup ? '' : m.key?.remoteJidAlt].some((id) => digits(id) && list[digits(id)]);
};

// --------------------------------------------------------------------------------------------------------- commands
function createCommands({ card, buttons } = {}) {
	const px = () => global.xprefix;
	const argsOf = (m) => m.args.filter(Boolean).map(String);
	const requireOwner = (m) => { if (!isConfiguredOwner(m)) throw new Error('Only the bot account owner can use this command.'); };
	async function requireAdmin(sock, m, needBot = true) {
		if (!m.isGroup) throw new Error('This command can only be used in a group.');
		const group = await metadata(sock, m.chat, true);
		if (!m.key?.fromMe && !isConfiguredOwner(m) && !groupAdmin.isAdmin(group, groupAdmin.senderIds(sock, m))) throw new Error('This command is for group admins only.');
		if (needBot && !groupAdmin.isBotAdmin(sock, group)) throw new Error('I need to be an admin in this group to do that.');
	}
	const onOff = (value) => (value ? '🟢 ON' : '🔴 OFF');

	async function menu(sock, m, title, rows, lines, buttonText = 'OPEN SETTINGS') {
		const body = card(title, [], lines);
		const content = interactive.listContent({ body, footer: String(global.wm), buttonText, sections: [{ title: 'ES TEAMS TECH', rows: rows.slice(0, 10) }] });
		await interactive.send(sock, m.chat, content, { quoted: m }, () => m.reply(body + '\n\n' + rows.map((r) => r.title + ': ' + r.id).join('\n')), 'guard settings');
	}
	async function confirm(sock, m, title, on, command, extra = '') {
		const body = card(title, [['Status', onOff(on)]], extra);
		const next = on ? 'off' : 'on';
		const content = interactive.replyButtonsContent({ body, footer: String(global.wm), buttons: [{ id: `${px()}${command} ${next}`, text: (on ? '❌' : '✅') + ' TURN ' + next.toUpperCase() }, { id: `${px()}${command} settings`, text: '⚙️ SETTINGS' }] });
		await interactive.send(sock, m.chat, content, { quoted: m }, () => m.reply(body), 'guard switch');
	}

	/* ".<command> exempt add|remove|list [number]" - one trusted list per group, shared by all protections. */
	async function exempt(m, g, args) {
		const [, op, value] = args;
		const target = digits(value || m.quoted?.sender || m.mentionedJid?.[0]);
		if (op === 'add' || op === 'remove') {
			if (target.length < 7) throw new Error('Add a number, or reply to the person.');
			g.exempt = g.exempt.filter((n) => n !== target);
			if (op === 'add') g.exempt = [...g.exempt, target].slice(-100);
			await save();
		}
		return m.reply(card('TRUSTED MEMBERS', [], g.exempt.join('\n') || 'None yet. Group admins are always exempt.'));
	}

	const protection = (command, key, title) => async (sock, m) => {
		const args = argsOf(m);
		const sub = (args[0] || '').toLowerCase();
		await requireAdmin(sock, m, sub !== 'status');
		const g = guardOf(m.chat);
		const c = g[key];
		if (sub === 'on' || sub === 'off') { c.on = sub === 'on'; await save(); return confirm(sock, m, title, c.on, command); }
		if (sub === 'exempt' || sub === 'trust') return exempt(m, g, args);
		if (sub === 'action') {
			if (!ACTIONS.includes(args[1])) throw new Error(`Usage: ${px()}${command} action ${ACTIONS.join('|')}`);
			c.action = args[1];
			await save();
			return m.reply(card(title, [['Action', c.action]]));
		}
		if (key === 'flood' && sub === 'set') {
			const [min, max] = FLOOD_NUMBERS[args[1]] || [];
			const value = Number(args[2]);
			if (!min || !Number.isInteger(value) || value < min || value > max) throw new Error(`Usage: ${px()}${command} set ${Object.entries(FLOOD_NUMBERS).map(([k, v]) => `${k} <${v[0]}-${v[1]}>`).join(' | ')}`);
			c[args[1]] = value;
			await save();
			return m.reply(card(title, [[FLOOD_NUMBERS[args[1]][3], String(value)]]));
		}
		if (key === 'scam' && (sub === 'whitelist' || sub === 'block')) {
			const list = sub === 'whitelist' ? 'trusted' : 'blocked';
			const [, op, raw] = args;
			if (op === 'add' || op === 'remove') {
				const host = hosts(raw || '')[0]?.host;
				if (!host) throw new Error(`Usage: ${px()}${command} ${sub} add example.com`);
				c[list] = c[list].filter((d) => d !== host);
				if (op === 'add') c[list] = [...c[list], host].slice(-100);
				await save();
			}
			return m.reply(card(sub === 'whitelist' ? 'TRUSTED LINKS' : 'BLOCKED LINKS', [], c[list].join('\n') || 'None.'));
		}
		const rows = [{ id: `${px()}${command} ${c.on ? 'off' : 'on'}`, title: (c.on ? '🟢 ' : '🔴 ') + title, description: c.on ? 'Tap to turn off' : 'Tap to turn on' },
			...ACTIONS.map((a) => ({ id: `${px()}${command} action ${a}`, title: (c.action === a ? '✅ ' : '') + 'Action: ' + a, description: { warn: 'Warn only', delete: 'Delete the message', restrict: 'Delete and pause the sender', kick: 'Delete, then remove repeat offenders' }[a] })),
			{ id: `${px()}${command} exempt list`, title: 'Trusted members', description: `${px()}${command} exempt add <number>` }];
		const help = key === 'flood' ? `More than ${c.max} messages in ${c.seconds}s, or ${c.repeat} identical in a minute.\nChange: ${px()}${command} set max|seconds|repeat|cooldown|strikes <number>`
			: key === 'scam' ? `${px()}${command} whitelist add <domain>\n${px()}${command} block add <domain>` : `Repeats, repeated stickers or media, and advertising.`;
		return menu(sock, m, title, rows, `Status: ${onOff(c.on)}\nAction: ${c.action}\n\n${help}`);
	};

	async function slowmode(sock, m) {
		const value = (argsOf(m)[0] || '').toLowerCase();
		await requireAdmin(sock, m, !!value && value !== 'off');
		const g = guardOf(m.chat);
		if (value) {
			const seconds = value === 'off' ? 0 : Number(value);
			if (!Number.isInteger(seconds) || (value !== 'off' && (seconds < 1 || seconds > 3600))) throw new Error(`Usage: ${px()}slowmode <1-3600> or ${px()}slowmode off`);
			g.slowmode = seconds;
			await save();
		}
		const content = interactive.replyButtonsContent({ body: card('SLOW MODE', [['Delay', g.slowmode ? g.slowmode + ' seconds' : 'Off']]), footer: String(global.wm), buttons: [{ id: `${px()}slowmode ${g.slowmode ? 'off' : '10'}`, text: g.slowmode ? '❌ TURN OFF' : '✅ 10 SECONDS' }, { id: `${px()}slowmode 30`, text: '⏱️ 30 SECONDS' }] });
		await interactive.send(sock, m.chat, content, { quoted: m }, () => m.reply(card('SLOW MODE', [['Delay', g.slowmode ? g.slowmode + ' seconds' : 'Off']])), 'slowmode');
	}

	async function groupguard(sock, m) {
		const [sub = 'status', part, value] = argsOf(m).map((a) => a.toLowerCase());
		await requireAdmin(sock, m, sub !== 'status');
		const g = guardOf(m.chat);
		const c = g.groupguard;
		if (sub === 'on' || sub === 'off') { c.on = sub === 'on'; await save(); return confirm(sock, m, 'GROUP GUARD', c.on, 'groupguard'); }
		if (GUARD_PARTS[sub] && (part === 'on' || part === 'off')) { c[sub] = part === 'on'; await save(); }
		else if (sub === 'action' && ACTIONS.includes(part)) { c.action = part; await save(); }
		else if (sub === 'exempt') return exempt(m, g, ['exempt', part, value]);
		else if (!['status', 'settings'].includes(sub)) throw new Error(`Usage: ${px()}groupguard on|off|status|settings, or ${px()}groupguard <${Object.keys(GUARD_PARTS).join('|')}> on|off`);
		const lines = `Group Guard: ${onOff(c.on)}\nAction: ${c.action}\n` + Object.entries(GUARD_PARTS).map(([k, label]) => `${c[k] ? '🟢' : '🔴'} ${label}`).join('\n');
		const rows = [{ id: `${px()}groupguard ${c.on ? 'off' : 'on'}`, title: (c.on ? '🟢 ' : '🔴 ') + 'Group Guard', description: 'Main switch' },
			...Object.entries(GUARD_PARTS).map(([k, label]) => ({ id: `${px()}groupguard ${k} ${c[k] ? 'off' : 'on'}`, title: ((c[k] ? '🟢 ' : '🔴 ') + label).slice(0, 24), description: c[k] ? 'Tap to turn off' : 'Tap to turn on' }))];
		return menu(sock, m, 'GROUP GUARD', rows, lines);
	}

	async function countrylock(sock, m) {
		const [sub = 'list', raw] = argsOf(m);
		const op = sub.toLowerCase();
		await requireAdmin(sock, m, op !== 'list');
		const g = guardOf(m.chat);
		const c = g.country;
		if (op === 'on') {
			if (!c.allow.length && !c.deny.length) throw new Error(`Add a country first: ${px()}countrylock allow NG`);
			c.on = true;
		} else if (op === 'off') c.on = false;
		else if (op === 'reset') Object.assign(c, { on: false, allow: [], deny: [] });
		else if (op === 'allow' || op === 'deny') {
			const code = String(raw || '').toUpperCase();
			if (!validCountry(code)) throw new Error(`Use a two-letter country code, e.g. ${px()}countrylock ${op} NG`);
			c.allow = c.allow.filter((x) => x !== code);
			c.deny = c.deny.filter((x) => x !== code);
			c[op] = [...c[op], code];
		} else if (op !== 'list') throw new Error(`Usage: ${px()}countrylock on|off|allow <CC>|deny <CC>|list|reset`);
		if (op !== 'list') await save();
		return m.reply(card('COUNTRY LOCK', [['Status', onOff(c.on)], ['Allowed', c.allow.join(', ') || 'Any'], ['Denied', c.deny.join(', ') || 'None']], 'Checks the country code of new members\' phone numbers, not where they are. Members whose number is hidden are not removed.'));
	}

	async function banuser(sock, m) {
		requireOwner(m);
		const args = argsOf(m);
		const fromReply = digits(m.quoted?.sender || m.mentionedJid?.[0]);
		const typed = /^\+?\d{7,15}$/.test(args[0] || '') ? digits(args[0]) : '';
		const number = typed || (/^@?\d+$/.test(args[0] || '') ? '' : fromReply);
		if (number.length < 7 || number.length > 15) throw new Error(`Usage: ${px()}banuser 234XXXXXXXXXX [reason]`);
		if (number.startsWith('0')) throw new Error('Include the country code, without a leading 0.');
		if (groupAdmin.botIds(sock).some((b) => digits(b) === number) || isConfiguredOwner({ sender: number + '@s.whatsapp.net', key: {} })) throw new Error('The bot owner cannot be banned.');
		const reason = args.slice(typed ? 1 : 0).join(' ').slice(0, 200) || 'No reason given';
		bans()[number] = { reason, at: clock(), by: digits(m.sender) };
		banLog().push({ action: 'ban', number, reason, by: digits(m.sender), at: clock() });
		banLog().splice(0, Math.max(0, banLog().length - 200));
		await save();
		return m.reply(card('BOT BAN', [['Number', number], ['Reason', reason]], 'They can no longer use this bot\'s commands. This does not ban them from WhatsApp.'));
	}
	async function unbanuser(sock, m) {
		requireOwner(m);
		const number = digits(argsOf(m)[0] || m.quoted?.sender);
		if (!bans()[number]) throw new Error('That number is not banned from this bot.');
		delete bans()[number];
		banLog().push({ action: 'unban', number, by: digits(m.sender), at: clock() });
		await save();
		return m.reply(card('BOT UNBAN', [['Number', number]], 'They can use bot commands again.'));
	}
	async function banlist(sock, m) {
		requireOwner(m);
		const list = Object.entries(bans()).map(([n, b], i) => `${i + 1}. ${n} - ${b.reason} (${new Date(b.at).toISOString().slice(0, 10)})`);
		const log = banLog().slice(-5).map((e) => `${new Date(e.at).toISOString().slice(0, 10)} ${e.action} ${e.number} by ${e.by}`);
		// Sent to the owner's own chat so numbers and reasons are not shown to a group.
		const me = bare(sock.user.id);
		await sock.sendMessage(me, { text: card('BOT BAN LIST', [['Banned', String(list.length)]], (list.join('\n') || 'Nobody is banned.') + (log.length ? '\n\nRecent activity:\n' + log.join('\n') : '')) });
		if (m.chat !== me) await m.reply('The ban list was sent to your own chat.');
	}

	return {
		slowmode, groupguard, countrylock, banuser, unbanuser, banlist,
		antifloodpro: protection('antifloodpro', 'flood', 'ANTIFLOOD PRO'),
		antiscam: protection('antiscam', 'scam', 'ANTISCAM'),
		antispam: protection('antispam', 'spam', 'ANTISPAM'),
	};
}

module.exports = {
	screen, onParticipants, onGroupUpdate, isBanned, createCommands, guardOf, scamCheck, hosts, validCountry, countryAllowed, ACTIONS, GUARD_PARTS, FLOOD_NUMBERS,
	_test: { state, setClock: (fn) => { clock = fn; adminCache.clear(); }, setPhoneLibrary: (lib) => { phoneLibrary = lib; } },
};
