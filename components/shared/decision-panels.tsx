'use client';

import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Flame,
  Trash2,
  TrendingDown,
} from 'lucide-react';
import { currency } from '@/components/reports/report-ui';
import {
  useBatches,
  useExpenses,
  useInventoryItems,
  useInventoryLocations,
  useTransactions,
  useProductionRecipes,
  usePurchaseOrders,
  useReceipts,
  useRecipes,
  useSupplierPayments,
  useSuppliers,
  useWastage,
} from '@/lib/inventory-store';
import {
  usePosDiscounts,
  usePosOrders,
  usePosRefunds,
} from '@/lib/pos-store';
import { toShiftDefinition, useShiftWindows } from '@/lib/shift-windows';
import { usePosCatalogProducts } from '@/lib/pos-products';
import { useComplaints, useCustomers, useFeedback } from '@/lib/crm-store';
import { useDeliveryZones } from '@/lib/delivery-zones-store';
import { useShifts, useStaff } from '@/lib/staff-store';
import { useOutlets } from '@/lib/outlet-store';
import {
  addBusinessExperiment,
  deleteVerifiedSaving,
  recordVerifiedSaving,
  updateBusinessExperiment,
  useBusinessExperiments,
  useVerifiedSavings,
  type ExperimentStatus,
  type SavingCategory,
} from '@/lib/savings-store';
import {
  computeBranchTransferOpportunities,
  computeCustomerIntelligence,
  computeDeliveryIntelligence,
  computeDiscountImpact,
  computeFinanceIntelligence,
  computeKitchenIntelligence,
  computeMarketingIntelligence,
  computeMenuIntelligence,
  computeOverviewIntelligence,
  computePrioritizedDecisionTasks,
  computeSmartBuying,
  computeStaffingSuggestions,
  computeStockRiskSignals,
  computeSupplierIntelligence,
  computeTomorrowPrep,
  computeWasteVariance,
} from '@/lib/decision-engine';

function goToTab(tab: string) {
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
}

function CardBox({
  title,
  subtitle,
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="-mx-4 mb-3 flex flex-wrap items-start justify-between gap-2 border-b border-gray-200 px-4 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
          {subtitle && <p className="text-[11px] text-gray-500">{subtitle}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

/* ============================================================================
 * 1. OVERVIEW — Top opportunities, stockout risk, cash pressure, verified savings
 * ========================================================================== */

export function OverviewDecisionStrip() {
  const items = useInventoryItems();
  const batches = useBatches();
  const suppliers = useSuppliers();
  const purchaseOrders = usePurchaseOrders();
  const recipes = useRecipes();
  const productionRecipes = useProductionRecipes();
  const transactions = useTransactions();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const wastage = useWastage();
  const orders = usePosOrders();
  const refunds = usePosRefunds();
  const products = usePosCatalogProducts();
  const customers = useCustomers();
  const feedback = useFeedback();
  const complaints = useComplaints();
  const savings = useVerifiedSavings();

  const intel = useMemo(() => {
    const smartBuying = computeSmartBuying({
      items,
      batches,
      suppliers,
      purchaseOrders,
      recipes,
      productionRecipes,
      transactions,
    });
    const menuIntel = computeMenuIntelligence({ products, recipes, items, batches, orders });
    const wasteVariance = computeWasteVariance({ items, recipes, orders, transactions, wastage });
    const customerIntel = computeCustomerIntelligence({ customers, feedback, complaints, refunds });
    const tasks = computePrioritizedDecisionTasks({ smartBuying, menuIntel, wasteVariance, customerIntel });
    const { cashForecast } = computeFinanceIntelligence({ orders, suppliers, payments, expenses, transactions });
    return computeOverviewIntelligence({ tasks, smartBuying, cashForecast, savings });
  }, [items, batches, suppliers, purchaseOrders, recipes, productionRecipes, transactions, expenses, payments, wastage, orders, refunds, products, customers, feedback, complaints, savings]);

  const pressureTone =
    intel.cashPressure.pressure === 'tight'
      ? 'text-red-700 bg-red-50 border-red-200'
      : intel.cashPressure.pressure === 'watch'
        ? 'text-amber-700 bg-amber-50 border-amber-200'
        : 'text-emerald-700 bg-emerald-50 border-emerald-200';

  return (
    <CardBox
      title="Today's Decision Summary"
      subtitle="Live opportunities, stockout sales risk, 30-day cash pressure, and verified savings."
      right={
        <button
          type="button"
          onClick={() => goToTab('smart-buying')}
          className="inline-flex items-center gap-1 rounded-md bg-black px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-gray-800"
        >
          Smart Buying <ArrowRight className="h-3 w-3" />
        </button>
      }
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3 mb-3">
        <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
            Stockout Sales Risk
          </div>
          <div className="mt-1 text-lg font-bold tabular-nums text-gray-900">{currency(intel.stockoutSalesRisk)}</div>
          <div className="text-[11px] text-gray-500">Revenue exposed from low/out-of-stock ingredients</div>
        </div>

        <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-gray-500">
            <span className="inline-flex items-center gap-1.5">
              Cash Pressure (30d)
            </span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${pressureTone}`}>
              {intel.cashPressure.pressure}
            </span>
          </div>
          <div className="mt-1 text-lg font-bold tabular-nums text-gray-900">
            {currency(intel.cashPressure.projected30dNetCash)}
          </div>
          <div className="text-[11px] text-gray-500">
            Payables {currency(intel.cashPressure.supplierPayables)} · Inflow {currency(intel.cashPressure.projected30dInflow)}
          </div>
        </div>

        <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
            Verified Savings
          </div>
          <div className="mt-1 text-lg font-bold tabular-nums text-gray-900">{currency(intel.verifiedSavingsTotal)}</div>
          <div className="text-[11px] text-gray-500">
            {intel.verifiedSavingsCount} verified action{intel.verifiedSavingsCount === 1 ? '' : 's'} logged
          </div>
        </div>
      </div>

      {intel.topOpportunities.length > 0 && (
        <div className="flex flex-col gap-2">
          {intel.topOpportunities.map((op) => (
            <div key={op.id} className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs">
              <div className="min-w-0">
                <span className="font-semibold text-gray-900">{op.title}</span>
                <span className="ml-2 text-gray-500">{op.detail}</span>
              </div>
              <button
                type="button"
                onClick={() => goToTab(op.tab)}
                className="shrink-0 rounded border border-gray-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-900 hover:border-black"
              >
                {op.actionLabel}
              </button>
            </div>
          ))}
        </div>
      )}
    </CardBox>
  );
}

/* ============================================================================
 * 2. ACTIONS — Prioritized tasks: buy, margins, waste, complaints
 * ========================================================================== */

export function ActionsDecisionSection({ onOpen }: { onOpen?: (tab: string) => void }) {
  const items = useInventoryItems();
  const batches = useBatches();
  const suppliers = useSuppliers();
  const purchaseOrders = usePurchaseOrders();
  const recipes = useRecipes();
  const productionRecipes = useProductionRecipes();
  const transactions = useTransactions();
  const wastage = useWastage();
  const orders = usePosOrders();
  const refunds = usePosRefunds();
  const products = usePosCatalogProducts();
  const customers = useCustomers();
  const feedback = useFeedback();
  const complaints = useComplaints();

  const tasks = useMemo(() => {
    const smartBuying = computeSmartBuying({
      items,
      batches,
      suppliers,
      purchaseOrders,
      recipes,
      productionRecipes,
      transactions,
    });
    const menuIntel = computeMenuIntelligence({ products, recipes, items, batches, orders });
    const wasteVariance = computeWasteVariance({ items, recipes, orders, transactions, wastage });
    const customerIntel = computeCustomerIntelligence({ customers, feedback, complaints, refunds });
    return computePrioritizedDecisionTasks({ smartBuying, menuIntel, wasteVariance, customerIntel });
  }, [items, batches, suppliers, purchaseOrders, recipes, productionRecipes, transactions, wastage, orders, refunds, products, customers, feedback, complaints]);

  const open = (tab: string) => (onOpen ? onOpen(tab) : goToTab(tab));

  const catLabel: Record<string, string> = {
    buy: 'Buy Ingredients',
    margin: 'Review Margins',
    waste: 'Investigate Waste',
    complaint: 'Follow Up Complaints',
  };

  return (
    <CardBox
      title="Prioritized Operational Tasks"
      subtitle="Ranked by rupee impact across purchasing, menu margins, kitchen waste, and guest recovery."
    >
      {tasks.length === 0 ? (
        <p className="text-xs text-gray-500">No urgent buying, margin, waste, or complaint tasks right now.</p>
      ) : (
        <div className="divide-y divide-gray-100">
          {tasks.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      t.urgency === 'critical'
                        ? 'border-red-200 bg-red-50 text-red-700'
                        : t.urgency === 'high'
                          ? 'border-amber-200 bg-amber-50 text-amber-700'
                          : 'border-gray-200 bg-gray-100 text-gray-700'
                    }`}
                  >
                    {catLabel[t.category]}
                  </span>
                  <span className="font-semibold text-gray-900">{t.title}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-gray-500">{t.detail}</p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {t.impactRupees > 0 && (
                  <span className="tabular-nums font-semibold text-gray-900">{currency(t.impactRupees)}</span>
                )}
                <button
                  type="button"
                  onClick={() => open(t.tab)}
                  className="rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-900 hover:border-black"
                >
                  {t.actionLabel}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </CardBox>
  );
}

