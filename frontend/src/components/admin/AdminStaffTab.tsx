import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { StaffMember } from '../../types/menu';

export function AdminStaffTab({ refreshKey }: { refreshKey: number }) {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [platform, setPlatform] = useState<'telegram' | 'max'>('telegram');
  const [platformUserId, setPlatformUserId] = useState('');
  const [firstName, setFirstName] = useState('');
  const [role, setRole] = useState<'cook' | 'admin'>('cook');
  const [message, setMessage] = useState<string | null>(null);

  const loadStaff = useCallback(async () => {
    try {
      const res = await apiClient.getStaff();
      setStaff(res.staff);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Не удалось загрузить список персонала');
    }
  }, []);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff, refreshKey]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (!platformUserId.trim()) return;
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
  };

  return (
    <div className="space-y-4">
      <form onSubmit={handleAdd} className="rounded-2xl bg-[#1C1A18] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-[#E5A93C]" aria-hidden="true" />
          <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
            Добавить повара или администратора
          </h2>
        </div>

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
            placeholder="user_id (например 123456789)"
            className="min-h-[42px] rounded-xl bg-[#141210] px-3 text-[13px] text-white placeholder-[#70675D]"
          />

          <input
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="Имя сотрудника"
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
          className="min-h-[44px] cursor-pointer rounded-xl bg-[#C8232C] px-4 text-[13.5px] font-bold text-white hover:bg-[#DA2B35]"
        >
          Выдать доступ
        </button>

        {message ? <p className="text-[12.5px] font-semibold text-emerald-400">{message}</p> : null}
      </form>

      <div className="rounded-2xl bg-[#1C1A18] p-4 space-y-2.5">
        <h2 className="font-display text-[15px] font-extrabold text-[#F7F2EA]">
          Действующие сотрудники
        </h2>

        {staff.map((member) => (
          <div
            key={`${member.platform}:${member.platformUserId}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141210] px-3.5 py-2.5"
          >
            <div>
              <div className="flex items-center gap-2 text-[14px] font-bold text-[#F7F2EA]">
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
                    ADMIN_IDS (.env)
                  </span>
                ) : null}
              </div>
              <div className="text-[12px] text-[#9B9184] tabular-nums">ID: {member.platformUserId}</div>
            </div>

            {!member.isEnvSuperAdmin ? (
              <button
                type="button"
                aria-label={`Удалить доступ ${member.firstName}`}
                onClick={async () => {
                  await apiClient.revokeStaff(member.platform, member.platformUserId);
                  await loadStaff();
                }}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl bg-[#262320] px-3 text-[12px] font-semibold text-[#FF7A80] hover:bg-[#322E2A]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Удалить доступ</span>
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
