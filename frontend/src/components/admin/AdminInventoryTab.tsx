import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  MinusCircle,
  PackagePlus,
  SlidersHorizontal,
  Sunrise,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { EveningReport, IngredientStock } from '../../types/menu';
import {
  formatStockQuantity,
  getStockHealthLevel,
  getStockPercent,
  gramsToInputValue,
} from '../../utils/stockFormat';

const WRITE_OFF_REASONS = ['Брак', 'Порча', 'Персонал'];

export function AdminInventoryTab({
  refreshKey,
  onCatalogChanged,
  onDirtyChange,
}: {
  refreshKey: number;
  onCatalogChanged?: () => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [report, setReport] = useState<EveningReport | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [actionMode, setActionMode] = useState<'restock' | 'writeoff'>('restock');
  const [ingredientId, setIngredientId] = useState('chicken');
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<'g' | 'kg' | 'pcs'>('kg');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [closingPrevDate, setClosingPrevDate] = useState<string | null>(null);

  const [isShiftOpenExpanded, setIsShiftOpenExpanded] = useState(false);
  const [showThresholds, setShowThresholds] = useState(false);
  const [shiftOpenDirty, setShiftOpenDirty] = useState(false);
  const [shiftOpenDraft, setShiftOpenDraft] = useState<
    Record<string, { amount: string; unit: 'g' | 'kg' | 'pcs' }>
  >({});
  const [thresholdDraft, setThresholdDraft] = useState<Record<string, string>>({});
  const [costDraft, setCostDraft] = useState<Record<string, string>>({});
  const [ingSaveState, setIngSaveState] = useState<Record<string, 'saving' | 'saved' | 'error' | 'dirty'>>({});

  const hydrateDrafts = (ingredients: readonly IngredientStock[]) => {
    setShiftOpenDraft((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const next: Record<string, { amount: string; unit: 'g' | 'kg' | 'pcs' }> = {};
      for (const ing of ingredients) {
        const u: 'g' | 'kg' | 'pcs' = ing.unit === 'pcs' ? 'pcs' : 'kg';
        next[ing.id] = {
          amount: gramsToInputValue(ing.morningGrams, u, ing.pieceWeightGrams),
          unit: u,
        };
      }
      return next;
    });
    setThresholdDraft((prev) => {
      const next = { ...prev };
      for (const ing of ingredients) {
        if (next[ing.id] === undefined) {
          next[ing.id] = String(ing.warningGrams);
        }
      }
      return next;
    });
    setCostDraft((prev) => {
      const next = { ...prev };
      for (const ing of ingredients) {
        if (next[ing.id] === undefined) {
          next[ing.id] = String(ing.costPriceRubPerKg ?? 0);
        }
      }
      return next;
    });
  };

  const hasDirty =
    shiftOpenDirty ||
    Boolean(amount.trim()) ||
    Object.values(ingSaveState).some((s) => s === 'saving' || s === 'dirty');

  useEffect(() => {
    onDirtyChange?.(hasDirty);
  }, [hasDirty, onDirtyChange]);

  useEffect(() => {
    if (!hasDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasDirty]);

  const loadReport = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await apiClient.getEveningReport();
      setReport(data);
      hydrateDrafts(data.ingredients);
      setIngredientId((prev) =>
        data.ingredients.length > 0 && !data.ingredients.some((i) => i.id === prev)
          ? data.ingredients[0].id
          : prev,
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить данные склада');
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport, refreshKey]);

  const handleSelectIngredient = (nextId: string) => {
    setIngredientId(nextId);
    const target = report?.ingredients.find((i) => i.id === nextId);
    if (target?.unit === 'pcs') setUnit('pcs');
    else if (unit === 'pcs') setUnit('kg');
  };

  const handleStockAction = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(String(amount).replace(',', '.'));
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setFeedback('Укажите положительное количество');
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      if (actionMode === 'restock') {
        await apiClient.restockIngredient({
          ingredientId,
          amount: numeric,
          unit,
          mode: 'add',
        });
        setFeedback('Приход успешно записан');
      } else {
        const cleanReason = reason.trim();
        if (!cleanReason) {
          setFeedback('Укажите обязательную причину списания (брак, порча, персонал)');
          setSaving(false);
          return;
        }
        await apiClient.writeOffIngredient({
          ingredientId,
          amount: numeric,
          unit,
          reason: cleanReason,
        });
        setReason('');
        setFeedback('Списание зафиксировано в журнале смены');
      }
      setAmount('');
      await loadReport();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Ошибка операции со складом');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenShiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!report) return;
    setSaving(true);
    setFeedback(null);
    try {
      const entries = report.ingredients.map((ing) => {
        const draft = shiftOpenDraft[ing.id];
        return {
          ingredientId: ing.id,
          amount: Number(String(draft?.amount || '0').replace(',', '.')) || 0,
          unit: draft?.unit || (ing.unit === 'pcs' ? 'pcs' : 'kg'),
        };
      });
      await apiClient.batchOpenShift(entries);
      setShiftOpenDirty(false);
      setIsShiftOpenExpanded(false);
      setFeedback('Стартовые остатки на открытие смены сохранены по всем позициям');
      await loadReport();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Не удалось открыть смену');
    } finally {
      setSaving(false);
    }
  };

  const handleClosePreviousShift = async (shiftDate: string) => {
    setClosingPrevDate(shiftDate);
    setFeedback(null);
    try {
      await apiClient.closeShift({ closeDate: shiftDate, force: true });
      setFeedback(`Прошлая смена ${shiftDate} закрыта`);
      await loadReport();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Не удалось закрыть прошлую смену');
    } finally {
      setClosingPrevDate(null);
    }
  };

  const persistIngredientSettings = async (ing: IngredientStock, nextWarn?: number, nextCost?: number) => {
    const warn =
      nextWarn !== undefined
        ? nextWarn
        : Math.max(0, Math.round(Number(thresholdDraft[ing.id] ?? ing.warningGrams)));
    const cost =
      nextCost !== undefined
        ? nextCost
        : Math.max(0, Math.round(Number(costDraft[ing.id] ?? ing.costPriceRubPerKg ?? 0)));

    if (!Number.isFinite(warn) || !Number.isFinite(cost)) {
      setIngSaveState((prev) => ({ ...prev, [ing.id]: 'error' }));
      return;
    }
    if (warn === ing.warningGrams && cost === (ing.costPriceRubPerKg ?? 0)) {
      setIngSaveState((prev) => {
        const next = { ...prev };
        delete next[ing.id];
        return next;
      });
      return;
    }
    setIngSaveState((prev) => ({ ...prev, [ing.id]: 'saving' }));
    try {
      await apiClient.updateIngredientThreshold(ing.id, {
        warningGrams: warn,
        costPriceRubPerKg: cost,
      });
      setIngSaveState((prev) => ({ ...prev, [ing.id]: 'saved' }));
      await loadReport();
    } catch {
      setIngSaveState((prev) => ({ ...prev, [ing.id]: 'error' }));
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
          'Загружаем склад и остатки...'
        )}
      </div>
    );
  }

  const activeIng = report.ingredients.find((i) => i.id === ingredientId);

  return (
    <div className="space-y-4">
      {(report.shiftStatus?.unclosedPreviousShifts.length || 0) > 0 ? (
        <section className="rounded-2xl border border-[#E5A93C]/50 bg-[#E5A93C]/12 p-3.5 space-y-2">
          <div className="flex items-center gap-2 text-[13px] font-bold text-[#F7F2EA]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#E5A93C]" aria-hidden="true" />
            <span>
              Есть незакрытые прошлые смены ({report.shiftStatus!.unclosedPreviousShifts.map((s) => s.shiftDate).join(', ')})
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {report.shiftStatus!.unclosedPreviousShifts.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={closingPrevDate === s.shiftDate}
                onClick={() => void handleClosePreviousShift(s.shiftDate)}
                className="min-h-[34px] cursor-pointer rounded-xl bg-[#E5A93C] px-3 text-[12px] font-extrabold text-[#121110] hover:bg-[#f0b74d] disabled:opacity-50"
              >
                {closingPrevDate === s.shiftDate ? 'Закрываем...' : `Закрыть смену ${s.shiftDate}`}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Shift opening + Cook permission bar */}
      <section className="rounded-2xl bg-[#1C1A18] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setIsShiftOpenExpanded((v) => !v)}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl bg-[#E5A93C] px-4 text-[13px] font-extrabold text-[#121110] hover:bg-[#f0b74d]"
          >
            <Sunrise className="h-4 w-4" aria-hidden="true" />
            <span>Открытие смены (стартовые остатки)</span>
            {isShiftOpenExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#141210] px-3 py-2 text-[12.5px] font-semibold text-[#E5DDD2]">
            <input
              type="checkbox"
              checked={report.cookCanEditStock}
              onChange={async (e) => {
                const enabled = e.target.checked;
                const prevValue = report.cookCanEditStock;
                setReport((prev) => (prev ? { ...prev, cookCanEditStock: enabled } : prev));
                setFeedback(null);
                try {
                  await apiClient.setCookCanEditStock(enabled);
                  setFeedback(
                    enabled
                      ? 'Повару разрешён ввод утренних остатков и прихода'
                      : 'Редактирование склада поваром отключено',
                  );
                  await loadReport();
                  if (onCatalogChanged) await onCatalogChanged();
                } catch (err) {
                  setReport((prev) => (prev ? { ...prev, cookCanEditStock: prevValue } : prev));
                  setFeedback(err instanceof Error ? err.message : 'Не удалось изменить доступ повара к складу');
                }
              }}
              className="h-4 w-4 accent-[#E5A93C]"
            />
            <span>Разрешить повару ввод остатков/прихода</span>
          </label>
        </div>

        {isShiftOpenExpanded ? (
          <form onSubmit={handleOpenShiftSubmit} className="space-y-3 border-t border-white/[0.06] pt-3">
            <p className="text-[12px] text-[#9B9184]">
              Укажите стартовые остатки на смену ({report.shiftDate}). Для лаваша можно переключать штуки (`шт`) и граммы (`г`).
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {report.ingredients.map((ing) => {
                const draft = shiftOpenDraft[ing.id] || {
                  amount: gramsToInputValue(ing.morningGrams, ing.unit === 'pcs' ? 'pcs' : 'kg', ing.pieceWeightGrams),
                  unit: (ing.unit === 'pcs' ? 'pcs' : 'kg') as 'g' | 'kg' | 'pcs',
                };
                return (
                  <div key={ing.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#141210] px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-[#F7F2EA]">
                      {ing.name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={draft.amount}
                        onChange={(e) => {
                          setShiftOpenDirty(true);
                          setShiftOpenDraft((prev) => ({
                            ...prev,
                            [ing.id]: { ...draft, amount: e.target.value },
                          }));
                        }}
                        aria-label={`Стартовый остаток ${ing.name}`}
                        className="w-20 rounded-lg bg-[#1C1A18] px-2 py-1.5 text-right text-[13px] font-bold text-white tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nextUnit: 'g' | 'kg' | 'pcs' =
                            ing.unit === 'pcs'
                              ? draft.unit === 'pcs'
                                ? 'g'
                                : 'pcs'
                              : draft.unit === 'kg'
                                ? 'g'
                                : 'kg';
                          setShiftOpenDirty(true);
                          setShiftOpenDraft((prev) => ({
                            ...prev,
                            [ing.id]: { ...draft, unit: nextUnit },
                          }));
                        }}
                        className="min-w-[38px] cursor-pointer rounded-lg bg-[#262320] px-2 py-1.5 text-[12px] font-bold text-[#E5A93C]"
                      >
                        {draft.unit === 'pcs' ? 'шт' : draft.unit === 'kg' ? 'кг' : 'г'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] cursor-pointer rounded-xl bg-[#C8232C] px-5 text-[13.5px] font-bold text-white hover:bg-[#DA2B35] disabled:opacity-50"
            >
              {saving ? 'Сохраняем...' : 'Открыть смену и сохранить остатки'}
            </button>
          </form>
        ) : null}
      </section>

      {/* + Приход / - Списание */}
      <form onSubmit={handleStockAction} className="rounded-2xl bg-[#1C1A18] p-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setActionMode('restock');
              setFeedback(null);
            }}
            className={
              actionMode === 'restock'
                ? 'inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-[13px] font-bold text-white'
                : 'inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#141210] px-3.5 text-[13px] font-semibold text-[#B9B0A4]'
            }
          >
            <PackagePlus className="h-4 w-4" aria-hidden="true" />
            <span>+ Приход</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActionMode('writeoff');
              setFeedback(null);
            }}
            className={
              actionMode === 'writeoff'
                ? 'inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-3.5 text-[13px] font-bold text-white'
                : 'inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#141210] px-3.5 text-[13px] font-semibold text-[#B9B0A4]'
            }
          >
            <MinusCircle className="h-4 w-4" aria-hidden="true" />
            <span>− Списание (Брак / Порча / Персонал)</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          <select
            value={ingredientId}
            onChange={(e) => handleSelectIngredient(e.target.value)}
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
              placeholder={unit === 'pcs' ? 'Штук (шт)' : unit === 'kg' ? 'Напр. 2.5' : 'Напр. 300'}
              className="min-h-[44px] w-full rounded-xl bg-[#141210] px-3 text-[14px] text-white placeholder-[#70675D]"
            />
            <button
              type="button"
              onClick={() =>
                setUnit((u) => {
                  if (activeIng?.unit === 'pcs') return u === 'pcs' ? 'g' : 'pcs';
                  return u === 'kg' ? 'g' : 'kg';
                })
              }
              className="min-h-[44px] shrink-0 cursor-pointer rounded-xl bg-[#262320] px-3 text-[13px] font-bold text-[#E5A93C]"
            >
              {unit === 'pcs' ? 'шт' : unit === 'kg' ? 'кг' : 'г'}
            </button>
          </div>

          {actionMode === 'writeoff' ? (
            <div className="sm:col-span-2 flex flex-col gap-1.5">
              <div className="flex gap-1.5">
                {WRITE_OFF_REASONS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setReason(preset)}
                    className="cursor-pointer rounded-lg bg-[#262320] px-2.5 py-1 text-[11.5px] font-bold text-[#E5DDD2] hover:bg-[#322E2A]"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Причина списания (обязательно)"
                  className="min-h-[42px] w-full rounded-xl bg-[#141210] px-3 text-[13px] text-white placeholder-[#70675D]"
                />
                <button
                  type="submit"
                  disabled={saving || !amount || !reason.trim()}
                  className="min-h-[42px] shrink-0 cursor-pointer rounded-xl bg-[#C8232C] px-4 text-[13px] font-bold text-white disabled:opacity-50"
                >
                  Списать
                </button>
              </div>
            </div>
          ) : (
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={saving || !amount}
                className="min-h-[44px] w-full cursor-pointer rounded-xl bg-emerald-600 px-5 text-[13.5px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50 sm:w-auto"
              >
                {saving ? 'Сохраняем...' : 'Добавить приход'}
              </button>
            </div>
          )}
        </div>

        {feedback ? <p className="text-[12.5px] font-semibold text-[#E5A93C]">{feedback}</p> : null}
      </form>

      {/* Live stock levels with progress bars + optional thresholds/cost editor */}
      <section className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
              Остатки на складе ({report.shiftDate})
            </h2>
            <p className="text-[11.5px] text-[#9B9184]">Зелёный: норма · Жёлтый: мало · Красный: критично</p>
          </div>

          <button
            type="button"
            onClick={() => setShowThresholds((v) => !v)}
            aria-expanded={showThresholds}
            className={
              showThresholds
                ? 'inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#E5A93C] px-3 text-[12px] font-extrabold text-[#121110]'
                : 'inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#141210] px-3 text-[12px] font-semibold text-[#E5DDD2] hover:bg-[#24211E]'
            }
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{showThresholds ? 'Скрыть пороги и цены' : 'Пороги и цены закупки'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {report.ingredients.map((ing) => {
            const level = getStockHealthLevel(ing);
            const pct = getStockPercent(ing);
            const barColor =
              level === 'critical'
                ? 'bg-[#C8232C]'
                : level === 'low'
                  ? 'bg-[#E5A93C]'
                  : 'bg-emerald-500';
            const badgeClass =
              level === 'critical'
                ? 'text-[#FF7A80]'
                : level === 'low'
                  ? 'text-[#E5A93C]'
                  : 'text-emerald-400';

            return (
              <div key={ing.id} className="rounded-xl bg-[#141210] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13.5px] font-bold text-[#F7F2EA]">{ing.name}</span>
                  <span className={`shrink-0 text-[13px] font-extrabold tabular-nums ${badgeClass}`}>
                    {formatStockQuantity(ing.currentGrams, ing.unit, ing.pieceWeightGrams)}
                  </span>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
                </div>

                {showThresholds ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px] text-[#9B9184]">
                      <div className="flex items-center gap-1.5">
                        <span>Мин. порог (г):</span>
                        <input
                          type="number"
                          min={0}
                          value={thresholdDraft[ing.id] ?? String(ing.warningGrams)}
                          onChange={(e) => {
                            setThresholdDraft((prev) => ({ ...prev, [ing.id]: e.target.value }));
                            setIngSaveState((prev) => ({ ...prev, [ing.id]: 'dirty' }));
                          }}
                          aria-label={`Порог ${ing.name}`}
                          className="w-18 rounded-lg bg-[#1C1A18] px-2 py-1.5 text-right text-[12px] font-bold text-[#E5DDD2] tabular-nums"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span>₽/кг:</span>
                        <input
                          type="number"
                          min={0}
                          value={costDraft[ing.id] ?? String(ing.costPriceRubPerKg ?? 0)}
                          onChange={(e) => {
                            setCostDraft((prev) => ({ ...prev, [ing.id]: e.target.value }));
                            setIngSaveState((prev) => ({ ...prev, [ing.id]: 'dirty' }));
                          }}
                          aria-label={`Закупка ₽/кг ${ing.name}`}
                          className="w-16 rounded-lg bg-[#1C1A18] px-2 py-1.5 text-right text-[12px] font-bold text-[#E5A93C] tabular-nums"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={ingSaveState[ing.id] === 'saving'}
                        onClick={() => void persistIngredientSettings(ing)}
                        className="min-h-[32px] cursor-pointer rounded-lg bg-[#262320] px-2.5 text-[11.5px] font-bold text-[#E5A93C] hover:bg-[#322E2A] disabled:opacity-50"
                      >
                        {ingSaveState[ing.id] === 'saving' ? '...' : 'Сохранить'}
                      </button>
                    </div>
                    {ingSaveState[ing.id] ? (
                      <div className="text-right text-[11px] font-semibold">
                        {ingSaveState[ing.id] === 'saved' ? (
                          <span className="text-emerald-400">Сохранено</span>
                        ) : ingSaveState[ing.id] === 'error' ? (
                          <span className="text-[#FF7A80]">Ошибка сохранения</span>
                        ) : ingSaveState[ing.id] === 'dirty' ? (
                          <span className="text-[#E5A93C]">Нажмите «Сохранить»</span>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
