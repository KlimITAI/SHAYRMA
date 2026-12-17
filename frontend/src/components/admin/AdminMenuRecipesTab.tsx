import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
  AddonItem,
  AddonRecipeRow,
  DrinkItem,
  IngredientStock,
  MenuRecipeRow,
  ShawarmaItem,
} from '../../types/menu';
import { formatPriceRub } from '../../utils/menuLogic';

export function AdminMenuRecipesTab({
  refreshKey,
  onCatalogChanged,
}: {
  refreshKey: number;
  onCatalogChanged: () => Promise<void>;
}) {
  const [menuItems, setMenuItems] = useState<ShawarmaItem[]>([]);
  const [addons, setAddons] = useState<AddonItem[]>([]);
  const [drinks, setDrinks] = useState<DrinkItem[]>([]);
  const [ingredients, setIngredients] = useState<IngredientStock[]>([]);
  const [menuRecipes, setMenuRecipes] = useState<MenuRecipeRow[]>([]);
  const [addonRecipes, setAddonRecipes] = useState<AddonRecipeRow[]>([]);

  const [editingDish, setEditingDish] = useState<{
    id?: string;
    name: string;
    category: ShawarmaItem['category'];
    weightGrams: number;
    priceRub: number;
    description: string;
    removablesText: string;
    isHit: boolean;
    isSpicy: boolean;
    isHearty: boolean;
    imageKey: string;
  } | null>(null);

  const [recipeTarget, setRecipeTarget] = useState<string>('menu:lyubo-kazachya');
  const [recipeDraft, setRecipeDraft] = useState<
    Array<{ ingredientId: string; grams: number; exclusionLabel: string }>
  >([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusIsError, setStatusIsError] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const data = await apiClient.getAdminCatalog();
      setMenuItems(data.menuItems);
      setAddons(data.addons);
      setDrinks(data.drinks);
      setIngredients(data.ingredients);
      setMenuRecipes(data.menuRecipes);
      setAddonRecipes(data.addonRecipes);
    } catch (err) {
      setStatusIsError(true);
      setStatusMsg(err instanceof Error ? err.message : 'Не удалось загрузить техкарты и меню');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshKey]);

  useEffect(() => {
    const [kind, id] = recipeTarget.split(':');
    if (kind === 'menu') {
      setRecipeDraft(
        menuRecipes
          .filter((r) => r.menuItemId === id)
          .map((r) => ({
            ingredientId: r.ingredientId,
            grams: r.grams,
            exclusionLabel: r.exclusionLabel || '',
          })),
      );
    } else if (kind === 'addon') {
      setRecipeDraft(
        addonRecipes
          .filter((r) => r.addonId === id)
          .map((r) => ({
            ingredientId: r.ingredientId,
            grams: r.grams,
            exclusionLabel: '',
          })),
      );
    }
  }, [addonRecipes, menuRecipes, recipeTarget]);

  const handleSaveDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDish) return;
    setStatusIsError(false);
    setStatusMsg(null);
    const removableIngredients = editingDish.removablesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      await apiClient.saveMenuItem({
        id: editingDish.id,
        name: editingDish.name,
        category: editingDish.category,
        weightGrams: Number(editingDish.weightGrams),
        priceRub: Number(editingDish.priceRub),
        description: editingDish.description,
        removableIngredients,
        isHit: editingDish.isHit,
        isSpicy: editingDish.isSpicy,
        isHearty: editingDish.isHearty,
        imageKey: editingDish.imageKey,
      });
      setEditingDish(null);
      setStatusMsg('Меню сохранено');
      await loadAll();
      await onCatalogChanged();
    } catch (err) {
      setStatusIsError(true);
      setStatusMsg(err instanceof Error ? err.message : 'Ошибка сохранения блюда');
    }
  };

  const handleSaveRecipe = async () => {
    const [kind, id] = recipeTarget.split(':');
    setStatusIsError(false);
    setStatusMsg(null);
    try {
      if (kind === 'menu') {
        const res = await apiClient.saveMenuRecipe(
          id,
          recipeDraft.map((r) => ({
            ingredientId: r.ingredientId,
            grams: Number(r.grams),
            exclusionLabel: r.exclusionLabel.trim() || null,
          })),
        );
        setStatusMsg(
          res.item
            ? `Техкарта сохранена — вес «${res.item.name}» пересчитан: ${res.item.weightGrams} г (обновлено на витрине)`
            : 'Техкарта обновлена',
        );
      } else if (kind === 'addon') {
        await apiClient.saveAddonRecipe(
          id,
          recipeDraft.map((r) => ({
            ingredientId: r.ingredientId,
            grams: Number(r.grams),
          })),
        );
        setStatusMsg('Техкарта добавки обновлена');
      }
      await loadAll();
      await onCatalogChanged();
    } catch (err) {
      setStatusIsError(true);
      setStatusMsg(err instanceof Error ? err.message : 'Ошибка сохранения техкарты');
    }
  };

  const draftTotalGrams = recipeDraft.reduce((sum, r) => sum + Math.max(0, Math.round(Number(r.grams) || 0)), 0);

  return (
    <div className="space-y-4">
      {statusMsg ? (
        <div
          className={
            statusIsError
              ? 'rounded-xl bg-[#C8232C]/20 px-3.5 py-2 text-[13px] font-bold text-[#FFB2B6]'
              : 'rounded-xl bg-emerald-500/15 px-3.5 py-2 text-[13px] font-bold text-emerald-300'
          }
        >
          {statusMsg}
        </div>
      ) : null}

      {/* Menu items editor */}
      <section className="rounded-2xl bg-[#1C1A18] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-[16px] font-extrabold text-[#F7F2EA]">Блюда витрины</h2>
          <button
            type="button"
            onClick={() =>
              setEditingDish({
                name: '',
                category: 'classic',
                weightGrams: 400,
                priceRub: 370,
                description: '',
                removablesText: 'Без помидоров, Без соуса',
                isHit: false,
                isSpicy: false,
                isHearty: false,
                imageKey: 'klassika',
              })
            }
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-3 py-2 text-[12.5px] font-bold text-white"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Добавить блюдо</span>
          </button>
        </div>

        {editingDish ? (
          <form onSubmit={handleSaveDish} className="rounded-xl bg-[#141210] p-3.5 space-y-2.5">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                required
                value={editingDish.name}
                onChange={(e) => setEditingDish({ ...editingDish, name: e.target.value })}
                placeholder="Название"
                className="min-h-[40px] rounded-xl bg-[#1C1A18] px-3 text-[13.5px] text-white"
              />
              <input
                required
                type="number"
                value={editingDish.weightGrams}
                onChange={(e) => setEditingDish({ ...editingDish, weightGrams: Number(e.target.value) })}
                placeholder="Вес (г)"
                className="min-h-[40px] rounded-xl bg-[#1C1A18] px-3 text-[13.5px] text-white"
              />
              <input
                required
                type="number"
                value={editingDish.priceRub}
                onChange={(e) => setEditingDish({ ...editingDish, priceRub: Number(e.target.value) })}
                placeholder="Цена (₽)"
                className="min-h-[40px] rounded-xl bg-[#1C1A18] px-3 text-[13.5px] text-white"
              />
            </div>

            <input
              value={editingDish.description}
              onChange={(e) => setEditingDish({ ...editingDish, description: e.target.value })}
              placeholder="Состав"
              className="min-h-[40px] w-full rounded-xl bg-[#1C1A18] px-3 text-[13.5px] text-white"
            />
            <input
              value={editingDish.removablesText}
              onChange={(e) => setEditingDish({ ...editingDish, removablesText: e.target.value })}
              placeholder="Исключения через запятую (Без лука, Без помидоров)"
              className="min-h-[40px] w-full rounded-xl bg-[#1C1A18] px-3 text-[13px] text-white"
            />

            <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-[#E5DDD2]">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={editingDish.isHit}
                  onChange={(e) => setEditingDish({ ...editingDish, isHit: e.target.checked })}
                />
                ХИТ
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={editingDish.isSpicy}
                  onChange={(e) => setEditingDish({ ...editingDish, isSpicy: e.target.checked })}
                />
                Острая
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={editingDish.isHearty}
                  onChange={(e) => setEditingDish({ ...editingDish, isHearty: e.target.checked })}
                />
                Сытная
              </label>
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                className="cursor-pointer rounded-xl bg-[#C8232C] px-4 py-2 text-[13px] font-bold text-white"
              >
                Сохранить
              </button>
              <button
                type="button"
                onClick={() => setEditingDish(null)}
                className="cursor-pointer rounded-xl bg-[#262320] px-4 py-2 text-[13px] text-[#B9B0A4]"
              >
                Отмена
              </button>
            </div>
          </form>
        ) : null}

        <div className="space-y-2">
          {menuItems.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141210] p-3">
              <div className="min-w-0 flex-1">
                <div className="font-display text-[14.5px] font-bold text-[#F7F2EA]">
                  {item.name} · {item.weightGrams} г · {formatPriceRub(item.priceRub)}
                </div>
                <div className="truncate text-[12px] text-[#9B9184]">{item.description}</div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await apiClient.toggleStopList('menu', item.id, !item.inStopList);
                    await loadAll();
                    await onCatalogChanged();
                  }}
                  className={
                    item.inStopList
                      ? 'cursor-pointer rounded-lg bg-[#C8232C]/25 px-2.5 py-1.5 text-[11.5px] font-bold text-[#FF7A80]'
                      : 'cursor-pointer rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11.5px] font-bold text-emerald-300'
                  }
                >
                  {item.inStopList ? 'На стопе' : 'Активно'}
                </button>
                <button
                  type="button"
                  aria-label={`Редактировать ${item.name}`}
                  onClick={() =>
                    setEditingDish({
                      id: item.id,
                      name: item.name,
                      category: item.category,
                      weightGrams: item.weightGrams,
                      priceRub: item.priceRub,
                      description: item.description,
                      removablesText: item.removableIngredients.join(', '),
                      isHit: Boolean(item.isHit),
                      isSpicy: Boolean(item.isSpicy),
                      isHearty: Boolean(item.isHearty),
                      imageKey: item.imageKey,
                    })
                  }
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-[#262320] text-[#E5DDD2]"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Удалить ${item.name}`}
                  onClick={async () => {
                    await apiClient.deleteMenuItem(item.id);
                    await loadAll();
                    await onCatalogChanged();
                  }}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-[#262320] text-[#FF7A80]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Addons & drinks quick prices */}
      <section className="rounded-2xl bg-[#1C1A18] p-4 space-y-2.5">
        <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">Цены добавок и напитков</h2>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {addons.map((addon) => (
            <div key={addon.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#141210] px-3 py-2">
              <span className="truncate text-[13px] font-medium text-[#F7F2EA]">{addon.name}</span>
              <input
                type="number"
                defaultValue={addon.priceRub}
                onBlur={async (e) => {
                  const nextPrice = Math.max(0, Math.round(Number(e.target.value)));
                  if (Number.isFinite(nextPrice) && nextPrice !== addon.priceRub) {
                    try {
                      await apiClient.saveAddon({ ...addon, priceRub: nextPrice });
                      await loadAll();
                      await onCatalogChanged();
                    } catch (err) {
                      setStatusMsg(err instanceof Error ? err.message : 'Ошибка обновления цены');
                    }
                  }
                }}
                aria-label={`Цена ${addon.name}`}
                className="w-20 rounded-lg bg-[#1C1A18] px-2 py-1 text-right text-[13px] font-bold text-[#E5A93C] tabular-nums"
              />
            </div>
          ))}
          {drinks.map((drink) => (
            <div key={drink.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#141210] px-3 py-2">
              <span className="truncate text-[13px] font-medium text-[#F7F2EA]">{drink.name}</span>
              <input
                type="number"
                defaultValue={drink.priceRub}
                onBlur={async (e) => {
                  const nextPrice = Math.max(0, Math.round(Number(e.target.value)));
                  if (Number.isFinite(nextPrice) && nextPrice !== drink.priceRub) {
                    try {
                      await apiClient.saveDrink({ ...drink, priceRub: nextPrice });
                      await loadAll();
                      await onCatalogChanged();
                    } catch (err) {
                      setStatusMsg(err instanceof Error ? err.message : 'Ошибка обновления цены');
                    }
                  }
                }}
                aria-label={`Цена ${drink.name}`}
                className="w-20 rounded-lg bg-[#1C1A18] px-2 py-1 text-right text-[13px] font-bold text-[#E5A93C] tabular-nums"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Recipe editor */}
      <section className="rounded-2xl bg-[#1C1A18] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
            Редактор техкарт (граммы на порцию)
          </h2>
          <select
            value={recipeTarget}
            onChange={(e) => setRecipeTarget(e.target.value)}
            aria-label="Выбор блюда или добавки для техкарты"
            className="min-h-[40px] rounded-xl bg-[#141210] px-3 text-[13px] font-semibold text-white"
          >
            <optgroup label="Блюда">
              {menuItems.map((m) => (
                <option key={`menu:${m.id}`} value={`menu:${m.id}`}>
                  {m.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Добавки">
              {addons.map((a) => (
                <option key={`addon:${a.id}`} value={`addon:${a.id}`}>
                  + {a.name}
                </option>
              ))}
            </optgroup>
          </select>
        </div>

        <div className="space-y-2">
          {recipeDraft.map((row, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-2 rounded-xl bg-[#141210] p-2.5 sm:grid-cols-12">
              <select
                value={row.ingredientId}
                onChange={(e) =>
                  setRecipeDraft((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, ingredientId: e.target.value } : r)),
                  )
                }
                className="min-h-[38px] rounded-lg bg-[#1C1A18] px-2.5 text-[12.5px] text-white sm:col-span-5"
              >
                {ingredients.map((ing) => (
                  <option key={ing.id} value={ing.id}>
                    {ing.name}
                  </option>
                ))}
              </select>

              <input
                type="number"
                value={row.grams}
                onChange={(e) =>
                  setRecipeDraft((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, grams: Number(e.target.value) } : r)),
                  )
                }
                placeholder="г"
                className="min-h-[38px] rounded-lg bg-[#1C1A18] px-2.5 text-[13px] font-bold text-[#E5A93C] tabular-nums sm:col-span-2"
              />

              {recipeTarget.startsWith('menu:') ? (
                <input
                  type="text"
                  value={row.exclusionLabel}
                  onChange={(e) =>
                    setRecipeDraft((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, exclusionLabel: e.target.value } : r)),
                    )
                  }
                  placeholder="Метка исключения (напр. Без лука)"
                  className="min-h-[38px] rounded-lg bg-[#1C1A18] px-2.5 text-[12px] text-[#CFC6B9] sm:col-span-4"
                />
              ) : (
                <div className="hidden sm:col-span-4 sm:block" />
              )}

              <button
                type="button"
                onClick={() => setRecipeDraft((prev) => prev.filter((_, i) => i !== idx))}
                aria-label="Убрать строку техкарты"
                className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg bg-[#262320] text-[#FF7A80] sm:col-span-1"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12.5px] font-bold text-[#9B9184] tabular-nums">
            Суммарный выход по техкарте:{' '}
            <span className="text-[#E5A93C]">{draftTotalGrams} г</span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                setRecipeDraft((prev) => [
                  ...prev,
                  { ingredientId: ingredients[0]?.id || 'chicken', grams: 30, exclusionLabel: '' },
                ])
              }
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-[#262320] px-3 py-2 text-[12.5px] font-semibold text-[#F7F2EA]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Добавить ингредиент</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSaveRecipe()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-4 py-2 text-[12.5px] font-bold text-white"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Сохранить техкарту</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
