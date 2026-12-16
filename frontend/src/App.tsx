import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import { AboutSpotModal } from './components/AboutSpotModal';
import { AddConfirmDialog, type PendingCartAddition } from './components/AddConfirmDialog';
import { AdminView } from './components/AdminView';
import { CartSheet } from './components/CartSheet';
import { CustomizeSheet } from './components/CustomizeSheet';
import { Header, type ActiveAppView } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { InfoStrip } from './components/InfoStrip';
import { KitchenView } from './components/KitchenView';
import { MenuSection } from './components/MenuSection';
import { MyOrdersModal } from './components/MyOrdersModal';
import { OrderSuccessView } from './components/OrderSuccessView';
import { StaffLoginModal } from './components/StaffLoginModal';
import { StickyCartBar } from './components/StickyCartBar';
import { ADDON_ITEMS, DRINK_ITEMS, SHAWARMA_ITEMS, SPOT_ADDRESS } from './data/menu';
import { apiClient, getStoredSessionToken } from './services/apiClient';
import { connectRealtimeWs } from './services/wsClient';
import { CartProvider, useCart } from './state/CartContext';
import type {
  AddonItem,
  AuthUser,
  BackendOrder,
  DrinkItem,
  FlavorCategoryId,
  MiniAppPlatform,
  ReadyTimeMinutes,
  ShawarmaItem,
  ShopSchedule,
  ShopSettings,
} from './types/menu';
import { playKitchenOrderChime } from './utils/kitchenAudio';
import { getPlatformAuthPayload, initMiniAppEnvironment } from './utils/platformBridge';

