import type {
  AddonItem,
  AddonRecipeRow,
  AuthChallengeResponse,
  AuthUser,
  BackendOrder,
  BlackBoxStatusResponse,
  BotLinks,
  CustomerProfileRow,
  DrinkItem,
  EveningReport,
  IngredientStock,
  KitchenRecipesResponse,
  KitchenStockSummary,
  MenuRecipeRow,
  PaymentMethod,
  ReadyTimeMinutes,
  ShawarmaItem,
  ShiftStatusResponse,
  ShopSchedule,
  ShopSettings,
  StaffLinkCodeResponse,
  StaffMember,
} from '../types/menu';
import type { PlatformAuthPayload } from '../utils/platformBridge';

const TOKEN_STORAGE_KEY = 'lyubo_session_token';
const API_OVERRIDE_KEY = 'lyubo_api_override';

function isStaleTunnelOverride(url: string, hostname: string): boolean {
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  return (hostname.endsWith('.amvera.tech') || Boolean(envUrl)) && /\.(loca\.lt|trycloudflare\.com)(:\d+)?$/i.test(url);
}

function clearStoredApiOverride(): void {
  try {
    window.sessionStorage.removeItem(API_OVERRIDE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function resolveApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const pageOrigin =
      window.location?.origin && window.location.origin !== 'null' ? window.location.origin : '';
    const hostname = window.location?.hostname || '';
    const queryApi = new URLSearchParams(window.location.search).get('api');

    if (queryApi === 'reset' || queryApi === 'none') {
      clearStoredApiOverride();
    } else if (queryApi && /^https?:\/\//i.test(queryApi)) {
      const normalized = queryApi.replace(/\/+$/, '');
      if (isStaleTunnelOverride(normalized, hostname)) {
        clearStoredApiOverride();
      } else if (pageOrigin && normalized === pageOrigin) {
        // Redundant ?api= pointing to own origin -> use clean same-origin relative /api calls
        clearStoredApiOverride();
        return '';
      } else {
        try {
          window.sessionStorage.setItem(API_OVERRIDE_KEY, normalized);
        } catch {
          // Ignore storage errors
        }
        return normalized;
      }
    }

    try {
      const saved = window.sessionStorage.getItem(API_OVERRIDE_KEY);
      if (saved) {
        const cleanSaved = saved.replace(/\/+$/, '');
        // Never allow stale dead localtunnel/trycloudflare overrides in sessionStorage to break production host or VITE_API_URL build
        if (isStaleTunnelOverride(cleanSaved, hostname)) {
          clearStoredApiOverride();
        } else if (pageOrigin && cleanSaved === pageOrigin) {
          clearStoredApiOverride();
          return '';
        } else {
          return cleanSaved;
        }
      }
    } catch {
      // Ignore storage errors
    }
  }
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  if (!envUrl) return '';
  const cleanEnv = envUrl.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    if (cleanEnv === window.location.origin) return '';
  }
  return cleanEnv;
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

function isIdempotentRequest(path: string, method?: string, body?: BodyInit | null): boolean {
  const normalizedMethod = (method || 'GET').toUpperCase();
  if (normalizedMethod === 'GET' || path === '/api/auth/session') {
    return true;
  }
  if (
    normalizedMethod === 'POST' &&
    (path === '/api/orders' || path === '/api/kitchen/orders/window') &&
    typeof body === 'string' &&
    body.includes('"idempotencyKey"')
  ) {
    try {
      const parsed = JSON.parse(body) as { idempotencyKey?: unknown };
      return typeof parsed.idempotencyKey === 'string' && parsed.idempotencyKey.trim().length > 0;
    } catch {
      return false;
    }
  }
  return false;
}

async function waitMs(ms: number): Promise<void> {
  await new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

export type ApiErrorKind = 'network' | 'timeout' | 'auth' | 'validation' | 'conflict' | 'server' | 'http';

export class ApiClientError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly retryable: boolean;
  readonly path?: string;
  readonly data?: Record<string, unknown>;

  constructor(
    message: string,
    opts: {
      kind: ApiErrorKind;
      status: number;
      retryable?: boolean;
      path?: string;
      data?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.kind = opts.kind;
    this.status = opts.status;
    this.retryable = Boolean(opts.retryable);
    this.path = opts.path;
    this.data = opts.data;
  }
}

export class HttpStatusError extends ApiClientError {
  constructor(
    message: string,
    status: number,
    data?: Record<string, unknown>,
    path?: string,
  ) {
    const kind: ApiErrorKind =
      status === 401 || status === 403
        ? 'auth'
        : status === 409 || status === 423 || status === 429
          ? 'conflict'
          : status >= 500
            ? 'server'
            : status === 400 || status === 422
              ? 'validation'
              : 'http';
    super(message, {
      kind,
      status,
      retryable: status === 408 || status >= 500,
      path,
      data,
    });
    this.name = 'HttpStatusError';
  }
}

export function classifyApiError(error: unknown): {
  kind: ApiErrorKind;
  status: number;
  message: string;
} {
  if (error instanceof ApiClientError) {
    return { kind: error.kind, status: error.status, message: error.message };
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError' || /таймаут|времени ожидания/i.test(error.message)) {
      return { kind: 'timeout', status: 0, message: error.message };
    }
    if (error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(error.message)) {
      return {
        kind: 'network',
        status: 0,
        message: 'Нет соединения с сервером (сбой сети или CORS)',
      };
    }
    return { kind: 'http', status: 0, message: error.message };
  }
  return { kind: 'http', status: 0, message: 'Неизвестная ошибка запроса' };
}

function logSanitizedApiFailure(details: {
  method: string;
  path: string;
  kind: ApiErrorKind;
  status: number;
  message: string;
}) {
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(`[api] ${details.method} ${details.path} failed (${details.kind} ${details.status}): ${details.message}`);
  }
}

