const SOURCE_LABELS = {
  telegram: 'Telegram',
  max: 'MAX',
  web: 'Сайт',
  window: 'Окно',
};

const STATUS_LABELS = {
  pending: '🟡 Ожидает принятия',
  preparing: '🔵 Готовится',
  ready: '🟢 Готов',
  cancelled: '🔴 Отменён',
};

function formatOrderItemsForBot(order) {
  return order.items
    .map((line) => {
      const addons =
        line.addons && line.addons.length > 0
          ? ` (+ ${line.addons.map((a) => a.name).join(', ')})`
          : '';
      const removed =
        line.removedIngredients && line.removedIngredients.length > 0
          ? ` [БЕЗ: ${line.removedIngredients.join(', ')}]`
          : '';
      return `• ${line.name} ×${line.quantity}${addons}${removed}`;
    })
    .join('\n');
}

export function formatStaffOrderMessage(order) {
  const effectiveWait = order.requestedWaitMinutes + (order.extraDelayMinutes || 0);
  const lines = [
    `Заказ #${order.orderNumber} · ${SOURCE_LABELS[order.source] || order.source}`,
    `Статус: ${STATUS_LABELS[order.status] || order.status}`,
    `Получение: ${order.fulfillment === 'pickup' ? 'Самовывоз' : 'В зале'} (~${effectiveWait} мин)`,
  ];
  if (order.customerName) lines.push(`Клиент: ${order.customerName}`);
  if (order.phone) lines.push(`Телефон: ${order.phone}`);
  lines.push('', formatOrderItemsForBot(order), '', `Итого: ${order.totalPriceRub} ₽`);
  if (order.comment) {
    lines.push(`Комментарий: ${order.comment}`);
  }
  return lines.join('\n');
}

function buildTelegramStaffKeyboard(order) {
  if (order.status === 'ready' || order.status === 'cancelled') {
    return { inline_keyboard: [] };
  }
  const row1 = [];
  if (order.status === 'pending') {
    row1.push({ text: 'Принять', callback_data: `order:${order.id}:accept` });
  }
  row1.push({ text: 'Очередь +15 мин', callback_data: `order:${order.id}:delay` });
  const row2 = [
    { text: 'Готов', callback_data: `order:${order.id}:ready` },
    { text: 'Отменить', callback_data: `order:${order.id}:cancel` },
  ];
  return { inline_keyboard: [row1, row2] };
}

function buildMaxStaffAttachments(order) {
  if (order.status === 'ready' || order.status === 'cancelled') {
    return [];
  }
  const row1 = [];
  if (order.status === 'pending') {
    row1.push({ type: 'callback', text: 'Принять', payload: `order:${order.id}:accept` });
  }
  row1.push({ type: 'callback', text: 'Очередь +15 мин', payload: `order:${order.id}:delay` });
  const row2 = [
    { type: 'callback', text: 'Готов', payload: `order:${order.id}:ready` },
    { type: 'callback', text: 'Отменить', payload: `order:${order.id}:cancel` },
  ];
  return [{ type: 'inline_keyboard', payload: { buttons: [row1, row2] } }];
}

