import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, KeyRound, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useModalBehavior } from '../hooks/useModalBehavior';
import { apiClient } from '../services/apiClient';
import type { AuthChallengeResponse, AuthUser, BotLinks } from '../types/menu';
import { haptic } from '../utils/haptics';

interface AuthModalProps {
  isOpen: boolean;
  defaultPlatform?: 'telegram' | 'max';
  botLinks?: BotLinks | null;
  infoNotice?: string | null;
  onSuccess: (user: AuthUser, token: string) => void;
  onClose: () => void;
}

export function AuthModal({
  isOpen,
  defaultPlatform = 'telegram',
  botLinks = null,
  infoNotice = null,
  onSuccess,
  onClose,
}: AuthModalProps) {
  const [selectedPlatform, setSelectedPlatform] = useState<'telegram' | 'max'>(defaultPlatform);
  const [challenge, setChallenge] = useState<AuthChallengeResponse | null>(null);
  const [loadingChallenge, setLoadingChallenge] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);

  useModalBehavior({
    isOpen,
    onClose,
    initialFocusRef: codeInputRef,
  });

  useEffect(() => {
    if (!isOpen) return;
    setSelectedPlatform(defaultPlatform);
    setCode('');
    setError(null);
  }, [isOpen, defaultPlatform]);

  const loadChallenge = useCallback(async (platform: 'telegram' | 'max') => {
    setLoadingChallenge(true);
    try {
      const next = await apiClient.createAuthChallenge(platform);
      setChallenge(next);
    } catch {
      setChallenge(null);
    } finally {
      setLoadingChallenge(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadChallenge(selectedPlatform);
  }, [isOpen, loadChallenge, selectedPlatform]);

  if (!isOpen) return null;

  const tgUsername = challenge?.telegramUsername || botLinks?.telegramUsername || '';
  const maxUsername = challenge?.maxUsername || botLinks?.maxUsername || '';

  const deepLink =
    selectedPlatform === 'telegram'
      ? challenge?.telegramDeepLink ||
        (tgUsername && challenge?.challengeId
          ? `https://t.me/${encodeURIComponent(tgUsername)}?start=auth_${challenge.challengeId}`
          : tgUsername
            ? `https://t.me/${encodeURIComponent(tgUsername)}?start=auth`
            : '')
      : challenge?.maxDeepLink ||
        (maxUsername && challenge?.challengeId
          ? `https://max.ru/${encodeURIComponent(maxUsername)}?start=auth_${challenge.challengeId}`
          : maxUsername
            ? `https://max.ru/${encodeURIComponent(maxUsername)}?start=auth`
            : '');

  const platformTitle = selectedPlatform === 'telegram' ? 'Telegram' : 'MAX';

  const handleVerify = async (event: React.FormEvent) => {
    event.preventDefault();
    const digits = code.replace(/\D/g, '').slice(0, 4);
    if (digits.length !== 4) {
      haptic.error();
      setError('Введите 4 цифры кода из бота');
      return;
    }

    haptic.tapMedium();
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.verifyAuthCode({
        platform: selectedPlatform,
        code: digits,
        challengeId: challenge?.challengeId,
      });
      haptic.success();
      onSuccess(res.user, res.token);
      onClose();
    } catch (err) {
      haptic.error();
      setError(err instanceof Error ? err.message : 'Не удалось проверить код');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/82 animate-fade-in sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[400px] rounded-t-3xl border border-white/[0.08] bg-[#1C1A18] p-5 shadow-2xl animate-sheet-up sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E5A93C]/15 text-[#E5A93C]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="customer-auth-modal-title"
                className="font-display text-[17px] font-extrabold text-[#F7F2EA]"
              >
                Быстрый вход по коду
              </h2>
              <p className="text-[12px] text-[#9B9184]">
                Корзина сохранится · уведомления придут в бот
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно входа"
            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2] hover:bg-[#322E2A]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {infoNotice ? (
          <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-[12px] font-medium text-amber-200">
            {infoNotice}
          </div>
        ) : null}

        {/* Platform switch */}
        <div className="mt-4">
          <div className="mb-1.5 text-[12px] font-semibold text-[#B9B0A4]">
            1. Выберите мессенджер
          </div>
          <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Платформа для входа">
            {(
              [
                ['telegram', 'Telegram'],
                ['max', 'MAX'],
              ] as const
            ).map(([p, label]) => {
              const active = selectedPlatform === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    haptic.select();
                    setSelectedPlatform(p);
                    setError(null);
                  }}
                  className={
                    active
                      ? 'min-h-[44px] cursor-pointer rounded-xl bg-[#C8232C] px-3 text-[13.5px] font-bold text-white shadow-sm'
                      : 'min-h-[44px] cursor-pointer rounded-xl bg-[#141210] px-3 text-[13.5px] font-semibold text-[#B9B0A4] hover:bg-[#23201D]'
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Deep-link step */}
        <div className="mt-3.5 rounded-2xl border border-white/[0.06] bg-[#141210] p-3.5">
          <div className="text-[12px] font-semibold text-[#E5DDD2]">
            2. Получите одноразовый 4-значный код в боте {platformTitle}
          </div>
          {deepLink ? (
            <a
              href={deepLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => haptic.tapLight()}
              className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#E5A93C] px-4 py-2 text-[13.5px] font-extrabold text-[#121110] transition-colors hover:bg-[#f0b74d]"
            >
              <span>Открыть бота {platformTitle}</span>
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
            </a>
          ) : (
            <div className="mt-2 rounded-xl bg-[#1C1A18] px-3 py-2 text-[12px] text-[#B9B0A4]">
              Откройте чат с ботом «Любо-Шаурма» в {platformTitle} и отправьте команду{' '}
              <span className="font-bold text-[#E5A93C]">/code</span>
            </div>
          )}
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#9B9184]">
            <span>Код действует 5 минут · в боте также работает /code</span>
            <button
              type="button"
              disabled={loadingChallenge}
              onClick={() => void loadChallenge(selectedPlatform)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-semibold text-[#E5A93C] hover:underline disabled:opacity-50"
            >
              {loadingChallenge ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
              )}
              <span>Обновить</span>
            </button>
          </div>
        </div>

        {/* 4-digit code form */}
        <form onSubmit={handleVerify} className="mt-3.5 space-y-3">
          <div>
            <label
              htmlFor="auth-otp-code"
              className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[#E5DDD2]"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#E5A93C]" aria-hidden="true" />
              <span>3. Введите 4-значный код из {platformTitle}</span>
            </label>
            <input
              ref={codeInputRef}
              id="auth-otp-code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              maxLength={4}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, '').slice(0, 4));
                if (error) setError(null);
              }}
              placeholder="••••"
              className="min-h-[52px] w-full rounded-xl bg-[#141210] px-4 text-center text-[24px] font-black tracking-[0.4em] text-white placeholder-[#70675D] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#E5A93C]"
            />
          </div>

          {error ? (
            <p className="rounded-xl bg-[#C8232C]/15 px-3 py-2 text-[12.5px] font-medium text-[#FFB2B6]">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting || code.length !== 4}
            className="flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-xl bg-[#C8232C] px-4 text-[14.5px] font-bold text-white shadow-lg shadow-[#C8232C]/20 transition-colors hover:bg-[#DA2B35] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting ? 'Проверяем код...' : 'Подтвердить и продолжить'}
          </button>
        </form>
      </div>
    </div>
  );
}
