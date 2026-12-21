import { extractConfiguredSecrets, scrubSecrets } from '../config/secrets.mjs';

const MAX_TG_LENGTH = 4096;
const MAX_MAX_LENGTH = 4000;
const BLOCKED_TTL_MS = 15 * 60_000;

const SOURCE_LABELS = {
  telegram: 'Telegram',
  max: 'MAX',
  web: 'Сайт',
  window: 'Окно',
};

const PAYMENT_LABELS = {
  cash: 'Наличные',
  transfer: 'Перевод',
  card: 'Карта',
};

const STATUS_LABELS = {
  pending: '🟡 Ожидает принятия',
  preparing: '🔵 Готовится',
  ready: '🟢 Готов',
  issued: '✅ Выдан',
  cancelled: '🔴 Отменён',
};

export function escapeTelegramHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function sanitizePlainText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

export function truncateText(text, maxLen) {
  const str = String(text ?? '');
  if (str.length <= maxLen) return str;
  const suffix = '\n…(обрезано)';
  return `${str.slice(0, Math.max(0, maxLen - suffix.length))}${suffix}`;
}

function buildTelHref(rawPhone) {
  const cleaned = String(rawPhone || '').replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('8') && cleaned.length === 11) {
    return `tel:+7${cleaned.slice(1)}`;
  }
  if (!cleaned.startsWith('+') && cleaned.length === 10) {
    return `tel:+7${cleaned}`;
  }
  return `tel:${cleaned}`;
}

function formatOrderItemsLines(order, escapeFn) {
  return (order.items || [])
    .map((line) => {
      const safeName = escapeFn(line.name);
      const addons =
        line.addons && line.addons.length > 0
          ? ` (+ ${line.addons.map((a) => escapeFn(a.name)).join(', ')})`
          : '';
      const removed =
        line.removedIngredients && line.removedIngredients.length > 0
          ? ` [БЕЗ: ${line.removedIngredients.map((r) => escapeFn(r)).join(', ')}]`
          : '';
      return `• ${safeName} ×${Number(line.quantity || 1)}${addons}${removed}`;
    })
    .join('\n');
}

export function formatStaffOrderMessage(order, mode = 'plain') {
  const isHtml = mode === 'html';
  const esc = isHtml ? escapeTelegramHtml : sanitizePlainText;
  const effectiveWait = Number(order.requestedWaitMinutes || 15) + Number(order.extraDelayMinutes || 0);
  const payLabel = PAYMENT_LABELS[order.paymentMethod] || 'Наличные';

  const lines = [
    `Заказ #${Number(order.orderNumber)} · ${esc(SOURCE_LABELS[order.source] || order.source)}`,
    `Статус: ${STATUS_LABELS[order.status] || esc(order.status)}`,
    `Получение: ${order.fulfillment === 'pickup' ? 'Самовывоз' : 'В зале'} (~${effectiveWait} мин) · ${payLabel}`,
  ];
  if (order.source !== 'window') {
    const cleanName = sanitizePlainText(order.customerName || 'Клиент').slice(0, 120) || 'Клиент';
    const cleanUsername = sanitizePlainText(order.customerUsername || '')
      .replace(/^@+/, '')
      .slice(0, 80);
    const usernamePart = cleanUsername ? ` (@${esc(cleanUsername)})` : '';
    const platformLabel =
      order.platform === 'telegram' ? 'Telegram' : order.platform === 'max' ? 'MAX' : SOURCE_LABELS[order.source] || order.source;
    const idPart = order.platformUserId ? ` · ID: ${esc(sanitizePlainText(String(order.platformUserId)).slice(0, 64))}` : '';
    lines.push(`Клиент: ${esc(cleanName)}${usernamePart}`);
    lines.push(`Платформа: ${esc(platformLabel)}${idPart}`);
  } else if (order.customerName) {
    lines.push(`Клиент: ${esc(sanitizePlainText(order.customerName).slice(0, 120))}`);
  }
  if (order.phone) {
    const safePhone = esc(sanitizePlainText(order.phone).slice(0, 40));
    const telHref = buildTelHref(order.phone);
    lines.push(
      isHtml && telHref ? `Телефон: <a href="${telHref}">${safePhone}</a>` : `Телефон: ${safePhone}`,
    );
  }
  lines.push('', formatOrderItemsLines(order, esc), '', `Итого: ${Number(order.totalPriceRub || 0)} ₽`);
  if (order.isLargeOrder && order.source !== 'window') {
    lines.push('⚠️ КРУПНЫЙ ЗАКАЗ — проверьте и при необходимости позвоните клиенту!');
  }
  if (order.comment) {
    const shortComment = sanitizePlainText(order.comment).slice(0, 500);
    lines.push(`Комментарий: ${esc(shortComment)}`);
  }

  if (order.cancelReason && order.status === 'cancelled') {
    lines.push(`Причина отмены: ${esc(sanitizePlainText(order.cancelReason).slice(0, 240))}`);
  }

  return truncateText(lines.join('\n'), isHtml ? MAX_TG_LENGTH : MAX_MAX_LENGTH);
}

