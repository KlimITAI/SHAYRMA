import { useCart } from '../state/CartContext';
import type { FlavorCategoryId, ShawarmaItem } from '../types/menu';
import { filterShawarmaItems } from '../utils/menuLogic';
import { CategoryFilters } from './CategoryFilters';
import { MenuCard } from './MenuCard';

interface MenuSectionProps {
  menuItems: readonly ShawarmaItem[];
  selectedCategory: FlavorCategoryId;
  onSelectCategory: (category: FlavorCategoryId) => void;
  onCustomizeItem: (item: ShawarmaItem) => void;
  onRequestQuickAdd: (item: ShawarmaItem) => void;
}

export function MenuSection({
  menuItems,
  selectedCategory,
  onSelectCategory,
  onCustomizeItem,
  onRequestQuickAdd,
}: MenuSectionProps) {
  const { state } = useCart();
  const availableItems = menuItems.filter((item) => !item.inStopList);
  const filteredAll = filterShawarmaItems(menuItems, selectedCategory);
  const visibleItems = [
    ...filteredAll.filter((item) => !item.inStopList),
    ...filteredAll.filter((item) => item.inStopList),
  ];
  const visibleAvailableCount = visibleItems.filter((item) => !item.inStopList).length;

  const getCountInCart = (itemId: string) => {
    let sum = 0;
    for (const line of state.shawarmaLines) {
      if (line.item.id === itemId) {
        sum += line.quantity;
      }
    }
    return sum;
  };

  return (
    <section id="menu" className="px-4 pt-3.5" aria-labelledby="menu-heading">
      <div className="mb-2.5 flex items-baseline justify-between gap-2">
        <h2
          id="menu-heading"
          className="font-display text-[19px] font-extrabold tracking-tight text-[#F7F2EA]"
        >
          Меню
        </h2>
        <span className="text-[12px] font-medium text-[#9B9184] tabular-nums">
          {visibleAvailableCount} из {availableItems.length} вкусов
        </span>
      </div>

      <CategoryFilters
        selectedCategory={selectedCategory}
        onSelectCategory={onSelectCategory}
      />

      {visibleItems.length === 0 ? (
        <div className="mt-4 rounded-2xl bg-[#1C1A18] p-6 text-center text-[13px] text-[#9B9184]">
          Позиции в этой категории временно закончились
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {visibleItems.map((item, idx) => (
            <MenuCard
              key={item.id}
              item={item}
              cartCount={getCountInCart(item.id)}
              priorityImage={idx < 2}
              onCustomize={onCustomizeItem}
              onQuickAdd={onRequestQuickAdd}
            />
          ))}
        </div>
      )}
    </section>
  );
}
