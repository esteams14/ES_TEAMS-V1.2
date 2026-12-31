// Voice studio / cloning safety: SSRF blocking, PakiDev host pinning, consent before cloning, and per-sender voices.
const test = require('node:test');
const assert = require('node:assert/strict');
const botSettings = require('../lib/botSettings');
const voice = require('../lib/voiceCommands');

const makeHandlers = (overrides = {}) => voice({
        card: (...parts) => parts.filter(Boolean).join('\n'),
        send: async () => {},
        buttons: (...pairs) => pairs,
        channelInfo: () => ({}),
        isOwner: () => false,
        classicTts: async () => {},
        ...overrides,
});
const makeSock = () => {
        const sent = [];
        return { sent, sendMessage: async (jid, content) => { sent.push({ jid, content }); return { key: { id: 'S' } }; } };
};
const makeM = (args) => {
        const m = {
                chat: 'g', sender: 'u', args,
                msg: { contextInfo: { quotedMessage: { audioMessage: { seconds: 5, fileLength: 1000 } } } },
                replies: [], reply: async (text) => { m.replies.push(text); },
        };
        return m;
};
const audio = () => Buffer.concat([Buffer.from('OggS'), Buffer.alloc(600)]);

test.beforeEach(() => {
        global.xprefix = '.';
        global.wm = 'wm';
        global.db = { clonedVoices: {} };
        process.env.PAKIDEV_API_KEY = 'secret';
        process.env.PAKIDEV_FB_SEARCH_URL = 'https://api.pakidev.com/search?q={q}';
});

test.afterEach(() => {
        delete process.env.PAKIDEV_API_KEY;
        delete process.env.PAKIDEV_FB_SEARCH_URL;
});

test('private and special network addresses are not public', () => {
        assert.equal(voice.isPublicIp('8.8.8.8'), true);
        assert.equal(voice.isPublicIp('2001:4860:4860::8888'), true);
        for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', '2001:db8::1', '2002::1']) {
                assert.equal(voice.isPublicIp(ip), false, ip);
        }
});

test('safe downloads refuse plain http and private hosts', async () => {
        await assert.rejects(voice.safeDownload('http://example.com/a.mp3'), /Only public https links/);
        await assert.rejects(voice.safeDownload('https://127.0.0.1/a.mp3'), /Only public https links/);
        await assert.rejects(voice.safeDownload('https://169.254.169.254/latest'), /Only public https links/);
});

test('audio type is read from the bytes', () => {
        assert.equal(voice.audioType(audio()).ext, 'ogg');
        assert.equal(voice.audioType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(600)])).ext, 'wav');
        assert.equal(voice.audioType(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(600)])).ext, 'mp3');
        assert.equal(voice.audioType(Buffer.concat([Buffer.alloc(4), Buffer.from('ftyp'), Buffer.alloc(600)])).ext, 'm4a');
        assert.equal(voice.audioType(Buffer.from('not audio')), null);
});

test('Facebook search sends the key only to api.pakidev.com and drops non-Facebook links', async () => {
        const calls = [], sent = [];
        const handlers = makeHandlers({
                send: async (sock, m, body) => { sent.push(body); },
                http: {
                        get: async (url, options) => {
                                calls.push({ url, options });
                                return { status: 200, data: { ok: true, data: { results: [{ url: 'https://facebook.com/x', title: 'X' }, { url: 'https://evil.test/y', title: 'Y' }] } } };
                        },
                        post: async () => ({ status: 500, data: {} }),
                },
        });
        await handlers.fbsearch({}, makeM(['cats']));
        assert.deepEqual(calls, [{ url: 'https://api.pakidev.com/search?q=cats', options: { headers: { 'x-api-key': 'secret' }, maxRedirects: 0 } }]);
        assert.match(sent[0], /facebook\.com\/x/);
        assert.doesNotMatch(sent[0], /evil\.test/);
});

test('Facebook search refuses a custom host or a missing key', async () => {
        process.env.PAKIDEV_FB_SEARCH_URL = 'https://evil.test/search?q={q}';
        const handlers = makeHandlers({ http: { get: async () => assert.fail('must not call'), post: async () => ({}) } });
        await assert.rejects(handlers.fbsearch({}, makeM(['cats'])), /not set up/);
        process.env.PAKIDEV_FB_SEARCH_URL = 'https://api.pakidev.com/search?q={q}';
        delete process.env.PAKIDEV_API_KEY;
        await assert.rejects(handlers.fbsearch({}, makeM(['cats'])), /not set up/);
});

test('cloning asks for consent before calling the voice service', async () => {
        let saved = 0;
        botSettings.saveVoices = async () => { saved++; return true; };
        const posted = [];
        const handlers = makeHandlers({
                downloadQuoted: async () => audio(),
                http: {
                        get: async () => ({ status: 200, data: { success: true, data: {} } }),
                        post: async (url, body) => {
                                posted.push({ url, body });
                                return { status: 200, data: { success: true, data: { referenceId: 'ref1', account: 'a', token: 't' } } };
                        },
                },
        });
        const sock = makeSock();
        await handlers.clone(sock, makeM(['MyClone']));
        assert.equal(posted.length, 0);
        assert.ok(sock.sent.some((item) => item.content.replyButtons));

        await handlers.clone(sock, makeM(['--confirm']));
        assert.equal(posted.length, 1);
        assert.equal(posted[0].body.action, 'clone');
        assert.equal(posted[0].body.contentType, 'audio/ogg');
        assert.ok(Buffer.from(posted[0].body.audio_base64, 'base64').equals(audio()));
        assert.equal(saved, 1);
        assert.equal(global.db.clonedVoices.u[0].referenceId, 'ref1');
});

test('a sender can only speak with their own cloned voices', async () => {
        global.db.clonedVoices = {
                u: [{ name: 'Mine', referenceId: 'r1', ts: Date.now() }],
                other: [{ name: 'Other', referenceId: 'r2', ts: Date.now() }],
        };
        const handlers = makeHandlers();
        await assert.rejects(handlers.ttsclone({}, makeM(['Other', 'hello'])), /Voice not found/);
});
