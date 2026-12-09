'use client';


import { StatCard } from '@/components/reports/report-ui';
import { FloatingSelect } from '@/components/cashier/floating-select';

/**
 * Admin → Actions
 *
 * The manager's to-do list, derived live from the stores that own each record
 * (see lib/action-rollup.ts for every signal and the export it reads). There
 * is deliberately no acknowledgement state: a checklist you can tick is a
 * second record of what is outstanding, and it starts disagreeing with the
 * HACCP log, the licence register and the claim register the day it is saved.
 * A row leaves this screen when the work behind it leaves the store — a
 * corrective action recorded, a licence renewed, a claim paid.
 *
 * Every row is navigable: the deep link goes to the tab that OWNS the record,
 * through the same `pos:navigate` the sidebar and the Notifications feed use.
 */

import { useMemo, useState } from 'react';
import { CheckCheck, CircleAlert, ClipboardList, Search, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { ACTION_GROUP_LABEL, deriveActions, type ActionGroup, type ActionRow } from '@/lib/action-rollup';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { useHaccp } from '@/lib/haccp-store';
import { useCertifications } from '@/lib/certification-store';
import { useLicences } from '@/lib/licence-store';
import { useRecall } from '@/lib/recall-store';
import { useExpenseClaims } from '@/lib/expense-claim-store';
import { useReviews } from '@/lib/review-store';
import { useStaff } from '@/lib/staff-store';
import {
  useBatches,
  useInventoryItems,
  useProductionRecipes,
  usePurchaseOrders,
  useRecipes,
  useSupplierAlerts,
  useSuppliers,
  useTransactions,
  useWastage,
} from '@/lib/inventory-store';
import { formatMoney, usePosNotifications, usePosOrders, usePosRefunds } from '@/lib/pos-store';
import { usePosCatalogProducts } from '@/lib/pos-products';
import { useComplaints, useCustomers, useFeedback } from '@/lib/crm-store';
import { resolveKind } from '@/lib/notifications';
import {
  computeCustomerIntelligence,
  computeMenuIntelligence,
  computePrioritizedDecisionTasks,
  computeSmartBuying,
  computeWasteVariance,
} from '@/lib/decision-engine';

const GROUP_ORDER: ActionGroup[] = ['quality', 'people', 'stock', 'till'];

export default function ActionsScreen({
  range,
  onOpen,
}: {
  range?: RangeId;
  /** Opens the admin tab the signal belongs to — the shell's own handler. */
  onOpen?: (tab: string) => void;
}) {
  const [selectedGroup, setSelectedGroup] = useState('all');
  const [query, setQuery] = useState('');
  const [urgentOnly, setUrgentOnly] = useState(false);
  const haccp = useHaccp();
  const certs = useCertifications();
  const staff = useStaff();
  const licences = useLicences();
  const { cases } = useRecall();
  const { claims } = useExpenseClaims();
  const reviews = useReviews();
  const stock = useInventoryItems();
  const batches = useBatches();
  const suppliers = useSuppliers();
  const purchaseOrders = usePurchaseOrders();
  const recipes = useRecipes();
  const productionRecipes = useProductionRecipes();
  const transactions = useTransactions();
  const wastage = useWastage();
  const supplierAlerts = useSupplierAlerts();
  const orders = usePosOrders();
  const refunds = usePosRefunds();
  const products = usePosCatalogProducts();
  const customers = useCustomers();
  const feedback = useFeedback();
  const complaints = useComplaints();
  const notifications = usePosNotifications();

  const rows = useMemo(() => {
    // `urgent` is the Notifications screen's own rule: unread, critical or
    // warning, resolved through the one registry — never a second opinion.
    const tillAlerts = notifications.map((n) => {
      const priority = resolveKind(n.type).priority;
      return { ts: n.timestamp, urgent: !n.read && (priority === 'critical' || priority === 'warning') };
    });
    const baseRows = deriveActions(
      {
        points: haccp.points,
        readings: haccp.readings,
        certs,
        staff,
        licences,
        recalls: cases,
        claims,
        reviews,
        stock: stock.map((i) => ({ name: i.name, status: i.status })),
        supplierAlerts,
        tillAlerts,
      },
      { eventWindow: getListWindow(range) },
    );

    const smartBuying = computeSmartBuying({
      items: stock,
      batches,
      suppliers,
      purchaseOrders,
      recipes,
      productionRecipes,
      transactions,
    });
    const menuIntel = computeMenuIntelligence({ products, recipes, items: stock, batches, orders });
    const wasteVariance = computeWasteVariance({ items: stock, recipes, orders, transactions, wastage });
    const customerIntel = computeCustomerIntelligence({ customers, feedback, complaints, refunds });
    const decisionRows: ActionRow[] = computePrioritizedDecisionTasks({
      smartBuying,
      menuIntel,
      wasteVariance,
      customerIntel,
    }).map((t) => ({
      id: `decision-${t.id}`,
      group: t.category === 'complaint' ? 'quality' : t.category === 'margin' ? 'till' : 'stock',
      tone: t.urgency === 'critical' ? 'bad' : t.urgency === 'high' ? 'warn' : 'idle',
      title: t.title,
      detail: t.detail,
      count: 1,
      amount: t.impactRupees > 0 ? t.impactRupees : undefined,
      tab: t.tab,
      actionLabel: t.actionLabel,
    }));

    return [...baseRows, ...decisionRows];
  }, [
    haccp.points,
    haccp.readings,
    certs,
    staff,
    licences,
    cases,
    claims,
    reviews,
    stock,
    batches,
    suppliers,
    purchaseOrders,
    recipes,
    productionRecipes,
    transactions,
    wastage,
    supplierAlerts,
    orders,
    refunds,
    products,
    customers,
    feedback,
    complaints,
    notifications,
    range,
  ]);

  const open = (tab: string) => {
    if (onOpen) onOpen(tab);
    else window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
  };

  const byId = (id: string) => rows.find((r) => r.id === id);
  const badCount = rows.filter((r) => r.tone === 'bad').length;
  const claimsOwed = (byId('claims-payout')?.amount ?? 0) + (byId('claims-pending')?.amount ?? 0);
  const reorderBreaches = (byId('stock-out')?.count ?? 0) + (byId('stock-low')?.count ?? 0);

  const grouped = useMemo(() => {
    const rank = { bad: 0, warn: 1, idle: 2 } as const;
    return GROUP_ORDER.map((group) => ({
      group,
      rows: rows
        .filter((r) => r.group === group)
        .sort((a, b) => rank[a.tone] - rank[b.tone] || b.count - a.count),
    })).filter((g) => g.rows.length > 0);
  }, [rows]);

  const visibleGroups = grouped.map((section) => ({
    ...section,
    rows: section.rows.filter((row) =>
      (selectedGroup === 'all' || row.group === selectedGroup) &&
      (!urgentOnly || row.tone === 'bad') &&
      [row.title, row.detail].some((text) => text.toLowerCase().includes(query.trim().toLowerCase())),
    ),
  })).filter((section) => section.rows.length > 0);

  const visibleCount = visibleGroups.reduce((total, section) => total + section.rows.length, 0);
  const metrics = [
    { label: 'Open actions', value: String(rows.length), hint: 'Across all departments', icon: ClipboardList },
    { label: 'Urgent actions', value: String(badCount), hint: 'Requires immediate review', icon: CircleAlert },
    { label: 'Claims to pay', value: formatMoney(claimsOwed), hint: 'Submitted and approved', icon: CheckCheck },
    { label: 'Stock alerts', value: String(reorderBreaches), hint: 'Below reorder level', icon: SlidersHorizontal },
  ];

  return (
    <div className="dashboard-subpage flex h-full min-h-0 min-w-0 flex-col gap-4 text-foreground">
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 xl:grid-cols-4">
        {metrics.map(({ label, value, hint, icon }, index) => (
          <StatCard key={label} label={label} value={value} hint={hint} icon={icon} delta="" positive={index !== 1 || badCount === 0} />
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">

          <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
            <div className="relative min-w-0 basis-56 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input type="text" aria-label="Search actions" placeholder="Search actions..." value={query} onChange={(event) => setQuery(event.target.value)} className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400" />
            </div>
            <span className="inline-flex w-full shrink-0 sm:w-40">
              <FloatingSelect value={selectedGroup} placeholder="All departments" ariaLabel="Filter by department" hideCheck liveOrdersTrigger options={[{ value: 'all', label: 'All departments' }, ...GROUP_ORDER.map((group) => ({ value: group, label: ACTION_GROUP_LABEL[group] }))]} onChange={setSelectedGroup} />
            </span>
            <span className="inline-flex w-full shrink-0 sm:w-40">
              <FloatingSelect value={urgentOnly ? 'urgent' : 'all'} placeholder="All priorities" ariaLabel="Filter by urgency" hideCheck liveOrdersTrigger options={[{ value: 'all', label: 'All priorities' }, { value: 'urgent', label: 'Urgent only' }]} onChange={(value) => setUrgentOnly(value === 'urgent')} />
            </span>
          </div>
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto rounded-2xl border border-gray-200 bg-white px-4 py-3 shadow-sm">
            {visibleCount === 0 ? (
              <div className="flex min-h-64 h-full flex-col items-center justify-center px-6 py-12 text-center">
                <div className="mb-4 rounded-full bg-muted p-4"><ShieldCheck aria-hidden="true" className="h-6 w-6 text-muted-foreground" /></div>
                <h3 className="text-sm font-semibold">{rows.length ? 'No matching actions' : 'Everything is up to date'}</h3>
                <p className="mt-2 max-w-64 text-xs leading-relaxed text-muted-foreground">{rows.length ? 'Try another search, department, or urgency filter.' : 'Tasks will appear here when something needs your attention.'}</p>
                {rows.length > 0 && <button type="button" onClick={() => { setQuery(''); setSelectedGroup('all'); setUrgentOnly(false); }} className="mt-4 text-xs font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">Clear filters</button>}
              </div>
            ) : visibleGroups.map(({ group, rows: groupRows }) => (
              <section key={group} aria-label={ACTION_GROUP_LABEL[group]}>
                <ul className="mb-3 space-y-2 pb-1">
                  {groupRows.map((row) => (
                    <li key={row.id} className="group flex flex-wrap items-center gap-3 rounded border border-gray-200 bg-white p-3 shadow-[0_1px_2px_rgb(0_0_0/0.03)] transition-[border-color,box-shadow,background-color] duration-150 hover:border-gray-300 hover:bg-gray-50/40 hover:shadow-sm">
                      <div className="min-w-0 flex-1 basis-64">
                        <div className="mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10px] font-medium text-gray-400">
                          <span className="font-semibold uppercase tracking-wide text-gray-500">{ACTION_GROUP_LABEL[group]}</span>
                          <span aria-hidden="true">&bull;</span>
                          <span className="tabular-nums">{row.count} {row.count === 1 ? 'item' : 'items'}</span>
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded bg-gray-50 px-2 py-0.5 text-[10px] font-medium text-gray-600"><span className={`h-1.5 w-1.5 rounded-full ${row.tone === 'bad' ? 'bg-red-500' : row.tone === 'warn' ? 'bg-amber-500' : 'bg-gray-400'}`} />{row.tone === 'bad' ? 'Urgent' : row.tone === 'warn' ? 'Review needed' : 'For review'}</span>
                        </div>
                        <h4 className="text-[13px] font-bold leading-snug text-gray-900">{row.title}</h4>
                        <p className="mt-1 max-w-4xl whitespace-normal break-words text-xs leading-relaxed text-gray-500">{row.detail}</p>
                      </div>
                      {row.amount !== undefined && <span className="text-xs font-semibold tabular-nums text-gray-700">{formatMoney(row.amount)}</span>}
                      <button type="button" onClick={() => open(row.tab)} title={row.actionLabel} aria-label={row.actionLabel} className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center self-center border-0 bg-transparent text-gray-900 transition-colors hover:text-gray-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-400"><img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" /></button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
