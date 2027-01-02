const test = require('node:test');
const assert = require('node:assert/strict');
const { patchSendMessage, patchRelayMessage, channelInfo } = require('../lib/channelBadge');

test.afterEach(() => { delete global.channelJid; delete global.channelName; delete global.ownername; });

function fakeSock() {
        const sent = [], relayed = [];
        const sock = {
                sendMessage: async (jid, content, options) => { sent.push({ jid, content, options }); return {}; },
                relayMessage: async (jid, message, options) => { relayed.push({ jid, message, options }); return 'id'; },
        };
        patchSendMessage(sock);
        patchRelayMessage(sock);
        return { sock, sent, relayed };
}

test('channel badge is added to sticker, poll and contact replies too', async () => {
        Object.assign(global, { channelJid: '123@newsletter', channelName: 'ES TEAMS', ownername: 'ES TEAMS' });
        const { sock, sent } = fakeSock();
        await sock.sendMessage('2348000000000@s.whatsapp.net', { sticker: { url: 'https://x.test/s.webp' } });
        await sock.sendMessage('2348000000000@s.whatsapp.net', { poll: { name: 'Pick' } });
        await sock.sendMessage('2348000000000@s.whatsapp.net', { contacts: { displayName: 'A' } });
        for (const item of sent) {
                assert.equal(item.content.contextInfo.forwardedNewsletterMessageInfo.newsletterJid, '123@newsletter');
        }
});

test('channel badge is added to relayed replies, including view-once wrappers', async () => {
        Object.assign(global, { channelJid: '123@newsletter', channelName: 'ES TEAMS', ownername: 'ES TEAMS' });
        const { sock, relayed } = fakeSock();
        await sock.relayMessage('2348000000000@s.whatsapp.net', { stickerMessage: { url: 'https://x.test/s.webp' } }, { messageId: 'm1' });
        await sock.relayMessage('2348000000000@s.whatsapp.net', { viewOnceMessage: { message: { imageMessage: { url: 'https://x.test/i.jpg' } } } }, { messageId: 'm2' });
        assert.equal(relayed[0].message.stickerMessage.contextInfo.forwardedNewsletterMessageInfo.newsletterJid, '123@newsletter');
        assert.equal(relayed[1].message.viewOnceMessage.message.imageMessage.contextInfo.forwardedNewsletterMessageInfo.newsletterJid, '123@newsletter');
        assert.equal(relayed[0].options.messageId, 'm1');
});

test('reactions, deletes, newsletter posts and opted-out sends keep their shape', async () => {
        Object.assign(global, { channelJid: '123@newsletter', channelName: 'ES TEAMS', ownername: 'ES TEAMS' });
        const { sock, sent, relayed } = fakeSock();
        await sock.sendMessage('2348000000000@s.whatsapp.net', { react: { text: '👍', key: {} } });
        await sock.sendMessage('123@newsletter', { text: 'post' });
        await sock.sendMessage('2348000000000@s.whatsapp.net', { text: 'plain' }, { skipChannelBadge: true });
        await sock.relayMessage('123@newsletter', { conversation: 'post' }, {});
        assert.equal(sent[0].content.contextInfo, undefined);
        assert.equal(sent[1].content.contextInfo, undefined);
        assert.equal(sent[2].content.contextInfo, undefined);
        assert.equal(relayed[0].message.contextInfo, undefined);
});

test('no badge is attached before the channel is known', async () => {
        const { sock, sent } = fakeSock();
        assert.deepEqual(channelInfo(), {});
        await sock.sendMessage('2348000000000@s.whatsapp.net', { text: 'plain' });
        assert.equal(sent[0].content.contextInfo, undefined);
});
