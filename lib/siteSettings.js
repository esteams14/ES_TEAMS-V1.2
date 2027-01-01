'use strict';
/* Keeps this bot's anti switches and the website's Server Settings the same. */
const KEYS = { ANTI_LINK: 'antilink', ANTI_DELETE: 'antidelete', ANTI_EDIT: 'antiedit', ANTI_CALL: 'anticall', ANTI_BUG: 'antibug', ANTI_VV: 'antiviewonce', ANTI_BAN: 'antiban', ALWAYS_ONLINE: 'alwaysonline', AUTO_READ: 'autoread', AUTO_STATUS_VIEW: 'autostatusview', BUTTON_STYLE: 'buttonstyle', PREMIUM_STICKER: 'premsticker', AUTO_VOICE: 'autovoice' };
const ON_BY_DEFAULT = ['antibug', 'antiban'];

const apply = (settings, config) => {
	for (const [name, key] of Object.entries(KEYS)) if (config[name] != null) settings[key] = String(config[name]) === 'true';
	if (config.ANTI_CALL != null) settings.anticallvoice = settings.anticallvideo = settings.anticall;
};

const snapshot = (settings, groups = {}) => Object.fromEntries(Object.entries(KEYS).map(([name, key]) => {
	const fallback = key === 'antilink' ? Object.values(groups).some((g) => g?.antilink) : ON_BY_DEFAULT.includes(key);
	const value = key === 'anticall' ? (settings.anticallvoice ?? settings.anticall) && (settings.anticallvideo ?? settings.anticall) : (settings[key] ?? fallback);
	return [name, !!(value ?? fallback)];
}));

let timer;
async function start(getSettings, getGroups, { env = process.env, sm = require('./serverManagement'), every = 30000 } = {}) {
	const settings = getSettings();
	// The bot's saved data was lost (a restart without a database): take the website's saved copy.
	if (!settings.siteSynced) {
		try { apply(settings, (await sm.syncState({})).config || {}); settings.siteSynced = true; } catch {}
	}
	// A save made on the website since the last one applied here.
	if (env.SETTINGS_AT && settings.siteAppliedAt !== env.SETTINGS_AT) {
		apply(settings, env);
		settings.siteAppliedAt = env.SETTINGS_AT;
	}
	let sent = '';
	const report = async () => {
		if (!settings.siteSynced) return start(getSettings, getGroups, { env, sm, every });
		const state = snapshot(getSettings(), getGroups());
		state.SETTINGS_AT = String(env.SETTINGS_AT || '');
		if (JSON.stringify(state) === sent) return;
		try { await sm.syncState(state); sent = JSON.stringify(state); } catch {}
	};
	clearInterval(timer);
	timer = setInterval(report, every);
	timer.unref?.();
	await report();
}

module.exports = { apply, snapshot, start, stop: () => clearInterval(timer) };
