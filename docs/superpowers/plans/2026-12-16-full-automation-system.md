# Lyubo-Shaurma Full Automation System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the «Любо-Шаурма» storefront into a unified full-stack automation platform (shared backend + SQLite/PostgreSQL DB, Telegram + MAX + Web multi-platform auth & notifications, real-time Kitchen display with audio alerts, recipe-based gram warehouse accounting, and 4-tab Admin panel).

**Architecture:** A single Node.js service (`server/`) exposes REST API (`/api/*`), WebSocket real-time hub (`/ws`), Telegram/MAX webhook endpoints + polling workers, and serves `frontend/dist` in production (Render-compatible via `DATABASE_URL` supporting both zero-dependency `node:sqlite` and `pg` PostgreSQL). All state—users keyed by `(platform, platform_user_id)`, shop schedule/wait time, menu/addons/drinks/stop-lists, gram recipes, inventory shifts, and orders—lives transactionally in one database with server-signed HMAC session tokens and strict role guards (`guest`, `cook`, `admin`). The React/Vite/Tailwind frontend preserves its dark charred-wood + Cossack red (`#C8232C`) + amber (`#E5A93C`) aesthetic while adding real-time customer order tracking, the Kitchen workspace, and the 4-tab Admin dashboard.

**Tech Stack:** Node.js 26 (`node:sqlite`, `node:crypto`, `node:test`), Express 5, `ws`, `pg`, React 19, TypeScript, Vite 6, Tailwind CSS v4, Lucide icons, Vitest.

**Spec:** User requirements specification (2026-12-16 22:29) for «Любо-Шаурма».

## Global Constraints
- Preserve existing storefront visual design: dark `#121110` / `#1C1A18` surfaces, Cossack red `#C8232C` primary CTAs, amber `#E5A93C` accents, clean Lucide vector icons only, mobile-first `~410-430px` storefront container (expanding cleanly for tablet/mobile Kitchen & Admin screens).
- Unified user identity key: unique pair `(platform, platform_user_id)` across `telegram`, `max`, `web`.
- Operating hours configurable via `.env`: `SHOP_OPEN_HOUR=10`, `SHOP_CLOSE_HOUR=21`, `ORDER_CUTOFF_MINUTES=20` (blocks online orders starting `20:40`).
- Superadmins configured via `.env`: `ADMIN_IDS=telegram:123456,max:789012`.
- Role enforcement (`guest`, `cook`, `admin`) guarded on every protected API endpoint and WebSocket room subscription.
- Warehouse deduction runs idempotently once when an order transitions to `ready` (`cancelled` never deducts), respecting both `+` add-ons and `-` ingredient exclusions.
- `.env.example` at repo root / server must list `TELEGRAM_BOT_TOKEN`, `MAX_BOT_TOKEN`, `ADMIN_IDS`, `DATABASE_URL`, `SHOP_OPEN_HOUR`, `SHOP_CLOSE_HOUR`, `ORDER_CUTOFF_MINUTES`.

## Review Focus
- Tampered or forged Telegram/MAX `initData` or guest tokens calling `/api/kitchen/*`, `/api/inventory/*`, `/api/admin/*`, or subscribing to staff WebSocket events -> rejected with `401`/`403`.
- Double-clicking `Готов` or concurrent `ready` requests -> transactional `inventory_deducted` check ensures grams are deducted at most once.
- Ordering at `20:39` (allowed) vs `20:40` (blocked for online orders, still permitted for kitchen `window` orders and admin fake-order testing).
- Excluded ingredients (`Без маринованного лука`, `Без помидоров`, etc.) vs extra add-ons (`+ Двойное мясо` / `+ Доп. порция мяса`, `+ Сыр`) -> exact positive & skipped gram deltas match recipe tables.
- Cross-messenger user collisions (e.g. `telegram:1001` vs `max:1001`) -> separate user rows, separate roles, notifications routed strictly to origin messenger (`source: 'window'` sends zero external customer pushes).

---

### Task 1: Server Scaffold, Config & Database Layer (SQLite + PostgreSQL)
**Files:**
- Create: `server/package.json`, `.env.example`
- Create: `server/src/config/env.mjs`
- Create: `server/src/db/schema.mjs`, `server/src/db/database.mjs`, `server/src/db/seed.mjs`
- Test: `server/tests/dbSeedAndDeduction.test.mjs`

### Task 2: Auth, Platform Verification & Role Guards
**Files:**
- Create: `server/src/auth/platformVerify.mjs`, `server/src/auth/session.mjs`, `server/src/middleware/auth.mjs`
- Test: `server/tests/authAndGuards.test.mjs`

### Task 3: Shop Hours, Order Lifecycle, Notifications & WebSocket Hub
**Files:**
- Create: `server/src/services/shopSchedule.mjs`, `server/src/services/notifications.mjs`, `server/src/services/orderService.mjs`, `server/src/ws/hub.mjs`
- Test: `server/tests/orderLifecycle.test.mjs`

### Task 4: Full REST API, Bot Webhooks/Polling & Integration Tests
**Files:**
- Create: `server/src/routes/publicRoutes.mjs`, `server/src/routes/kitchenRoutes.mjs`, `server/src/routes/adminRoutes.mjs`, `server/src/routes/webhookRoutes.mjs`
- Create: `server/src/app.mjs`, `server/src/index.mjs`
- Modify: `bot/index.mjs`, `bot/max.mjs` (reuse/coordinate cleanly with backend or route orders through backend)
- Create: `render.yaml`
- Test: `server/tests/apiIntegration.test.mjs`

### Task 5: Frontend Platform Session, Real-Time API/WS Client & Customer Experience
**Files:**
- Modify: `frontend/vite.config.ts`, `frontend/src/types/menu.ts`, `frontend/src/utils/platformBridge.ts`, `frontend/src/state/CartContext.tsx`
- Create: `frontend/src/services/apiClient.ts`, `frontend/src/services/wsClient.ts`, `frontend/src/utils/kitchenAudio.ts`
- Modify: `frontend/src/components/Header.tsx`, `frontend/src/components/MenuCard.tsx`, `frontend/src/components/MenuSection.tsx`, `frontend/src/components/CartSheet.tsx`, `frontend/src/components/CustomizeSheet.tsx`
- Create: `frontend/src/components/MyOrdersModal.tsx`, `frontend/src/components/StaffLoginModal.tsx`

### Task 6: Kitchen Screen & 4-Tab Admin Panel UI
**Files:**
- Create: `frontend/src/components/KitchenView.tsx`, `frontend/src/components/WindowOrderModal.tsx`, `frontend/src/components/StopListModal.tsx`
- Create: `frontend/src/components/AdminView.tsx`, `frontend/src/components/admin/AdminOrdersTab.tsx`, `frontend/src/components/admin/AdminInventoryTab.tsx`, `frontend/src/components/admin/AdminMenuRecipesTab.tsx`, `frontend/src/components/admin/AdminStaffTab.tsx`
- Modify: `frontend/src/App.tsx`

### Task 7: Verification & Documentation
- Run `npm test` in `server/`, `frontend/`, `bot/`
- Run production build (`frontend` + `server` startup serving `dist`)
- Verify live browser flows (`guest` order cutoff/checkout, `admin` login, `Тест: создать фейковый онлайн-заказ`, Kitchen accept/delay/ready, inventory deduction + evening report, Admin tabs, mobile responsiveness, 0 console errors).
