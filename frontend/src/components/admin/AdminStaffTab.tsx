import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FlaskConical,
  KeyRound,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { StaffLinkCodeResponse, StaffMember } from '../../types/menu';

export function AdminStaffTab({
  refreshKey,
  onCreateFakeTestOrder,
}: {
  refreshKey: number;
  onCreateFakeTestOrder?: () => Promise<void>;
}) {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [platform, setPlatform] = useState<'telegram' | 'max'>('telegram');
  const [platformUserId, setPlatformUserId] = useState('');
  const [firstName, setFirstName] = useState('');
  const [role, setRole] = useState<'cook' | 'admin'>('cook');
  const [linkRole, setLinkRole] = useState<'cook' | 'admin'>('cook');
  const [linkName, setLinkName] = useState('');
  const [generatedCode, setGeneratedCode] = useState<StaffLinkCodeResponse | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [testingOrder, setTestingOrder] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStaff = useCallback(async () => {
    try {
      const res = await apiClient.getStaff();
      setStaff(res.staff);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось загрузить список персонала');
    }
  }, []);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff, refreshKey]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setErrorMsg(null);
    if (!platformUserId.trim()) return;
    try {
      await apiClient.saveStaff({
        platform,
        platformUserId: platformUserId.trim(),
        firstName: firstName.trim() || 'Сотрудник',
        role,
      });
      setPlatformUserId('');
      setFirstName('');
      setMessage('Доступ выдан');
      await loadStaff();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось выдать доступ');
    }
  };

  const handleGenerateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setMessage(null);
    setCopiedCode(false);
    try {
      const created = await apiClient.createStaffLinkCode({
        role: linkRole,
        targetName: linkName.trim() || undefined,
      });
      setGeneratedCode(created);
      setLinkName('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось создать код привязки');
    }
  };

  const handleCopyCommand = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(`/link ${generatedCode.code}`);
      setCopiedCode(true);
    } catch {
      setCopiedCode(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Primary simple 1-minute invite */}
      <form onSubmit={handleGenerateCode} className="rounded-2xl border border-[#E5A93C]/30 bg-[#1C1A18] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
          <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
            Добавить повара или админа за 1 минуту
          </h2>
        </div>
        <p className="text-[12.5px] text-[#9B9184]">
          1. Создайте одноразовый код · 2. Отправьте сотруднику строку{' '}
          <code className="text-[#E5A93C]">/link КОД</code> · 3. Сотрудник пересылает её боту в Telegram или MAX и сразу получает доступ.
        </p>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select
            value={linkRole}
            onChange={(e) => setLinkRole(e.target.value as 'cook' | 'admin')}
            aria-label="Роль по коду"
            className="min-h-[42px] rounded-xl bg-[#141210] px-3 text-[13px] font-semibold text-white"
          >
            <option value="cook">Повар (только кухня)</option>
            <option value="admin">Админ (полный доступ)</option>
          </select>

          <input
            value={linkName}
            onChange={(e) => setLinkName(e.target.value)}
            placeholder="Имя сотрудника"
            className="min-h-[42px] rounded-xl bg-[#141210] px-3 text-[13px] text-white placeholder-[#70675D]"
          />

          <button
            type="submit"
            className="min-h-[42px] cursor-pointer rounded-xl bg-[#E5A93C] px-4 text-[13px] font-extrabold text-[#121110] hover:bg-[#f0b74d]"
          >
            Создать код (/link)
          </button>
        </div>

        {generatedCode ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5A93C]/40 bg-[#141210] p-3">
            <div>
              <div className="text-[12px] text-[#9B9184]">
                Действует 10 минут (до{' '}
                {new Date(generatedCode.expiresAt).toLocaleTimeString('ru-RU', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                )
              </div>
              <div className="font-mono text-[18px] font-black text-[#E5A93C]">
                /link {generatedCode.code}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyCommand()}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12.5px] font-bold text-[#F7F2EA] hover:bg-[#322E2A]"
            >
              {copiedCode ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span>Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Копировать</span>
                </>
              )}
            </button>
          </div>
        ) : null}

        {message ? <p className="text-[12.5px] font-semibold text-emerald-400">{message}</p> : null}
        {errorMsg ? <p className="text-[12.5px] font-semibold text-[#FF7A80]">{errorMsg}</p> : null}
      </form>

      {/* Active staff directory */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-4 space-y-2.5">
        <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
          Действующие сотрудники
        </h2>

        {staff.map((member) => (
          <div
            key={`${member.platform}:${member.platformUserId}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141210] px-3.5 py-2.5"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2 text-[14px] font-bold text-[#F7F2EA]">
                <span>{member.firstName}</span>
                <span className="rounded-md bg-[#262320] px-2 py-0.5 text-[11px] uppercase text-[#E5A93C]">
                  {member.platform}
                </span>
                <span className="rounded-md bg-white/[0.08] px-2 py-0.5 text-[11px] text-[#E5DDD2]">
                  {member.role === 'admin' ? 'Админ' : 'Повар'}
                </span>
                {member.isEnvSuperAdmin ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Главный админ
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#9B9184] tabular-nums">
                <span>ID: {member.platformUserId}</span>
                {member.linkedTelegramId ? (
                  <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-300">
                    TG: {member.linkedTelegramId}
                  </span>
                ) : null}
                {member.linkedMaxId ? (
                  <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-violet-300">
                    MAX: {member.linkedMaxId}
                  </span>
                ) : null}
              </div>
            </div>

            {!member.isEnvSuperAdmin ? (
              <button
                type="button"
                aria-label={`Удалить доступ ${member.firstName}`}
                onClick={async () => {
                  setErrorMsg(null);
                  setMessage(null);
                  try {
                    await apiClient.revokeStaff(member.platform, member.platformUserId);
                    setMessage('Доступ снят');
                    await loadStaff();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Не удалось снять доступ');
                  }
                }}
                className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl bg-[#262320] px-3 text-[12px] font-semibold text-[#FF7A80] hover:bg-[#322E2A]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Снять доступ</span>
              </button>
            ) : null}
          </div>
        ))}
      </div>

      {/* Collapsible advanced: Manual ID add + Test order diagnostic */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-3.5 space-y-3">
        <button
          type="button"
          onClick={() => setManualOpen((v) => !v)}
          aria-expanded={manualOpen}
          className="flex w-full cursor-pointer items-center justify-between text-left text-[13px] font-bold text-[#B9B0A4]"
        >
          <span className="inline-flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
            <span>Дополнительно: выдача по user_id вручную и тестовый заказ</span>
          </span>
          {manualOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>

        {manualOpen ? (
          <div className="space-y-4 border-t border-white/[0.06] pt-3">
            <form onSubmit={handleAdd} className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as 'telegram' | 'max')}
                  aria-label="Платформа сотрудника"
                  className="min-h-[42px] rounded-xl bg-[#141210] px-3 text-[13px] font-semibold text-white"
                >
                  <option value="telegram">Telegram</option>
                  <option value="max">MAX</option>
                </select>

                <input
                  required
                  value={platformUserId}
                  onChange={(e) => setPlatformUserId(e.target.value)}
                  placeholder="user_id (из /id в боте)"
                  className="min-h-[42px] rounded-xl bg-[#141210] px-3 text-[13px] text-white placeholder-[#70675D]"
                />

                <input
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Имя"
                  className="min-h-[42px] rounded-xl bg-[#141210] px-3 text-[13px] text-white placeholder-[#70675D]"
                />

                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'cook' | 'admin')}
                  aria-label="Роль сотрудника"
                  className="min-h-[42px] rounded-xl bg-[#141210] px-3 text-[13px] font-semibold text-white"
                >
                  <option value="cook">Повар</option>
                  <option value="admin">Админ</option>
                </select>
              </div>

              <button
                type="submit"
                className="min-h-[40px] cursor-pointer rounded-xl bg-[#C8232C] px-4 text-[13px] font-bold text-white hover:bg-[#DA2B35]"
              >
                Выдать доступ по ID
              </button>
            </form>

            {onCreateFakeTestOrder ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                <div className="text-[12px] text-[#9B9184]">
                  Отправить пробный заказ на экран кухни и в боты для проверки звука и уведомлений:
                </div>
                <button
                  type="button"
                  disabled={testingOrder}
                  onClick={async () => {
                    setTestingOrder(true);
                    setErrorMsg(null);
                    setMessage(null);
                    try {
                      await onCreateFakeTestOrder();
                      setMessage('Тестовый заказ отправлен на экран кухни');
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Не удалось создать тестовый заказ');
                    } finally {
                      setTestingOrder(false);
                    }
                  }}
                  className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#262320] px-3 text-[12px] font-bold text-[#E5A93C] hover:bg-[#322E2A] disabled:opacity-50"
                >
                  <FlaskConical className="h-4 w-4" aria-hidden="true" />
                  <span>{testingOrder ? 'Создаём...' : 'Тестовый онлайн-заказ'}</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
