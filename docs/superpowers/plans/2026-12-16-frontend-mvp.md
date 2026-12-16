# Любо-Шаурма Frontend MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan step-by-step with TDD for pure domain logic and browser verification at the end.

**Goal:** Build a clickable, mobile-first React + Vite + Tailwind CSS + Lucide Icons prototype for the "Любо-Шаурма" street-food ordering app with real menu data, customization bottom sheet, cart with drink upsell, pickup/dine-in scheduling, and order confirmation screen.

**Architecture:** Mobile-first single-page React app constrained to a centered 420px phone viewport on desktop (full-screen on mobile) over a dark charcoal `#121110` theme with Cossack crimson `#C8232C` CTAs and amber gold `#E5A93C` accents. Domain state (cart items, selected add-ons, drinks, fulfillment method, pickup slot, submitted order) lives in a typed `CartProvider` context with derived totals computed during render (no duplicate state, no barrel exports).

**Tech Stack:** React 19, TypeScript, Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React, Vitest.

**Spec & Data:** [brand-and-menu.md](../../brand-and-menu.md), [menu.json](../../menu.json), [MASTER.md](../../../design-system/default/MASTER.md).

## Global Constraints
- Strictly Mobile-First (`max-w-[420px]` centered on desktop, full width on mobile), zero horizontal overflow.
- Palette: `#121110` canvas, `#1C1A18` cards, `#C8232C` primary CTA, `#E5A93C` amber accents and «ХИТ» badge.
- Zero emojis in UI; Lucide SVG icons only (`aria-hidden="true"` when decorative, `aria-label` on icon-only controls).
- Hero copy: «Фирменная шаурма с гриля» (never «на углях»), subtitle «Казачий размах, сочный вкус».
- Exact printed menu prices, weights, compositions, KBZHU, 9 add-ons, 2 drinks, and working hours (`10:00 – 21:00`).
- Accessibility: `>=44px` tap targets, visible `:focus-visible` rings, Escape/backdrop close on sheets, `prefers-reduced-motion` support, `tabular-nums` on prices/weights.

---

### Task 1: Project Scaffold & Design Tokens
- Files: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/tsconfig.json`, `frontend/index.html`, `frontend/src/index.css`
- Verify: `npm install` succeeds cleanly.

### Task 2: Domain Types, Menu Data & Pure Pricing/Filtering Logic (TDD)
- Files: `frontend/src/types/menu.ts`, `frontend/src/data/menu.ts`, `frontend/src/utils/menuLogic.ts`, `frontend/src/utils/menuLogic.test.ts`
- Pure functions: `filterShawarmaItems`, `calculateItemUnitPrice`, `calculateItemTotal`, `calculateCartSummary`, `generateOrderNumber`, `buildCartItemKey`.
- Verify: `npx vitest run` passes all assertions.

### Task 3: Cart & Order State Provider
- Files: `frontend/src/state/CartContext.tsx`
- Composition-based `{ state, actions, meta }` context with derived counts and totals.

### Task 4: Visual Assets & Modular UI Components
- Assets: `frontend/src/assets/logo.jpg` + generated hero & 7 shawarma photos in `frontend/src/assets/images/`.
- Components (direct imports, no barrel files): `Header.tsx`, `HeroSection.tsx`, `InfoStrip.tsx`, `CategoryFilters.tsx`, `MenuCard.tsx`, `MenuSection.tsx`, `CustomizeSheet.tsx`, `StickyCartBar.tsx`, `CartSheet.tsx`, `OrderSuccessView.tsx`, `App.tsx`.

### Task 5: Build, Test & Browser Verification
- Verify: `npx vitest run`, `npx tsc --noEmit`, `npm run build`, start Vite dev server, and inspect rendered mobile UI + interactive user flows via the browser subagent.
