import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Download,
  Lock,
  RotateCcw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { apiClient, HttpStatusError } from '../../services/apiClient';
import type { BlackBoxStatusResponse, EveningReport, ShiftStatusResponse } from '../../types/menu';
import { formatPriceRub } from '../../utils/menuLogic';
import { formatGramsCompact, formatStockQuantity, gramsToInputValue } from '../../utils/stockFormat';

type ReconcileSection = 'cash' | 'reconcile' | 'backups';

export function AdminReconciliationTab({
  refreshKey,
  isEnvSuperAdmin = false,
  onDirtyChange,
}: {
  refreshKey: number;
  isEnvSuperAdmin?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [section, setSection] = useState<ReconcileSection>('cash');
  const [report, setReport] = useState<EveningReport | null>(null);
  const [blackBox, setBlackBox] = useState<BlackBoxStatusResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actualInputs, setActualInputs] = useState<Record<string, { value: string; unit: 'g' | 'kg' | 'pcs' }>>({});
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const [saving, setSaving] = useState(false);
  const [sendingTg, setSendingTg] = useState(false);
  const [closingShift, setClosingShift] = useState(false);
  const [unfinishedWarning, setUnfinishedWarning] = useState<ShiftStatusResponse['unfinishedOrders'] | null>(null);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [dangerOpen, setDangerOpen] = useState(false);
  const [bbBusy, setBbBusy] = useState(false);
  const [bbMessage, setBbMessage] = useState<string | null>(null);
  const [restoreTargetFile, setRestoreTargetFile] = useState('');
  const [restorePreview, setRestorePreview] = useState<{
    fileName: string;
    capturedAtLocal?: string;
    preview: Array<{ id: string; name: string; beforeGrams: number; afterGrams: number; deltaGrams: number }>;
  } | null>(null);
  const [restoreConfirmWord, setRestoreConfirmWord] = useState('');
  const [cleanStartOpen, setCleanStartOpen] = useState(false);
  const [cleanStartWord, setCleanStartWord] = useState('');

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const loadReport = useCallback(async () => {
    setLoadError(null);
    try {
      const [data, bb] = await Promise.all([
        apiClient.getEveningReport(),
        apiClient.getBlackBoxStatus().catch(() => null),
      ]);
      setReport(data);
      if (bb) setBlackBox(bb);
      setActualInputs((prev) => {
        const next = { ...prev };
        for (const ing of data.ingredients) {
          if (next[ing.id] === undefined || !dirtyRef.current) {
            const unit: 'g' | 'kg' | 'pcs' = next[ing.id]?.unit || (ing.unit === 'pcs' ? 'pcs' : 'g');
            next[ing.id] = {
              value:
                ing.actualClosingGrams !== null
                  ? gramsToInputValue(ing.actualClosingGrams, unit, ing.pieceWeightGrams)
                  : '',
              unit,
            };
          }
        }
        return next;
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить итоги смены');
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport, refreshKey]);

  const handleSaveReconciliation = async () => {
    if (!report) return;
    setSaving(true);
    setFeedback(null);
    try {
      const payload = report.ingredients.map((ing) => {
        const entry = actualInputs[ing.id];
        return {
          ingredientId: ing.id,
          actualAmount: entry?.value ?? '',
          unit: entry?.unit || (ing.unit === 'pcs' ? 'pcs' : 'g'),
        };
      });
      const updated = await apiClient.reconcileClosingStock(payload);
      setReport(updated);
      setDirty(false);
      setFeedback('Сверка остатков сохранена');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка сохранения сверки');
    } finally {
      setSaving(false);
    }
  };

  const handleCloseShift = async (force = false) => {
    if (!report) return;
    setClosingShift(true);
    setFeedback(null);
    setUnfinishedWarning(null);
    try {
      const res = await apiClient.closeShift({ closeDate: report.shiftDate, force });
      setFeedback(`Смена ${res.shiftDate || report.shiftDate} закрыта`);
      await loadReport();
    } catch (err) {
      if (err instanceof HttpStatusError && err.status === 409) {
        const orders = (err.data?.unfinishedOrders as ShiftStatusResponse['unfinishedOrders']) || [];
        setUnfinishedWarning(orders);
        setFeedback(err.message);
      } else {
        setFeedback(err instanceof Error ? err.message : 'Не удалось закрыть смену');
      }
    } finally {
      setClosingShift(false);
    }
  };

  const runBlackBoxAction = async (fn: () => Promise<void>) => {
    setBbBusy(true);
    setBbMessage(null);
    try {
      await fn();
      await loadReport();
    } catch (err) {
      setBbMessage(err instanceof Error ? err.message : 'Ошибка операции Black Box / Бэкап');
    } finally {
      setBbBusy(false);
    }
  };

  const handleCopyReport = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.summaryText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setFeedback('Не удалось скопировать в буфер обмена');
    }
  };

  const handleSendTelegram = async () => {
    setSendingTg(true);
    setFeedback(null);
    try {
      const res = await apiClient.sendTelegramShiftReport();
      setFeedback(
        res.sentCount > 0
          ? `Отчёт отправлен в Telegram владельцам (${res.sentCount})`
          : 'Отчёт сформирован, но нет подключённых Telegram-админов',
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка отправки отчёта в Telegram');
    } finally {
      setSendingTg(false);
    }
  };

  if (!report) {
    return (
      <div className="rounded-2xl bg-[#1C1A18] p-6 text-center text-[13px] text-[#9B9184]">
        {loadError ? (
          <div className="space-y-3">
            <p className="text-[#FF7A80]">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadReport()}
              className="min-h-[38px] cursor-pointer rounded-xl bg-[#C8232C] px-4 py-2 text-[12px] font-bold text-white"
            >
              Повторить загрузку
            </button>
          </div>
        ) : (
          'Загружаем итоги смены...'
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact KPI Header */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-2xl border border-white/[0.05] bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">Выручка за смену</div>
          <div className="font-display mt-1 text-[20px] font-black text-[#E5A93C] tabular-nums">
            {formatPriceRub(report.revenue.totalRevenueRub)}
          </div>
        </div>
        <div className="rounded-2xl border border-white/[0.05] bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">Онлайн (TG / MAX / Сайт)</div>
          <div className="font-display mt-1 text-[18px] font-extrabold text-[#F7F2EA] tabular-nums">
            {formatPriceRub(report.revenue.onlineRevenueRub)}
          </div>
          <div className="text-[11px] text-[#9B9184] tabular-nums">{report.revenue.onlineCount} зак.</div>
        </div>
        <div className="rounded-2xl border border-white/[0.05] bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">С окна (оффлайн)</div>
          <div className="font-display mt-1 text-[18px] font-extrabold text-[#F7F2EA] tabular-nums">
            {formatPriceRub(report.revenue.windowRevenueRub)}
          </div>
          <div className="text-[11px] text-[#9B9184] tabular-nums">{report.revenue.windowCount} зак.</div>
        </div>
        <div className="rounded-2xl border border-white/[0.05] bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">Статус смены</div>
          <div className="font-display mt-1 text-[16px] font-extrabold text-[#E5A93C]">
            {report.shiftStatus?.activeShift
              ? `Открыта`
              : `Закрыта`}
          </div>
          <div className="text-[11px] text-[#9B9184] tabular-nums">
            {report.revenue.ordersCount} зак. · ср. {formatPriceRub(report.revenue.averageCheckRub)}
          </div>
        </div>
      </div>

      {/* Sub-navigation: Cash / Reconciliation / Backups */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-1.5">
        {(
          [
            ['cash', 'Касса и смена'],
            ['reconcile', 'Сверка остатков'],
            ['backups', 'Бэкапы и откат'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSection(id)}
            className={
              section === id
                ? 'min-h-[40px] cursor-pointer rounded-xl bg-[#E5A93C] px-2 text-[12.5px] font-extrabold text-[#121110]'
                : 'min-h-[40px] cursor-pointer rounded-xl bg-transparent px-2 text-[12.5px] font-semibold text-[#B9B0A4] hover:bg-white/[0.04]'
            }
          >
            {label}
          </button>
        ))}
      </div>

      {section === 'cash' ? (
        <div className="space-y-4">
          {/* Payment methods & Cancellations */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-2xl bg-[#1C1A18] p-3.5">
              <div className="text-[11.5px] font-semibold text-[#9B9184]">Наличные</div>
              <div className="font-display mt-1 text-[17px] font-extrabold text-emerald-300 tabular-nums">
                {formatPriceRub(report.revenue.byPayment?.cash || 0)}
              </div>
            </div>
            <div className="rounded-2xl bg-[#1C1A18] p-3.5">
              <div className="text-[11.5px] font-semibold text-[#9B9184]">Перевод · Карта</div>
              <div className="font-display mt-1 text-[15.5px] font-extrabold text-[#F7F2EA] tabular-nums">
                {formatPriceRub(report.revenue.byPayment?.transfer || 0)} / {formatPriceRub(report.revenue.byPayment?.card || 0)}
              </div>
            </div>
            <div className="rounded-2xl bg-[#1C1A18] p-3.5">
              <div className="text-[11.5px] font-semibold text-[#9B9184]">Отмены</div>
              <div className="font-display mt-1 text-[15.5px] font-extrabold text-[#FF7A80] tabular-nums">
                {report.revenue.cancelledCount || 0} · {formatPriceRub(report.revenue.cancelledAmountRub || 0)}
              </div>
            </div>
          </div>

          {/* Shift Close & Report Actions */}
          <div className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-3">
            <div>
              <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
                Закрытие смены и отчёт ({report.shiftDate})
              </h2>
              <p className="text-[12px] text-[#9B9184]">
                При закрытии смены готовые заказы автоматически перейдут в архив, а копия базы уйдёт в Telegram (если настроен канал).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sendingTg}
                onClick={() => void handleSendTelegram()}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-4 text-[13px] font-bold text-white hover:bg-[#DA2B35] disabled:opacity-50"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>{sendingTg ? 'Отправляем...' : 'Отчёт в Telegram'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyReport()}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3.5 text-[13px] font-bold text-[#F7F2EA] hover:bg-[#322E2A]"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4 text-[#E5A93C]" />}
                <span>{copied ? 'Скопировано' : 'Скопировать отчёт'}</span>
              </button>

              <button
                type="button"
                disabled={closingShift || !report.shiftStatus?.activeShift}
                onClick={() => void handleCloseShift(false)}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3.5 text-[13px] font-bold text-[#E5A93C] hover:bg-[#322E2A] disabled:opacity-45"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>{closingShift ? 'Закрываем...' : 'Закрыть смену'}</span>
              </button>
            </div>

            {feedback ? <p className="text-[12.5px] font-semibold text-[#E5A93C]">{feedback}</p> : null}

            {unfinishedWarning && unfinishedWarning.length > 0 ? (
              <div className="rounded-xl border border-amber-400/50 bg-amber-500/12 p-3 space-y-2 text-[12.5px]">
                <div className="font-bold text-amber-200">
                  Есть незавершённые заказы: {unfinishedWarning.map((o) => `#${o.orderNumber} (${o.status})`).join(', ')}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCloseShift(true)}
                    className="min-h-[36px] cursor-pointer rounded-lg bg-[#C8232C] px-3 text-[12px] font-bold text-white"
                  >
                    Всё равно закрыть смену
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnfinishedWarning(null)}
                    className="min-h-[36px] cursor-pointer rounded-lg bg-[#262320] px-3 text-[12px] font-semibold text-[#E5DDD2]"
                  >
                    Отмена
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Sold items breakdown */}
          <section className="overflow-x-auto rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4">
            <h2 className="font-display mb-2.5 text-[15px] font-extrabold text-[#F7F2EA]">
              Продано за смену ({report.shiftDate})
            </h2>
            {report.soldByMenuItem.length === 0 ? (
              <p className="text-[13px] text-[#9B9184]">За выбранную смену продаж пока нет.</p>
            ) : (
              <table className="w-full min-w-[440px] border-collapse text-left text-[12.5px] tabular-nums">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#9B9184]">
                    <th className="py-2 pr-3 font-semibold">Позиция</th>
                    <th className="px-2 py-2 font-semibold">Всего</th>
                    <th className="px-2 py-2 font-semibold">Онлайн</th>
                    <th className="px-2 py-2 font-semibold">С окна</th>
                    <th className="pl-2 py-2 font-semibold">Выручка</th>
                  </tr>
                </thead>
                <tbody>
                  {report.soldByMenuItem.map((row) => (
                    <tr key={`${row.kind}:${row.itemId}`} className="border-b border-white/[0.04] last:border-0">
                      <td className="py-2 pr-3 font-semibold text-[#F7F2EA]">{row.name}</td>
                      <td className="px-2 py-2 font-extrabold text-[#E5A93C]">{row.totalQty}</td>
                      <td className="px-2 py-2 text-sky-300">{row.onlineQty}</td>
                      <td className="px-2 py-2 text-[#B9B0A4]">{row.windowQty}</td>
                      <td className="pl-2 py-2 font-bold text-[#F7F2EA]">{formatPriceRub(row.revenueRub)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      ) : null}

      {section === 'reconcile' ? (
        <section className="overflow-x-auto rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
                <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
                  Вечерняя сверка склада
                </h2>
              </div>
              <p className="text-[12px] text-[#9B9184]">
                Внесите реальный остаток с весов — система сама покажет расхождение в граммах и рублях.
              </p>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveReconciliation()}
              className="min-h-[40px] cursor-pointer rounded-xl bg-[#E5A93C] px-4 text-[13px] font-extrabold text-[#121110] hover:bg-[#f0b74d] disabled:opacity-50"
            >
              {saving ? 'Сохраняем...' : 'Сохранить факт'}
            </button>
          </div>

          {feedback ? <p className="text-[12.5px] font-semibold text-[#E5A93C]">{feedback}</p> : null}

          <table className="w-full min-w-[780px] border-collapse text-left text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-white/[0.08] text-[#9B9184]">
                <th className="py-2 pr-2 font-semibold">Ингредиент</th>
                <th className="px-2 py-2 font-semibold">Начало</th>
                <th className="px-2 py-2 font-semibold">+ Приход</th>
                <th className="px-2 py-2 font-semibold">− Заказы</th>
                <th className="px-2 py-2 font-semibold">− Списания</th>
                <th className="px-2 py-2 font-semibold">Расчёт</th>
                <th className="px-2 py-2 font-semibold">Факт (ввод)</th>
                <th className="px-2 py-2 font-semibold">Разница</th>
                <th className="pl-2 py-2 font-semibold">Сумма (₽)</th>
              </tr>
            </thead>
            <tbody>
              {report.ingredients.map((ing) => {
                const entry = actualInputs[ing.id] || {
                  value: '',
                  unit: (ing.unit === 'pcs' ? 'pcs' : 'g') as 'g' | 'kg' | 'pcs',
                };
                const parsedRaw = entry.value.trim() !== '' ? Number(entry.value.replace(',', '.')) : null;
                const liveActualGrams =
                  parsedRaw !== null && Number.isFinite(parsedRaw) && parsedRaw >= 0
                    ? entry.unit === 'kg'
                      ? Math.round(parsedRaw * 1000)
                      : entry.unit === 'pcs'
                        ? Math.round(parsedRaw * (ing.pieceWeightGrams || 90))
                        : Math.round(parsedRaw)
                    : null;
                const diff =
                  liveActualGrams !== null
                    ? liveActualGrams - ing.expectedGrams
                    : ing.discrepancyGrams;
                const liveCostRub =
                  diff !== null && (ing.costPriceRubPerKg || 0) > 0
                    ? Math.round(((diff / 1000) * (ing.costPriceRubPerKg || 0)) * 100) / 100
                    : ing.discrepancyCostRub ?? null;

                return (
                  <tr key={ing.id} className="border-b border-white/[0.04] last:border-0">
                    <td className="py-2 pr-2 font-semibold text-[#F7F2EA]">{ing.name}</td>
                    <td className="px-2 py-2 text-[#B9B0A4]">{formatGramsCompact(ing.morningGrams)}</td>
                    <td className="px-2 py-2 text-emerald-400">+{ing.addedTodayGrams} г</td>
                    <td className="px-2 py-2 text-[#FF7A80]">−{ing.deductedTodayGrams} г</td>
                    <td className="px-2 py-2 text-amber-300">−{ing.manualDeductedTodayGrams} г</td>
                    <td className="px-2 py-2 font-bold text-[#F7F2EA]">
                      {formatStockQuantity(ing.expectedGrams, ing.unit, ing.pieceWeightGrams)}
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={entry.value}
                          onChange={(e) => {
                            setDirty(true);
                            setActualInputs((prev) => ({
                              ...prev,
                              [ing.id]: { ...entry, value: e.target.value },
                            }));
                          }}
                          placeholder="—"
                          aria-label={`Фактический остаток ${ing.name}`}
                          className="w-16 rounded-lg bg-[#141210] px-2 py-1 text-right text-[12px] font-bold text-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const nextU: 'g' | 'kg' | 'pcs' =
                              ing.unit === 'pcs'
                                ? entry.unit === 'pcs'
                                  ? 'g'
                                  : 'pcs'
                                : entry.unit === 'g'
                                  ? 'kg'
                                  : 'g';
                            setDirty(true);
                            setActualInputs((prev) => ({
                              ...prev,
                              [ing.id]: { ...entry, unit: nextU },
                            }));
                          }}
                          className="cursor-pointer rounded bg-[#262320] px-1.5 py-1 text-[10.5px] font-bold text-[#E5A93C]"
                        >
                          {entry.unit === 'pcs' ? 'шт' : entry.unit === 'kg' ? 'кг' : 'г'}
                        </button>
                      </div>
                    </td>
                    <td className="px-2 py-2 font-extrabold">
                      {diff === null ? (
                        <span className="text-[#70675D]">—</span>
                      ) : diff === 0 ? (
                        <span className="text-emerald-400">0 г</span>
                      ) : diff > 0 ? (
                        <span className="text-emerald-300">+{diff} г</span>
                      ) : (
                        <span className="text-[#FF7A80]">−{Math.abs(diff)} г</span>
                      )}
                    </td>
                    <td className="pl-2 py-2 font-bold">
                      {liveCostRub === null ? (
                        <span className="text-[#70675D]">—</span>
                      ) : (
                        <span className={liveCostRub < 0 ? 'text-[#FF7A80]' : 'text-[#E5DDD2]'}>
                          {liveCostRub > 0 ? `+${liveCostRub}` : liveCostRub} ₽
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}

      {section === 'backups' ? (
        <section className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Archive className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
                <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
                  Резервные копии базы данных и склада
                </h2>
              </div>
              {blackBox?.lastSnapshotAt ? (
                <p className="mt-0.5 text-[11.5px] text-[#9B9184] tabular-nums">
                  Последний снимок: {blackBox.lastSnapshotAt} · В архиве: {blackBox.snapshotCount ?? blackBox.snapshots.length} снимк.
                </p>
              ) : null}
            </div>
          </div>

          {blackBox?.latestProtectedFromZeroOverwrite ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/12 px-3 py-2 text-[12px] font-bold text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Сработала защита от обнуления склада при старте: последний непустой снимок сохранён отдельно.
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              disabled={bbBusy}
              onClick={() =>
                void runBlackBoxAction(async () => {
                  const res = await apiClient.createBackup();
                  setBbMessage(`Создан бэкап БД: ${res.fileName}`);
                })
              }
              className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-600/20 px-3 text-[12.5px] font-bold text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-50"
            >
              <span>Создать копию БД</span>
            </button>

            <button
              type="button"
              disabled={bbBusy}
              onClick={() =>
                void runBlackBoxAction(async () => {
                  const res = await apiClient.sendBackupToTelegram();
                  setBbMessage(`Бэкап ${res.fileName} отправлен в Telegram (${res.sentCount})`);
                })
              }
              className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12.5px] font-bold text-sky-300 hover:bg-[#322E2A] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Отправить бэкап в TG сейчас</span>
            </button>

            <button
              type="button"
              disabled={bbBusy}
              onClick={() =>
                void runBlackBoxAction(async () => {
                  const file = blackBox?.backups[0]?.fileName || 'lyubo-backup.db';
                  await apiClient.downloadAuthorizedFile('/api/admin/backups/download/latest', file);
                })
              }
              className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12.5px] font-semibold text-[#E5DDD2] hover:bg-[#322E2A] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Скачать свежую копию</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
            <button
              type="button"
              disabled={bbBusy}
              onClick={() =>
                void runBlackBoxAction(async () => {
                  const res = await apiClient.createManualSnapshot();
                  setBbMessage(`Снимок склада сохранён: ${res.fileName}`);
                })
              }
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#141210] px-3 text-[12px] font-semibold text-[#F7F2EA] hover:bg-[#262320]"
            >
              <Archive className="h-3.5 w-3.5 text-[#E5A93C]" aria-hidden="true" />
              <span>Снимок склада сейчас</span>
            </button>

            <button
              type="button"
              disabled={bbBusy}
              onClick={() =>
                void runBlackBoxAction(async () => {
                  await apiClient.downloadAuthorizedFile('/api/admin/blackbox/download/latest', 'lyubo-stock-latest.json');
                })
              }
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#141210] px-3 text-[12px] font-semibold text-[#B9B0A4] hover:bg-[#262320]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>JSON склада</span>
            </button>

            <button
              type="button"
              disabled={bbBusy}
              onClick={() =>
                void runBlackBoxAction(async () => {
                  await apiClient.downloadAuthorizedFile('/api/admin/blackbox/download/journal', 'lyubo-stock-journal.jsonl');
                })
              }
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#141210] px-3 text-[12px] font-semibold text-[#B9B0A4] hover:bg-[#262320]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Журнал движений</span>
            </button>
          </div>

          {bbMessage ? <p className="text-[12.5px] font-semibold text-[#E5A93C]">{bbMessage}</p> : null}

          {isEnvSuperAdmin ? (
            <div className="border-t border-white/[0.06] pt-3 space-y-3">
              <button
                type="button"
                onClick={() => setDangerOpen((v) => !v)}
                aria-expanded={dangerOpen}
                className="flex w-full cursor-pointer items-center justify-between rounded-xl bg-[#C8232C]/10 px-3.5 py-2.5 text-left text-[12.5px] font-extrabold text-[#FF7A80]"
              >
                <span className="inline-flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <span>Аварийное восстановление и сброс (только владелец)</span>
                </span>
                {dangerOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>

              {dangerOpen ? (
                <div className="space-y-3 rounded-xl border border-[#C8232C]/30 bg-[#141210] p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={restoreTargetFile}
                      onChange={(e) => {
                        setRestoreTargetFile(e.target.value);
                        setRestorePreview(null);
                        setRestoreConfirmWord('');
                      }}
                      aria-label="Выбор снимка для восстановления"
                      className="min-h-[38px] rounded-xl bg-[#1C1A18] px-3 text-[12px] text-white"
                    >
                      <option value="">latest.json (последний непустой снимок)</option>
                      {(blackBox?.snapshots || []).map((s) => (
                        <option key={s.fileName} value={s.fileName}>
                          {s.fileName}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={bbBusy}
                      onClick={() =>
                        void runBlackBoxAction(async () => {
                          const preview = await apiClient.restoreBlackBoxSnapshot({
                            fileName: restoreTargetFile || undefined,
                            dryRun: true,
                          });
                          setRestorePreview({
                            fileName: preview.fileName,
                            capturedAtLocal: preview.capturedAtLocal,
                            preview: preview.preview || [],
                          });
                        })
                      }
                      className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#E5A93C] px-3 text-[12px] font-extrabold text-[#121110]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Предпросмотр отката</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCleanStartOpen((v) => !v);
                        setCleanStartWord('');
                      }}
                      className="min-h-[38px] cursor-pointer rounded-xl bg-[#C8232C]/25 px-3 text-[12px] font-bold text-[#FF7A80]"
                    >
                      Чистый старт
                    </button>
                  </div>

                  {restorePreview ? (
                    <div className="rounded-xl border border-[#E5A93C]/40 bg-[#1C1A18] p-3 space-y-2 text-[12px]">
                      <div className="font-bold text-[#F7F2EA]">
                        Снимок {restorePreview.fileName} ({restorePreview.capturedAtLocal}):
                      </div>
                      <div className="grid max-h-40 grid-cols-1 gap-1 overflow-y-auto tabular-nums sm:grid-cols-2">
                        {restorePreview.preview.map((row) => (
                          <div key={row.id} className="flex justify-between gap-2 text-[#CFC6B9]">
                            <span className="truncate">{row.name}</span>
                            <span>
                              {row.beforeGrams} г → <strong className="text-[#E5A93C]">{row.afterGrams} г</strong>
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={restoreConfirmWord}
                          onChange={(e) => setRestoreConfirmWord(e.target.value)}
                          placeholder="Введите RESTORE"
                          className="min-h-[36px] rounded-lg bg-[#141210] px-2.5 text-[12px] font-bold text-white"
                        />
                        <button
                          type="button"
                          disabled={bbBusy || restoreConfirmWord.trim() !== 'RESTORE'}
                          onClick={() =>
                            void runBlackBoxAction(async () => {
                              await apiClient.restoreBlackBoxSnapshot({
                                fileName: restoreTargetFile || undefined,
                                dryRun: false,
                                confirm: 'RESTORE',
                              });
                              setRestorePreview(null);
                              setRestoreConfirmWord('');
                              setBbMessage('Склад успешно восстановлен из снимка');
                            })
                          }
                          className="min-h-[36px] cursor-pointer rounded-lg bg-[#C8232C] px-3 text-[12px] font-bold text-white disabled:opacity-40"
                        >
                          Применить откат
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {cleanStartOpen ? (
                    <div className="rounded-xl border border-[#C8232C]/60 bg-[#C8232C]/12 p-3 space-y-2 text-[12px]">
                      <div className="font-bold text-[#FFB2B6]">
                        Удалит тестовые заказы и смены (склад, меню и персонал останутся). Введите CLEAN_START:
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={cleanStartWord}
                          onChange={(e) => setCleanStartWord(e.target.value)}
                          placeholder="CLEAN_START"
                          className="min-h-[36px] rounded-lg bg-[#1C1A18] px-2.5 text-[12px] font-bold text-white"
                        />
                        <button
                          type="button"
                          disabled={bbBusy || cleanStartWord.trim() !== 'CLEAN_START'}
                          onClick={() =>
                            void runBlackBoxAction(async () => {
                              const res = await apiClient.runCleanStart();
                              setCleanStartOpen(false);
                              setCleanStartWord('');
                              setBbMessage(`Чистый старт выполнен (бэкап: ${res.backupFileName || 'создан'})`);
                            })
                          }
                          className="min-h-[36px] cursor-pointer rounded-lg bg-[#C8232C] px-3 text-[12px] font-bold text-white disabled:opacity-40"
                        >
                          Выполнить чистый старт
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
