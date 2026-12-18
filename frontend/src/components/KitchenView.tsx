import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BellRing,
  BookOpen,
  Boxes,
  Check,
  Clock,
  Loader2,
  Phone,
  Plus,
  Smartphone,
  Timer,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { READY_TIME_OPTIONS } from '../data/menu';
import { useWakeLock } from '../hooks/useWakeLock';
import { apiClient } from '../services/apiClient';
import type {
  AddonItem,
  BackendOrder,
  BackendOrderLine,
  DrinkItem,
  KitchenRecipesResponse,
  KitchenStockSummary,
  OrderSource,
  PaymentMethod,
  ReadyTimeMinutes,
  ShawarmaItem,
  ShopSettings,
  UserRole,
} from '../types/menu';
import { formatPriceRub } from '../utils/menuLogic';
import { haptic } from '../utils/haptics';
import { CookStockModal } from './kitchen/CookStockModal';
import { CookTechCardsTab } from './kitchen/CookTechCardsTab';
import { RecipeSheetModal } from './kitchen/RecipeSheetModal';
import { OnlinePauseControl } from './OnlinePauseControl';
import { StopListModal } from './StopListModal';
import { WindowOrderModal } from './WindowOrderModal';

interface KitchenViewProps {
  role: UserRole;
  refreshKey?: number;
  stockRefreshKey?: number;
  recipesRefreshKey?: number;
  orders: BackendOrder[];
  waitMinutes: ReadyTimeMinutes;
  settings?: ShopSettings | null;
  overdueOrderIds?: number[];
  menuItems: readonly ShawarmaItem[];
  addons: readonly AddonItem[];
  drinks: readonly DrinkItem[];
  wsConnected?: boolean;
  incomingFlashActive?: boolean;
  audioEnabled: boolean;
  audioUnlocked: boolean;
  flashBannerText: string | null;
  onToggleAudio: () => void;
  onTestAudio: () => Promise<void>;
  onChangeWaitTime: (minutes: ReadyTimeMinutes) => Promise<void>;
  onSetOnlinePause?: (opts: {
    minutes?: number | null;
    indefinite?: boolean;
    active?: boolean;
    reason?: string;
  }) => Promise<void>;
  onToggleStopList: (kind: 'menu' | 'addon' | 'drink', id: string, inStopList: boolean) => Promise<void>;
  onCreateWindowOrder: Parameters<typeof WindowOrderModal>[0]['onCreate'];
  onAcceptOrder: (id: number) => Promise<void>;
  onDelayOrder: (id: number) => Promise<void>;
  onReadyOrder: (id: number) => Promise<void>;
  onIssueOrder: (id: number) => Promise<void>;
  onCancelOrder: (id: number, stockAction?: 'return' | 'writeoff', cancelReason?: string) => Promise<void>;
}

const SOURCE_BADGES: Record<OrderSource, { label: string; className: string }> = {
  telegram: { label: 'Telegram', className: 'bg-sky-500/20 text-sky-300' },
  max: { label: 'MAX', className: 'bg-violet-500/20 text-violet-300' },
  web: { label: 'Сайт', className: 'bg-emerald-500/20 text-emerald-300' },
  window: { label: 'С окна', className: 'bg-[#E5A93C]/20 text-[#E5A93C]' },
};

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Нал',
  transfer: 'Перевод',
  card: 'Карта',
};

