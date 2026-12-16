import { useCallback, useEffect, useState } from 'react';
import { AboutSpotModal } from './components/AboutSpotModal';
import { AddConfirmDialog, type PendingCartAddition } from './components/AddConfirmDialog';
import { CartSheet } from './components/CartSheet';
import { CustomizeSheet } from './components/CustomizeSheet';
import { Header } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { InfoStrip } from './components/InfoStrip';
import { MenuSection } from './components/MenuSection';
import { OrderSuccessView } from './components/OrderSuccessView';
import { StickyCartBar } from './components/StickyCartBar';
import { SPOT_ADDRESS } from './data/menu';
import { CartProvider, useCart } from './state/CartContext';
import type { FlavorCategoryId, ShawarmaItem } from './types/menu';
import { initMiniAppEnvironment, type MiniAppPlatform } from './utils/platformBridge';

function AppShell() {
  const { state, actions, meta } = useCart();
  const [platform, setPlatform] = useState<MiniAppPlatform>('web');
  const [selectedCategory, setSelectedCategory] = useState<FlavorCategoryId>('all');
  const [customizingItem, setCustomizingItem] = useState<ShawarmaItem | null>(null);
  const [pendingAddition, setPendingAddition] = useState<PendingCartAddition | null>(null);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);

  useEffect(() => {
    setPlatform(initMiniAppEnvironment());
  }, []);

  const isInsideMessenger = platform === 'telegram' || platform === 'max';

  const scrollToMenu = useCallback(() => {
    document.getElementById('menu')?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  const closeAbout = useCallback(() => setIsAboutOpen(false), []);
  const closeCustomize = useCallback(() => setCustomizingItem(null), []);
  const cancelPending = useCallback(() => setPendingAddition(null), []);
  const closeCart = useCallback(() => setIsCartOpen(false), []);

  const handleConfirmAddition = (pending: PendingCartAddition) => {
    actions.addShawarma(
      pending.item,
      pending.quantity,
      pending.addons,
      pending.removedIngredients,
    );
    setPendingAddition(null);
    setCustomizingItem(null);
  };

  return (
    <div
      className={
        isInsideMessenger
          ? 'min-h-dvh w-full bg-[#121110]'
          : 'min-h-dvh w-full bg-[#0B0A09] sm:flex sm:justify-center sm:px-4 sm:py-4'
      }
    >
      <div
        className={
          isInsideMessenger
            ? 'relative mx-auto flex min-h-dvh w-full max-w-[440px] flex-col overflow-x-clip bg-[#121110]'
            : 'relative flex min-h-dvh w-full flex-col overflow-x-clip bg-[#121110] sm:min-h-[calc(100dvh-2rem)] sm:max-w-[420px] sm:rounded-[32px] sm:border sm:border-white/[0.06] sm:shadow-[0_24px_80px_rgba(0,0,0,0.75)]'
        }
      >
        <Header
          cartItemsCount={meta.totalItemsCount}
          onOpenAbout={() => setIsAboutOpen(true)}
          onOpenCart={() => setIsCartOpen(true)}
        />

        <main className={meta.totalItemsCount > 0 ? 'flex-1 pb-24' : 'flex-1 pb-10'}>
          <HeroSection onOrderClick={scrollToMenu} />
          <InfoStrip />
          <MenuSection
            selectedCategory={selectedCategory}
            onSelectCategory={setSelectedCategory}
            onCustomizeItem={setCustomizingItem}
            onRequestQuickAdd={(item) =>
              setPendingAddition({
                item,
                quantity: 1,
                addons: [],
                removedIngredients: [],
              })
            }
          />
        </main>

        <footer className="border-t border-white/[0.06] px-4 py-4 text-center text-[12px] text-[#9B9184]">
          <div>Любо-Шаурма • Ежедневно с 10:00 до 21:00</div>
          <div className="mt-1 text-[#B9B0A4]">{SPOT_ADDRESS.short}</div>
        </footer>

        <StickyCartBar
          totalItemsCount={meta.totalItemsCount}
          totalPriceRub={meta.totalPriceRub}
          onOpenCart={() => setIsCartOpen(true)}
        />

        <AboutSpotModal
          isOpen={isAboutOpen}
          onClose={closeAbout}
          onGoToMenu={scrollToMenu}
        />

        <CustomizeSheet
          item={customizingItem}
          disableEscape={pendingAddition !== null}
          onClose={closeCustomize}
          onAdd={(item, quantity, addons, removedIngredients) =>
            setPendingAddition({
              item,
              quantity,
              addons,
              removedIngredients,
            })
          }
        />

        <AddConfirmDialog
          pending={pendingAddition}
          onCancel={cancelPending}
          onConfirm={handleConfirmAddition}
        />

        <CartSheet
          isOpen={isCartOpen}
          onClose={closeCart}
          onBrowseMenu={scrollToMenu}
        />

        <OrderSuccessView
          order={state.submittedOrder}
          onReset={actions.resetSubmittedOrder}
        />
      </div>
    </div>
  );
}

export function App() {
  return (
    <CartProvider>
      <AppShell />
    </CartProvider>
  );
}

export default App;
