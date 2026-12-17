import type {
  AddonItem,
  AddonRecipeRow,
  AuthUser,
  BackendOrder,
  DrinkItem,
  EveningReport,
  IngredientStock,
  KitchenRecipesResponse,
  KitchenStockSummary,
  MenuRecipeRow,
  ReadyTimeMinutes,
  ShawarmaItem,
  ShopSchedule,
  ShopSettings,
  StaffMember,
} from '../types/menu';
import type { PlatformAuthPayload } from '../utils/platformBridge';

const TOKEN_STORAGE_KEY = 'lyubo_session_token';
const API_OVERRIDE_KEY = 'lyubo_api_override';

export function resolveApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const queryApi = new URLSearchParams(window.location.search).get('api');
    if (queryApi === 'reset' || queryApi === 'none') {
      try {
        window.sessionStorage.removeItem(API_OVERRIDE_KEY);
      } catch {
        // Ignore storage errors
      }
    } else if (queryApi && /^https?:\/\//i.test(queryApi)) {
      const normalized = queryApi.replace(/\/+$/, '');
      try {
        window.sessionStorage.setItem(API_OVERRIDE_KEY, normalized);
      } catch {
        // Ignore storage errors
      }
      return normalized;
    }

    try {
      const saved = window.sessionStorage.getItem(API_OVERRIDE_KEY);
      if (saved) return saved.replace(/\/+$/, '');
    } catch {
      // Ignore storage errors
    }
  }
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  return envUrl ? envUrl.replace(/\/+$/, '') : '';
}

export function getStoredSessionToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredSessionToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted WebViews
  }
}

const RETRYABLE_HTTP_STATUSES = new Set([408, 502, 503, 504]);

function isIdempotentRequest(path: string, method?: string): boolean {
  const normalizedMethod = (method || 'GET').toUpperCase();
  return normalizedMethod === 'GET' || path === '/api/auth/session';
}

async function waitMs(ms: number): Promise<void> {
  await new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

class HttpStatusError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'HttpStatusError';
  }
}

