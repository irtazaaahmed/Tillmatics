'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ShoppingBag,
  AlertTriangle,
  Layers,
  Wallet,
  CheckCircle2,
  TrendingDown,
  ShieldAlert,
  Search,
  ChevronDown,
} from 'lucide-react';
import { Panel, StatCard, currency } from '@/components/reports/report-ui';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  useInventoryItems,
  useBatches,
  useSuppliers,
  usePurchaseOrders,
  useRecipes,
  useProductionRecipes,
  useTransactions,
  createPurchaseOrder,
} from '@/lib/inventory-store';
import { computeSmartBuying, type SmartBuyRow } from '@/lib/decision-engine';
import { recordVerifiedSaving } from '@/lib/savings-store';

function addDaysISO(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

const PRIORITY_BADGE: Record<SmartBuyRow['priority'], string> = {
  critical: 'bg-red-50 text-red-700 border-red-200',
  high: 'bg-amber-50 text-amber-700 border-amber-200',
  normal: 'bg-gray-100 text-gray-700 border-gray-200',
};

export default function SmartBuying() {
  const items = useInventoryItems();
  const batches = useBatches();
  const suppliers = useSuppliers();
  const purchaseOrders = usePurchaseOrders();
  const recipes = useRecipes();
  const productionRecipes = useProductionRecipes();
  const transactions = useTransactions();

  const [coverDays] = useState(7);
  const [toast, setToast] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | SmartBuyRow['priority']>('all');
  const [supplierFilter, setSupplierFilter] = useState<string>('all');
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const priorityRef = useRef<HTMLDivElement>(null);
  const supplierRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!priorityOpen && !supplierOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (priorityOpen && priorityRef.current && !priorityRef.current.contains(e.target as Node)) {
        setPriorityOpen(false);
      }
      if (supplierOpen && supplierRef.current && !supplierRef.current.contains(e.target as Node)) {
        setSupplierOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [priorityOpen, supplierOpen]);

  const report = useMemo(
    () =>
      computeSmartBuying({
        items,
        batches,
        suppliers,
        purchaseOrders,
        recipes,
        productionRecipes,
        transactions,
        coverDays,
      }),
    [items, batches, suppliers, purchaseOrders, recipes, productionRecipes, transactions, coverDays],
  );

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3500);
  };

  const createDraftPOsForRows = (rows: SmartBuyRow[], label: string) => {
    if (!rows.length) return;
    const bySupplier = new Map<number, SmartBuyRow[]>();
    for (const r of rows) {
      const list = bySupplier.get(r.supplierId) ?? [];
      list.push(r);
      bySupplier.set(r.supplierId, list);
    }
    let created = 0;
    for (const [supplierId, group] of bySupplier.entries()) {
      const lead = Math.max(...group.map((g) => g.leadTimeDays), 2);
      createPurchaseOrder({
        supplierId,
        items: group.map((g) => ({
          itemId: g.itemId,
          itemName: g.name,
          qtyOrdered: g.suggestedQty,
          unitCost: g.unitCost,
        })),
        expectedDelivery: addDaysISO(lead),
        notes: `Created from Smart Buying (${label}, ${coverDays}d cover)`,
        status: 'Draft',
        kind: 'restock',
      });
      created += 1;
    }
    flash(`Created ${created} draft PO${created === 1 ? '' : 's'} covering ${rows.length} ingredient${rows.length === 1 ? '' : 's'}.`);
  };

  const supplierOptions = useMemo(() => {
    const names = Array.from(new Set(report.recommendations.map((r) => r.supplierName).filter(Boolean)));
    names.sort((a, b) => a.localeCompare(b));
    return names;
  }, [report.recommendations]);

  const filteredRecommendations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return report.recommendations.filter((r) => {
      if (priorityFilter !== 'all' && r.priority !== priorityFilter) return false;
      if (supplierFilter !== 'all' && r.supplierName !== supplierFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.supplierName.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q)
      );
    });
  }, [report.recommendations, searchQuery, priorityFilter, supplierFilter]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* KPI strip */}
      <div className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Items to Buy"
          value={String(report.recommendations.length)}
          delta=""
          positive={report.recommendations.length === 0}
          hint={`${report.recommendations.filter((r) => r.priority === 'critical').length} critical stockout risks`}
          icon={ShoppingBag}
        />
        <StatCard
          label="Suggested Spend"
          value={currency(report.totalSuggestedSpend)}
          delta=""
          positive
          hint={`For ${coverDays}-day demand cover`}
          icon={Wallet}
        />
        <StatCard
          label="Stockout Sales Risk"
          value={currency(report.totalStockoutRisk)}
          delta=""
          positive={report.totalStockoutRisk === 0}
          hint="Revenue exposed if items run out"
          icon={ShieldAlert}
        />
        <StatCard
          label="Buy-Less Warnings"
          value={String(report.buyLessWarnings.length)}
          delta=""
          positive={report.buyLessWarnings.length === 0}
          hint="Surplus or near-expiry stock"
          icon={TrendingDown}
        />
      </div>

      {toast && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Search & Filter bar — matches standard Categories / Customers filter styling */}
      <div className="page-filter-bar flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ingredients, suppliers, or reason..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Priority Filter */}
        <SubtabFilters>
