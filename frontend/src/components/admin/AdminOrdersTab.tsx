import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { BackendOrder, OrderSource, OrderStatus, PaymentMethod } from '../../types/menu';
import { formatPriceRub } from '../../utils/menuLogic';

const STATUS_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Все' },
  { id: 'active', label: 'Активные' },
  { id: 'ready', label: 'Готовые' },
  { id: 'cancelled', label: 'Отменённые' },
];

const SOURCE_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Все каналы' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'max', label: 'MAX' },
  { id: 'web', label: 'Сайт' },
  { id: 'window', label: 'Окно' },
];

const STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Ожидает',
  preparing: 'Готовится',
  ready: 'Готов',
  cancelled: 'Отменён',
};

const SOURCE_LABELS: Record<OrderSource, string> = {
  telegram: 'Telegram',
  max: 'MAX',
  web: 'Сайт',
  window: 'Окно',
};

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Наличные',
  transfer: 'Перевод',
  card: 'Карта',
};

const PAGE_LIMIT = 25;

export function AdminOrdersTab({ refreshKey }: { refreshKey: number }) {
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [period, setPeriod] = useState<'today' | 'week' | 'all'>('today');
  const [searchDraft, setSearchDraft] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [orders, setOrders] = useState<BackendOrder[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchDraft.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  const computeDateFrom = useCallback(() => {
    const now = new Date();
    if (period === 'today') {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Novokuznetsk' }).format(now);
    }
    if (period === 'week') {
      const weekAgo = new Date(now.getTime() - 6 * 86_400_000);
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Novokuznetsk' }).format(weekAgo);
    }
    return undefined;
  }, [period]);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiClient.getAdminOrders({
        status: statusFilter,
        source: sourceFilter,
        dateFrom: computeDateFrom(),
        search: debouncedSearch || undefined,
        limit: PAGE_LIMIT,
        offset: 0,
      });
      setOrders(res.orders);
      setTotalCount(res.total);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить историю заказов');
    } finally {
      setLoading(false);
    }
  }, [computeDateFrom, debouncedSearch, sourceFilter, statusFilter]);

  const loadMoreOrders = useCallback(async () => {
    if (loadingMore || orders.length >= totalCount) return;
    setLoadingMore(true);
    try {
      const res = await apiClient.getAdminOrders({
        status: statusFilter,
        source: sourceFilter,
        dateFrom: computeDateFrom(),
        search: debouncedSearch || undefined,
        limit: PAGE_LIMIT,
        offset: orders.length,
      });
      setOrders((prev) => {
        const seen = new Set(prev.map((o) => o.id));
        return [...prev, ...res.orders.filter((o) => !seen.has(o.id))];
      });
      setTotalCount(res.total);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Не удалось догрузить заказы');
    } finally {
      setLoadingMore(false);
    }
  }, [computeDateFrom, debouncedSearch, loadingMore, orders.length, sourceFilter, statusFilter, totalCount]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders, refreshKey]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-[#1C1A18] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {(
              [
                ['today', 'Сегодня'],
                ['week', '7 дней'],
                ['all', 'За всё время'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPeriod(id)}
                className={
                  period === id
                    ? 'cursor-pointer rounded-xl bg-[#E5A93C] px-3 py-1.5 text-[12px] font-extrabold text-[#121110]'
                    : 'cursor-pointer rounded-xl bg-[#141210] px-3 py-1.5 text-[12px] font-semibold text-[#B9B0A4]'
                }
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadOrders()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 py-1.5 text-[12px] font-semibold text-[#F7F2EA]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Обновить</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={
                statusFilter === f.id
                  ? 'cursor-pointer rounded-full bg-[#C8232C] px-3 py-1 text-[12px] font-bold text-white'
                  : 'cursor-pointer rounded-full bg-[#141210] px-3 py-1 text-[12px] text-[#B9B0A4]'
              }
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {SOURCE_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSourceFilter(f.id)}
              className={
                sourceFilter === f.id
                  ? 'cursor-pointer rounded-full bg-white/15 px-3 py-1 text-[12px] font-bold text-white'
                  : 'cursor-pointer rounded-full bg-[#141210] px-3 py-1 text-[12px] text-[#9B9184]'
              }
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9B9184]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="Поиск по № заказа, телефону, имени или блюду..."
              aria-label="Поиск заказов"
              className="min-h-[38px] w-full rounded-xl bg-[#141210] pl-8 pr-3 text-[12.5px] text-white placeholder-[#70675D]"
            />
          </div>
          {!loading && !loadError ? (
            <span className="text-[11.5px] font-semibold text-[#9B9184] tabular-nums">
              Показано {orders.length} из {totalCount}
            </span>
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl bg-[#1C1A18] p-6 text-center text-[13px] text-[#9B9184]">
          Загружаем заказы...
        </div>
      ) : loadError ? (
        <div className="rounded-2xl bg-[#1C1A18] p-6 text-center text-[13px] space-y-2.5">
          <p className="text-[#FF7A80]">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadOrders()}
            className="cursor-pointer rounded-xl bg-[#C8232C] px-4 py-2 text-[12px] font-bold text-white"
          >
            Повторить
          </button>
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-2xl bg-[#1C1A18] p-6 text-center text-[13px] text-[#9B9184]">
          По выбранным фильтрам заказов нет
        </div>
      ) : (
        <div className="space-y-2.5">
          {orders.map((order) => (
            <div key={order.id} className="rounded-2xl bg-[#1C1A18] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-display text-[16px] font-black text-white tabular-nums">
                    #{order.orderNumber}
                  </span>
                  <span className="rounded-md bg-[#262320] px-2 py-0.5 text-[11px] font-bold text-[#E5A93C]">
                    {SOURCE_LABELS[order.source]}
                  </span>
                  <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-semibold text-[#E5DDD2]">
                    {STATUS_LABELS[order.status]}
                  </span>
                  {order.paymentMethod ? (
                    <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                      {PAYMENT_LABELS[order.paymentMethod]}
                    </span>
                  ) : null}
                </div>
                <span className="font-display text-[15px] font-extrabold text-[#F7F2EA] tabular-nums">
                  {formatPriceRub(order.totalPriceRub)}
                </span>
              </div>

              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#9B9184]">
                <span>
                  {order.customerName || 'Клиент'}
                  {order.phone ? ` · ${order.phone}` : ''}
                </span>
                <span>{new Date(order.createdAt).toLocaleString('ru-RU')}</span>
              </div>

              <ul className="mt-2 space-y-1 border-t border-white/[0.05] pt-2 text-[12.5px] text-[#CFC6B9]">
                {order.items.map((line, idx) => (
                  <li key={idx}>
                    • {line.name} ×{line.quantity}
                    {line.addons.length > 0 ? ` (+ ${line.addons.map((a) => a.name).join(', ')})` : ''}
                    {line.removedIngredients.length > 0 ? ` [${line.removedIngredients.join(', ')}]` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {orders.length < totalCount ? (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMoreOrders()}
              className="w-full min-h-[42px] cursor-pointer rounded-xl bg-[#262320] text-[13px] font-bold text-[#F7F2EA] hover:bg-[#322E2A] disabled:opacity-50"
            >
              {loadingMore ? 'Загружаем...' : `Показать ещё (${totalCount - orders.length})`}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
