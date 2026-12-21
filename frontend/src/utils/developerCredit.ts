export const DEVELOPER_CREDIT = Object.freeze({
  role: 'Разработчик',
  name: 'Klim',
  contactLabel: 'связь',
  telegramHandle: '@im_klim',
  telegramUrl: 'https://t.me/im_klim',
  messengerLabel: 'Telegram',
  fullText: 'Разработчик Klim · связь @im_klim Telegram',
} as const);

export function getDeveloperCreditLine(): string {
  return `${DEVELOPER_CREDIT.role} ${DEVELOPER_CREDIT.name} · ${DEVELOPER_CREDIT.contactLabel} ${DEVELOPER_CREDIT.telegramHandle} ${DEVELOPER_CREDIT.messengerLabel}`;
}
