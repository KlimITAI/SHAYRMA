import { buildCommandsPayload } from '../../../bot/botLogic.mjs';
import { buildMaxCommandsPayload } from '../../../bot/maxLogic.mjs';
import { resolveEffectiveBotMode } from '../config/env.mjs';
import { scrubSecrets } from '../config/secrets.mjs';

/**
 * Starts Telegram and MAX bot webhook registration or long-polling loops cleanly inside the backend process.
 */
export function startBotWorkers({ config, botHandler, maxBotContext = null, fetchFn = globalThis.fetch }) {
  let stopped = false;
  const effectiveMode = resolveEffectiveBotMode(config);

  const botStatus = {
    configuredMode: config.botMode,
    effectiveMode,
    telegram: {
      configured: Boolean(config.telegramBotToken),
      connected: false,
      mode: config.telegramBotToken ? effectiveMode : 'disabled',
      username: '',
      lastOkAt: null,
      lastError: null,
    },
    max: {
      configured: Boolean(config.maxBotToken),
      connected: false,
      mode: config.maxBotToken ? effectiveMode : 'disabled',
      username: '',
      lastOkAt: null,
      lastError: null,
    },
  };

  if (config.botMode === 'webhook' && effectiveMode !== 'webhook') {
    console.warn(
      `BOT_MODE=webhook requested, but valid HTTPS APP_URL/PUBLIC_URL is missing — falling back to "${effectiveMode}"`,
    );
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

        if (effectiveMode === 'webhook' && config.publicUrl) {
          const webhookUrl = `${config.publicUrl}/api/webhooks/telegram/${config.telegramWebhookSecret}`;
          await tgCall('setWebhook', {
            url: webhookUrl,
            secret_token: config.telegramWebhookSecret,
            allowed_updates: ['message', 'callback_query'],
          });
          botStatus.telegram.connected = true;
          console.log(`Telegram bot webhook configured: @${me.username} -> ${config.publicUrl}/api/webhooks/telegram/[SECRET]`);
          return;
        }

        await tgCall('deleteWebhook', { drop_pending_updates: false });
        botStatus.telegram.connected = true;
        console.log(`Telegram bot polling active: @${me.username} -> ${config.miniAppUrl}`);

        let offset = 0;
        while (!stopped) {
          try {
            const updates = await tgCall('getUpdates', {
              offset,
              timeout: 25,
              allowed_updates: ['message', 'callback_query'],
            });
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
              const cleanMsg = scrubSecrets(pollErr);
              if (/409|terminated by other getUpdates/i.test(cleanMsg)) {
                botStatus.telegram.lastError = 'Ожидание завершения предыдущего процесса polling (409)';
                await new Promise((r) => setTimeout(r, 3500));
                continue;
              }
              botStatus.telegram.connected = false;
              console.error('Telegram poll error:', cleanMsg);
              await new Promise((r) => setTimeout(r, 3000));
            }
          }
        }
      } catch (setupErr) {
        botStatus.telegram.connected = false;
        botStatus.telegram.lastError = scrubSecrets(setupErr);
        if (!stopped) {
          console.error('Telegram setup retry in 3s:', botStatus.telegram.lastError);
          await new Promise((r) => setTimeout(r, 3000));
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

        if (effectiveMode === 'webhook' && config.publicUrl) {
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
          botStatus.max.connected = true;
          console.log(`MAX bot webhook configured: @${botStatus.max.username} -> ${config.publicUrl}/api/webhooks/max/[SECRET]`);
          return;
        }

        for (const sub of existingSubs) {
          if (sub?.url) {
            await maxCall('DELETE', `/subscriptions?url=${encodeURIComponent(sub.url)}`).catch(() => null);
          }
        }

        botStatus.max.connected = true;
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
              botStatus.max.connected = false;
              console.error('MAX poll error:', scrubSecrets(pollErr));
              await new Promise((r) => setTimeout(r, 3000));
            }
          }
        }
      } catch (setupErr) {
        botStatus.max.connected = false;
        botStatus.max.lastError = scrubSecrets(setupErr);
        if (!stopped) {
          console.error('MAX setup retry in 5s:', botStatus.max.lastError);
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    }
  }

  if (effectiveMode !== 'none') {
    void runTelegram();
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
    },
  };
}
