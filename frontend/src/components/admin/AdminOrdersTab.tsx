import { useCallback, useEffect, useState } from 'react';
import { Ban, CheckCircle2, Phone, RefreshCw, Search, ShieldOff } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { BackendOrder, OrderSource, OrderStatus, PaymentMethod } from '../../types/menu';
import { formatPriceRub } from '../../utils/menuLogic';

const STATUS_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Все' },
  { id: 'active', label: 'В работе' },
  { id: 'ready', label: 'Готовые' },
  { id: 'issued', label: 'Выданные' },
  { id: 'cancelled', label: 'Отменённые' },
];

const SOURCE_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Все каналы' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'max', label: 'MAX' },
  { id: 'web', label: 'Сайт' },
  { id: 'window', label: 'С окна' },
];

const STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Ожидает',
  preparing: 'Готовится',
  ready: 'Готов',
  issued: 'Выдан',
  cancelled: 'Отменён',
};

const SOURCE_LABELS: Record<OrderSource, string> = {
  telegram: 'Telegram',
  max: 'MAX',
  web: 'Сайт',
  window: 'С окна',
};

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Нал',
  transfer: 'Перевод',
  card: 'Карта',
};

const PAGE_LIMIT = 25;

export function AdminOrdersTab({
  refreshKey,
  serverNow,
}: {
  refreshKey: number;
  serverNow?: string;
}) {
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
  const [blockingOrderId, setBlockingOrderId] = useState<number | null>(null);
  const [blockReasonDraft, setBlockReasonDraft] = useState('');
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchDraft.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  const computeDateFrom = useCallback(() => {
    const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN;
    const now = Number.isFinite(parsedServerNow) ? new Date(parsedServerNow) : new Date();
    if (period === 'today') {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Novokuznetsk' }).format(now);
    }
    if (period === 'week') {
      const weekAgo = new Date(now.getTime() - 6 * 86_400_000);
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Novokuznetsk' }).format(weekAgo);
    }
    return undefined;
  }, [period, serverNow]);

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
    <div className="space-y-3.5">
      <div className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-3.5 space-y-3">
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
                    ? 'min-h-[36px] cursor-pointer rounded-xl bg-[#E5A93C] px-3 text-[12px] font-extrabold text-[#121110]'
                    : 'min-h-[36px] cursor-pointer rounded-xl bg-[#141210] px-3 text-[12px] font-semibold text-[#B9B0A4] hover:bg-[#24211E]'
                }
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadOrders()}
            className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12px] font-semibold text-[#F7F2EA] hover:bg-[#322E2A]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Обновить</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <div className="relative sm:col-span-6">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9B9184]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="№ заказа, телефон, имя или блюдо..."
              aria-label="Поиск заказов"
              className="min-h-[40px] w-full rounded-xl bg-[#141210] pl-9 pr-3 text-[13px] text-white placeholder-[#70675D]"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Статус заказа"
            className="min-h-[40px] rounded-xl bg-[#141210] px-3 text-[12.5px] font-semibold text-white sm:col-span-3"
          >
            {STATUS_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                Статус: {f.label}
              </option>
            ))}
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            aria-label="Канал заказа"
            className="min-h-[40px] rounded-xl bg-[#141210] px-3 text-[12.5px] font-semibold text-white sm:col-span-3"
          >
            {SOURCE_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#9B9184]">
          {!loading && !loadError ? (
            <span className="tabular-nums">
              Показано {orders.length} из {totalCount}
            </span>
          ) : (
            <span />
          )}
          {actionMessage ? <span className="font-semibold text-[#E5A93C]">{actionMessage}</span> : null}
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
            className="cursor-pointer rounded-xl bg-[#C8232C] px-4 py-2 text-[12.5px] font-bold text-white"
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
          {orders.map((order) => {
            const telDigits = String(order.phone || '').replace(/[^\d+]/g, '');
            return (
              <div key={order.id} className="rounded-2xl border border-white/[0.05] bg-[#1C1A18] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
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
                    {order.customerIsBlocked ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[#C8232C]/25 px-1.5 py-0.5 text-[11px] font-bold text-[#FF7A80]">
                        <Ban className="h-3 w-3" aria-hidden="true" />
                        В чёрном списке
                      </span>
                    ) : null}
                  </div>
                  <span className="font-display text-[16px] font-extrabold text-[#F7F2EA] tabular-nums">
                    {formatPriceRub(order.totalPriceRub)}
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#9B9184]">
                  <span className="flex flex-wrap items-center gap-1.5 text-[#E5DDD2]">
                    <span>{order.customerName || 'Клиент'}</span>
                    {order.phone && telDigits ? (
                      <a
                        href={`tel:${telDigits}`}
                        className="inline-flex items-center gap-1 font-semibold text-[#E5A93C] underline"
                      >
                        <Phone className="h-3 w-3" aria-hidden="true" />
                        <span>{order.phone}</span>
                      </a>
                    ) : null}
                  </span>
                  <span className="tabular-nums">{new Date(order.createdAt).toLocaleString('ru-RU')}</span>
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

                {order.status === 'cancelled' && order.cancelReason ? (
                  <div className="mt-2 rounded-lg bg-[#C8232C]/15 px-2.5 py-1.5 text-[12px] text-[#FFB2B6]">
                    Причина отмены: {order.cancelReason}
                  </div>
                ) : null}

                {order.source !== 'window' && order.platformUserId ? (
                  <div className="mt-2.5 border-t border-white/[0.05] pt-2">
                    {order.customerIsBlocked ? (
                      <button
                        type="button"
                        onClick={async () => {
                          setActionMessage(null);
                          try {
                            await apiClient.setCustomerBlocked(order.platform, order.platformUserId, {
                              blocked: false,
                            });
                            setActionMessage(`Клиент ${order.customerName || order.platformUserId} разблокирован`);
                            await loadOrders();
                          } catch (err) {
                            setActionMessage(err instanceof Error ? err.message : 'Ошибка разблокировки');
                          }
                        }}
                        className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg bg-emerald-600/20 px-2.5 text-[11.5px] font-bold text-emerald-300"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Разблокировать клиента</span>
                      </button>
                    ) : blockingOrderId === order.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          maxLength={140}
                          value={blockReasonDraft}
                          onChange={(e) => setBlockReasonDraft(e.target.value)}
                          placeholder="Причина (например: не забрал заказ)"
                          className="min-h-[36px] min-w-[160px] flex-1 rounded-lg bg-[#141210] px-2.5 text-[12px] text-white placeholder-[#70675D]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setActionMessage(null);
                            try {
                              await apiClient.setCustomerBlocked(order.platform, order.platformUserId, {
                                blocked: true,
                                reason: blockReasonDraft,
                              });
                              setBlockingOrderId(null);
                              setBlockReasonDraft('');
                              setActionMessage(
                                `Клиент ${order.customerName || order.platformUserId} добавлен в чёрный список`,
                              );
                              await loadOrders();
                            } catch (err) {
                              setActionMessage(err instanceof Error ? err.message : 'Ошибка блокировки');
                            }
                          }}
                          className="min-h-[36px] cursor-pointer rounded-lg bg-[#C8232C] px-3 text-[11.5px] font-bold text-white"
                        >
                          Подтвердить блок
                        </button>
                        <button
                          type="button"
                          onClick={() => setBlockingOrderId(null)}
                          className="min-h-[36px] cursor-pointer rounded-lg bg-[#262320] px-3 text-[11.5px] text-[#E5DDD2]"
                        >
                          Отмена
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setBlockingOrderId(order.id);
                          setBlockReasonDraft('');
                        }}
                        className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#141210] px-2.5 text-[11.5px] font-semibold text-[#9B9184] hover:text-[#FF7A80]"
                      >
                        <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Заблокировать клиента</span>
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}

          {orders.length < totalCount ? (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMoreOrders()}
              className="w-full min-h-[44px] cursor-pointer rounded-xl bg-[#262320] text-[13px] font-bold text-[#F7F2EA] hover:bg-[#322E2A] disabled:opacity-50"
            >
              {loadingMore ? 'Загружаем...' : `Показать ещё (${totalCount - orders.length})`}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
