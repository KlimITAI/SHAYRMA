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

function timingSafeSecretEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function createBotUpdateHandler({
  db,
  config,
  orderService,
  versionResolver = null,
  fetchFn = globalThis.fetch,
}) {
  const fallbackVersionTag = String(config?.buildTimestamp || Date.now());
  async function getCurrentVersionTag() {
    if (!versionResolver) return fallbackVersionTag;
    const info = await versionResolver.getActiveVersionInfo().catch(() => null);
    return info?.buildTimestamp || fallbackVersionTag;
  }
  async function sendTelegram(method, body) {
    if (!config.telegramBotToken) return;
    try {
      await fetchFn(`https://api.telegram.org/bot${config.telegramBotToken}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      console.error(`Telegram webhook call ${method} failed:`, err instanceof Error ? err.message : String(err));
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
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(`MAX API ${method} ${pathAndQuery} -> ${res.status}: ${errText}`);
      }
      return { ok: Boolean(res.ok), status: Number(res.status || 0) };
    } catch (err) {
      console.error(`MAX webhook call ${method} failed:`, err instanceof Error ? err.message : String(err));
      return { ok: false, status: 0 };
    }
  }

  async function executeStaffAction(platform, senderUserId, dataString) {
    if (!dataString || !dataString.startsWith('order:')) return { ok: false, reason: 'unknown_action' };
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

    if (action === 'accept') await orderService.acceptOrder(orderId);
    else if (action === 'delay') await orderService.delayOrder(orderId, 15);
    else if (action === 'ready') await orderService.markOrderReady(orderId);
    else if (action === 'cancel') await orderService.cancelOrder(orderId);
    return { ok: true };
  }

  return {
    async handleTelegramUpdate(update) {
      if (!update || typeof update !== 'object') return;
      if (update.callback_query) {
        const cq = update.callback_query;
        const result = await executeStaffAction('telegram', cq.from?.id, cq.data);
        await sendTelegram('answerCallbackQuery', {
          callback_query_id: cq.id,
          text: result.ok ? 'Готово' : 'Нет прав для управления заказом',
          show_alert: !result.ok,
        });
        return;
      }

      if (update.message?.chat?.id) {
        if (update.message.from?.id) {
          await db.upsertPlatformUser({
            platform: 'telegram',
            platformUserId: String(update.message.from.id),
            firstName: update.message.from.first_name || 'Гость',
            username: update.message.from.username || '',
          });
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
      if (update.update_type === 'message_callback') {
        const cb = update.callback;
        const result = await executeStaffAction('max', cb?.user?.user_id, cb?.payload);
        if (cb?.callback_id) {
          await sendMax('POST', `/answers?callback_id=${encodeURIComponent(String(cb.callback_id))}`, {
            notification: result.ok ? 'Готово' : 'Нет прав для управления заказом',
          });
        }
        return;
      }

      const target = extractMaxReplyTarget(update);
      if (!target) return;
      const userObj = update.user || update.message?.sender;
      if (userObj?.user_id) {
        await db.upsertPlatformUser({
          platform: 'max',
          platformUserId: String(userObj.user_id),
          firstName: userObj.name || userObj.first_name || 'Гость',
          username: userObj.username || '',
        });
      }
      const query = target.userId
        ? `user_id=${encodeURIComponent(String(target.userId))}`
        : `chat_id=${encodeURIComponent(String(target.chatId))}`;
      const versionTag = await getCurrentVersionTag();
      const appTarget =
        typeof maxTarget === 'string'
          ? maxTarget
          : maxTarget?.appTarget || config.maxBotUsername || config.miniAppUrl;
      const contactId = typeof maxTarget === 'object' ? maxTarget?.contactId : null;
      const openAppRes = await sendMax(
        'POST',
        `/messages?${query}`,
        buildMaxWelcomePayload(appTarget, versionTag, {
          contactId,
          fallbackLinkUrl: config.miniAppUrl,
        }),
      );
      console.log(
        `MAX update=${update.update_type} user=${userObj?.user_id || target.chatId} open_app_status=${openAppRes.status}`,
      );
      if (!openAppRes.ok && config.miniAppUrl) {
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
  };
}

export function createWebhookRoutes({ config, botHandler }) {
  const router = Router();

  router.post('/telegram/:secret', async (req, res) => {
    if (!timingSafeSecretEqual(req.params.secret, config.botWebhookSecret)) {
      return res.status(403).json({ error: 'Invalid webhook secret' });
    }
    await botHandler.handleTelegramUpdate(req.body);
    return res.json({ ok: true });
  });

  router.post('/max/:secret', async (req, res) => {
    if (!timingSafeSecretEqual(req.params.secret, config.botWebhookSecret)) {
      return res.status(403).json({ error: 'Invalid webhook secret' });
    }
    await botHandler.handleMaxUpdate(req.body, config.maxBotUsername);
    return res.json({ ok: true });
  });

  return router;
}
