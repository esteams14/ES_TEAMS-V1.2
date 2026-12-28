'use strict';
/* Applies the options saved in the website's Server Settings. An option never saved there is left alone. */
const KEYS = { ANTI_LINK: 'antilink', ANTI_DELETE: 'antidelete', ANTI_EDIT: 'antiedit', ANTI_BUG: 'antibug', ANTI_VV: 'antiviewonce', ANTI_BAN: 'antiban' };

module.exports = (settings, env = process.env) => {
	for (const [name, key] of Object.entries(KEYS)) if (env[name]) settings[key] = env[name] === 'true';
	return settings;
};
