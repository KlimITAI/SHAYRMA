import { useRef, useState } from 'react';
import { Lock, X } from 'lucide-react';
import { useModalBehavior } from '../hooks/useModalBehavior';

interface StaffLoginModalProps {
  isOpen: boolean;
  onLogin: (passcode: string) => Promise<void>;
  onClose: () => void;
}

export function StaffLoginModal({ isOpen, onLogin, onClose }: StaffLoginModalProps) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useModalBehavior({
    isOpen,
    onClose,
    initialFocusRef: closeBtnRef,
  });

  if (!isOpen) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onLogin(passcode);
      setPasscode('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка авторизации');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="staff-login-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[360px] rounded-3xl border border-white/[0.08] bg-[#1C1A18] p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E5A93C]/15 text-[#E5A93C]">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="staff-login-title" className="font-display text-[16px] font-extrabold text-[#F7F2EA]">
                Вход для владельца
              </h2>
              <p className="text-[12px] text-[#9B9184]">Доступ в браузере без Telegram/MAX</p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Закрыть вход"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#262320] text-[#E5DDD2]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label htmlFor="admin-passcode" className="mb-1.5 block text-[13px] font-semibold text-[#E5DDD2]">
              Пароль администратора (ADMIN_PASSCODE)
            </label>
            <input
              id="admin-passcode"
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Введите пароль"
              className="min-h-[46px] w-full rounded-xl bg-[#141210] px-3.5 text-[15px] text-white placeholder-[#70675D] focus:outline-none focus:ring-2 focus:ring-[#E5A93C]"
            />
          </div>

          {error ? <p className="text-[12.5px] font-medium text-[#FF7A80]">{error}</p> : null}

          <button
            type="submit"
            disabled={submitting || !passcode}
            className="flex min-h-[46px] w-full cursor-pointer items-center justify-center rounded-xl bg-[#C8232C] px-4 text-[14px] font-bold text-white hover:bg-[#DA2B35] disabled:opacity-50"
          >
            {submitting ? 'Проверяем...' : 'Войти в панель'}
          </button>
        </form>
      </div>
    </div>
  );
}