async function apiRequest<T>(path: string, options: RequestInit = {}, timeoutMs = 10000): Promise<T> {
  const base = resolveApiBaseUrl();
  const token = getStoredSessionToken();
  const canRetry = isIdempotentRequest(path, options.method) && !options.signal;
  const maxAttempts = canRetry ? 3 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(
      () => controller.abort(new Error('Превышено время ожидания ответа от сервера')),
      timeoutMs,
    );

    try {
      const res = await fetch(`${base}${path}`, {
        cache: 'no-store',
        ...options,
        signal: options.signal || controller.signal,
        headers: {
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(base.includes('.loca.lt') ? { 'bypass-tunnel-reminder': 'true' } : {}),
          ...(options.headers || {}),
        },
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (canRetry && RETRYABLE_HTTP_STATUSES.has(res.status) && attempt + 1 < maxAttempts) {
          await waitMs(350 * (attempt + 1));
          continue;
        }
        throw new HttpStatusError(data?.error || `Ошибка запроса (${res.status})`, res.status);
      }
      return data as T;
    } catch (error) {
      const callerAborted = Boolean(options.signal?.aborted);
      const isHttp = error instanceof HttpStatusError;
      if (canRetry && !callerAborted && !isHttp && attempt + 1 < maxAttempts) {
        await waitMs(350 * (attempt + 1));
        continue;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error('Превышено время ожидания ответа от сервера');
      }
      throw error;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  throw new Error('Не удалось выполнить запрос');
}

export interface BootstrapResponse {
  settings: ShopSettings;
  schedule: ShopSchedule;
  menuItems: ShawarmaItem[];
  addons: AddonItem[];
  drinks: DrinkItem[];
  me: AuthUser | null;
}

export interface VersionResponse {
  version: string;
  buildTimestamp: string;
  serverTime: string;
}

export const apiClient = {
  getAppVersion: () =>
    apiRequest<VersionResponse>(`/api/version?_=${Date.now()}`, {}, 4500),

  bootstrap: () => apiRequest<BootstrapResponse>('/api/bootstrap', {}, 7000),

  authenticatePlatform: async (payload: PlatformAuthPayload) => {
    const data = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/session', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setStoredSessionToken(data.token);
    return data;
  },

  adminLogin: async (passcode: string) => {
    const data = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    setStoredSessionToken(data.token);
    return data;
  },

  getMyOrders: () => apiRequest<{ orders: BackendOrder[] }>('/api/orders/my'),

  createOrder: (body: {
    phone: string;
    fulfillment: 'pickup' | 'dine_in';
    requestedWaitMinutes: ReadyTimeMinutes;
    comment: string;
    items: Array<{
      kind: 'shawarma' | 'drink';
      itemId: string;
      quantity: number;
      addonIds: string[];
      removedIngredients: string[];
    }>;
  }) =>
    apiRequest<{ order: BackendOrder }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getKitchenOrders: (status = 'active') =>
    apiRequest<{ orders: BackendOrder[] }>(`/api/kitchen/orders?status=${encodeURIComponent(status)}`),

  setWaitTime: (waitMinutes: ReadyTimeMinutes) =>
    apiRequest<{ waitMinutes: ReadyTimeMinutes }>('/api/kitchen/wait-time', {
      method: 'PATCH',
      body: JSON.stringify({ waitMinutes }),
    }),

  toggleStopList: (kind: 'menu' | 'addon' | 'drink', id: string, inStopList: boolean) =>
    apiRequest<{ ok: boolean }>('/api/kitchen/stop-list', {
      method: 'PATCH',
      body: JSON.stringify({ kind, id, inStopList }),
    }),

  createWindowOrder: (body: {
    customerName?: string;
    fulfillment: 'pickup' | 'dine_in';
    requestedWaitMinutes: ReadyTimeMinutes;
    comment: string;
    items: Array<{
      kind: 'shawarma' | 'drink';
      itemId: string;
      quantity: number;
      addonIds: string[];
      removedIngredients: string[];
    }>;
  }) =>
    apiRequest<{ order: BackendOrder }>('/api/kitchen/orders/window', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  acceptOrder: (orderId: number) =>
    apiRequest<{ order: BackendOrder }>(`/api/kitchen/orders/${orderId}/accept`, { method: 'POST' }),

  delayOrder: (orderId: number, extraMinutes = 15) =>
    apiRequest<{ order: BackendOrder }>(`/api/kitchen/orders/${orderId}/delay`, {
      method: 'POST',
      body: JSON.stringify({ extraMinutes }),
    }),

  readyOrder: (orderId: number) =>
    apiRequest<{ order: BackendOrder; inventoryDeductedNow: boolean }>(
      `/api/kitchen/orders/${orderId}/ready`,
      { method: 'POST' },
    ),

  cancelOrder: (orderId: number) =>
    apiRequest<{ order: BackendOrder }>(`/api/kitchen/orders/${orderId}/cancel`, { method: 'POST' }),

  getKitchenStock: () => apiRequest<KitchenStockSummary>('/api/kitchen/stock'),

  getKitchenRecipes: () => apiRequest<KitchenRecipesResponse>('/api/kitchen/recipes'),

  cookRestockIngredient: (body: {
    ingredientId: string;
    amount: number;
    unit: 'g' | 'kg' | 'pcs';
    mode: 'set_morning' | 'add';
    note?: string;
  }) =>
    apiRequest<{ ingredient: IngredientStock }>('/api/kitchen/stock/restock', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  createFakeTestOrder: () =>
    apiRequest<{ order: BackendOrder }>('/api/admin/test-order', { method: 'POST' }),

  getAdminOrders: (params: { status?: string; source?: string; dateFrom?: string; dateTo?: string }) => {
    const query = new URLSearchParams();
    if (params.status) query.set('status', params.status);
    if (params.source) query.set('source', params.source);
    if (params.dateFrom) query.set('dateFrom', params.dateFrom);
    if (params.dateTo) query.set('dateTo', params.dateTo);
    return apiRequest<{ orders: BackendOrder[] }>(`/api/admin/orders?${query.toString()}`);
  },

  getEveningReport: (dateFrom?: string, dateTo?: string) => {
    const query = new URLSearchParams();
    if (dateFrom) query.set('dateFrom', dateFrom);
    if (dateTo) query.set('dateTo', dateTo);
    return apiRequest<EveningReport>(`/api/admin/inventory/report?${query.toString()}`);
  },

  restockIngredient: (body: {
    ingredientId: string;
    amount: number;
    unit: 'g' | 'kg' | 'pcs';
    mode: 'set_morning' | 'add';
    note?: string;
  }) =>
    apiRequest<{ ingredient: IngredientStock }>('/api/admin/inventory/restock', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  batchOpenShift: (entries: Array<{ ingredientId: string; amount: number; unit: 'g' | 'kg' | 'pcs' }>) =>
    apiRequest<{ ingredients: IngredientStock[] }>('/api/admin/inventory/open-shift', {
      method: 'POST',
      body: JSON.stringify({ entries }),
    }),

  writeOffIngredient: (body: {
    ingredientId: string;
    amount: number;
    unit: 'g' | 'kg' | 'pcs';
    reason: string;
  }) =>
    apiRequest<{ ingredient: IngredientStock }>('/api/admin/inventory/write-off', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateIngredientThreshold: (ingredientId: string, body: { warningGrams: number; targetGrams?: number }) =>
    apiRequest<{ ingredient: IngredientStock }>(`/api/admin/inventory/${encodeURIComponent(ingredientId)}/threshold`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  reconcileClosingStock: (actuals: Array<{ ingredientId: string; actualAmount: string | number; unit: 'g' | 'kg' | 'pcs' }>) =>
    apiRequest<EveningReport>('/api/admin/inventory/reconcile', {
      method: 'POST',
      body: JSON.stringify({ actuals }),
    }),

  setCookCanEditStock: (cookCanEditStock: boolean) =>
    apiRequest<{ cookCanEditStock: boolean }>('/api/admin/settings/cook-stock', {
      method: 'PATCH',
      body: JSON.stringify({ cookCanEditStock }),
    }),

  sendTelegramShiftReport: (dateFrom?: string, dateTo?: string) =>
    apiRequest<{ ok: boolean; sentCount: number; summaryText: string }>('/api/admin/inventory/send-telegram-report', {
      method: 'POST',
      body: JSON.stringify({ dateFrom, dateTo }),
    }),

  getAdminCatalog: () =>
    apiRequest<{
      menuItems: ShawarmaItem[];
      addons: AddonItem[];
      drinks: DrinkItem[];
      ingredients: IngredientStock[];
      menuRecipes: MenuRecipeRow[];
      addonRecipes: AddonRecipeRow[];
    }>('/api/admin/catalog'),

  saveMenuItem: (item: Partial<ShawarmaItem> & { id?: string }) =>
    item.id
      ? apiRequest<{ item: ShawarmaItem }>(`/api/admin/menu-items/${item.id}`, {
          method: 'PUT',
          body: JSON.stringify(item),
        })
      : apiRequest<{ item: ShawarmaItem }>('/api/admin/menu-items', {
          method: 'POST',
          body: JSON.stringify(item),
        }),

  deleteMenuItem: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/admin/menu-items/${id}`, { method: 'DELETE' }),

  saveAddon: (addon: AddonItem) =>
    apiRequest<{ addon: AddonItem }>(`/api/admin/addons/${addon.id}`, {
      method: 'PUT',
      body: JSON.stringify(addon),
    }),

  saveDrink: (drink: DrinkItem) =>
    apiRequest<{ drink: DrinkItem }>(`/api/admin/drinks/${drink.id}`, {
      method: 'PUT',
      body: JSON.stringify(drink),
    }),

  saveMenuRecipe: (menuItemId: string, rows: Array<{ ingredientId: string; grams: number; exclusionLabel: string | null }>) =>
    apiRequest<{ ok: boolean; item?: ShawarmaItem }>(`/api/admin/recipes/menu/${menuItemId}`, {
      method: 'PUT',
      body: JSON.stringify({ rows }),
    }),

  saveAddonRecipe: (addonId: string, rows: Array<{ ingredientId: string; grams: number }>) =>
    apiRequest<{ ok: boolean }>(`/api/admin/recipes/addon/${addonId}`, {
      method: 'PUT',
      body: JSON.stringify({ rows }),
    }),

  getStaff: () => apiRequest<{ staff: StaffMember[] }>('/api/admin/staff'),

  saveStaff: (member: { platform: 'telegram' | 'max'; platformUserId: string; firstName: string; role: 'cook' | 'admin' }) =>
    apiRequest<{ member: StaffMember }>('/api/admin/staff', {
      method: 'POST',
      body: JSON.stringify(member),
    }),

  revokeStaff: (platform: string, platformUserId: string) =>
    apiRequest<{ ok: boolean }>(`/api/admin/staff/${encodeURIComponent(platform)}/${encodeURIComponent(platformUserId)}`, {
      method: 'DELETE',
    }),
};
