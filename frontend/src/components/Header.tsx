import { ChevronRight, ClipboardList, Flame, LogIn, LogOut, Shield, ShoppingBag, Store, UserCheck } from 'lucide-react';
import logoPopoutImg from '../assets/logo-popout.png';
import type { AuthUser, ShopSchedule, UserRole } from '../types/menu';
import { haptic } from '../utils/haptics';
import { getShopScheduleDisplay } from '../utils/menuLogic';
import { FestiveGarland } from './FestiveGarland';

export type ActiveAppView = 'storefront' | 'kitchen' | 'admin';

interface HeaderProps {
  cartItemsCount: number;
  myOrdersCount: number;
  activeOrdersCount?: number;
  role: UserRole;
  authUser?: AuthUser | null;
  activeView: ActiveAppView;
  schedule: ShopSchedule | null;
  onSelectView: (view: ActiveAppView) => void;
  onOpenAbout: () => void;
  onOpenCart: () => void;
  onOpenMyOrders: () => void;
  onOpenAuth?: () => void;
  onLogout?: () => void;
}

export function Header({
  cartItemsCount,
  myOrdersCount,
  activeOrdersCount = myOrdersCount,
  role,
  authUser = null,
  activeView,
  schedule,
  onSelectView,
  onOpenAbout,
  onOpenCart,
  onOpenMyOrders,
  onOpenAuth,
  onLogout,
}: HeaderProps) {
  const canSeeKitchen = role === 'cook' || role === 'admin';
  const canSeeAdmin = role === 'admin';
  const scheduleDisplay = getShopScheduleDisplay(schedule);
  const statusDotClass = scheduleDisplay.acceptingOnline
    ? 'bg-emerald-400 animate-pulse'
    : 'bg-amber-400';
  const isVerifiedAccount = Boolean(
    authUser &&
      (authUser.platform === 'telegram' || authUser.platform === 'max' || authUser.role !== 'guest'),
  );
  const accountPlatformLabel =
    authUser?.platform === 'telegram' ? 'Telegram' : authUser?.platform === 'max' ? 'MAX' : 'Web';
  const accountDisplayName = authUser?.savedName || authUser?.firstName || 'Клиент';

  return (
    <header
      style={{ paddingTop: 'max(0.5rem, var(--app-safe-top, env(safe-area-inset-top, 0px)))' }}
      className={
        activeView === 'storefront'
          ? 'sticky top-0 z-30 border-b border-white/[0.05] bg-[#121110]/96 px-3 pb-2 sm:rounded-t-[32px] sm:px-4'
          : 'sticky top-0 z-30 border-b border-white/[0.05] bg-[#121110] px-3 pb-2 sm:rounded-t-[32px] sm:px-4'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            haptic.tapLight();
            onOpenAbout();
          }}
          aria-label="О шаурмичной Любо-Шаурма и фото заведения"
          className="group flex min-h-[48px] min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-2xl pr-1 text-left transition-colors duration-150 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.98] sm:gap-2.5 sm:pr-2"
        >
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-visible sm:h-14 sm:w-14">
            <img
              src={logoPopoutImg}
              alt="Логотип Любо-Шаурма"
              width={56}
              height={56}
              className="h-full w-full object-contain drop-shadow-[0_3px_10px_rgba(0,0,0,0.55)] transition-transform duration-200 group-hover:scale-105"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <span className="font-display truncate text-[14.5px] font-extrabold tracking-tight text-[#F7F2EA] sm:text-[16px]">
                Любо-Шаурма
              </span>
              <ChevronRight
                className="h-4 w-4 shrink-0 text-[#9B9184] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#E5A93C]"
                aria-hidden="true"
              />
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium leading-tight text-[#B9B0A4] sm:text-[12px]">
              <span
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${statusDotClass}`}
                aria-hidden="true"
              />
              <span className="tabular-nums">{scheduleDisplay.headerStatusText}</span>
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {!isVerifiedAccount && onOpenAuth ? (
            <button
              type="button"
              onClick={() => {
                haptic.tapLight();
                onOpenAuth();
              }}
              aria-label="Войти через Telegram или MAX"
              className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#1C1A18] px-2.5 text-[12px] font-bold text-[#E5A93C] ring-1 ring-[#E5A93C]/35 transition-colors hover:bg-[#24211E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
            >
              <LogIn className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Войти</span>
            </button>
          ) : null}

          {myOrdersCount > 0 ? (
            <button
              type="button"
              onClick={() => {
                haptic.tapLight();
                onOpenMyOrders();
              }}
              aria-label={`Мои заказы (${activeOrdersCount > 0 ? activeOrdersCount : myOrdersCount})`}
              className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-[#1C1A18] px-2 text-[12px] font-semibold text-[#E5A93C] transition-colors hover:bg-[#24211E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] sm:gap-1.5 sm:px-2.5"
            >
              <ClipboardList className="h-4 w-4" aria-hidden="true" />
              <span className="hidden xs:inline sm:inline">Заказы</span>
              {activeOrdersCount > 0 ? (
                <span className="rounded-full bg-[#E5A93C]/20 px-1.5 py-0.5 text-[11px] font-bold tabular-nums">
                  {activeOrdersCount}
                </span>
              ) : null}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              haptic.tapLight();
              onOpenCart();
            }}
            aria-label={
              cartItemsCount > 0
                ? `Открыть корзину, товаров: ${cartItemsCount}`
                : 'Открыть корзину'
            }
            className="relative inline-flex h-11 min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[#1C1A18] px-2.5 text-[#F7F2EA] transition-colors duration-150 hover:bg-[#24211E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] active:scale-[0.97] sm:px-3"
          >
            <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            {cartItemsCount > 0 ? (
              <span className="ml-1.5 inline-flex min-w-[20px] items-center justify-center rounded-full bg-[#C8232C] px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums">
                {cartItemsCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {isVerifiedAccount && authUser ? (
        <div
          data-testid="account-status-strip"
          className="mt-1.5 flex items-center justify-between gap-2 rounded-xl bg-[#1A1816]/90 px-2.5 py-1 text-[11px]"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[#B9B0A4]">
            <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#E5A93C]" aria-hidden="true" />
            <span className="truncate">
              <strong className="font-semibold text-[#E5DDD2]">{accountPlatformLabel}</strong>
              {' · '}
              {accountDisplayName}
              {authUser.username ? ` (@${authUser.username})` : ''}
            </span>
          </span>
          {onLogout ? (
            <button
              type="button"
              onClick={() => {
                haptic.tapLight();
                onLogout();
              }}
              aria-label="Выйти или сменить аккаунт"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 font-semibold text-[#E5A93C] transition-colors hover:bg-white/[0.06]"
            >
              <LogOut className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Выйти / сменить</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {canSeeKitchen ? (
        <nav
          data-testid="staff-role-nav"
          aria-label="Переключение рабочего режима"
          className="mt-2 grid grid-cols-3 gap-1.5 rounded-2xl bg-[#1A1816] p-1"
        >
          <button
            type="button"
            onClick={() => {
              haptic.select();
              onSelectView('storefront');
            }}
            className={
              activeView === 'storefront'
                ? 'flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#C8232C] px-2 text-[12px] font-bold text-white'
                : 'flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2 text-[12px] font-semibold text-[#B9B0A4] hover:bg-white/[0.04]'
            }
          >
            <Store className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Витрина</span>
          </button>

          <button
            type="button"
            onClick={() => {
              haptic.select();
              onSelectView('kitchen');
            }}
            className={
              activeView === 'kitchen'
                ? 'flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#C8232C] px-2 text-[12px] font-bold text-white'
                : 'flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2 text-[12px] font-semibold text-[#B9B0A4] hover:bg-white/[0.04]'
            }
          >
            <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">Кухня</span>
          </button>

          {canSeeAdmin ? (
            <button
              type="button"
              onClick={() => {
                haptic.select();
                onSelectView('admin');
              }}
              className={
                activeView === 'admin'
                  ? 'flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#E5A93C] px-2 text-[12px] font-extrabold text-[#121110]'
                  : 'flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2 text-[12px] font-semibold text-[#B9B0A4] hover:bg-white/[0.04]'
              }
            >
              <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Админка</span>
            </button>
          ) : (
            <div className="flex items-center justify-center text-[11px] font-medium text-[#70675D]">
              Повар
            </div>
          )}
        </nav>
      ) : null}

      <FestiveGarland />
    </header>
  );
}
