import { SHAWARMA_ITEMS } from '../data/menu';
import { useCart } from '../state/CartContext';
import type { FlavorCategoryId, ShawarmaItem } from '../types/menu';
import { filterShawarmaItems } from '../utils/menuLogic';
import { CategoryFilters } from './CategoryFilters';
import { MenuCard } from './MenuCard';

interface MenuSectionProps {
  selectedCategory: FlavorCategoryId;
  onSelectCategory: (category: FlavorCategoryId) => void;
  onCustomizeItem: (item: ShawarmaItem) => void;
  onRequestQuickAdd: (item: ShawarmaItem) => void;
}

export function MenuSection({
  selectedCategory,
  onSelectCategory,
  onCustomizeItem,
  onRequestQuickAdd,
}: MenuSectionProps) {
  const { state } = useCart();
  const visibleItems = filterShawarmaItems(SHAWARMA_ITEMS, selectedCategory);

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
          {visibleItems.length} из {SHAWARMA_ITEMS.length} вкусов
        </span>
      </div>

      <CategoryFilters
        selectedCategory={selectedCategory}
        onSelectCategory={onSelectCategory}
      />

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
    </section>
  );
}
