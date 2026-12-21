import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldOff,
  Users,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { CustomerProfileRow, ShopSettings } from '../../types/menu';
import { formatPriceRub } from '../../utils/menuLogic';

export function AdminCustomersTab({
  refreshKey,
  settings = null,
  onSettingsUpdated,
}: {
  refreshKey: number;
  settings?: ShopSettings | null;
  onSettingsUpdated?: (next: ShopSettings) => void;
}) {
  const [customers, setCustomers] = useState<CustomerProfileRow[]>([]);
  const [searchDraft, setSearchDraft] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [reasonDraft, setReasonDraft] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [thresholdDraft, setThresholdDraft] = useState(() =>
    String(settings?.largeOrderThresholdRub ?? 3000),
  );
  const [savingThreshold, setSavingThreshold] = useState(false);
  const [thresholdFeedback, setThresholdFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (settings?.largeOrderThresholdRub !== undefined) {
      setThresholdDraft(String(settings.largeOrderThresholdRub));
    }
  }, [settings?.largeOrderThresholdRub]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(searchDraft.trim()), 250);
    return () => window.clearTimeout(id);
  }, [searchDraft]);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.getAdminCustomers({
        search: debouncedSearch || undefined,
        blockedOnly,
      });
      setCustomers(res.customers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось загрузить базу клиентов');
    } finally {
      setLoading(false);
    }
  }, [blockedOnly, debouncedSearch]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers, refreshKey]);

  const handleToggleBlock = async (customer: CustomerProfileRow, blocked: boolean, reason = '') => {
    const key = `${customer.platform}:${customer.platformUserId}`;
    setBusyKey(key);
    setErrorMsg(null);
    try {
      const res = await apiClient.setCustomerBlocked(customer.platform, customer.platformUserId, {
        blocked,
        reason,
      });
      setCustomers((prev) =>
        prev.map((c) =>
          c.platform === customer.platform && c.platformUserId === customer.platformUserId
            ? { ...c, ...res.user }
            : c,
        ),
      );
      setEditingKey(null);
      setReasonDraft('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось обновить статус клиента');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Anti-abuse rules card */}
      <section className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-2.5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
          <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
            Защита от ложных заказов
          </h2>
        </div>
        <p className="text-[12px] text-[#9B9184]">
          Обычный клиент может иметь не более 1 активного заказа и оформлять заказ не чаще 1 раза в 15 минут. Заказы от указанной суммы повар увидит с пометкой «Крупный заказ — позвоните».
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[12.5px]">
          <label htmlFor="large-order-threshold" className="font-semibold text-[#E5DDD2]">
            Крупный заказ от (₽):
          </label>
          <input
            id="large-order-threshold"
            type="number"
            min={0}
            max={100000}
            step={100}
            value={thresholdDraft}
            onChange={(e) => setThresholdDraft(e.target.value)}
            className="min-h-[38px] w-24 rounded-xl bg-[#141210] px-3 text-[13px] font-bold text-[#E5A93C] tabular-nums"
          />
          <button
            type="button"
            disabled={savingThreshold}
            onClick={async () => {
              setSavingThreshold(true);
              setThresholdFeedback(null);
              try {
                const parsedThreshold = Number(thresholdDraft);
                const valueToSave =
                  thresholdDraft.trim() !== '' && Number.isFinite(parsedThreshold) && parsedThreshold >= 0
                    ? Math.round(parsedThreshold)
                    : 3000;
                const res = await apiClient.setLargeOrderThreshold(valueToSave);
                onSettingsUpdated?.(res.settings);
                setThresholdFeedback(`Сохранено: от ${res.largeOrderThresholdRub} ₽`);
              } catch (err) {
                setThresholdFeedback(err instanceof Error ? err.message : 'Не удалось сохранить порог');
              } finally {
                setSavingThreshold(false);
              }
            }}
            className="min-h-[38px] cursor-pointer rounded-xl bg-[#262320] px-3.5 text-[12.5px] font-bold text-[#E5A93C] hover:bg-[#322E2A] disabled:opacity-50"
          >
            Сохранить
          </button>
          {thresholdFeedback ? <span className="font-semibold text-emerald-400">{thresholdFeedback}</span> : null}
        </div>
      </section>

      {/* Customer directory & Blacklist */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
            <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
              Профили клиентов и чёрный список
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBlockedOnly((v) => !v)}
              className={
                blockedOnly
                  ? 'min-h-[36px] cursor-pointer rounded-xl bg-[#C8232C] px-3 text-[12px] font-bold text-white'
                  : 'min-h-[36px] cursor-pointer rounded-xl bg-[#141210] px-3 text-[12px] font-semibold text-[#B9B0A4]'
              }
            >
              Только чёрный список
            </button>

            <button
              type="button"
              onClick={() => void loadCustomers()}
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12px] font-semibold text-[#F7F2EA]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Обновить</span>
            </button>
          </div>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9B9184]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="Поиск по имени, телефону, username или ID..."
            aria-label="Поиск клиентов"
            className="min-h-[40px] w-full rounded-xl bg-[#141210] pl-9 pr-3 text-[13px] text-white placeholder-[#70675D]"
          />
        </div>

        {errorMsg ? <p className="text-[12.5px] font-semibold text-[#FF7A80]">{errorMsg}</p> : null}
      </div>

      {loading ? (
        <div className="rounded-2xl bg-[#1C1A18] p-6 text-center text-[13px] text-[#9B9184]">
          Загружаем профили клиентов...
        </div>
      ) : customers.length === 0 ? (
        <div className="rounded-2xl bg-[#1C1A18] p-6 text-center text-[13px] text-[#9B9184]">
          Клиенты не найдены
        </div>
      ) : (
        <div className="space-y-2.5">
          {customers.map((customer) => {
            const key = `${customer.platform}:${customer.platformUserId}`;
            const isEditing = editingKey === key;
            const isBusy = busyKey === key;
            const telDigits = String(customer.phone || '').replace(/[^\d+]/g, '');

            return (
              <div
                key={key}
                className={
                  customer.isBlocked
                    ? 'rounded-2xl border border-[#C8232C]/50 bg-[#1C1A18] p-3.5 space-y-2.5'
                    : 'rounded-2xl border border-white/[0.05] bg-[#1C1A18] p-3.5 space-y-2'
                }
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
                        {customer.savedName || customer.firstName || 'Гость'}
                      </span>
                      <span className="rounded-md bg-[#262320] px-2 py-0.5 text-[11px] uppercase text-[#E5A93C]">
                        {customer.platform}
                      </span>
                      {customer.isBlocked ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#C8232C]/25 px-2 py-0.5 text-[11px] font-bold text-[#FF7A80]">
                          <Ban className="h-3 w-3" aria-hidden="true" />
                          Заблокирован
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#9B9184] tabular-nums">
                      <span>ID: {customer.platformUserId}</span>
                      {customer.username ? <span>@{customer.username}</span> : null}
                      {customer.phone && telDigits ? (
                        <a
                          href={`tel:${telDigits}`}
                          className="inline-flex items-center gap-1 font-semibold text-[#E5A93C] underline"
                        >
                          <Phone className="h-3 w-3" aria-hidden="true" />
                          <span>{customer.phone}</span>
                        </a>
                      ) : null}
                      <span>Заказов: {customer.ordersCount}</span>
                      <span>Сумма: {formatPriceRub(customer.totalSpentRub)}</span>
                    </div>

                    {customer.isBlocked && customer.blockedReason ? (
                      <div className="text-[12px] font-medium text-[#FFB2B6]">
                        Причина: {customer.blockedReason}
                      </div>
                    ) : null}
                  </div>

                  {!customer.isEnvSuperAdmin ? (
                    customer.isBlocked ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleBlock(customer, false)}
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600/20 px-3 text-[12px] font-bold text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Разблокировать</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingKey(isEditing ? null : key);
                          setReasonDraft('');
                        }}
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12px] font-semibold text-[#FF7A80] hover:bg-[#322E2A] disabled:opacity-50"
                      >
                        <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Заблокировать</span>
                      </button>
                    )
                  ) : null}
                </div>

                {isEditing && !customer.isBlocked ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#141210] p-2.5">
                    <input
                      type="text"
                      maxLength={140}
                      value={reasonDraft}
                      onChange={(e) => setReasonDraft(e.target.value)}
                      placeholder="Причина блокировки (например: не забрал заказ)"
                      className="min-h-[38px] min-w-[200px] flex-1 rounded-lg bg-[#1C1A18] px-3 text-[12.5px] text-white placeholder-[#70675D]"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleBlock(customer, true, reasonDraft)}
                      className="min-h-[38px] cursor-pointer rounded-lg bg-[#C8232C] px-3 text-[12px] font-bold text-white disabled:opacity-50"
                    >
                      Подтвердить блок
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingKey(null)}
                      className="min-h-[38px] cursor-pointer rounded-lg bg-[#262320] px-3 text-[12px] text-[#E5DDD2]"
                    >
                      Отмена
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
