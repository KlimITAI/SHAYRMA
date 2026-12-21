import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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
  if (!fs.existsSync(path.join(FRONTEND_DIST_DIR, 'index.html'))) {
    execSync('npm run build --prefix frontend', { cwd: REPO_ROOT, stdio: 'inherit' });
  }
}

async function launchBrowser() {
  for (const opts of [{ channel: 'chrome', headless: true }, { channel: 'msedge', headless: true }, { headless: true }]) {
    try {
      return await chromium.launch(opts);
    } catch {
      // Try next browser binary
    }
  }
  throw new Error('Could not launch Chrome/Edge/Chromium');
}

async function assertNoHorizontalOverflow(page, label) {
  const m = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(m.scrollWidth <= m.clientWidth + 1, `Horizontal overflow at ${label}: ${m.scrollWidth} > ${m.clientWidth}`);
}

describe('Lyubo-Shaurma — 6-Session Live TG+MAX Matrix, Safe-Area Header, Ready-Cancel Return/Writeoff, WS Resync & Schedule Clock', () => {
  it('runs 6 simultaneous sessions across TG/MAX, KDS recipes/stock/cancel-return/writeoff, WS reconnect, XSS safety, and schedule cutoff cleanly', async () => {
    ensureFrontendBuilt();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-6sess-'));
    const dbPath = path.join(dir, 'matrix6.db');
    const tgCalls = [];
    const maxCalls = [];
    let nowMs = Date.parse('2026-12-17T06:00:00Z'); // 13:00 Asia/Novokuznetsk

    const spyFetch = async (url, init = {}) => {
      const urlStr = String(url);
      let body = null;
      if (typeof init.body === 'string') {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      }
      if (urlStr.includes('api.telegram.org')) {
        const m = urlStr.match(/\/bot[^/]+\/([^/?]+)/);
        tgCalls.push({
          method: m ? m[1] : 'unknown',
          chatId: body?.chat_id !== undefined ? String(body.chat_id) : null,
          text: typeof body?.text === 'string' ? body.text : '',
          body,
        });
        return {
          ok: true,
          status: 200,
          async json() { return { ok: true, result: { message_id: tgCalls.length } }; },
          async text() { return JSON.stringify({ ok: true, result: { message_id: tgCalls.length } }); },
        };
      }
      if (urlStr.includes('platform-api.max.ru')) {
        const u = new URL(urlStr);
        maxCalls.push({
          method: init.method || 'GET',
          userId: u.searchParams.get('user_id'),
          text: typeof body?.text === 'string' ? body.text : '',
          body,
        });
        return {
          ok: true,
          status: 200,
          async json() { return { message: { body: { mid: `max-${maxCalls.length}` } } }; },
          async text() { return JSON.stringify({ message: { body: { mid: `max-${maxCalls.length}` } } }); },
        };
      }
      throw new Error(`Unexpected fetch: ${urlStr}`);
    };

    const config = {
      port: 0,
      dataDir: dir,
      databaseUrl: `file:${dbPath}`,
      sessionSecret: 'six-sess-secret',
      adminPasscode: 'six-pass-26',
      adminIds: parseAdminIds('telegram:100,max:888'),
      telegramBotToken: 'tg-6sess-token',
      maxBotToken: 'max-6sess-token',
      maxBotUsername: 'lyubo_6sess_bot',
      maxApiBase: 'https://platform-api.max.ru',
      miniAppUrl: 'http://127.0.0.1/',
      publicUrl: 'http://127.0.0.1',
      botWebhookSecret: 'six-hook-secret',
      telegramWebhookSecret: 'six-tg-secret',
      maxWebhookSecret: 'six-max-secret',
      botMode: 'none',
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
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const browser = await launchBrowser();

    const monitoredErrors = [];
    const allowedStatuses = new Set();
    const contexts = [];

    async function spawnSession({
      name,
      platform,
      userObj,
      viewport = { width: 390, height: 844 },
      safeAreaTop = 0,
    }) {
      const ctx = await browser.newContext({ viewport });
      contexts.push(ctx);
      await ctx.route('https://telegram.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
      await ctx.route('https://st.max.ru/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
      await ctx.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
      await ctx.route('https://fonts.gstatic.com/**', (r) => r.fulfill({ status: 200, contentType: 'font/woff2', body: '' }));

      const token = platform === 'max' ? config.maxBotToken : config.telegramBotToken;
      const initData = buildSignedInitData(token, userObj);
      await ctx.addInitScript(
        ({ p, initDataStr, u, safeTop }) => {
          if (p === 'telegram') {
            window.Telegram = {
              WebApp: {
                initData: initDataStr,
                initDataUnsafe: { user: u },
                platform: 'ios',
                safeAreaInset: safeTop > 0 ? { top: safeTop, bottom: 20 } : undefined,
                ready() {},
                expand() {},
                disableVerticalSwipes() {},
                setHeaderColor() {},
                setBackgroundColor() {},
              },
            };
          } else {
            window.WebApp = {
              initData: initDataStr,
              initDataUnsafe: { user: u },
              platform: 'android',
              safeAreaInset: safeTop > 0 ? { top: safeTop, bottom: 20 } : undefined,
              ready() {},
              expand() {},
              disableVerticalSwipes() {},
            };
          }
        },
        { p: platform, initDataStr: initData, u: userObj, safeTop: safeAreaTop },
      );

      const page = await ctx.newPage();
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          if (allowedStatuses.size > 0 && /Failed to load resource|status of (4\d\d|502)/i.test(text)) return;
          monitoredErrors.push(`[${name}] console.error: ${text}`);
        }
      });
      page.on('pageerror', (e) => monitoredErrors.push(`[${name}] pageerror: ${e.message}`));
      page.on('requestfailed', (req) => {
        const errText = req.failure()?.errorText || '';
        if (/ERR_ABORTED|ERR_INTERNET_DISCONNECTED/i.test(errText)) return;
        monitoredErrors.push(`[${name}] requestfailed ${req.url()}: ${errText}`);
      });
      page.on('response', (res) => {
        const st = res.status();
        if (st >= 500 || (st >= 400 && !allowedStatuses.has(st))) {
          monitoredErrors.push(`[${name}] HTTP ${st} on ${res.request().method()} ${res.url()}`);
        }
      });

      await page.goto(`${baseUrl}/?platform=${platform === 'max' ? 'max' : 'tg'}`, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: 'Меню' }).waitFor({ timeout: 8000 });
      return { ctx, page, name };
    }

    try {
      // Pre-seed cook rights: telegram:200 direct, max:200 will link via /link code
      const [tgAdmin, tgCook, tgClient, maxClientCollision, maxCook, maxAdmin] = await Promise.all([
        spawnSession({
          name: 'S1-TG-Admin',
          platform: 'telegram',
          userObj: { id: 100, first_name: 'Клим' },
          viewport: { width: 390, height: 844 },
          safeAreaTop: 44,
        }),
        spawnSession({
          name: 'S2-TG-Cook',
          platform: 'telegram',
          userObj: { id: 200, first_name: 'Артём Повар' },
          viewport: { width: 390, height: 844 },
        }),
        spawnSession({
          name: 'S3-TG-Client',
          platform: 'telegram',
          userObj: { id: 300, first_name: 'Иван TG' },
          viewport: { width: 390, height: 844 },
        }),
        spawnSession({
          name: 'S4-MAX-Client-ID100',
          platform: 'max',
          userObj: { id: 100, name: 'Макс Клиент 100' },
          viewport: { width: 390, height: 844 },
        }),
        spawnSession({
          name: 'S5-MAX-Cook-Desktop',
          platform: 'max',
          userObj: { id: 200, name: 'Саша MAX Повар' },
          viewport: { width: 1280, height: 800 },
        }),
        spawnSession({
          name: 'S6-MAX-Admin-Desktop',
          platform: 'max',
          userObj: { id: 888, name: 'Виктор MAX Шеф' },
          viewport: { width: 1280, height: 800 },
          safeAreaTop: 28,
        }),
      ]);

      // 1. Safe-area header & FestiveGarland pointer/overlap check on 390x844
      const safeHeaderMetrics = await tgAdmin.page.evaluate(() => {
        const header = document.querySelector('header');
        const garland = document.querySelector('[data-testid="festive-garland"]');
        const nav = document.querySelector('[data-testid="staff-role-nav"]');
        const safeVar = getComputedStyle(document.documentElement).getPropertyValue('--app-safe-top').trim();
        const navButtons = nav ? [...nav.querySelectorAll('button')] : [];
        const centerHitMatches = navButtons.map((btn) => {
          const r = btn.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return Boolean(hit && (hit === btn || btn.contains(hit)));
        });
        return {
          safeVar,
          headerTopPadding: header ? parseFloat(getComputedStyle(header).paddingTop) : 0,
          garlandPointerEvents: garland ? getComputedStyle(garland).pointerEvents : null,
          navButtonsCount: navButtons.length,
          centerHitMatches,
        };
      });
      assert.equal(safeHeaderMetrics.safeVar, '44px');
      assert.ok(safeHeaderMetrics.headerTopPadding >= 44, `Expected >=44px safe-area padding, got ${safeHeaderMetrics.headerTopPadding}`);
      assert.equal(safeHeaderMetrics.garlandPointerEvents, 'none');
      assert.deepEqual(safeHeaderMetrics.centerHitMatches, [true, true, true]);
      await assertNoHorizontalOverflow(tgAdmin.page, 'TG Admin 390x844 safe-top');

      // Ensure maxClientCollision (max:100) has ZERO staff privileges even while tgAdmin (tg:100) is open
      assert.equal(await maxClientCollision.page.getByTestId('staff-role-nav').count(), 0);
      await assertNoHorizontalOverflow(maxClientCollision.page, 'MAX Client 390x844');
      await assertNoHorizontalOverflow(maxCook.page, 'MAX Desktop 1280x800');
      await assertNoHorizontalOverflow(maxAdmin.page, 'MAX Admin Desktop 1280x800');

      // 2. Grant tgCook (tg:200) directly + maxCook (max:200) via /link code -> MAX webhook
      await tgAdmin.page.getByRole('button', { name: 'Админка' }).click();
      await tgAdmin.page.getByRole('button', { name: 'Персонал' }).click();
      await tgAdmin.page.getByRole('button', { name: /Дополнительно: выдача по user_id/ }).click();
      await tgAdmin.page.getByLabel('Платформа сотрудника').selectOption('telegram');
      await tgAdmin.page.getByPlaceholder('user_id (из /id в боте)').fill('200');
      await tgAdmin.page.getByPlaceholder('Имя', { exact: true }).fill('Артём Повар');
      await tgAdmin.page.getByLabel('Роль сотрудника').selectOption('cook');
      await tgAdmin.page.getByRole('button', { name: 'Выдать доступ по ID' }).click();
      await tgCook.page.getByRole('button', { name: 'Кухня' }).waitFor({ timeout: 5000 });
      await tgCook.page.getByRole('button', { name: 'Кухня' }).click();
      await tgCook.page.getByRole('heading', { name: 'Кухня' }).waitFor();

      await tgAdmin.page.getByPlaceholder('Имя сотрудника').fill('Саша MAX');
      await tgAdmin.page.getByLabel('Роль для /link').selectOption('cook').catch(() => {});
      await tgAdmin.page.getByRole('button', { name: 'Создать код (/link)' }).click();
      const codeBadge = tgAdmin.page.getByText(/\/link [A-Z0-9]{6}/).first();
      await codeBadge.waitFor({ timeout: 4000 });
      const codeStr = (await codeBadge.innerText()).match(/\/link ([A-Z0-9]{6})/)[1];

      const linkHookRes = await fetch(`${baseUrl}/api/webhooks/max/${config.maxWebhookSecret}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          update_type: 'message_created',
          message: {
            sender: { user_id: 200, name: 'Саша MAX Повар', is_bot: false },
            recipient: { chat_id: 200 },
            body: { mid: 'e2e-link-max-200', text: `/link ${codeStr}` },
          },
        }),
      });
      assert.equal(linkHookRes.status, 200);
      await maxCook.page.getByRole('button', { name: 'Кухня' }).waitFor({ timeout: 5000 });
      await maxCook.page.getByRole('button', { name: 'Кухня' }).click();
      await maxCook.page.getByRole('heading', { name: 'Кухня' }).waitFor();

      // Enable cook stock editing for KDS CookStockModal test
      await tgAdmin.page.getByRole('button', { name: 'Склад' }).click();
      const cookStockCheckbox = tgAdmin.page.getByRole('checkbox', { name: /Разрешить повару/i });
      await cookStockCheckbox.waitFor({ timeout: 5000 });
      await cookStockCheckbox.check();

      // 3. Test KDS Tabs ("Техкарты") & CookStockModal in maxCook
      await maxCook.page.getByRole('button', { name: 'Техкарты', exact: true }).click();
      await maxCook.page.getByText(/30 г на основу лаваша/).waitFor();
      await maxCook.page.getByText('Закладка платных добавок').waitFor();
      await maxCook.page.getByRole('button', { name: /Заказы/ }).click();

      await maxCook.page.getByRole('button', { name: /Остатки/i }).click();
      const stockModal = maxCook.page.getByRole('dialog', { name: 'Остатки склада на смене' });
      await stockModal.waitFor({ timeout: 5000 });
      await stockModal.getByLabel('Продукт').selectOption('chicken');
      await stockModal.getByLabel('Операция').selectOption('add');
      await stockModal.locator('input[inputmode="decimal"]').fill('0.5');
      await stockModal.getByRole('button', { name: 'Сохранить' }).click();
      await stockModal.getByText('Остатки обновлены').waitFor({ timeout: 4000 });
      await stockModal.getByRole('button', { name: 'Закрыть остатки' }).click();

      // KDS StopList modal quick toggle & AboutSpotModal check
      await maxCook.page.getByRole('button', { name: 'Стоп-лист' }).click();
      const stopDlg = maxCook.page.getByRole('dialog', { name: /Стоп-лист/i });
      await stopDlg.waitFor({ timeout: 4000 });
      await stopDlg.getByRole('button', { name: /Закрыть/i }).click();

      await tgClient.page.getByRole('button', { name: /О шаурмичной/i }).click();
      const aboutDlg = tgClient.page.getByRole('dialog', { name: /Казачий размах/i });
      await aboutDlg.waitFor({ timeout: 4000 });
      await aboutDlg.getByRole('button', { name: 'Закрыть информацию о заведении' }).click();

      // 4. MAX Client (max:100) checkout with XSS payload & exclusion -> appears live in TG Cook -> RecipeSheetModal -> Cancel Ready (Return vs Writeoff)
      await maxClientCollision.page.locator('article').filter({ hasText: 'Любо-Казачья' }).first().getByRole('button', { name: 'Настроить', exact: true }).click();
      const custom = maxClientCollision.page.getByRole('dialog', { name: /Любо-Казачья/ });
      await custom.getByRole('button', { name: 'Без маринованного лука' }).click();
      await custom.getByRole('button', { name: /Добавить в корзину/ }).click();
      await maxClientCollision.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();

      await maxClientCollision.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await maxClientCollision.page.locator('#order-comment').fill('<script>window.__xssFired=true</script> Без лука 🌯🔥');
      await maxClientCollision.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
      const s4Modal = maxClientCollision.page.getByRole('dialog', { name: /Заказ передан повару/ });
      await s4Modal.waitFor();
      const orderNumReturn = Number((await s4Modal.getByText(/Заказ #\d+/).innerText()).replace(/\D/g, ''));
      await s4Modal.getByRole('button', { name: 'Вернуться в меню' }).click();

      assert.equal(await maxClientCollision.page.evaluate(() => Boolean(window.__xssFired)), false);
      assert.equal(await tgCook.page.evaluate(() => Boolean(window.__xssFired)), false);

      // Appears on TG Cook KDS -> inspect inline RecipeSheetModal ("Техкарта"), check XSS text rendered safely, mark Ready, then Cancel -> Return stock!
      const tgCookCard = tgCook.page.locator('article').filter({ hasText: `#${orderNumReturn}` }).first();
      await tgCookCard.waitFor({ timeout: 5000 });
      await tgCookCard.getByText('<script>window.__xssFired=true</script>').waitFor();
      await tgCookCard.getByRole('button', { name: /Техкарта/i }).first().click();
      const recipeDlg = tgCook.page.getByRole('dialog', { name: /Техкарта: Любо-Казачья/i });
      await recipeDlg.waitFor();
      await recipeDlg.getByText(/Убрано/).waitFor();
      await recipeDlg.getByText(/30 г на основу лаваша/).waitFor();
      await recipeDlg.getByRole('button', { name: 'Закрыть техкарту' }).click();

      const chickenBefore = (await runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams;
      await tgCookCard.getByRole('button', { name: 'Сразу готов' }).click();
      await tgCookCard.getByRole('button', { name: 'Выдан' }).waitFor({ timeout: 4000 });
      const chickenAfterReady = (await runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams;
      assert.equal(chickenAfterReady, chickenBefore - 280);

      // Popup contrast check on MAX Client & dismiss persistence via sessionStorage across reload
      const readyPopup = maxClientCollision.page.getByRole('dialog', { name: /Ваш заказ готов/i });
      await readyPopup.waitFor({ timeout: 5000 });
      const popupContrast = await readyPopup.evaluate((el) => {
        const inner = el.firstElementChild || el;
        const bg = getComputedStyle(inner).backgroundColor;
        const fg = getComputedStyle(inner).color;
        return { bg, fg };
      });
      assert.ok(popupContrast.bg && popupContrast.fg && popupContrast.bg !== popupContrast.fg);
      await readyPopup.getByRole('button', { name: 'Понятно' }).click();
      await readyPopup.waitFor({ state: 'detached' });
      await maxClientCollision.page.reload({ waitUntil: 'networkidle' });
      // After dismiss in sessionStorage, dialog must stay closed while pinned banner shows!
      await maxClientCollision.page.getByText(new RegExp(`Заказ #${orderNumReturn} готов`, 'i')).waitFor();
      assert.equal(await maxClientCollision.page.getByRole('dialog', { name: /Ваш заказ готов/i }).count(), 0);

      // Now cancel READY order -> must require Return vs Writeoff -> clicking Вернуть на склад cancels immediately and restores exact 280g chicken!
      await tgCookCard.getByRole('button', { name: 'Отменить' }).click();
      await tgCookCard.getByRole('button', { name: /Вернуть на склад/i }).click();
      await tgCookCard.waitFor({ state: 'detached', timeout: 5000 });
      const chickenAfterReturn = (await runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams;
      assert.equal(chickenAfterReturn, chickenBefore, 'Cancelling ready order with return must restore exact 280g chicken');

      // 5. Repeat Order Resilience across Menu Price Change & Stopped Drink + Bilateral Concurrent Issue + WS Disconnect Recovery
      // Admin changes Klassika price 350 -> 380 and puts tea in stop-list via API
      await tgClient.page.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await tgClient.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await tgClient.page.getByRole('button', { name: /Открыть корзину/ }).click();
      await tgClient.page.locator('div.rounded-2xl').filter({ hasText: 'Чай в ассортименте' }).first().getByRole('button', { name: 'Добавить', exact: true }).click();
      await tgClient.page.locator('#order-phone').fill('+79995554433');
      await tgClient.page.getByRole('button', { name: 'Подтвердить заказ' }).click();
      const s3Success = tgClient.page.getByRole('dialog', { name: /Заказ передан повару/ });
      await s3Success.waitFor();
      const tgOrderNum = Number((await s3Success.getByText(/Заказ #\d+/).innerText()).replace(/\D/g, ''));
      await s3Success.getByRole('button', { name: 'Вернуться в меню' }).click();

      // MAX Admin processes tgClient order to ready
      await maxAdmin.page.getByRole('button', { name: 'Кухня' }).click();
      const maxAdminCard = maxAdmin.page.locator('article').filter({ hasText: `#${tgOrderNum}` }).first();
      await maxAdminCard.waitFor({ timeout: 5000 });
      await maxAdminCard.getByRole('button', { name: 'Сразу готов' }).click();
      await maxAdminCard.getByRole('button', { name: 'Выдан' }).waitFor();

      // Simultaneous issue: maxAdmin UI clicks Выдан + TG cook clicks Выдан concurrently (allowed 409 for loser)
      allowedStatuses.add(409);
      tgCalls.length = 0;
      const maxIssueBtn = maxAdminCard.getByRole('button', { name: 'Выдан' });
      const tgIssueBtn = tgCook.page.locator('article').filter({ hasText: `#${tgOrderNum}` }).first().getByRole('button', { name: 'Выдан' });
      await Promise.all([
        maxIssueBtn.click().catch(() => {}),
        tgIssueBtn.click().catch(() => {}),
      ]);
      await maxAdminCard.waitFor({ state: 'detached', timeout: 5000 });
      await runtime.notifications.drain(3000);
      const tgIssueNotifs = tgCalls.filter((c) => c.chatId === '300' && /Заказ.*выдан/i.test(c.text));
      assert.equal(tgIssueNotifs.length, 1, `Simultaneous browser Issue must push ONCE to client 300 (got ${tgIssueNotifs.length})`);
      allowedStatuses.clear();

      // Mutate Klassika price 350 -> 380 via admin HTTP API and move tea to stop-list, then Repeat Order in tgClient!
      const tgAdminTok = await tgAdmin.page.evaluate(() => window.localStorage.getItem('lyubo_session_token') || '');
      const menuUpdRes = await fetch(`${baseUrl}/api/admin/menu-items/lyubo-klassika`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tgAdminTok}` },
        body: JSON.stringify({
          name: 'Любо-Классика',
          category: 'classic',
          weightGrams: 370,
          priceRub: 380,
          description: 'Обновленная цена',
          removableIngredients: ['Без помидоров', 'Без огурца'],
        }),
      });
      assert.equal(menuUpdRes.status, 200);
      await runtime.db.toggleStopList({ kind: 'drink', id: 'tea', inStopList: true });
      runtime.hub.broadcastAll('catalog:updated', { kind: 'drink', id: 'tea', inStopList: true });

      await tgClient.page.getByRole('button', { name: /Мои заказы/ }).click();
      const myOrders = tgClient.page.getByRole('dialog', { name: 'Мои заказы' });
      await myOrders.getByRole('button', { name: 'Повторить заказ' }).first().click();
      const cartAfterRepeat = tgClient.page.getByRole('dialog', { name: 'Ваш заказ' });
      await cartAfterRepeat.waitFor();
      await cartAfterRepeat.getByText('380 ₽').first().waitFor({ timeout: 4000 });
      await cartAfterRepeat.getByRole('button', { name: 'Закрыть корзину' }).click();

      // 6. WS Disconnect & Automatic Resync on maxCook: go offline -> advance cooldown -> create order -> go online -> missed order appears without reload!
      await maxCook.ctx.setOffline(true);
      await maxCook.page.waitForTimeout(250);
      nowMs += 16 * 60_000;
      const resyncOrder = await runtime.orderService.placeCustomerOrder({
        source: 'max',
        platform: 'max',
        platformUserId: '100',
        userId: null,
        customerName: 'После разрыва WS',
        phone: '',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: 'Resync check',
        idempotencyKey: 'ws-resync-e2e-1',
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        now: new Date(nowMs),
      });
      await maxCook.ctx.setOffline(false);
      await maxCook.page.locator('article').filter({ hasText: `#${resyncOrder.orderNumber}` }).first().waitFor({ timeout: 10000 });

      // 7. Schedule cutoff boundaries using server clock: 20:41 (Novokuznetsk UTC+7 = 13:41Z)
      nowMs = Date.parse('2026-12-17T13:41:00Z'); // 20:41 -> closed!
      runtime.hub.broadcastAll('settings:updated', { closedCheck: true });
      await tgClient.page.reload({ waitUntil: 'networkidle' });
      await tgClient.page.getByText('Заказы с 10:00 до 20:40').first().waitFor({ timeout: 5000 });
      await tgClient.page.locator('article').filter({ hasText: 'Любо-Классика' }).first().getByRole('button', { name: /В корзину/ }).click();
      await tgClient.page.getByRole('alertdialog').getByRole('button', { name: 'Да, добавить' }).click();
      await tgClient.page.getByRole('button', { name: /Открыть корзину/ }).click();
      assert.equal(await tgClient.page.getByRole('button', { name: 'Подтвердить заказ' }).isDisabled(), true);
      await tgClient.page.getByRole('button', { name: 'Закрыть корзину' }).click();

      // Switch to 09:59 (02:59Z) -> still closed!
      nowMs = Date.parse('2026-12-17T02:59:00Z');
      await tgClient.page.reload({ waitUntil: 'networkidle' });
      await tgClient.page.getByText('Заказы с 10:00 до 20:40').first().waitFor({ timeout: 5000 });

      // 8. Blocked/502 VPN Boot Graceful Degradation Check (separate temp context)
      const vpnCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(vpnCtx);
      const vpnErrors = [];
      const vpnPage = await vpnCtx.newPage();
      vpnPage.on('pageerror', (e) => vpnErrors.push(e.message));
      await vpnPage.route('**/api/bootstrap', (route) =>
        route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>Bad Gateway</body></html>' }),
      );
      const vpnStart = Date.now();
      await vpnPage.goto(`${baseUrl}/?platform=web`, { waitUntil: 'domcontentloaded' });
      await vpnPage.getByRole('heading', { name: 'Меню' }).waitFor({ timeout: 8000 });
      const vpnElapsed = Date.now() - vpnStart;
      assert.ok(vpnElapsed < 7000, `VPN 502 bootstrap must unblock storefront fast (<7000ms, got ${vpnElapsed}ms)`);
      assert.deepEqual(vpnErrors, [], 'Zero uncaught pageerrors when backend/VPN returns 502');

      assert.deepEqual(monitoredErrors, [], `Unexpected monitored browser errors:\n${monitoredErrors.join('\n')}`);
    } finally {
      for (const c of contexts) {
        await c.close().catch(() => {});
      }
      await browser.close().catch(() => {});
      await runtime.close().catch(() => {});
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
