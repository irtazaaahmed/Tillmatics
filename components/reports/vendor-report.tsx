'use client';

/**
 * REPORTS — Vendors.
 *
 * The payable picture the stores actually keep: `supplier.outstanding` rises
 * when goods are received against a GRN, expenses may link to a supplier with a
 * real Paid/Pending/Overdue status, and `supplier-payments` settles GRN bills.
 * Every position here is `computeSupplierBalance` — the same derivation the
 * Finance ▸ Payables tab reads — so the two views cannot drift; this screen is
 * the windowed roll-up, not a second statement system (per-supplier ledgers
 * live in Payables and are deliberately not re-printed here).
 *
 * What was deleted rather than invented: on-time delivery rate (a PO stores one
 * expected date, but nothing records what actually arrived against it per
 * delivery), average days-to-pay (payments earmark receipts only when the
 * cashier linked them; unlinked payments cannot be aged), and any windowed
 * "total spend" — `supplier.totalSpend` is lifetime, and slicing it by date is
 * not something the record supports, so lifetime is stated as lifetime.
 */

import { useMemo, useState } from 'react';
import { businessDateOf } from '@/lib/pos-store';
import {
  computeSupplierAlerts,
  computeSupplierBalance,
  receiptPayable,
  useExpenses,
  usePurchaseOrders,
  useReceipts,
  useSupplierPayments,
  useSuppliers,
} from '@/lib/inventory-store';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { Meter, StatusChip } from '@/components/shared/module-ui';
import { windowDays } from '@/lib/finance-rollup';
import { cn } from '@/lib/utils';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/* table-fixed widths — see the note in financial-report.tsx. */
const SUP_COL_W = 210;
const TERMS_COL_W = 110;
const NUM_COL_W = 92;
const MONEY_COL_W = 132;
const CREDIT_COL_W = 160;
const POS_COL_W = 130;
const POSN_COL_W = 120;
const POS_MIN_W = POSN_COL_W + SUP_COL_W + POS_COL_W + MONEY_COL_W + 140 + 130;

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

const money = (n: number) => (n ? currency(n) : <span className="text-gray-300">—</span>);

const OPEN_PO: Record<string, boolean> = { Draft: true, Sent: true, Acknowledged: true, 'Partially Received': true };

