import { useRef } from 'react';
import { BookOpen, Droplets, X } from 'lucide-react';
import { useModalBehavior } from '../../hooks/useModalBehavior';
import type {
  AddonRecipeRow,
  BackendOrderLine,
  IngredientStock,
  MenuRecipeRow,
} from '../../types/menu';
import { buildOrderLineRecipeBreakdown, SAUCE_RULE_TEXT } from '../../utils/recipeMath';

interface RecipeSheetModalProps {
  line: BackendOrderLine | null;
  sauceRule?: string;
  menuRecipes: readonly MenuRecipeRow[];
  addonRecipes: readonly AddonRecipeRow[];
  ingredients: readonly IngredientStock[];
  onClose: () => void;
}

export function RecipeSheetModal({
  line,
  sauceRule = SAUCE_RULE_TEXT,
  menuRecipes,
  addonRecipes,
  ingredients,
  onClose,
}: RecipeSheetModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  useModalBehavior({ isOpen: Boolean(line), onClose, initialFocusRef: closeBtnRef });

  if (!line) return null;

  const { rows, totalPerUnitGrams, totalOrderGrams } = buildOrderLineRecipeBreakdown({
    line,
    menuRecipes,
    addonRecipes,
    ingredients,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Техкарта: ${line.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[#1C1A18] p-5 text-[#F7F2EA] shadow-2xl sm:rounded-3xl border border-white/[0.08]">
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] pb-3.5">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wider text-[#E5A93C]">
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Техкарта позиции</span>
            </div>
            <h2 className="font-display mt-1 text-[18px] font-black text-white">
              {line.name} ×{line.quantity}
            </h2>
            <p className="mt-0.5 text-[12px] text-[#9B9184] tabular-nums">
              Выход с учётом допов и исключений: {totalPerUnitGrams} г/шт
              {line.quantity > 1 ? ` · Всего ${totalOrderGrams} г` : ''}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть техкарту"
            className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2] hover:bg-[#322E2A]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Highlighted sauce application standard */}
        <div className="mt-3.5 flex items-start gap-2.5 rounded-2xl border border-[#E5A93C]/50 bg-[#E5A93C]/14 px-3.5 py-3 text-[13px] font-bold text-[#F7F2EA]">
          <Droplets className="mt-0.5 h-4 w-4 shrink-0 text-[#E5A93C]" aria-hidden="true" />
          <span>{sauceRule}</span>
        </div>

        {/* Modifiers quick summary */}
        {(line.removedIngredients.length > 0 || line.addons.length > 0) ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {line.removedIngredients.map((rem) => (
              <span key={rem} className="rounded-md bg-[#C8232C] px-2 py-0.5 text-[11px] font-black uppercase text-white">
                {rem}
              </span>
            ))}
            {line.addons.map((addon) => (
              <span
                key={addon.id}
                className="rounded-md bg-[#E5A93C] px-2 py-0.5 text-[11px] font-black uppercase text-[#121110]"
              >
                + {addon.name}
              </span>
            ))}
          </div>
        ) : null}

        {/* Ingredient gram breakdown */}
        <div className="mt-4 space-y-2">
          {rows.length === 0 ? (
            <p className="rounded-xl bg-[#141210] p-4 text-center text-[13px] text-[#9B9184]">
              Для этой позиции техкарта пока не заполнена.
            </p>
          ) : (
            rows.map((row) => (
              <div
                key={row.ingredientId}
                className={
                  row.excluded
                    ? 'flex items-center justify-between gap-2 rounded-xl bg-[#C8232C]/12 px-3.5 py-2.5 ring-1 ring-[#C8232C]/40'
                    : row.addedGrams > 0
                      ? 'flex items-center justify-between gap-2 rounded-xl bg-[#E5A93C]/10 px-3.5 py-2.5 ring-1 ring-[#E5A93C]/40'
                      : 'flex items-center justify-between gap-2 rounded-xl bg-[#141210] px-3.5 py-2.5'
                }
              >
                <div className="min-w-0 flex-1">
                  <div
                    className={
                      row.excluded
                        ? 'text-[13.5px] font-bold text-[#FF7A80] line-through'
                        : 'text-[13.5px] font-bold text-[#F7F2EA]'
                    }
                  >
                    {row.ingredientName}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[#9B9184] tabular-nums">
                    {row.excluded ? (
                      <span className="font-bold text-[#FF7A80]">Убрано ({row.exclusionLabel})</span>
                    ) : (
                      <>
                        База: {row.baseGrams} г
                        {row.addedGrams > 0 ? (
                          <span className="ml-1.5 font-bold text-emerald-400">+{row.addedGrams} г доп</span>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>

                <div className="text-right tabular-nums">
                  {row.excluded ? (
                    <span className="font-display text-[14px] font-black text-[#FF7A80]">0 г</span>
                  ) : (
                    <>
                      <div className="font-display text-[16px] font-black text-[#E5A93C]">
                        {line.quantity > 1 ? `${row.totalGrams} г` : `${row.perUnitGrams} г`}
                      </div>
                      {line.quantity > 1 ? (
                        <div className="text-[11px] text-[#9B9184]">{row.perUnitGrams} г × {line.quantity}</div>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