function formatFallbackHttpMessage(status: number, rawText: string, path: string): string {
  const cleanSnippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (status === 404 && path.startsWith('/api')) {
    return 'Маршрут API не найден (404) — проверьте адрес сервера в настройках мини-приложения';
  }
  if (status === 502 || status === 503 || status === 504) {
    return `Сервер временно недоступен (${status})`;
  }
  if (status >= 500) {
    return `Внутренняя ошибка сервера (${status})${cleanSnippet ? `: ${cleanSnippet}` : ''}`;
  }
  return `Ошибка запроса (${status})${cleanSnippet ? `: ${cleanSnippet}` : ''}`;
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  timeoutMs = 8000,
  retryLimit = 3,
): Promise<T> {
  const base = resolveApiBaseUrl();
  let targetHostLabel = '';
  let targetOrigin = '';
  if (base) {
    try {
      const parsedBase = new URL(base);
      targetHostLabel = parsedBase.host;
      targetOrigin = parsedBase.origin;
    } catch {
      targetHostLabel = base.slice(0, 60);
    }
  }
  const token = getStoredSessionToken();
  const method = (options.method || 'GET').toUpperCase();
  const canRetry = isIdempotentRequest(path, method, options.body) && !options.signal;
  const maxAttempts = canRetry ? Math.max(1, retryLimit) : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('Сервер не ответил вовремя (превышено время ожидания)'));
    }, timeoutMs);

    try {
      const res = await fetch(`${base}${path}`, {
        cache: 'no-store',
        mode: 'cors',
        credentials: 'include',
        ...options,
        signal: options.signal || controller.signal,
        headers: {
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(base.includes('.loca.lt') ? { 'bypass-tunnel-reminder': 'true' } : {}),
          ...(options.headers || {}),
        },
      });

      const rawText = await res.text();
      let data: Record<string, unknown> = {};
      let invalidJson = false;
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          data = {};
          invalidJson = true;
        }
      }

      if (!res.ok) {
        if (canRetry && RETRYABLE_HTTP_STATUSES.has(res.status) && attempt + 1 < maxAttempts) {
          await waitMs(150 * (attempt + 1));
          continue;
        }
        const serverErr = typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : formatFallbackHttpMessage(res.status, rawText, path);
        const httpErr = new HttpStatusError(serverErr, res.status, data, path);
        logSanitizedApiFailure({
          method,
          path,
          kind: httpErr.kind,
          status: res.status,
          message: serverErr,
        });
        throw httpErr;
      }
      if (invalidJson && rawText.trim().length > 0) {
        const badPayloadErr = new HttpStatusError(
          `Сервер${targetHostLabel ? ` (${targetHostLabel})` : ''} вернул не-JSON ответ — проверьте адрес API или VPN`,
          502,
          data,
          path,
        );
        logSanitizedApiFailure({
          method,
          path,
          kind: badPayloadErr.kind,
          status: badPayloadErr.status,
          message: badPayloadErr.message,
        });
        throw badPayloadErr;
      }
      return data as T;
    } catch (error) {
      const callerAborted = Boolean(options.signal?.aborted);
      const isHttp = error instanceof HttpStatusError;
      if (canRetry && !callerAborted && !isHttp && attempt + 1 < maxAttempts) {
        await waitMs(150 * (attempt + 1));
        continue;
      }

      if (isHttp) {
        throw error;
      }

      if (timedOut || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
        const timeoutErr = new ApiClientError('Сервер не ответил вовремя (превышено время ожидания)', {
          kind: 'timeout',
          status: 0,
          retryable: true,
          path,
        });
        logSanitizedApiFailure({
          method,
          path,
          kind: timeoutErr.kind,
          status: 0,
          message: timeoutErr.message,
        });
        throw timeoutErr;
      }

      if (error instanceof ApiClientError) {
        throw error;
      }

      const pageOrigin =
        typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
          ? window.location.origin
          : '';
      const isCrossOrigin = Boolean(
        base && (!pageOrigin || (targetOrigin ? targetOrigin !== pageOrigin : !base.startsWith(pageOrigin))),
      );
      const netErr = new ApiClientError(
        isCrossOrigin
          ? `Нет соединения с сервером${targetHostLabel ? ` (${targetHostLabel})` : ''} — ошибка сети, VPN или CORS-политика`
          : `Нет соединения с сервером${targetHostLabel ? ` (${targetHostLabel})` : ''} — проверьте интернет/VPN и попробуйте ещё раз`,
        {
          kind: 'network',
          status: 0,
          retryable: true,
          path,
        },
      );
      logSanitizedApiFailure({
        method,
        path,
        kind: netErr.kind,
        status: 0,
        message: error instanceof Error ? error.message : String(error),
      });
      throw netErr;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  throw new ApiClientError('Не удалось выполнить запрос к серверу', {
    kind: 'network',
    status: 0,
    retryable: true,
    path,
  });
}