function AppShell({
  onDefaultWaitChanged,
}: {
  onDefaultWaitChanged: (minutes: ReadyTimeMinutes) => void;
}) {
  const { state, actions, meta } = useCart();
  const [platform, setPlatform] = useState<MiniAppPlatform>('web');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [sessionToken, setSessionToken] = useState<string>(() => getStoredSessionToken());
  const [backendOnline, setBackendOnline] = useState(false);

  const [menuItems, setMenuItems] = useState<readonly ShawarmaItem[]>(SHAWARMA_ITEMS);
  const [addons, setAddons] = useState<readonly AddonItem[]>(ADDON_ITEMS);
  const [drinks, setDrinks] = useState<readonly DrinkItem[]>(DRINK_ITEMS);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [schedule, setSchedule] = useState<ShopSchedule | null>(null);

  const [myOrders, setMyOrders] = useState<BackendOrder[]>([]);
  const [kitchenOrders, setKitchenOrders] = useState<BackendOrder[]>([]);
  const [adminRefreshKey, setAdminRefreshKey] = useState(0);

  const [activeView, setActiveView] = useState<ActiveAppView>('storefront');
  const [selectedCategory, setSelectedCategory] = useState<FlavorCategoryId>('all');
  const [customizingItem, setCustomizingItem] = useState<ShawarmaItem | null>(null);
  const [pendingAddition, setPendingAddition] = useState<PendingCartAddition | null>(null);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isMyOrdersOpen, setIsMyOrdersOpen] = useState(false);
  const [isStaffLoginOpen, setIsStaffLoginOpen] = useState(false);

  const [audioEnabled, setAudioEnabled] = useState(false);
  const [flashBannerText, setFlashBannerText] = useState<string | null>(null);
  const audioEnabledRef = useRef(false);
  audioEnabledRef.current = audioEnabled;
  const authUserRef = useRef<AuthUser | null>(null);
  authUserRef.current = authUser;

  const refreshBootstrap = useCallback(async () => {
    const data = await apiClient.bootstrap();
    setBackendOnline(true);
    setMenuItems(data.menuItems);
    setAddons(data.addons);
    setDrinks(data.drinks);
    setSettings(data.settings);
    setSchedule(data.schedule);
    onDefaultWaitChanged(data.settings.waitMinutes);
    return data;
  }, [onDefaultWaitChanged]);

  const refreshMyOrders = useCallback(async () => {
    try {
      const res = await apiClient.getMyOrders();
      setMyOrders(res.orders);
    } catch {
      // Ignore if session not established
    }
  }, []);

  const refreshKitchenOrders = useCallback(async () => {
    try {
      const res = await apiClient.getKitchenOrders('active');
      setKitchenOrders(res.orders);
    } catch {
      // Ignore if not staff
    }
  }, []);

  useEffect(() => {
    const detected = initMiniAppEnvironment();
    setPlatform(detected);

    void (async () => {
      try {
        const boot = await refreshBootstrap();
        let activeUser = boot.me;
        // Re-authenticate when opened inside Telegram/MAX or when no session token exists yet
        if (!activeUser || (detected !== 'web' && activeUser.platform !== detected)) {
          const authRes = await apiClient.authenticatePlatform(getPlatformAuthPayload());
          activeUser = authRes.user;
          setSessionToken(authRes.token);
        }
        setAuthUser(activeUser);
        await refreshMyOrders();
        if (activeUser.role === 'cook' || activeUser.role === 'admin') {
          await refreshKitchenOrders();
        }
      } catch {
        setBackendOnline(false);
      }
    })();
  }, [refreshBootstrap, refreshKitchenOrders, refreshMyOrders]);

  useEffect(() => {
    if (!backendOnline || !sessionToken) return;

    const disconnect = connectRealtimeWs(sessionToken, (msg) => {
      if (msg.event === 'settings:updated') {
        const wait = (msg.payload as { waitMinutes?: ReadyTimeMinutes })?.waitMinutes;
        if (wait) {
          setSettings((prev) => (prev ? { ...prev, waitMinutes: wait } : prev));
          onDefaultWaitChanged(wait);
        }
      } else if (msg.event === 'catalog:updated') {
        void refreshBootstrap();
        setAdminRefreshKey((k) => k + 1);
      } else if (msg.event === 'inventory:updated') {
        setAdminRefreshKey((k) => k + 1);
      } else if (msg.event === 'order:created' || msg.event === 'order:updated') {
        const order = (msg.payload as { order?: BackendOrder })?.order;
        if (!order) return;

        const currentUser = authUserRef.current;
        if (
          currentUser &&
          order.platform === currentUser.platform &&
          order.platformUserId === currentUser.platformUserId
        ) {
          setMyOrders((prev) => {
            const exists = prev.some((o) => o.id === order.id);
            return exists ? prev.map((o) => (o.id === order.id ? order : o)) : [order, ...prev];
          });
        }

        if (currentUser && (currentUser.role === 'cook' || currentUser.role === 'admin')) {
          setKitchenOrders((prev) => {
            const isActive = order.status === 'pending' || order.status === 'preparing';
            const exists = prev.some((o) => o.id === order.id);
            if (!isActive) {
              return prev.filter((o) => o.id !== order.id);
            }
            return exists ? prev.map((o) => (o.id === order.id ? order : o)) : [order, ...prev];
          });
          setAdminRefreshKey((k) => k + 1);

          if (msg.event === 'order:created' && order.source !== 'window') {
            setFlashBannerText(`Новый онлайн-заказ #${order.orderNumber} (${order.source.toUpperCase()})`);
            window.setTimeout(() => setFlashBannerText(null), 8000);
            if (audioEnabledRef.current) {
              void playKitchenOrderChime();
            }
          }
        }
      }
    });

    return disconnect;
  }, [backendOnline, onDefaultWaitChanged, refreshBootstrap, sessionToken]);

  const role = authUser?.role || 'guest';
  const waitMinutes: ReadyTimeMinutes = settings?.waitMinutes || 15;
  const isInsideMessenger = platform === 'telegram' || platform === 'max';
  const isStaffWorkspace = activeView !== 'storefront';

  const scrollToMenu = useCallback(() => {
    document.getElementById('menu')?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  const closeAbout = useCallback(() => setIsAboutOpen(false), []);
  const closeCustomize = useCallback(() => setCustomizingItem(null), []);
  const cancelPending = useCallback(() => setPendingAddition(null), []);
  const closeCart = useCallback(() => setIsCartOpen(false), []);
  const closeMyOrders = useCallback(() => setIsMyOrdersOpen(false), []);
  const closeStaffLogin = useCallback(() => setIsStaffLoginOpen(false), []);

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

  const handleSubmitCustomerOrder = async () => {
    if (!backendOnline) {
      actions.completeOrderSubmission();
      return;
    }

    const items = [
      ...state.shawarmaLines.map((line) => ({
        kind: 'shawarma' as const,
        itemId: line.item.id,
        quantity: line.quantity,
        addonIds: line.addons.map((a) => a.id),
        removedIngredients: line.removedIngredients,
      })),
      ...state.drinkLines.map((line) => ({
        kind: 'drink' as const,
        itemId: line.drink.id,
        quantity: line.quantity,
        addonIds: [],
        removedIngredients: [],
      })),
    ];

    const res = await apiClient.createOrder({
      phone: state.phone,
      fulfillment: state.fulfillment,
      requestedWaitMinutes: state.readyMinutes,
      comment: state.comment,
      items,
    });

    setMyOrders((prev) => [res.order, ...prev.filter((o) => o.id !== res.order.id)]);
    actions.completeOrderSubmission({
      orderNumber: res.order.orderNumber,
      requestedWaitMinutes: res.order.requestedWaitMinutes,
      totalPriceRub: res.order.totalPriceRub,
      status: res.order.status,
      source: res.order.source,
    });
  };

  const handleAdminPasscodeLogin = async (passcode: string) => {
    const res = await apiClient.adminLogin(passcode);
    setAuthUser(res.user);
    setSessionToken(res.token);
    await refreshKitchenOrders();
    setActiveView('kitchen');
  };

  const handleFakeTestOrder = async () => {
    const res = await apiClient.createFakeTestOrder();
    setKitchenOrders((prev) =>
      prev.some((o) => o.id === res.order.id) ? prev : [res.order, ...prev],
    );
    setFlashBannerText(`Тестовый онлайн-заказ #${res.order.orderNumber} создан`);
    window.setTimeout(() => setFlashBannerText(null), 6000);
    if (audioEnabled) {
      void playKitchenOrderChime();
    }
    setAdminRefreshKey((k) => k + 1);
  };

  const outerShellClass = isStaffWorkspace
    ? 'min-h-dvh w-full bg-[#0B0A09] sm:px-4 sm:py-4'
    : isInsideMessenger
      ? 'min-h-dvh w-full bg-[#121110]'
      : 'min-h-dvh w-full bg-[#0B0A09] sm:flex sm:justify-center sm:px-4 sm:py-4';

  const frameClass = isStaffWorkspace
    ? 'relative mx-auto flex min-h-dvh w-full max-w-5xl flex-col overflow-x-clip bg-[#121110] sm:min-h-[calc(100dvh-2rem)] sm:rounded-[32px] sm:border sm:border-white/[0.06] sm:shadow-[0_24px_80px_rgba(0,0,0,0.75)]'
    : isInsideMessenger
      ? 'relative mx-auto flex min-h-dvh w-full max-w-[440px] flex-col overflow-x-clip bg-[#121110]'
      : 'relative flex min-h-dvh w-full flex-col overflow-x-clip bg-[#121110] sm:min-h-[calc(100dvh-2rem)] sm:max-w-[420px] sm:rounded-[32px] sm:border sm:border-white/[0.06] sm:shadow-[0_24px_80px_rgba(0,0,0,0.75)]';

  return (
    <div className={outerShellClass}>
      <div className={frameClass}>
        <Header
          cartItemsCount={meta.totalItemsCount}
          myOrdersCount={myOrders.length}
          role={role}
          activeView={activeView}
          schedule={schedule}
          waitMinutes={waitMinutes}
          onSelectView={setActiveView}
          onOpenAbout={() => setIsAboutOpen(true)}
          onOpenCart={() => setIsCartOpen(true)}
          onOpenMyOrders={() => setIsMyOrdersOpen(true)}
        />

        {activeView === 'storefront' ? (
          <>
            <main className={meta.totalItemsCount > 0 ? 'flex-1 pb-24' : 'flex-1 pb-10'}>
              {schedule && !schedule.isAcceptingOnlineOrders ? (
                <div className="mx-4 mt-3 flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/12 px-3.5 py-2.5 text-[12.5px] text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                  <span>{schedule.blockedReason}</span>
                </div>
              ) : null}

              <HeroSection onOrderClick={scrollToMenu} />
              <InfoStrip waitMinutes={waitMinutes} />
              <MenuSection
                menuItems={menuItems}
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
              {backendOnline && platform === 'web' && role === 'guest' ? (
                <button
                  type="button"
                  onClick={() => setIsStaffLoginOpen(true)}
                  className="mt-2.5 inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#70675D] hover:bg-white/[0.04] hover:text-[#B9B0A4]"
                >
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Вход для владельца</span>
                </button>
              ) : null}
            </footer>

            <StickyCartBar
              totalItemsCount={meta.totalItemsCount}
              totalPriceRub={meta.totalPriceRub}
              onOpenCart={() => setIsCartOpen(true)}
            />
          </>
        ) : activeView === 'kitchen' && (role === 'cook' || role === 'admin') ? (
          <main className="flex-1 pb-10">
            <KitchenView
              role={role}
              orders={kitchenOrders}
              waitMinutes={waitMinutes}
              menuItems={menuItems}
              addons={addons}
              drinks={drinks}
              audioEnabled={audioEnabled}
              flashBannerText={flashBannerText}
              onEnableAudio={setAudioEnabled}
              onChangeWaitTime={async (minutes) => {
                const res = await apiClient.setWaitTime(minutes);
                setSettings((prev) => (prev ? { ...prev, waitMinutes: res.waitMinutes } : prev));
                onDefaultWaitChanged(res.waitMinutes);
              }}
              onToggleStopList={async (kind, id, inStopList) => {
                await apiClient.toggleStopList(kind, id, inStopList);
                await refreshBootstrap();
              }}
              onCreateWindowOrder={async (payload) => {
                const res = await apiClient.createWindowOrder(payload);
                setKitchenOrders((prev) =>
                  prev.some((o) => o.id === res.order.id) ? prev : [res.order, ...prev],
                );
                setAdminRefreshKey((k) => k + 1);
              }}
              onCreateFakeTestOrder={handleFakeTestOrder}
              onAcceptOrder={async (id) => {
                const res = await apiClient.acceptOrder(id);
                setKitchenOrders((prev) => prev.map((o) => (o.id === id ? res.order : o)));
                setAdminRefreshKey((k) => k + 1);
              }}
              onDelayOrder={async (id) => {
                const res = await apiClient.delayOrder(id, 15);
                setKitchenOrders((prev) => prev.map((o) => (o.id === id ? res.order : o)));
                setAdminRefreshKey((k) => k + 1);
              }}
              onReadyOrder={async (id) => {
                await apiClient.readyOrder(id);
                setKitchenOrders((prev) => prev.filter((o) => o.id !== id));
                setAdminRefreshKey((k) => k + 1);
              }}
              onCancelOrder={async (id) => {
                await apiClient.cancelOrder(id);
                setKitchenOrders((prev) => prev.filter((o) => o.id !== id));
                setAdminRefreshKey((k) => k + 1);
              }}
            />
          </main>
        ) : activeView === 'admin' && role === 'admin' ? (
          <main className="flex-1 pb-10">
            <AdminView
              refreshKey={adminRefreshKey}
              onCreateFakeTestOrder={handleFakeTestOrder}
              onCatalogChanged={async () => {
                await refreshBootstrap();
              }}
            />
          </main>
        ) : null}

        <AboutSpotModal
          isOpen={isAboutOpen}
          onClose={closeAbout}
          onGoToMenu={scrollToMenu}
        />

        <CustomizeSheet
          item={customizingItem}
          addonsCatalog={addons}
          disableEscape={pendingAddition !== null}
          onClose={closeCustomize}
          onAdd={(item, quantity, pickedAddons, removedIngredients) =>
            setPendingAddition({
              item,
              quantity,
              addons: pickedAddons,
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
          drinksCatalog={drinks}
          platform={platform}
          schedule={schedule}
          onSubmitOrder={handleSubmitCustomerOrder}
          onClose={closeCart}
          onBrowseMenu={scrollToMenu}
        />

        <OrderSuccessView
          order={state.submittedOrder}
          onReset={actions.resetSubmittedOrder}
        />

        <MyOrdersModal
          isOpen={isMyOrdersOpen}
          orders={myOrders}
          onClose={closeMyOrders}
        />

        <StaffLoginModal
          isOpen={isStaffLoginOpen}
          onLogin={handleAdminPasscodeLogin}
          onClose={closeStaffLogin}
        />
      </div>
    </div>
  );
}

export function App() {
  const [defaultWaitMinutes, setDefaultWaitMinutes] = useState<ReadyTimeMinutes>(15);
  return (
    <CartProvider defaultWaitMinutes={defaultWaitMinutes}>
      <AppShell onDefaultWaitChanged={setDefaultWaitMinutes} />
    </CartProvider>
  );
}

export default App;
