'use client';

// Finance → Reconciliation.
//
// There is no bank feed and no cash-drawer count in this app, so nothing outside can
// be reconciled against. What this tab does instead is check that the system agrees
// with itself: the tender re-summed from the order records against what the Financials
// rollup reports for the same day, every refund traced back to its order, and each
// supplier's billed / paid / outstanding triangle. A variance here is a real bug in
// one of the two paths — which is how the double-count and payroll-slice defects were
// found in the first place.

import { useMemo } from 'react';
import { BadgeCheck, CircleDollarSign, ShieldAlert, Ticket, Truck } from 'lucide-react';
import { Card, EmptyPanel, money } from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import {
  businessDateOf,
  usePosOrders,
  usePosRefunds,
} from '@/lib/pos-store';
import { rollupByDay, windowDays } from '@/lib/finance-rollup';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import {
  computeSupplierBalance,
  useExpenses,
  useSupplierPayments,
  useSuppliers,
} from '@/lib/inventory-store';
import {
  reconcilePayables,
  reconcileRefunds,
  reconcileTender,
  summarize,
} from '@/lib/reconciliation';

const DAYS_BACK = 30;

const HEAD = 'sticky top-0 z-10 border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm';
const TH = 'whitespace-nowrap px-3 py-3 font-normal text-center';