function formatElapsedTimer(createdAtIso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(createdAtIso).getTime()) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatArrivalClock(createdAtIso: string): string {
  try {
    return new Date(createdAtIso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

type OrderActionType = 'accept' | 'delay' | 'ready' | 'issue' | 'cancel';

interface KitchenOrderCardProps {
  order: BackendOrder;
  nowMs: number;
  largeOrderThresholdRub: number;
  isOverdue: boolean;
  busy: boolean;
  pendingAction?: OrderActionType | null;
  isConfirmingCancel: boolean;
  cancelReasonDraft: string;
  onCancelReasonChange: (value: string) => void;
  onSelectRecipe: (line: BackendOrderLine) => void;
  onAccept: (id: number) => void;
  onDelay: (id: number) => void;
  onReady: (id: number) => void;
  onIssue: (id: number) => void;
  onRequestCancel: (id: number) => void;
  onAbortCancel: () => void;
  onConfirmCancel: (id: number, stockAction?: 'return' | 'writeoff', cancelReason?: string) => void;
}

const KitchenOrderCard = memo(function KitchenOrderCard({
  order,
  nowMs,
  largeOrderThresholdRub,
  isOverdue,
  busy,
  pendingAction = null,
  isConfirmingCancel,
  cancelReasonDraft,
  onCancelReasonChange,
  onSelectRecipe,
  onAccept,
  onDelay,
  onReady,
  onIssue,
  onRequestCancel,
  onAbortCancel,
  onConfirmCancel,
}: KitchenOrderCardProps) {
  const sourceBadge = SOURCE_BADGES[order.source];
  const totalWait = order.requestedWaitMinutes + (order.extraDelayMinutes || 0);
  const paymentLabel = order.paymentMethod ? PAYMENT_LABELS[order.paymentMethod] : null;
  const isLargeOrder =
    order.source !== 'window' && Number(order.totalPriceRub || 0) >= largeOrderThresholdRub;
  const telDigits = String(order.phone || '').replace(/[^\d+]/g, '');

  return (
    <article
      className={
        isOverdue && order.status === 'pending'
          ? 'flex flex-col justify-between rounded-2xl border-2 border-[#C8232C] bg-[#1C1A18] p-4 shadow-lg ring-2 ring-[#C8232C]/50'
          : order.status === 'pending'
            ? 'flex flex-col justify-between rounded-2xl border-2 border-[#E5A93C] bg-[#1C1A18] p-4 shadow-lg'
            : order.status === 'ready'
              ? 'flex flex-col justify-between rounded-2xl border-2 border-emerald-500/60 bg-[#1C1A18] p-4 shadow-lg'
              : 'flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#1C1A18] p-4'
      }
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-display text-[22px] font-black text-white tabular-nums">
              #{order.orderNumber}
            </span>
            <span className={`rounded-lg px-2 py-0.5 text-[11.5px] font-extrabold ${sourceBadge.className}`}>
              {sourceBadge.label}
            </span>
            <span
              className={
                order.status === 'pending'
                  ? 'rounded-lg bg-[#E5A93C]/20 px-2 py-0.5 text-[11.5px] font-bold text-[#E5A93C]'
                  : order.status === 'ready'
                    ? 'rounded-lg bg-emerald-500/20 px-2 py-0.5 text-[11.5px] font-bold text-emerald-300'
                    : 'rounded-lg bg-sky-500/20 px-2 py-0.5 text-[11.5px] font-bold text-sky-300'
              }
            >
              {order.status === 'pending'
                ? 'Новый'
                : order.status === 'ready'
                  ? 'Готов · к выдаче'
                  : 'Готовится'}
            </span>
            {isOverdue && order.status === 'pending' ? (
              <span className="inline-flex items-center gap-1 rounded-lg bg-[#C8232C] px-2 py-0.5 text-[11px] font-extrabold text-white">
                <Clock className="h-3 w-3" aria-hidden="true" />
                <span>&gt; 5 мин</span>
              </span>
            ) : null}
            {paymentLabel ? (
              <span className="rounded-lg bg-white/[0.06] px-2 py-0.5 text-[11px] font-semibold text-[#E5DDD2]">
                {paymentLabel} · {formatPriceRub(order.totalPriceRub)}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 text-[12.5px] font-bold tabular-nums">
            <span className="text-[#9B9184]">{formatArrivalClock(order.createdAt)}</span>
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#141210] px-2 py-1 text-[#E5A93C]">
              <Timer className="h-3.5 w-3.5" aria-hidden="true" />
              {formatElapsedTimer(order.createdAt, nowMs)}
            </span>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="font-semibold text-[#F7F2EA]">
            {order.fulfillment === 'pickup' ? 'Самовывоз' : 'В зале'}
            {order.customerName ? ` · ${order.customerName}` : ''}
            {order.phone && telDigits ? (
              <>
                {' · '}
                <a href={`tel:${telDigits}`} className="font-bold text-[#E5A93C] underline">
                  {order.phone}
                </a>
              </>
            ) : null}
          </span>
          <span className="font-bold text-[#E5A93C] tabular-nums">
            ~{totalWait} мин
            {order.extraDelayMinutes > 0 ? ` (+${order.extraDelayMinutes})` : ''}
          </span>
        </div>

        {isLargeOrder ? (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5A93C]/50 bg-[#E5A93C]/16 px-3 py-2 text-[12.5px] font-extrabold text-[#F7D78C]">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#E5A93C]" aria-hidden="true" />
              <span>Крупный заказ — проверьте/позвоните</span>
            </span>
            {order.phone && telDigits ? (
              <a
                href={`tel:${telDigits}`}
                className="inline-flex items-center gap-1 rounded-lg bg-[#E5A93C] px-2.5 py-1 text-[11.5px] font-black text-[#121110]"
              >
                <Phone className="h-3 w-3" aria-hidden="true" />
                <span>{order.phone}</span>
              </a>
            ) : null}
          </div>
        ) : null}

        <ul className="mt-3 space-y-2">
          {order.items.map((line, idx) => (
            <li key={idx} className="rounded-xl bg-[#141210] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-display text-[16px] font-extrabold text-white">
                  {line.name} ×{line.quantity}
                </span>
                {line.kind === 'shawarma' ? (
                  <button
                    type="button"
                    onClick={() => onSelectRecipe(line)}
                    className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#262320] px-2.5 py-1 text-[11.5px] font-bold text-[#E5A93C] hover:bg-[#322E2A]"
                  >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Техкарта</span>
                  </button>
                ) : null}
              </div>

              {(line.removedIngredients.length > 0 || line.addons.length > 0) ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {line.removedIngredients.map((rem) => (
                    <span
                      key={rem}
                      className="rounded-md bg-[#C8232C] px-2 py-0.5 text-[11.5px] font-black uppercase tracking-wide text-white"
                    >
                      {rem}
                    </span>
                  ))}
                  {line.addons.map((addon) => (
                    <span
                      key={addon.id}
                      className={
                        addon.id === 'double-meat' || addon.id === 'cheese'
                          ? 'rounded-md bg-[#E5A93C] px-2 py-0.5 text-[11.5px] font-black uppercase tracking-wide text-[#121110]'
                          : 'rounded-md bg-emerald-500/25 px-2 py-0.5 text-[11.5px] font-black uppercase tracking-wide text-emerald-300 ring-1 ring-emerald-400/40'
                      }
                    >
                      + {addon.name}
                    </span>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>

        {order.comment ? (
          <div className="mt-2.5 rounded-xl border border-[#E5A93C]/35 bg-[#E5A93C]/10 px-3 py-2 text-[13px] font-semibold text-[#F7F2EA]">
            Комментарий: {order.comment}
          </div>
        ) : null}
      </div>

      <div className="mt-4 space-y-2 border-t border-white/[0.06] pt-3">
        {order.status === 'pending' ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAccept(order.id)}
            className="flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 text-[14px] font-extrabold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pendingAction === 'accept' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Принимаем…</span>
              </>
            ) : (
              'Принять в работу'
            )}
          </button>
        ) : order.status === 'preparing' ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onReady(order.id)}
            className="flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-[14px] font-extrabold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pendingAction === 'ready' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Отмечаем готовность…</span>
              </>
            ) : (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>Заказ готов</span>
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => onIssue(order.id)}
            className="flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#E5A93C] px-4 text-[14px] font-black text-[#121110] transition-colors hover:bg-[#f0b74d] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pendingAction === 'issue' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Выдаём…</span>
              </>
            ) : (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>Выдан</span>
              </>
            )}
          </button>
        )}

        <div className="flex flex-wrap gap-2">
          {order.status === 'pending' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onReady(order.id)}
              className="inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl bg-emerald-600/20 px-3 text-[12.5px] font-bold text-emerald-300 hover:bg-emerald-600/30 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pendingAction === 'ready' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Готов…</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Сразу готов</span>
                </>
              )}
            </button>
          ) : null}

          {order.status !== 'ready' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onDelay(order.id)}
              className="inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl bg-[#262320] px-3 text-[12.5px] font-bold text-[#E5A93C] hover:bg-[#322E2A] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pendingAction === 'delay' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>+15 мин…</span>
                </>
              ) : (
                'Очередь +15 мин'
              )}
            </button>
          ) : null}

          {!isConfirmingCancel ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onRequestCancel(order.id)}
              className="inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl bg-[#141210] px-3 text-[12.5px] font-semibold text-[#9B9184] hover:text-[#FF7A80]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Отменить</span>
            </button>
          ) : null}
        </div>

        {isConfirmingCancel ? (
          order.inventoryDeducted ? (
            <div className="space-y-2 rounded-xl border border-[#C8232C]/40 bg-[#C8232C]/15 p-2.5 text-[12.5px]">
              <div className="font-bold text-[#FFB2B6]">
                Продукты по заказу уже списаны. Как закрыть отмену?
              </div>
              <input
                type="text"
                maxLength={200}
                value={cancelReasonDraft}
                onChange={(e) => onCancelReasonChange(e.target.value)}
                placeholder="Причина отмены (клиент увидит её)"
                className="min-h-[36px] w-full rounded-lg bg-[#141210] px-2.5 text-[12px] text-white placeholder-[#70675D]"
              />
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onConfirmCancel(order.id, 'return', cancelReasonDraft)}
                  className="min-h-[38px] flex-1 cursor-pointer rounded-lg bg-emerald-600 px-2.5 py-1 text-[12px] font-bold text-white disabled:opacity-50"
                >
                  Вернуть на склад
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onConfirmCancel(order.id, 'writeoff', cancelReasonDraft)}
                  className="min-h-[38px] flex-1 cursor-pointer rounded-lg bg-[#C8232C] px-2.5 py-1 text-[12px] font-bold text-white disabled:opacity-50"
                >
                  Списать (брак)
                </button>
                <button
                  type="button"
                  onClick={onAbortCancel}
                  className="min-h-[38px] cursor-pointer rounded-lg bg-[#262320] px-2.5 py-1 text-[12px] font-semibold text-[#E5DDD2]"
                >
                  Назад
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 rounded-xl bg-[#C8232C]/15 p-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#FFB2B6]">Отменить заказ?</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onConfirmCancel(order.id, undefined, cancelReasonDraft)}
                    className="min-h-[34px] cursor-pointer rounded-lg bg-[#C8232C] px-3 text-[12px] font-bold text-white disabled:opacity-50"
                  >
                    Да, отменить
                  </button>
                  <button
                    type="button"
                    onClick={onAbortCancel}
                    className="min-h-[34px] cursor-pointer rounded-lg bg-[#262320] px-3 text-[12px] font-semibold text-[#E5DDD2]"
                  >
                    Нет
                  </button>
                </div>
              </div>
              <input
                type="text"
                maxLength={200}
                value={cancelReasonDraft}
                onChange={(e) => onCancelReasonChange(e.target.value)}
                placeholder="Причина отмены (клиент увидит её)"
                className="min-h-[36px] w-full rounded-lg bg-[#141210] px-2.5 text-[12px] text-white placeholder-[#70675D]"
              />
            </div>
          )
        ) : null}
      </div>
    </article>
  );
});

