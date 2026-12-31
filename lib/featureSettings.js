'use strict';
/*
 * Every setting the website can change live on this server. The website draws its panel from this list,
 * so a setting added here appears there without any website change.
 */
const guard = require('./guard');
const { normalizeChannelJid } = require('./channelStatus');

const flag = (key, label, path, extra = {}) => ({ key, label, type: 'boolean', path, ...extra });
const choice = (key, label, path) => ({ key, label, type: 'choice', options: guard.ACTIONS, path });
const number = (key, label, path, min, max) => ({ key, label, type: 'number', min, max, path });
const list = (key, label, path, kind) => ({ key, label, type: 'list', kind, path });

const OWNER = [
	flag('public', 'Public mode (everyone can use commands)', ['public'], { fallback: true, section: 'Bot' }),
	flag('incognitochat', 'Incognito Chat', ['incognitochat'], { section: 'Privacy' }),
	flag('anticallvoice', 'Reject voice calls', ['anticallvoice'], { section: 'Calls', inherit: 'anticall' }),
	flag('anticallvideo', 'Reject video calls', ['anticallvideo'], { section: 'Calls', inherit: 'anticall' }),
	flag('autostatusreact', 'Auto status react', ['autostatusreact'], { section: 'Status' }),
	flag('buttonIcons', 'Icons on buttons', ['buttonIcons'], { section: 'Bot' }),
	{ key: 'viewOnceCommand', label: 'View Once save command', type: 'command', path: ['viewOnceCommand'], fallback: 'vv', section: 'Bot' },
	{ key: 'channelJid', label: 'WhatsApp channel for channel posts (…@newsletter)', type: 'channel', path: ['channel', 'jid'], section: 'Channel', shared: true },
];

const GROUP = [
	...[['welcome', 'Welcome and goodbye messages'], ['setinfo', 'Announce group open/close changes'], ['antilink', 'Anti-link'], ['antigcstatus', 'Anti group-status'], ['antibadword', 'Anti-badword'], ['levelup', 'Leveling'], ['chatbot', 'Chatbot']]
		.map(([key, label]) => flag(key, label, [key], { section: 'Group features' })),
	number('slowmode', 'Slow mode (seconds, 0 = off)', ['guard', 'slowmode'], 0, 3600),
	flag('groupguard.on', 'Group Guard', ['guard', 'groupguard', 'on']),
	...Object.entries(guard.GUARD_PARTS).map(([k, label]) => flag('groupguard.' + k, label, ['guard', 'groupguard', k])),
	choice('groupguard.action', 'Group Guard action', ['guard', 'groupguard', 'action']),
	flag('antifloodpro.on', 'Antiflood Pro', ['guard', 'flood', 'on']),
	choice('antifloodpro.action', 'Antiflood action', ['guard', 'flood', 'action']),
	...Object.entries(guard.FLOOD_NUMBERS).map(([k, [min, max, , label]]) => number('antifloodpro.' + k, label, ['guard', 'flood', k], min, max)),
	flag('antiscam.on', 'Antiscam', ['guard', 'scam', 'on']),
	choice('antiscam.action', 'Antiscam action', ['guard', 'scam', 'action']),
	list('antiscam.trusted', 'Trusted link domains', ['guard', 'scam', 'trusted'], 'domain'),
	list('antiscam.blocked', 'Blocked link domains', ['guard', 'scam', 'blocked'], 'domain'),
	flag('antispam.on', 'Antispam', ['guard', 'spam', 'on']),
	choice('antispam.action', 'Antispam action', ['guard', 'spam', 'action']),
	flag('countrylock.on', 'Country Lock', ['guard', 'country', 'on']),
	list('countrylock.allow', 'Allowed countries (two-letter codes)', ['guard', 'country', 'allow'], 'country'),
	list('countrylock.deny', 'Denied countries (two-letter codes)', ['guard', 'country', 'deny'], 'country'),
	list('exempt', 'Trusted members (phone numbers)', ['guard', 'exempt'], 'phone'),
].map((f) => ({ section: ({ slowmode: 'Slow mode', groupguard: 'Group Guard', antifloodpro: 'Antiflood Pro', antiscam: 'Antiscam', antispam: 'Antispam', countrylock: 'Country Lock', exempt: 'Trusted members' })[f.key.split('.')[0]], ...f }));