function VarianceCell({ value }: { value: number }) {
  if (Math.abs(value) <= 0.01) {
    return (
      <span className="inline-flex items-center gap-1 text-gray-400">
        <BadgeCheck className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
        0
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-red-100 px-2 py-0.5 font-semibold tabular-nums text-red-700">
      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
      {money(value)}
    </span>
  );
}

export default function ReconciliationScreen() {
  const orders = usePosOrders();
  const refunds = usePosRefunds();
  const suppliers = useSuppliers();
  const expenses = useExpenses();
  const payments = useSupplierPayments();

  // Cancelled tickets are dropped exactly as FinancialReport drops them, so a
  // variance can only mean the two paths disagree about something else.
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const days = useMemo(() => windowDays(-(DAYS_BACK - 1), 0), []);

  const tender = useMemo(() => {
    const rollup = rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX);
    const collectedByDay = new Map(rollup.map((r) => [r.day, r.collected]));
    const ordersByDay = new Map<string, typeof live>();
    for (const o of live) {
      const d = businessDateOf(o.createdAt);
      const bucket = ordersByDay.get(d);
      if (bucket) bucket.push(o);
      else ordersByDay.set(d, [o]);
    }
    return reconcileTender(
      days
        .map((day) => ({
          day,
          orders: ordersByDay.get(day) ?? [],
          rollupCollected: collectedByDay.get(day) ?? 0,
        }))
        // A day with no sales and no rollup figure proves nothing; showing 30 zero
        // rows would bury the days that actually moved money.
        .filter((d) => d.orders.length > 0 || d.rollupCollected !== 0),
    );
  }, [days, live, expenses]);

  const refundRows = useMemo(() => reconcileRefunds(refunds, live), [refunds, live]);
  const payableRows = useMemo(
    () =>
      reconcilePayables(
        suppliers.map((s) => {
          const bal = computeSupplierBalance(suppliers, expenses, payments, s.id);
          return {
            supplierId: s.id,
            name: s.name,
            billed: bal.billed,
            paid: bal.paid,
            outstanding: bal.outstanding,
          };
        }),
      ),
    [suppliers, expenses, payments],
  );

  const summary = useMemo(() => summarize(tender, refundRows, payableRows), [tender, refundRows, payableRows]);

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Reconciliation"
          value={summary.clean ? 'Clean' : 'Breaks found'}
          delta=""
          positive={summary.clean}
          hint={`Last ${DAYS_BACK} business days`}
        />
        <StatCard
          label="Tender breaks"
          value={String(summary.tenderBreaks)}
          delta=""
          positive={summary.tenderBreaks === 0}
          hint={`${summary.tenderRows} day${summary.tenderRows === 1 ? '' : 's'} checked`}
        />
        <StatCard
          label="Refund breaks"
          value={String(summary.refundBreaks)}
          delta=""
          positive={summary.refundBreaks === 0}
          hint={`${summary.refunds} refund${summary.refunds === 1 ? '' : 's'} traced`}
        />
        <StatCard
          label="Payable breaks"
          value={String(summary.payableBreaks)}
          delta=""
          positive={summary.payableBreaks === 0}
          hint={`${summary.suppliers} supplier${summary.suppliers === 1 ? '' : 's'} checked`}
        />
      </div>

      <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1">
        {/* 1 — tender re-summed from the orders vs the finance rollup */}
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
            <CircleDollarSign className="h-4 w-4 text-gray-400" aria-hidden="true" />
            <h3 className="text-[13.5px] font-bold text-gray-900">Tender vs Financials rollup</h3>
            <span className="ml-auto text-[11px] text-gray-400">
              cash + card + online, per business date
            </span>
          </div>
          <div className="inv-no-scrollbar overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[760px] table-fixed border-collapse text-[12px]">
              <colgroup>
                {[22, 12, 20, 20, 26].map((p, i) => <col key={i} style={{ width: `${p}%` }} />)}
              </colgroup>
              <thead>
                <tr className={HEAD}>
                  <th className={`${TH} text-left pl-16`}>Business date</th>
                  <th className={TH}>Tickets</th>
                  <th className={TH}>Tender re-summed</th>
                  <th className={TH}>Rollup collected</th>
                  <th className={`${TH} text-right pr-3`}>Variance</th>
                </tr>
              </thead>
              <tbody>
                {tender.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No sales in this window" />
                    </td>
                  </tr>
                )}
                {tender.map((r) => (
                  <tr key={r.day} className="group border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50">
                    <td className="px-3 py-3 pl-16 text-left font-semibold text-gray-900">{r.day}</td>
                    <td className={`${TH} tabular-nums text-gray-700`}>{r.tickets}</td>
                    <td className={`${TH} tabular-nums text-gray-900`}>{money(r.tenderSum)}</td>
                    <td className={`${TH} tabular-nums text-gray-700`}>{money(r.rollupCollected)}</td>
                    <td className={`${TH} text-right pr-3`}><VarianceCell value={r.variance} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* 2 — every refund traced to its order */}
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
            <Ticket className="h-4 w-4 text-gray-400" aria-hidden="true" />
            <h3 className="text-[13.5px] font-bold text-gray-900">Refunds against orders</h3>
            <span className="ml-auto text-[11px] text-gray-400">{refundRows.length} refund records</span>
          </div>
          <div className="inv-no-scrollbar overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[900px] table-fixed border-collapse text-[12px]">
              <colgroup>
                {[11, 11, 12, 12, 14, 14, 26].map((p, i) => <col key={i} style={{ width: `${p}%` }} />)}
              </colgroup>
              <thead>
                <tr className={HEAD}>
                  <th className={`${TH} text-left pl-16`}>Refund</th>
                  <th className={TH}>Order</th>
                  <th className={TH}>Method</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>Amount</th>
                  <th className={TH}>On the order</th>
                  <th className={`${TH} text-left`}>Finding</th>
                </tr>
              </thead>
              <tbody>
                {refundRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No refunds recorded" />
                    </td>
                  </tr>
                )}
                {refundRows.map((r) => (
                  <tr key={r.refundNumber} className="group border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50">
                    <td className="px-3 py-3 pl-16 text-left font-mono text-gray-900">REF-{String(r.refundNumber).padStart(4, '0')}</td>
                    <td className={`${TH} font-mono text-gray-700`}>BP-{String(r.orderNumber).padStart(5, '0')}</td>
                    <td className={`${TH} text-gray-700`}>{r.method}</td>
                    <td className={`${TH} text-gray-700`}>{r.status}</td>
                    <td className={`${TH} tabular-nums text-gray-900`}>{money(r.amount)}</td>
                    <td className={`${TH} tabular-nums text-gray-700`}>{money(r.recordedOnOrder)}</td>
                    <td className="px-3 py-3 text-left">
                      {r.problem ? (
                        <span className="text-[12px] font-semibold text-red-700">{r.problem}</span>
                      ) : (
                        <span className="text-[12px] text-gray-400">Reconciles</span>
                      )}
                    </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* 3 — supplier payable triangle */}
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
            <Truck className="h-4 w-4 text-gray-400" aria-hidden="true" />
            <h3 className="text-[13.5px] font-bold text-gray-900">Supplier payables</h3>
            <span className="ml-auto text-[11px] text-gray-400">billed − paid must equal outstanding</span>
          </div>
          <div className="inv-no-scrollbar overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[820px] table-fixed border-collapse text-[12px]">
              <colgroup>
                {[26, 18, 18, 18, 20].map((p, i) => <col key={i} style={{ width: `${p}%` }} />)}
              </colgroup>
              <thead>
                <tr className={HEAD}>
                  <th className={`${TH} text-left pl-16`}>Supplier</th>
                  <th className={TH}>Billed</th>
                  <th className={TH}>Paid</th>
                  <th className={TH}>Outstanding</th>
                  <th className={`${TH} text-right pr-3`}>Variance</th>
                </tr>
              </thead>
              <tbody>
                {payableRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No suppliers yet" />
                    </td>
                  </tr>
                )}
                {payableRows.map((r) => (
                  <tr key={r.supplierId} className="group border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50">
                    <td className="px-3 py-3 pl-16 text-left font-semibold text-gray-900">{r.name}</td>
                    <td className={`${TH} tabular-nums text-gray-700`}>{money(r.billed)}</td>
                    <td className={`${TH} tabular-nums text-emerald-600`}>{money(r.paid)}</td>
                    <td className={`${TH} tabular-nums text-gray-900`}>{money(r.outstanding)}</td>
                    <td className={`${TH} text-right pr-3`}><VarianceCell value={r.variance} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