function buildBlockToggleLabel(customerBlocked) {
  return customerBlocked ? '✅ Разблокировать клиента' : '🚫 Заблокировать клиента';
}

function buildTelegramStaffKeyboard(order, { includeBlockButton = false, customerBlocked = false } = {}) {
  const rows = [];
  if (order.status === 'ready') {
    rows.push([{ text: 'Выдан клиенту', callback_data: `order:${order.id}:issue` }]);
  } else if (order.status !== 'issued' && order.status !== 'cancelled') {
    const row1 = [];
    if (order.status === 'pending') {
      row1.push({ text: 'Принять', callback_data: `order:${order.id}:accept` });
    }
    row1.push({ text: 'Очередь +15 мин', callback_data: `order:${order.id}:delay` });
    const row2 = [
      { text: 'Готов', callback_data: `order:${order.id}:ready` },
      { text: 'Отменить', callback_data: `order:${order.id}:cancel` },
    ];
    rows.push(row1, row2);
  }
  if (includeBlockButton && order.source !== 'window' && order.platformUserId) {
    rows.push([
      {
        text: buildBlockToggleLabel(customerBlocked),
        callback_data: `order:${order.id}:toggle_block`,
      },
    ]);
  }
  return { inline_keyboard: rows };
}

function buildMaxStaffAttachments(order, { includeBlockButton = false, customerBlocked = false } = {}) {
  const buttons = [];
  if (order.status === 'ready') {
    buttons.push([{ type: 'callback', text: 'Выдан клиенту', payload: `order:${order.id}:issue` }]);
  } else if (order.status !== 'issued' && order.status !== 'cancelled') {
    const row1 = [];
    if (order.status === 'pending') {
      row1.push({ type: 'callback', text: 'Принять', payload: `order:${order.id}:accept` });
    }
    row1.push({ type: 'callback', text: 'Очередь +15 мин', payload: `order:${order.id}:delay` });
    const row2 = [
      { type: 'callback', text: 'Готов', payload: `order:${order.id}:ready` },
      { type: 'callback', text: 'Отменить', payload: `order:${order.id}:cancel` },
    ];
    buttons.push(row1, row2);
  }
  if (includeBlockButton && order.source !== 'window' && order.platformUserId) {
    buttons.push([
      {
        type: 'callback',
        text: buildBlockToggleLabel(customerBlocked),
        payload: `order:${order.id}:toggle_block`,
      },
    ]);
  }
  return buttons.length > 0 ? [{ type: 'inline_keyboard', payload: { buttons } }] : [];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createNotificationService({
  db,
  config,
  fetchFn = globalThis.fetch,
  logger = console,
  requestTimeoutMs = 4000,
}) {
  const secrets = extractConfiguredSecrets(config);
  const blockedRecipients = new Map();
  let shuttingDown = false;

  function createPlatformQueue(maxConcurrency = 4) {
    const q = [];
    let active = 0;
    let waiters = [];

    function flush() {
      if (q.length === 0 && active === 0) {
        const w = waiters;
        waiters = [];
        for (const resolve of w) resolve();
      }
    }

    function pump() {
      while (active < maxConcurrency && q.length > 0) {
        const job = q.shift();
        active += 1;
        Promise.resolve()
          .then(job.fn)
          .then(job.resolve, job.reject)
          .finally(() => {
            active -= 1;
            pump();
            flush();
          });
      }
    }

    return {
      enqueue(fn) {
        return new Promise((resolve, reject) => {
          q.push({ fn, resolve, reject });
          pump();
        });
      },
      depth() {
        return q.length + active;
      },
      drainPromise() {
        if (q.length === 0 && active === 0) return Promise.resolve();
        return new Promise((resolve) => waiters.push(resolve));
      },
    };
  }

  const tgQueue = createPlatformQueue(4);
  const maxQueue = createPlatformQueue(4);

  const statusMetrics = {
    telegramLastOkAt: null,
    telegramLastError: null,
    maxLastOkAt: null,
    maxLastError: null,
  };

  function isBlocked(platform, targetId) {
    const key = `${platform}:${targetId}`;
    const expiresAt = blockedRecipients.get(key);
    if (!expiresAt) return false;
    if (Date.now() > expiresAt) {
      blockedRecipients.delete(key);
      return false;
    }
    return true;
  }

  function markBlocked(platform, targetId, reason) {
    const key = `${platform}:${targetId}`;
    const now = Date.now();
    if (blockedRecipients.size > 500) {
      for (const [k, exp] of blockedRecipients) {
        if (exp <= now) blockedRecipients.delete(k);
      }
    }
    blockedRecipients.set(key, now + BLOCKED_TTL_MS);
    logger.warn(`[notify] Recipient unreachable (${key}), muting retries for 15m: ${scrubSecrets(reason, secrets)}`);
  }

  function enqueueForPlatform(platform, fn) {
    if (platform === 'max') return maxQueue.enqueue(fn);
    return tgQueue.enqueue(fn);
  }

  function isTimeoutLikeError(error) {
    const name = String(error?.name || '');
    const msg = String(error?.message || '');
    return name === 'TimeoutError' || name === 'AbortError' || /aborted|timeout/i.test(msg);
  }

  function formatShortError(error) {
    if (error instanceof Error) {
      return scrubSecrets(error.message || error.name || 'Error', secrets);
    }
    return scrubSecrets(error, secrets);
  }

  async function callTelegram(method, body, targetIdHint = '') {
    if (!config.telegramBotToken) return null;
    if (targetIdHint && isBlocked('telegram', targetIdHint)) return null;

    const cleanBody =
      typeof body?.text === 'string'
        ? { ...body, text: truncateText(body.text, MAX_TG_LENGTH) }
        : body;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await fetchFn(
          `https://api.telegram.org/bot${config.telegramBotToken}/${method}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cleanBody),
            signal: AbortSignal.timeout(requestTimeoutMs),
          },
        );
        const data = await res.json().catch(() => ({}));
        const statusCode = Number(res.status || data?.error_code || (data?.ok ? 200 : 500));

        if (data?.ok) {
          statusMetrics.telegramLastOkAt = new Date().toISOString();
          statusMetrics.telegramLastError = null;
          return data.result;
        }

        const desc = String(data?.description || `HTTP ${statusCode}`);
        if (statusCode === 403 || /blocked|chat not found|user is deactivated/i.test(desc)) {
          if (targetIdHint) markBlocked('telegram', targetIdHint, desc);
          return null;
        }
        if (statusCode === 400 && /can't parse entities/i.test(desc) && cleanBody?.parse_mode) {
          // Safe automatic fallback to plain text if Telegram HTML entity parsing ever rejects unusual payload
          const retryRes = await fetchFn(
            `https://api.telegram.org/bot${config.telegramBotToken}/${method}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...cleanBody, parse_mode: undefined }),
              signal: AbortSignal.timeout(requestTimeoutMs),
            },
          );
          const retryData = await retryRes.json().catch(() => ({}));
          return retryData?.ok ? retryData.result : null;
        }
        if (statusCode === 429) {
          const retrySec = Number(data?.parameters?.retry_after || 1);
          const waitMs = Math.min(5000, Math.max(300, retrySec * 1000));
          if (!shuttingDown && attempt < 2) {
            await sleep(waitMs);
            continue;
          }
          statusMetrics.telegramLastError = '429 Rate limit';
          return null;
        }
        if (statusCode >= 500 && !shuttingDown && attempt < 2) {
          await sleep(250 * 2 ** attempt);
          continue;
        }

        statusMetrics.telegramLastError = scrubSecrets(desc, secrets);
        return null;
      } catch (error) {
        const msg = formatShortError(error);
        statusMetrics.telegramLastError = msg;
        const maxRetriesOnError = isTimeoutLikeError(error) ? 1 : 2;
        if (!shuttingDown && attempt < maxRetriesOnError) {
          await sleep(250 * 2 ** attempt);
          continue;
        }
        if (isTimeoutLikeError(error)) {
          logger.warn(`Telegram ${method} timeout after retries: ${msg}`);
        } else {
          logger.error(`Telegram ${method} failed: ${msg}`);
        }
        return null;
      }
    }
    return null;
  }

  async function callMax(method, pathAndQuery, body, targetIdHint = '') {
    if (!config.maxBotToken) return null;
    if (targetIdHint && isBlocked('max', targetIdHint)) return null;

    const base = (config.maxApiBase || 'https://platform-api.max.ru').replace(/\/+$/, '');
    const cleanBody =
      typeof body?.text === 'string'
        ? { ...body, text: truncateText(body.text, MAX_MAX_LENGTH) }
        : body;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await fetchFn(`${base}${pathAndQuery}`, {
          method,
          headers: {
            Authorization: config.maxBotToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(cleanBody),
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        const text = await res.text();
        let parsed = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = null;
        }

        if (res.ok) {
          statusMetrics.maxLastOkAt = new Date().toISOString();
          statusMetrics.maxLastError = null;
          return parsed;
        }

        const status = Number(res.status || 0);
        if (status === 403 || status === 404) {
          if (targetIdHint) markBlocked('max', targetIdHint, text || `HTTP ${status}`);
          return null;
        }
        if (status === 429) {
          const retryHeader = res.headers?.get?.('retry-after');
          const retrySec = Number(retryHeader || 1);
          const waitMs = Math.min(5000, Math.max(300, (Number.isFinite(retrySec) ? retrySec : 1) * 1000));
          if (!shuttingDown && attempt < 2) {
            await sleep(waitMs);
            continue;
          }
          statusMetrics.maxLastError = '429 Rate limit';
          return null;
        }
        if (status >= 500 && !shuttingDown && attempt < 2) {
          await sleep(250 * 2 ** attempt);
          continue;
        }

        statusMetrics.maxLastError = scrubSecrets(text || `HTTP ${status}`, secrets);
        return null;
      } catch (error) {
        const msg = formatShortError(error);
        statusMetrics.maxLastError = msg;
        const maxRetriesOnError = isTimeoutLikeError(error) ? 1 : 2;
        if (!shuttingDown && attempt < maxRetriesOnError) {
          await sleep(250 * 2 ** attempt);
          continue;
        }
        if (isTimeoutLikeError(error)) {
          logger.warn(`MAX ${method} ${pathAndQuery} timeout after retries: ${msg}`);
        } else {
          logger.error(`MAX ${method} ${pathAndQuery} failed: ${msg}`);
        }
        return null;
      }
    }
    return null;
  }

  async function sendDirectMessengerText(platform, platformUserId, text) {
    const cleanId = String(platformUserId || '').trim();
    if (!cleanId) return false;
    if (platform === 'telegram') {
      const res = await callTelegram(
        'sendMessage',
        { chat_id: cleanId, text: truncateText(text, MAX_TG_LENGTH) },
        cleanId,
      );
      return Boolean(res?.message_id);
    }
    if (platform === 'max') {
      const res = await callMax(
        'POST',
        `/messages?user_id=${encodeURIComponent(cleanId)}`,
        { text: truncateText(text, MAX_MAX_LENGTH) },
        cleanId,
      );
      return Boolean(res?.message?.body?.mid || res);
    }
    return false;
  }

  return {
    clearBlockedRecipient(platform, platformUserId) {
      blockedRecipients.delete(`${String(platform).toLowerCase()}:${String(platformUserId)}`);
    },

    async notifyNewOrderToStaff(order) {
      const staff = await db.listStaffRecipients();
      if (staff.length === 0) return [];

      const customerUser =
        order.source !== 'window' && order.platform && order.platformUserId && db.getUserByPlatformId
          ? await db.getUserByPlatformId(order.platform, order.platformUserId).catch(() => null)
          : null;
      const customerBlocked = Boolean(customerUser?.isBlocked);
      const canOfferBlock = order.source !== 'window' && Boolean(order.platformUserId) && !customerUser?.isEnvSuperAdmin;
      const enrichedOrder =
        customerUser && !order.customerUsername && customerUser.username
          ? { ...order, customerUsername: customerUser.username }
          : order;

      const tgText = formatStaffOrderMessage(enrichedOrder, 'html');
      const maxText = formatStaffOrderMessage(enrichedOrder, 'plain');
      const tgStaff = staff.filter((m) => m.platform === 'telegram' && config.telegramBotToken);
      const maxStaff = staff.filter((m) => m.platform === 'max' && config.maxBotToken);

      const tgPromise =
        tgStaff.length > 0
          ? tgQueue.enqueue(async () => {
              const results = await Promise.all(
                tgStaff.map(async (member) => {
                  const uid = String(member.platformUserId);
                  const result = await callTelegram(
                    'sendMessage',
                    {
                      chat_id: uid,
                      text: tgText,
                      parse_mode: 'HTML',
                      reply_markup: buildTelegramStaffKeyboard(enrichedOrder, {
                        includeBlockButton: canOfferBlock && member.role === 'admin',
                        customerBlocked,
                      }),
                    },
                    uid,
                  );
                  return result?.message_id
                    ? { platform: 'telegram', recipientId: uid, messageId: result.message_id, role: member.role }
                    : null;
                }),
              );
              return results.filter(Boolean);
            })
          : Promise.resolve([]);

      const maxPromise =
        maxStaff.length > 0
          ? maxQueue.enqueue(async () => {
              const results = await Promise.all(
                maxStaff.map(async (member) => {
                  const uid = String(member.platformUserId);
                  const result = await callMax(
                    'POST',
                    `/messages?user_id=${encodeURIComponent(uid)}`,
                    {
                      text: maxText,
                      attachments: buildMaxStaffAttachments(enrichedOrder, {
                        includeBlockButton: canOfferBlock && member.role === 'admin',
                        customerBlocked,
                      }),
                    },
                    uid,
                  );
                  const mid = result?.message?.body?.mid || null;
                  return mid ? { platform: 'max', recipientId: uid, messageId: mid, role: member.role } : null;
                }),
              );
              return results.filter(Boolean);
            })
          : Promise.resolve([]);

      const [tgSettled, maxSettled] = await Promise.allSettled([tgPromise, maxPromise]);
      const sentRefs = [
        ...(tgSettled.status === 'fulfilled' ? tgSettled.value : []),
        ...(maxSettled.status === 'fulfilled' ? maxSettled.value : []),
      ];
      if (sentRefs.length > 0) {
        await db.saveOrderStaffNotifications(order.id, sentRefs);
      }
      return sentRefs;
    },

    async syncStaffOrderMessages(order) {
      const refs = Array.isArray(order.staffNotifications) ? order.staffNotifications : [];
      if (refs.length === 0) return;

      const customerUser =
        order.source !== 'window' && order.platform && order.platformUserId && db.getUserByPlatformId
          ? await db.getUserByPlatformId(order.platform, order.platformUserId).catch(() => null)
          : null;
      const customerBlocked = Boolean(customerUser?.isBlocked);
      const canOfferBlock = order.source !== 'window' && Boolean(order.platformUserId) && !customerUser?.isEnvSuperAdmin;
      const enrichedOrder =
        customerUser && !order.customerUsername && customerUser.username
          ? { ...order, customerUsername: customerUser.username }
          : order;

      const tgRefs = refs.filter((r) => r.platform === 'telegram' && config.telegramBotToken);
      const maxRefs = refs.filter((r) => r.platform === 'max' && config.maxBotToken);
      const tasks = [];

      if (tgRefs.length > 0) {
        const tgText = formatStaffOrderMessage(enrichedOrder, 'html');
        tasks.push(
          tgQueue.enqueue(() =>
            Promise.allSettled(
              tgRefs.map((ref) =>
                callTelegram(
                  'editMessageText',
                  {
                    chat_id: String(ref.recipientId),
                    message_id: ref.messageId,
                    text: tgText,
                    parse_mode: 'HTML',
                    reply_markup: buildTelegramStaffKeyboard(enrichedOrder, {
                      includeBlockButton: canOfferBlock && ref.role === 'admin',
                      customerBlocked,
                    }),
                  },
                  String(ref.recipientId),
                ),
              ),
            ),
          ),
        );
      }

      if (maxRefs.length > 0) {
        const maxText = formatStaffOrderMessage(enrichedOrder, 'plain');
        tasks.push(
          maxQueue.enqueue(() =>
            Promise.allSettled(
              maxRefs.map((ref) =>
                callMax(
                  'PUT',
                  `/messages?message_id=${encodeURIComponent(String(ref.messageId))}`,
                  {
                    text: maxText,
                    attachments: buildMaxStaffAttachments(enrichedOrder, {
                      includeBlockButton: canOfferBlock && ref.role === 'admin',
                      customerBlocked,
                    }),
                  },
                  String(ref.recipientId),
                ),
              ),
            ),
          ),
        );
      }

      await Promise.allSettled(tasks);
    },

    async notifyCustomerStatus(order, eventType) {
      if (order.source === 'window' || (order.platform !== 'telegram' && order.platform !== 'max')) {
        return;
      }
      if (!order.platformUserId) return;

      return enqueueForPlatform(order.platform, async () => {
        const totalWait = Number(order.requestedWaitMinutes || 15) + Number(order.extraDelayMinutes || 0);
        let message = null;

        if (eventType === 'preparing') {
          message = `Заказ #${order.orderNumber} принят в работу! Ориентировочная готовность: ~${totalWait} мин.`;
        } else if (eventType === 'delayed') {
          message = `Заказ #${order.orderNumber}: Из-за большой очереди время ожидания увеличено на 15 мин (всего ~${totalWait} мин).`;
        } else if (eventType === 'ready') {
          message = `Заказ #${order.orderNumber}: Заказ готов, забирайте! ул. Ленина, 106/2, Осинники`;
        } else if (eventType === 'issued') {
          message = `Заказ #${order.orderNumber} выдан! Спасибо, приятного аппетита!`;
        } else if (eventType === 'cancelled') {
          const reasonSuffix = order.cancelReason
            ? ` Причина: ${sanitizePlainText(order.cancelReason)}.`
            : '';
          message = `Заказ #${order.orderNumber} отменён.${reasonSuffix} Если это ошибка — оформите заказ заново или позвоните на точку.`;
        }

        if (message) {
          await sendDirectMessengerText(order.platform, order.platformUserId, message);
        }
      });
    },

    async notifyAdminsEvent(text) {
      const staff = await db.listStaffRecipients();
      const admins = staff.filter((m) => m.role === 'admin');
      if (admins.length === 0) return { sentCount: 0 };

      const tgAdmins = admins.filter((a) => a.platform === 'telegram');
      const maxAdmins = admins.filter((a) => a.platform === 'max');
      const tasks = [];

      if (tgAdmins.length > 0) {
        tasks.push(
          tgQueue.enqueue(() =>
            Promise.all(tgAdmins.map((admin) => sendDirectMessengerText('telegram', admin.platformUserId, text))),
          ),
        );
      }
      if (maxAdmins.length > 0) {
        tasks.push(
          maxQueue.enqueue(() =>
            Promise.all(maxAdmins.map((admin) => sendDirectMessengerText('max', admin.platformUserId, text))),
          ),
        );
      }

      const settled = await Promise.allSettled(tasks);
      const sentCount = settled
        .flatMap((s) => (s.status === 'fulfilled' ? s.value : []))
        .filter(Boolean).length;
      return { sentCount };
    },

    async notifyLowStockAlerts(alerts = []) {
      if (!Array.isArray(alerts) || alerts.length === 0) return { sentCount: 0 };
      const lines = [
        '⚠️ Низкий остаток на складе «Любо-Шаурма»:',
        ...alerts.map(
          (a) =>
            `• ${sanitizePlainText(a.name)}: осталось ${a.currentGrams} г (порог ${a.warningGrams} г)`,
        ),
        'Пополните запас — повторных предупреждений не будет до пополнения выше порога.',
      ];
      return this.notifyAdminsEvent(lines.join('\n'));
    },

    async sendReportToAdmins(text) {
      return this.notifyAdminsEvent(text);
    },

    async sendTelegramMessageToChat(chatId, text) {
      const cid = String(chatId || '').trim();
      if (!cid || !config.telegramBotToken) return false;
      return tgQueue.enqueue(async () => {
        const result = await callTelegram('sendMessage', { chat_id: cid, text }, cid);
        return Boolean(result);
      });
    },

    async sendDocumentToChat({ chatId, filename, buffer, caption = '' }) {
      const cid = String(chatId || '').trim();
      if (!cid || !config.telegramBotToken || isBlocked('telegram', cid)) {
        return false;
      }
      try {
        const form = new FormData();
        form.append('chat_id', cid);
        if (caption) {
          form.append('caption', truncateText(caption, 1000));
        }
        form.append('document', new Blob([buffer]), filename);
        const res = await fetchFn(
          `https://api.telegram.org/bot${config.telegramBotToken}/sendDocument`,
          {
            method: 'POST',
            body: form,
            signal: AbortSignal.timeout(15_000),
          },
        );
        const data = await res.json().catch(() => ({}));
        return Boolean(data?.ok);
      } catch (error) {
        logger.error('sendDocument failed:', scrubSecrets(error, secrets));
        return false;
      }
    },

    async sendDocumentToTelegramAdmins({ filename, buffer, caption = '' }) {
      if (!config.telegramBotToken) return { sentCount: 0 };
      const staff = await db.listStaffRecipients();
      const tgAdmins = staff.filter((m) => m.platform === 'telegram' && m.role === 'admin');
      if (tgAdmins.length === 0) return { sentCount: 0 };

      const results = await Promise.all(
        tgAdmins.map((admin) =>
          this.sendDocumentToChat({
            chatId: admin.platformUserId,
            filename,
            buffer,
            caption,
          }),
        ),
      );
      return { sentCount: results.filter(Boolean).length };
    },

    async drain(timeoutMs = 3500) {
      shuttingDown = true;
      if (tgQueue.depth() === 0 && maxQueue.depth() === 0) return;
      await Promise.race([
        Promise.all([tgQueue.drainPromise(), maxQueue.drainPromise()]),
        sleep(timeoutMs),
      ]);
    },

    getStats() {
      const tgDepth = tgQueue.depth();
      const mDepth = maxQueue.depth();
      return {
        queueDepth: tgDepth + mDepth,
        telegramQueueDepth: tgDepth,
        maxQueueDepth: mDepth,
        blockedRecipientsCount: blockedRecipients.size,
        telegramConfigured: Boolean(config.telegramBotToken),
        maxConfigured: Boolean(config.maxBotToken),
        ...statusMetrics,
      };
    },
  };
}