/* ============================================================================
 * 4. INVENTORY -> PRODUCTION / PREP — Tomorrow's prep plan by shift
 * ========================================================================== */

export function TomorrowPrepPanel() {
  const productionRecipes = useProductionRecipes();
  const items = useInventoryItems();
  const batches = useBatches();
  const orders = usePosOrders();

  const plan = useMemo(
    () => computeTomorrowPrep({ productionRecipes, items, batches, orders }),
    [productionRecipes, items, batches, orders],
  );

  return (
    <CardBox
      title="Tomorrow's Prep Plan by Shift"
      subtitle={`Split derived from order timing: Morning ${Math.round(plan.shiftShare.morning * 100)}% · Evening ${Math.round(plan.shiftShare.evening * 100)}% · Night ${Math.round(plan.shiftShare.night * 100)}%.`}
    >
      {plan.items.length === 0 ? (
        <p className="text-xs text-gray-500">No active production recipes configured yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-white">
                <th className="px-3 py-2 font-medium">Prepared Item</th>
                <th className="px-3 py-2 font-medium">On Hand / Par</th>
                <th className="px-3 py-2 font-medium">Tomorrow Total</th>
                <th className="px-3 py-2 font-medium">Morning</th>
                <th className="px-3 py-2 font-medium">Evening</th>
                <th className="px-3 py-2 font-medium">Night</th>
                <th className="px-3 py-2 font-medium">Est. Input Cost</th>
                <th className="px-3 py-2 font-medium">Readiness</th>
              </tr>
            </thead>
            <tbody>
              {plan.items.map((p) => (
                <tr key={p.recipeId} className="border-b border-gray-100">
                  <td className="px-3 py-2 font-semibold text-gray-900">{p.name}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {p.onHand} / {p.parLevel} {p.unit}
                  </td>
                  <td className="px-3 py-2 tabular-nums font-semibold">
                    {p.totalTomorrowQty} {p.unit}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{p.byShift.morning} {p.unit}</td>
                  <td className="px-3 py-2 tabular-nums">{p.byShift.evening} {p.unit}</td>
                  <td className="px-3 py-2 tabular-nums">{p.byShift.night} {p.unit}</td>
                  <td className="px-3 py-2 tabular-nums">{currency(p.estimatedInputCost)}</td>
                  <td className="px-3 py-2">
                    {p.hasShortage ? (
                      <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">Raw Shortage</span>
                    ) : (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">Ready</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </CardBox>
  );
}

/* ============================================================================
 * 5. INVENTORY -> STOCK LEVELS / BATCHES — Expiry, Surplus, Likely Runouts
 * ========================================================================== */

export function StockBatchRiskStrip() {
  const items = useInventoryItems();
  const batches = useBatches();
  const transactions = useTransactions();

  const signals = useMemo(
    () => computeStockRiskSignals({ items, batches, transactions }),
    [items, batches, transactions],
  );

  const expiryTotalRisk = useMemo(
    () => signals.expiryAlerts.reduce((sum, a) => sum + (a.valueAtRisk || 0), 0),
    [signals.expiryAlerts],
  );

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {/* 1. Expiry Alerts */}
      <CardBox
        title={`Expiry Alerts (${signals.expiryAlerts.length})`}
        subtitle="Open lots expiring within 14 days"
        right={
          expiryTotalRisk > 0 ? (
            <span className="rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-red-700">
              {currency(expiryTotalRisk)} at risk
            </span>
          ) : undefined
        }
      >
        {signals.expiryAlerts.length === 0 ? (
          <div className="flex min-h-[120px] items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50/50 p-4 text-center text-xs text-gray-500">
            No lots expiring within 14 days.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {signals.expiryAlerts.slice(0, 5).map((a) => {
              const critical = a.daysLeft <= 3;
              return (
                <div
                  key={a.batchId}
                  className="flex items-center justify-between gap-2.5 rounded-lg border border-gray-200/80 bg-gray-50/60 px-3 py-2 transition-colors hover:bg-gray-50"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-gray-900">{a.itemName}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-gray-500">
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-gray-600 border border-gray-200">
                        {a.batchNo}
                      </span>
                      <span className="tabular-nums font-medium text-gray-700">{currency(a.valueAtRisk)}</span>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                      critical
                        ? 'border-red-200 bg-red-50 text-red-700'
                        : 'border-amber-200 bg-amber-50 text-amber-700'
                    }`}
                  >
                    {a.daysLeft < 0 ? `${Math.abs(a.daysLeft)}d past` : `${a.daysLeft}d left`}
                  </span>
                </div>
              );
            })}
            {signals.expiryAlerts.length > 5 && (
              <p className="pt-0.5 text-right text-[11px] font-medium text-gray-500">
                +{signals.expiryAlerts.length - 5} more expiring lots
              </p>
            )}
          </div>
        )}
      </CardBox>

      {/* 2. Likely to Run Out */}
      <CardBox
        title={`Likely to Run Out (${signals.likelyRunouts.length})`}
        subtitle="Ingredients at or near reorder / ≤4 days cover"
        right={
          <button
            type="button"
            onClick={() => goToTab('smart-buying')}
            className="inline-flex items-center gap-1 rounded-md bg-black px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-gray-800"
          >
            Smart Buying <ArrowRight className="h-3 w-3" />
          </button>
        }
      >
        {signals.likelyRunouts.length === 0 ? (
          <div className="flex min-h-[120px] items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50/50 p-4 text-center text-xs text-gray-500">
            No imminent stockouts detected.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {signals.likelyRunouts.slice(0, 5).map((r) => {
              const urgent = r.available <= 0 || r.daysLeft <= 1.5;
              return (
                <div
                  key={r.itemId}
                  className="flex items-center justify-between gap-2.5 rounded-lg border border-gray-200/80 bg-gray-50/60 px-3 py-2 transition-colors hover:bg-gray-50"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-gray-900">{r.name}</div>
                    <div className="mt-0.5 text-[10.5px] tabular-nums text-gray-500">
                      {r.available} {r.unit} remaining
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                      urgent
                        ? 'border-red-200 bg-red-50 text-red-700'
                        : 'border-amber-200 bg-amber-50 text-amber-700'
                    }`}
                  >
                    {r.daysLeft >= 99 ? 'Low' : `${r.daysLeft}d cover`}
                  </span>
                </div>
              );
            })}
            {signals.likelyRunouts.length > 5 && (
              <p className="pt-0.5 text-right text-[11px] font-medium text-gray-500">
                +{signals.likelyRunouts.length - 5} more items near reorder
              </p>
            )}
          </div>
        )}
      </CardBox>

      {/* 3. Surplus Stock */}
      <CardBox
        title={`Surplus Stock (${signals.surplusStock.length})`}
        subtitle="Items at ≥85% of par — slow down replenishment"
      >
        {signals.surplusStock.length === 0 ? (
          <div className="flex min-h-[120px] items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50/50 p-4 text-center text-xs text-gray-500">
            No over-stocked items right now.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {signals.surplusStock.slice(0, 5).map((s) => (
              <div
                key={s.itemId}
                className="rounded-lg border border-gray-200/80 bg-gray-50/60 px-3 py-2.5 transition-colors hover:bg-gray-50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-gray-900">{s.name}</span>
                  <span className="shrink-0 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-emerald-700">
                    {s.pctOfPar}% par
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-gray-500">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-200">
                    <div
                      className="h-full rounded-full bg-gray-900 transition-all"
                      style={{ width: `${Math.min(100, s.pctOfPar)}%` }}
                    />
                  </div>
                  <span className="shrink-0 font-medium text-gray-700">
                    {s.available}/{s.parLevel} {s.unit}
                  </span>
                </div>
              </div>
            ))}
            {signals.surplusStock.length > 5 && (
              <p className="pt-0.5 text-right text-[11px] font-medium text-gray-500">
                +{signals.surplusStock.length - 5} more over-stocked items
              </p>
            )}
          </div>
        )}
      </CardBox>
    </div>
  );
}

/* ============================================================================
 * 6. INVENTORY -> SUPPLIERS — Reliability, Price Increases, Delivery Performance
 * ========================================================================== */

export function SupplierIntelPanel() {
  const suppliers = useSuppliers();
  const purchaseOrders = usePurchaseOrders();
  const receipts = useReceipts();
  const items = useInventoryItems();

  const rows = useMemo(
    () => computeSupplierIntelligence({ suppliers, purchaseOrders, receipts, items }),
    [suppliers, purchaseOrders, receipts, items],
  );

  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
      <div className="inv-no-scrollbar overflow-x-auto">
        <table data-erp-table="true" className="w-full border-collapse text-[12px]">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
              <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Supplier</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Reliability</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Fill Rate</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">On-Time Delivery</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Damaged / Short</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Price Increases</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => (
              <tr key={r.supplierId} className="text-center transition-colors hover:bg-gray-50">
                <td className="px-3 py-2.5 text-left align-middle">
                  <p className="font-semibold text-gray-900">{r.name}</p>
                  <p className="text-[11px] leading-tight text-gray-400">{r.leadTimeDays}d lead time</p>
                </td>
                <td className="px-3 py-2.5 align-middle tabular-nums">
                  <span
                    className={`inline-flex w-[72px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${
                      r.reliabilityScore >= 85
                        ? 'bg-emerald-100 text-emerald-700'
                        : r.reliabilityScore >= 65
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {r.reliabilityScore}/100
                  </span>
                </td>
                <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">{r.fillRatePct}%</td>
                <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">{r.onTimePct}%</td>
                <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{r.damagedLines}</td>
                <td className="px-3 py-2.5 align-middle">
                  {r.priceIncreases.length === 0 ? (
                    <span className="inline-flex w-[72px] items-center justify-center rounded-sm bg-gray-100 px-2 py-1 text-[11px] font-medium text-gray-600">
                      Stable
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center justify-center gap-1">
                      {r.priceIncreases.map((p) => (
                        <span
                          key={p.itemName}
                          className="inline-flex items-center rounded-sm bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700"
                        >
                          {p.itemName} +{p.pctChange}%
                        </span>
                      ))}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
 * 7. INVENTORY -> WASTAGE — Actual vs Recipe Consumption & Unexplained Usage
 * ========================================================================== */

export function WasteVariancePanel() {
  const items = useInventoryItems();
  const recipes = useRecipes();
  const orders = usePosOrders();
  const transactions = useTransactions();
  const wastage = useWastage();

  const report = useMemo(
    () => computeWasteVariance({ items, recipes, orders, transactions, wastage }),
    [items, recipes, orders, transactions, wastage],
  );

  return (
    <CardBox
      title="Actual vs Recipe Consumption & Unexplained Usage"
      subtitle={`Logged wastage ${currency(report.totalLoggedWasteCost)} · Unexplained variance ${currency(report.totalUnexplainedCost)}`}
    >
      {report.rows.length === 0 ? (
        <p className="text-xs text-gray-500">No consumption or wastage variance recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-white">
                <th className="px-3 py-2 font-medium">Ingredient</th>
                <th className="px-3 py-2 font-medium">Recipe Theoretical</th>
                <th className="px-3 py-2 font-medium">Actual Drawn</th>
                <th className="px-3 py-2 font-medium">Logged Waste</th>
                <th className="px-3 py-2 font-medium">Unexplained Gap</th>
                <th className="px-3 py-2 text-right font-medium">Unexplained Cost</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.slice(0, 8).map((r) => (
                <tr key={r.itemId} className="border-b border-gray-100">
                  <td className="px-3 py-2 font-semibold text-gray-900">{r.name}</td>
                  <td className="px-3 py-2 tabular-nums">{r.theoreticalRecipeQty} {r.unit}</td>
                  <td className="px-3 py-2 tabular-nums">{r.actualConsumptionQty} {r.unit}</td>
                  <td className="px-3 py-2 tabular-nums">{r.loggedWastageQty} {r.unit}</td>
                  <td className="px-3 py-2 tabular-nums font-semibold text-red-700">
                    {r.unexplainedQty > 0 ? `${r.unexplainedQty} ${r.unit}` : '0'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">
                    {r.unexplainedCost > 0 ? currency(r.unexplainedCost) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </CardBox>
  );
}

/* ============================================================================
 * 8. CATALOG -> MENU — Margin Drops, Profit/Kitchen Min, Promo Candidates, Combos
 * ========================================================================== */

export function MenuIntelPanel({ className = '' }: { className?: string }) {
  const products = usePosCatalogProducts();
  const recipes = useRecipes();
  const items = useInventoryItems();
  const batches = useBatches();
  const orders = usePosOrders();

  const intel = useMemo(
    () => computeMenuIntelligence({ products, recipes, items, batches, orders }),
    [products, recipes, items, batches, orders],
  );

  return (
    <div className={`grid grid-cols-1 gap-3 lg:grid-cols-2 ${className}`}>
      <CardBox title="Margin Drops & Cost Pressure" subtitle="Dishes where live ingredient cost exceeds baseline or margin < 35%">
        {intel.marginDrops.length === 0 ? (
          <p className="text-xs text-gray-500">All active dishes are holding their baseline target margin.</p>
        ) : (
          <div className="divide-y divide-gray-100 text-xs">
            {intel.marginDrops.slice(0, 5).map((m) => (
              <div key={m.name} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <span className="truncate font-semibold text-gray-900">{m.name}</span>
                <span className="shrink-0 rounded-md bg-red-50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-red-700">
                  Cost {currency(m.liveCost)} / {currency(m.price)}
                  {m.marginDropPct > 0 ? ` · -${m.marginDropPct}%` : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardBox>

      <CardBox title="Profit per Kitchen Minute" subtitle="Contribution margin divided by station prep time">
        <div className="space-y-2 text-xs">
          {intel.profitPerMinute.slice(0, 5).map((p) => (
            <div key={p.name} className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50/40 px-3 py-2.5 transition-colors hover:border-gray-300 hover:bg-gray-50">
              <span className="truncate font-semibold text-gray-900">
                {p.name} <span className="mt-0.5 block font-normal text-gray-400">{p.prepMinutes} {p.prepMinutes === 1 ? 'minute' : 'minutes'} ago</span>
              </span>
              <span className="shrink-0 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-700">
                {currency(p.profitPerMinute)}/min
              </span>
            </div>
          ))}
        </div>
      </CardBox>

      <CardBox title="Promotion Candidates" subtitle="High-margin dishes with headroom for more volume">
        {intel.promotionCandidates.length === 0 ? (
          <p className="text-xs text-gray-500">No under-promoted high-margin dishes right now.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {intel.promotionCandidates.slice(0, 4).map((c) => (
              <div key={c.name} className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50/40 px-3 py-2.5 transition-colors hover:border-gray-300 hover:bg-gray-50">
                <span className="min-w-0 truncate font-semibold text-gray-900">{c.name}<span className="mt-0.5 block font-normal text-gray-400">{c.marginPct}% margin</span></span>
                <span className="shrink-0 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-gray-700">
                  {c.unitsSold} sold
                </span>
              </div>
            ))}
          </div>
        )}
      </CardBox>

      <CardBox title="Combo Suggestions" subtitle="Items frequently ordered together on the same ticket">
        {intel.comboSuggestions.length === 0 ? (
          <p className="text-xs text-gray-500">Pair suggestions appear automatically once multi-item orders accumulate.</p>
        ) : (
          <div className="divide-y divide-gray-100 text-xs">
            {intel.comboSuggestions.map((c) => (
              <div key={`${c.itemA}-${c.itemB}`} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <span className="truncate font-semibold text-gray-900">
                  {c.itemA} + {c.itemB} <span className="font-normal text-gray-400">({c.coOrders}×)</span>
                </span>
                <span className="shrink-0 rounded-md bg-gray-900 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
                  Bundle ~{currency(c.suggestedPrice)}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardBox>
    </div>
  );
}

/* ============================================================================
 * 9. CATALOG -> PRODUCTS / COMBOS — Discount Profit Preview & Ingredient Impact
 * ========================================================================== */

export function DiscountProfitPreviewPanel() {
  const products = usePosCatalogProducts();
  const recipes = useRecipes();
  const items = useInventoryItems();
  const batches = useBatches();

  const active = useMemo(() => products.filter((p) => p.status === 'Active'), [products]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [discountPct, setDiscountPct] = useState<number>(15);

  const chosen = active.find((p) => p.id === selectedId) ?? active[0];

  const preview = useMemo(() => {
    if (!chosen) return null;
    return computeDiscountImpact({
      name: chosen.name,
      basePrice: chosen.price,
      fallbackCost: chosen.cost,
      discountPct,
      recipes,
      items,
      batches,
    });
  }, [chosen, discountPct, recipes, items, batches]);

  if (!preview) return null;

  const verdictBadge =
    preview.verdict === 'loss'
      ? 'bg-red-600 text-white'
      : preview.verdict === 'thin'
        ? 'bg-amber-500 text-white'
        : 'bg-emerald-600 text-white';

  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black px-4 py-2.5 text-white">
        <div>
          <h3 className="text-[12px] font-semibold tracking-tight text-white">Discount Profit Preview &amp; Ingredient-Cost Impact</h3>
          <p className="text-[11px] text-white/65">Test any discount % against live FIFO ingredient cost before publishing a promo or combo price.</p>
        </div>
        <span className={`inline-flex items-center rounded-md px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-wide ${verdictBadge}`}>
          {preview.verdict === 'loss' ? 'Loss Risk' : preview.verdict === 'thin' ? 'Thin Margin' : 'Healthy Margin'}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Product
            <select
              value={chosen?.id ?? ''}
              onChange={(e) => setSelectedId(e.target.value)}
              className="h-9 rounded-md border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-900 outline-none focus:border-gray-900"
            >
              {active.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({currency(p.price)})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Discount (%)
            <input
              type="number"
              min={0}
              max={80}
              value={discountPct}
              onChange={(e) => setDiscountPct(Math.max(0, Math.min(80, Number(e.target.value) || 0)))}
              className="h-9 w-24 rounded-md border border-gray-300 bg-white px-2.5 text-xs font-semibold tabular-nums text-gray-900 outline-none focus:border-gray-900"
            />
          </label>
        </div>
        <div className="grid flex-1 grid-cols-2 divide-x divide-gray-200 border-t border-gray-100 pt-3 sm:grid-cols-4 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
          <div className="px-3 first:pl-0">
            <div className="text-[10.5px] font-medium text-gray-500">Discounted Price</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-gray-900">{currency(preview.discountedPrice)}</div>
          </div>
          <div className="px-3">
            <div className="text-[10.5px] font-medium text-gray-500">Ingredient Cost ({preview.costSource})</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-gray-900">{currency(preview.ingredientCost)}</div>
          </div>
          <div className="px-3">
            <div className="text-[10.5px] font-medium text-gray-500">Net Profit / Margin</div>
            <div
              className={`mt-0.5 text-sm font-bold tabular-nums ${
                preview.verdict === 'loss' ? 'text-red-600' : preview.verdict === 'thin' ? 'text-amber-600' : 'text-emerald-600'
              }`}
            >
              {currency(preview.discountedProfit)} ({preview.discountedMarginPct}%)
            </div>
          </div>
          <div className="px-3">
            <div className="text-[10.5px] font-medium text-gray-500">Volume Lift to Break Even</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-gray-900">
              {preview.breakevenExtraUnitsPct != null ? `+${preview.breakevenExtraUnitsPct}%` : 'Unprofitable'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 10. ORDERS -> LIVE ORDERS / KITCHEN — Bottlenecks, Capacity ETA, Missed Sales
 * ========================================================================== */

export function KitchenIntelStrip() {
  const orders = usePosOrders();
  const intel = useMemo(() => computeKitchenIntelligence({ orders }), [orders]);

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
          <Flame className="h-3.5 w-3.5 text-amber-600" /> Kitchen Bottleneck
        </div>
        <div className="mt-1 text-base font-bold capitalize text-gray-900">
          {intel.bottleneckStage ? `${intel.bottleneckStage} stage` : 'Flowing smoothly'}
        </div>
        <div className="mt-0.5 text-[11px] text-gray-500">
          {intel.stageCounts.map((s) => `${s.stage}: ${s.count}`).join(' · ')}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
          <Clock className="h-3.5 w-3.5 text-gray-700" /> Capacity Prep Estimate
        </div>
        <div className="mt-1 text-base font-bold tabular-nums text-gray-900">~{intel.estimatedPrepMinutes} min</div>
        <div className="mt-0.5 text-[11px] text-gray-500">{intel.activeTickets} active kitchen ticket{intel.activeTickets === 1 ? '' : 's'}</div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-500">
          <TrendingDown className="h-3.5 w-3.5 text-red-600" /> Missed / Lost Sales
        </div>
        <div className="mt-1 text-base font-bold tabular-nums text-gray-900">{currency(intel.missedSalesValue)}</div>
        <div className="mt-0.5 text-[11px] text-gray-500">{intel.missedSalesCount} cancelled, reversed, or refunded ticket{intel.missedSalesCount === 1 ? '' : 's'}</div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 11. CUSTOMERS — Return signals, 2nd-order tracking, Complaints, Recovery
 * ========================================================================== */

export function CustomerIntelStrip() {
  const customers = useCustomers();
  const feedback = useFeedback();
  const complaints = useComplaints();
  const refunds = usePosRefunds();

  const intel = useMemo(
    () => computeCustomerIntelligence({ customers, feedback, complaints, refunds }),
    [customers, feedback, complaints, refunds],
  );

  return (
    <CardBox
      title="Retention, Second-Order Tracking & Service Recovery"
      subtitle="Return rate across registered guests plus open complaints and refunded tickets needing outreach."
      right={
        <button
          type="button"
          onClick={() => goToTab('feedback')}
          className="rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-900 hover:border-black"
        >
          Open Feedback
        </button>
      }
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 mb-3 text-xs">
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
          <div className="text-[11px] text-gray-500">Second-Order Rate</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-gray-900">{intel.secondOrderRatePct}%</div>
        </div>
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
          <div className="text-[11px] text-gray-500">Returning Guests</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-gray-900">{intel.returningCustomers} / {intel.totalCustomers}</div>
        </div>
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
          <div className="text-[11px] text-gray-500">Open Complaints</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-red-700">{intel.openComplaints}</div>
        </div>
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
          <div className="text-[11px] text-gray-500">Recovery Queue</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-amber-700">{intel.recoveryQueue.length}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 text-xs">
        <div>
          <div className="mb-1.5 font-semibold text-gray-700">Awaiting 2nd Order (Top 1st-Time Guests)</div>
          {intel.awaitingSecondOrder.length === 0 ? (
            <p className="text-gray-400">No one-time customers waiting for a return visit.</p>
          ) : (
            intel.awaitingSecondOrder.slice(0, 4).map((c) => (
              <div key={c.id} className="flex justify-between py-1 border-b border-gray-100 last:border-0">
                <span className="font-medium text-gray-900">{c.name} <span className="text-gray-400">{c.phone}</span></span>
                <span className="tabular-nums text-gray-600">{currency(c.totalSpent)}</span>
              </div>
            ))
          )}
        </div>
        <div>
          <div className="mb-1.5 font-semibold text-gray-700">Service Recovery Follow-Ups</div>
          {intel.recoveryQueue.length === 0 ? (
            <p className="text-gray-400">No unaddressed complaints, low ratings, or refund recoveries.</p>
          ) : (
            intel.recoveryQueue.slice(0, 4).map((r) => (
              <div key={r.id} className="flex justify-between gap-2 py-1 border-b border-gray-100 last:border-0">
                <span className="truncate text-gray-900">
                  <strong className="font-semibold">{r.customerName}:</strong> {r.issue}
                </span>
                <span className="shrink-0 uppercase text-[10px] font-semibold text-amber-700">{r.source}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </CardBox>
  );
}

/* ============================================================================
 * 12. MARKETING / PROMOTIONS — Slow-hour offers, Promo results, Experiments
 * ========================================================================== */

export function MarketingIntelPanel() {
  const orders = usePosOrders();
  const discounts = usePosDiscounts();
  const experiments = useBusinessExperiments();

  const intel = useMemo(() => computeMarketingIntelligence({ orders, discounts }), [orders, discounts]);

  const [expName, setExpName] = useState('');
  const [expOffer, setExpOffer] = useState('');
  const [expHypo, setExpHypo] = useState('');

  const addExp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!expName.trim()) return;
    const today = new Date().toISOString().slice(0, 10);
    const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    addBusinessExperiment({
      name: expName,
      offerLabel: expOffer || 'Targeted Offer',
      hypothesis: expHypo || 'Lift slow-hour orders by 15%',
      startDate: today,
      endDate: nextWeek,
    });
    setExpName('');
    setExpOffer('');
    setExpHypo('');
  };

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      <CardBox title="Slow-Hour Offer Opportunities" subtitle="Lowest-traffic trading windows">
        <div className="flex flex-col gap-2 text-xs">
          {intel.slowHours.map((h) => (
            <div key={h.hour} className="flex items-center justify-between gap-2 border-b border-gray-100 pb-1.5 last:border-0">
              <div>
                <div className="font-semibold text-gray-900">{h.label}</div>
                <div className="text-[11px] text-gray-500">{h.suggestedOffer}</div>
              </div>
              <span className="shrink-0 tabular-nums text-gray-600">{h.orders} orders</span>
            </div>
          ))}
        </div>
      </CardBox>

      <CardBox title="Promotion Results" subtitle="Discount rule usage and net sales contribution">
        {intel.promoResults.length === 0 ? (
          <p className="text-xs text-gray-500">No active discount rules found.</p>
        ) : (
          <div className="flex flex-col gap-2 text-xs">
            {intel.promoResults.slice(0, 5).map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 border-b border-gray-100 pb-1.5 last:border-0">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-gray-900">{p.name}</div>
                  <div className="text-[11px] text-gray-500">{p.uses} uses · off {currency(p.discountGiven)}</div>
                </div>
                <span className="shrink-0 tabular-nums font-semibold text-gray-900">{currency(p.netContribution)}</span>
              </div>
            ))}
          </div>
        )}
      </CardBox>

      <CardBox title="Business Experiments" subtitle="Track menu, pricing, or slow-hour tests">
        <form onSubmit={addExp} className="mb-2.5 flex flex-col gap-1.5">
          <input
            value={expName}
            onChange={(e) => setExpName(e.target.value)}
            placeholder="Experiment name (e.g. 3–5 PM Combo)"
            className="h-8 rounded border border-gray-300 bg-white px-2.5 text-xs text-gray-900"
          />
          <div className="flex gap-1.5">
            <input
              value={expOffer}
              onChange={(e) => setExpOffer(e.target.value)}
              placeholder="Offer"
              className="h-8 flex-1 rounded border border-gray-300 bg-white px-2.5 text-xs text-gray-900"
            />
            <button type="submit" className="rounded bg-black px-2.5 text-xs font-semibold text-white hover:bg-gray-800">
              Start
            </button>
          </div>
        </form>
        {experiments.length === 0 ? (
          <p className="text-[11px] text-gray-400">No experiments logged yet.</p>
        ) : (
          <div className="flex flex-col gap-1.5 text-xs">
            {experiments.slice(0, 4).map((ex) => (
              <div key={ex.id} className="flex items-center justify-between gap-2 border-b border-gray-100 pb-1 last:border-0">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-gray-900">{ex.name}</div>
                  <div className="text-[10px] text-gray-500">{ex.offerLabel} · {ex.startDate}</div>
                </div>
                <select
                  value={ex.status}
                  onChange={(e) => updateBusinessExperiment(ex.id, { status: e.target.value as ExperimentStatus })}
                  className="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] font-semibold"
                >
                  <option value="planned">Planned</option>
                  <option value="running">Running</option>
                  <option value="won">Won</option>
                  <option value="inconclusive">Inconclusive</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </CardBox>
    </div>
  );
}

/* ============================================================================
 * 13. STAFF — Demand-based staffing suggestions
 * ========================================================================== */

export function StaffingIntelPanel() {
  const orders = usePosOrders();
  const staff = useStaff();
  const shifts = useShifts();
  const shiftWindows = useShiftWindows();
  const shiftDefinitions = useMemo(() => shiftWindows.map(toShiftDefinition), [shiftWindows]);

  const rows = useMemo(
    () => computeStaffingSuggestions({ orders, staff, shifts, shiftDefinitions }),
    [orders, staff, shifts, shiftDefinitions],
  );

  return (
    <CardBox
      title="Demand-Based Staffing Suggestions"
      subtitle="Compares active shift staffing against order load per shift window."
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {rows.map((r) => (
          <div key={r.shiftId} className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-gray-900">{r.shiftName}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                  r.verdict === 'understaffed'
                    ? 'bg-red-50 text-red-700'
                    : r.verdict === 'overstaffed'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {r.verdict}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-gray-500">{r.windowLabel} · {r.ordersInShift} orders</div>
            <div className="mt-1.5 font-medium text-gray-900">
              Scheduled: {r.scheduledStaff} → Suggested: {r.recommendedStaff}
            </div>
          </div>
        ))}
      </div>
    </CardBox>
  );
}

/* ============================================================================
 * 14. FLEET / DELIVERY — Delivery-zone contribution & delivery performance
 * ========================================================================== */

export function DeliveryIntelPanel() {
  const orders = usePosOrders();
  const { zones } = useDeliveryZones();

  const intel = useMemo(() => computeDeliveryIntelligence({ orders, zones }), [orders, zones]);

  return (
    <CardBox
      title="Delivery-Zone Contribution & Delivery Performance"
      subtitle={`${intel.totalDeliveries} delivery orders · On-time SLA ${intel.onTimePct}% · Avg time ${intel.avgDeliveryMin > 0 ? `${intel.avgDeliveryMin} min` : '—'} · Fees ${currency(intel.totalDeliveryFees)}`}
    >
      {intel.zones.length === 0 ? (
        <p className="text-xs text-gray-500">Zone contribution populates automatically as delivery orders are completed.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-white">
                <th className="px-3 py-2 font-medium">Zone</th>
                <th className="px-3 py-2 font-medium">Orders</th>
                <th className="px-3 py-2 font-medium">Revenue</th>
                <th className="px-3 py-2 font-medium">Delivery Fees</th>
                <th className="px-3 py-2 text-right font-medium">Avg Ticket</th>
              </tr>
            </thead>
            <tbody>
              {intel.zones.map((z) => (
                <tr key={z.zoneName} className="border-b border-gray-100">
                  <td className="px-3 py-2 font-semibold text-gray-900">{z.zoneName}</td>
                  <td className="px-3 py-2 tabular-nums">{z.orders}</td>
                  <td className="px-3 py-2 tabular-nums">{currency(z.revenue)}</td>
                  <td className="px-3 py-2 tabular-nums">{currency(z.fees)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{currency(z.avgTicket)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </CardBox>
  );
}

/* ============================================================================
 * 15. FINANCE — Profit by channel & Cash pressure forecast
 * ========================================================================== */

export function FinanceIntelPanel() {
  const orders = usePosOrders();
  const suppliers = useSuppliers();
  const payments = useSupplierPayments();
  const expenses = useExpenses();
  const transactions = useTransactions();

  const { channels, cashForecast } = useMemo(
    () => computeFinanceIntelligence({ orders, suppliers, payments, expenses, transactions }),
    [orders, suppliers, payments, expenses, transactions],
  );

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <CardBox title="Profit by Channel" subtitle="Net sales less COGS, discounts, and refunds across order channels">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-white">
                <th className="px-3 py-2 font-medium">Channel</th>
                <th className="px-3 py-2 font-medium">Orders</th>
                <th className="px-3 py-2 font-medium">Revenue</th>
                <th className="px-3 py-2 font-medium">Est. Profit</th>
                <th className="px-3 py-2 text-right font-medium">Margin</th>
              </tr>
            </thead>
            <tbody>
              {channels.map((c) => (
                <tr key={c.channel} className="border-b border-gray-100">
                  <td className="px-3 py-2 font-semibold text-gray-900">{c.channel}</td>
                  <td className="px-3 py-2 tabular-nums">{c.orders}</td>
                  <td className="px-3 py-2 tabular-nums">{currency(c.revenue)}</td>
                  <td className="px-3 py-2 tabular-nums font-semibold text-emerald-700">{currency(c.netProfit)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.marginPct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardBox>

      <CardBox title="30-Day Cash Pressure Forecast" subtitle="Projected collections minus unpaid supplier bills and monthly expense run-rate">
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
            <div className="text-[11px] text-gray-500">Projected 30d Inflow</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums">{currency(cashForecast.projected30dInflow)}</div>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
            <div className="text-[11px] text-gray-500">Supplier Payables</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-red-700">{currency(cashForecast.supplierPayables)}</div>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
            <div className="text-[11px] text-gray-500">30d Expense Run-Rate</div>
            <div className="mt-0.5 text-sm font-bold tabular-nums">{currency(cashForecast.monthlyExpenseRunRate)}</div>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
            <div className="text-[11px] text-gray-500">Net Cash Headroom ({cashForecast.pressure})</div>
            <div
              className={`mt-0.5 text-sm font-bold tabular-nums ${
                cashForecast.projected30dNetCash < 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {currency(cashForecast.projected30dNetCash)}
            </div>
          </div>
        </div>
      </CardBox>
    </div>
  );
}

/* ============================================================================
 * 16. BRANCHES / TRANSFERS — Transfer stock between branches before buying more
 * ========================================================================== */

export function BranchTransferIntelPanel() {
  const items = useInventoryItems();
  const locations = useInventoryLocations();
  const outletState = useOutlets();
  const [savedNotice, setSavedNotice] = useState('');

  const report = useMemo(
    () => computeBranchTransferOpportunities({ items, locations, outlets: outletState.outlets }),
    [items, locations, outletState.outlets],
  );

  const verifyTransfer = (name: string, cost: number) => {
    recordVerifiedSaving({
      category: 'transfer',
      title: `Transferred ${name} instead of new PO`,
      amount: cost,
      sourceTab: 'stock-transfer',
    });
    setSavedNotice(`Logged ${currency(cost)} transfer saving for ${name}.`);
    window.setTimeout(() => setSavedNotice(''), 3000);
  };

  return (
    <CardBox
      title="Transfer Before Purchasing More"
      subtitle={`${report.activeBranches} active branch/storage locations · Potential avoided PO spend: ${currency(report.totalAvoidedSpend)}`}
    >
      {savedNotice && <p className="mb-2 text-xs font-medium text-emerald-700">{savedNotice}</p>}
      {report.rows.length === 0 ? (
        <p className="text-xs text-gray-500">No cross-branch transfer opportunities needed before ordering.</p>
      ) : (
        <div className="divide-y divide-gray-100 text-xs">
          {report.rows.map((r) => (
            <div key={r.itemId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <span className="font-semibold text-gray-900">
                  {r.itemName} ({r.transferQty} {r.unit})
                </span>
                <span className="ml-2 text-gray-500">
                  {r.fromLocation} → {r.toLocation}
                </span>
                <div className="text-[11px] text-gray-400">{r.reason}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="tabular-nums font-semibold text-emerald-700">Save {currency(r.avoidedPurchaseCost)}</span>
                <button
                  type="button"
                  onClick={() => verifyTransfer(r.itemName, r.avoidedPurchaseCost)}
                  className="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] font-medium text-gray-900 hover:border-black"
                >
                  Verify Saving
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </CardBox>
  );
}

/* ============================================================================
 * 17. REPORTS — Detailed results & recommendation savings history
 * ========================================================================== */

export function ReportsSavingsHistoryPanel() {
  const savings = useVerifiedSavings();
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<SavingCategory>('buying');

  const total = savings.reduce((s, r) => s + r.amount, 0);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!title.trim() || !Number.isFinite(num) || num <= 0) return;
    recordVerifiedSaving({ category, title, amount: num, sourceTab: 'reports' });
    setTitle('');
    setAmount('');
  };

  return (
    <CardBox
      title="Recommendation Savings History"
      subtitle={`Total verified savings: ${currency(total)} across ${savings.length} completed action${savings.length === 1 ? '' : 's'}`}
    >
      <form onSubmit={handleAdd} className="mb-3 flex flex-wrap items-center gap-2">
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as SavingCategory)}
          className="h-8 rounded border border-gray-300 bg-white px-2 text-xs text-gray-900"
        >
          <option value="buying">Smart Buying</option>
          <option value="waste">Waste Reduction</option>
          <option value="transfer">Branch Transfer</option>
          <option value="margin">Margin Fix</option>
          <option value="staffing">Staffing</option>
          <option value="marketing">Marketing</option>
        </select>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Verified recommendation result"
          className="h-8 flex-1 min-w-[200px] rounded border border-gray-300 bg-white px-2.5 text-xs text-gray-900"
        />
        <input
          type="number"
          min={1}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Amount saved"
          className="h-8 w-32 rounded border border-gray-300 bg-white px-2.5 text-xs tabular-nums text-gray-900"
        />
        <button type="submit" className="h-8 rounded bg-black px-3 text-xs font-semibold text-white hover:bg-gray-800">
          Log Saving
        </button>
      </form>

      {savings.length === 0 ? (
        <p className="text-xs text-gray-500">No verified savings recorded yet. Actions verified in Smart Buying, Transfers, or logged here appear in this history.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-white">
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Category</th>
                <th className="px-3 py-2 font-medium">Result</th>
                <th className="px-3 py-2 font-medium">Recorded By</th>
                <th className="px-3 py-2 text-right font-medium">Verified Saving</th>
                <th className="px-3 py-2 text-right font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {savings.map((s) => (
                <tr key={s.id} className="border-b border-gray-100">
                  <td className="px-3 py-2 tabular-nums text-gray-600">{s.date}</td>
                  <td className="px-3 py-2 capitalize">{s.category}</td>
                  <td className="px-3 py-2 font-semibold text-gray-900">{s.title}</td>
                  <td className="px-3 py-2 text-gray-600">{s.createdBy}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-700">{currency(s.amount)}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => deleteVerifiedSaving(s.id)}
                      aria-label="Delete saving"
                      className="text-gray-400 hover:text-red-600"
                    >
                      <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </CardBox>
  );
}
