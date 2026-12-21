export const WELCOME_TEXT = [
  'Любо-Шаурма — фирменная шаурма с гриля.',
  '',
  '7 авторских вкусов, добавки на выбор и быстрый заказ без очереди.',
  'Онлайн-заказы с 10:00 до 20:40 (зал до 21:00) · г. Осинники, ул. Ленина, 106/2',
].join('\n');

export const MENU_CTA_LABEL = 'Открыть меню и заказать';

export function appendVersionParam(rawUrl, versionTag) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl || !versionTag || !/^https?:\/\//i.test(cleanUrl)) {
    return cleanUrl;
  }
  try {
    const parsed = new URL(cleanUrl);
    parsed.searchParams.set('v', String(versionTag));
    return parsed.toString();
  } catch {
    return cleanUrl;
  }
}

export function buildWelcomePayload(chatId, miniAppUrl, versionTag = '') {
  const versionedUrl = appendVersionParam(miniAppUrl, versionTag);
  return {
    chat_id: chatId,
    text: WELCOME_TEXT,
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: MENU_CTA_LABEL,
            web_app: { url: versionedUrl },
          },
        ],
      ],
    },
  };
}

export function buildMenuButtonPayload(miniAppUrl, versionTag = '') {
  const versionedUrl = appendVersionParam(miniAppUrl, versionTag);
  return {
    menu_button: {
      type: 'web_app',
      text: 'Заказать шаурму',
      web_app: { url: versionedUrl },
    },
  };
}

export function buildCommandsPayload() {
  return {
    commands: [
      {
        command: 'start',
        description: 'Открыть меню Любо-Шаурма',
      },
      {
        command: 'code',
        description: 'Получить 4-значный код для входа на сайте',
      },
      {
        command: 'id',
        description: 'Показать ваш ID для выдачи прав',
      },
      {
        command: 'link',
        description: 'Привязать сотрудника кодом из админки',
      },
    ],
  };
}
