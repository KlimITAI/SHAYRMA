export function buildWelcomePayload(chatId, miniAppUrl) {
  return {
    chat_id: chatId,
    text: [
      'Любо-Шаурма — фирменная шаурма с гриля.',
      '',
      '7 авторских вкусов, добавки на выбор и быстрый заказ без очереди.',
      'Ежедневно 10:00 – 21:00 · г. Осинники, ул. Ленина, 106/2',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: 'Открыть меню и заказать',
            web_app: { url: miniAppUrl },
          },
        ],
      ],
    },
  };
}

export function buildMenuButtonPayload(miniAppUrl) {
  return {
    menu_button: {
      type: 'web_app',
      text: 'Заказать шаурму',
      web_app: { url: miniAppUrl },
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
    ],
  };
}
