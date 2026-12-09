'use client';

/**
 * FINANCE — Financials.
 *
 * Every figure is read off the live stores: settled sales from `pos:orders`, money
 * out from the expenses ledger, vendor cash from the supplier ledger. The screen used
 * to plot a hardcoded `BASE_MONTHS` array scaled by the period length; nothing here
 * is scaled from a baseline anymore.
 *
 * All arithmetic lives in `lib/finance-rollup.ts`, which has its own runnable check
 * (`__tests__/finance-rollup.check.mjs`) — this file only decides what to print.
 */

import { useMemo, useState } from 'react';
import { businessDateOf, usePosOrders } from '@/lib/pos-store';
import { useExpenses, useSupplierPayments } from '@/lib/inventory-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { givenBackOf, rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { cn } from '@/lib/utils';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/** Column widths are JS constants because the table is `table-fixed`: under auto
 *  layout a width is only a suggestion, so this is the only place a column's real
 *  width can live. Same reason `MusterRoll` and the Employees table keep theirs. */
const DATE_COL_W = 128;
const TICKETS_COL_W = 84;
const MONEY_COL_W = 124;
const TABLE_MIN_W = DATE_COL_W + TICKETS_COL_W + MONEY_COL_W * 7;

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

const money = (n: number) => (n ? currency(n) : <span className="text-gray-300">—</span>);

