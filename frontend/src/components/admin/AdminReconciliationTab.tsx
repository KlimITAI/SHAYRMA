import { useCallback, useEffect, useState } from 'react';
import { Check, ClipboardCheck, Copy, Send } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { EveningReport } from '../../types/menu';
import { formatPriceRub } from '../../utils/menuLogic';
import { formatGramsCompact, formatStockQuantity, gramsToInputValue } from '../../utils/stockFormat';

export function AdminReconciliationTab({ refreshKey }: { refreshKey: number }) {
  const [report, setReport] = useState<EveningReport | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actualInputs, setActualInputs] = useState<Record<string, { value: string; unit: 'g' | 'kg' | 'pcs' }>>({});
  const [saving, setSaving] = useState(false);
  const [sendingTg, setSendingTg] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await apiClient.getEveningReport();
      setReport(data);
      setActualInputs((prev) => {
        const next = { ...prev };
        for (const ing of data.ingredients) {
          if (next[ing.id] === undefined) {
            const unit: 'g' | 'kg' | 'pcs' = ing.unit === 'pcs' ? 'pcs' : 'g';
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
      setFeedback('Сверка остатков сохранена');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка сохранения сверки');
    } finally {
      setSaving(false);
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
      {/* Revenue KPI */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-2xl bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">Выручка за смену</div>
          <div className="font-display mt-1 text-[20px] font-black text-[#E5A93C] tabular-nums">
            {formatPriceRub(report.revenue.totalRevenueRub)}
          </div>
        </div>
        <div className="rounded-2xl bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">Онлайн (TG / MAX / Сайт)</div>
          <div className="font-display mt-1 text-[18px] font-extrabold text-[#F7F2EA] tabular-nums">
            {formatPriceRub(report.revenue.onlineRevenueRub)}
          </div>
          <div className="text-[11px] text-[#9B9184] tabular-nums">{report.revenue.onlineCount} зак.</div>
        </div>
        <div className="rounded-2xl bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">С окна (оффлайн)</div>
          <div className="font-display mt-1 text-[18px] font-extrabold text-[#F7F2EA] tabular-nums">
            {formatPriceRub(report.revenue.windowRevenueRub)}
          </div>
          <div className="text-[11px] text-[#9B9184] tabular-nums">{report.revenue.windowCount} зак.</div>
        </div>
        <div className="rounded-2xl bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">Заказов · Ср. чек</div>
          <div className="font-display mt-1 text-[18px] font-extrabold text-[#F7F2EA] tabular-nums">
            {report.revenue.ordersCount} · {formatPriceRub(report.revenue.averageCheckRub)}
          </div>
        </div>
      </div>

      {/* Report Export Buttons */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-[#1C1A18] p-3.5">
        <button
          type="button"
          onClick={() => void handleCopyReport()}
          className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3.5 text-[12.5px] font-bold text-[#F7F2EA] hover:bg-[#322E2A]"
        >
          {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4 text-[#E5A93C]" />}
          <span>{copied ? 'Отчёт скопирован' : 'Скопировать отчёт'}</span>
        </button>

        <button
          type="button"
          disabled={sendingTg}
          onClick={() => void handleSendTelegram()}
          className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-4 text-[12.5px] font-bold text-white hover:bg-[#DA2B35] disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          <span>{sendingTg ? 'Отправляем...' : 'Отправить отчёт в Telegram'}</span>
        </button>

        {feedback ? <span className="text-[12.5px] font-semibold text-[#E5A93C]">{feedback}</span> : null}
      </div>

      {/* Sold items breakdown */}
      <section className="overflow-x-auto rounded-2xl bg-[#1C1A18] p-4">
        <h2 className="font-display mb-2.5 text-[15px] font-extrabold text-[#F7F2EA]">
          Продано по позициям меню ({report.shiftDate})
        </h2>
        {report.soldByMenuItem.length === 0 ? (
          <p className="text-[13px] text-[#9B9184]">За выбранную смену продаж пока нет.</p>
        ) : (
          <table className="w-full min-w-[440px] border-collapse text-left text-[12.5px] tabular-nums">
            <thead>
              <tr className="border-b border-white/[0.08] text-[#9B9184]">
                <th className="py-2 pr-3 font-semibold">Позиция</th>
                <th className="px-2 py-2 font-semibold">Всего, шт</th>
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

      {/* Reconciliation table */}
      <section className="overflow-x-auto rounded-2xl bg-[#1C1A18] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
            <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
              Сверка склада при закрытии смены
            </h2>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveReconciliation()}
            className="min-h-[38px] cursor-pointer rounded-xl bg-[#E5A93C] px-4 text-[12.5px] font-extrabold text-[#121110] hover:bg-[#f0b74d] disabled:opacity-50"
          >
            {saving ? 'Сохраняем...' : 'Сохранить фактические остатки'}
          </button>
        </div>

        <table className="w-full min-w-[780px] border-collapse text-left text-[12px] tabular-nums">
          <thead>
            <tr className="border-b border-white/[0.08] text-[#9B9184]">
              <th className="py-2 pr-2 font-semibold">Ингредиент</th>
              <th className="px-2 py-2 font-semibold">Начало</th>
              <th className="px-2 py-2 font-semibold">+ Приход</th>
              <th className="px-2 py-2 font-semibold">− Заказы</th>
              <th className="px-2 py-2 font-semibold">− Списания</th>
              <th className="px-2 py-2 font-semibold">Расчётный</th>
              <th className="px-2 py-2 font-semibold">Факт (ввод)</th>
              <th className="pl-2 py-2 font-semibold">Расхождение</th>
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
                        onChange={(e) =>
                          setActualInputs((prev) => ({
                            ...prev,
                            [ing.id]: { ...entry, value: e.target.value },
                          }))
                        }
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
                  <td className="pl-2 py-2 font-extrabold">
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
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
