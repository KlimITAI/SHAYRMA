import { useRef, useState } from 'react';
import { AlertTriangle, PackagePlus, X } from 'lucide-react';
import { useModalBehavior } from '../../hooks/useModalBehavior';
import { apiClient } from '../../services/apiClient';
import type { IngredientStock, UserRole } from '../../types/menu';
import { formatStockQuantity, getStockHealthLevel } from '../../utils/stockFormat';

interface CookStockModalProps {
  isOpen: boolean;
  role: UserRole;
  ingredients: readonly IngredientStock[];
  cookCanEditStock: boolean;
  onUpdated: () => Promise<void>;
  onClose: () => void;
}

export function CookStockModal({
  isOpen,
  role,
  ingredients,
  cookCanEditStock,
  onUpdated,
  onClose,
}: CookStockModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [selectedId, setSelectedId] = useState(ingredients[0]?.id || 'chicken');
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<'g' | 'kg' | 'pcs'>('kg');
  const [mode, setMode] = useState<'set_morning' | 'add'>('set_morning');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  useModalBehavior({ isOpen, onClose, initialFocusRef: closeBtnRef });

  if (!isOpen) return null;

  const canEdit = role === 'admin' || cookCanEditStock;
  const activeIng = ingredients.find((i) => i.id === selectedId) || ingredients[0];

  const handleIngredientChange = (id: string) => {
    setSelectedId(id);
    const next = ingredients.find((i) => i.id === id);
    if (next?.unit === 'pcs') {
      setUnit('pcs');
    } else if (unit === 'pcs') {
      setUnit('kg');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(String(amount).replace(',', '.'));
    if (!activeIng || !Number.isFinite(numeric) || numeric < 0) {
      setFeedback({ text: 'Введите корректное количество', isError: true });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await apiClient.cookRestockIngredient({
        ingredientId: activeIng.id,
        amount: numeric,
        unit,
        mode,
      });
      setAmount('');
      setFeedback({ text: 'Остатки обновлены', isError: false });
      await onUpdated();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Не удалось сохранить остаток',
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Остатки склада на смене"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[#1C1A18] p-5 text-[#F7F2EA] shadow-2xl sm:rounded-3xl border border-white/[0.08]">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-[#E5A93C]" aria-hidden="true" />
            <h2 className="font-display text-[17px] font-black text-white">Остатки продуктов на смене</h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть остатки"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {canEdit ? (
          <form onSubmit={handleSubmit} className="mt-4 rounded-2xl bg-[#141210] p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#E5A93C]">
              <PackagePlus className="h-4 w-4" aria-hidden="true" />
              <span>Быстрый ввод утреннего остатка или прихода</span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={activeIng?.id || selectedId}
                onChange={(e) => handleIngredientChange(e.target.value)}
                aria-label="Продукт"
                className="min-h-[42px] rounded-xl bg-[#1C1A18] px-3 text-[13px] font-semibold text-white"
              >
                {ingredients.map((ing) => (
                  <option key={ing.id} value={ing.id}>
                    {ing.name}
                  </option>
                ))}
              </select>

              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'set_morning' | 'add')}
                aria-label="Операция"
                className="min-h-[42px] rounded-xl bg-[#1C1A18] px-3 text-[13px] font-semibold text-white"
              >
                <option value="set_morning">Утренний остаток (начало смены)</option>
                <option value="add">+ Приход (подвезли)</option>
              </select>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={unit === 'pcs' ? 'Штук (шт)' : unit === 'kg' ? 'Килограммов (кг)' : 'Граммов (г)'}
                className="min-h-[42px] w-full rounded-xl bg-[#1C1A18] px-3 text-[14px] text-white placeholder-[#70675D]"
              />
              <button
                type="button"
                onClick={() =>
                  setUnit((u) => {
                    if (activeIng?.unit === 'pcs') return u === 'pcs' ? 'g' : 'pcs';
                    return u === 'kg' ? 'g' : 'kg';
                  })
                }
                className="min-h-[42px] shrink-0 cursor-pointer rounded-xl bg-[#262320] px-3 text-[13px] font-bold text-[#E5A93C]"
              >
                {unit === 'pcs' ? 'шт' : unit === 'kg' ? 'кг' : 'г'}
              </button>
              <button
                type="submit"
                disabled={saving || !amount}
                className="min-h-[42px] shrink-0 cursor-pointer rounded-xl bg-[#C8232C] px-4 text-[13px] font-bold text-white disabled:opacity-50"
              >
                {saving ? '...' : 'Сохранить'}
              </button>
            </div>
            {feedback ? (
              <p className={`text-[12px] font-semibold ${feedback.isError ? 'text-[#FF7A80]' : 'text-emerald-400'}`}>
                {feedback.text}
              </p>
            ) : null}
          </form>
        ) : (
          <div className="mt-3 rounded-xl bg-[#141210] px-3.5 py-2.5 text-[12px] text-[#9B9184]">
            Редактирование остатков поваром отключено. Попросите владельца включить доступ в админ-панели.
          </div>
        )}

        <div className="mt-4 space-y-2">
          {ingredients.map((ing) => {
            const level = getStockHealthLevel(ing);
            return (
              <div key={ing.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#141210] px-3 py-2 text-[12.5px]">
                <span className="truncate font-medium text-[#F7F2EA]">{ing.name}</span>
                <span
                  className={
                    level === 'critical'
                      ? 'shrink-0 rounded-md bg-[#C8232C]/25 px-2 py-0.5 font-extrabold text-[#FF7A80] tabular-nums'
                      : level === 'low'
                        ? 'shrink-0 rounded-md bg-amber-500/20 px-2 py-0.5 font-extrabold text-amber-300 tabular-nums'
                        : 'shrink-0 rounded-md bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-300 tabular-nums'
                  }
                >
                  {formatStockQuantity(ing.currentGrams, ing.unit, ing.pieceWeightGrams)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