export function createNotificationService({ db, config, fetchFn = globalThis.fetch }) {
  async function callTelegram(method, body) {
    if (!config.telegramBotToken) return null;
    try {
      const res = await fetchFn(
        `https://api.telegram.org/bot${config.telegramBotToken}/${method}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(4000),
        },
      );
      const data = await res.json();
      return data?.ok ? data.result : null;
    } catch (error) {
      console.error(`Telegram ${method} failed:`, error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  async function callMax(method, pathAndQuery, body) {
    if (!config.maxBotToken) return null;
    const base = (config.maxApiBase || 'https://platform-api.max.ru').replace(/\/+$/, '');
    try {
      const res = await fetchFn(`${base}${pathAndQuery}`, {
        method,
        headers: {
          Authorization: config.maxBotToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(4000),
      });
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } catch (error) {
      console.error(`MAX ${method} ${pathAndQuery} failed:`, error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  async function sendDirectMessengerText(platform, platformUserId, text) {
    if (platform === 'telegram') {
      await callTelegram('sendMessage', { chat_id: String(platformUserId), text });
    } else if (platform === 'max') {
      await callMax('POST', `/messages?user_id=${encodeURIComponent(String(platformUserId))}`, { text });
    }
  }

  return {
    async notifyNewOrderToStaff(order) {
      const staff = await db.listStaffRecipients();
      if (staff.length === 0) return [];

      const text = formatStaffOrderMessage(order);
      const deliveries = await Promise.all(
        staff.map(async (member) => {
          if (member.platform === 'telegram' && config.telegramBotToken) {
            const result = await callTelegram('sendMessage', {
              chat_id: String(member.platformUserId),
              text,
              reply_markup: buildTelegramStaffKeyboard(order),
            });
            if (result?.message_id) {
              return {
                platform: 'telegram',
                recipientId: String(member.platformUserId),
                messageId: result.message_id,
              };
            }
          } else if (member.platform === 'max' && config.maxBotToken) {
            const result = await callMax(
              'POST',
              `/messages?user_id=${encodeURIComponent(String(member.platformUserId))}`,
              {
                text,
                attachments: buildMaxStaffAttachments(order),
              },
            );
            const mid = result?.message?.body?.mid || null;
            if (mid) {
              return {
                platform: 'max',
                recipientId: String(member.platformUserId),
                messageId: mid,
              };
            }
          }
          return null;
        }),
      );
      const sentRefs = deliveries.filter(Boolean);

      if (sentRefs.length > 0) {
        await db.saveOrderStaffNotifications(order.id, sentRefs);
      }
      return sentRefs;
    },

    async syncStaffOrderMessages(order) {
      const refs = Array.isArray(order.staffNotifications) ? order.staffNotifications : [];
      if (refs.length === 0) return;

      const text = formatStaffOrderMessage(order);
      await Promise.allSettled(
        refs.map(async (ref) => {
          if (ref.platform === 'telegram' && config.telegramBotToken) {
            await callTelegram('editMessageText', {
              chat_id: String(ref.recipientId),
              message_id: ref.messageId,
              text,
              reply_markup: buildTelegramStaffKeyboard(order),
            });
          } else if (ref.platform === 'max' && config.maxBotToken) {
            await callMax(
              'PUT',
              `/messages?message_id=${encodeURIComponent(String(ref.messageId))}`,
              {
                text,
                attachments: buildMaxStaffAttachments(order),
              },
            );
          }
        }),
      );
    },

    async notifyCustomerStatus(order, eventType) {
      // Offline window orders and web browser sessions receive no external messenger pushes
      if (order.source === 'window' || (order.platform !== 'telegram' && order.platform !== 'max')) {
        return;
      }
      if (!order.platformUserId) return;

      const totalWait = order.requestedWaitMinutes + (order.extraDelayMinutes || 0);
      let message = null;

      if (eventType === 'preparing') {
        message = `Заказ #${order.orderNumber} принят в работу! Ориентировочная готовность: ~${totalWait} мин.`;
      } else if (eventType === 'delayed') {
        message = `Заказ #${order.orderNumber}: Из-за большой очереди время ожидания увеличено на 15 мин (всего ~${totalWait} мин).`;
      } else if (eventType === 'ready') {
        message = `Заказ #${order.orderNumber}: Заказ готов, забирайте! ул. Ленина, 106/2, Осинники`;
      } else if (eventType === 'cancelled') {
        message = `Заказ #${order.orderNumber} отменён. Если это ошибка — оформите заказ заново или позвоните на точку.`;
      }

      if (message) {
        await sendDirectMessengerText(order.platform, order.platformUserId, message);
      }
    },

    async sendReportToAdmins(text) {
      const staff = await db.listStaffRecipients();
      const admins = staff.filter((m) => m.role === 'admin');
      let sentCount = 0;
      for (const admin of admins) {
        if (admin.platform === 'telegram' && config.telegramBotToken) {
          const res = await callTelegram('sendMessage', {
            chat_id: String(admin.platformUserId),
            text,
          });
          if (res?.message_id) sentCount += 1;
        } else if (admin.platform === 'max' && config.maxBotToken) {
          const res = await callMax('POST', `/messages?user_id=${encodeURIComponent(String(admin.platformUserId))}`, {
            text,
          });
          if (res?.message?.body?.mid) sentCount += 1;
        }
      }
      return { sentCount };
    },
  };
}
