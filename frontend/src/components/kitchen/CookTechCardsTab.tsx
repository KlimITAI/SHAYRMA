import { BookOpen, Droplets } from 'lucide-react';
import type {
  AddonItem,
  AddonRecipeRow,
  IngredientStock,
  MenuRecipeRow,
  ShawarmaItem,
} from '../../types/menu';
import { SAUCE_RULE_TEXT } from '../../utils/recipeMath';

interface CookTechCardsTabProps {
  menuItems: readonly ShawarmaItem[];
  addons: readonly AddonItem[];
  menuRecipes: readonly MenuRecipeRow[];
  addonRecipes: readonly AddonRecipeRow[];
  ingredients: readonly IngredientStock[];
  sauceRule?: string;
}

export function CookTechCardsTab({
  menuItems,
  addons,
  menuRecipes,
  addonRecipes,
  ingredients,
  sauceRule = SAUCE_RULE_TEXT,
}: CookTechCardsTabProps) {
  const ingMap = new Map(ingredients.map((i) => [i.id, i]));

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-2xl border border-[#E5A93C]/50 bg-[#E5A93C]/14 px-4 py-3.5 text-[13.5px] font-bold text-[#F7F2EA]">
        <Droplets className="mt-0.5 h-5 w-5 shrink-0 text-[#E5A93C]" aria-hidden="true" />
        <span>{sauceRule}</span>
      </div>

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {menuItems.map((dish) => {
          const rows = menuRecipes.filter((r) => r.menuItemId === dish.id);
          const recipeSum = rows.reduce((acc, r) => acc + r.grams, 0);

          return (
            <article key={dish.id} className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4">
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
                  <h2 className="font-display text-[16px] font-black text-white">{dish.name}</h2>
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-lg bg-[#141210] px-2.5 py-1 text-[12px] font-extrabold text-[#E5A93C] tabular-nums">
                  {recipeSum > 0 ? recipeSum : dish.weightGrams} г
                </span>
              </div>

              <ul className="mt-3 space-y-1.5 text-[13px]">
                {rows.map((r) => (
                  <li key={`${r.menuItemId}-${r.ingredientId}`} className="flex items-center justify-between gap-2 rounded-xl bg-[#141210] px-3 py-2">
                    <span className="text-[#F7F2EA]">{ingMap.get(r.ingredientId)?.name || r.ingredientId}</span>
                    <span className="shrink-0 whitespace-nowrap font-bold text-[#E5A93C] tabular-nums">{r.grams} г</span>
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>

      <section className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4">
        <h3 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">Закладка платных добавок</h3>
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {addons.map((addon) => {
            const rows = addonRecipes.filter((r) => r.addonId === addon.id);
            return (
              <div key={addon.id} className="rounded-xl bg-[#141210] px-3 py-2.5 text-[12.5px]">
                <div className="font-bold text-[#E5A93C]">+ {addon.name}</div>
                <div className="mt-1 text-[#B9B0A4] tabular-nums">
                  {rows.length > 0
                    ? rows.map((r) => `${ingMap.get(r.ingredientId)?.name || r.ingredientId}: ${r.grams} г`).join(', ')
                    : 'Без списания со склада'}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
