import { CATEGORY_FILTERS } from '../data/menu';
import type { FlavorCategoryId } from '../types/menu';
import { haptic } from '../utils/haptics';

interface CategoryFiltersProps {
  selectedCategory: FlavorCategoryId;
  onSelectCategory: (category: FlavorCategoryId) => void;
}

export function CategoryFilters({ selectedCategory, onSelectCategory }: CategoryFiltersProps) {
  return (
    <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Фильтры меню">
      {CATEGORY_FILTERS.map((filter) => {
        const isActive = filter.id === selectedCategory;
        return (
          <button
            key={filter.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => {
              haptic.select();
              onSelectCategory(filter.id);
            }}
            className={
              isActive
                ? 'min-h-[38px] cursor-pointer whitespace-nowrap rounded-full bg-[#C8232C] px-2.5 py-1.5 text-[12.5px] font-semibold text-white transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.97]'
                : 'min-h-[38px] cursor-pointer whitespace-nowrap rounded-full bg-[#1C1A18] px-2.5 py-1.5 text-[12.5px] font-medium text-[#D8CFC3] transition-colors duration-150 hover:bg-[#24211E] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.97]'
            }
          >
            {filter.label}
          </button>
        );
      })}
    </div>
  );
}