export function KitchenView({
  role,
  refreshKey = 0,
  stockRefreshKey,
  recipesRefreshKey,
  orders,
  waitMinutes,
  settings = null,
  overdueOrderIds = [],
  menuItems,
  addons,
  drinks,
  wsConnected = true,
  incomingFlashActive = false,
  audioEnabled,
  audioUnlocked,
  flashBannerText,
  onToggleAudio,
  onTestAudio,
  onChangeWaitTime,
  onSetOnlinePause,
  onToggleStopList,
  onCreateWindowOrder,
  onAcceptOrder,
  onDelayOrder,
  onReadyOrder,
  onIssueOrder,
  onCancelOrder,
}: KitchenViewProps) {
  const wakeLock = useWakeLock(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [kitchenTab, setKitchenTab] = useState<'orders' | 'recipes'>('orders');
  const [isStopListOpen, setIsStopListOpen] = useState(false);
  const [isWindowOpen, setIsWindowOpen] = useState(false);
  const [isStockModalOpen, setIsStockModalOpen] = useState(false);
  const [recipeLine, setRecipeLine] = useState<BackendOrderLine | null>(null);
  const [stockSummary, setStockSummary] = useState<KitchenStockSummary | null>(null);
  const [recipesData, setRecipesData] = useState<KitchenRecipesResponse | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<number | null>(null);
  const [cancelReasonDraft, setCancelReasonDraft] = useState('');
  const [pendingActions, setPendingActions] = useState<Record<number, OrderActionType>>({});
  const [isUpdatingWaitTime, setIsUpdatingWaitTime] = useState(false);
  const [testingSound, setTestingSound] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const inFlightOrderIdsRef = useRef<Set<number>>(new Set());
  const inFlightWaitRef = useRef(false);
  const stockFetchInFlightRef = useRef<Promise<void> | null>(null);
  const recipesFetchInFlightRef = useRef<Promise<void> | null>(null);

  const loadKitchenStock = useCallback(async () => {
    if (stockFetchInFlightRef.current) return stockFetchInFlightRef.current;
    const req = (async () => {
      try {
        const stock = await apiClient.getKitchenStock();
        setStockSummary(stock);
      } catch {
        // Non-fatal: order controls remain usable if offline briefly
      } finally {
        stockFetchInFlightRef.current = null;
      }
    })();
    stockFetchInFlightRef.current = req;
    return req;
  }, []);

  const loadKitchenRecipes = useCallback(async () => {
    if (recipesFetchInFlightRef.current) return recipesFetchInFlightRef.current;
    const req = (async () => {
      try {
        const recipes = await apiClient.getKitchenRecipes();
        setRecipesData(recipes);
      } catch {
        // Non-fatal
      } finally {
        recipesFetchInFlightRef.current = null;
      }
    })();
    recipesFetchInFlightRef.current = req;
    return req;
  }, []);

  const loadKitchenContext = useCallback(async () => {
    await Promise.all([loadKitchenStock(), loadKitchenRecipes()]);
  }, [loadKitchenRecipes, loadKitchenStock]);

  const effectiveStockKey = stockRefreshKey ?? refreshKey;
  const effectiveRecipesKey = recipesRefreshKey ?? refreshKey;

  useEffect(() => {
    void loadKitchenStock();
  }, [loadKitchenStock, effectiveStockKey]);

  useEffect(() => {
    void loadKitchenRecipes();
  }, [loadKitchenRecipes, effectiveRecipesKey]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const stoppedCount = useMemo(
    () =>
      menuItems.filter((m) => m.inStopList).length +
      addons.filter((a) => a.inStopList).length +
      drinks.filter((d) => d.inStopList).length,
    [addons, drinks, menuItems],
  );

  // Always show New (pending) first, then Preparing, then Ready waiting for handoff (oldest FIFO at top)
  const activeOrders = useMemo(() => {
    const rank = { pending: 0, preparing: 1, ready: 2 } as const;
    const active = orders.filter(
      (o) => o.status === 'pending' || o.status === 'preparing' || o.status === 'ready',
    );
    return [...active].sort((a, b) => {
      const ra = rank[a.status as keyof typeof rank] ?? 9;
      const rb = rank[b.status as keyof typeof rank] ?? 9;
      if (ra !== rb) return ra - rb;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
  }, [orders]);

  const pendingCount = useMemo(
    () => activeOrders.filter((o) => o.status === 'pending').length,
    [activeOrders],
  );
  const preparingCount = useMemo(
    () => activeOrders.filter((o) => o.status === 'preparing').length,
    [activeOrders],
  );
  const readyCount = useMemo(
    () => activeOrders.filter((o) => o.status === 'ready').length,
    [activeOrders],
  );

  const handleTestSoundClick = useCallback(async () => {
    setTestingSound(true);
    try {
      await onTestAudio();
    } finally {
      setTestingSound(false);
    }
  }, [onTestAudio]);

  const runOrderAction = useCallback(
    async (orderId: number, actionType: OrderActionType, actionFn: () => Promise<void>) => {
      if (inFlightOrderIdsRef.current.has(orderId)) {
        return;
      }
      inFlightOrderIdsRef.current.add(orderId);
      setPendingActions((prev) => ({ ...prev, [orderId]: actionType }));
      setActionError(null);
      try {
        await actionFn();
      } catch (error) {
        haptic.error();
        setActionError(
          error instanceof Error ? error.message : 'Не удалось выполнить действие, проверьте связь с сервером',
        );
      } finally {
        inFlightOrderIdsRef.current.delete(orderId);
        setPendingActions((prev) => {
          const next = { ...prev };
          delete next[orderId];
          return next;
        });
        setConfirmCancelId(null);
        setCancelReasonDraft('');
      }
    },
    [],
  );

  const handleAccept = useCallback(
    (id: number) => {
      if (inFlightOrderIdsRef.current.has(id)) return;
      haptic.tapMedium();
      void runOrderAction(id, 'accept', () => onAcceptOrder(id));
    },
    [onAcceptOrder, runOrderAction],
  );
  const handleDelay = useCallback(
    (id: number) => {
      if (inFlightOrderIdsRef.current.has(id)) return;
      haptic.select();
      void runOrderAction(id, 'delay', () => onDelayOrder(id));
    },
    [onDelayOrder, runOrderAction],
  );
  const handleReady = useCallback(
    (id: number) => {
      if (inFlightOrderIdsRef.current.has(id)) return;
      haptic.success();
      void runOrderAction(id, 'ready', () => onReadyOrder(id));
    },
    [onReadyOrder, runOrderAction],
  );
  const handleIssue = useCallback(
    (id: number) => {
      if (inFlightOrderIdsRef.current.has(id)) return;
      haptic.tapMedium();
      void runOrderAction(id, 'issue', () => onIssueOrder(id));
    },
    [onIssueOrder, runOrderAction],
  );
  const handleRequestCancel = useCallback((id: number) => {
    haptic.warning();
    setCancelReasonDraft('');
    setConfirmCancelId(id);
  }, []);
  const handleAbortCancel = useCallback(() => {
    haptic.tapLight();
    setCancelReasonDraft('');
    setConfirmCancelId(null);
  }, []);
  const handleConfirmCancel = useCallback(
    (id: number, stockAction?: 'return' | 'writeoff', cancelReason?: string) => {
      if (inFlightOrderIdsRef.current.has(id)) return;
      haptic.warning();
      void runOrderAction(id, 'cancel', () => onCancelOrder(id, stockAction, cancelReason));
    },
    [onCancelOrder, runOrderAction],
  );

  const criticalCount = stockSummary?.criticalItems.length || 0;
  const lowCount = stockSummary?.lowItems.length || 0;

  return (
    <div
      className={
        incomingFlashActive
          ? 'px-3 py-3.5 space-y-3.5 ring-4 ring-inset ring-[#E5A93C] sm:px-4'
          : 'px-3 py-3.5 space-y-3.5 sm:px-4'
      }
    >
      {!wsConnected ? (
        <div className="flex items-center gap-2 rounded-2xl border border-[#C8232C]/60 bg-[#C8232C]/18 px-3.5 py-2.5 text-[12.5px] font-bold text-[#FFB2B6]">
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Нет связи с сервером — переподключаемся (резервный опрос активен)...</span>
        </div>
      ) : null}

      {/* Clean 2-row Kitchen Control Bar */}
      <section className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-3.5 space-y-3">
        {/* Row 1: Title, live counts & primary CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h1 className="font-display text-[19px] font-black text-[#F7F2EA]">Кухня</h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] font-semibold tabular-nums">
              {pendingCount > 0 ? (
                <span className="rounded-md bg-[#E5A93C]/20 px-2 py-0.5 font-extrabold text-[#E5A93C]">
                  Новых: {pendingCount}
                </span>
              ) : null}
              <span className="text-[#9B9184]">
                В работе: <strong className="text-[#F7F2EA]">{preparingCount}</strong>
              </span>
              {readyCount > 0 ? (
                <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 font-extrabold text-emerald-300">
                  К выдаче: {readyCount}
                </span>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              haptic.tapLight();
              setIsWindowOpen(true);
            }}
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-4 text-[13.5px] font-extrabold text-white shadow-md shadow-[#C8232C]/25 transition-colors hover:bg-[#DA2B35]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Заказ с окна</span>
          </button>
        </div>

        {/* Row 2: Daily station tools (Stop list, Stock, Audio, Screen) */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={() => setIsStopListOpen(true)}
            className={
              stoppedCount > 0
                ? 'inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#C8232C]/20 px-3 text-[12.5px] font-bold text-[#FFB2B6] ring-1 ring-[#C8232C]/40'
                : 'inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#141210] px-3 text-[12.5px] font-semibold text-[#F7F2EA] hover:bg-[#24211E]'
            }
          >
            <Ban className="h-4 w-4 text-[#FF7A80]" aria-hidden="true" />
            <span>Стоп-лист{stoppedCount > 0 ? ` (${stoppedCount})` : ''}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsStockModalOpen(true)}
            className={
              criticalCount > 0
                ? 'inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#C8232C]/25 px-3 text-[12.5px] font-extrabold text-[#FF7A80] ring-1 ring-[#C8232C]/50'
                : lowCount > 0
                  ? 'inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-500/20 px-3 text-[12.5px] font-extrabold text-amber-300 ring-1 ring-amber-400/40'
                  : 'inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#141210] px-3 text-[12.5px] font-semibold text-emerald-300 hover:bg-[#24211E]'
            }
          >
            <Boxes className="h-4 w-4" aria-hidden="true" />
            <span>
              {criticalCount > 0
                ? `Крит. остаток (${criticalCount})`
                : lowCount > 0
                  ? `Мало: ${lowCount}`
                  : 'Остатки ОК'}
            </span>
          </button>

          <div className="inline-flex min-h-[42px] overflow-hidden rounded-xl border border-white/[0.08] bg-[#141210]">
            <button
              type="button"
              onClick={onToggleAudio}
              title={audioEnabled ? 'Выключить звук новых заказов' : 'Включить звук новых заказов'}
              className={
                audioEnabled
                  ? 'inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 px-3 text-[12.5px] font-bold text-emerald-300 hover:bg-emerald-500/10'
                  : 'inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 px-3 text-[12.5px] font-bold text-[#9B9184] hover:bg-white/[0.04]'
              }
            >
              {audioEnabled ? (
                <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <VolumeX className="h-4 w-4 shrink-0 text-[#FF7A80]" aria-hidden="true" />
              )}
              <span>{audioEnabled ? (audioUnlocked ? 'Звук' : 'Звук (тап)') : 'Без звука'}</span>
            </button>
            <button
              type="button"
              disabled={testingSound}
              onClick={() => void handleTestSoundClick()}
              className="cursor-pointer border-l border-white/[0.08] px-2.5 text-[11.5px] font-bold text-[#E5A93C] hover:bg-[#262320] disabled:opacity-50"
            >
              Тест
            </button>
          </div>

          {wakeLock.supported ? (
            <button
              type="button"
              onClick={wakeLock.toggle}
              title="Удерживать экран включённым во время смены"
              className={
                wakeLock.enabled
                  ? 'inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#141210] px-3 text-[12px] font-bold text-[#E5A93C] ring-1 ring-[#E5A93C]/35'
                  : 'inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#141210] px-3 text-[12px] font-semibold text-[#9B9184]'
              }
            >
              <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{wakeLock.enabled ? 'Экран не гаснет' : 'Автогашение'}</span>
            </button>
          ) : null}
        </div>

        {/* Row 3: Tabs (Orders / Recipes) + Global wait time */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.06] pt-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                haptic.select();
                setKitchenTab('orders');
              }}
              className={
                kitchenTab === 'orders'
                  ? 'min-h-[40px] cursor-pointer rounded-xl bg-[#C8232C] px-4 text-[13px] font-bold text-white'
                  : 'min-h-[40px] cursor-pointer rounded-xl bg-[#141210] px-4 text-[13px] font-semibold text-[#B9B0A4] hover:bg-[#24211E]'
              }
            >
              Заказы ({activeOrders.length})
            </button>
            <button
              type="button"
              onClick={() => {
                haptic.select();
                setKitchenTab('recipes');
              }}
              className={
                kitchenTab === 'recipes'
                  ? 'inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-4 text-[13px] font-bold text-white'
                  : 'inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#141210] px-4 text-[13px] font-semibold text-[#B9B0A4] hover:bg-[#24211E]'
              }
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              <span>Техкарты</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#9B9184]">
              <Clock className="h-3.5 w-3.5 text-[#E5A93C]" aria-hidden="true" />
              <span>Готовность:</span>
            </span>

            <div className="grid grid-cols-3 gap-1.5">
              {READY_TIME_OPTIONS.map((minutes) => {
                const active = waitMinutes === minutes;
                return (
                  <button
                    key={minutes}
                    type="button"
                    disabled={isUpdatingWaitTime}
                    onClick={async () => {
                      if (inFlightWaitRef.current) return;
                      inFlightWaitRef.current = true;
                      setIsUpdatingWaitTime(true);
                      haptic.select();
                      setActionError(null);
                      try {
                        await onChangeWaitTime(minutes);
                        haptic.success();
                      } catch (error) {
                        haptic.error();
                        setActionError(
                          error instanceof Error ? error.message : 'Не удалось обновить время ожидания',
                        );
                      } finally {
                        inFlightWaitRef.current = false;
                        setIsUpdatingWaitTime(false);
                      }
                    }}
                    className={
                      active
                        ? 'min-h-[38px] cursor-pointer rounded-xl bg-[#E5A93C] px-3 text-[12.5px] font-extrabold text-[#121110] tabular-nums disabled:opacity-70'
                        : 'min-h-[38px] cursor-pointer rounded-xl bg-[#141210] px-3 text-[12.5px] font-semibold text-[#B9B0A4] tabular-nums hover:bg-[#24211E] disabled:opacity-60'
                    }
                  >
                    {minutes} мин
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Row 4: Compact Online Pause toggle */}
        {onSetOnlinePause ? (
          <OnlinePauseControl settings={settings} onSetPause={onSetOnlinePause} />
        ) : null}
      </section>

      {flashBannerText ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-[#E5A93C] bg-[#E5A93C]/18 px-4 py-3 text-[14px] font-bold text-[#F7F2EA]">
          <BellRing className="h-5 w-5 shrink-0 text-[#E5A93C]" aria-hidden="true" />
          <span>{flashBannerText}</span>
        </div>
      ) : null}

      {actionError ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#C8232C]/60 bg-[#C8232C]/15 px-3.5 py-2.5 text-[12.5px] font-semibold text-[#FFB2B6]">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-bold text-white/80 hover:bg-white/10"
          >
            Скрыть
          </button>
        </div>
      ) : null}

      {kitchenTab === 'recipes' ? (
        <CookTechCardsTab
          menuItems={menuItems}
          addons={addons}
          menuRecipes={recipesData?.menuRecipes || []}
          addonRecipes={recipesData?.addonRecipes || []}
          ingredients={recipesData?.ingredients || stockSummary?.ingredients || []}
          sauceRule={recipesData?.sauceRule}
        />
      ) : activeOrders.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.05] bg-[#1C1A18] px-6 py-12 text-center">
          <p className="font-display text-[17px] font-bold text-[#F7F2EA]">Активных заказов пока нет</p>
          <p className="mt-1.5 text-[13px] text-[#9B9184]">
            Онлайн-заказы появятся здесь автоматически со звуковым сигналом
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {activeOrders.map((order) => {
            const elapsedMs = nowMs - new Date(order.createdAt).getTime();
            const isOverdue =
              overdueOrderIds.includes(order.id) ||
              (order.status === 'pending' && order.source !== 'window' && elapsedMs >= 5 * 60_000);
            return (
              <KitchenOrderCard
                key={order.id}
                order={order}
                nowMs={nowMs}
                largeOrderThresholdRub={settings?.largeOrderThresholdRub ?? 3000}
                isOverdue={isOverdue}
                busy={Boolean(pendingActions[order.id])}
                pendingAction={pendingActions[order.id] || null}
                isConfirmingCancel={confirmCancelId === order.id}
                cancelReasonDraft={confirmCancelId === order.id ? cancelReasonDraft : ''}
                onCancelReasonChange={setCancelReasonDraft}
                onSelectRecipe={setRecipeLine}
                onAccept={handleAccept}
                onDelay={handleDelay}
                onReady={handleReady}
                onIssue={handleIssue}
                onRequestCancel={handleRequestCancel}
                onAbortCancel={handleAbortCancel}
                onConfirmCancel={handleConfirmCancel}
              />
            );
          })}
        </div>
      )}

      <StopListModal
        isOpen={isStopListOpen}
        menuItems={menuItems}
        addons={addons}
        drinks={drinks}
        onToggle={onToggleStopList}
        onClose={() => setIsStopListOpen(false)}
      />

      <WindowOrderModal
        isOpen={isWindowOpen}
        menuItems={menuItems}
        addons={addons}
        defaultWaitMinutes={waitMinutes}
        onCreate={onCreateWindowOrder}
        onClose={() => setIsWindowOpen(false)}
      />

      <RecipeSheetModal
        line={recipeLine}
        sauceRule={recipesData?.sauceRule}
        menuRecipes={recipesData?.menuRecipes || []}
        addonRecipes={recipesData?.addonRecipes || []}
        ingredients={recipesData?.ingredients || stockSummary?.ingredients || []}
        onClose={() => setRecipeLine(null)}
      />

      <CookStockModal
        isOpen={isStockModalOpen}
        role={role}
        ingredients={stockSummary?.ingredients || []}
        cookCanEditStock={Boolean(stockSummary?.cookCanEditStock)}
        onUpdated={loadKitchenContext}
        onClose={() => setIsStockModalOpen(false)}
      />
    </div>
  );
}