export default function VendorReport({ period = '7d' }: { period?: PeriodId }) {
  const suppliers = useSuppliers();
  const liveReceipts = useReceipts();
  const expenses = useExpenses();
  const livePayments = useSupplierPayments();
  const purchaseOrders = usePurchaseOrders();

  const [range, setRange] = useState<PeriodId>(period);
  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);

  // The window is empty when neither a goods receipt nor a supplier payment
  // falls inside it — positions, alerts and purchase orders always read the
  // live stores regardless of the window.
  const empty = useMemo(
    () =>
      !liveReceipts.some((r) => daySet.has(r.dateReceived)) &&
      !livePayments.some((p) => daySet.has(p.date)),
    [liveReceipts, livePayments, daySet],
  );

  const nameOf = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);

  /* lifetime position per supplier, via the Payables tab's own derivation */
  const positions = useMemo(
    () =>
      suppliers
        .map((s) => ({ s, bal: computeSupplierBalance(suppliers, expenses, livePayments, s.id) }))
        .sort((a, b) => b.bal.outstanding - a.bal.outstanding),
    [suppliers, expenses, livePayments],
  );
  const totalOutstanding = positions.reduce((t, p) => t + p.bal.outstanding, 0);
  const totalPaidLifetime = positions.reduce((t, p) => t + p.bal.paid, 0);

  const alerts = useMemo(() => computeSupplierAlerts(suppliers, liveReceipts, expenses, livePayments), [suppliers, liveReceipts, expenses, livePayments]);
  const overdueSuppliers = new Set(alerts.filter((a) => a.kind === 'overdue').map((a) => a.supplierId)).size;

  const windowReceipts = useMemo(() => liveReceipts.filter((r) => daySet.has(r.dateReceived)), [liveReceipts, daySet]);
  const billedInWindow = windowReceipts.reduce((s, r) => s + receiptPayable(r), 0);
  const windowPayments = useMemo(() => livePayments.filter((p) => daySet.has(p.date)), [livePayments, daySet]);
  const paidInWindow = windowPayments.reduce((s, p) => s + p.amount, 0);

  const openPOs = useMemo(() => purchaseOrders.filter((po) => OPEN_PO[po.status]), [purchaseOrders]);
  const openValue = openPOs.reduce((s, po) => s + po.totalCost, 0);
  const todayIso = useMemo(() => businessDateOf(Date.now()), []);
  const latePOs = openPOs.filter((po) => po.expectedDelivery < todayIso).length;

  const kpis = [
    {
      label: 'Owed to vendors',
      value: totalOutstanding ? currency(totalOutstanding) : '—',
      delta: `${positions.filter((p) => p.bal.outstanding > 0).length} suppliers`,
      positive: totalOutstanding === 0,
      hint: 'Lifetime bills + unpaid − paid',
    },
    {
      label: 'Billed in window',
      value: billedInWindow ? currency(billedInWindow) : '—',
      delta: `${windowReceipts.length} receipt${windowReceipts.length === 1 ? '' : 's'}`,
      positive: true,
      hint: 'Accepted qty × stored cost',
    },
    {
      label: 'Paid in window',
      value: paidInWindow ? currency(paidInWindow) : '—',
      delta: `${windowPayments.length} payment${windowPayments.length === 1 ? '' : 's'}`,
      positive: true,
      hint: 'Never double-counted in expenses',
    },
    {
      label: 'New payable this window',
      value: billedInWindow || paidInWindow ? currency(billedInWindow - paidInWindow) : '—',
      delta: billedInWindow - paidInWindow > 0 ? 'owing grew' : 'owing shrank',
      positive: billedInWindow - paidInWindow <= 0,
      hint: 'Receipts less cash handed over',
    },
    {
      label: 'Open POs',
      value: `${openPOs.length}`,
      delta: openValue ? currency(openValue) : 'no value',
      positive: latePOs === 0,
      hint: `${latePOs} past expected delivery`,
    },
    {
      label: 'Payables alerts',
      value: `${alerts.length}`,
      delta: `${overdueSuppliers} overdue`,
      positive: alerts.length === 0,
      hint: 'Overdue / near / over limit',
    },
  ];

  const noSuppliers = suppliers.length === 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>
      </div>

      <ReportControls
        description="What each vendor is owed, what the window billed and paid, and which orders are still open — all from the payable records Finance ▸ Payables maintains."
        period={range}
        onPeriodChange={setRange}
      />

      <Panel title="Supplier positions" subtitle="balances are the live lifetime derivation; the window below only filters receipts, payments and POs">
          <div className="min-h-0 max-h-[480px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
            <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: 1020 }}>
              <colgroup>
                <col style={{ width: SUP_COL_W }} />
                <col style={{ width: TERMS_COL_W }} />
                <col style={{ width: MONEY_COL_W }} />
                <col style={{ width: MONEY_COL_W }} />
                <col style={{ width: MONEY_COL_W }} />
                <col style={{ width: CREDIT_COL_W }} />
                <col />
              </colgroup>
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="px-3 py-3 text-left font-normal">Supplier</th>
                  <th className="px-3 py-3 text-left font-normal">Terms</th>
                  <th className="px-3 py-3 text-right font-normal">Billed</th>
                  <th className="px-3 py-3 text-right font-normal">Paid</th>
                  <th className="px-3 py-3 text-right font-normal">Outstanding</th>
                  <th className="px-3 py-3 text-left font-normal">Credit limit</th>
                  <th className="px-3 py-3 text-left font-normal">Alerts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {noSuppliers ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No suppliers are on file, so there are no payables to report." />
                    </td>
                  </tr>
                ) : (
                positions.map(({ s, bal }) => {
                  const mine = alerts.filter((a) => a.supplierId === s.id);
                  const util = s.creditLimit > 0 ? bal.outstanding / s.creditLimit : null;
                  return (
                    <tr key={s.id} className="group transition-colors hover:bg-gray-100">
                      <td className="px-3 py-3 text-left">
                        <div className="font-medium text-gray-900">{s.name}</div>
                        <div className="text-[11px] text-gray-400">
                          {s.active ? 'active' : 'inactive'} · rating {s.rating}
                          {s.contactPerson ? ` · ${s.contactPerson}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-left text-gray-500">{s.paymentTerms || <span className="text-gray-300">—</span>}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-700">{money(bal.billed)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-700">{money(bal.paid)}</td>
                      <td className={cn('px-3 py-3 text-right font-semibold tabular-nums', bal.outstanding > 0 ? 'text-gray-900' : 'text-gray-300')}>
                        {bal.outstanding > 0 ? currency(bal.outstanding) : '—'}
                      </td>
                      <td className="px-3 py-3 text-left">
                        {util === null ? (
                          <span className="text-[11px] text-gray-400">no limit set</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <Meter value={bal.outstanding} max={s.creditLimit} tone={util > 1 ? 'red' : util >= 0.9 ? 'amber' : 'emerald'} />
                            <span className="whitespace-nowrap text-[11px] tabular-nums text-gray-500">{Math.round(util * 100)}%</span>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-left">
                        {mine.length === 0 ? (
                          <span className="text-[11px] text-gray-300">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {mine.map((a) => (
                              <StatusChip key={`${a.kind}-${a.detail}`} tone={a.kind === 'overdue' ? 'bad' : 'warn'} label={a.kind === 'near-limit' ? 'near limit' : a.kind} />
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-300 bg-gray-50">
                  <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">All suppliers</td>
                  <td />
                  <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(positions.reduce((s, p) => s + p.bal.billed, 0))}</td>
                  <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(totalPaidLifetime)}</td>
                  <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(totalOutstanding)}</td>
                  <td colSpan={2} className="px-3 py-3 text-left text-[11px] text-gray-500">{suppliers.length} on file · {suppliers.filter((s) => s.active).length} active</td>
                </tr>
              </tfoot>
            </table>
          </div>
      </Panel>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {empty ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
            <p className="text-sm font-semibold text-gray-900">No data yet</p>
            <p className="max-w-md text-xs leading-relaxed text-gray-500">
              Once goods are received or a supplier is paid in this window, the purchase activity appears here.
            </p>
          </div>
        ) : (
        <Panel title="Goods received in window" subtitle={`${opt.label} · payable uses the Payables rule: accepted qty × stored cost, damaged-aware per the receipt's own setting`}>
            <div className="min-h-0 max-h-[420px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
              <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]">
                <colgroup>
                  <col style={{ width: POSN_COL_W }} />
                  <col />
                  <col style={{ width: 120 }} />
                  <col style={{ width: NUM_COL_W }} />
                  <col style={{ width: MONEY_COL_W }} />
                </colgroup>
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="px-3 py-3 text-left font-normal">Receipt</th>
                    <th className="px-3 py-3 text-left font-normal">Supplier</th>
                    <th className="px-3 py-3 text-left font-normal">Date</th>
                    <th className="px-3 py-3 text-center font-normal">Lines</th>
                    <th className="px-3 py-3 text-right font-normal">Payable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {windowReceipts.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="Nothing was received against a supplier in this window." />
                      </td>
                    </tr>
                  ) : (
                  [...windowReceipts]
                    .sort((a, b) => (a.dateReceived < b.dateReceived ? 1 : -1))
                    .map((r) => (
                      <tr key={r.id} className="group transition-colors hover:bg-gray-100">
                        <td className="px-3 py-3 text-left font-medium text-gray-900">{r.receiptNumber}</td>
                        <td className="truncate px-3 py-3 text-left text-gray-700" title={nameOf.get(r.supplierId) ?? ''}>
                          {nameOf.get(r.supplierId) ?? <span className="text-gray-400">supplier no longer on file</span>}
                        </td>
                        <td className="px-3 py-3 text-left text-gray-500">{dayLabel(r.dateReceived)}</td>
                        <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.items.length}</td>
                        <td className="px-3 py-3 text-right tabular-nums text-gray-900">{money(receiptPayable(r))}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-gray-300 bg-gray-50">
                    <td colSpan={4} className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Billed this window</td>
                    <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(billedInWindow)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
        </Panel>
        )}

        <Panel title="Open purchase orders" subtitle="not yet fully received and not cancelled — due-ness reads the stored expected-delivery date">
            <div className="min-h-0 max-h-[420px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
              <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: POS_MIN_W }}>
                <colgroup>
                  <col style={{ width: POSN_COL_W }} />
                  <col />
                  <col style={{ width: POS_COL_W }} />
                  <col style={{ width: MONEY_COL_W }} />
                  <col style={{ width: 140 }} />
                  <col style={{ width: 130 }} />
                </colgroup>
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="px-3 py-3 text-left font-normal">PO</th>
                    <th className="px-3 py-3 text-left font-normal">Supplier</th>
                    <th className="px-3 py-3 text-left font-normal">Status</th>
                    <th className="px-3 py-3 text-right font-normal">Value</th>
                    <th className="px-3 py-3 text-left font-normal">Expected</th>
                    <th className="px-3 py-3 text-left font-normal">Raised</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {openPOs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No purchase orders are open right now." />
                      </td>
                    </tr>
                  ) : (
                  [...openPOs]
                    .sort((a, b) => (a.expectedDelivery < b.expectedDelivery ? -1 : 1))
                    .map((po) => {
                      const late = po.expectedDelivery < todayIso;
                      return (
                        <tr key={po.id} className="group transition-colors hover:bg-gray-100">
                          <td className="px-3 py-3 text-left font-medium text-gray-900">{po.poNumber}</td>
                          <td className="truncate px-3 py-3 text-left text-gray-700" title={nameOf.get(po.supplierId) ?? ''}>
                            {nameOf.get(po.supplierId) ?? <span className="text-gray-400">supplier no longer on file</span>}
                          </td>
                          <td className="px-3 py-3 text-left">
                            <StatusChip tone={po.status === 'Partially Received' ? 'warn' : 'idle'} label={po.status} />
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums text-gray-900">{money(po.totalCost)}</td>
                          <td className={cn('px-3 py-3 text-left tabular-nums', late ? 'font-medium text-red-600' : 'text-gray-500')}>
                            {dayLabel(po.expectedDelivery)}{late ? ' · late' : ''}
                          </td>
                          <td className="px-3 py-3 text-left text-gray-500">{po.createdAt}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-gray-300 bg-gray-50">
                    <td colSpan={3} className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Committed, not yet received</td>
                    <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(openValue)}</td>
                    <td colSpan={2} className="px-3 py-3 text-left text-[11px] text-gray-500">{openPOs.length} open</td>
                  </tr>
                </tfoot>
              </table>
            </div>
        </Panel>
      </div>

      <p className="text-[11px] leading-4 text-gray-400">
        Payable math lives in one place: `computeSupplierBalance` (GRN accrual + unpaid linked expenses − payments, floored at zero) — the
        identical function the Finance ▸ Payables statements read, so this roll-up cannot disagree with them. Supplier payments settle
        goods-receipt bills, which are never posted into the expense list; that is why the Ledger tab counts them as cash out and the
        Financials tab shows them informationally, without double-counting either way.
      </p>
    </div>
  );
}
