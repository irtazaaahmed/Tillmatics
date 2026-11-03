'use client';

import React, { useState, useTransition, useEffect } from 'react';
import {
  UtensilsCrossed,
  Package,
  ChevronRight,
  Menu,
  X,
  AlertTriangle,
  ClipboardCheck,
  ClipboardList,
  Archive,
  Truck,
  Trash2,
} from 'lucide-react';
import {
  useInventoryItems,
  usePurchaseOrders,
  useWastage,
  useLowStockCount,
  useSupplierAlerts,
  useSuppliers,
  useRestockRequests,
  useRestockRequestCount,
  useReceipts,
} from '@/lib/inventory-store';
import { ToastProvider, INVENTORY_TAB_EVENT } from '@/components/inventory/inventory-ui';
import StockLevels from '@/components/inventory/stock-levels';
import LowStock from '@/components/inventory/low-stock';
import Procurement from '@/components/inventory/procurement';
import RestockRequests from '@/components/inventory/restock-requests';
import Receiving from '@/components/inventory/receiving';
import Wastage from '@/components/inventory/wastage';
import Suppliers from '@/components/inventory/suppliers';

export default function InventoryPage() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [tab, setTab] = useState('stock');
  const [isPending, startTransition] = useTransition();

  const handleTabChange = (next: string) => {
    startTransition(() => {
      setTab(next);
    });
  };

  useEffect(() => {
    const onNav = (e: CustomEvent<string>) => {
      const next = e.detail;
      if (next) {
        setTab(next);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    window.addEventListener(INVENTORY_TAB_EVENT as any, onNav as EventListener);
    return () => window.removeEventListener(INVENTORY_TAB_EVENT as any, onNav as EventListener);
  }, []);

  const items = useInventoryItems();
  const purchaseOrders = usePurchaseOrders();
  const wastage = useWastage();
  const lowStockCount = useLowStockCount();
  const alerts = useSupplierAlerts();
  const suppliers = useSuppliers();
  const restockRequests = useRestockRequests();
  const restockOpenCount = useRestockRequestCount();
  const restockNeedsAttention = restockRequests.some((r) => r.status === 'Requested');
  const receipts = useReceipts();

  const navItems = [
    { label: 'Dashboard' },
    { label: 'Orders' },
    { label: 'Menu' },
    { label: 'Staff' },
    { label: 'Inventory', active: true },
    { label: 'Reports' },
    { label: 'Settings' },
  ];

  const subTabs = [
    { key: 'stock', label: 'Stock Levels', icon: Package, badge: items.length, danger: lowStockCount > 0 },
    { key: 'lowstock', label: 'Low Stock', icon: AlertTriangle, badge: lowStockCount, danger: lowStockCount > 0 },
    { key: 'restock', label: 'Restock Requests', icon: ClipboardCheck, badge: restockOpenCount, danger: restockNeedsAttention },
    { key: 'procurement', label: 'Procurement', icon: ClipboardList, badge: purchaseOrders.length },
    { key: 'receiving', label: 'Goods Receiving', icon: Archive, badge: receipts.length },
    { key: 'suppliers', label: 'Suppliers', icon: Truck, badge: suppliers.length, danger: alerts.length > 0 },
    { key: 'wastage', label: 'Wastage', icon: Trash2, badge: wastage.length },
  ];

  return (
    <ToastProvider>
      <div className="flex min-h-screen bg-white text-gray-900">
        {/* SIDEBAR */}
        <aside
          className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-gray-800 bg-gray-900 text-white transition-all duration-150 md:flex ${
            collapsed ? 'w-[72px]' : 'w-[240px]'
          }`}
        >
          <div className="flex items-center gap-2.5 px-4 py-4">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white">
              <UtensilsCrossed className="text-gray-900" size={16} />
            </div>
            {!collapsed && <span className="text-[15px] font-bold text-white">Restaurant POS ERP</span>}
          </div>
          <nav className="flex flex-1 flex-col gap-1 px-2.5 py-2">
            {navItems.map((n) => (
              <div
                key={n.label}
                className={`flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] transition-colors duration-150 ${
                  n.active
                    ? 'bg-white font-bold text-gray-900'
                    : 'font-medium text-gray-400 hover:bg-gray-800 hover:text-white'
                }`}
              >
                <Package size={18} className="shrink-0" />
                {!collapsed && (
                  <span className="flex flex-1 items-center justify-between">
                    {n.label}
                    {n.label === 'Inventory' && lowStockCount > 0 && (
                      <span className="h-1.5 w-1.5 rounded-full bg-red-500" title={`${lowStockCount} low-stock items`} />
                    )}
                  </span>
                )}
              </div>
            ))}
          </nav>
          <div className="border-t border-gray-800 p-2.5">
            <button
              onClick={() => setCollapsed((c) => !c)}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium text-gray-400 hover:bg-gray-800 hover:text-white"
            >
              <ChevronRight
                size={18}
                className={`transition-transform duration-150 ${collapsed ? '' : 'rotate-180'}`}
              />
              {!collapsed && <span>Collapse</span>}
            </button>
          </div>
        </aside>

        {/* MOBILE NAV DRAWER */}
        {mobileNav && (
          <div className="fixed inset-0 z-50 md:hidden">
            <div
              className="absolute inset-0 bg-gray-900/50 backdrop-blur-[1px]"
              onClick={() => setMobileNav(false)}
            />
            <aside className="absolute left-0 top-0 flex h-full w-[260px] max-w-[80vw] flex-col bg-gray-900 text-white shadow-2xl">
              <div className="flex items-center justify-between px-4 py-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white">
                    <UtensilsCrossed className="text-gray-900" size={16} />
                  </div>
                  <span className="text-[15px] font-bold text-white">Restaurant POS ERP</span>
                </div>
                <button
                  onClick={() => setMobileNav(false)}
                  aria-label="Close menu"
                  className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-800 hover:text-white"
                >
                  <X size={18} />
                </button>
              </div>
              <nav className="flex flex-1 flex-col gap-1 px-2.5 py-2">
                {navItems.map((n) => (
                  <div
                    key={n.label}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] transition-colors duration-150 ${
                      n.active
                        ? 'bg-white font-bold text-gray-900'
                        : 'font-medium text-gray-400 hover:bg-gray-800 hover:text-white'
                    }`}
                  >
                    <Package size={18} className="shrink-0" />
                    <span className="flex flex-1 items-center justify-between">
                      {n.label}
                      {n.label === 'Inventory' && lowStockCount > 0 && (
                        <span className="h-1.5 w-1.5 rounded-full bg-red-500" title={`${lowStockCount} low-stock items`} />
                      )}
                    </span>
                  </div>
                ))}
              </nav>
            </aside>
          </div>
        )}

        {/* MAIN COLUMN */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* HEADER */}
          <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-gray-200 bg-white/85 px-4 backdrop-blur">
            <button
              onClick={() => setMobileNav(true)}
              aria-label="Open menu"
              className="-ml-1 flex h-9 w-9 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 md:hidden"
            >
              <Menu size={20} />
            </button>
            <div className="min-w-0">
              <h1 className="text-[16px] font-bold leading-tight text-gray-900">Inventory</h1>
              <p className="hidden text-[11px] text-gray-400 sm:block">Operations / Inventory</p>
            </div>
            <div className="ml-auto flex h-8 w-8 items-center justify-center rounded-full bg-gray-900 text-[12px] font-bold text-white">
              MC
            </div>
          </header>

          {/* SUB TABS */}
          <div className="sticky top-16 z-20 border-b border-gray-200 bg-white">
            <div className="mx-auto flex w-full max-w-[1280px] flex-wrap gap-x-1 gap-y-0.5 px-4 py-1 sm:px-6 lg:px-8">
              {subTabs.map((t) => {
                const Icon = t.icon;
                const active = tab === t.key;
                return (
                  <button
                    key={t.key}
                    data-active={active}
                    onClick={() => handleTabChange(t.key)}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[13px] font-semibold transition-colors duration-150 ${
                      active
                        ? 'border-gray-900 bg-gray-900 text-white'
                        : 'border-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-900'
                    }`}
                  >
                    <Icon size={16} />
                    {t.label}
                    {t.danger && t.badge > 0 && (
                      <span className="h-1.5 w-1.5 rounded-full bg-red-500" title={`${t.badge} need attention`} />
                    )}
                    {t.badge > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                          active ? 'bg-white text-gray-900' : 'bg-gray-100 text-gray-500'
                        }`}
                      >
                        {t.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* CONTENT */}
          <main
            className={`flex-1 px-4 py-4 sm:px-6 lg:px-8 transition-opacity duration-150 ${
              isPending ? 'opacity-60' : 'opacity-100'
            }`}
          >
            <div className="mx-auto w-full max-w-[1280px]">
              {tab === 'stock' && <StockLevels />}
              {tab === 'lowstock' && <LowStock />}
              {tab === 'restock' && <RestockRequests />}
              {tab === 'procurement' && <Procurement />}
              {tab === 'receiving' && <Receiving />}
              {tab === 'suppliers' && <Suppliers />}
              {tab === 'wastage' && <Wastage />}
            </div>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
