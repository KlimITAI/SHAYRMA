import { MENU_CTA_LABEL, WELCOME_TEXT, appendVersionParam } from './botLogic.mjs';

/**
 * Builds the MAX Bot API message payload with a single inline `open_app` Mini App button.
 */
export function buildMaxWelcomePayload(appTarget, versionTag = '', options = {}) {
  const target = appendVersionParam(appTarget, versionTag);
  const contactId = Number(options?.contactId);
  const openAppButton = {
    type: 'open_app',
    text: MENU_CTA_LABEL,
    web_app: target,
    ...(Number.isFinite(contactId) && contactId > 0 ? { contact_id: contactId } : {}),
  };

  return {
    text: WELCOME_TEXT,
    attachments: [
      {
        type: 'inline_keyboard',
        payload: {
          buttons: [[openAppButton]],
        },
      },
    ],
  };
}

/**
 * Extracts DM/chat target from a MAX Bot API update, skipping bot self-messages.
 */
export function extractMaxReplyTarget(update) {
  if (!update || typeof update !== 'object') return null;

  if (update.update_type === 'bot_started') {
    const userId = update.user?.user_id ?? null;
    const chatId = update.chat_id ?? null;
    return userId || chatId ? { userId, chatId } : null;
  }

  if (update.update_type === 'message_created') {
    const message = update.message;
    if (!message || message.sender?.is_bot) return null;
    const userId = message.sender?.user_id ?? null;
    const chatId = message.recipient?.chat_id ?? null;
    return userId || chatId ? { userId, chatId } : null;
  }

  return null;
}

export function buildMaxCommandsPayload() {
  return [
    {
      name: 'start',
      description: 'Открыть меню Любо-Шаурма',
    },
    {
      name: 'code',
      description: 'Получить 4-значный код для входа на сайте',
    },
    {
      name: 'id',
      description: 'Показать ваш MAX ID',
    },
    {
      name: 'link',
      description: 'Привязать профиль по коду из админки',
    },
  ];
}