export interface BootstrapResponse {
  settings: ShopSettings;
  schedule: ShopSchedule;
  menuItems: ShawarmaItem[];
  addons: AddonItem[];
  drinks: DrinkItem[];
  me: AuthUser | null;
  botLinks?: BotLinks;
  version?: string;
  buildTimestamp?: string;
}

export interface VersionResponse {
  version: string;
  buildTimestamp: string;
  serverTime: string;
}

export const apiClient = {
  getAppVersion: () =>
    apiRequest<VersionResponse>(`/api/version?_=${Date.now()}`, {}, 4000),

  bootstrap: () => apiRequest<BootstrapResponse>('/api/bootstrap', {}, 4000, 2),

  authenticatePlatform: async (payload: PlatformAuthPayload) => {
    const data = await apiRequest<{ token: string; user: AuthUser }>(
      '/api/auth/session',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      4000,
      2,
    );
    setStoredSessionToken(data.token);
    return data;
  },

  createAuthChallenge: (platform?: 'telegram' | 'max') =>
    apiRequest<AuthChallengeResponse>('/api/auth/challenge', {
      method: 'POST',
      body: JSON.stringify({ ...(platform ? { platform } : {}) }),
    }),

  verifyAuthCode: async (payload: {
    platform: 'telegram' | 'max';
    code: string;
    challengeId?: string;
  }) => {
    const data = await apiRequest<{ token: string; user: AuthUser }>(
      '/api/auth/code/verify',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      6000,
      1,
    );
    setStoredSessionToken(data.token);
    return data;
  },

  logoutSession: async () => {
    try {
      await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, 4000, 1);
    } finally {
      setStoredSessionToken('');
    }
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
    customerName?: string;
    phone: string;
    fulfillment: 'pickup' | 'dine_in';
    paymentMethod?: PaymentMethod;
    requestedWaitMinutes: ReadyTimeMinutes;
    comment: string;
    idempotencyKey?: string;
    items: Array<{
      kind: 'shawarma' | 'drink';
      itemId: string;
      quantity: number;
      addonIds: string[];
      removedIngredients: string[];
    }>;
  }) =>
    apiRequest<{ order: BackendOrder; deduplicated?: boolean }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  reportClientError: (payload: {
    message: string;
    source?: string;
    stack?: string;
    version?: string;
    platform?: string;
  }) => {
    const base = resolveApiBaseUrl();
    void fetch(`${base}/api/client-error`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => undefined);
  },

  getKitchenOrders: (status = 'kds') =>
    apiRequest<{ orders: BackendOrder[] }>(`/api/kitchen/orders?status=${encodeURIComponent(status)}`),

  setWaitTime: (waitMinutes: ReadyTimeMinutes) =>
    apiRequest<{ waitMinutes: ReadyTimeMinutes }>('/api/kitchen/wait-time', {
      method: 'PATCH',
      body: JSON.stringify({ waitMinutes }),
    }),

  setOnlinePause: (body: {
    minutes?: number | null;
    indefinite?: boolean;
    active?: boolean;
    reason?: string;
  }) =>
    apiRequest<{ settings: ShopSettings }>('/api/kitchen/online-pause', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  clearOnlinePause: () =>
    apiRequest<{ settings: ShopSettings }>('/api/kitchen/online-pause', {
      method: 'DELETE',
    }),

  setLargeOrderThreshold: (thresholdRub: number) =>
    apiRequest<{ largeOrderThresholdRub: number; settings: ShopSettings }>(
      '/api/admin/settings/large-order-threshold',
      {
        method: 'PATCH',
        body: JSON.stringify({ thresholdRub }),
      },
    ),

  getAdminCustomers: (params: { search?: string; blockedOnly?: boolean } = {}) => {
    const query = new URLSearchParams();
    if (params.search) query.set('search', params.search);
    if (params.blockedOnly) query.set('blockedOnly', 'true');
    return apiRequest<{ customers: CustomerProfileRow[] }>(`/api/admin/customers?${query.toString()}`);
  },

  setCustomerBlocked: (
    platform: string,
    platformUserId: string,
    body: { blocked: boolean; reason?: string },
  ) =>
    apiRequest<{ user: AuthUser }>(
      `/api/admin/customers/${encodeURIComponent(platform)}/${encodeURIComponent(platformUserId)}/block`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    ),

  toggleStopList: (kind: 'menu' | 'addon' | 'drink', id: string, inStopList: boolean) =>
    apiRequest<{ ok: boolean }>('/api/kitchen/stop-list', {
      method: 'PATCH',
      body: JSON.stringify({ kind, id, inStopList }),
    }),

  createWindowOrder: (body: {
    customerName?: string;
    fulfillment: 'pickup' | 'dine_in';
    paymentMethod?: PaymentMethod;
    requestedWaitMinutes: ReadyTimeMinutes;
    comment: string;
    idempotencyKey?: string;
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
    apiRequest<{ order: BackendOrder }>(`/api/kitchen/orders/${orderId}/accept`, { method: 'POST' }, 6000),

  delayOrder: (orderId: number, extraMinutes = 15) =>
    apiRequest<{ order: BackendOrder }>(
      `/api/kitchen/orders/${orderId}/delay`,
      {
        method: 'POST',
        body: JSON.stringify({ extraMinutes }),
      },
      6000,
    ),

  readyOrder: (orderId: number, paymentMethod?: PaymentMethod) =>
    apiRequest<{ order: BackendOrder; inventoryDeductedNow: boolean }>(
      `/api/kitchen/orders/${orderId}/ready`,
      { method: 'POST', body: JSON.stringify(paymentMethod ? { paymentMethod } : {}) },
      6000,
    ),

  issueOrder: (orderId: number) =>
    apiRequest<{ order: BackendOrder }>(
      `/api/kitchen/orders/${orderId}/issue`,
      {
        method: 'POST',
      },
      6000,
    ),

  cancelOrder: (orderId: number, stockAction?: 'return' | 'writeoff', cancelReason?: string) =>
    apiRequest<{ order: BackendOrder }>(
      `/api/kitchen/orders/${orderId}/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...(stockAction ? { stockAction } : {}),
          ...(cancelReason?.trim() ? { cancelReason: cancelReason.trim() } : {}),
        }),
      },
      6000,
    ),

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

  getAdminOrders: (params: {
    status?: string;
    source?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }) => {
    const query = new URLSearchParams();
    if (params.status) query.set('status', params.status);
    if (params.source) query.set('source', params.source);
    if (params.dateFrom) query.set('dateFrom', params.dateFrom);
    if (params.dateTo) query.set('dateTo', params.dateTo);
    if (params.search) query.set('search', params.search);
    if (params.limit !== undefined) query.set('limit', String(params.limit));
    if (params.offset !== undefined) query.set('offset', String(params.offset));
    return apiRequest<{ orders: BackendOrder[]; total: number; limit: number; offset: number }>(
      `/api/admin/orders?${query.toString()}`,
    );
  },

  getShiftStatus: () => apiRequest<ShiftStatusResponse>('/api/admin/shifts/status'),

  closeShift: (body: { force?: boolean; note?: string; closeDate?: string } = {}) =>
    apiRequest<{ ok: boolean; shiftDate?: string; warning?: string; unfinishedOrders?: ShiftStatusResponse['unfinishedOrders'] }>(
      '/api/admin/shifts/close',
      { method: 'POST', body: JSON.stringify(body) },
    ),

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

  updateIngredientThreshold: (
    ingredientId: string,
    body: { warningGrams: number; targetGrams?: number; costPriceRubPerKg?: number },
  ) =>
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

  createStaffLinkCode: (body: { role: 'cook' | 'admin'; targetName?: string }) =>
    apiRequest<StaffLinkCodeResponse>('/api/admin/staff/link-code', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getBlackBoxStatus: () => apiRequest<BlackBoxStatusResponse>('/api/admin/blackbox'),

  createManualSnapshot: () =>
    apiRequest<{ ok: boolean; fileName: string; capturedAtLocal: string }>('/api/admin/blackbox/snapshot', {
      method: 'POST',
    }),

  sendBlackBoxToTelegram: () =>
    apiRequest<{ ok: boolean; sentCount: number }>('/api/admin/blackbox/send-telegram', {
      method: 'POST',
    }),

  restoreBlackBoxSnapshot: (body: { fileName?: string; dryRun: boolean; confirm?: string }) =>
    apiRequest<{
      dryRun: boolean;
      fileName: string;
      capturedAtLocal?: string;
      reason?: string;
      preview?: Array<{ id: string; name: string; beforeGrams: number; afterGrams: number; deltaGrams: number }>;
      applied?: Array<{ id: string; name: string; beforeGrams: number; afterGrams: number; deltaGrams: number }>;
    }>('/api/admin/blackbox/restore', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  createBackup: () =>
    apiRequest<{ ok: boolean; fileName: string; sizeBytes: number; createdAt: string }>('/api/admin/backups/create', {
      method: 'POST',
    }),

  sendBackupToTelegram: () =>
    apiRequest<{ ok: boolean; sentCount: number; fileName: string }>('/api/admin/backups/send-telegram', {
      method: 'POST',
    }),

  runCleanStart: () =>
    apiRequest<{ ok: boolean; shiftDate: string; backupFileName?: string | null }>('/api/admin/clean-start', {
      method: 'POST',
      body: JSON.stringify({ confirm: 'CLEAN_START' }),
    }),

  downloadAuthorizedFile: async (path: string, fallbackName: string) => {
    const base = resolveApiBaseUrl();
    const token = getStoredSessionToken();
    const res = await fetch(`${base}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Ошибка скачивания (${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fallbackName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};
