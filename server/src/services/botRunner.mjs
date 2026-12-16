import { buildCommandsPayload, buildMenuButtonPayload } from '../../../bot/botLogic.mjs';
import { buildMaxCommandsPayload } from '../../../bot/maxLogic.mjs';

/**
 * Starts Telegram and MAX bot webhook registration or long-polling loops cleanly inside the backend process.
 */
export function startBotWorkers({ config, botHandler, fetchFn = globalThis.fetch }) {
  let stopped = false;

  async function tgCall(method, body) {
    let lastErr;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetchFn(`https://api.telegram.org/bot${config.telegramBotToken}/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!data.ok) {
          throw new Error(`Telegram ${method}: ${data.description || 'unknown error'}`);
        }
        return data.result;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt === 0 && !stopped && !msg.startsWith('Telegram ')) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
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
    });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : null;
    if (!res.ok) {
      throw new Error(`MAX ${method} ${pathAndQuery} (${res.status})`);
    }
    return parsed;
  }

  async function runTelegram() {
    if (!config.telegramBotToken) return;
    while (!stopped) {
      try {
        const me = await tgCall('getMe', {});
        await tgCall('setMyCommands', buildCommandsPayload());
        await tgCall('setChatMenuButton', buildMenuButtonPayload(config.miniAppUrl));
        const currentBtn = await tgCall('getChatMenuButton', {}).catch(() => null);
        if (currentBtn?.web_app?.url !== config.miniAppUrl) {
          await tgCall('setChatMenuButton', { menu_button: { type: 'default' } }).catch(() => null);
          await tgCall('setChatMenuButton', buildMenuButtonPayload(config.miniAppUrl));
        }

        if (config.botMode === 'webhook' && config.publicUrl) {
          await tgCall('setWebhook', {
            url: `${config.publicUrl}/api/webhooks/telegram/${config.botWebhookSecret}`,
            allowed_updates: ['message', 'callback_query'],
          });
          console.log(`Telegram bot webhook configured: @${me.username}`);
          return;
        }

        await tgCall('deleteWebhook', { drop_pending_updates: false });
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
              offset = update.update_id + 1;
              await botHandler.handleTelegramUpdate(update);
            }
          } catch (pollErr) {
            if (!stopped) {
              console.error('Telegram poll error:', pollErr instanceof Error ? pollErr.message : String(pollErr));
              await new Promise((r) => setTimeout(r, 3000));
            }
          }
        }
      } catch (setupErr) {
        if (!stopped) {
          console.error('Telegram setup retry in 3s:', setupErr instanceof Error ? setupErr.message : String(setupErr));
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
        try {
          await maxCall('PATCH', '/me', { commands: buildMaxCommandsPayload() });
        } catch {
          // Optional command metadata on MAX
        }

        if (config.botMode === 'webhook' && config.publicUrl) {
          await maxCall('POST', '/subscriptions', {
            url: `${config.publicUrl}/api/webhooks/max/${config.botWebhookSecret}`,
            update_types: ['message_created', 'bot_started', 'message_callback'],
            secret: config.botWebhookSecret,
          });
          console.log(`MAX bot webhook configured: @${me?.username || me?.user_id}`);
          return;
        }

        console.log(`MAX bot polling active: @${me?.username || me?.user_id} -> ${appTarget}`);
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
            for (const update of res?.updates || []) {
              await botHandler.handleMaxUpdate(update, appTarget);
            }
          } catch (pollErr) {
            if (!stopped) {
              console.error('MAX poll error:', pollErr instanceof Error ? pollErr.message : String(pollErr));
              await new Promise((r) => setTimeout(r, 3000));
            }
          }
        }
      } catch (setupErr) {
        if (!stopped) {
          console.error('MAX setup retry in 5s:', setupErr instanceof Error ? setupErr.message : String(setupErr));
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    }
  }

  if (config.botMode !== 'none') {
    void runTelegram();
    void runMax();
  }

  return {
    stop() {
      stopped = true;
    },
  };
}