<div className="relative w-36 shrink-0" ref={priorityRef}>
          <button
            type="button"
            aria-label="Filter by priority"
            aria-haspopup="listbox"
            aria-expanded={priorityOpen}
            onClick={() => {
              setPriorityOpen((o) => !o);
              setSupplierOpen(false);
            }}
            className="relative w-full min-w-0 appearance-none rounded-lg border border-gray-200 bg-white py-[8px] pl-3 pr-9 text-left text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
          >
            {priorityFilter === 'all'
              ? 'All Priorities'
              : priorityFilter === 'critical'
                ? 'Critical'
                : priorityFilter === 'high'
                  ? 'High'
                  : 'Normal'}
            <ChevronDown className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 transition-transform ${priorityOpen ? 'rotate-180' : ''}`} />
          </button>
          {priorityOpen && (
            <div role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {(
                [
                  { value: 'all', label: 'All Priorities' },
                  { value: 'critical', label: 'Critical' },
                  { value: 'high', label: 'High' },
                  { value: 'normal', label: 'Normal' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={opt.value === priorityFilter}
                  onClick={() => {
                    setPriorityFilter(opt.value);
                    setPriorityOpen(false);
                  }}
                  className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${opt.value === priorityFilter ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
<div className="relative w-44 shrink-0" ref={supplierRef}>
          <button
            type="button"
            aria-label="Filter by supplier"
            aria-haspopup="listbox"
            aria-expanded={supplierOpen}
            onClick={() => {
              setSupplierOpen((o) => !o);
              setPriorityOpen(false);
            }}
            className="relative w-full min-w-0 truncate appearance-none rounded-lg border border-gray-200 bg-white py-[8px] pl-3 pr-9 text-left text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
          >
            {supplierFilter === 'all' ? 'All Suppliers' : supplierFilter}
            <ChevronDown className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 transition-transform ${supplierOpen ? 'rotate-180' : ''}`} />
          </button>
          {supplierOpen && (
            <div role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg [&::-webkit-scrollbar]:hidden">
              {['all', ...supplierOptions].map((sup) => (
                <button
                  key={sup}
                  type="button"
                  role="option"
                  aria-selected={sup === supplierFilter}
                  onClick={() => {
                    setSupplierFilter(sup);
                    setSupplierOpen(false);
                  }}
                  className={`block w-full truncate px-3 py-2 text-left text-sm hover:bg-gray-100 ${sup === supplierFilter ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
                >
                  {sup === 'all' ? 'All Suppliers' : sup}
                </button>
              ))}
            </div>
          )}
        </div>
</SubtabFilters>

        {/* Supplier Filter */}
        
      </div>

      {/* Demand-based purchase quantities table — fixed viewport height like Stock Levels */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[4px] border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table data-erp-table="true" className={`w-full min-w-[920px] border-collapse text-left text-[12px]${filteredRecommendations.length === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-white/90 shadow-sm">
                  <th className="px-4 py-3 font-normal">Ingredient</th>
                  <th className="px-4 py-3 font-normal">Supplier</th>
                  <th className="px-4 py-3 font-normal">Available / On Order</th>
                  <th className="px-4 py-3 font-normal">Daily Usage</th>
                  <th className="px-4 py-3 font-normal">Cover</th>
                  <th className="px-4 py-3 font-normal">Suggested Buy</th>
                  <th className="px-4 py-3 font-normal">Est. Cost</th>
                  <th className="px-4 py-3 font-normal">Sales Risk</th>
                  <th className="px-4 py-3 font-normal">Priority</th>
                  <th className="px-4 py-3 text-right font-normal">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredRecommendations.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-3 py-0 align-middle">
                      {report.recommendations.length === 0 ? (
                        <EmptyPanel row title={`All tracked items have healthy stock cover for the next ${coverDays} days.`} />
                      ) : (
                        <div className="flex flex-col items-center gap-2 py-6">
                          <EmptyPanel row title="No ingredients match your current search or filters." />
                          <button
                            type="button"
                            onClick={() => {
                              setSearchQuery('');
                              setPriorityFilter('all');
                              setSupplierFilter('all');
                            }}
                            className="rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-900 hover:border-black"
                          >
                            Clear filters
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredRecommendations.map((r) => (
                    <tr key={r.itemId} className="group transition-colors hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">{r.name}</div>
                        <div className="text-[11px] text-gray-500">{r.reason}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-gray-900">{r.supplierName}</div>
                        <div className="text-[11px] text-gray-500">{r.leadTimeDays}d lead</div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-gray-700">
                        {r.available} {r.unit}
                        {r.onOrder > 0 && <span className="ml-1 text-emerald-700">(+{r.onOrder} PO)</span>}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-gray-700">
                        {r.dailyUsage} {r.unit}/d
                        <div className="text-[10px] text-gray-400">{r.usageSource === 'ledger' ? 'actual' : 'par est.'}</div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-gray-900">
                        {r.daysOfCover >= 99 ? '—' : `${r.daysOfCover}d`}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-gray-900">
                        {r.suggestedQty} {r.unit}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-gray-900">{currency(r.estimatedCost)}</td>
                      <td className="px-4 py-3 tabular-nums text-red-700">
                        {r.stockoutSalesRisk > 0 ? currency(r.stockoutSalesRisk) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex w-[72px] items-center justify-center rounded-sm border px-2 py-0.5 text-[10px] font-medium uppercase ${PRIORITY_BADGE[r.priority]}`}>
                          {r.priority}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => createDraftPOsForRows([r], r.name)}
                          className="rounded-sm border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-900 transition-colors hover:border-black hover:bg-gray-50"
                        >
                          Draft PO
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
        </div>
      </div>
    </div>
  );
}

/** Analytics -> Inventory Insights panel: Budget Optimizer, Buy-Less Warnings & Shared Ingredient Needs. */
export function SmartBuyingInsightsPanel() {
  const items = useInventoryItems();
  const batches = useBatches();
  const suppliers = useSuppliers();
  const purchaseOrders = usePurchaseOrders();
  const recipes = useRecipes();
  const productionRecipes = useProductionRecipes();
  const transactions = useTransactions();

  const [coverDays, setCoverDays] = useState(7);
  const [budgetInput, setBudgetInput] = useState<string>('');
  const [toast, setToast] = useState<string>('');

  const parsedBudget = useMemo(() => {
    const n = Number(budgetInput);
    return budgetInput.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : undefined;
  }, [budgetInput]);

  const report = useMemo(
    () =>
      computeSmartBuying({
        items,
        batches,
        suppliers,
        purchaseOrders,
        recipes,
        productionRecipes,
        transactions,
        budget: parsedBudget,
        coverDays,
      }),
    [items, batches, suppliers, purchaseOrders, recipes, productionRecipes, transactions, parsedBudget, coverDays],
  );

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3500);
  };

  const createDraftPOsForRows = (rows: SmartBuyRow[], label: string) => {
    if (!rows.length) return;
    const bySupplier = new Map<number, SmartBuyRow[]>();
    for (const r of rows) {
      const list = bySupplier.get(r.supplierId) ?? [];
      list.push(r);
      bySupplier.set(r.supplierId, list);
    }
    let created = 0;
    for (const [supplierId, group] of bySupplier.entries()) {
      const lead = Math.max(...group.map((g) => g.leadTimeDays), 2);
      createPurchaseOrder({
        supplierId,
        items: group.map((g) => ({
          itemId: g.itemId,
          itemName: g.name,
          qtyOrdered: g.suggestedQty,
          unitCost: g.unitCost,
        })),
        expectedDelivery: addDaysISO(lead),
        notes: `Created from Smart Buying (${label}, ${coverDays}d cover)`,
        status: 'Draft',
        kind: 'restock',
      });
      created += 1;
    }
    flash(`Created ${created} draft PO${created === 1 ? '' : 's'} covering ${rows.length} ingredient${rows.length === 1 ? '' : 's'}.`);
  };

  const logBuyLessSaving = (name: string, tiedUpValue: number) => {
    const saved = Math.round(tiedUpValue * 0.25);
    recordVerifiedSaving({
      category: 'buying',
      title: `Avoided overbuy on ${name}`,
      amount: saved,
      sourceTab: 'smart-buying',
      note: 'Held replenishment after Smart Buying buy-less warning',
    });
    flash(`Logged ${currency(saved)} verified saving for ${name}.`);
  };

  const budgetRows = report.budgetSelection.selected;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
      {toast && (
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Budget-based purchasing controls — pinned at top */}
      <Panel
        title="Budget-Based Purchasing Optimizer"
        subtitle="Set a cash cap and target cover days to prioritize the highest stockout-risk ingredients first."
        className="shrink-0"
      >
        <div className="grid grid-cols-1 items-end gap-3 rounded-[4px] border border-gray-200 bg-gray-50/70 p-3.5 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <label className="flex min-w-0 flex-col gap-1.5 text-[11px] font-semibold text-gray-600">
              Purchasing Budget (optional)
              <div className="flex h-10 w-full items-center overflow-hidden rounded-[4px] border border-gray-200 bg-white transition-colors focus-within:border-black">
                <span className="flex h-full shrink-0 items-center border-r border-gray-200 bg-gray-50 px-2.5 text-[11px] font-semibold text-gray-500">
                  Rs
                </span>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  placeholder={`Full: ${Math.round(report.totalSuggestedSpend).toLocaleString()}`}
                  className="h-full w-full bg-transparent px-3 text-xs font-medium tabular-nums text-gray-900 placeholder:text-gray-400 focus:outline-none"
                />
              </div>
            </label>
            <label className="flex min-w-0 flex-col gap-1.5 text-[11px] font-semibold text-gray-600">
              Target Cover (days)
              <div className="flex h-10 w-full items-center overflow-hidden rounded-[4px] border border-gray-200 bg-white transition-colors focus-within:border-black">
                <input
                  type="number"
                  min={3}
                  max={30}
                  value={coverDays}
                  onChange={(e) => setCoverDays(Math.max(3, Math.min(30, Number(e.target.value) || 7)))}
                  className="h-full w-full bg-transparent px-3 text-xs font-semibold tabular-nums text-gray-900 focus:outline-none"
                />
                <span className="flex h-full shrink-0 items-center border-l border-gray-200 bg-gray-50 px-2.5 text-[11px] font-medium text-gray-500">
                  days
                </span>
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex h-10 items-center divide-x divide-gray-200 rounded-[4px] border border-gray-200 bg-white tabular-nums">
              <div className="flex flex-col justify-center px-3">
                <span className="text-[9.5px] font-medium uppercase leading-none tracking-wide text-gray-400">
                  Selected
                </span>
                <span className="mt-0.5 text-xs font-bold leading-tight text-gray-900">
                  {budgetRows.length} items
                </span>
              </div>
              <div className="flex flex-col justify-center px-3">
                <span className="text-[9.5px] font-medium uppercase leading-none tracking-wide text-gray-400">
                  Est. Spend
                </span>
                <span className="mt-0.5 text-xs font-bold leading-tight text-gray-900">
                  {currency(report.budgetSelection.spent)}
                </span>
              </div>
              {report.budgetSelection.deferredCount > 0 && (
                <div className="flex flex-col justify-center px-3">
                  <span className="text-[9.5px] font-medium uppercase leading-none tracking-wide text-gray-400">
                    Deferred
                  </span>
                  <span className="mt-0.5 text-xs font-bold leading-tight text-gray-900">
                    {report.budgetSelection.deferredCount}
                  </span>
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={budgetRows.length === 0}
              onClick={() =>
                createDraftPOsForRows(
                  budgetRows,
                  parsedBudget != null ? `Budget ${currency(parsedBudget)}` : 'Full Demand Plan',
                )
              }
              className="inline-flex h-10 items-center justify-center gap-2 rounded-[4px] bg-black px-4 text-xs font-semibold text-white transition-colors hover:bg-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:cursor-not-allowed disabled:opacity-40"
            >
              Create Draft POs
            </button>
          </div>
        </div>
      </Panel>

      {/* Bottom 2-column row: fixed height cards with hidden internal scrollbars & clean B&W bordered rows */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden lg:grid-cols-2">
        <div className="flex min-h-0 flex-col overflow-hidden rounded-[4px] border border-gray-200 bg-white p-4 shadow-sm">
          <div className="-mx-4 mb-3 flex shrink-0 items-start justify-between gap-2 border-b border-gray-200 px-4 pb-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">Buy-Less Warnings</h3>
              <p className="text-[11px] text-gray-500">
                High stock cover or near-expiry lots where ordering more risks waste or locked cash.
              </p>
            </div>
            <span className="shrink-0 rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-gray-700">
              {report.buyLessWarnings.length}
            </span>
          </div>
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto">
            {report.buyLessWarnings.length === 0 ? (
              <div className="flex h-full min-h-[120px] items-center justify-center rounded-[4px] border border-dashed border-gray-200 bg-gray-50/50 p-4 text-center text-xs text-gray-500">
                No surplus or over-buy warnings right now.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {report.buyLessWarnings.map((w) => (
                  <div
                    key={w.itemId}
                    className="rounded-[4px] border border-gray-200 bg-white px-3.5 py-2.5 transition-colors hover:border-gray-300 hover:bg-gray-50/60"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-semibold text-gray-900">{w.name}</span>
                        <span className="rounded-sm border border-gray-200 bg-gray-50 px-2.5 py-1 text-[10px] font-medium tabular-nums text-gray-600">
                          {w.available}/{w.parLevel} {w.unit}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                        <span className="text-[10.5px] font-medium text-gray-500">Tied-up</span>
                        <span className="text-xs font-bold text-gray-900">{currency(w.tiedUpValue)}</span>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-3 border-t border-gray-100 pt-2">
                      <p className="min-w-0 text-[11px] leading-snug text-gray-600">{w.warning}</p>
                      <button
                        type="button"
                        onClick={() => logBuyLessSaving(w.name, w.tiedUpValue)}
                        className="shrink-0 rounded-[4px] border border-gray-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-gray-900 transition-colors hover:border-black hover:bg-black hover:text-white"
                      >
                        Hold &amp; Verify Saving
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex min-h-0 flex-col overflow-hidden rounded-[4px] border border-gray-200 bg-white p-4 shadow-sm">
          <div className="-mx-4 mb-3 flex shrink-0 items-start justify-between gap-2 border-b border-gray-200 px-4 pb-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-gray-900">Shared Ingredient Needs</h3>
              <p className="text-[11px] text-gray-500">
                Ingredients used across multiple recipes/prep runs — a shortage here blocks multiple dishes at once.
              </p>
            </div>
            <span className="shrink-0 rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-gray-700">
              {report.sharedNeeds.length}
            </span>
          </div>
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto">
            {report.sharedNeeds.length === 0 ? (
              <div className="flex h-full min-h-[120px] items-center justify-center rounded-[4px] border border-dashed border-gray-200 bg-gray-50/50 p-4 text-center text-xs text-gray-500">
                Add more menu or prep recipes to surface cross-menu shared ingredients.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {report.sharedNeeds.map((s) => (
                  <div
                    key={s.itemId}
                    className="rounded-[4px] border border-gray-200 bg-white px-3.5 py-2.5 transition-colors hover:border-gray-300 hover:bg-gray-50/60"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-semibold text-gray-900">{s.name}</span>
                        <span className="rounded-sm border border-gray-200 bg-gray-50 px-2.5 py-1 text-[10px] font-medium text-gray-600">
                          {s.recipeCount} recipes
                        </span>
                        {s.atRisk && (
                          <span className="rounded-sm bg-black px-2.5 py-1 text-[10px] font-semibold text-white">
                            At Risk
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                        <span className="text-[10.5px] font-medium text-gray-500">In stock</span>
                        <span className="text-xs font-bold text-gray-900">
                          {s.available} {s.unit}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-3 border-t border-gray-100 pt-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {s.recipes.map((recipeName) => (
                          <span
                            key={recipeName}
                            className="inline-flex items-center rounded-sm border border-gray-200 bg-gray-50 px-2.5 py-1 text-[10.5px] font-medium text-gray-700"
                          >
                            {recipeName}
                          </span>
                        ))}
                      </div>
                      <span
                        className={`shrink-0 rounded-sm border px-2.5 py-1 text-[10px] font-semibold tabular-nums ${
                          s.atRisk
                            ? 'border-gray-900 bg-gray-900 text-white'
                            : 'border-gray-200 bg-gray-50 text-gray-600'
                        }`}
                      >
                        {s.daysOfCover >= 99 ? '—' : `${s.daysOfCover}d cover`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
