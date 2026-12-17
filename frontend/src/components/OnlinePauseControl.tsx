import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Flame, PauseCircle, PlayCircle } from 'lucide-react';
import type { ShopSettings } from '../types/menu';
import { resolveActiveOnlinePause } from '../utils/menuLogic';

interface OnlinePauseControlProps {
  settings: ShopSettings | null;
  onSetPause: (opts: {
    minutes?: number | null;
    indefinite?: boolean;
    active?: boolean;
    reason?: string;
  }) => Promise<void>;
}

function formatCountdownMmSs(totalSeconds: number | null): string {
  if (totalSeconds === null) return '';
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function OnlinePauseControl({ settings, onSetPause }: OnlinePauseControlProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expanded, setExpanded] = useState(false);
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
        setExpanded(false);
      } else {
        setExpanded(false);
      }
      setNowMs(Date.now());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось изменить приём заказов');
    } finally {
      setBusy(false);
    }
  };

  if (pauseState.paused) {
    return (
      <div className="rounded-2xl border border-[#C8232C]/70 bg-[#C8232C]/15 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-bold text-[#FFB2B6]">
            <Flame className="h-4 w-4 shrink-0 text-[#FF7A80]" aria-hidden="true" />
            <span>
              {pauseState.indefinite
                ? 'Онлайн-заказы на паузе (до снятия)'
                : `Пауза до ${pauseState.untilLocal} · ${formatCountdownMmSs(pauseState.remainingSeconds)}`}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAction({ active: false })}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-[12.5px] font-extrabold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
            >
              <PlayCircle className="h-4 w-4" aria-hidden="true" />
              <span>Возобновить приём</span>
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1 rounded-xl bg-[#262320] px-2.5 text-[12px] font-semibold text-[#E5DDD2]"
            >
              <span>Продлить</span>
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {pauseState.reason ? (
          <div className="text-[12px] font-medium text-[#FFB2B6]">Причина: {pauseState.reason}</div>
        ) : null}

        {expanded ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.08] pt-2.5">
            {([15, 30, 60] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={busy}
                onClick={() => void handleAction({ minutes: m, active: true })}
                className="min-h-[36px] cursor-pointer rounded-xl bg-[#262320] px-3 text-[12px] font-bold text-[#E5A93C] hover:bg-[#322E2A] disabled:opacity-50"
              >
                {m} мин
              </button>
            ))}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAction({ indefinite: true, active: true })}
              className="min-h-[36px] cursor-pointer rounded-xl bg-[#C8232C]/25 px-3 text-[12px] font-bold text-[#FFB2B6] hover:bg-[#C8232C]/35 disabled:opacity-50"
            >
              До снятия
            </button>
          </div>
        ) : null}

        {errorMsg ? <div className="text-[12px] font-semibold text-[#FF7A80]">{errorMsg}</div> : null}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-white/[0.06] bg-[#141210] px-3 py-2 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12.5px]">
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
          <span className="font-semibold text-[#E5DDD2]">Онлайн-приём открыт</span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12px] font-bold text-[#E5A93C] transition-colors hover:bg-[#322E2A]"
        >
          <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Пауза (завал)</span>
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {expanded ? (
        <div className="space-y-2 border-t border-white/[0.06] pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {([15, 30, 60] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={busy}
                onClick={() => void handleAction({ minutes: m, active: true })}
                className="min-h-[38px] cursor-pointer rounded-xl bg-[#262320] px-3 text-[12.5px] font-bold text-[#E5A93C] hover:bg-[#322E2A] disabled:opacity-50"
              >
                {m} мин
              </button>
            ))}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAction({ indefinite: true, active: true })}
              className="min-h-[38px] cursor-pointer rounded-xl bg-[#C8232C]/25 px-3 text-[12.5px] font-bold text-[#FFB2B6] hover:bg-[#C8232C]/35 disabled:opacity-50"
            >
              До снятия
            </button>

            <input
              type="text"
              maxLength={60}
              value={reasonDraft}
              onChange={(e) => setReasonDraft(e.target.value)}
              placeholder="Причина (например: живая очередь)"
              className="min-h-[38px] min-w-[160px] flex-1 rounded-xl bg-[#1C1A18] px-3 text-[12.5px] text-white placeholder-[#70675D]"
            />
          </div>
          {errorMsg ? <div className="text-[12px] font-semibold text-[#FF7A80]">{errorMsg}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
