const MAX_MESSAGES_PER_CHAT = 100;

function makeInMemoryStore() {
	const contacts = {};
	const messages = new Map();

	function upsertContact(contact) {
		if (!contact || !contact.id) return;
		contacts[contact.id] = { ...contacts[contact.id], ...contact };
	}

	function cacheMessage(msg) {
		if (!msg?.key?.remoteJid || !msg.key.id) return;
		// A direct chat can be addressed by phone JID or LID. Index both so a later
		// lookup by the number used in a command still finds the conversation.
		const jids = new Set([msg.key.remoteJid, msg.key.remoteJidAlt].filter(Boolean));
		for (const jid of jids) {
			let chatMessages = messages.get(jid);
			if (!chatMessages) {
				chatMessages = new Map();
				messages.set(jid, chatMessages);
			}
			chatMessages.set(msg.key.id, msg);
			if (chatMessages.size > MAX_MESSAGES_PER_CHAT) {
				const oldestKey = chatMessages.keys().next().value;
				chatMessages.delete(oldestKey);
			}
		}
	}

	function bind(ev) {
		ev.on('contacts.upsert', (updates) => updates.forEach(upsertContact));
		ev.on('contacts.update', (updates) => updates.forEach(upsertContact));
		ev.on('groups.upsert', (updates) => updates.forEach((g) => upsertContact({ id: g.id, name: g.subject, subject: g.subject })));
		ev.on('groups.update', (updates) => updates.forEach((g) => upsertContact({ id: g.id, name: g.subject, subject: g.subject })));
		ev.on('messages.upsert', ({ messages: msgs }) => msgs.forEach(cacheMessage));
	}

	function loadMessage(jid, id) {
		return messages.get(jid)?.get(id);
	}

	return { contacts, bind, loadMessage };
}

module.exports = { makeInMemoryStore };
