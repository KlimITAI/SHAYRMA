import { useState } from 'react';
import { Boxes, ClipboardCheck, ClipboardList, FlaskConical, UserCheck, Users, Utensils } from 'lucide-react';
import type { ShopSettings } from '../types/menu';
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
  onSetOnlinePause?: (opts: { minutes?: number | null; indefinite?: boolean; active?: boolean; reason?: string }) => Promise<void>;
  onSettingsUpdated?: (next: ShopSettings) => void;
  onCreateFakeTestOrder: () => Promise<void>;
  onCatalogChanged: () => Promise<void>;
}

const ADMIN_TABS: Array<{ id: AdminTabId; label: string; icon: typeof ClipboardList }> = [
  { id: 'orders', label: 'Заказы', icon: ClipboardList },
  { id: 'inventory', label: 'Склад и Смена', icon: Boxes },
  { id: 'reconcile', label: 'Итоги и Сверка', icon: ClipboardCheck },
  { id: 'menu', label: 'Техкарты и Допы', icon: Utensils },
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
  const [testingOrder, setTestingOrder] = useState(false);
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
    setTabDirty(false);
    setActiveTab(nextTab);
  };

  return (
    <div className="px-4 py-4 space-y-4">
      <div className="rounded-2xl border border-white/[0.06] bg-[#1C1A18] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-display text-[19px] font-black text-[#F7F2EA]">Админ-панель</h1>
            <p className="text-[12px] text-[#9B9184]">Управление точкой, складом, техкартами и сверкой смены</p>
          </div>

          <button
            type="button"
            disabled={testingOrder}
            onClick={async () => {
              setTestingOrder(true);
              try {
                await onCreateFakeTestOrder();
              } finally {
                setTestingOrder(false);
              }
            }}
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#E5A93C] px-3 text-[12px] font-extrabold text-[#121110] hover:bg-[#f0b74d] disabled:opacity-50"
          >
            <FlaskConical className="h-4 w-4" aria-hidden="true" />
            <span>Тест: создать фейковый онлайн-заказ</span>
          </button>
        </div>

        <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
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
                    ? 'inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#C8232C] px-3.5 text-[12.5px] font-bold text-white'
                    : 'inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#141210] px-3.5 text-[12.5px] font-semibold text-[#B9B0A4] hover:bg-[#24211E]'
                }
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.label}</span>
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
          settings={settings}
          onSettingsUpdated={onSettingsUpdated}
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
      {activeTab === 'customers' ? <AdminCustomersTab refreshKey={refreshKey + ordersRefreshKey} /> : null}
      {activeTab === 'staff' ? <AdminStaffTab refreshKey={refreshKey} /> : null}
    </div>
  );
}
