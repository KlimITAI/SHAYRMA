import { useCallback, useEffect, useState } from 'react';
import { PackagePlus } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { EveningReport } from '../../types/menu';
import { formatPriceRub } from '../../utils/menuLogic';

function formatGrams(grams: number): string {
  if (Math.abs(grams) >= 1000) {
    const kg = (grams / 1000).toFixed(2).replace('.', ',');
    return `${grams} г (${kg} кг)`;
  }
  return `${grams} г`;
}

export function AdminInventoryTab({ refreshKey }: { refreshKey: number }) {
  const [report, setReport] = useState<EveningReport | null>(null);
  const [ingredientId, setIngredientId] = useState('chicken');
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<'g' | 'kg'>('kg');
  const [mode, setMode] = useState<'add' | 'set_morning'>('add');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await apiClient.getEveningReport();
      setReport(data);
      setIngredientId((prev) =>
        data.ingredients.length > 0 && !data.ingredients.some((i) => i.id === prev)
          ? data.ingredients[0].id
          : prev,
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить отчёт склада');
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport, refreshKey]);

  const handleRestock = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(String(amount).replace(',', '.'));
    if (!Number.isFinite(numeric) || numeric < 0) {
      setFeedback('Укажите корректное количество');
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await apiClient.restockIngredient({
        ingredientId,
        amount: numeric,
        unit,
        mode,
      });
      setAmount('');
      setFeedback('Остатки склада обновлены');
      await loadReport();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка обновления склада');
    } finally {
      setSaving(false);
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
          'Загружаем склад и вечерний отчёт...'
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Revenue summary cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-2xl bg-[#1C1A18] p-3.5">
          <div className="text-[11.5px] font-semibold text-[#9B9184]">Выручка за день</div>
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
          <div className="text-[11.5px] font-semibold text-[#9B9184]">Окно (оффлайн)</div>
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

      {/* Morning stock / Restock form */}
      <form onSubmit={handleRestock} className="rounded-2xl bg-[#1C1A18] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <PackagePlus className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
          <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
            Утренний приход и пополнение склада
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          <select
            value={ingredientId}
            onChange={(e) => setIngredientId(e.target.value)}
            aria-label="Ингредиент"
            className="min-h-[44px] rounded-xl bg-[#141210] px-3 text-[13.5px] font-semibold text-white"
          >
            {report.ingredients.map((ing) => (
              <option key={ing.id} value={ing.id}>
                {ing.name}
              </option>
            ))}
          </select>

          <div className="flex gap-1.5">
            <input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={unit === 'kg' ? 'Например: 5' : 'Например: 1500'}
              className="min-h-[44px] w-full rounded-xl bg-[#141210] px-3 text-[14px] text-white placeholder-[#70675D]"
            />
            <button
              type="button"
              onClick={() => setUnit((u) => (u === 'kg' ? 'g' : 'kg'))}
              className="min-h-[44px] shrink-0 cursor-pointer rounded-xl bg-[#262320] px-3 text-[13px] font-bold text-[#E5A93C]"
            >
              {unit === 'kg' ? 'кг' : 'г'}
            </button>
          </div>

          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as 'add' | 'set_morning')}
            aria-label="Режим внесения"
            className="min-h-[44px] rounded-xl bg-[#141210] px-3 text-[13px] font-semibold text-white"
          >
            <option value="add">+ Пополнение в смену</option>
            <option value="set_morning">Задать утренний остаток</option>
          </select>

          <button
            type="submit"
            disabled={saving || !amount}
            className="min-h-[44px] cursor-pointer rounded-xl bg-[#C8232C] px-4 text-[13.5px] font-bold text-white hover:bg-[#DA2B35] disabled:opacity-50"
          >
            {saving ? 'Сохраняем...' : 'Внести'}
          </button>
        </div>

        {feedback ? <p className="text-[12.5px] font-semibold text-[#E5A93C]">{feedback}</p> : null}
      </form>

      {/* Evening accounting table */}
      <div className="overflow-x-auto rounded-2xl bg-[#1C1A18] p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
            Вечерний отчёт по остаткам ({report.shiftDate})
          </h2>
        </div>

        <table className="w-full min-w-[540px] border-collapse text-left text-[12.5px] tabular-nums">
          <thead>
            <tr className="border-b border-white/[0.08] text-[#9B9184]">
              <th className="py-2 pr-3 font-semibold">Ингредиент</th>
              <th className="px-2 py-2 font-semibold">Было утром</th>
              <th className="px-2 py-2 font-semibold">Приход за день</th>
              <th className="px-2 py-2 font-semibold">Расход по заказам</th>
              <th className="pl-2 py-2 font-semibold">Остаток на вечер</th>
            </tr>
          </thead>
          <tbody>
            {report.ingredients.map((ing) => {
              const lowStock = ing.currentGrams <= 500;
              return (
                <tr key={ing.id} className="border-b border-white/[0.04] last:border-0">
                  <td className="py-2.5 pr-3 font-semibold text-[#F7F2EA]">{ing.name}</td>
                  <td className="px-2 py-2.5 text-[#B9B0A4]">{formatGrams(ing.morningGrams)}</td>
                  <td className="px-2 py-2.5 text-emerald-400">+{formatGrams(ing.addedTodayGrams)}</td>
                  <td className="px-2 py-2.5 text-[#FF7A80]">-{formatGrams(ing.deductedTodayGrams)}</td>
                  <td
                    className={
                      lowStock
                        ? 'pl-2 py-2.5 font-extrabold text-[#FF7A80]'
                        : 'pl-2 py-2.5 font-extrabold text-[#E5A93C]'
                    }
                  >
                    {formatGrams(ing.currentGrams)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
