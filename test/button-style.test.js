const test = require('node:test');
const assert = require('node:assert/strict');
const style = require('../lib/buttonStyle');

test.afterEach(() => { delete global.db; });

test('button icons are off by default and decorate quick replies when enabled', () => {
        const sock = { user: { id: '999:1@s.whatsapp.net' } };
        const content = { replyButtons: { text: 'Pick one', buttons: [{ type: 'quick_reply', text: 'Open menu', id: 'menu' }] } };
        assert.equal(style.decorate(sock, content), content);

        global.db = { settings: { '999@s.whatsapp.net': { buttonIcons: true } } };
        assert.equal(style.isOn(sock), true);
        const out = style.decorate(sock, content);
        const button = out.interactive.nativeFlow.buttons[0];
        assert.equal(button.name, 'quick_reply');
        const params = JSON.parse(button.buttonParamsJson);
        assert.equal(params.id, 'menu');
        assert.equal(params.display_text, 'Open menu');
        assert.equal(params.icon, 'DEFAULT');
        assert.equal(out.replyButtons, undefined);
});
