import crypto from 'node:crypto';
import { Router } from 'express';
import {
  MENU_CTA_LABEL,
  WELCOME_TEXT,
  appendVersionParam,
  buildMenuButtonPayload,
  buildWelcomePayload,
} from '../../../bot/botLogic.mjs';
import { buildMaxWelcomePayload, extractMaxReplyTarget } from '../../../bot/maxLogic.mjs';
import { scrubSecrets } from '../config/secrets.mjs';

const DEDUP_TTL_MS = 10 * 60_000;
const DEDUP_MAX_SIZE = 5000;

function timingSafeSecretEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function parseBotCommand(rawText = '') {
  const text = String(rawText || '').trim();
  if (!text) return { command: '', arg: '' };
  const [rawCmd, ...rest] = text.split(/\s+/);
  const cmd = rawCmd.toLowerCase().split('@')[0];
  return { command: cmd, arg: rest.join(' ').trim() };
}

export function createWebhookDeduplicator(ttlMs = DEDUP_TTL_MS, maxSize = DEDUP_MAX_SIZE) {
  const seen = new Map();

  function sweep(now) {
    for (const [key, expiresAt] of seen) {
      if (expiresAt <= now) {
        seen.delete(key);
      }
    }
    if (seen.size > maxSize) {
      const overflow = seen.size - maxSize;
      let removed = 0;
      for (const k of seen.keys()) {
        seen.delete(k);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }

  return {
    isDuplicate(key) {
      if (!key) return false;
      const now = Date.now();
      const existing = seen.get(key);
      if (existing && existing > now) {
        return true;
      }
      seen.set(key, now + ttlMs);
      if (seen.size > Math.floor(maxSize * 0.8)) {
        sweep(now);
      }
      return false;
    },
    size() {
      return seen.size;
    },
  };
}

export function createBotUpdateHandler({
  db,
  config,
  orderService,
  versionResolver = null,
  notifications = null,
  hub = null,
  maxBotContext = null,
  fetchFn = globalThis.fetch,
  nowFn = () => new Date(),
}) {
  const fallbackVersionTag = String(config?.buildTimestamp || Date.now());
  const dedup = createWebhookDeduplicator();
  const sharedMaxContext = maxBotContext || {
    appTarget: config?.maxBotUsername || config?.miniAppUrl || '',
    contactId: null,
  };
  let maxMeLookupPromise = null;

  async function resolveSharedMaxTarget(explicitTarget = null) {
    if (explicitTarget && typeof explicitTarget === 'object') {
      if (explicitTarget.appTarget) sharedMaxContext.appTarget = explicitTarget.appTarget;
      if (explicitTarget.contactId) sharedMaxContext.contactId = explicitTarget.contactId;
    } else if (typeof explicitTarget === 'string' && explicitTarget.trim()) {
      sharedMaxContext.appTarget = explicitTarget.trim();
    }

    if (!sharedMaxContext.contactId && config.maxBotToken) {
      if (!maxMeLookupPromise) {
        const base = (config.maxApiBase || 'https://platform-api.max.ru').replace(/\/+$/, '');
        maxMeLookupPromise = fetchFn(`${base}/me`, {
          headers: { Authorization: config.maxBotToken },
          signal: AbortSignal.timeout(8000),
        })
          .then(async (res) => (res.ok ? res.json().catch(() => null) : null))
          .then((me) => {
            if (me?.user_id) sharedMaxContext.contactId = me.user_id;
            if (!sharedMaxContext.appTarget && me?.username) sharedMaxContext.appTarget = me.username;
            return sharedMaxContext;
          })
          .catch(() => sharedMaxContext)
          .finally(() => {
            if (!sharedMaxContext.contactId) maxMeLookupPromise = null;
          });
      }
      await maxMeLookupPromise;
    }

    return {
      appTarget: sharedMaxContext.appTarget || config.maxBotUsername || config.miniAppUrl,
      contactId: sharedMaxContext.contactId || null,
    };
  }

  async function getCurrentVersionTag() {
    if (!versionResolver) return fallbackVersionTag;
    const info = await versionResolver.getActiveVersionInfo().catch(() => null);
    return info?.buildTimestamp || fallbackVersionTag;
  }

  async function sendTelegram(method, body) {
    if (!config.telegramBotToken) return;
    try {
      const res = await fetchFn(`https://api.telegram.org/bot${config.telegramBotToken}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok === false) {
        console.error(
          `Telegram webhook call ${method} rejected (${res.status}):`,
          scrubSecrets(data?.description || `HTTP ${res.status}`),
        );
      }
    } catch (err) {
      console.error(`Telegram webhook call ${method} failed:`, scrubSecrets(err));
    }
  }

  async function sendMax(method, pathAndQuery, body) {
    if (!config.maxBotToken) return { ok: false, status: 0 };
    const base = (config.maxApiBase || 'https://platform-api.max.ru').replace(/\/+$/, '');
    try {
      const res = await fetchFn(`${base}${pathAndQuery}`, {
        method,
        headers: {
          Authorization: config.maxBotToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(`MAX API ${method} ${pathAndQuery} -> ${res.status}: ${scrubSecrets(errText)}`);
      }
      return { ok: Boolean(res.ok), status: Number(res.status || 0) };
    } catch (err) {
      console.error(`MAX webhook call ${method} failed:`, scrubSecrets(err));
      return { ok: false, status: 0 };
    }
  }

  async function executeStaffAction(platform, senderUserId, dataString) {
    if (!dataString || !dataString.startsWith('order:')) return { ok: false, reason: 'unknown_action' };
    if (!senderUserId && senderUserId !== 0) return { ok: false, reason: 'forbidden' };
    const [, rawOrderId, action] = dataString.split(':');
    const orderId = Number.parseInt(rawOrderId, 10);
    if (!Number.isFinite(orderId)) return { ok: false, reason: 'invalid_order' };

    const staffUser = await db.upsertPlatformUser({
      platform,
      platformUserId: String(senderUserId),
      firstName: '',
    });
    if (staffUser.role !== 'cook' && staffUser.role !== 'admin') {
      return { ok: false, reason: 'forbidden' };
    }

    try {
      if (action === 'toggle_block') {
        if (staffUser.role !== 'admin') {
          return { ok: false, reason: 'Блокировать клиентов может только владелец' };
        }
        const targetOrder = await db.getOrderById(orderId);
        if (!targetOrder || targetOrder.source === 'window' || !targetOrder.platform || !targetOrder.platformUserId) {
          return { ok: false, reason: 'У этого заказа нет аккаунта клиента' };
        }
        const existingCustomer = await db.getUserByPlatformId?.(
          targetOrder.platform,
          targetOrder.platformUserId,
        );
        const nextBlocked = !Boolean(existingCustomer?.isBlocked);
        const updatedUser = await db.setCustomerBlocked({
          platform: targetOrder.platform,
          platformUserId: targetOrder.platformUserId,
          blocked: nextBlocked,
          reason: nextBlocked ? `Блокировка из заказа #${targetOrder.orderNumber}` : '',
        });
        hub?.syncUserSession?.(updatedUser);
        hub?.broadcastToStaff?.('user:updated', { user: updatedUser });
        if (notifications?.syncStaffOrderMessages) {
          await notifications.syncStaffOrderMessages(targetOrder);
        }
        return {
          ok: true,
          message: nextBlocked ? 'Клиент заблокирован' : 'Клиент разблокирован',
        };
      }
      if (action === 'accept') await orderService.acceptOrder(orderId);
      else if (action === 'delay') await orderService.delayOrder(orderId, 15);
      else if (action === 'ready') await orderService.markOrderReady(orderId);
      else if (action === 'issue') await orderService.issueOrder(orderId);
      else if (action === 'cancel') await orderService.cancelOrder(orderId);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : 'Ошибка действия' };
    }
  }

  async function handleTextCommand({ platform, platformUserId, firstName, username, text }) {
    const cleanText = String(text || '').trim();
    const { command, arg } = parseBotCommand(cleanText);

    const isOtpRequest =
      command === '/code' ||
      command === '/login' ||
      command === '/auth' ||
      /^(код|войти|получить\s+код)$/i.test(cleanText) ||
      (command === '/start' && /^auth(?:_.+)?$/i.test(arg));

    if (isOtpRequest && typeof db.issueLoginCode === 'function') {
      const challengeId = arg.toLowerCase().startsWith('auth_') ? arg.slice(5).trim() : '';
      const issued = await db.issueLoginCode({
        platform,
        platformUserId,
        username,
        firstName,
        challengeId,
        now: nowFn(),
      });
      if (!issued.ok) {
        return { text: issued.error, stopWelcome: true };
      }
      if (platform === 'telegram') {
        return {
          text:
            `🔐 Ваш код для входа на сайт «Любо-Шаурма»: <b><code>${issued.code}</code></b>\n\n` +
            `Код одноразовый и действует 5 минут. Не передавайте его никому.`,
          parseMode: 'HTML',
          stopWelcome: true,
        };
      }
      return {
        text:
          `🔐 Ваш код для входа на сайт «Любо-Шаурма»: ${issued.code}\n\n` +
          `Код одноразовый и действует 5 минут. Не передавайте его никому.`,
        stopWelcome: true,
      };
    }

    if (command === '/id' || command === 'id') {
      return {
        text: `Ваш ID для «Любо-Шаурма» (${platform}): ${platformUserId}\nСкопируйте и вставьте в админку или используйте код привязки /link КОД.`,
        stopWelcome: true,
      };
    }

    const linkCode =
      command === '/link'
        ? arg
        : command === '/start' && arg.toLowerCase().startsWith('link_')
          ? arg.slice(5)
          : '';

    if (linkCode) {
      const res = await db.redeemStaffLinkCode({
        code: linkCode,
        platform,
        platformUserId,
        firstName,
        username,
      });
      if (!res.ok) {
        return { text: `Не удалось привязать профиль: ${res.error}`, stopWelcome: !command.startsWith('/start') };
      }
      if (hub?.syncUserSession) {
        hub.syncUserSession(res.user);
      }
      const roleLabel = res.user.role === 'admin' ? 'Администратор' : 'Повар';
      return {
        text: `Профиль успешно привязан!\nПлатформа: ${platform} (ID ${platformUserId})\nРоль: ${roleLabel}\nУведомления о заказах и сменах теперь будут приходить сюда.`,
        stopWelcome: !command.startsWith('/start'),
      };
    }

    return null;
  }

  function buildTelegramKey(update) {
    if (update?.update_id !== undefined && update?.update_id !== null) {
      return `tg:${update.update_id}`;
    }
    return '';
  }

  function buildMaxKey(update) {
    if (!update || typeof update !== 'object') return '';
    const mid = update.message?.body?.mid;
    const cbId = update.callback?.callback_id;
    const uid = update.user?.user_id || update.message?.sender?.user_id || '';
    const ts = update.timestamp || update.message?.timestamp || '';
    if (cbId) return `max:cb:${cbId}`;
    if (mid) return `max:msg:${mid}`;
    if (update.update_type === 'message_created' && uid && ts) return `max:msg:${uid}:${ts}`;
    if (update.update_type === 'bot_started' && uid && ts) return `max:start:${uid}:${ts}`;
    return '';
  }

  return {
    async handleTelegramUpdate(update) {
      if (!update || typeof update !== 'object') return;
      const dedupKey = buildTelegramKey(update);
      if (dedup.isDuplicate(dedupKey)) return;

      if (update.callback_query) {
        const cq = update.callback_query;
        const result = await executeStaffAction('telegram', cq.from?.id, cq.data);
        await sendTelegram('answerCallbackQuery', {
          callback_query_id: cq.id,
          text: result.ok
            ? result.message || 'Готово'
            : result.reason === 'forbidden'
              ? 'Нет прав для управления заказом'
              : result.reason,
          show_alert: !result.ok,
        });
        return;
      }

      if (update.message?.chat?.id) {
        const fromId = String(update.message.from?.id || update.message.chat.id);
        const firstName = update.message.from?.first_name || 'Гость';
        const username = update.message.from?.username || '';
        notifications?.clearBlockedRecipient('telegram', fromId);

        if (update.message.from?.id) {
          await db.upsertPlatformUser({
            platform: 'telegram',
            platformUserId: fromId,
            firstName,
            username,
          });
        }

        const commandReply = await handleTextCommand({
          platform: 'telegram',
          platformUserId: fromId,
          firstName,
          username,
          text: update.message.text || '',
        });
        if (commandReply) {
          await sendTelegram('sendMessage', {
            chat_id: update.message.chat.id,
            text: commandReply.text,
            ...(commandReply.parseMode ? { parse_mode: commandReply.parseMode } : {}),
          });
          if (commandReply.stopWelcome) {
            return;
          }
        }

        const versionTag = await getCurrentVersionTag();
        await sendTelegram('sendMessage', buildWelcomePayload(update.message.chat.id, config.miniAppUrl, versionTag));
        await sendTelegram('setChatMenuButton', {
          chat_id: update.message.chat.id,
          ...buildMenuButtonPayload(config.miniAppUrl, versionTag),
        });
      }
    },

    async handleMaxUpdate(update, maxTarget) {
      if (!update || typeof update !== 'object') return;
      const dedupKey = buildMaxKey(update);
      if (dedup.isDuplicate(dedupKey)) return;

      if (update.update_type === 'message_callback') {
        const cb = update.callback;
        const result = await executeStaffAction('max', cb?.user?.user_id, cb?.payload);
        if (cb?.callback_id) {
          await sendMax('POST', `/answers?callback_id=${encodeURIComponent(String(cb.callback_id))}`, {
            notification: result.ok
              ? result.message || 'Готово'
              : result.reason === 'forbidden'
                ? 'Нет прав для управления заказом'
                : result.reason,
          });
        }
        return;
      }

      const target = extractMaxReplyTarget(update);
      if (!target) return;
      const userObj = update.user || update.message?.sender;
      const userId = String(userObj?.user_id || target.userId || target.chatId);
      const firstName = userObj?.name || userObj?.first_name || 'Гость';
      const username = userObj?.username || '';
      notifications?.clearBlockedRecipient('max', userId);

      if (userObj?.user_id) {
        await db.upsertPlatformUser({
          platform: 'max',
          platformUserId: String(userObj.user_id),
          firstName,
          username,
        });
      }

      const query = target.userId
        ? `user_id=${encodeURIComponent(String(target.userId))}`
        : `chat_id=${encodeURIComponent(String(target.chatId))}`;

      const msgText =
        update.message?.body?.text ||
        (update.update_type === 'bot_started' && typeof update.payload === 'string' && update.payload.trim()
          ? `/start ${update.payload.trim()}`
          : '');
      const commandReply = await handleTextCommand({
        platform: 'max',
        platformUserId: userId,
        firstName,
        username,
        text: msgText,
      });
      if (commandReply) {
        await sendMax('POST', `/messages?${query}`, { text: commandReply.text });
        if (commandReply.stopWelcome) {
          return;
        }
      }

      const versionTag = await getCurrentVersionTag();
      const resolvedMax = await resolveSharedMaxTarget(maxTarget);
      const appTarget = resolvedMax.appTarget;
      const contactId = resolvedMax.contactId;
      const openAppRes = await sendMax(
        'POST',
        `/messages?${query}`,
        buildMaxWelcomePayload(appTarget, versionTag, { contactId }),
      );
      console.log(
        `MAX update=${update.update_type} user=${userObj?.user_id || target.chatId} open_app_status=${openAppRes.status}`,
      );
      if (openAppRes.status >= 400 && openAppRes.status < 500 && config.miniAppUrl) {
        const fallbackUrl = appendVersionParam(config.miniAppUrl, versionTag);
        const linkRes = await sendMax('POST', `/messages?${query}`, {
          text: WELCOME_TEXT,
          attachments: [
            {
              type: 'inline_keyboard',
              payload: {
                buttons: [[{ type: 'link', text: MENU_CTA_LABEL, url: fallbackUrl }]],
              },
            },
          ],
        });
        console.log(`MAX fallback link_status=${linkRes.status}`);
      }
    },

    getDedupCacheSize() {
      return dedup.size();
    },
  };
}

