import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Lock } from 'lucide-react';
import { AddConfirmDialog, type PendingCartAddition } from './components/AddConfirmDialog';
import { DeveloperFooterCredit } from './components/DeveloperFooterCredit';
import { Header, type ActiveAppView } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { InfoStrip } from './components/InfoStrip';
import { MenuSection } from './components/MenuSection';
import { OrderReadyPopup } from './components/OrderReadyPopup';
import { OrderSuccessView } from './components/OrderSuccessView';
import { SnowfallOverlay } from './components/SnowfallOverlay';
import { StickyCartBar } from './components/StickyCartBar';

const AboutSpotModal = lazy(() =>
  import('./components/AboutSpotModal').then((m) => ({ default: m.AboutSpotModal })),
);
const AdminView = lazy(() =>
  import('./components/AdminView').then((m) => ({ default: m.AdminView })),
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal })),
);
const CartSheet = lazy(() =>
  import('./components/CartSheet').then((m) => ({ default: m.CartSheet })),
);
const CustomizeSheet = lazy(() =>
  import('./components/CustomizeSheet').then((m) => ({ default: m.CustomizeSheet })),
);
const KitchenView = lazy(() =>
  import('./components/KitchenView').then((m) => ({ default: m.KitchenView })),
);
const MyOrdersModal = lazy(() =>
  import('./components/MyOrdersModal').then((m) => ({ default: m.MyOrdersModal })),
);
const StaffLoginModal = lazy(() =>
  import('./components/StaffLoginModal').then((m) => ({ default: m.StaffLoginModal })),
);
import { ADDON_ITEMS, DRINK_ITEMS, SHAWARMA_ITEMS, SPOT_ADDRESS } from './data/menu';
import { useServerSyncedNow } from './hooks/useServerSyncedNow';
import {
  ApiClientError,
  apiClient,
  getStoredSessionToken,
  resolveApiBaseUrl,
  setStoredSessionToken,
} from './services/apiClient';
import { connectRealtimeWs } from './services/wsClient';
import { CartProvider, useCart } from './state/CartContext';
import type {
  AddonItem,
  AuthUser,
  BackendOrder,
  BotLinks,
  DrinkItem,
  FlavorCategoryId,
  MiniAppPlatform,
  ReadyTimeMinutes,
  ShawarmaItem,
  ShopSchedule,
  ShopSettings,
} from './types/menu';
import { APP_VERSION, checkAndReloadIfStale } from './utils/appVersion';
import { haptic } from './utils/haptics';
import {
  isKitchenAudioUnlocked,
  playKitchenOrderChime,
  preloadKitchenAudio,
  unlockKitchenAudio,
} from './utils/kitchenAudio';
import { buildRepeatOrderCart, getShopScheduleDisplay, resolveActiveOnlinePause } from './utils/menuLogic';
import {
  ensureMiniAppSdkReady,
  getPlatformAuthPayload,
  initMiniAppEnvironment,
  subscribeMiniAppSdkReady,
} from './utils/platformBridge';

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
  const [isInitializing, setIsInitializing] = useState(true);
  const [isUpdatingVersion, setIsUpdatingVersion] = useState(false);

  const [menuItems, setMenuItems] = useState<readonly ShawarmaItem[]>(SHAWARMA_ITEMS);
  const [addons, setAddons] = useState<readonly AddonItem[]>(ADDON_ITEMS);
  const [drinks, setDrinks] = useState<readonly DrinkItem[]>(DRINK_ITEMS);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [schedule, setSchedule] = useState<ShopSchedule | null>(null);

  const [myOrders, setMyOrders] = useState<BackendOrder[]>([]);
  const [kitchenOrders, setKitchenOrders] = useState<BackendOrder[]>([]);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);
  const [inventoryRefreshKey, setInventoryRefreshKey] = useState(0);
  const [catalogRefreshKey, setCatalogRefreshKey] = useState(0);
  const [wsConnected, setWsConnected] = useState(true);

  const [activeView, setActiveView] = useState<ActiveAppView>('storefront');
  const [selectedCategory, setSelectedCategory] = useState<FlavorCategoryId>('all');
  const [customizingItem, setCustomizingItem] = useState<ShawarmaItem | null>(null);
  const [pendingAddition, setPendingAddition] = useState<PendingCartAddition | null>(null);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isMyOrdersOpen, setIsMyOrdersOpen] = useState(false);
  const [isStaffLoginOpen, setIsStaffLoginOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalNotice, setAuthModalNotice] = useState<string | null>(null);
  const [botLinks, setBotLinks] = useState<BotLinks | null>(null);
  const pendingCartAfterAuthRef = useRef(false);

  const [audioEnabled, setAudioEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lyubo_kds_audio_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [audioUnlocked, setAudioUnlocked] = useState(() => isKitchenAudioUnlocked());
  const [flashBannerText, setFlashBannerText] = useState<string | null>(null);
  const [incomingFlashActive, setIncomingFlashActive] = useState(false);
  const [overdueOrderIds, setOverdueOrderIds] = useState<number[]>([]);
  const [acknowledgedReadyIds, setAcknowledgedReadyIds] = useState<number[]>(() => {
    try {
      const raw = window.sessionStorage.getItem('lyubo_ack_ready_orders');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'number') : [];
    } catch {
      return [];
    }
  });
  const [repeatToast, setRepeatToast] = useState<string | null>(null);
  const pauseNowMs = useServerSyncedNow(
    settings?.serverNow,
    Boolean(settings?.onlinePaused && !settings?.onlinePausedIndefinite),
    5000,
  );
  const playedOrderIdsRef = useRef<Set<number>>(new Set());
  const pendingOrderSoundRef = useRef(false);
  const flashTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const repeatToastTimerRef = useRef<number | null>(null);
  const kitchenInitializedRef = useRef(false);
  const audioEnabledRef = useRef(audioEnabled);
  audioEnabledRef.current = audioEnabled;
  const authUserRef = useRef<AuthUser | null>(null);
  authUserRef.current = authUser;
  const backendOnlineRef = useRef(backendOnline);
  backendOnlineRef.current = backendOnline;

  const notifyIncomingOnlineOrder = useCallback((order: BackendOrder) => {
    if (order.source === 'window' || playedOrderIdsRef.current.has(order.id)) {
      return;
    }
    playedOrderIdsRef.current.add(order.id);
    if (playedOrderIdsRef.current.size > 200) {
      const oldest = playedOrderIdsRef.current.values().next().value;
      if (oldest !== undefined) playedOrderIdsRef.current.delete(oldest);
    }

    setFlashBannerText(`Новый онлайн-заказ #${order.orderNumber} (${order.source.toUpperCase()})`);
    setIncomingFlashActive(true);
    haptic.incomingOrder();
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setFlashBannerText(null);
      flashTimerRef.current = null;
    }, 8000);
    pulseTimerRef.current = window.setTimeout(() => {
      setIncomingFlashActive(false);
      pulseTimerRef.current = null;
    }, 4500);

    if (audioEnabledRef.current) {
      void playKitchenOrderChime().then((played) => {
        if (played) {
          setAudioUnlocked(true);
          pendingOrderSoundRef.current = false;
        } else {
          pendingOrderSoundRef.current = true;
        }
      });
    }
  }, []);

  const handleToggleAudio = useCallback(() => {
    setAudioEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('lyubo_kds_audio_enabled', String(next));
      } catch {
        // Ignore storage restrictions
      }
      if (next) {
        void unlockKitchenAudio().then((ok) => {
          if (ok) setAudioUnlocked(true);
        });
      }
      return next;
    });
  }, []);

  const refreshBootstrap = useCallback(async () => {
    const data = await apiClient.bootstrap();
    setBackendOnline(true);
    setMenuItems(data.menuItems);
    setAddons(data.addons);
    setDrinks(data.drinks);
    setSettings(data.settings);
    setSchedule(data.schedule);
    if (data.botLinks) {
      setBotLinks(data.botLinks);
    }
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

  const refreshKitchenOrders = useCallback(
    async ({ alertUnseenOnline = false }: { alertUnseenOnline?: boolean } = {}) => {
      try {
        const res = await apiClient.getKitchenOrders('kds');
        setKitchenOrders(res.orders);
        if (!kitchenInitializedRef.current) {
          kitchenInitializedRef.current = true;
          for (const ord of res.orders) {
            if (ord.status !== 'pending' || ord.source === 'window') {
              playedOrderIdsRef.current.add(ord.id);
            }
          }
          return;
        }
        if (alertUnseenOnline) {
          for (const ord of res.orders) {
            if (
              ord.status === 'pending' &&
              ord.source !== 'window' &&
              !playedOrderIdsRef.current.has(ord.id)
            ) {
              notifyIncomingOnlineOrder(ord);
            }
          }
        }
      } catch {
        // Ignore if not staff
      }
    },
    [notifyIncomingOnlineOrder],
  );

  const runVersionCheck = useCallback(
    async (prefetchedVersion?: { version?: string; buildTimestamp?: string } | null) => {
      const apiBase = resolveApiBaseUrl();
      const isCrossOriginApi =
        Boolean(apiBase) &&
        typeof window !== 'undefined' &&
        !apiBase.startsWith(window.location.origin);

      const reloading = await checkAndReloadIfStale(
        async () => {
          if (!isCrossOriginApi && prefetchedVersion?.version) {
            return {
              version: prefetchedVersion.version,
              buildTimestamp: prefetchedVersion.buildTimestamp || prefetchedVersion.version,
            };
          }
          return apiClient.getAppVersion().catch(() => null);
        },
        { isCrossOriginApi },
      );
      if (reloading) {
        setIsUpdatingVersion(true);
      }
      return reloading;
    },
    [],
  );

  useEffect(() => {
    let active = true;
    const initialPlatform = initMiniAppEnvironment();
    setPlatform(initialPlatform);

    const resolveInitialAuth = async () => {
      const initialPayload = getPlatformAuthPayload();
      // If inside messenger webview without initData yet, give external SDK at most 450ms while bootstrap flies in parallel
      if (initialPayload.platform !== 'web' && !initialPayload.initData) {
        await ensureMiniAppSdkReady({ maxWaitMs: 450 });
        if (!active) return null;
      }

      const detected = initMiniAppEnvironment();
      setPlatform(detected);
      const payload = getPlatformAuthPayload();

      if (payload.platform === 'web') {
        return {
          detected,
          authRes: null as { token: string; user: AuthUser } | null,
          fallbackToCode: false,
        };
      }
      if (!payload.initData) {
        return {
          detected,
          authRes: null as { token: string; user: AuthUser } | null,
          fallbackToCode: true,
        };
      }

      try {
        const authRes = await apiClient.authenticatePlatform(payload);
        return { detected, authRes, fallbackToCode: false };
      } catch {
        return { detected, authRes: null as { token: string; user: AuthUser } | null, fallbackToCode: true };
      }
    };

    const bootPromise = refreshBootstrap();
    const authPromise = resolveInitialAuth();

    void (async () => {
      try {
        const [boot, authOutcome] = await Promise.all([bootPromise, authPromise]);
        if (!active) return;

        const detected = authOutcome?.detected || initMiniAppEnvironment();
        setPlatform(detected);

        const activeAuthRes = authOutcome?.authRes || null;
        // Never trust bare browser/webview identity without verified initData or OTP cookie/token
        const matchingBootUser =
          boot.me &&
          (detected === 'web' ||
            (boot.me.platform === detected && !authOutcome?.fallbackToCode))
            ? boot.me
            : null;
        const activeUser = activeAuthRes?.user || matchingBootUser;

        if (activeAuthRes?.token) {
          setSessionToken(activeAuthRes.token);
          setAuthModalNotice(null);
        } else if (!activeUser && detected !== 'web' && authOutcome?.fallbackToCode) {
          setAuthModalNotice(
            'Не удалось автоматически подтвердить мини-приложение — войдите по 4-значному коду из бота',
          );
        }
        setAuthUser(activeUser);
        setIsInitializing(false);

        // Version check and secondary lists run non-blockingly after storefront is already visible
        void runVersionCheck(boot);
        if (activeUser) {
          void refreshMyOrders();
          if (activeUser.role === 'cook' || activeUser.role === 'admin') {
            void refreshKitchenOrders({ alertUnseenOnline: false });
          }
        }
      } catch {
        if (active) {
          setBackendOnline(false);
          setIsInitializing(false);
        }
      }
    })();

    const unsubscribeSdk = subscribeMiniAppSdkReady(() => {
      if (!active) return;
      const upgradedPlatform = initMiniAppEnvironment();
      setPlatform(upgradedPlatform);
      const nextPayload = getPlatformAuthPayload();
      const cur = authUserRef.current;
      if (
        nextPayload.platform !== 'web' &&
        nextPayload.initData &&
        (!cur || cur.platform !== nextPayload.platform)
      ) {
        void apiClient
          .authenticatePlatform(nextPayload)
          .then((res) => {
            if (!active) return;
            setAuthUser(res.user);
            setSessionToken(res.token);
            void refreshMyOrders();
            if (res.user.role === 'cook' || res.user.role === 'admin') {
              void refreshKitchenOrders({ alertUnseenOnline: false });
            }
          })
          .catch(() => undefined);
      }
    });

    return () => {
      active = false;
      unsubscribeSdk();
    };
  }, [refreshBootstrap, refreshKitchenOrders, refreshMyOrders, runVersionCheck]);

  useEffect(() => {
    let lastCheckedAt = Date.now();
    const handleResumeCheck = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastCheckedAt < 3500) return;
      lastCheckedAt = now;
      void (async () => {
        const reloading = await runVersionCheck();
        if (reloading || !backendOnlineRef.current) return;
        await refreshBootstrap().catch(() => undefined);
        await refreshMyOrders();
        const cur = authUserRef.current;
        if (cur && (cur.role === 'cook' || cur.role === 'admin')) {
          await refreshKitchenOrders({ alertUnseenOnline: true });
        }
      })();
    };

    document.addEventListener('visibilitychange', handleResumeCheck);
    window.addEventListener('focus', handleResumeCheck);
    return () => {
      document.removeEventListener('visibilitychange', handleResumeCheck);
      window.removeEventListener('focus', handleResumeCheck);
    };
  }, [refreshBootstrap, refreshKitchenOrders, refreshMyOrders, runVersionCheck]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
      if (repeatToastTimerRef.current !== null) window.clearTimeout(repeatToastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!authUser) return;
    actions.applyProfileDefaults({
      customerName: authUser.savedName || authUser.firstName || '',
      phone: authUser.phone || '',
    });
  }, [actions, authUser]);

  const activePauseCheck = resolveActiveOnlinePause(settings, pauseNowMs);

  useEffect(() => {
    let lastErrorAt = 0;
    let errorBudget = 5;

    const sendTelemetry = (message: string, source: string, stack?: string) => {
      const now = Date.now();
      if (now - lastErrorAt < 2500 || errorBudget <= 0) return;
      lastErrorAt = now;
      errorBudget -= 1;
      void apiClient.reportClientError({
        message: String(message || 'Unknown error').slice(0, 400),
        source,
        stack: stack ? String(stack).slice(0, 800) : undefined,
        version: APP_VERSION,
        platform,
      });
    };

    const handleError = (event: ErrorEvent) => {
      sendTelemetry(event.message || 'Window error', event.filename || 'window.onerror', event.error?.stack);
    };
    const handleRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason as { message?: string; stack?: string } | string | undefined;
      const msg = typeof reason === 'string' ? reason : reason?.message || 'Unhandled promise rejection';
      const stack = typeof reason === 'object' && reason ? reason.stack : undefined;
      sendTelemetry(msg, 'unhandledrejection', stack);
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleRejection);
    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleRejection);
    };
  }, [platform]);

  useEffect(() => {
    if (!backendOnline || !sessionToken) return;

    const disconnect = connectRealtimeWs(
      sessionToken,
      (msg) => {
        if (msg.event === 'ws:connected') {
          const wsRole = (msg.payload as { role?: string })?.role;
          const cur = authUserRef.current;
          if (cur && wsRole && cur.role !== wsRole) {
            void refreshBootstrap()
              .then((boot) => {
                if (boot.me) {
                  setAuthUser(boot.me);
                  if (boot.me.role === 'cook' || boot.me.role === 'admin') {
                    void refreshKitchenOrders({ alertUnseenOnline: false });
                  } else {
                    setKitchenOrders([]);
                    setActiveView('storefront');
                  }
                }
              })
              .catch(() => undefined);
          }
          return;
        }
        if (msg.event === 'settings:updated') {
          const payload = msg.payload as { settings?: ShopSettings; waitMinutes?: ReadyTimeMinutes };
          if (payload?.settings) {
            setSettings(payload.settings);
            onDefaultWaitChanged(payload.settings.waitMinutes);
          } else if (payload?.waitMinutes) {
            setSettings((prev) => (prev ? { ...prev, waitMinutes: payload.waitMinutes! } : prev));
            onDefaultWaitChanged(payload.waitMinutes);
          }
        } else if (msg.event === 'user:updated') {
          const updatedUser = (msg.payload as { user?: AuthUser })?.user;
          if (authUserRef.current?.role === 'admin') {
            setOrdersRefreshKey((k) => k + 1);
          }
          if (updatedUser && authUserRef.current && updatedUser.id === authUserRef.current.id) {
            const prevRole = authUserRef.current.role;
            setAuthUser(updatedUser);
            if (updatedUser.role === 'guest') {
              setKitchenOrders([]);
              setOverdueOrderIds([]);
              setActiveView('storefront');
            } else if (updatedUser.role === 'cook') {
              setActiveView((view) => (view === 'admin' ? 'kitchen' : view));
              if (prevRole === 'guest') {
                void refreshKitchenOrders({ alertUnseenOnline: false });
              }
            } else if (updatedUser.role === 'admin' && prevRole === 'guest') {
              void refreshKitchenOrders({ alertUnseenOnline: false });
            }
          }
        } else if (msg.event === 'order:overdue') {
          const overdueOrder = (msg.payload as { order?: BackendOrder })?.order;
          const currentUser = authUserRef.current;
          if (overdueOrder && currentUser && (currentUser.role === 'cook' || currentUser.role === 'admin')) {
            setOverdueOrderIds((prev) => (prev.includes(overdueOrder.id) ? prev : [...prev, overdueOrder.id]));
            haptic.warning();
            setFlashBannerText(`⚠️ Заказ #${overdueOrder.orderNumber} висит непринятым больше 5 минут!`);
            setIncomingFlashActive(true);
            if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
            if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
            flashTimerRef.current = window.setTimeout(() => {
              setFlashBannerText(null);
              flashTimerRef.current = null;
            }, 9000);
            pulseTimerRef.current = window.setTimeout(() => {
              setIncomingFlashActive(false);
              pulseTimerRef.current = null;
            }, 5000);
            if (audioEnabledRef.current) {
              void playKitchenOrderChime();
            }
          }
        } else if (msg.event === 'catalog:updated') {
          void refreshBootstrap().catch(() => undefined);
          setCatalogRefreshKey((k) => k + 1);
        } else if (msg.event === 'inventory:updated') {
          setInventoryRefreshKey((k) => k + 1);
        } else if (msg.event === 'order:created' || msg.event === 'order:updated') {
          const order = (msg.payload as { order?: BackendOrder })?.order;
          if (!order) return;

          if (order.status !== 'pending') {
            setOverdueOrderIds((prev) => prev.filter((id) => id !== order.id));
          }

          const currentUser = authUserRef.current;
          if (
            currentUser &&
            order.platform === currentUser.platform &&
            order.platformUserId === currentUser.platformUserId
          ) {
            if (msg.event === 'order:updated' && order.status === 'ready') {
              haptic.success();
            }
            setMyOrders((prev) => {
              const exists = prev.some((o) => o.id === order.id);
              return exists ? prev.map((o) => (o.id === order.id ? order : o)) : [order, ...prev];
            });
          }

          if (currentUser && (currentUser.role === 'cook' || currentUser.role === 'admin')) {
            setKitchenOrders((prev) => {
              const isActive =
                order.status === 'pending' ||
                order.status === 'preparing' ||
                order.status === 'ready';
              const exists = prev.some((o) => o.id === order.id);
              if (!isActive) {
                return prev.filter((o) => o.id !== order.id);
              }
              return exists ? prev.map((o) => (o.id === order.id ? order : o)) : [order, ...prev];
            });
            setOrdersRefreshKey((k) => k + 1);

            if (msg.event === 'order:created') {
              notifyIncomingOnlineOrder(order);
            }
          }
        }
      },
      (connected) => {
        setWsConnected(connected);
        if (connected) {
          const currentUser = authUserRef.current;
          if (currentUser && (currentUser.role === 'cook' || currentUser.role === 'admin')) {
            void refreshKitchenOrders({ alertUnseenOnline: true }).catch(() => undefined);
          }
        }
      },
    );

    return disconnect;
  }, [backendOnline, notifyIncomingOnlineOrder, onDefaultWaitChanged, refreshBootstrap, refreshKitchenOrders, sessionToken]);

  const role = authUser?.role || 'guest';
  const waitMinutes: ReadyTimeMinutes = settings?.waitMinutes || 15;
  const isStaffMember = role === 'cook' || role === 'admin';

  useEffect(() => {
    if (!backendOnline || !isStaffMember || wsConnected) return;
    const poll = () => {
      if (document.visibilityState === 'visible') {
        void refreshKitchenOrders({ alertUnseenOnline: true }).catch(() => undefined);
        setOrdersRefreshKey((k) => k + 1);
      }
    };
    const timer = window.setInterval(poll, 8000);
    return () => window.clearInterval(timer);
  }, [backendOnline, isStaffMember, refreshKitchenOrders, wsConnected]);

  useEffect(() => {
    if (!isStaffMember) return;
    let active = true;

    const tryUnlock = async () => {
      // Unlock synchronously on gesture before preloading MP3 buffer.
      const unlockPromise = unlockKitchenAudio();
      void preloadKitchenAudio();
      const ok = await unlockPromise;
      if (!active) return;
      if (ok) {
        setAudioUnlocked(true);
        if (pendingOrderSoundRef.current && audioEnabledRef.current) {
          pendingOrderSoundRef.current = false;
          void playKitchenOrderChime();
        }
      }
    };

    void tryUnlock();

    const handleGesture = () => {
      void tryUnlock();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void tryUnlock();
      }
    };

    document.addEventListener('pointerdown', handleGesture, { capture: true, passive: true });
    document.addEventListener('touchstart', handleGesture, { capture: true, passive: true });
    document.addEventListener('keydown', handleGesture, { capture: true, passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      document.removeEventListener('pointerdown', handleGesture, { capture: true });
      document.removeEventListener('touchstart', handleGesture, { capture: true });
      document.removeEventListener('keydown', handleGesture, { capture: true });
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isStaffMember]);

  const scheduleDisplay = getShopScheduleDisplay(schedule);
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
  const closeAuthModal = useCallback(() => {
    pendingCartAfterAuthRef.current = false;
    setIsAuthModalOpen(false);
  }, []);

  const handleOpenAuthForCheckout = useCallback((notice?: string | null) => {
    pendingCartAfterAuthRef.current = true;
    if (notice !== undefined) {
      setAuthModalNotice(notice);
    }
    setIsAuthModalOpen(true);
  }, []);

  const handleAuthCodeSuccess = useCallback(
    (user: AuthUser, token: string) => {
      setSessionToken(token);
      setAuthUser(user);
      setAuthModalNotice(null);
      setIsAuthModalOpen(false);
      void refreshMyOrders();
      if (user.role === 'cook' || user.role === 'admin') {
        void refreshKitchenOrders({ alertUnseenOnline: false });
      }
      if (pendingCartAfterAuthRef.current) {
        pendingCartAfterAuthRef.current = false;
        setIsCartOpen(true);
      }
    },
    [refreshKitchenOrders, refreshMyOrders],
  );

  const handleLogout = useCallback(async () => {
    await apiClient.logoutSession().catch(() => undefined);
    setSessionToken('');
    setAuthUser(null);
    setMyOrders([]);
    setKitchenOrders([]);
    setOverdueOrderIds([]);
    setActiveView('storefront');
    setAuthModalNotice(null);
  }, []);

  const handleRequestQuickAdd = useCallback((item: ShawarmaItem) => {
    setPendingAddition({
      item,
      quantity: 1,
      addons: [],
      removedIngredients: [],
    });
  }, []);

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
    const authPayload = getPlatformAuthPayload();
    const isVerifiedCustomerSession = Boolean(
      authUser && (authUser.platform === 'telegram' || authUser.platform === 'max'),
    );
    if (!isVerifiedCustomerSession) {
      if (authPayload.platform !== 'web' && authPayload.initData) {
        try {
          const auth = await apiClient.authenticatePlatform(authPayload);
          setSessionToken(auth.token);
          setAuthUser(auth.user);
        } catch {
          handleOpenAuthForCheckout(
            'Подпись мини-приложения не подтверждена — войдите по 4-значному коду из бота',
          );
          return;
        }
      } else {
        handleOpenAuthForCheckout(
          authPayload.platform !== 'web'
            ? 'Подпись мини-приложения недоступна — войдите по 4-значному коду из бота'
            : null,
        );
        return;
      }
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

    const orderPayload = {
      customerName: state.customerName.trim() || undefined,
      phone: state.phone,
      fulfillment: state.fulfillment,
      paymentMethod: state.paymentMethod,
      requestedWaitMinutes: state.readyMinutes,
      comment: state.comment,
      idempotencyKey: state.checkoutIdempotencyKey,
      items,
    };

    let res: { order: BackendOrder; deduplicated?: boolean };
    try {
      res = await apiClient.createOrder(orderPayload);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        const retryAuthPayload = getPlatformAuthPayload();
        if (retryAuthPayload.platform !== 'web' && retryAuthPayload.initData) {
          try {
            const refreshed = await apiClient.authenticatePlatform(retryAuthPayload);
            setSessionToken(refreshed.token);
            setAuthUser(refreshed.user);
            res = await apiClient.createOrder(orderPayload);
          } catch {
            setStoredSessionToken('');
            setSessionToken('');
            setAuthUser(null);
            handleOpenAuthForCheckout('Сессия не подтверждена — войдите по 4-значному коду из бота');
            return;
          }
        } else {
          setStoredSessionToken('');
          setSessionToken('');
          setAuthUser(null);
          handleOpenAuthForCheckout('Сессия истекла — подтвердите вход 4-значным кодом из бота');
          return;
        }
      } else {
        throw error;
      }
    }

    setBackendOnline(true);

    setAuthUser((prev) =>
      prev
        ? {
            ...prev,
            savedName: state.customerName.trim() || prev.savedName,
            phone: state.phone.trim() || prev.phone,
          }
        : prev,
    );
    setMyOrders((prev) => [res.order, ...prev.filter((o) => o.id !== res.order.id)]);
    actions.completeOrderSubmission({
      orderNumber: res.order.orderNumber,
      requestedWaitMinutes: res.order.requestedWaitMinutes,
      totalPriceRub: res.order.totalPriceRub,
      status: res.order.status,
      source: res.order.source,
    });
  };

  const showRepeatNotice = useCallback((text: string) => {
    setRepeatToast(text);
    if (repeatToastTimerRef.current !== null) {
      window.clearTimeout(repeatToastTimerRef.current);
    }
    repeatToastTimerRef.current = window.setTimeout(() => {
      setRepeatToast(null);
      repeatToastTimerRef.current = null;
    }, 6500);
  }, []);

  const handleRepeatOrder = useCallback(
    (order: BackendOrder) => {
      const built = buildRepeatOrderCart(order, menuItems, addons, drinks);
      if (built.addedCount > 0) {
        actions.replaceCartFromRepeat(built.shawarmaLines, built.drinkLines);
        setIsMyOrdersOpen(false);
        setIsCartOpen(true);
      }
      if (built.skippedItems.length > 0) {
        if (built.addedCount === 0) haptic.warning();
        const listStr = built.skippedItems.join(', ');
        showRepeatNotice(
          built.addedCount === 0
            ? `Позиции из заказа #${order.orderNumber} сейчас недоступны: ${listStr}`
            : `Не добавилось (нет в меню или на стопе): ${listStr}`,
        );
      } else if (built.addedCount > 0) {
        showRepeatNotice(`Корзина заполнена по заказу #${order.orderNumber} с актуальными ценами`);
      }
    },
    [actions, addons, drinks, menuItems, showRepeatNotice],
  );

  const handleSetOnlinePause = useCallback(
    async (opts: { minutes?: number | null; indefinite?: boolean; active?: boolean; reason?: string }) => {
      const res =
        opts.active === false
          ? await apiClient.clearOnlinePause()
          : await apiClient.setOnlinePause(opts);
      setSettings(res.settings);
    },
    [],
  );

  const handleAcknowledgeReadyOrder = useCallback((orderId: number) => {
    setAcknowledgedReadyIds((prev) => {
      if (prev.includes(orderId)) return prev;
      const next = [...prev, orderId];
      try {
        window.sessionStorage.setItem('lyubo_ack_ready_orders', JSON.stringify(next));
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  }, []);

  const handleAdminPasscodeLogin = async (passcode: string) => {
    void unlockKitchenAudio().then((ok) => {
      if (ok) setAudioUnlocked(true);
    });
    const res = await apiClient.adminLogin(passcode);
    haptic.success();
    setAuthUser(res.user);
    setSessionToken(res.token);
    await refreshKitchenOrders();
    setActiveView('kitchen');
  };

  const handleFakeTestOrder = async () => {
    await unlockKitchenAudio().then((ok) => {
      if (ok) setAudioUnlocked(true);
    });
    const res = await apiClient.createFakeTestOrder();
    setKitchenOrders((prev) =>
      prev.some((o) => o.id === res.order.id) ? prev : [res.order, ...prev],
    );
    notifyIncomingOnlineOrder(res.order);
    setOrdersRefreshKey((k) => k + 1);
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

  if (isInitializing || isUpdatingVersion) {
    return (
      <div className={outerShellClass}>
        <div className={`${frameClass} items-center justify-center px-6 py-16 text-center`}>
          <Loader2 className="h-8 w-8 animate-spin text-[#E5A93C]" aria-hidden="true" />
          <p className="mt-4 text-[14px] font-semibold text-[#F7F2EA]">
            {isUpdatingVersion ? 'Обновляем приложение…' : 'Загружаем актуальное меню…'}
          </p>
          <p className="mt-1.5 text-[11px] text-[#70675D] tabular-nums">{APP_VERSION}</p>
        </div>
      </div>
    );
  }

  const activeMyOrdersCount = myOrders.filter(
    (o) => o.status === 'pending' || o.status === 'preparing' || o.status === 'ready',
  ).length;
  const readyMyOrders = myOrders.filter((o) => o.status === 'ready');
  const pendingReadyPopupOrder =
    readyMyOrders.find((o) => !acknowledgedReadyIds.includes(o.id)) || null;
  const pinnedReadyOrder =
    pendingReadyPopupOrder === null && readyMyOrders.length > 0 ? readyMyOrders[0] : null;

  return (
    <div className={outerShellClass}>
      <SnowfallOverlay />
      <div className={frameClass}>
        <Header
          cartItemsCount={meta.totalItemsCount}
          myOrdersCount={myOrders.length}
          activeOrdersCount={activeMyOrdersCount}
          role={role}
          authUser={authUser}
          activeView={activeView}
          schedule={schedule}
          onSelectView={setActiveView}
          onOpenAbout={() => setIsAboutOpen(true)}
          onOpenCart={() => setIsCartOpen(true)}
          onOpenMyOrders={() => setIsMyOrdersOpen(true)}
          onOpenAuth={() => {
            pendingCartAfterAuthRef.current = false;
            setIsAuthModalOpen(true);
          }}
          onLogout={() => void handleLogout()}
        />

        {pinnedReadyOrder && activeView === 'storefront' ? (
          <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-2xl border border-emerald-500/50 bg-emerald-500/18 px-3.5 py-2.5 text-[12.5px] font-bold text-emerald-200">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Заказ #{pinnedReadyOrder.orderNumber} готов к выдаче! Забирайте на окне.</span>
            </span>
            <button
              type="button"
              onClick={() => setIsMyOrdersOpen(true)}
              className="shrink-0 cursor-pointer rounded-lg bg-emerald-500/25 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-emerald-500/40"
            >
              Подробнее
            </button>
          </div>
        ) : null}

        {repeatToast ? (
          <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-2xl border border-[#E5A93C]/50 bg-[#E5A93C]/15 px-3.5 py-2.5 text-[12.5px] font-semibold text-[#F7F2EA]">
            <span>{repeatToast}</span>
            <button
              type="button"
              onClick={() => setRepeatToast(null)}
              className="shrink-0 cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-bold text-[#E5A93C] hover:bg-white/10"
            >
              Ок
            </button>
          </div>
        ) : null}

        {activeView === 'storefront' ? (
          <>
            <main className="flex-1 pb-6">
              {authUser?.isBlocked ? (
                <div className="mx-4 mt-3 flex items-start gap-2.5 rounded-2xl border border-[#C8232C]/60 bg-[#C8232C]/15 px-3.5 py-2.5 text-[12.5px] text-[#FFB2B6]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF7A80]" aria-hidden="true" />
                  <span>
                    Ваш аккаунт заблокирован для оформления заказов
                    {authUser.blockedReason ? ` (${authUser.blockedReason})` : ''}
                  </span>
                </div>
              ) : activePauseCheck.paused ? (
                <div className="mx-4 mt-3 flex items-start gap-2.5 rounded-2xl border border-[#C8232C]/60 bg-[#C8232C]/18 px-3.5 py-2.5 text-[12.5px] font-semibold text-[#FFB2B6]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF7A80]" aria-hidden="true" />
                  <span>{activePauseCheck.bannerText}</span>
                </div>
              ) : schedule && !schedule.isAcceptingOnlineOrders ? (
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
                onRequestQuickAdd={handleRequestQuickAdd}
              />
            </main>

            <footer
              className={
                meta.totalItemsCount > 0
                  ? 'border-t border-white/[0.06] px-4 pt-4 pb-24 text-center text-[12px] text-[#9B9184]'
                  : 'border-t border-white/[0.06] px-4 py-4 text-center text-[12px] text-[#9B9184]'
              }
            >
              <div>{scheduleDisplay.footerHoursText}</div>
              <div className="mt-1 text-[#B9B0A4]">{SPOT_ADDRESS.short}</div>
              {backendOnline && role === 'guest' ? (
                <button
                  type="button"
                  onClick={() => setIsStaffLoginOpen(true)}
                  className="mt-2.5 inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#70675D] hover:bg-white/[0.04] hover:text-[#B9B0A4]"
                >
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Вход для владельца</span>
                </button>
              ) : null}
              <div className="mt-2 text-[10px] text-[#70675D]/65 tabular-nums">{APP_VERSION}</div>
              <DeveloperFooterCredit />
            </footer>

            <StickyCartBar
              totalItemsCount={meta.totalItemsCount}
              totalPriceRub={meta.totalPriceRub}
              onOpenCart={() => {
                if (authUser && (authUser.platform === 'telegram' || authUser.platform === 'max')) {
                  setIsCartOpen(true);
                } else {
                  handleOpenAuthForCheckout();
                }
              }}
            />
          </>
        ) : activeView === 'kitchen' && (role === 'cook' || role === 'admin') ? (
          <main className="flex-1 pb-10">
            <Suspense
              fallback={
                <div className="p-8 text-center text-[13px] text-[#9B9184]">
                  Загружаем экран кухни...
                </div>
              }
            >
              <KitchenView
                role={role}
                stockRefreshKey={inventoryRefreshKey}
                recipesRefreshKey={catalogRefreshKey}
                orders={kitchenOrders}
                waitMinutes={waitMinutes}
                settings={settings}
                overdueOrderIds={overdueOrderIds}
                menuItems={menuItems}
                addons={addons}
                drinks={drinks}
                wsConnected={wsConnected}
                incomingFlashActive={incomingFlashActive}
                audioEnabled={audioEnabled}
                audioUnlocked={audioUnlocked}
                flashBannerText={flashBannerText}
                onToggleAudio={handleToggleAudio}
                onTestAudio={async () => {
                  const ok = await unlockKitchenAudio();
                  if (ok) setAudioUnlocked(true);
                  const played = await playKitchenOrderChime();
                  if (played) setAudioUnlocked(true);
                }}
                onChangeWaitTime={async (minutes) => {
                  const res = await apiClient.setWaitTime(minutes);
                  setSettings((prev) => (prev ? { ...prev, waitMinutes: res.waitMinutes } : prev));
                  onDefaultWaitChanged(res.waitMinutes);
                }}
                onSetOnlinePause={handleSetOnlinePause}
                onToggleStopList={async (kind, id, inStopList) => {
                  await apiClient.toggleStopList(kind, id, inStopList);
                  await refreshBootstrap();
                }}
                onCreateWindowOrder={async (payload) => {
                  const res = await apiClient.createWindowOrder(payload);
                  setKitchenOrders((prev) =>
                    prev.some((o) => o.id === res.order.id) ? prev : [res.order, ...prev],
                  );
                  setOrdersRefreshKey((k) => k + 1);
                }}
                onAcceptOrder={async (id) => {
                  const res = await apiClient.acceptOrder(id);
                  setKitchenOrders((prev) => prev.map((o) => (o.id === id ? res.order : o)));
                  setOrdersRefreshKey((k) => k + 1);
                }}
                onDelayOrder={async (id) => {
                  const res = await apiClient.delayOrder(id, 15);
                  setKitchenOrders((prev) => prev.map((o) => (o.id === id ? res.order : o)));
                  setOrdersRefreshKey((k) => k + 1);
                }}
                onReadyOrder={async (id) => {
                  const res = await apiClient.readyOrder(id);
                  setKitchenOrders((prev) => prev.map((o) => (o.id === id ? res.order : o)));
                  setOrdersRefreshKey((k) => k + 1);
                  setInventoryRefreshKey((k) => k + 1);
                }}
                onIssueOrder={async (id) => {
                  await apiClient.issueOrder(id);
                  setKitchenOrders((prev) => prev.filter((o) => o.id !== id));
                  setOrdersRefreshKey((k) => k + 1);
                }}
                onCancelOrder={async (id, stockAction, cancelReason) => {
                  await apiClient.cancelOrder(id, stockAction, cancelReason);
                  setKitchenOrders((prev) => prev.filter((o) => o.id !== id));
                  setOrdersRefreshKey((k) => k + 1);
                  setInventoryRefreshKey((k) => k + 1);
                }}
              />
            </Suspense>
          </main>
        ) : activeView === 'admin' && role === 'admin' ? (
          <main className="flex-1 pb-10">
            <Suspense
              fallback={
                <div className="p-8 text-center text-[13px] text-[#9B9184]">
                  Загружаем админ-панель...
                </div>
              }
            >
              <AdminView
                ordersRefreshKey={ordersRefreshKey}
                inventoryRefreshKey={inventoryRefreshKey}
                catalogRefreshKey={catalogRefreshKey}
                settings={settings}
                isEnvSuperAdmin={Boolean(authUser?.isEnvSuperAdmin)}
                onSetOnlinePause={handleSetOnlinePause}
                onSettingsUpdated={(nextSettings) => {
                  setSettings(nextSettings);
                  onDefaultWaitChanged(nextSettings.waitMinutes);
                }}
                onCreateFakeTestOrder={handleFakeTestOrder}
                onCatalogChanged={async () => {
                  await refreshBootstrap();
                }}
              />
            </Suspense>
          </main>
        ) : null}

        {isStaffWorkspace ? (
          <footer className="px-4 py-3 text-center text-[10px] text-[#70675D]/65 tabular-nums">
            <div>{APP_VERSION}</div>
            <DeveloperFooterCredit />
          </footer>
        ) : null}

        <Suspense fallback={null}>
          <AboutSpotModal
            isOpen={isAboutOpen}
            schedule={schedule}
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

          <CartSheet
            isOpen={isCartOpen}
            drinksCatalog={drinks}
            platform={platform}
            schedule={schedule}
            settings={settings}
            authUser={authUser}
            onSubmitOrder={handleSubmitCustomerOrder}
            onRequireAuth={() => handleOpenAuthForCheckout()}
            onLogout={() => void handleLogout()}
            onClose={closeCart}
            onBrowseMenu={scrollToMenu}
          />

          <MyOrdersModal
            isOpen={isMyOrdersOpen}
            orders={myOrders}
            onRepeatOrder={handleRepeatOrder}
            onClose={closeMyOrders}
          />

          <StaffLoginModal
            isOpen={isStaffLoginOpen}
            onLogin={handleAdminPasscodeLogin}
            onClose={closeStaffLogin}
          />

          <AuthModal
            isOpen={isAuthModalOpen}
            defaultPlatform={platform === 'max' ? 'max' : 'telegram'}
            botLinks={botLinks}
            infoNotice={authModalNotice}
            onSuccess={handleAuthCodeSuccess}
            onClose={closeAuthModal}
          />
        </Suspense>

        <AddConfirmDialog
          pending={pendingAddition}
          onCancel={cancelPending}
          onConfirm={handleConfirmAddition}
        />

        <OrderSuccessView
          order={state.submittedOrder}
          onReset={actions.resetSubmittedOrder}
        />

        <OrderReadyPopup
          order={activeView === 'storefront' ? pendingReadyPopupOrder : null}
          onAcknowledge={handleAcknowledgeReadyOrder}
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
