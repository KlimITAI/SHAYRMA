import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildMaxWelcomePayload, extractMaxReplyTarget } from './maxLogic.mjs';

describe('maxLogic', () => {
  it('builds welcome message with MAX open_app button and optional direct link row', () => {
    const payload = buildMaxWelcomePayload('lyubo_shaurma_bot', '12345', {
      contactId: 640032598,
      fallbackLinkUrl: 'https://klimitai.github.io/SHAYRMA/?api=https://example.loca.lt',
    });
    assert.match(payload.text, /Любо-Шаурма/);
    assert.equal(payload.attachments[0].type, 'inline_keyboard');
    const buttons = payload.attachments[0].payload.buttons;
    assert.equal(buttons.length, 2);
    assert.deepEqual(buttons[0][0], {
      type: 'open_app',
      text: 'Открыть меню и заказать',
      web_app: 'lyubo_shaurma_bot',
      contact_id: 640032598,
    });
    assert.equal(buttons[1][0].type, 'link');
    assert.equal(
      buttons[1][0].url,
      'https://klimitai.github.io/SHAYRMA/?api=https%3A%2F%2Fexample.loca.lt&v=12345',
    );
  });

  it('extracts target from bot_started update', () => {
    const target = extractMaxReplyTarget({
      update_type: 'bot_started',
      chat_id: 1001,
      user: { user_id: 5002 },
    });
    assert.deepEqual(target, { userId: 5002, chatId: 1001 });
  });

  it('extracts target from message_created and ignores bot self-messages', () => {
    assert.deepEqual(
      extractMaxReplyTarget({
        update_type: 'message_created',
        message: {
          sender: { user_id: 42, is_bot: false },
          recipient: { chat_id: 99 },
        },
      }),
      { userId: 42, chatId: 99 },
    );

    assert.equal(
      extractMaxReplyTarget({
        update_type: 'message_created',
        message: {
          sender: { user_id: 1, is_bot: true },
          recipient: { chat_id: 99 },
        },
      }),
      null,
    );
  });
});