export default function FinancialReport({ period = '7d' }: { period?: PeriodId }) {
  const orders = usePosOrders();
  const expenses = useExpenses();
  const payments = useSupplierPayments();

  // Cancelled tickets are dropped exactly as `lib/pos-analytics` drops them, so the
  // two screens never disagree about what a sale was worth.
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const [range, setRange] = useState<PeriodId>(period);

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const inWindow = useMemo(() => new Set(days), [days]);

  // The window is empty when no settled ticket and no expense falls inside it —
  // the page then says so instead of printing a zero ledger.
  const emptyWindow = useMemo(
    () =>
      !live.some((o) => inWindow.has(businessDateOf(o.createdAt))) &&
      !expenses.some((e) => inWindow.has(e.date)),
    [live, inWindow, expenses],
  );

  const rows = useMemo(
    () => rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX),
    [days, live, expenses],
  );
  const totals = useMemo(() => sumRows(rows), [rows]);

  // The equally-long window sitting immediately before this one, so every delta on
  // the cards is a real comparison instead of a decoration.
  const previous = useMemo(() => {
    const span = days.length;
    return sumRows(rollupByDay(windowDays(opt.startOffset + span, opt.endOffset + span), live, expenses, PAYROLL_EXPENSE_PREFIX));
  }, [days.length, live, expenses, opt.startOffset, opt.endOffset]);

  const windowOrders = useMemo(() => live.filter((o) => inWindow.has(businessDateOf(o.createdAt))), [live, inWindow]);
  const windowExpenses = useMemo(() => expenses.filter((e) => inWindow.has(e.date)), [expenses, inWindow]);
  const unpaidExpenses = windowExpenses.reduce((s, e) => (e.status === 'Paid' ? s : s + e.amount), 0);
  const giveBacks = windowOrders.reduce((s, o) => s + givenBackOf(o), 0);
  const openTickets = windowOrders.filter((o) => o.status === 'UNPAID' || o.status === 'PARTIAL').length;
  const windowPayments = payments.filter((p) => inWindow.has(p.date));
  const vendorCash = windowPayments.reduce((s, p) => s + p.amount, 0);

  const change = (cur: number, prev: number) => {
    if (!prev) return { delta: cur ? 'new' : 'flat', positive: cur >= prev };
    const pct = Math.round(((cur - prev) / prev) * 100);
    return { delta: `${pct > 0 ? '+' : ''}${pct}%`, positive: pct >= 0 };
  };

  const collectedChange = change(totals.collected, previous.collected);
  const expensesChange = change(totals.expenses, previous.expenses);
  const netChange = change(totals.net, previous.net);
  const creditChange = change(totals.onAccount, previous.onAccount);

  const kpis = [
    {
      label: 'Collected',
      value: currency(totals.collected),
      delta: collectedChange.delta,
      positive: collectedChange.positive,
      hint: `${totals.tickets} tickets · cash, card & online`,
    },
    {
      label: 'Money out',
      value: currency(totals.expenses),
      delta: expensesChange.delta,
      // Rising spend is not a win.
      positive: !expensesChange.positive,
      hint: `${currency(unpaidExpenses)} unpaid · ${currency(totals.payroll)} payroll`,
    },
    {
      label: 'Net position',
      value: currency(totals.net),
      delta: netChange.delta,
      positive: netChange.positive,
      hint: 'Collected less every expense',
    },
    {
      label: 'On account',
      value: currency(totals.onAccount),
      delta: creditChange.delta,
      // More credit handed out is not an improvement either.
      positive: !creditChange.positive,
      hint: `${openTickets} ticket${openTickets === 1 ? '' : 's'} unpaid or part-paid`,
    },
    {
      label: 'Discounts given',
      value: currency(totals.discounts),
      delta: `${totals.gross ? Math.round((totals.discounts / totals.gross) * 1000) / 10 : 0}% of gross`,
      positive: totals.discounts <= totals.gross * 0.1,
      hint: `${currency(giveBacks)} refunded or reversed`,
    },
    {
      label: 'Vendor cash',
      value: currency(vendorCash),
      delta: `${windowPayments.length} payments`,
      positive: true,
      hint: 'Already counted in money out',
    },
  ];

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
        description="Money in, money out and the day-by-day gap between them, read from the live order and expense ledgers for the window you pick."
        period={range}
        onPeriodChange={setRange}
      />

      {emptyWindow ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once money is collected or an expense is logged in this window, the day-by-day ledger appears here.
          </p>
        </div>
      ) : (
      <Panel
        title="Day by day"
        subtitle={`${opt.label} · business-day buckets · payroll is a slice of expenses, never extra`}
      >
        <div className="min-h-0 overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
          <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_W }}>
            <colgroup>
              <col style={{ width: DATE_COL_W }} />
              <col style={{ width: TICKETS_COL_W }} />
              {Array.from({ length: 7 }, (_, i) => <col key={i} style={{ width: MONEY_COL_W }} />)}
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left font-normal">Day</th>
                <th className="px-3 py-3 text-center font-normal">Tickets</th>
                <th className="px-3 py-3 text-right font-normal">Gross</th>
                <th className="px-3 py-3 text-right font-normal">Discounts</th>
                <th className="px-3 py-3 text-right font-normal">Collected</th>
                <th className="px-3 py-3 text-right font-normal">On account</th>
                <th className="px-3 py-3 text-right font-normal">Expenses</th>
                <th className="px-3 py-3 text-right font-normal">of which payroll</th>
                <th className="px-3 py-3 text-right font-normal">Net</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => (
                <tr key={r.day} className="group transition-colors hover:bg-gray-100">
                  <td className="px-3 py-3 text-left text-gray-900">{dayLabel(r.day)}</td>
                  <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.tickets || <span className="text-gray-300">—</span>}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-gray-700">{money(r.gross)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-amber-700">{money(r.discounts)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-gray-900">{money(r.collected)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-gray-500">{money(r.onAccount)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-gray-700">{money(r.expenses)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-gray-400">{money(r.payroll)}</td>
                  <td className={cn('px-3 py-3 text-right font-semibold tabular-nums', r.net < 0 ? 'text-red-600' : 'text-emerald-700')}>
                    {currency(r.net)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-300 bg-gray-50">
                <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Total</td>
                <td className="px-3 py-3 text-center text-[12px] font-bold tabular-nums text-gray-900">{totals.tickets}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(totals.gross)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(totals.discounts)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(totals.collected)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(totals.onAccount)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(totals.expenses)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-600">{currency(totals.payroll)}</td>
                <td className={cn('px-3 py-3 text-right text-[12px] font-bold tabular-nums', totals.net < 0 ? 'text-red-600' : 'text-emerald-700')}>
                  {currency(totals.net)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
      )}
    </div>
  );
}
