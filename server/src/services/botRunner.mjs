import { buildCommandsPayload } from '../../../bot/botLogic.mjs';
import { buildMaxCommandsPayload } from '../../../bot/maxLogic.mjs';
import { resolveEffectiveBotMode } from '../config/env.mjs';
import { scrubSecrets } from '../config/secrets.mjs';

/**
 * Starts Telegram and MAX bot webhook registration or long-polling loops cleanly inside the backend process.
 */
export function startBotWorkers({
  config,
  botHandler,
  maxBotContext = null,
  fetchFn = globalThis.fetch,
  webhookHealthIntervalMs = 5_000,
  onBotStateChange = null,
}) {
  let stopped = false;
  const activeTimers = new Set();
  const hasBeenConnected = { telegram: false, max: false };
  const sleepInterruptible = (ms) =>
    new Promise((resolve) => {
      if (stopped) {
        resolve();
        return;
      }
      const t = setTimeout(() => {
        activeTimers.delete(t);
        resolve();
      }, ms);
      if (typeof t.unref === 'function') t.unref();
      activeTimers.add(t);
    });

  const telegramEffectiveMode = resolveEffectiveBotMode(config, config.telegramBotMode || config.botMode);
  const maxEffectiveMode = resolveEffectiveBotMode(config, config.maxBotMode || config.botMode);
  const effectiveMode =
    telegramEffectiveMode === maxEffectiveMode
      ? telegramEffectiveMode
      : `${telegramEffectiveMode}+${maxEffectiveMode}`;

  const botStatus = {
    configuredMode: config.botMode,
    effectiveMode,
    telegram: {
      configured: Boolean(config.telegramBotToken),
      connected: false,
      mode: config.telegramBotToken ? telegramEffectiveMode : 'disabled',
      username: '',
      lastOkAt: null,
      lastError: null,
    },
    max: {
      configured: Boolean(config.maxBotToken),
      connected: false,
      mode: config.maxBotToken ? maxEffectiveMode : 'disabled',
      username: '',
      lastOkAt: null,
      lastError: null,
    },
  };

  if (config.botMode === 'webhook' && telegramEffectiveMode !== 'webhook' && maxEffectiveMode !== 'webhook') {
    console.warn(
      `BOT_MODE=webhook requested, but valid HTTPS APP_URL/PUBLIC_URL is missing — falling back to "${effectiveMode}"`,
    );
  }

  function markBotConnection(platform, nextConnected, detail = null) {
    const slot = botStatus[platform];
    if (!slot) return;
    const prev = slot.connected;
    slot.connected = nextConnected;
    if (nextConnected) {
      const recovered = hasBeenConnected[platform] && prev === false;
      hasBeenConnected[platform] = true;
      if (recovered && typeof onBotStateChange === 'function') {
        void onBotStateChange({ platform, state: 'recovered', mode: slot.mode, detail });
      }
      return;
    }
    if (hasBeenConnected[platform] && prev === true && typeof onBotStateChange === 'function') {
      void onBotStateChange({ platform, state: 'down', mode: slot.mode, detail });
    }
  }

  function refreshAggregateEffectiveMode() {
    const modes = [];
    if (botStatus.telegram.configured) modes.push(botStatus.telegram.mode);
    if (botStatus.max.configured) modes.push(botStatus.max.mode);
    if (modes.length === 0) return;
    botStatus.effectiveMode = modes.every((m) => m === modes[0]) ? modes[0] : modes.join('+');
  }

  function isUnhealthyWebhookInfo(info, expectedUrl = '', minErrorSec = 0) {
    if (!info || typeof info !== 'object') return false;
    if (expectedUrl && info.url && info.url !== expectedUrl) return false;
    const pending = Number(info.pending_update_count || 0);
    const errMsg = typeof info.last_error_message === 'string' ? info.last_error_message.trim() : '';
    if (!errMsg) return false;
    if (pending > 0) return true;
    const errDate = Number(info.last_error_date || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    const recentErr = errDate > 0 && nowSec - errDate < 1800 && (!minErrorSec || errDate >= minErrorSec);
    return recentErr && /timed out|timeout|connection|ssl|certificate|host|refused|reset|bad gateway|502|503|504/i.test(errMsg);
  }

  async function tgCall(method, body) {
    let lastErr;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetchFn(`https://api.telegram.org/bot${config.telegramBotToken}/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
        });
        const data = await res.json();
        if (!data.ok) {
          throw new Error(`Telegram ${method}: ${data.description || 'unknown error'}`);
        }
        botStatus.telegram.lastOkAt = new Date().toISOString();
        botStatus.telegram.lastError = null;
        return data.result;
      } catch (err) {
        lastErr = err;
        const msg = scrubSecrets(err);
        if (attempt === 0 && !stopped && !msg.startsWith('Telegram ')) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        botStatus.telegram.lastError = msg;
        throw err;
      }
    }
    throw lastErr;
  }

  async function maxCall(method, pathAndQuery, body) {
    const res = await fetchFn(`${config.maxApiBase}${pathAndQuery}`, {
      method,
      headers: {
        Authorization: config.maxBotToken,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      botStatus.max.lastError = `MAX ${method} ${pathAndQuery} (${res.status})`;
      throw new Error(botStatus.max.lastError);
    }
    botStatus.max.lastOkAt = new Date().toISOString();
    botStatus.max.lastError = null;
    return parsed;
  }

  async function runTelegram() {
    if (!config.telegramBotToken) return;
    while (!stopped) {
      try {
        const me = await tgCall('getMe', {});
        botStatus.telegram.username = me?.username || '';
        await tgCall('setMyCommands', buildCommandsPayload());
        await tgCall('setChatMenuButton', { menu_button: { type: 'default' } });

        if (telegramEffectiveMode === 'webhook' && config.publicUrl) {
          const webhookUrl = `${config.publicUrl}/api/webhooks/telegram/${config.telegramWebhookSecret}`;
          const existingInfo = await tgCall('getWebhookInfo', {}).catch(() => null);
          let fallbackToPolling = false;
          if (isUnhealthyWebhookInfo(existingInfo, webhookUrl)) {
            fallbackToPolling = true;
            botStatus.telegram.lastError = `Webhook delivery failing (${existingInfo.last_error_message}), using polling`;
            console.log(
              `Telegram webhook unhealthy on startup (${existingInfo.last_error_message}, pending=${existingInfo.pending_update_count || 0}) — falling back to polling`,
            );
          } else {
            const configuredAtSec = Math.floor(Date.now() / 1000) - 2;
            await tgCall('setWebhook', {
              url: webhookUrl,
              secret_token: config.telegramWebhookSecret,
              allowed_updates: ['message', 'callback_query'],
            });
            botStatus.telegram.mode = 'webhook';
            refreshAggregateEffectiveMode();
            markBotConnection('telegram', true);
            console.log(
              `Telegram bot webhook configured: @${me.username} -> ${config.publicUrl}/api/webhooks/telegram/[SECRET]`,
            );
            while (!stopped) {
              await sleepInterruptible(webhookHealthIntervalMs);
              if (stopped) return;
              const healthInfo = await tgCall('getWebhookInfo', {}).catch(() => null);
              if (isUnhealthyWebhookInfo(healthInfo, webhookUrl, configuredAtSec)) {
                fallbackToPolling = true;
                botStatus.telegram.lastError = `Webhook delivery failing (${healthInfo.last_error_message}), switched to polling`;
                console.log(
                  `Telegram webhook delivery stalled (${healthInfo.last_error_message}, pending=${healthInfo.pending_update_count || 0}) — switching Telegram bot to long-polling`,
                );
                break;
              }
            }
          }
          if (!fallbackToPolling) return;
        }

        botStatus.telegram.mode = 'polling';
        refreshAggregateEffectiveMode();
        await tgCall('deleteWebhook', { drop_pending_updates: false });
        markBotConnection('telegram', true);
        console.log(`Telegram bot polling active: @${me.username} -> ${config.miniAppUrl}`);

        let offset = 0;
        while (!stopped) {
          try {
            const updates = await tgCall('getUpdates', {
              offset,
              timeout: 25,
              allowed_updates: ['message', 'callback_query'],
            });
            markBotConnection('telegram', true);
            for (const update of updates) {
              offset = Math.max(offset, Number(update.update_id || 0) + 1);
            }
            if (updates.length > 0) {
              await Promise.allSettled(
                updates.map((update) => botHandler.handleTelegramUpdate(update)),
              );
            }
          } catch (pollErr) {
            if (!stopped) {
              const cleanMsg = scrubSecrets(pollErr instanceof Error ? pollErr.message || pollErr.name : pollErr);
              if (/409|terminated by other getUpdates/i.test(cleanMsg)) {
                botStatus.telegram.lastError = 'Ожидание завершения предыдущего процесса polling (409)';
                await sleepInterruptible(3500);
                continue;
              }
              markBotConnection('telegram', false, cleanMsg);
              console.warn('Telegram poll error:', cleanMsg);
              await sleepInterruptible(3000);
            }
          }
        }
      } catch (setupErr) {
        const cleanErr = scrubSecrets(setupErr instanceof Error ? setupErr.message || setupErr.name : setupErr);
        botStatus.telegram.lastError = cleanErr;
        markBotConnection('telegram', false, cleanErr);
        if (!stopped) {
          console.warn('Telegram setup retry in 3s:', botStatus.telegram.lastError);
          await sleepInterruptible(3000);
        }
      }
    }
  }

  async function runMax() {
    if (!config.maxBotToken) return;
    while (!stopped) {
      try {
        const me = await maxCall('GET', '/me');
        const appTarget = config.maxBotUsername || me?.username || config.miniAppUrl;
        const maxTarget = { appTarget, contactId: me?.user_id || null };
        if (maxBotContext) {
          maxBotContext.appTarget = appTarget;
          maxBotContext.contactId = me?.user_id || null;
        }
        botStatus.max.username = me?.username || String(me?.user_id || '');
        try {
          await maxCall('PATCH', '/me', { commands: buildMaxCommandsPayload() });
        } catch {
          // MAX API PATCH /me commands update is optional if already configured in partner console
        }

        const existingSubsRes = await maxCall('GET', '/subscriptions').catch(() => null);
        const existingSubs = Array.isArray(existingSubsRes?.subscriptions)
          ? existingSubsRes.subscriptions
          : [];

        if (maxEffectiveMode === 'webhook' && config.publicUrl) {
          const webhookUrl = `${config.publicUrl}/api/webhooks/max/${config.maxWebhookSecret}`;
          let hasExactSub = false;
          for (const sub of existingSubs) {
            if (sub?.url === webhookUrl) {
              hasExactSub = true;
            } else if (sub?.url) {
              await maxCall('DELETE', `/subscriptions?url=${encodeURIComponent(sub.url)}`).catch(() => null);
            }
          }
          if (!hasExactSub) {
            await maxCall('POST', '/subscriptions', {
              url: webhookUrl,
              update_types: ['message_created', 'bot_started', 'message_callback'],
              secret: config.maxWebhookSecret,
            });
          }
          markBotConnection('max', true);
          console.log(`MAX bot webhook configured: @${botStatus.max.username} -> ${config.publicUrl}/api/webhooks/max/[SECRET]`);
          return;
        }

        for (const sub of existingSubs) {
          if (sub?.url) {
            await maxCall('DELETE', `/subscriptions?url=${encodeURIComponent(sub.url)}`).catch(() => null);
          }
        }

        markBotConnection('max', true);
        console.log(`MAX bot polling active: @${botStatus.max.username} -> ${appTarget}`);
        let marker = null;
        while (!stopped) {
          try {
            const params = new URLSearchParams({
              timeout: '25',
              types: 'bot_started,message_created,message_callback',
            });
            if (marker !== null) params.set('marker', String(marker));
            const res = await maxCall('GET', `/updates?${params.toString()}`);
            markBotConnection('max', true);
            if (res?.marker !== undefined && res?.marker !== null) {
              marker = res.marker;
            }
            const batch = Array.isArray(res?.updates) ? res.updates : [];
            if (batch.length > 0) {
              await Promise.allSettled(
                batch.map((update) => botHandler.handleMaxUpdate(update, maxTarget)),
              );
            }
          } catch (pollErr) {
            if (!stopped) {
              const cleanErr = scrubSecrets(pollErr instanceof Error ? pollErr.message || pollErr.name : pollErr);
              markBotConnection('max', false, cleanErr);
              console.warn('MAX poll error:', cleanErr);
              await sleepInterruptible(3000);
            }
          }
        }
      } catch (setupErr) {
        const cleanErr = scrubSecrets(setupErr instanceof Error ? setupErr.message || setupErr.name : setupErr);
        botStatus.max.lastError = cleanErr;
        markBotConnection('max', false, cleanErr);
        if (!stopped) {
          console.warn('MAX setup retry in 5s:', botStatus.max.lastError);
          await sleepInterruptible(5000);
        }
      }
    }
  }

  if (telegramEffectiveMode !== 'none') {
    void runTelegram();
  }
  if (maxEffectiveMode !== 'none') {
    void runMax();
  }

  return {
    getStatus() {
      return {
        configuredMode: botStatus.configuredMode,
        effectiveMode: botStatus.effectiveMode,
        telegram: { ...botStatus.telegram },
        max: { ...botStatus.max },
      };
    },
    stop() {
      stopped = true;
      for (const timer of activeTimers) {
        clearTimeout(timer);
      }
      activeTimers.clear();
    },
  };
}
