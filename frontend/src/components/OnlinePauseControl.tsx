import { useEffect, useState } from 'react';
import { Flame, PauseCircle, PlayCircle } from 'lucide-react';
import type { ShopSettings } from '../types/menu';
import { resolveActiveOnlinePause } from '../utils/menuLogic';

interface OnlinePauseControlProps {
  settings: ShopSettings | null;
  onSetPause: (opts: { minutes?: number | null; indefinite?: boolean; active?: boolean; reason?: string }) => Promise<void>;
}

function formatCountdownMmSs(totalSeconds: number | null): string {
  if (totalSeconds === null) return '';
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function OnlinePauseControl({ settings, onSetPause }: OnlinePauseControlProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [reasonDraft, setReasonDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pauseState = resolveActiveOnlinePause(settings, nowMs);

  useEffect(() => {
    if (!pauseState.paused || pauseState.indefinite) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [pauseState.indefinite, pauseState.paused]);

  const handleAction = async (opts: {
    minutes?: number | null;
    indefinite?: boolean;
    active?: boolean;
  }) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await onSetPause({
        ...opts,
        reason: opts.active === false ? '' : reasonDraft.trim(),
      });
      if (opts.active === false) {
        setReasonDraft('');
      }
      setNowMs(Date.now());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось изменить статус онлайн-приёма');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={
        pauseState.paused
          ? 'rounded-2xl border border-[#C8232C]/60 bg-[#C8232C]/15 p-3 space-y-2.5'
          : 'rounded-2xl border border-white/[0.06] bg-[#141210] p-3 space-y-2'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12.5px] font-bold">
          {pauseState.paused ? (
            <Flame className="h-4 w-4 text-[#FF7A80]" aria-hidden="true" />
          ) : (
            <PauseCircle className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
          )}
          <span className={pauseState.paused ? 'text-[#FFB2B6]' : 'text-[#F7F2EA]'}>
            {pauseState.paused
              ? pauseState.indefinite
                ? 'Онлайн-заказы на паузе (до снятия)'
                : `Онлайн-заказы на паузе до ${pauseState.untilLocal} · ${formatCountdownMmSs(pauseState.remainingSeconds)}`
              : 'Пауза онлайн (при завале у окна)'}
          </span>
        </div>

        {pauseState.paused ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAction({ active: false })}
            className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-[12px] font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <PlayCircle className="h-4 w-4" aria-hidden="true" />
            <span>Возобновить приём</span>
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {([15, 30, 60] as const).map((m) => (
          <button
            key={m}
            type="button"
            disabled={busy}
            onClick={() => void handleAction({ minutes: m, active: true })}
            className="min-h-[34px] cursor-pointer rounded-xl bg-[#262320] px-2.5 text-[12px] font-bold text-[#E5A93C] hover:bg-[#322E2A] disabled:opacity-50"
          >
            {m} мин
          </button>
        ))}

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleAction({ indefinite: true, active: true })}
          className="min-h-[34px] cursor-pointer rounded-xl bg-[#C8232C]/25 px-2.5 text-[12px] font-bold text-[#FFB2B6] hover:bg-[#C8232C]/35 disabled:opacity-50"
        >
          До снятия
        </button>

        <input
          type="text"
          maxLength={60}
          value={reasonDraft}
          onChange={(e) => setReasonDraft(e.target.value)}
          placeholder="Причина (опционально)"
          className="min-h-[34px] min-w-[140px] flex-1 rounded-xl bg-[#1C1A18] px-2.5 text-[12px] text-white placeholder-[#70675D]"
        />
      </div>

      {pauseState.paused && pauseState.reason ? (
        <div className="text-[11.5px] font-semibold text-[#FFB2B6]">Причина: {pauseState.reason}</div>
      ) : null}
      {errorMsg ? <div className="text-[11.5px] font-semibold text-[#FF7A80]">{errorMsg}</div> : null}
    </div>
  );
}
