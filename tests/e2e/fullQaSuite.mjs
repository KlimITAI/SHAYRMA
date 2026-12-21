import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';
import { createServerApp } from '../../server/src/app.mjs';
import { parseAdminIds } from '../../server/src/config/env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const FRONTEND_DIST_DIR = path.join(REPO_ROOT, 'frontend', 'dist');

function buildSignedInitData(botToken, userObj) {
  const params = new URLSearchParams();
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  params.set('query_id', 'AAHdF6IQAAAAAN0XohDhrOrc');
  params.set('user', JSON.stringify(userObj));
  const sorted = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(sorted).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

function ensureFrontendBuilt() {
  const indexHtml = path.join(FRONTEND_DIST_DIR, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    execSync('npm run build --prefix frontend', { cwd: REPO_ROOT, stdio: 'inherit' });
  }
}

async function launchBrowser() {
  const candidates = [
    { channel: 'chrome', headless: true },
    { channel: 'msedge', headless: true },
    { headless: true },
  ];
  let lastErr = null;
  for (const opts of candidates) {
    try {
      return await chromium.launch(opts);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Could not launch Chrome, Edge, or Chromium via playwright-core');
}

async function createQaEnvironment() {
  ensureFrontendBuilt();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-qa-loop-'));
  const dbPath = path.join(dir, 'qa.db');
  const tgCalls = [];
  const maxCalls = [];
  let nowMs = Date.parse('2026-12-17T06:00:00Z'); // 13:00 Asia/Novokuznetsk (open hours)

  const spyFetch = async (url, init = {}) => {
    const urlStr = String(url);
    let body = null;
    if (typeof init.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    } else if (init.body && typeof init.body.get === 'function') {
      const doc = init.body.get('document');
      body = {
        isFormData: true,
        chat_id: init.body.get('chat_id'),
        caption: init.body.get('caption'),
        filename: doc?.name || 'document',
        size: doc?.size || 0,
      };
    }

    if (urlStr.includes('api.telegram.org')) {
      const methodMatch = urlStr.match(/\/bot[^/]+\/([^/?]+)/);
      tgCalls.push({
        method: methodMatch ? methodMatch[1] : 'unknown',
        chatId: body?.chat_id !== undefined ? String(body.chat_id) : null,
        text: typeof body?.text === 'string' ? body.text : '',
        body,
      });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, result: { message_id: tgCalls.length } };
        },
        async text() {
          return JSON.stringify({ ok: true, result: { message_id: tgCalls.length } });
        },
      };
    }

    if (urlStr.includes('platform-api.max.ru')) {
      const parsed = new URL(urlStr);
      maxCalls.push({
        method: init.method || 'GET',
        path: parsed.pathname,
        userId: parsed.searchParams.get('user_id'),
        chatId: parsed.searchParams.get('chat_id'),
        text: typeof body?.text === 'string' ? body.text : '',
        body,
      });
      return {
        ok: true,
        status: 200,
        async json() {
          return { message: { body: { mid: `max-${maxCalls.length}` } } };
        },
        async text() {
          return JSON.stringify({ message: { body: { mid: `max-${maxCalls.length}` } } });
        },
      };
    }

    throw new Error(`Unexpected external fetch intercepted in QA spy: ${urlStr}`);
  };

  const config = {
    port: 0,
    dataDir: dir,
    databaseUrl: `file:${dbPath}`,
    sessionSecret: 'qa-loop-session-secret',
    adminPasscode: 'qa-pass-2026',
    adminIds: parseAdminIds('telegram:100'),
    telegramBotToken: 'tg-qa-secret-token',
    maxBotToken: 'max-qa-secret-token',
    maxBotUsername: 'lyubo_qa_bot',
    maxApiBase: 'https://platform-api.max.ru',
    backupChatId: 'telegram-backup-999',
    miniAppUrl: 'http://127.0.0.1/',
    publicUrl: 'http://127.0.0.1',
    botWebhookSecret: 'qa-hook-secret',
    telegramWebhookSecret: 'qa-tg-hook-secret',
    maxWebhookSecret: 'qa-max-hook-secret',
    botMode: 'none',
    buildTimestamp: '1797509424838',
    shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
  };

  const server = http.createServer();
  const runtime = await createServerApp({
    server,
    config,
    fetchFn: spyFetch,
    nowFn: () => new Date(nowMs),
    serveStatic: true,
    frontendDistDir: FRONTEND_DIST_DIR,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await launchBrowser();

  const monitoredErrors = [];
  const allowedHttpScopes = [];

  async function expectHttpStatus(statuses, fn) {
    const scope = { statuses: new Set(Array.isArray(statuses) ? statuses : [statuses]) };
    allowedHttpScopes.push(scope);
    try {
      return await fn();
    } finally {
      const idx = allowedHttpScopes.indexOf(scope);
      if (idx !== -1) allowedHttpScopes.splice(idx, 1);
    }
  }

  function isStatusAllowed(status) {
    return allowedHttpScopes.some((s) => s.statuses.has(status));
  }

  async function openSession({
    name,
    platform = 'telegram',
    userObj,
    viewport = { width: 390, height: 844 },
  }) {
    const context = await browser.newContext({ viewport });

    await context.route('https://telegram.org/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* stub */' }),
    );
    await context.route('https://st.max.ru/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* stub */' }),
    );
    await context.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
    );
    await context.route('https://fonts.gstatic.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'font/woff2', body: '' }),
    );

    const token = platform === 'max' ? config.maxBotToken : config.telegramBotToken;
    const signedInitData = buildSignedInitData(token, userObj);

    await context.addInitScript(
      ({ p, initDataStr, u }) => {
        window.__hapticCalls = [];
        if (p === 'telegram') {
          window.Telegram = {
            WebApp: {
              initData: initDataStr,
              initDataUnsafe: { user: u },
              platform: 'android',
              HapticFeedback: {
                impactOccurred(style) {
                  window.__hapticCalls.push({ sdk: 'telegram', method: 'impact', arg: style });
                },
                notificationOccurred(type) {
                  window.__hapticCalls.push({ sdk: 'telegram', method: 'notification', arg: type });
                },
                selectionChanged() {
                  window.__hapticCalls.push({ sdk: 'telegram', method: 'selection' });
                },
              },
              ready() {},
              expand() {},
              disableVerticalSwipes() {},
              setHeaderColor() {},
              setBackgroundColor() {},
            },
          };
        } else if (p === 'max') {
          window.WebApp = {
            initData: initDataStr,
            initDataUnsafe: { user: u },
            platform: 'android',
            HapticFeedback: {
              impactOccurred(style, disableFallback) {
                window.__hapticCalls.push({ sdk: 'max', method: 'impact', arg: style, disableFallback });
              },
              notificationOccurred(type, disableFallback) {
                window.__hapticCalls.push({ sdk: 'max', method: 'notification', arg: type, disableFallback });
              },
              selectionChanged(disableFallback) {
                window.__hapticCalls.push({ sdk: 'max', method: 'selection', disableFallback });
              },
            },
            ready() {},
            expand() {},
            disableVerticalSwipes() {},
          };
        }
      },
      { p: platform, initDataStr: signedInitData, u: userObj },
    );

    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (allowedHttpScopes.length > 0 && /Failed to load resource|status of 4\d\d/i.test(text)) {
          return;
        }
        monitoredErrors.push(`[${name}] console.error: ${text}`);
      }
    });
    page.on('pageerror', (err) => {
      monitoredErrors.push(`[${name}] pageerror: ${err.message}`);
    });
    page.on('requestfailed', (req) => {
      const errText = req.failure()?.errorText || '';
      if (/ERR_ABORTED/i.test(errText)) return;
      monitoredErrors.push(`[${name}] requestfailed ${req.url()}: ${errText}`);
    });
    page.on('response', (res) => {
      const status = res.status();
      if (status >= 500 || (status >= 400 && !isStatusAllowed(status))) {
        monitoredErrors.push(`[${name}] HTTP ${status} on ${res.request().method()} ${res.url()}`);
      }
    });

    const targetUrl = platform === 'max' ? `${baseUrl}/?platform=max` : `${baseUrl}/?platform=tg`;
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    try {
      await page.getByRole('heading', { name: 'Меню' }).waitFor({ timeout: 10000 });
    } catch (err) {
      if (monitoredErrors.length > 0) {
        throw new Error(`${err.message}\nCaptured browser errors:\n${monitoredErrors.join('\n')}`);
      }
      throw err;
    }

    return {
      context,
      page,
      initData: signedInitData,
      async reopenClean() {
        await context.close();
        return openSession({ name, platform, userObj, viewport });
      },
    };
  }

  return {
    dir,
    dbPath,
    baseUrl,
    config,
    runtime,
    browser,
    tgCalls,
    maxCalls,
    monitoredErrors,
    setNow(isoStr) {
      nowMs = Date.parse(isoStr);
    },
    advanceMs(ms) {
      nowMs += ms;
    },
    expectHttpStatus,
    openSession,
    async stockSnapshot() {
      const list = await runtime.db.listIngredients();
      return Object.fromEntries(list.map((i) => [i.id, i.currentGrams]));
    },
    assertNoCollectedErrors(contextLabel) {
      assert.deepEqual(
        monitoredErrors,
        [],
        `Unexpected browser console/page/HTTP errors during ${contextLabel}`,
      );
    },
    async teardown() {
      await browser.close().catch(() => {});
      await runtime.close().catch(() => {});
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.clientWidth + 1,
    `Horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
  );
}

async function apiProbeFromPage(page, url) {
  return page.evaluate(async (target) => {
    const token = window.localStorage.getItem('lyubo_session_token') || '';
    const res = await fetch(target, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return { status: res.status };
  }, url);
}

describe('Lyubo-Shaurma — Full 3-Session Browser QA Stress Suite (Blocks 1-6)', () => {
  it('executes complete RBAC, storefront/cart, E2E kitchen lifecycle, ready popup, pause/limits/blacklist, admin/stock/shift/MAX, and cleanup cleanly', async () => {
    const env = await createQaEnvironment();
    let sessionA = null;
    let sessionB = null;
    let sessionC = null;
    let sessionMax = null;

    try {
      // Launch 3 independent contexts: Admin (A: tg 100), Candidate Staff (B: tg 200), Customer (C: tg 300)
      sessionA = await env.openSession({
        name: 'SessionA-Admin',
        platform: 'telegram',
        userObj: { id: 100, first_name: 'Клим', username: 'klim_admin' },
      });
      sessionB = await env.openSession({
        name: 'SessionB-Staff',
        platform: 'telegram',
        userObj: { id: 200, first_name: 'Виктор Тест', username: 'viktor_test' },
      });
      sessionC = await env.openSession({
        name: 'SessionC-Client',
        platform: 'telegram',
        userObj: { id: 300, first_name: 'Алексей', username: 'alex_client' },
      });

      // =========================================================================
      // BLOCK 1: RBAC (grant, upgrade, revoke across live sessions + desktop check)
      // =========================================================================
      await assertNoHorizontalOverflow(sessionB.page, 'SessionB initial guest');
      assert.equal(await sessionB.page.getByRole('button', { name: 'Кухня' }).count(), 0);
      assert.equal(await sessionB.page.getByRole('button', { name: 'Админка' }).count(), 0);

      await env.expectHttpStatus([403], async () => {
        const kProbe = await apiProbeFromPage(sessionB.page, '/api/kitchen/orders');
        const aProbe = await apiProbeFromPage(sessionB.page, '/api/admin/staff');
        assert.equal(kProbe.status, 403);
        assert.equal(aProbe.status, 403);
      });

      // Desktop layout sanity check on Admin (1280x800) then switch back to 390x844
      await sessionA.page.setViewportSize({ width: 1280, height: 800 });
      await sessionA.page.getByRole('button', { name: 'Админка' }).click();
      await sessionA.page.getByRole('heading', { name: 'Панель владельца' }).waitFor();
      await assertNoHorizontalOverflow(sessionA.page, 'SessionA desktop 1280x800');
      await sessionA.page.setViewportSize({ width: 390, height: 844 });

      // Session A grants Session B role 'cook' via Persoanl manual ID
      await sessionA.page.getByRole('button', { name: 'Персонал' }).click();
      await sessionA.page.getByRole('button', { name: /Дополнительно: выдача по user_id/ }).click();
      await sessionA.page.getByLabel('Платформа сотрудника').selectOption('telegram');
      await sessionA.page.getByPlaceholder('user_id (из /id в боте)').fill('200');
      await sessionA.page.getByPlaceholder('Имя', { exact: true }).fill('Виктор Повар');
      await sessionA.page.getByLabel('Роль сотрудника').selectOption('cook');
      await sessionA.page.getByRole('button', { name: 'Выдать доступ по ID' }).click();
      await sessionA.page.getByText('Доступ выдан').waitFor();

      // Without reload! Session B sees Кухня live, NOT Админка, and API guards hold
      await sessionB.page.getByRole('button', { name: 'Кухня' }).waitFor({ timeout: 5000 });
      assert.equal(await sessionB.page.getByRole('button', { name: 'Админка' }).count(), 0);
      await sessionB.page.getByRole('button', { name: 'Кухня' }).click();
      await sessionB.page.getByRole('heading', { name: 'Кухня' }).waitFor();
      await sessionB.page.setViewportSize({ width: 1280, height: 800 });
      await assertNoHorizontalOverflow(sessionB.page, 'SessionB KDS desktop 1280x800');
      await sessionB.page.setViewportSize({ width: 390, height: 844 });

      await env.expectHttpStatus([403], async () => {
        const kOk = await apiProbeFromPage(sessionB.page, '/api/kitchen/orders');
        const aBlocked = await apiProbeFromPage(sessionB.page, '/api/admin/staff');
        assert.equal(kOk.status, 200);
        assert.equal(aBlocked.status, 403);
      });

      // Session A upgrades Session B to 'admin'
      await sessionA.page.getByPlaceholder('user_id (из /id в боте)').fill('200');
      await sessionA.page.getByPlaceholder('Имя', { exact: true }).fill('Виктор Админ');
      await sessionA.page.getByLabel('Роль сотрудника').selectOption('admin');
      await sessionA.page.getByRole('button', { name: 'Выдать доступ по ID' }).click();
      await sessionB.page.getByRole('button', { name: 'Админка' }).waitFor({ timeout: 5000 });
      await sessionB.page.getByRole('button', { name: 'Админка' }).click();
      await sessionB.page.getByRole('heading', { name: 'Панель владельца' }).waitFor();

      // Session A revokes Session B completely while Session B sits inside AdminView
      await sessionA.page.getByRole('button', { name: /Удалить доступ Виктор Админ/ }).click();
      await sessionA.page.getByText('Доступ снят').waitFor();

      // Verify Session B loses access immediately (back to storefront, buttons gone, 403 on API)
      await sessionB.page.getByRole('button', { name: 'Кухня' }).waitFor({ state: 'detached', timeout: 5000 });
      assert.equal(await sessionB.page.getByRole('button', { name: 'Админка' }).count(), 0);
      await sessionB.page.getByRole('heading', { name: 'Меню' }).waitFor({ timeout: 5000 });
      await env.expectHttpStatus([403], async () => {
        assert.equal((await apiProbeFromPage(sessionB.page, '/api/kitchen/orders')).status, 403);
        assert.equal((await apiProbeFromPage(sessionB.page, '/api/admin/staff')).status, 403);
      });
      await sessionB.page.reload({ waitUntil: 'networkidle' });
      await sessionB.page.getByRole('heading', { name: 'Меню' }).waitFor();
      assert.equal(await sessionB.page.getByRole('button', { name: 'Кухня' }).count(), 0);

      // Re-grant Cook to Session B for workflow blocks
      await sessionA.page.getByPlaceholder('user_id (из /id в боте)').fill('200');
      await sessionA.page.getByPlaceholder('Имя', { exact: true }).fill('Виктор Повар');
      await sessionA.page.getByLabel('Роль сотрудника').selectOption('cook');
      await sessionA.page.getByRole('button', { name: 'Выдать доступ по ID' }).click();
      await sessionB.page.getByRole('button', { name: 'Кухня' }).waitFor({ timeout: 5000 });
      await sessionB.page.getByRole('button', { name: 'Кухня' }).click();
      await sessionB.page.getByRole('heading', { name: 'Кухня' }).waitFor();

      env.assertNoCollectedErrors('Block 1');

      // =========================================================================
      // BLOCK 2: Storefront & Cart (Session C — click every button at 390x844)
      // =========================================================================
      await assertNoHorizontalOverflow(sessionC.page, 'SessionC Storefront');
      const devFooter = sessionC.page.getByTestId('developer-footer-credit');
      await devFooter.waitFor();
      await devFooter.getByText(/Разработчик Klim/).waitFor();
      assert.equal(await devFooter.getByRole('link', { name: '@im_klim' }).getAttribute('href'), 'https://t.me/im_klim');
      await sessionC.page.getByRole('button', { name: 'Хит', exact: true }).click();
      assert.equal(await sessionC.page.locator('article').count(), 1);
      await sessionC.page.getByRole('button', { name: 'Острые', exact: true }).click();
      assert.equal(await sessionC.page.locator('article').count(), 2);
      await sessionC.page.getByRole('button', { name: 'Сытные', exact: true }).click();
      assert.equal(await sessionC.page.locator('article').count(), 4);
      await sessionC.page.getByRole('button', { name: 'Все', exact: true }).click();
      assert.equal(await sessionC.page.locator('article').count(), 7);

      // Customize Любо-Казачья: remove onion & tomato, add Сыр (+60) & Халапеньо (+30) => 560 ₽
      const kazachyaCard = sessionC.page.locator('article').filter({ hasText: 'Любо-Казачья' }).first();
      await kazachyaCard.getByRole('button', { name: 'Настроить', exact: true }).click();
      const customDialog = sessionC.page.getByRole('dialog', { name: /Любо-Казачья/ });
      await customDialog.waitFor();
      await assertNoHorizontalOverflow(sessionC.page, 'CustomizeSheet');
      await customDialog.getByRole('button', { name: 'Без маринованного лука' }).click();
      await customDialog.getByRole('button', { name: 'Без помидоров' }).click();
      await customDialog.locator('label').filter({ hasText: 'Сыр' }).click();
      await customDialog.locator('label').filter({ hasText: 'Халапеньо' }).click();
      await customDialog.getByRole('button', { name: /Добавить в корзину · 560/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();

      // Quick add cancel -> confirm on Любо-Классика
      const klassikaCard = sessionC.page.locator('article').filter({ hasText: 'Любо-Классика' }).first();
      await klassikaCard.getByRole('button', { name: /В корзину/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Отмена' }).click();
      await klassikaCard.getByRole('button', { name: /В корзину/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();

      // Open Cart, test +/- & drink add/remove, validation, and closing via X
      await sessionC.page.getByRole('button', { name: /Открыть корзину, товаров: 2/ }).click();
      const cartDialog = sessionC.page.getByRole('dialog', { name: 'Ваш заказ' });
      await cartDialog.waitFor();
      await assertNoHorizontalOverflow(sessionC.page, 'CartSheet');

      await cartDialog.getByRole('button', { name: 'Увеличить Любо-Классика' }).click();
      await cartDialog.getByText('1 260 ₽').waitFor(); // 560 + 2*350 = 1260
      await cartDialog.getByRole('button', { name: 'Уменьшить Любо-Классика' }).click();
      await cartDialog.getByText('910 ₽').waitFor(); // back to 560 + 350 = 910
      // Remove line when qty === 1 (trash icon) then re-add cleanly
      await cartDialog.getByRole('button', { name: 'Уменьшить Любо-Классика' }).click();
      await cartDialog.getByText('560 ₽').first().waitFor();
      await cartDialog.getByRole('button', { name: 'Закрыть корзину' }).click();
      await klassikaCard.getByRole('button', { name: /В корзину/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await sessionC.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await cartDialog.waitFor();
      await cartDialog.getByText('910 ₽').waitFor();

      // Add & remove drink
      const teaRow = cartDialog.locator('div.rounded-2xl').filter({ hasText: 'Чай в ассортименте' }).first();
      await teaRow.getByRole('button', { name: 'Добавить', exact: true }).click();
      await cartDialog.getByText('990 ₽').waitFor();
      await cartDialog.getByRole('button', { name: 'Уменьшить Чай в ассортименте' }).click();
      await cartDialog.getByText('910 ₽').waitFor();

      // Validate short phone rejection
      await cartDialog.locator('#order-customer-name').fill('Алексей Клиент');
      await cartDialog.locator('#order-phone').fill('123');
      await cartDialog.getByRole('button', { name: 'Подтвердить заказ' }).click();
      await cartDialog.getByText(/Укажите номер телефона/).waitFor();

      // Fill valid details and test modal close via X then reopen
      await cartDialog.locator('#order-phone').fill('+7 (999) 111-22-33');
      await cartDialog.locator('#order-comment').fill('Побольше соуса QA');
      await cartDialog.getByRole('radio', { name: 'Поесть в зале' }).click();
      await cartDialog.getByRole('radio', { name: 'Самовывоз ко времени' }).click();
      await cartDialog.getByRole('radio', { name: 'Перевод' }).click();
      await cartDialog.getByRole('radio', { name: 'Через 30 мин' }).click();
      await cartDialog.getByRole('radio', { name: 'Через 15 мин' }).click();
      await cartDialog.getByRole('button', { name: 'Закрыть корзину' }).click();
      await sessionC.page.getByRole('dialog', { name: 'Ваш заказ' }).waitFor({ state: 'detached' });

      const tgBlock2Haptics = await sessionC.page.evaluate(() => window.__hapticCalls || []);
      assert.ok(tgBlock2Haptics.some((h) => h.sdk === 'telegram' && h.method === 'impact'), 'Telegram impactOccurred must trigger');
      assert.ok(tgBlock2Haptics.some((h) => h.sdk === 'telegram' && h.method === 'selection'), 'Telegram selectionChanged must trigger');
      assert.ok(tgBlock2Haptics.some((h) => h.sdk === 'telegram' && h.method === 'notification' && h.arg === 'error'), 'Telegram notificationOccurred(error) must trigger on validation failure');

      env.assertNoCollectedErrors('Block 2');

      // =========================================================================
      // BLOCK 3: Full E2E Order Lifecycle (C <-> B <-> A) + Ready Popup + Cancel + Window
      // =========================================================================
      const stockBeforeOrder1 = await env.stockSnapshot();
      await sessionC.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await sessionC.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
      const successModal = sessionC.page.getByRole('dialog', { name: /Заказ передан повару/ });
      await successModal.waitFor();
      const orderNumText = await successModal.getByText(/Заказ #\d+/).innerText();
      const firstOrderNum = Number(orderNumText.replace(/\D/g, ''));
      await successModal.getByRole('button', { name: 'Вернуться в меню' }).click();

      // Real-time WS: appears in Session B Kitchen AND Session A Admin Orders without F5
      const cardB1 = sessionB.page.locator('article').filter({ hasText: `#${firstOrderNum}` }).first();
      await cardB1.waitFor({ timeout: 5000 });
      await sessionA.page.getByRole('button', { name: 'Заказы' }).click();
      await sessionA.page.getByText(`#${firstOrderNum}`).first().waitFor({ timeout: 5000 });

      async function clickKitchenAndMeasure(btn, urlPart, label) {
        await btn.waitFor();
        let reqStartedAt = 0;
        const onReq = (req) => {
          if (req.url().includes(urlPart)) reqStartedAt = Date.now();
        };
        sessionB.page.on('request', onReq);
        const uiStart = Date.now();
        try {
          const [res] = await Promise.all([
            sessionB.page.waitForResponse((r) => r.url().includes(urlPart) && r.status() === 200),
            btn.click(),
          ]);
          const httpMs = reqStartedAt > 0 ? Date.now() - reqStartedAt : Date.now() - uiStart;
          const uiMs = Date.now() - uiStart;
          assert.ok(httpMs < 500, `${label} HTTP response too slow: ${httpMs}ms (ui=${uiMs}ms)`);
          assert.ok(uiMs < 1500, `${label} UI click-to-response too slow: ${uiMs}ms`);
          return res;
        } finally {
          sessionB.page.off('request', onReq);
        }
      }

      // Accept order (< 500 ms HTTP)
      await clickKitchenAndMeasure(cardB1.getByRole('button', { name: 'Принять в работу' }), '/accept', 'Accept');
      await cardB1.getByText('Готовится').waitFor();

      await sessionC.page.getByRole('button', { name: /Мои заказы/ }).click();
      const myOrdersDialog = sessionC.page.getByRole('dialog', { name: 'Мои заказы' });
      await myOrdersDialog.getByText('Готовится').waitFor();
      assert.ok(
        env.tgCalls.some((c) => c.chatId === '300' && /принят в работу/i.test(c.text)),
        'Telegram bot must notify client 300 on preparing',
      );

      // +15 min delay (< 500 ms HTTP)
      await clickKitchenAndMeasure(cardB1.getByRole('button', { name: 'Очередь +15 мин' }), '/delay', 'Delay');
      await myOrdersDialog.getByText(/~30 мин/).waitFor();
      assert.ok(
        env.tgCalls.some((c) => c.chatId === '300' && /увеличено на 15 мин/i.test(c.text)),
        'Telegram bot must notify client 300 on +15m delay',
      );
      await myOrdersDialog.getByRole('button', { name: 'Закрыть мои заказы' }).click();

      // Mark Ready (< 500 ms HTTP) -> stock deducts 1x, Ready popup auto-opens in C, bot notifies 300
      await clickKitchenAndMeasure(cardB1.getByRole('button', { name: 'Заказ готов' }), '/ready', 'Ready');

      const stockAfterReady1 = await env.stockSnapshot();
      // Exact math from seedData.mjs:
      // Kazachya base: chicken 280, lavash 100, veg-mix 80, sauce-signature 35 (onion & tomato REMOVED -> 0!)
      // Addons on Kazachya: cheese +35, jalapeno +20
      // Klassika base: chicken 140, lavash 90, veg-mix 80, cucumber-fresh 25, tomato 35, sauce-signature 30
      assert.equal(stockBeforeOrder1.chicken - stockAfterReady1.chicken, 280 + 140);
      assert.equal(stockBeforeOrder1.lavash - stockAfterReady1.lavash, 100 + 90);
      assert.equal(stockBeforeOrder1['veg-mix'] - stockAfterReady1['veg-mix'], 160);
      assert.equal(stockBeforeOrder1['pickled-onion'] - stockAfterReady1['pickled-onion'], 0);
      assert.equal(stockBeforeOrder1.tomato - stockAfterReady1.tomato, 35); // only Klassika's tomato
      assert.equal(stockBeforeOrder1.cheese - stockAfterReady1.cheese, 35);
      assert.equal(stockBeforeOrder1.jalapeno - stockAfterReady1.jalapeno, 20);

      await sessionC.page.getByRole('dialog', { name: /Ваш заказ готов/i }).waitFor({ timeout: 5000 });
      assert.ok(
        env.tgCalls.some((c) => c.chatId === '300' && /Заказ готов, забирайте/i.test(c.text)),
        'Telegram bot must notify client 300 on ready',
      );

      // Full client re-entry: wipe storage by reopening clean context with only initData for 300
      sessionC = await sessionC.reopenClean();
      const readyDialogReloaded = sessionC.page.getByRole('dialog', { name: /Ваш заказ готов/i });
      await readyDialogReloaded.waitFor({ timeout: 5000 });
      await readyDialogReloaded.getByRole('button', { name: 'Понятно' }).click();
      await readyDialogReloaded.waitFor({ state: 'detached' });
      // Pinned readiness banner stays visible on top
      await sessionC.page.getByText(new RegExp(`Заказ #${firstOrderNum} готов`, 'i')).waitFor();

      // Cook clicks «Выдан» (< 500 ms HTTP) -> C drops banner/popup, order shows 'Выдан', NO double deduction
      await clickKitchenAndMeasure(cardB1.getByRole('button', { name: 'Выдан' }), '/issue', 'Issue');

      await sessionC.page.getByText(new RegExp(`Заказ #${firstOrderNum} готов`, 'i')).waitFor({ state: 'detached', timeout: 5000 });
      await sessionC.page.getByRole('button', { name: /Мои заказы/ }).click();
      await sessionC.page.getByRole('dialog', { name: 'Мои заказы' }).getByText('Выдан').waitFor();
      await sessionC.page.getByRole('dialog', { name: 'Мои заказы' }).getByRole('button', { name: 'Закрыть мои заказы' }).click();

      const stockAfterIssue1 = await env.stockSnapshot();
      assert.deepEqual(stockAfterIssue1, stockAfterReady1, 'Issue must NEVER double-deduct stock');

      // Cancel Order with Reason -> status Cancelled in C, bot notice with reason, stock untouched
      env.advanceMs(16 * 60_000);
      const stockBeforeCancel = await env.stockSnapshot();
      await sessionC.page.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await sessionC.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await sessionC.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
      const cancelOrderModal = sessionC.page.getByRole('dialog', { name: /Заказ передан повару/ });
      await cancelOrderModal.waitFor();
      const cancelOrderNum = Number((await cancelOrderModal.getByText(/Заказ #\d+/).innerText()).replace(/\D/g, ''));
      await cancelOrderModal.getByRole('button', { name: 'Вернуться в меню' }).click();

      const cardCancel = sessionB.page.locator('article').filter({ hasText: `#${cancelOrderNum}` }).first();
      await cardCancel.waitFor({ timeout: 5000 });
      await cardCancel.getByRole('button', { name: 'Отменить' }).click();
      await cardCancel.getByPlaceholder(/Причина отмены/i).fill('Закончилась смена гриля QA');
      await cardCancel.getByRole('button', { name: 'Да, отменить' }).click();
      await cardCancel.waitFor({ state: 'detached', timeout: 5000 });

      await sessionC.page.getByRole('button', { name: /Мои заказы/ }).click();
      const myOrdersCancelDlg = sessionC.page.getByRole('dialog', { name: 'Мои заказы' });
      await myOrdersCancelDlg.getByText('Отменён').first().waitFor();
      await myOrdersCancelDlg.getByText(/Закончилась смена гриля QA/).waitFor();
      await myOrdersCancelDlg.getByRole('button', { name: 'Закрыть мои заказы' }).click();

      assert.ok(
        env.tgCalls.some((c) => c.chatId === '300' && /Закончилась смена гриля QA/.test(c.text)),
        'Bot cancel notice must include cancellation reason',
      );
      assert.deepEqual(await env.stockSnapshot(), stockBeforeCancel, 'Unprepared cancel must not change stock');

      // Window order flow through Ready -> Выдан -> verify in Касса revenue report
      await sessionB.page.getByRole('button', { name: 'Заказ с окна' }).click();
      const winModal = sessionB.page.getByRole('dialog', { name: /Новый заказ/ });
      await winModal.waitFor();
      await winModal.getByRole('button', { name: 'Карта' }).click();
      await winModal.getByRole('button', { name: /Взять в работу/ }).click();
      await winModal.waitFor({ state: 'detached' });

      const winCard = sessionB.page.locator('article').filter({ hasText: 'С окна' }).first();
      await winCard.waitFor();
      await winCard.getByRole('button', { name: 'Сразу готов' }).click();
      await winCard.getByRole('button', { name: 'Выдан' }).click();
      await winCard.waitFor({ state: 'detached', timeout: 5000 });

      await sessionA.page.getByRole('button', { name: 'Касса' }).click();
      await sessionA.page.getByText(/С окна \(оффлайн\)/).waitFor();
      await sessionA.page.getByText('1 зак.').first().waitFor();

      env.assertNoCollectedErrors('Block 3');

      // =========================================================================
      // BLOCK 4: Autofill, Repeat Order, Active Limit (1) & 15m Cooldown, Online Pause, Blacklist
      // =========================================================================
      env.advanceMs(16 * 60_000);
      // Repeat order from history -> autofill + modified items in Cart
      await sessionC.page.getByRole('button', { name: /Мои заказы/ }).click();
      const histDlg = sessionC.page.getByRole('dialog', { name: 'Мои заказы' });
      const issuedCardInHistory = histDlg.locator('div.rounded-2xl').filter({ hasText: `Заказ #${firstOrderNum}` }).first();
      await issuedCardInHistory.getByRole('button', { name: 'Повторить заказ' }).click();

      const repeatCart = sessionC.page.getByRole('dialog', { name: 'Ваш заказ' });
      await repeatCart.waitFor();
      assert.equal(await repeatCart.locator('#order-customer-name').inputValue(), 'Алексей Клиент');
      assert.equal(await repeatCart.locator('#order-phone').inputValue(), '+7 (999) 111-22-33');
      await repeatCart.getByText('910 ₽').waitFor();
      await repeatCart.getByText(/Без маринованного лука/).waitFor();

      // Active orders limit: 1 active order passes, 2nd active order -> 409 conflict
      await repeatCart.getByRole('button', { name: 'Подтвердить заказ' }).click();
      await sessionC.page.getByRole('dialog', { name: /Заказ передан повару/ }).getByRole('button', { name: 'Вернуться в меню' }).click();

      // 2nd active order must fail cleanly with explicit UI & 409 message
      await sessionC.page.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await sessionC.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await env.expectHttpStatus([409], async () => {
        await sessionC.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
        await sessionC.page.getByText(/активн/i).first().waitFor({ timeout: 5000 });
      });
      await sessionC.page.getByRole('button', { name: 'Очистить корзину' }).click();
      await sessionC.page.getByRole('button', { name: 'Закрыть корзину' }).click();

      // Cancel active order via Cook so client hits 15-minute cooldown check
      while ((await sessionB.page.locator('article').filter({ hasText: /Алексей Клиент/ }).count()) > 0) {
        const cCard = sessionB.page.locator('article').filter({ hasText: /Алексей Клиент/ }).first();
        await cCard.getByRole('button', { name: 'Отменить' }).click();
        await cCard.getByRole('button', { name: 'Да, отменить' }).click();
        await sessionB.page.waitForTimeout(150);
      }

      // 15-minute cooldown check: ordering immediately after recent order must return 429
      await sessionC.page.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await sessionC.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await env.expectHttpStatus([429], async () => {
        await sessionC.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
        await sessionC.page.getByText(/Подождите ещё|минут/i).first().waitFor({ timeout: 5000 });
      });
      await sessionC.page.getByRole('button', { name: 'Очистить корзину' }).click();
      await sessionC.page.getByRole('button', { name: 'Закрыть корзину' }).click();

      // Advance past 15-minute cooldown before continuing pause & blacklist checks
      env.advanceMs(16 * 60_000);

      // Online Pause (Завал) -> Session C blocked + API 423 + Window order works -> Resume
      const pausePanelB = sessionB.page.locator('div.rounded-2xl').filter({ hasText: 'Онлайн-приём открыт' }).first();
      await pausePanelB.getByRole('button', { name: /Пауза \(завал\)/ }).click();
      await pausePanelB.getByPlaceholder(/Причина \(например/i).fill('Очередь у гриля');
      await pausePanelB.getByRole('button', { name: '15 мин', exact: true }).click();

      await sessionC.page.getByText(/Приём онлайн-заказов на паузе/i).first().waitFor({ timeout: 5000 });
      await sessionC.page.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await sessionC.page.getByRole('button', { name: /Открыть корзину/ }).click();
      assert.equal(await sessionC.page.getByRole('button', { name: 'Подтвердить заказ' }).isDisabled(), true);
      await env.expectHttpStatus([423], async () => {
        const pausedApiStatus = await sessionC.page.evaluate(async () => {
          const token = window.localStorage.getItem('lyubo_session_token') || '';
          const res = await fetch('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              phone: '+79991112233',
              fulfillment: 'pickup',
              paymentMethod: 'cash',
              requestedWaitMinutes: 15,
              items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
            }),
          });
          return res.status;
        });
        assert.equal(pausedApiStatus, 423);
      });
      await sessionC.page.getByRole('button', { name: 'Закрыть корзину' }).click();

      // Window order passes during pause
      await sessionB.page.getByRole('button', { name: 'Заказ с окна' }).click();
      await sessionB.page.getByRole('dialog', { name: /Новый заказ/ }).getByRole('button', { name: /Взять в работу/ }).click();
      const pauseWin = sessionB.page.locator('article').filter({ hasText: 'С окна' }).first();
      await pauseWin.waitFor();
      await pauseWin.getByRole('button', { name: 'Отменить' }).click();
      await pauseWin.getByRole('button', { name: 'Да, отменить' }).click();

      // Resume online orders -> C banner vanishes & can order
      await sessionB.page.getByRole('button', { name: 'Возобновить приём' }).click();
      await sessionC.page.getByText(/Приём онлайн-заказов на паузе/i).first().waitFor({ state: 'detached', timeout: 5000 });

      // Blacklist client in Session A -> C blocked -> Unblock in Session A -> C can submit
      await sessionA.page.getByRole('button', { name: 'Клиенты' }).click();
      const custCard = sessionA.page.locator('div.rounded-2xl').filter({ hasText: 'ID: 300' }).first();
      await custCard.getByRole('button', { name: 'Заблокировать', exact: true }).click();
      await custCard.getByPlaceholder(/Причина блокировки/i).fill('Ложный заказ QA');
      await custCard.getByRole('button', { name: 'Подтвердить блок' }).click();

      await sessionC.page.getByText(/Ваш аккаунт заблокирован для оформления заказов/i).waitFor({ timeout: 5000 });
      await env.expectHttpStatus([403], async () => {
        const blockedStatus = await sessionC.page.evaluate(async () => {
          const token = window.localStorage.getItem('lyubo_session_token') || '';
          const res = await fetch('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              phone: '+79991112233',
              fulfillment: 'pickup',
              paymentMethod: 'cash',
              requestedWaitMinutes: 15,
              items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
            }),
          });
          return res.status;
        });
        assert.equal(blockedStatus, 403);
      });
      await sessionA.page.getByRole('button', { name: /Разблокировать/i }).first().click();
      await sessionC.page.getByText(/Ваш аккаунт заблокирован для оформления заказов/i).waitFor({ state: 'detached', timeout: 5000 });

      await sessionC.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await sessionC.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
      const unblockedModal = sessionC.page.getByRole('dialog', { name: /Заказ передан повару/ });
      await unblockedModal.waitFor();
      const unblockedNum = Number((await unblockedModal.getByText(/Заказ #\d+/).innerText()).replace(/\D/g, ''));
      await unblockedModal.getByRole('button', { name: 'Вернуться в меню' }).click();
      const unblockedCard = sessionB.page.locator('article').filter({ hasText: `#${unblockedNum}` }).first();
      await unblockedCard.waitFor();
      await unblockedCard.getByRole('button', { name: 'Отменить' }).click();
      await unblockedCard.getByRole('button', { name: 'Да, отменить' }).click();

      env.assertNoCollectedErrors('Block 4');

      // =========================================================================
      // BLOCK 5: All Admin Tabs, Menu Stop/Price, Stock, BlackBox, Shifts/Watchdog & MAX
      // =========================================================================
      // Admin Menu: put Любо-Ананасовая on stop & change Любо-Классика price 350 -> 365 -> verify C -> restore
      await sessionA.page.getByRole('button', { name: 'Меню' }).click();
      const pineappleAdminRow = sessionA.page.locator('div.rounded-xl').filter({ hasText: 'Любо-Ананасовая' }).first();
      await pineappleAdminRow.getByRole('button', { name: 'В продаже' }).click();
      await pineappleAdminRow.getByRole('button', { name: 'На стопе' }).waitFor();

      await sessionA.page.getByRole('button', { name: 'Редактировать Любо-Классика' }).click();
      const priceInput = sessionA.page.getByPlaceholder('Цена (₽)');
      await priceInput.fill('365');
      await sessionA.page.getByRole('button', { name: 'Сохранить блюдо' }).click();

      await sessionC.page.locator('article').filter({ hasText: 'Любо-Классика' }).getByText(/365/).first().waitFor({ timeout: 5000 });
      await sessionC.page.locator('article').filter({ hasText: 'Любо-Ананасовая' }).getByText(/Закончилось/).first().waitFor();

      // Restore original catalog values
      await sessionA.page.locator('div.rounded-xl').filter({ hasText: 'Любо-Ананасовая' }).first().getByRole('button', { name: 'На стопе' }).click();
      await sessionA.page.getByRole('button', { name: 'Редактировать Любо-Классика' }).click();
      await sessionA.page.getByPlaceholder('Цена (₽)').fill('350');
      await sessionA.page.getByRole('button', { name: 'Сохранить блюдо' }).click();
      await sessionC.page.locator('article').filter({ hasText: 'Любо-Классика' }).getByText(/350/).first().waitFor({ timeout: 5000 });

      await sessionA.page.getByRole('button', { name: 'Допы и напитки' }).click();
      await sessionA.page.getByRole('button', { name: 'Техкарты (г)' }).click();

      // Admin Inventory: restock, write-off, thresholds
      await sessionA.page.getByRole('button', { name: 'Склад' }).click();
      await sessionA.page.getByPlaceholder(/Напр\./).fill('0.5');
      await sessionA.page.getByRole('button', { name: 'Добавить приход' }).click();
      await sessionA.page.getByText('Приход успешно записан').waitFor();

      await sessionA.page.getByRole('button', { name: /Списание/ }).click();
      await sessionA.page.getByPlaceholder(/Напр\./).fill('0.1');
      await sessionA.page.getByPlaceholder('Причина списания (обязательно)').fill('QA порча тест');
      await sessionA.page.getByRole('button', { name: 'Списать', exact: true }).click();
      await sessionA.page.getByText(/Списание зафиксировано/).waitFor();

      await sessionA.page.getByRole('button', { name: /Пороги и цены закупки/ }).click();
      await sessionA.page.getByLabel('Закупка ₽/кг Курица-гриль').fill('420');
      const chickenThresholdCard = sessionA.page.locator('div.rounded-xl').filter({ hasText: 'Курица-гриль' }).first();
      await chickenThresholdCard.getByRole('button', { name: 'Сохранить' }).click();
      await chickenThresholdCard.getByText('Сохранено').waitFor();
      await sessionA.page.getByRole('button', { name: /Скрыть пороги и цены/ }).click();

      // Admin Cash / BlackBox / Backups / Shift Close & Stale Ready Watchdog
      // First create an active order and mark it 'ready' (NOT 'issued') so closeShift/watchdog test covers auto-archive
      env.advanceMs(16 * 60_000);
      await sessionC.page.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await sessionC.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await sessionC.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await sessionC.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
      const staleReadyModal = sessionC.page.getByRole('dialog', { name: /Заказ передан повару/ });
      await staleReadyModal.waitFor();
      const staleOrderNum = Number((await staleReadyModal.getByText(/Заказ #\d+/).innerText()).replace(/\D/g, ''));
      await staleReadyModal.getByRole('button', { name: 'Вернуться в меню' }).click();

      const staleCard = sessionB.page.locator('article').filter({ hasText: `#${staleOrderNum}` }).first();
      await staleCard.waitFor();
      await staleCard.getByRole('button', { name: 'Сразу готов' }).click();
      await staleCard.getByRole('button', { name: 'Выдан' }).waitFor(); // confirmed status = 'ready'
      const stockBeforeWatchdog = await env.stockSnapshot();

      // Advance clock +5 hours -> watchdog auto-archives stale ready order without double-deducting stock
      env.advanceMs(5 * 3600 * 1000);
      await env.runtime.runWatchdogTick();
      assert.deepEqual(await env.stockSnapshot(), stockBeforeWatchdog, 'Watchdog auto-archive must not double-deduct');
      const archivedOrder = (await env.runtime.db.listOrders({ status: 'issued' })).find((o) => o.orderNumber === staleOrderNum);
      assert.equal(archivedOrder?.status, 'issued');
      assert.equal(archivedOrder?.autoClosed, true);

      // Admin Backups + BlackBox UI + Close Shift
      await sessionA.page.getByRole('button', { name: 'Касса' }).click();
      await sessionA.page.getByRole('button', { name: 'Бэкапы и откат' }).click();
      await sessionA.page.getByRole('button', { name: 'Снимок склада сейчас' }).click();
      await sessionA.page.getByText(/Снимок склада сохранён/).waitFor();
      await sessionA.page.getByRole('button', { name: 'Создать копию БД' }).click();
      await sessionA.page.getByText(/Создан бэкап БД/).waitFor();
      await sessionA.page.getByRole('button', { name: 'Сверка остатков' }).click();
      await sessionA.page.getByLabel('Фактический остаток Курица-гриль').fill('9500');
      await sessionA.page.getByRole('button', { name: 'Сохранить факт' }).click();
      await sessionA.page.getByText('Сверка остатков сохранена').waitFor();
      await sessionA.page.getByRole('button', { name: 'Касса и смена' }).click();
      await sessionA.page.getByRole('button', { name: 'Закрыть смену' }).click();
      await sessionA.page.getByText(/Смена .* закрыта/).waitFor();

      const backupFiles = fs.readdirSync(path.join(env.dir, 'backups')).filter((f) => f.endsWith('.db'));
      assert.ok(backupFiles.length > 0, 'SQLite backup file must be created on manual/shift_close');
      assert.ok(fs.existsSync(path.join(env.dir, 'stock_snapshots', 'latest.json')), 'BlackBox latest.json must exist');

      // Reset clock back to daytime 13:00 for MAX order check
      env.setNow('2026-12-17T06:00:00Z');

      // Health < 50ms check
      const hStart = Date.now();
      const healthRes = await fetch(`${env.baseUrl}/api/health`);
      const healthMs = Date.now() - hStart;
      assert.equal(healthRes.status, 200);
      assert.ok(healthMs < 50, `/api/health took ${healthMs}ms (>= 50ms)`);
      const healthBody = await healthRes.json();
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.db, 'ok');

      // MAX client (max_id: 400): profile, checkout, status + MAX bot notification
      sessionMax = await env.openSession({
        name: 'SessionD-MAX',
        platform: 'max',
        userObj: { id: 400, name: 'Мария MAX', first_name: 'Мария', username: 'maria_max' },
      });
      await sessionMax.page.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await sessionMax.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await sessionMax.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await sessionMax.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
      const maxSuccess = sessionMax.page.getByRole('dialog', { name: /Заказ передан повару/ });
      await maxSuccess.waitFor();
      const maxOrderNum = Number((await maxSuccess.getByText(/Заказ #\d+/).innerText()).replace(/\D/g, ''));
      await maxSuccess.getByRole('button', { name: 'Вернуться в меню' }).click();
      const overflowAfterSuccess = await sessionMax.page.evaluate(() => document.body.style.overflow);
      assert.notEqual(overflowAfterSuccess, 'hidden', 'Body scroll must unlock after closing CartSheet -> OrderSuccessView');
      const maxHaptics = await sessionMax.page.evaluate(() => window.__hapticCalls || []);
      assert.ok(maxHaptics.some((h) => h.sdk === 'max' && h.method === 'impact' && h.disableFallback === false), 'MAX HapticFeedback.impactOccurred must trigger');
      assert.ok(maxHaptics.some((h) => h.sdk === 'max' && h.method === 'notification' && h.arg === 'success'), 'MAX HapticFeedback.notificationOccurred(success) must trigger on checkout');
      const tgHaptics = await sessionC.page.evaluate(() => window.__hapticCalls || []);
      assert.ok(tgHaptics.some((h) => h.sdk === 'telegram' && h.method === 'impact'), 'Telegram impactOccurred must trigger after reload');
      assert.ok(tgHaptics.some((h) => h.sdk === 'telegram' && h.method === 'notification' && h.arg === 'success'), 'Telegram notificationOccurred(success) must trigger');

      const maxCardB = sessionB.page.locator('article').filter({ hasText: `#${maxOrderNum}` }).first();
      await maxCardB.waitFor();
      await maxCardB.getByRole('button', { name: 'Принять в работу' }).click();
      await maxCardB.getByRole('button', { name: 'Заказ готов' }).click();
      await maxCardB.getByRole('button', { name: 'Выдан' }).click();
      await sessionMax.page.getByText(/Ваш заказ готов/i).waitFor({ state: 'detached' }).catch(() => {});

      assert.ok(
        env.maxCalls.some((c) => c.userId === '400' && /принят в работу/i.test(c.text)),
        'MAX bot must notify max_id 400 on preparing',
      );
      assert.ok(
        env.maxCalls.some((c) => c.userId === '400' && /Заказ готов, забирайте/i.test(c.text)),
        'MAX bot must notify max_id 400 on ready',
      );

      // Verify MAX profile created cleanly in SQLite
      const maxCustomers = await env.runtime.db.listCustomers({ search: '400' });
      assert.ok(maxCustomers.some((u) => u.platform === 'max' && u.platformUserId === '400'));

      env.assertNoCollectedErrors('Block 5');

      // =========================================================================
      // BLOCK 6: Reverse Cleanup (Remove Staff Role B, verify DB/API/UI, clean exit)
      // =========================================================================
      await sessionA.page.getByRole('button', { name: 'Персонал' }).click();
      await sessionA.page.getByPlaceholder('Имя сотрудника').fill('Проверка кода');
      await sessionA.page.getByRole('button', { name: 'Создать код (/link)' }).click();
      await sessionA.page.getByText(/\/link [A-Z0-9]{6}/).waitFor();
      await sessionA.page.getByRole('button', { name: /Удалить доступ Виктор Повар/ }).click();
      await sessionA.page.getByText('Доступ снят').waitFor();

      await sessionB.page.getByRole('button', { name: 'Кухня' }).waitFor({ state: 'detached', timeout: 5000 });
      await env.expectHttpStatus([403], async () => {
        assert.equal((await apiProbeFromPage(sessionB.page, '/api/kitchen/orders')).status, 403);
        assert.equal((await apiProbeFromPage(sessionB.page, '/api/admin/staff')).status, 403);
      });

      const staffList = await env.runtime.db.listStaffDirectory();
      assert.equal(staffList.some((m) => m.platform === 'telegram' && m.platformUserId === '200'), false);

      // Verify clean SQLite record for id=200 has role = 'guest'
      const rawDb = new DatabaseSync(env.dbPath, { readOnly: true });
      const user200 = rawDb.prepare("SELECT role FROM users WHERE platform = 'telegram' AND platform_user_id = '200'").get();
      rawDb.close();
      assert.equal(user200?.role, 'guest');

      env.assertNoCollectedErrors('Block 6');
    } finally {
      await sessionA?.context.close().catch(() => {});
      await sessionB?.context.close().catch(() => {});
      await sessionC?.context.close().catch(() => {});
      await sessionMax?.context.close().catch(() => {});
      await env.teardown();
    }
  });
});

describe('MAX + Telegram Resilience, Blocked SDK, Admin Safe-Area Nav, ID Isolation & Double-Click Guard (E2E)', () => {
  it('handles blocked MAX CDN SDK (<1.5s paint), preserves MAX admin role & nav on 390x844, isolates ID=100, prevents double-click race, and classifies CartSheet errors cleanly', async () => {
    ensureFrontendBuilt();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-max-e2e-'));
    const dbPath = path.join(dir, 'max-e2e.db');
    const tgToken = 'tg-e2e-fault-token';
    const maxToken = 'max-e2e-fault-token';

    const faultSpyFetch = async (url, init = {}) => {
      const urlStr = String(url);
      if (urlStr.includes('platform-api.max.ru')) {
        // Simulate 10s hanging MAX API until backend AbortSignal fires
        return await new Promise((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('MAX hang timeout')), 10_000);
          init.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              const err = new Error('TimeoutError');
              err.name = 'TimeoutError';
              reject(err);
            },
            { once: true },
          );
        });
      }
      if (urlStr.includes('api.telegram.org')) {
        // Simulate upstream HTTP 500 on Telegram API
        return {
          ok: false,
          status: 500,
          headers: new Headers(),
          async json() {
            return { ok: false, error_code: 500, description: 'TG 500 Fault' };
          },
          async text() {
            return '{"ok":false,"error_code":500}';
          },
        };
      }
      throw new Error(`Unexpected fetch in MAX fault E2E: ${urlStr}`);
    };

    const server = http.createServer();
    const runtime = await createServerApp({
      server,
      config: {
        port: 0,
        dataDir: dir,
        databaseUrl: `file:${dbPath}`,
        sessionSecret: 'e2e-fault-session-secret',
        adminPasscode: 'fault-pass-26',
        adminIds: parseAdminIds('telegram:100,max:888'),
        telegramBotToken: tgToken,
        maxBotToken: maxToken,
        maxBotUsername: 'lyubo_e2e_bot',
        maxApiBase: 'https://platform-api.max.ru',
        miniAppUrl: 'http://127.0.0.1/',
        publicUrl: 'http://127.0.0.1',
        botWebhookSecret: 'fault-hook',
        telegramWebhookSecret: 'fault-tg-hook',
        maxWebhookSecret: 'fault-max-hook',
        botMode: 'none',
        shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
      },
      fetchFn: faultSpyFetch,
      nowFn: () => new Date('2026-12-17T06:00:00Z'), // 13:00 open hours
      serveStatic: true,
      frontendDistDir: FRONTEND_DIST_DIR,
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const browser = await launchBrowser();

    const contexts = [];
    try {
      // 1. MAX Guest (id: 100 — same ID as TG admin 100!) with BLOCKED/STALLED external st.max.ru SDK & only #WebAppData hash
      const maxGuestCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(maxGuestCtx);
      const maxGuestPage = await maxGuestCtx.newPage();
      const maxGuestErrors = [];
      maxGuestPage.on('pageerror', (e) => maxGuestErrors.push(e.message));
      // Intercept st.max.ru script and abort cleanly (no window.WebApp SDK at all!)
      await maxGuestPage.route('**/*st.max.ru*/**', (route) => route.abort('timedout'));
      await maxGuestPage.route('**/*fonts.googleapis.com*/**', (route) => route.abort());
      await maxGuestPage.route('**/*fonts.gstatic.com*/**', (route) => route.abort());

      const max100InitData = buildSignedInitData(maxToken, { id: 100, name: 'Гость MAX 100', username: 'max_guest_100' });
      const navStart = Date.now();
      await maxGuestPage.goto(
        `${baseUrl}/#WebAppData=${encodeURIComponent(max100InitData)}&WebAppPlatform=android`,
        { waitUntil: 'domcontentloaded' },
      );
      await maxGuestPage.getByRole('heading', { name: 'Меню' }).waitFor({ timeout: 2500 });
      const paintElapsed = Date.now() - navStart;
      assert.ok(paintElapsed < 1500, `Blocked-SDK MAX storefront must paint quickly (< 1500ms, got ${paintElapsed}ms)`);
      await maxGuestPage.getByTestId('festive-garland').waitFor();
      await maxGuestPage.getByTestId('snowfall-overlay').waitFor();
      await assertNoHorizontalOverflow(maxGuestPage, 'Festive MAX Storefront');
      assert.deepEqual(maxGuestErrors, [], 'No pageerror when st.max.ru SDK is blocked');
      // MAX id:100 MUST be guest (isolated from TG id:100 admin!)
      assert.equal(await maxGuestPage.getByTestId('staff-role-nav').count(), 0);

      // Verify MAX CartSheet shows exact server error on 500 instead of masking it as "нет связи", then succeeds cleanly
      await maxGuestPage.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await maxGuestPage.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await maxGuestPage.getByRole('button', { name: /Открыть корзину/ }).click();

      let failOnce = true;
      await maxGuestPage.route('**/api/orders', async (route) => {
        if (route.request().method() === 'POST' && failOnce) {
          failOnce = false;
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Симуляция ошибки БД 500' }),
          });
          return;
        }
        await route.continue();
      });
      await maxGuestPage.getByRole('button', { name: 'Подтвердить заказ' }).click();
      await maxGuestPage.getByText('Симуляция ошибки БД 500').waitFor({ timeout: 3000 });

      // Retry real checkout now -> succeeds in MAX without phone
      await maxGuestPage.getByRole('button', { name: 'Подтвердить заказ' }).click();
      const maxSuccess = maxGuestPage.getByRole('dialog', { name: /Заказ передан повару/ });
      await maxSuccess.waitFor({ timeout: 4000 });
      const createdOrderNum = Number((await maxSuccess.getByText(/Заказ #\d+/).innerText()).replace(/\D/g, ''));
      await maxSuccess.getByRole('button', { name: 'Вернуться в меню' }).click();

      // 2. MAX Admin (max: 888) on mobile 390x844 — must immediately see Витрина / Кухня / Админка, keep across reload, and pass double-click race
      const maxAdminCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(maxAdminCtx);
      const maxAdminPage = await maxAdminCtx.newPage();
      await maxAdminPage.route('**/*st.max.ru*/**', (route) => route.abort('timedout'));
      const maxAdminErrors = [];
      maxAdminPage.on('pageerror', (e) => maxAdminErrors.push(e.message));
      let acceptRequests = 0;
      maxAdminPage.on('request', (req) => {
        if (req.method() === 'POST' && /\/api\/kitchen\/orders\/\d+\/accept$/.test(req.url())) {
          acceptRequests += 1;
        }
      });

      const max888InitData = buildSignedInitData(maxToken, { id: 888, first_name: 'Шеф MAX', username: 'max_boss' });
      await maxAdminPage.goto(
        `${baseUrl}/#WebAppData=${encodeURIComponent(max888InitData)}&WebAppPlatform=ios`,
        { waitUntil: 'networkidle' },
      );

      const nav = maxAdminPage.getByTestId('staff-role-nav');
      await nav.waitFor({ timeout: 4000 });
      for (const label of ['Витрина', 'Кухня', 'Админка']) {
        const btn = nav.getByRole('button', { name: label });
        await btn.waitFor();
        const box = await btn.boundingBox();
        assert.ok(box && box.width > 40 && box.height >= 34 && box.y >= 0 && box.y + box.height < 260, `Header nav "${label}" boundingBox invalid: ${JSON.stringify(box)}`);
      }
      await assertNoHorizontalOverflow(maxAdminPage, 'MAX Admin 390x844');

      // Reload without hash (simulating WebView reload where sessionStorage preserves WebAppData) -> still admin!
      await maxAdminPage.goto(`${baseUrl}/?platform=max`, { waitUntil: 'networkidle' });
      await maxAdminPage.getByTestId('staff-role-nav').waitFor({ timeout: 4000 });

      // Open Кухня & verify double-click fires ONLY ONE accept request and responds < 500ms despite hanging MAX API
      await maxAdminPage.getByTestId('staff-role-nav').getByRole('button', { name: 'Кухня' }).click();
      const orderCard = maxAdminPage.locator('article').filter({ hasText: `#${createdOrderNum}` }).first();
      await orderCard.waitFor({ timeout: 4000 });

      const acceptBtn = orderCard.getByRole('button', { name: 'Принять в работу' });
      const actionStart = Date.now();
      await acceptBtn.evaluate((el) => {
        el.click();
        el.click();
        el.click();
      });
      await orderCard.getByRole('button', { name: 'Заказ готов' }).waitFor({ timeout: 3000 });
      const actionMs = Date.now() - actionStart;
      assert.equal(acceptRequests, 1, `Triple rapid click must send only 1 accept request (got ${acceptRequests})`);
      assert.ok(actionMs < 1500, `Kitchen accept in browser took ${actionMs}ms while upstream MAX hangs 10s`);

      // Switch to Админка cleanly on MAX
      await maxAdminPage.getByTestId('staff-role-nav').getByRole('button', { name: 'Админка' }).click();
      await maxAdminPage.getByRole('heading', { name: 'Панель владельца' }).waitFor({ timeout: 4000 });
      assert.deepEqual(maxAdminErrors, [], 'No pageerror on MAX Admin session');
    } finally {
      for (const ctx of contexts) {
        await ctx.close().catch(() => {});
      }
      await browser.close().catch(() => {});
      await runtime.close().catch(() => {});
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('authenticates web users via TG & MAX OTP codes, preserves localStorage cart & HttpOnly cookie across reload, handles logout/switch & block toggle, and rejects tampered initData', async () => {
    ensureFrontendBuilt();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-otp-e2e-'));
    const dbPath = path.join(dir, 'otp-e2e.db');
    const tgToken = 'tg-otp-e2e-token';
    const maxToken = 'max-otp-e2e-token';
    let nowMs = new Date('2026-12-17T06:00:00Z').getTime();
    const tgCalls = [];
    const maxCalls = [];

    const otpSpyFetch = async (url, init = {}) => {
      const urlStr = String(url);
      const parsedBody = init.body ? JSON.parse(String(init.body)) : null;
      if (urlStr.includes('api.telegram.org')) {
        const m = urlStr.match(/\/bot[^/]+\/([^/?]+)/);
        tgCalls.push({
          method: m ? m[1] : 'unknown',
          chatId: parsedBody?.chat_id !== undefined ? String(parsedBody.chat_id) : null,
          text: typeof parsedBody?.text === 'string' ? parsedBody.text : '',
          body: parsedBody,
        });
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, result: { message_id: tgCalls.length } };
          },
          async text() {
            return JSON.stringify({ ok: true, result: { message_id: tgCalls.length } });
          },
        };
      }
      if (urlStr.includes('platform-api.max.ru')) {
        const u = new URL(urlStr);
        maxCalls.push({
          method: init.method || 'GET',
          path: u.pathname,
          userId: u.searchParams.get('user_id'),
          text: typeof parsedBody?.text === 'string' ? parsedBody.text : '',
          body: parsedBody,
        });
        return {
          ok: true,
          status: 200,
          async json() {
            return { message: { body: { mid: `max-mid-${maxCalls.length}` } } };
          },
          async text() {
            return JSON.stringify({ message: { body: { mid: `max-mid-${maxCalls.length}` } } });
          },
        };
      }
      throw new Error(`Unexpected fetch in OTP E2E: ${urlStr}`);
    };

    const server = http.createServer();
    const runtime = await createServerApp({
      server,
      config: {
        port: 0,
        dataDir: dir,
        databaseUrl: `file:${dbPath}`,
        sessionSecret: 'otp-e2e-session-secret',
        adminPasscode: 'otp-e2e-pass-26',
        adminIds: parseAdminIds('telegram:100,max:888'),
        telegramBotToken: tgToken,
        telegramBotUsername: 'lyubo_e2e_tg_bot',
        maxBotToken: maxToken,
        maxBotUsername: 'lyubo_e2e_max_bot',
        maxApiBase: 'https://platform-api.max.ru',
        miniAppUrl: 'http://127.0.0.1/',
        publicUrl: 'http://127.0.0.1',
        botWebhookSecret: 'otp-e2e-hook',
        telegramWebhookSecret: 'otp-e2e-tg-hook',
        maxWebhookSecret: 'otp-e2e-max-hook',
        botMode: 'none',
        shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
      },
      fetchFn: otpSpyFetch,
      nowFn: () => new Date(nowMs),
      serveStatic: true,
      frontendDistDir: FRONTEND_DIST_DIR,
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const browser = await launchBrowser();
    const contexts = [];

    const waitForCall = async (arr, pred, timeoutMs = 2500) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = arr.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 25));
      }
      return null;
    };

    try {
      // 1. Web user adds item to cart BEFORE auth -> checkout opens AuthModal -> TG OTP -> cart & HttpOnly cookie survive reload -> place order!
      const webCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(webCtx);
      const webPage = await webCtx.newPage();
      const webErrors = [];
      webPage.on('pageerror', (e) => webErrors.push(e.message));
      await webPage.route('**/*st.max.ru*/**', (route) => route.abort());
      await webPage.route('**/*fonts.googleapis.com*/**', (route) => route.abort());
      await webPage.route('**/*fonts.gstatic.com*/**', (route) => route.abort());

      await webPage.goto(`${baseUrl}/?platform=web`, { waitUntil: 'networkidle' });
      await webPage.getByRole('button', { name: 'Войти через Telegram или MAX' }).waitFor();

      // Add item while unauthenticated
      await webPage.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await webPage.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();

      // Open cart -> click 'Оформить заказ' -> AuthModal appears (cart kept intact)
      await webPage.getByRole('button', { name: /Открыть корзину, товаров: 1/ }).click();
      const guestCartDlg = webPage.getByRole('dialog', { name: 'Ваш заказ' });
      await guestCartDlg.waitFor();
      await guestCartDlg.getByRole('button', { name: 'Оформить заказ' }).click();

      const authDlg = webPage.getByRole('dialog', { name: 'Быстрый вход по коду' });
      await authDlg.waitFor({ timeout: 4000 });
      const tgLinkHref = await authDlg.getByRole('link', { name: /Открыть бота Telegram/ }).getAttribute('href');
      assert.ok(tgLinkHref && tgLinkHref.includes('https://t.me/lyubo_e2e_tg_bot?start=auth_'), `Unexpected TG deep-link: ${tgLinkHref}`);
      const tgChallengeId = new URL(tgLinkHref).searchParams.get('start').replace(/^auth_/, '');

      // Simulate user sending /start auth_<challengeId> to Telegram bot
      tgCalls.length = 0;
      const hookRes = await fetch(`${baseUrl}/api/webhooks/telegram/otp-e2e-tg-hook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          update_id: 95001,
          message: { chat: { id: 7777 }, from: { id: 7777, first_name: 'Веб Клиент', username: 'web_client_77' }, text: `/start auth_${tgChallengeId}` },
        }),
      });
      assert.equal(hookRes.status, 200);
      const otpMsg = await waitForCall(tgCalls, (c) => c.chatId === '7777' && /\d{4}/.test(c.text));
      assert.ok(otpMsg, 'Telegram bot must send 4-digit OTP code');
      const tgOtpCode = otpMsg.text.match(/(\d{4})/)[1];

      // Submit real 4-digit OTP code -> AuthModal closes and CartSheet resumes!
      await authDlg.locator('#auth-otp-code').fill(tgOtpCode);
      await authDlg.getByRole('button', { name: 'Подтвердить и продолжить' }).click();
      await authDlg.waitFor({ state: 'detached', timeout: 4000 });

      const resumedCart = webPage.getByRole('dialog', { name: 'Ваш заказ' });
      await resumedCart.waitFor({ timeout: 4000 });
      await resumedCart.getByText('Любо-Классика').waitFor();
      await resumedCart.getByRole('button', { name: 'Закрыть корзину' }).click();

      // Verify HttpOnly session cookie exists, wipe localStorage token ONLY, and reload -> BOTH auth session AND localStorage cart survive!
      const cookiesAfterAuth = await webCtx.cookies();
      const sessionCookie = cookiesAfterAuth.find((c) => c.name === 'lyubo_session');
      assert.ok(sessionCookie && sessionCookie.httpOnly, 'HttpOnly lyubo_session cookie must be set');

      await webPage.evaluate(() => window.localStorage.removeItem('lyubo_session_token'));
      await webPage.reload({ waitUntil: 'networkidle' });

      const strip = webPage.getByTestId('account-status-strip');
      await strip.waitFor({ timeout: 4000 });
      await strip.getByText(/Telegram/).waitFor();
      await strip.getByText(/@web_client_77/).waitFor();
      await webPage.getByRole('button', { name: /Открыть корзину, товаров: 1/ }).click();

      // Authenticated TG client places order (without phone needed) -> owner TG bot receives @username + ID + inline block toggle
      tgCalls.length = 0;
      await webPage.getByRole('dialog', { name: 'Ваш заказ' }).getByRole('button', { name: 'Подтвердить заказ' }).click();
      const okDlg = webPage.getByRole('dialog', { name: /Заказ передан повару/ });
      await okDlg.waitFor({ timeout: 4000 });
      await okDlg.getByRole('button', { name: 'Вернуться в меню' }).click();

      await runtime.notifications.drain(3000);
      const ownerNotice = await waitForCall(tgCalls, (c) => c.chatId === '100' && /7777/.test(c.text));
      assert.ok(ownerNotice, 'Owner TG must receive order notification');
      assert.match(ownerNotice.text, /@web_client_77/);
      assert.match(ownerNotice.text, /ID:\s*7777/);
      const blockBtn = (ownerNotice.body?.reply_markup?.inline_keyboard?.flat() || []).find((b) =>
        String(b.callback_data || '').endsWith(':toggle_block'),
      );
      assert.ok(blockBtn && /Заблокировать клиента/.test(blockBtn.text), 'Owner notification must include toggle_block button');

      // Add another item, logout via 'Выйти / сменить' -> verify cart stays and user can switch to MAX OTP
      await webPage.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await webPage.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();

      await webPage.getByRole('button', { name: 'Выйти или сменить аккаунт' }).click();
      await webPage.getByRole('button', { name: 'Войти через Telegram или MAX' }).waitFor({ timeout: 4000 });
      await webPage.getByRole('button', { name: /Открыть корзину, товаров: 1/ }).waitFor();

      await webPage.getByRole('button', { name: 'Войти через Telegram или MAX' }).click();
      const switchDlg = webPage.getByRole('dialog', { name: 'Быстрый вход по коду' });
      await switchDlg.waitFor();
      await switchDlg.getByRole('tab', { name: 'MAX' }).click();
      const maxLinkHref = await switchDlg.getByRole('link', { name: /Открыть бота MAX/ }).getAttribute('href');
      assert.ok(maxLinkHref && maxLinkHref.includes('https://max.ru/lyubo_e2e_max_bot?start=auth_'), `Unexpected MAX deep-link: ${maxLinkHref}`);
      const maxChallengeId = new URL(maxLinkHref).searchParams.get('start').replace(/^auth_/, '');

      maxCalls.length = 0;
      await fetch(`${baseUrl}/api/webhooks/max/otp-e2e-max-hook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          update_type: 'bot_started',
          payload: `auth_${maxChallengeId}`,
          chat_id: 8888,
          user: { user_id: 8888, name: 'Веб Макс', username: 'web_max_88' },
        }),
      });
      const maxOtpMsg = await waitForCall(maxCalls, (c) => c.userId === '8888' && /\d{4}/.test(c.text));
      assert.ok(maxOtpMsg, 'MAX bot must send 4-digit OTP code');
      const maxOtpCode = maxOtpMsg.text.match(/(\d{4})/)[1];

      await switchDlg.locator('#auth-otp-code').fill(maxOtpCode);
      await switchDlg.getByRole('button', { name: 'Подтвердить и продолжить' }).click();
      await switchDlg.waitFor({ state: 'detached', timeout: 4000 });
      await webPage.getByTestId('account-status-strip').getByText(/@web_max_88/).waitFor({ timeout: 4000 });
      assert.deepEqual(webErrors, [], 'No pageerror during Web OTP E2E flow');

      // 2. Mini App with tampered initData falls back safely to unauthenticated/OTP mode
      const tamperedCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(tamperedCtx);
      const tamperedPage = await tamperedCtx.newPage();
      await tamperedPage.route('**/*st.max.ru*/**', (route) => route.abort());
      await tamperedPage.route('**/*fonts.googleapis.com*/**', (route) => route.abort());
      await tamperedPage.route('**/*fonts.gstatic.com*/**', (route) => route.abort());

      const badInitData = buildSignedInitData('wrong-bot-token', { id: 9999, first_name: 'Спуфер' });
      await tamperedPage.goto(`${baseUrl}/#tgWebAppData=${encodeURIComponent(badInitData)}`, { waitUntil: 'networkidle' });
      assert.equal(await tamperedPage.getByTestId('account-status-strip').count(), 0);
      await tamperedPage.getByRole('button', { name: 'Войти через Telegram или MAX' }).waitFor();

      await tamperedPage.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await tamperedPage.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await tamperedPage.getByRole('button', { name: /Открыть корзину, товаров: 1/ }).click();
      await tamperedPage.getByRole('dialog', { name: 'Ваш заказ' }).getByRole('button', { name: 'Оформить заказ' }).click();
      await tamperedPage.getByRole('dialog', { name: 'Быстрый вход по коду' }).waitFor({ timeout: 4000 });
    } finally {
      for (const ctx of contexts) {
        await ctx.close().catch(() => {});
      }
      await browser.close().catch(() => {});
      await runtime.close().catch(() => {});
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
