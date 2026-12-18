import { useState } from 'react';
import {
  Boxes,
  ClipboardCheck,
  ClipboardList,
  UserCheck,
  Users,
  Utensils,
} from 'lucide-react';
import type { ShopSettings } from '../types/menu';
import { haptic } from '../utils/haptics';
import { OnlinePauseControl } from './OnlinePauseControl';
import { AdminCustomersTab } from './admin/AdminCustomersTab';
import { AdminInventoryTab } from './admin/AdminInventoryTab';
import { AdminMenuRecipesTab } from './admin/AdminMenuRecipesTab';
import { AdminOrdersTab } from './admin/AdminOrdersTab';
import { AdminReconciliationTab } from './admin/AdminReconciliationTab';
import { AdminStaffTab } from './admin/AdminStaffTab';

type AdminTabId = 'orders' | 'inventory' | 'reconcile' | 'menu' | 'customers' | 'staff';

interface AdminViewProps {
  refreshKey?: number;
  ordersRefreshKey?: number;
  inventoryRefreshKey?: number;
  catalogRefreshKey?: number;
  settings?: ShopSettings | null;
  isEnvSuperAdmin?: boolean;
  onSetOnlinePause?: (opts: {
    minutes?: number | null;
    indefinite?: boolean;
    active?: boolean;
    reason?: string;
  }) => Promise<void>;
  onSettingsUpdated?: (next: ShopSettings) => void;
  onCreateFakeTestOrder: () => Promise<void>;
  onCatalogChanged: () => Promise<void>;
}

const ADMIN_TABS: Array<{ id: AdminTabId; label: string; icon: typeof ClipboardList }> = [
  { id: 'orders', label: 'Заказы', icon: ClipboardList },
  { id: 'inventory', label: 'Склад', icon: Boxes },
  { id: 'reconcile', label: 'Касса', icon: ClipboardCheck },
  { id: 'menu', label: 'Меню', icon: Utensils },
  { id: 'customers', label: 'Клиенты', icon: UserCheck },
  { id: 'staff', label: 'Персонал', icon: Users },
];

export function AdminView({
  refreshKey = 0,
  ordersRefreshKey = 0,
  inventoryRefreshKey = 0,
  catalogRefreshKey = 0,
  settings = null,
  isEnvSuperAdmin = false,
  onSetOnlinePause,
  onSettingsUpdated,
  onCreateFakeTestOrder,
  onCatalogChanged,
}: AdminViewProps) {
  const [activeTab, setActiveTab] = useState<AdminTabId>('orders');
  const [tabDirty, setTabDirty] = useState(false);

  const handleTabSwitch = (nextTab: AdminTabId) => {
    if (nextTab === activeTab) return;
    if (
      tabDirty &&
      typeof window !== 'undefined' &&
      !window.confirm('Есть несохранённые изменения на вкладке. Переключиться без сохранения?')
    ) {
      return;
    }
    haptic.select();
    setTabDirty(false);
    setActiveTab(nextTab);
  };

  return (
    <div className="px-3 py-3.5 space-y-4 sm:px-4">
      <div className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-3.5 space-y-3">
        <div>
          <h1 className="font-display text-[19px] font-black text-[#F7F2EA]">Панель владельца</h1>
          <p className="text-[12px] text-[#9B9184]">
            Заказы, склад, касса за смену, цены в меню, клиенты и сотрудники
          </p>
        </div>

        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
          {ADMIN_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabSwitch(tab.id)}
                className={
                  active
                    ? 'flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#C8232C] px-2 text-[12px] font-bold text-white shadow-sm'
                    : 'flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#141210] px-2 text-[12px] font-semibold text-[#B9B0A4] transition-colors hover:bg-[#24211E]'
                }
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {onSetOnlinePause ? (
          <OnlinePauseControl settings={settings} onSetPause={onSetOnlinePause} />
        ) : null}
      </div>

      {activeTab === 'orders' ? (
        <AdminOrdersTab
          refreshKey={refreshKey + ordersRefreshKey}
          serverNow={settings?.serverNow}
        />
      ) : null}
      {activeTab === 'inventory' ? (
        <AdminInventoryTab
          refreshKey={refreshKey + inventoryRefreshKey}
          onCatalogChanged={onCatalogChanged}
          onDirtyChange={setTabDirty}
        />
      ) : null}
      {activeTab === 'reconcile' ? (
        <AdminReconciliationTab
          refreshKey={refreshKey + ordersRefreshKey + inventoryRefreshKey}
          isEnvSuperAdmin={isEnvSuperAdmin}
          onDirtyChange={setTabDirty}
        />
      ) : null}
      {activeTab === 'menu' ? (
        <AdminMenuRecipesTab
          refreshKey={refreshKey + catalogRefreshKey}
          onCatalogChanged={onCatalogChanged}
        />
      ) : null}
      {activeTab === 'customers' ? (
        <AdminCustomersTab
          refreshKey={refreshKey + ordersRefreshKey}
          settings={settings}
          onSettingsUpdated={onSettingsUpdated}
        />
      ) : null}
      {activeTab === 'staff' ? (
        <AdminStaffTab
          refreshKey={refreshKey}
          onCreateFakeTestOrder={onCreateFakeTestOrder}
        />
      ) : null}
    </div>
  );
}
