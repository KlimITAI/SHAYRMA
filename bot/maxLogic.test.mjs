import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildMaxWelcomePayload, extractMaxReplyTarget } from './maxLogic.mjs';

describe('maxLogic', () => {
  it('builds welcome message with MAX open_app inline button', () => {
    const payload = buildMaxWelcomePayload('lyubo_shaurma_bot');
    assert.match(payload.text, /Любо-Шаурма/);
    assert.equal(payload.attachments[0].type, 'inline_keyboard');
    const button = payload.attachments[0].payload.buttons[0][0];
    assert.equal(button.type, 'open_app');
    assert.equal(button.web_app, 'lyubo_shaurma_bot');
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