export function createWebhookRoutes({ config, botHandler }) {
  const router = Router();

  router.post('/telegram/:secret', (req, res) => {
    const headerSecret = req.get('x-telegram-bot-api-secret-token');
    const urlSecretValid = timingSafeSecretEqual(req.params.secret, config.telegramWebhookSecret);
    const legacyUrlValid = timingSafeSecretEqual(req.params.secret, config.botWebhookSecret);
    if (!urlSecretValid && !legacyUrlValid) {
      return res.status(403).json({ error: 'Invalid webhook secret' });
    }
    if (
      headerSecret !== undefined &&
      !timingSafeSecretEqual(headerSecret, config.telegramWebhookSecret) &&
      !timingSafeSecretEqual(headerSecret, config.botWebhookSecret)
    ) {
      return res.status(403).json({ error: 'Invalid Telegram secret header' });
    }

    res.json({ ok: true });
    setImmediate(() => {
      void botHandler.handleTelegramUpdate(req.body).catch((err) => {
        console.error('Background Telegram webhook error:', scrubSecrets(err));
      });
    });
    return undefined;
  });

  router.post('/max/:secret', (req, res) => {
    const headerSecret = req.get('x-max-bot-api-secret');
    const urlSecretValid = timingSafeSecretEqual(req.params.secret, config.maxWebhookSecret);
    const legacyUrlValid = timingSafeSecretEqual(req.params.secret, config.botWebhookSecret);
    if (!urlSecretValid && !legacyUrlValid) {
      return res.status(403).json({ error: 'Invalid webhook secret' });
    }
    if (
      headerSecret !== undefined &&
      !timingSafeSecretEqual(headerSecret, config.maxWebhookSecret) &&
      !timingSafeSecretEqual(headerSecret, config.botWebhookSecret)
    ) {
      return res.status(403).json({ error: 'Invalid MAX secret header' });
    }

    res.json({ ok: true });
    setImmediate(() => {
      void botHandler.handleMaxUpdate(req.body).catch((err) => {
        console.error('Background MAX webhook error:', scrubSecrets(err));
      });
    });
    return undefined;
  });

  return router;
}