const read = (entry, path) => path.reduce((node, part) => node?.[part], entry);
const write = (entry, path, value) => {
	let node = entry;
	for (const part of path.slice(0, -1)) node = node[part] = node[part] || {};
	node[path[path.length - 1]] = value;
};
const me = (sock) => sock.decodeJid(sock.user.id);
const ownerEntry = (sock) => (global.db.settings[me(sock)] = global.db.settings[me(sock)] || {});
const describe = (field, entry) => {
	const value = read(field.shared ? global.db.settings : entry, field.path) ?? (field.inherit ? entry[field.inherit] : undefined) ?? field.fallback ?? (field.type === 'boolean' ? false : field.type === 'list' ? [] : field.type === 'number' ? 0 : '');
	const { path, fallback, inherit, shared, ...shown } = field;
	return { ...shown, value: field.type === 'list' ? value.join(', ') : value };
};

async function get(sock, { group } = {}) {
	const groups = Object.values(await sock.groupFetchAllParticipating().catch(() => ({}))).map((g) => ({ id: g.id, name: String(g.subject || g.id).slice(0, 60) })).slice(0, 300);
	const owner = ownerEntry(sock);
	const result = { owner: OWNER.map((f) => describe(f, owner)), groups };
	if (group && groups.some((g) => g.id === group)) {
		// Defaults are read from a copy, so only looking never changes what is saved.
		const copy = JSON.parse(JSON.stringify(global.db.groups[group] || {}));
		const real = global.db.groups[group];
		global.db.groups[group] = copy;
		try { guard.guardOf(group); result.group = { id: group, fields: GROUP.map((f) => describe(f, copy)) }; }
		finally { if (real) global.db.groups[group] = real; else delete global.db.groups[group]; }
	}
	return result;
}

function clean(field, value, reserved) {
	const bad = () => new Error(`Invalid value for "${field.label}".`);
	if (field.type === 'boolean') { if (typeof value !== 'boolean') throw bad(); return value; }
	if (field.type === 'number') { const n = Number(value); if (!Number.isInteger(n) || n < field.min || n > field.max) throw bad(); return n; }
	if (field.type === 'choice') { if (!field.options.includes(value)) throw bad(); return value; }
	if (field.type === 'command') { const c = String(value).trim().toLowerCase(); if (!/^[a-z0-9_]{2,20}$/.test(c) || (c !== 'vv' && reserved(c))) throw bad(); return c; }
	if (field.type === 'channel') { const jid = normalizeChannelJid(value); if (!jid) throw bad(); return jid; }
	const items = [...new Set(String(value).split(/[\s,]+/).filter(Boolean))].slice(0, 100);
	return items.map((item) => {
		if (field.kind === 'phone') { const d = item.replace(/\D/g, ''); if (d.length < 7 || d.length > 15) throw bad(); return d; }
		if (field.kind === 'country') { const c = item.toUpperCase(); if (!guard.validCountry(c)) throw bad(); return c; }
		const host = guard.hosts(item)[0]?.host;
		if (!host) throw bad();
		return host;
	});
}

async function set(sock, { group, changes } = {}, { reserved = (c) => require('../ES_TEAMS-V1').isReservedViewOnceCommand(c) } = {}) {
	if (!Array.isArray(changes) || !changes.length || changes.length > 60) throw new Error('Nothing to change.');
	const fields = group ? GROUP : OWNER;
	if (group) {
		const groups = await sock.groupFetchAllParticipating();
		if (!groups[group]) throw new Error('This bot is not in that group.');
	}
	// Everything is checked before anything is changed.
	const checked = changes.map(({ key, value }) => {
		const field = fields.find((f) => f.key === key);
		if (!field) throw new Error('Unknown setting.');
		return [field, clean(field, value, reserved)];
	});
	const entry = group ? (global.db.groups[group] = global.db.groups[group] || {}) : ownerEntry(sock);
	if (group) guard.guardOf(group);
	for (const [field, value] of checked) {
		write(field.shared ? global.db.settings : entry, field.path, value);
		if (field.key === 'channelJid') global.channelJid = value;
		if (field.key === 'public') sock.public = value;
		if (field.key === 'incognitochat') sock.sendPresenceUpdate(value ? 'unavailable' : 'available').catch(() => {});
	}
	await global.saveBotSettings?.();
	return get(sock, { group });
}

module.exports = { get, set, OWNER, GROUP };
