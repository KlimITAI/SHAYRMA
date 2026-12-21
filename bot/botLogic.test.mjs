import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendVersionParam,
  buildCommandsPayload,
  buildMenuButtonPayload,
  buildWelcomePayload,
} from './botLogic.mjs';

describe('botLogic', () => {
  it('builds welcome message with web_app inline button for any chat', () => {
    const payload = buildWelcomePayload(12345, 'https://example.trycloudflare.com');
    assert.equal(payload.chat_id, 12345);
    assert.match(payload.text, /Любо-Шаурма/);
    assert.match(payload.text, /10:00/);
    assert.match(payload.text, /20:40/);
    assert.match(payload.text, /Ленина, 106\/2/);
    assert.equal(
      payload.reply_markup.inline_keyboard[0][0].web_app.url,
      'https://example.trycloudflare.com',
    );
  });

  it('builds persistent chat menu button pointing to web_app URL', () => {
    const payload = buildMenuButtonPayload('https://example.trycloudflare.com');
    assert.equal(payload.menu_button.type, 'web_app');
    assert.equal(payload.menu_button.web_app.url, 'https://example.trycloudflare.com');
  });

  it('builds /start, /code, /id, and /link commands payload', () => {
    const payload = buildCommandsPayload();
    assert.equal(payload.commands.length, 4);
    assert.equal(payload.commands[0].command, 'start');
    assert.equal(payload.commands[1].command, 'code');
    assert.equal(payload.commands[2].command, 'id');
    assert.equal(payload.commands[3].command, 'link');
  });

  it('appends or updates ?v= cache-buster without clobbering ?api=', () => {
    const versioned = appendVersionParam('https://klimitai.github.io/SHAYRMA/?api=https://t.loca.lt', '1797435000');
    assert.equal(versioned, 'https://klimitai.github.io/SHAYRMA/?api=https%3A%2F%2Ft.loca.lt&v=1797435000');
    const welcome = buildWelcomePayload(99, 'https://klimitai.github.io/SHAYRMA/?v=1', '2');
    assert.equal(welcome.reply_markup.inline_keyboard[0][0].web_app.url, 'https://klimitai.github.io/SHAYRMA/?v=2');
  });
});
