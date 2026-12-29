'use strict';

function digits(value) {
	return String(value || '').split(':')[0].split('@')[0].replace(/\D/g, '');
}

function configuredOwnerNumbers() {
	const configured = Array.isArray(global.ownernumber) ? [...global.ownernumber] : [];
	if (global.creator) configured.push(global.creator);
	return [...new Set(configured.map(digits).filter((number) => number.length >= 7 && number.length <= 15))];
}

function isConfiguredOwner(message) {
	if (message?.fromMe && message?.key?.fromMe) return true;
	const candidates = [message?.sender, message?.key?.participant, message?.key?.participantAlt];
	const chat = String(message?.chat || message?.key?.remoteJid || '');
	if (chat && !chat.endsWith('@g.us') && !chat.endsWith('@newsletter')) candidates.push(chat);
	const senderNumbers = new Set(candidates.map(digits).filter(Boolean));
	return configuredOwnerNumbers().some((number) => senderNumbers.has(number));
}

function getConfiguredOwnerNumber() {
	return configuredOwnerNumbers()[0] || '';
}

module.exports = { isConfiguredOwner, getConfiguredOwnerNumber };
