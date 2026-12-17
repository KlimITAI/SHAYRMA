import { useCallback, useEffect, useState } from 'react';
import { Check, Pencil, Plus, Save, Trash2 } from 'lucide-react';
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

type MenuSubTab = 'dishes' | 'extras' | 'recipes';

const CATEGORY_OPTIONS: Array<{ id: ShawarmaItem['category']; label: string }> = [
  { id: 'classic', label: 'Классика' },
  { id: 'kazachya', label: 'Казачья' },
  { id: 'cheese', label: 'Сырная' },
  { id: 'spicy', label: 'Острая' },
  { id: 'crunchy', label: 'Хрустящая' },
  { id: 'korean', label: 'Корейская' },
  { id: 'pineapple', label: 'Ананасовая' },
];

export function AdminMenuRecipesTab({
  refreshKey,
  onCatalogChanged,
}: {
  refreshKey: number;
  onCatalogChanged: () => Promise<void>;
}) {
  const [subTab, setSubTab] = useState<MenuSubTab>('dishes');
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
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [addonPriceDraft, setAddonPriceDraft] = useState<Record<string, string>>({});
  const [drinkPriceDraft, setDrinkPriceDraft] = useState<Record<string, string>>({});
  const [savingExtraKey, setSavingExtraKey] = useState<string | null>(null);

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
      setAddonPriceDraft(Object.fromEntries(data.addons.map((a) => [a.id, String(a.priceRub)])));
      setDrinkPriceDraft(Object.fromEntries(data.drinks.map((d) => [d.id, String(d.priceRub)])));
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
      setStatusMsg('Блюдо сохранено');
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
            ? `Техкарта сохранена — вес «${res.item.name}» пересчитан: ${res.item.weightGrams} г`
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
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-1.5">
        {(
          [
            ['dishes', 'Блюда витрины'],
            ['extras', 'Допы и напитки'],
            ['recipes', 'Техкарты (г)'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={
              subTab === id
                ? 'min-h-[40px] cursor-pointer rounded-xl bg-[#E5A93C] px-2 text-[12px] font-extrabold text-[#121110]'
                : 'min-h-[40px] cursor-pointer rounded-xl bg-transparent px-2 text-[12px] font-semibold text-[#B9B0A4] hover:bg-white/[0.04]'
            }
          >
            {label}
          </button>
        ))}
      </div>

      {statusMsg ? (
        <div
          className={
            statusIsError
              ? 'rounded-xl border border-[#C8232C]/40 bg-[#C8232C]/20 px-3.5 py-2.5 text-[13px] font-bold text-[#FFB2B6]'
              : 'rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-2.5 text-[13px] font-bold text-emerald-300'
          }
        >
          {statusMsg}
        </div>
      ) : null}

      {subTab === 'dishes' ? (
        <section className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-[16px] font-extrabold text-[#F7F2EA]">Блюда витрины</h2>
              <p className="text-[12px] text-[#9B9184]">Меняйте цены, описание или ставьте позиции на стоп</p>
            </div>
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
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-3.5 text-[12.5px] font-bold text-white"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Добавить блюдо</span>
            </button>
          </div>

          {editingDish ? (
            <form onSubmit={handleSaveDish} className="rounded-xl border border-[#E5A93C]/35 bg-[#141210] p-3.5 space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input
                  required
                  value={editingDish.name}
                  onChange={(e) => setEditingDish({ ...editingDish, name: e.target.value })}
                  placeholder="Название блюда"
                  className="min-h-[42px] rounded-xl bg-[#1C1A18] px-3 text-[13.5px] text-white sm:col-span-2"
                />
                <input
                  required
                  type="number"
                  value={editingDish.weightGrams}
                  onChange={(e) => setEditingDish({ ...editingDish, weightGrams: Number(e.target.value) })}
                  placeholder="Вес (г)"
                  className="min-h-[42px] rounded-xl bg-[#1C1A18] px-3 text-[13.5px] text-white"
                />
                <input
                  required
                  type="number"
                  value={editingDish.priceRub}
                  onChange={(e) => setEditingDish({ ...editingDish, priceRub: Number(e.target.value) })}
                  placeholder="Цена (₽)"
                  className="min-h-[42px] rounded-xl bg-[#1C1A18] px-3 text-[13.5px] text-white"
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={editingDish.category}
                  onChange={(e) =>
                    setEditingDish({ ...editingDish, category: e.target.value as ShawarmaItem['category'] })
                  }
                  aria-label="Категория блюда"
                  className="min-h-[42px] rounded-xl bg-[#1C1A18] px-3 text-[13px] font-semibold text-white"
                >
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c.id} value={c.id}>
                      Категория: {c.label}
                    </option>
                  ))}
                </select>
                <input
                  value={editingDish.removablesText}
                  onChange={(e) => setEditingDish({ ...editingDish, removablesText: e.target.value })}
                  placeholder="Что можно убрать (Без лука, Без помидоров)"
                  className="min-h-[42px] rounded-xl bg-[#1C1A18] px-3 text-[13px] text-white"
                />
              </div>

              <input
                value={editingDish.description}
                onChange={(e) => setEditingDish({ ...editingDish, description: e.target.value })}
                placeholder="Состав для клиента на витрине"
                className="min-h-[42px] w-full rounded-xl bg-[#1C1A18] px-3 text-[13.5px] text-white"
              />

              <div className="flex flex-wrap items-center gap-4 text-[13px] text-[#E5DDD2]">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editingDish.isHit}
                    onChange={(e) => setEditingDish({ ...editingDish, isHit: e.target.checked })}
                    className="h-4 w-4 accent-[#E5A93C]"
                  />
                  ХИТ
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editingDish.isSpicy}
                    onChange={(e) => setEditingDish({ ...editingDish, isSpicy: e.target.checked })}
                    className="h-4 w-4 accent-[#E5A93C]"
                  />
                  Острая
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editingDish.isHearty}
                    onChange={(e) => setEditingDish({ ...editingDish, isHearty: e.target.checked })}
                    className="h-4 w-4 accent-[#E5A93C]"
                  />
                  Сытная
                </label>
              </div>

              <div className="flex gap-2">
                <button
                  type="submit"
                  className="min-h-[40px] cursor-pointer rounded-xl bg-[#C8232C] px-4 text-[13px] font-bold text-white"
                >
                  Сохранить блюдо
                </button>
                <button
                  type="button"
                  onClick={() => setEditingDish(null)}
                  className="min-h-[40px] cursor-pointer rounded-xl bg-[#262320] px-4 text-[13px] text-[#B9B0A4]"
                >
                  Отмена
                </button>
              </div>
            </form>
          ) : null}

          <div className="space-y-2">
            {menuItems.map((item) => (
              <div key={item.id} className="rounded-xl bg-[#141210] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                        setStatusIsError(false);
                        try {
                          await apiClient.toggleStopList('menu', item.id, !item.inStopList);
                          await loadAll();
                          await onCatalogChanged();
                        } catch (err) {
                          setStatusIsError(true);
                          setStatusMsg(err instanceof Error ? err.message : 'Ошибка обновления стоп-листа');
                        }
                      }}
                      className={
                        item.inStopList
                          ? 'min-h-[34px] cursor-pointer rounded-lg bg-[#C8232C]/25 px-2.5 text-[11.5px] font-bold text-[#FF7A80]'
                          : 'min-h-[34px] cursor-pointer rounded-lg bg-emerald-500/15 px-2.5 text-[11.5px] font-bold text-emerald-300'
                      }
                    >
                      {item.inStopList ? 'На стопе' : 'В продаже'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Редактировать ${item.name}`}
                      onClick={() => {
                        setConfirmDeleteId(null);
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
                        });
                      }}
                      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg bg-[#262320] text-[#E5DDD2]"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Удалить ${item.name}`}
                      onClick={() => setConfirmDeleteId((prev) => (prev === item.id ? null : item.id))}
                      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg bg-[#262320] text-[#FF7A80]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {confirmDeleteId === item.id ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#C8232C]/15 px-3 py-2 text-[12px]">
                    <span className="font-bold text-[#FFB2B6]">Удалить блюдо «{item.name}» с витрины?</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          setStatusIsError(false);
                          try {
                            await apiClient.deleteMenuItem(item.id);
                            setConfirmDeleteId(null);
                            setStatusMsg(`Блюдо «${item.name}» скрыто с витрины`);
                            await loadAll();
                            await onCatalogChanged();
                          } catch (err) {
                            setStatusIsError(true);
                            setStatusMsg(err instanceof Error ? err.message : 'Ошибка удаления');
                          }
                        }}
                        className="min-h-[32px] cursor-pointer rounded-lg bg-[#C8232C] px-3 font-bold text-white"
                      >
                        Да, удалить
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[32px] cursor-pointer rounded-lg bg-[#262320] px-3 font-semibold text-[#E5DDD2]"
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {subTab === 'extras' ? (
        <section className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-3">
          <div>
            <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">Цены добавок и напитков</h2>
            <p className="text-[12px] text-[#9B9184]">Введите новую цену в рублях и нажмите «Сохранить»</p>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {addons.map((addon) => {
              const draft = addonPriceDraft[addon.id] ?? String(addon.priceRub);
              const changed = Number(draft) !== addon.priceRub;
              const busy = savingExtraKey === `addon:${addon.id}`;
              return (
                <div key={addon.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#141210] px-3 py-2.5">
                  <span className="truncate text-[13px] font-semibold text-[#F7F2EA]">{addon.name}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      value={draft}
                      onChange={(e) => setAddonPriceDraft((p) => ({ ...p, [addon.id]: e.target.value }))}
                      aria-label={`Цена ${addon.name}`}
                      className="w-20 rounded-lg bg-[#1C1A18] px-2.5 py-1.5 text-right text-[13px] font-bold text-[#E5A93C] tabular-nums"
                    />
                    {changed ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          const nextPrice = Math.max(0, Math.round(Number(draft)));
                          if (!Number.isFinite(nextPrice)) return;
                          setSavingExtraKey(`addon:${addon.id}`);
                          setStatusIsError(false);
                          try {
                            await apiClient.saveAddon({ ...addon, priceRub: nextPrice });
                            setStatusMsg(`Цена «${addon.name}» обновлена: ${nextPrice} ₽`);
                            await loadAll();
                            await onCatalogChanged();
                          } catch (err) {
                            setStatusIsError(true);
                            setStatusMsg(err instanceof Error ? err.message : 'Ошибка обновления цены');
                          } finally {
                            setSavingExtraKey(null);
                          }
                        }}
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-emerald-600 text-white"
                        aria-label={`Сохранить цену ${addon.name}`}
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}

            {drinks.map((drink) => {
              const draft = drinkPriceDraft[drink.id] ?? String(drink.priceRub);
              const changed = Number(draft) !== drink.priceRub;
              const busy = savingExtraKey === `drink:${drink.id}`;
              return (
                <div key={drink.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#141210] px-3 py-2.5">
                  <span className="truncate text-[13px] font-semibold text-[#F7F2EA]">{drink.name}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      value={draft}
                      onChange={(e) => setDrinkPriceDraft((p) => ({ ...p, [drink.id]: e.target.value }))}
                      aria-label={`Цена ${drink.name}`}
                      className="w-20 rounded-lg bg-[#1C1A18] px-2.5 py-1.5 text-right text-[13px] font-bold text-[#E5A93C] tabular-nums"
                    />
                    {changed ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          const nextPrice = Math.max(0, Math.round(Number(draft)));
                          if (!Number.isFinite(nextPrice)) return;
                          setSavingExtraKey(`drink:${drink.id}`);
                          setStatusIsError(false);
                          try {
                            await apiClient.saveDrink({ ...drink, priceRub: nextPrice });
                            setStatusMsg(`Цена «${drink.name}» обновлена: ${nextPrice} ₽`);
                            await loadAll();
                            await onCatalogChanged();
                          } catch (err) {
                            setStatusIsError(true);
                            setStatusMsg(err instanceof Error ? err.message : 'Ошибка обновления цены');
                          } finally {
                            setSavingExtraKey(null);
                          }
                        }}
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-emerald-600 text-white"
                        aria-label={`Сохранить цену ${drink.name}`}
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {subTab === 'recipes' ? (
        <section className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
                Редактор техкарт (граммы на порцию)
              </h2>
              <p className="text-[12px] text-[#9B9184]">По этим граммовкам идёт списание со склада при готовности заказа</p>
            </div>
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
                  className="min-h-[40px] rounded-lg bg-[#1C1A18] px-2.5 text-[12.5px] text-white sm:col-span-5"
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
                  className="min-h-[40px] rounded-lg bg-[#1C1A18] px-2.5 text-[13px] font-bold text-[#E5A93C] tabular-nums sm:col-span-2"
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
                    className="min-h-[40px] rounded-lg bg-[#1C1A18] px-2.5 text-[12px] text-[#CFC6B9] sm:col-span-4"
                  />
                ) : (
                  <div className="hidden sm:col-span-4 sm:block" />
                )}

                <button
                  type="button"
                  onClick={() => setRecipeDraft((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label="Убрать строку техкарты"
                  className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg bg-[#262320] text-[#FF7A80] sm:col-span-1"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[13px] font-bold text-[#9B9184] tabular-nums">
              Итоговый выход: <span className="text-[#E5A93C]">{draftTotalGrams} г</span>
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
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-xl bg-[#262320] px-3 text-[12.5px] font-semibold text-[#F7F2EA]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Добавить ингредиент</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSaveRecipe()}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-4 text-[12.5px] font-bold text-white"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Сохранить техкарту</span>
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
