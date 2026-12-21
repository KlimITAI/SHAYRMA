import { useRef, useState } from 'react';
import {
  AlertCircle,
  Armchair,
  Clock,
  Coffee,
  CupSoda,
  MapPin,
  MessageSquareText,
  Minus,
  Phone,
  Plus,
  ShoppingBag,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { DRINK_ITEMS, READY_TIME_OPTIONS, SPOT_ADDRESS } from '../data/menu';
import { useModalBehavior } from '../hooks/useModalBehavior';
import { useServerSyncedNow } from '../hooks/useServerSyncedNow';
import { useCart } from '../state/CartContext';
import type { AuthUser, DrinkItem, MiniAppPlatform, ShopSchedule, ShopSettings } from '../types/menu';
import { haptic } from '../utils/haptics';
import {
  calculateItemTotal,
  formatPriceRub,
  isValidPhoneNumber,
  resolveActiveOnlinePause,
} from '../utils/menuLogic';

interface CartSheetProps {
  isOpen: boolean;
  drinksCatalog?: readonly DrinkItem[];
  platform?: MiniAppPlatform;
  schedule?: ShopSchedule | null;
  settings?: ShopSettings | null;
  authUser?: AuthUser | null;
  onSubmitOrder: () => Promise<void>;
  onRequireAuth?: () => void;
  onLogout?: () => void;
  onClose: () => void;
  onBrowseMenu: () => void;
}

export function CartSheet({
  isOpen,
  drinksCatalog = DRINK_ITEMS,
  platform = 'web',
  schedule = null,
  settings = null,
  authUser = null,
  onSubmitOrder,
  onRequireAuth,
  onLogout,
  onClose,
  onBrowseMenu,
}: CartSheetProps) {
  if (!isOpen) return null;
  return (
    <CartSheetBody
      drinksCatalog={drinksCatalog}
      platform={platform}
      schedule={schedule}
      settings={settings}
      authUser={authUser}
      onSubmitOrder={onSubmitOrder}
      onRequireAuth={onRequireAuth}
      onLogout={onLogout}
      onClose={onClose}
      onBrowseMenu={onBrowseMenu}
    />
  );
}

function CartSheetBody({
  drinksCatalog,
  platform,
  schedule,
  settings,
  authUser,
  onSubmitOrder,
  onRequireAuth,
  onLogout,
  onClose,
  onBrowseMenu,
}: {
  drinksCatalog: readonly DrinkItem[];
  platform: MiniAppPlatform;
  schedule: ShopSchedule | null;
  settings: ShopSettings | null;
  authUser: AuthUser | null;
  onSubmitOrder: () => Promise<void>;
  onRequireAuth?: () => void;
  onLogout?: () => void;
  onClose: () => void;
  onBrowseMenu: () => void;
}) {
  const { state, actions, meta } = useCart();
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const nowMs = useServerSyncedNow(
    settings?.serverNow,
    Boolean(settings?.onlinePaused && !settings?.onlinePausedIndefinite),
    5000,
  );
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);

  useModalBehavior({
    isOpen: true,
    onClose,
    initialFocusRef: closeBtnRef,
  });

  const pauseState = resolveActiveOnlinePause(settings, nowMs);

  const getDrinkQty = (drinkId: string) =>
    state.drinkLines.find((line) => line.drink.id === drinkId)?.quantity ?? 0;

  const isVerifiedCustomer = Boolean(
    authUser && (authUser.platform === 'telegram' || authUser.platform === 'max'),
  );
  const effectivePlatform = authUser?.platform || platform;
  const isPhoneRequired = effectivePlatform === 'web';
  const isBlockedProfile = Boolean(authUser?.isBlocked);
  const isAcceptingOnline =
    (schedule ? schedule.isAcceptingOnlineOrders : true) && !pauseState.paused && !isBlockedProfile;
  const blockedMessage = isBlockedProfile
    ? `Ваш аккаунт заблокирован для оформления заказов${authUser?.blockedReason ? ` (${authUser.blockedReason})` : ''}`
    : pauseState.paused
      ? pauseState.bannerText
      : schedule?.blockedReason;
  const displayedDrinks = drinksCatalog;

  const handleConfirm = async () => {
    setSubmitError(null);
    if (!isAcceptingOnline) {
      haptic.error();
      setSubmitError(blockedMessage || 'Онлайн-заказы сейчас закрыты');
      return;
    }

    if (!isVerifiedCustomer && onRequireAuth) {
      haptic.tapLight();
      onRequireAuth();
      return;
    }

    if (isPhoneRequired || state.phone.trim().length > 0) {
      if (!isValidPhoneNumber(state.phone)) {
        haptic.error();
        setPhoneError('Укажите номер телефона для связи (минимум 10 цифр)');
        phoneInputRef.current?.focus();
        return;
      }
    }

    haptic.tapMedium();
    setIsSubmitting(true);
    try {
      await onSubmitOrder();
      haptic.success();
      onClose();
    } catch (error) {
      haptic.error();
      setSubmitError(error instanceof Error ? error.message : 'Не удалось оформить заказ');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/82 animate-fade-in sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-sheet-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-[420px] flex-col overflow-hidden rounded-t-3xl bg-[#1C1A18] shadow-2xl animate-sheet-up sm:rounded-3xl sm:border sm:border-white/[0.06]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-3.5">
          <div>
            <h2
              id="cart-sheet-title"
              className="font-display text-[18px] font-extrabold text-[#F7F2EA]"
            >
              Ваш заказ
            </h2>
            <p className="text-[12px] text-[#9B9184]">Оплата при получении</p>
          </div>

          <div className="flex items-center gap-2">
            {meta.totalItemsCount > 0 ? (
              <button
                type="button"
                onClick={() => {
                  haptic.warning();
                  actions.clearCart();
                }}
                aria-label="Очистить корзину"
                className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold text-[#B9B0A4] transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Очистить</span>
              </button>
            ) : null}

            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Закрыть корзину"
              className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2] transition-colors hover:bg-[#322E2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body */}
        {meta.totalItemsCount === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#262320] text-[#E5A93C]">
              <ShoppingBag className="h-7 w-7" aria-hidden="true" />
            </div>
            <h3 className="font-display mt-4 text-[17px] font-bold text-[#F7F2EA]">
              Корзина пока пуста
            </h3>
            <p className="mt-1.5 max-w-[260px] text-[13px] text-[#B9B0A4]">
              Выберите шаурму из 7 авторских вкусов и добавьте ингредиенты по вкусу.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onBrowseMenu();
              }}
              className="mt-5 inline-flex min-h-[46px] cursor-pointer items-center justify-center rounded-xl bg-[#C8232C] px-6 py-2.5 text-[14px] font-bold text-white transition-colors hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
            >
              Перейти к меню
            </button>
          </div>
        ) : (
          <div className="no-scrollbar flex-1 space-y-5 overflow-y-auto px-4 pt-4">
            {/* Auth status notice inside CartSheet */}
            {isVerifiedCustomer && authUser ? (
              <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#141210] px-3.5 py-2 text-[12px] text-[#B9B0A4]">
                <span className="truncate">
                  Аккаунт:{' '}
                  <strong className="text-[#E5DDD2]">
                    {authUser.platform === 'telegram' ? 'Telegram' : 'MAX'} ·{' '}
                    {authUser.savedName || authUser.firstName}
                  </strong>
                  {authUser.username ? ` (@${authUser.username})` : ''}
                </span>
                {onLogout ? (
                  <button
                    type="button"
                    onClick={() => {
                      haptic.tapLight();
                      onLogout();
                    }}
                    className="shrink-0 cursor-pointer font-semibold text-[#E5A93C] hover:underline"
                  >
                    Сменить
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#E5A93C]/35 bg-[#E5A93C]/10 px-3.5 py-2.5 text-[12px] text-[#E5DDD2]">
                <span>Перед отправкой заказа подтвердите вход через Telegram или MAX</span>
                {onRequireAuth ? (
                  <button
                    type="button"
                    onClick={() => {
                      haptic.tapLight();
                      onRequireAuth();
                    }}
                    className="shrink-0 cursor-pointer rounded-lg bg-[#E5A93C] px-2.5 py-1 text-[11.5px] font-extrabold text-[#121110]"
                  >
                    Войти
                  </button>
                ) : null}
              </div>
            )}

            {/* Selected shawarma items */}
            {state.shawarmaLines.length > 0 ? (
              <div className="space-y-2.5">
                {state.shawarmaLines.map((line) => {
                  const lineTotal = calculateItemTotal(
                    line.item.priceRub,
                    line.addons,
                    line.quantity,
                  );
                  return (
                    <div key={line.key} className="rounded-2xl bg-[#141210] p-3.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="font-display text-[15px] font-bold text-[#F7F2EA]">
                            {line.item.name}
                          </div>
                          {line.addons.length > 0 ? (
                            <p className="mt-1 text-[12px] leading-snug text-[#E5A93C]">
                              + {line.addons.map((a) => `${a.name} (+${a.priceRub} ₽)`).join(', ')}
                            </p>
                          ) : null}
                          {line.removedIngredients.length > 0 ? (
                            <p className="mt-0.5 text-[12px] text-[#B9B0A4]">
                              Убрать: {line.removedIngredients.join(', ')}
                            </p>
                          ) : null}
                        </div>

                        <span className="shrink-0 text-[15px] font-extrabold text-[#F7F2EA] tabular-nums">
                          {formatPriceRub(lineTotal)}
                        </span>
                      </div>

                      <div className="mt-3 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            haptic.tapLight();
                            actions.updateShawarmaQty(line.key, -1);
                          }}
                          aria-label={`Уменьшить ${line.item.name}`}
                          className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#1C1A18] text-[#F7F2EA] transition-colors hover:bg-[#2A2622] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                        >
                          {line.quantity === 1 ? (
                            <Trash2 className="h-4 w-4 text-[#FF7A80]" aria-hidden="true" />
                          ) : (
                            <Minus className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                        <span className="min-w-[26px] text-center text-[14px] font-bold text-white tabular-nums">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            haptic.tapLight();
                            actions.updateShawarmaQty(line.key, 1);
                          }}
                          aria-label={`Увеличить ${line.item.name}`}
                          className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#1C1A18] text-[#F7F2EA] transition-colors hover:bg-[#2A2622] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {/* Drink upsells */}
            <div>
              <h3 className="mb-2.5 text-[14px] font-bold text-[#F7F2EA]">
                Добавить напиток к заказу
              </h3>
              <div className="space-y-2">
                {displayedDrinks.map((drink) => {
                  const qty = getDrinkQty(drink.id);
                  const stopped = Boolean(drink.inStopList);
                  const DrinkIcon = drink.id === 'tea' ? CupSoda : Coffee;
                  return (
                    <div
                      key={drink.id}
                      className={`flex items-center justify-between gap-3 rounded-2xl bg-[#141210] px-3.5 py-2.5 ${stopped ? 'opacity-60' : ''}`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E5A93C]/12 text-[#E5A93C]">
                          <DrinkIcon className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-semibold text-[#F7F2EA]">
                            {drink.name}
                          </div>
                          <div className="text-[12px] font-medium text-[#9B9184] tabular-nums">
                            {formatPriceRub(drink.priceRub)}
                          </div>
                        </div>
                      </div>

                      {stopped ? (
                        <span className="rounded-md bg-[#C8232C]/20 px-2.5 py-1 text-[11px] font-bold text-[#FF7A80]">
                          Закончилось
                        </span>
                      ) : qty === 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            haptic.tapLight();
                            actions.toggleDrinkQty(drink, 1);
                          }}
                          className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-[#262320] px-3 py-1.5 text-[13px] font-semibold text-[#F7F2EA] transition-colors hover:bg-[#322E2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Добавить</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              haptic.tapLight();
                              actions.toggleDrinkQty(drink, -1);
                            }}
                            aria-label={`Уменьшить ${drink.name}`}
                            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#1C1A18] text-[#F7F2EA] hover:bg-[#2A2622] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                          >
                            <Minus className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <span className="min-w-[22px] text-center text-[14px] font-bold text-white tabular-nums">
                            {qty}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              haptic.tapLight();
                              actions.toggleDrinkQty(drink, 1);
                            }}
                            aria-label={`Увеличить ${drink.name}`}
                            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#1C1A18] text-[#F7F2EA] hover:bg-[#2A2622] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Fulfillment method */}
            <div>
              <h3 className="mb-2 text-[14px] font-bold text-[#F7F2EA]">Способ получения</h3>
              <div
                className="grid grid-cols-2 gap-2"
                role="radiogroup"
                aria-label="Способ получения"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={state.fulfillment === 'pickup'}
                  onClick={() => {
                    haptic.select();
                    actions.setFulfillment('pickup');
                  }}
                  className={
                    state.fulfillment === 'pickup'
                      ? 'flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#C8232C]/18 px-3 py-2.5 text-[13px] font-bold text-white ring-1 ring-[#C8232C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                      : 'flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#141210] px-3 py-2.5 text-[13px] font-medium text-[#B9B0A4] hover:bg-[#23201D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                  }
                >
                  <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Самовывоз ко времени</span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={state.fulfillment === 'dine_in'}
                  onClick={() => {
                    haptic.select();
                    actions.setFulfillment('dine_in');
                  }}
                  className={
                    state.fulfillment === 'dine_in'
                      ? 'flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#C8232C]/18 px-3 py-2.5 text-[13px] font-bold text-white ring-1 ring-[#C8232C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                      : 'flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#141210] px-3 py-2.5 text-[13px] font-medium text-[#B9B0A4] hover:bg-[#23201D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                  }
                >
                  <Armchair className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Поесть в зале</span>
                </button>
              </div>
              <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-[#141210] px-3 py-2 text-[12px] text-[#E5DDD2]">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E5A93C]" aria-hidden="true" />
                <span>
                  {state.fulfillment === 'pickup'
                    ? `Забрать заказ по адресу: ${SPOT_ADDRESS.pickupHint}`
                    : `Ждём вас в зале: ${SPOT_ADDRESS.pickupHint}`}
                </span>
              </div>
            </div>

            {/* Ready time selection */}
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[14px] font-bold text-[#F7F2EA]">
                <Clock className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
                <h3>Время готовности</h3>
              </div>
              <div
                className="grid grid-cols-3 gap-2"
                role="radiogroup"
                aria-label="Время готовности"
              >
                {READY_TIME_OPTIONS.map((minutes) => {
                  const active = state.readyMinutes === minutes;
                  return (
                    <button
                      key={minutes}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        haptic.select();
                        actions.setReadyMinutes(minutes);
                      }}
                      className={
                        active
                          ? 'min-h-[44px] cursor-pointer rounded-xl bg-[#E5A93C]/18 px-2 py-2 text-[13px] font-bold text-[#E5A93C] ring-1 ring-[#E5A93C] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                          : 'min-h-[44px] cursor-pointer rounded-xl bg-[#141210] px-2 py-2 text-[13px] font-medium text-[#B9B0A4] tabular-nums hover:bg-[#23201D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]'
                      }
                    >
                      Через {minutes} мин
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Payment method at pickup */}
            <div>
              <h3 className="mb-2 text-[14px] font-bold text-[#F7F2EA]">Оплата при получении</h3>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Способ оплаты">
                {(
                  [
                    ['cash', 'Наличные'],
                    ['transfer', 'Перевод'],
                    ['card', 'Карта'],
                  ] as const
                ).map(([method, label]) => {
                  const active = state.paymentMethod === method;
                  return (
                    <button
                      key={method}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        haptic.select();
                        actions.setPaymentMethod(method);
                      }}
                      className={
                        active
                          ? 'min-h-[42px] cursor-pointer rounded-xl bg-[#E5A93C]/18 px-2 py-2 text-[12.5px] font-bold text-[#E5A93C] ring-1 ring-[#E5A93C]'
                          : 'min-h-[42px] cursor-pointer rounded-xl bg-[#141210] px-2 py-2 text-[12.5px] font-medium text-[#B9B0A4]'
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Customer name */}
            <div>
              <label
                htmlFor="order-customer-name"
                className="mb-1.5 flex items-center justify-between text-[14px] font-bold text-[#F7F2EA]"
              >
                <span>Ваше имя</span>
                <span className="text-[11.5px] font-normal text-[#9B9184]">Сохранится для следующих заказов</span>
              </label>
              <div className="relative">
                <User
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9B9184]"
                  aria-hidden="true"
                />
                <input
                  id="order-customer-name"
                  type="text"
                  autoComplete="name"
                  maxLength={60}
                  value={state.customerName}
                  onChange={(event) => actions.setCustomerName(event.target.value)}
                  placeholder="Например, Алексей"
                  className="min-h-[46px] w-full rounded-xl bg-[#141210] py-2.5 pr-3.5 pl-10 text-[15px] text-white placeholder-[#70675D] focus:outline-none focus:ring-2 focus:ring-[#E5A93C]"
                />
              </div>
            </div>

            {/* Phone number */}
            <div>
              <label
                htmlFor="order-phone"
                className="mb-1.5 flex items-center justify-between text-[14px] font-bold text-[#F7F2EA]"
              >
                <span>
                  Номер телефона{' '}
                  {isPhoneRequired ? <span className="text-[#FF7A80]">*</span> : null}
                </span>
                <span className="text-[11.5px] font-normal text-[#9B9184]">
                  {isPhoneRequired ? 'Обязательно для сайта' : 'По желанию'}
                </span>
              </label>

              <div className="relative">
                <Phone
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9B9184]"
                  aria-hidden="true"
                />
                <input
                  ref={phoneInputRef}
                  id="order-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  required={isPhoneRequired}
                  value={state.phone}
                  onChange={(event) => {
                    actions.setPhone(event.target.value);
                    if (phoneError) setPhoneError(null);
                  }}
                  placeholder="+7 (999) 123-45-67"
                  aria-invalid={phoneError !== null}
                  aria-describedby={phoneError ? 'order-phone-error' : 'order-phone-hint'}
                  className={
                    phoneError
                      ? 'min-h-[48px] w-full rounded-xl bg-[#141210] py-2.5 pr-3.5 pl-10 text-[16px] text-white placeholder-[#70675D] ring-1 ring-[#FF7A80] focus:outline-none focus:ring-2 focus:ring-[#FF7A80]'
                      : 'min-h-[48px] w-full rounded-xl bg-[#141210] py-2.5 pr-3.5 pl-10 text-[16px] text-white placeholder-[#70675D] focus:outline-none focus:ring-2 focus:ring-[#E5A93C]'
                  }
                />
              </div>

              {phoneError ? (
                <p id="order-phone-error" className="mt-1.5 text-[12px] font-medium text-[#FF7A80]">
                  {phoneError}
                </p>
              ) : (
                <p id="order-phone-hint" className="mt-1.5 text-[12px] text-[#9B9184]">
                  {isPhoneRequired
                    ? 'Нужен для подтверждения и связи по заказу'
                    : 'Уведомления о готовности придут в ваш мессенджер'}
                </p>
              )}
            </div>

            {/* Optional order comment */}
            <div className="pb-2">
              <label
                htmlFor="order-comment"
                className="mb-1.5 flex items-center justify-between text-[14px] font-bold text-[#F7F2EA]"
              >
                <span>Комментарий для повара</span>
                <span className="text-[11.5px] font-normal text-[#9B9184]">Необязательно</span>
              </label>
              <div className="relative">
                <MessageSquareText
                  className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#9B9184]"
                  aria-hidden="true"
                />
                <input
                  id="order-comment"
                  type="text"
                  maxLength={160}
                  value={state.comment}
                  onChange={(event) => actions.setComment(event.target.value)}
                  placeholder="Побольше соуса, подогреть и т.д."
                  className="min-h-[46px] w-full rounded-xl bg-[#141210] py-2.5 pr-3.5 pl-10 text-[15px] text-white placeholder-[#70675D] focus:outline-none focus:ring-2 focus:ring-[#E5A93C]"
                />
              </div>
            </div>

            {!isAcceptingOnline || submitError ? (
              <div className="flex items-start gap-2 rounded-xl bg-[#C8232C]/15 p-3 text-[12.5px] text-[#FFB2B6]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF7A80]" aria-hidden="true" />
                <span>{submitError || blockedMessage}</span>
              </div>
            ) : null}

            {/* Sticky bottom CTA */}
            <div className="sticky bottom-0 z-20 -mx-4 border-t border-white/[0.06] bg-[#1C1A18] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="mb-3 flex items-center justify-between text-[14px]">
                <span className="text-[#B9B0A4]">Итого к оплате при получении</span>
                <span className="font-display text-[18px] font-extrabold text-[#F7F2EA] tabular-nums">
                  {formatPriceRub(meta.totalPriceRub)}
                </span>
              </div>

              <button
                type="button"
                disabled={isSubmitting || !isAcceptingOnline}
                onClick={handleConfirm}
                className="flex min-h-[50px] w-full cursor-pointer items-center justify-center rounded-xl bg-[#C8232C] px-5 py-3 text-[15px] font-bold text-white shadow-lg shadow-[#C8232C]/25 transition-colors hover:bg-[#DA2B35] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isSubmitting
                  ? 'Отправляем заказ...'
                  : !isVerifiedCustomer
                    ? 'Оформить заказ'
                    : 'Подтвердить заказ'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
