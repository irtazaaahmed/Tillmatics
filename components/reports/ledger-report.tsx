'use client';

/**
 * REPORTS — Ledger.
 *
 * A cash-movement journal built strictly from recorded events: each day's
 * collections (`pos:orders` tender fields), credit payments received
 * (`crm:credit-transactions`, type 'Payment Received'), completed money-moving
 * refunds (`pos:refunds`), expense lines with their real status
 * (`inventory:expenses` — the same list Financials books as money out), and
 * supplier payments (`supplier-payments`). Unpaid bills and billed-on-account
 * takings appear as MEMO rows: they move value on paper, not money, and mixing
 * them into the cash columns is exactly how ledgers start lying.
 *
 * What was deleted rather than invented: a running-balance column (the app
 * stores no opening cash position, so any starting figure would be made up),
 * and per-order refund/void cash rows for tickets whose refund carries no
 * stored tender path — void give-backs are disclosed as a figure, not journal-
 * ised as cash we cannot prove left the drawer. The accounting module keeps its
 * own double-entry workstream; this journal deliberately does not read or
 * mutate it, so the two can never disagree about the till.
 */

import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { businessDateOf, usePosOrders, usePosRefunds, type PosOrder, type PosRefund } from '@/lib/pos-store';
import { useExpenses, usePettyMovements, useSupplierPayments, type Expense, type SupplierPayment } from '@/lib/inventory-store';
import { useCreditTransactions, type CreditTransaction } from '@/lib/crm-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { collectedOf, creditOf, givenBackOf, rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { cashJournal } from '@/lib/report-queries';
import { downloadCsv } from '@/lib/csv-export';
import { cn } from '@/lib/utils';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/* table-fixed widths — see the note in financial-report.tsx. */
const DAY_COL_W = 128;
const ENTRY_COL_W = 340;
const KIND_COL_W = 108;
const MONEY_COL_W = 132;
const TABLE_MIN_W = DAY_COL_W + ENTRY_COL_W + KIND_COL_W + MONEY_COL_W * 3;

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

const money = (n: number) => (n ? currency(n) : <span className="text-gray-300">—</span>);

const KIND_LABEL: Record<string, string> = {
  collection: 'Collections',
  receipt: 'Credit in',
  refund: 'Refund',
  expense: 'Expense',
  payroll: 'Payroll',
  vendor: 'Vendor',
  bill: 'Bill (memo)',
  billed: 'On account (memo)',
};

const KIND_TONE: Record<string, string> = {
  collection: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  receipt: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  refund: 'bg-red-50 text-red-700 border-red-200',
  expense: 'bg-gray-100 text-gray-700 border-gray-200',
  payroll: 'bg-gray-100 text-gray-700 border-gray-200',
  vendor: 'bg-amber-50 text-amber-700 border-amber-200',
  bill: 'bg-white text-gray-400 border-gray-200',
  billed: 'bg-white text-gray-400 border-gray-200',
};

/** Whether any store the journal reads recorded an event on one of `days` —
 *  the same narrowing the journal rows below apply, kept as one predicate for
 *  both the ladder gate and the window gate. */
function realActivityIn(
  daySet: Set<string>,
  orders: PosOrder[],
  expenses: Expense[],
  payments: SupplierPayment[],
  credit: CreditTransaction[],
  refunds: PosRefund[],
): boolean {
  return (
    orders.some((o) => daySet.has(businessDateOf(o.createdAt))) ||
    expenses.some((e) => daySet.has(e.date)) ||
    payments.some((p) => daySet.has(p.date)) ||
    credit.some((t) => t.type === 'Payment Received' && daySet.has(t.date)) ||
    refunds.some(
      (r) =>
        r.status === 'completed' &&
        (r.method === 'cash' || r.method === 'original') &&
        daySet.has(businessDateOf(r.completedAt ?? r.createdAt)),
    )
  );
}

export default function LedgerReport({ period = '7d' }: { period?: PeriodId }) {
  const orders = usePosOrders();
  const liveExpenses = useExpenses();
  const petty = usePettyMovements();
  const livePayments = useSupplierPayments();
  const liveCredit = useCreditTransactions();
  const liveRefunds = usePosRefunds();

  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const [range, setRange] = useState<PeriodId>(period);
  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);

  // The window is empty when none of the five stores recorded an event inside
  // it — the page then says so instead of printing an empty journal.
  const empty = useMemo(
    () => !realActivityIn(daySet, live, liveExpenses, livePayments, liveCredit, liveRefunds),
    [daySet, live, liveExpenses, livePayments, liveCredit, liveRefunds],
  );

  /* one collection row per day, from the same money rules Financials uses */
  const finRows = useMemo(() => rollupByDay(days, live, [], PAYROLL_EXPENSE_PREFIX), [days, live]);
  const salesAgg = useMemo(
    () => finRows.map((r) => ({ day: r.day, tickets: r.tickets, collected: r.collected, onAccount: r.onAccount })),
    [finRows],
  );

  const windowExpenses = useMemo(() => liveExpenses.filter((e) => daySet.has(e.date)), [liveExpenses, daySet]);
  const pettyExpenseIds = useMemo(
    () => new Set(petty.filter((m) => m.kind === 'Payout' && m.expenseId != null).map((m) => m.expenseId!)),
    [petty],
  );
  const windowPayments = useMemo(() => livePayments.filter((p) => daySet.has(p.date)), [livePayments, daySet]);
  const creditIn = useMemo(
    () => liveCredit.filter((t) => t.type === 'Payment Received' && daySet.has(t.date)),
    [liveCredit, daySet],
  );
  // Only refunds whose record says the money actually went back, via a path the
  // record names. Store-credit refunds settle against customer accounts, not
  // cash, so they stay out of the journal.
  const cashRefunds = useMemo(
    () =>
      liveRefunds
        .filter((r) => r.status === 'completed' && (r.method === 'cash' || r.method === 'original'))
        .map((r) => ({
          id: r.id,
          date: businessDateOf(r.completedAt ?? r.createdAt),
          amount: r.amount,
          method: r.method,
          label: `REF-${String(r.refundNumber).padStart(2, '0')} · order ${r.orderNumber}`,
        }))
        .filter((r) => daySet.has(r.date)),
    [liveRefunds, daySet],
  );

  const journal = useMemo(
    () =>
      cashJournal({
        sales: salesAgg,
        expenses: windowExpenses,
        vendorPayments: windowPayments,
        creditReceipts: creditIn,
        refunds: cashRefunds,
        payrollPrefix: PAYROLL_EXPENSE_PREFIX,
        pettyIds: pettyExpenseIds,
      }),
    [salesAgg, windowExpenses, windowPayments, creditIn, cashRefunds, pettyExpenseIds],
  );

  /* Reconciliation against the Financials tab — every term read from the same
     stores, so the bridge closing is a fact about the data, not a fudge. */
  const finTotals = useMemo(() => sumRows(rollupByDay(days, live, liveExpenses, PAYROLL_EXPENSE_PREFIX)), [days, live, liveExpenses]);
  const unpaidBills = journal.totals.unpaidBills;
  const creditInSum = creditIn.reduce((s, t) => s + Math.abs(t.amount), 0);
  const vendorCash = windowPayments.reduce((s, p) => s + p.amount, 0);
  const refundCash = cashRefunds.reduce((s, r) => s + r.amount, 0);
  const bridge = finTotals.net + unpaidBills + creditInSum - vendorCash - refundCash;
  const bridgeGap = Math.abs(bridge - journal.totals.net) < 0.5;

  const windowOrders = useMemo(() => live.filter((o) => daySet.has(businessDateOf(o.createdAt))), [live, daySet]);
  const giveBacks = windowOrders.reduce((s, o) => s + givenBackOf(o), 0);

  const kpis = [
    {
      label: 'Money in',
      value: journal.totals.cashIn ? currency(journal.totals.cashIn) : '—',
      delta: `${journal.rows.filter((r) => r.cashIn > 0).length} events`,
      positive: true,
      hint: 'Till + credit payments received',
    },
    {
      label: 'Money out',
      value: journal.totals.cashOut ? currency(journal.totals.cashOut) : '—',
      delta: `${journal.rows.filter((r) => r.cashOut > 0).length} events`,
      positive: false,
      hint: 'Bills, payroll, vendors, refunds',
    },
    {
      label: 'Net movement',
      value: currency(journal.totals.net),
      delta: bridgeGap ? 'reconciles' : 'check window',
      positive: journal.totals.net >= 0,
      hint: 'Cash in less cash out',
    },
    {
      label: 'Credit received',
      value: creditInSum ? currency(creditInSum) : '—',
      delta: `${creditIn.length} payment${creditIn.length === 1 ? '' : 's'}`,
      positive: true,
      hint: 'Customers clearing account bills',
    },
    {
      label: 'Billed on account',
      value: journal.totals.billedOnAccount ? currency(journal.totals.billedOnAccount) : '—',
      delta: 'memo',
      positive: journal.totals.billedOnAccount === 0,
      hint: 'Sold, not yet collected',
    },
    {
      label: 'Unpaid bills',
      value: unpaidBills ? currency(unpaidBills) : '—',
      delta: 'memo',
      positive: unpaidBills === 0,
      hint: `${windowExpenses.filter((e) => e.status !== 'Paid').length} expense line${windowExpenses.filter((e) => e.status !== 'Paid').length === 1 ? '' : 's'} unpaid`,
    },
  ];

  const doExport = () =>
    downloadCsv(
      `ledger-${range}-${days[days.length - 1] ?? 'empty'}`,
      ['Day', 'Entry', 'Kind', 'Cash in', 'Cash out', 'Memo'],
      journal.rows.map((r) => [r.day, r.entry, KIND_LABEL[r.kind] ?? r.kind, r.cashIn || '', r.cashOut || '', r.memo || '']),
    );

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
        description="Every cash movement the stores recorded in the window — plus the paper-only rows (billed on account, unpaid bills) kept in their own column so the cash totals stay clean."
        period={range}
        onPeriodChange={setRange}
      />

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once money moves or a bill is recorded in this window, the cash journal appears here.
          </p>
        </div>
      ) : (
        <>
      <Panel
        title="Cash journal"
        subtitle={`${opt.label} · one row per recorded event · newest day first`}
        action={
          journal.rows.length > 0 ? (
            <button
              type="button"
              onClick={doExport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[12px] font-medium text-gray-700 transition-colors hover:bg-gray-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          ) : null
        }
      >
        <div className="min-h-0 max-h-[560px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
          <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_W }}>
            <colgroup>
              <col style={{ width: DAY_COL_W }} />
              <col style={{ width: ENTRY_COL_W }} />
              <col style={{ width: KIND_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left font-normal">Day</th>
                <th className="px-3 py-3 text-left font-normal">Entry</th>
                <th className="px-3 py-3 text-left font-normal">Kind</th>
                <th className="px-3 py-3 text-right font-normal">Cash in</th>
                <th className="px-3 py-3 text-right font-normal">Cash out</th>
                <th className="px-3 py-3 text-right font-normal">Memo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {journal.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No money moved and nothing was billed in this window." />
                  </td>
                </tr>
              ) : (
                journal.rows.map((r) => (
                  <tr key={r.key} className="group transition-colors hover:bg-gray-100">
                    <td className="px-3 py-3 text-left text-gray-900">{dayLabel(r.day)}</td>
                    <td className="truncate px-3 py-3 text-left text-gray-700" title={r.entry}>{r.entry}</td>
                    <td className="px-3 py-3 text-left">
                      <span className={cn('inline-block rounded-md border px-1.5 py-0.5 text-[10px] font-medium', KIND_TONE[r.kind] ?? 'bg-white text-gray-500 border-gray-200')}>
                        {KIND_LABEL[r.kind] ?? r.kind}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-emerald-700">{money(r.cashIn)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-red-600">{money(r.cashOut)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-400">{money(r.memo)}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-300 bg-gray-50">
                <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Total</td>
                <td />
                <td className="px-3 py-3 text-left text-[11px] text-gray-500">{journal.rows.length} rows</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(journal.totals.cashIn)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(journal.totals.cashOut)}</td>
                <td className={cn('px-3 py-3 text-right text-[12px] font-bold tabular-nums', journal.totals.net < 0 ? 'text-red-600' : 'text-emerald-700')}>
                  net {currency(journal.totals.net)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>

      <Panel
        title="Reconciliation with Financials"
        subtitle="Why this journal and the Financials tab show different nets — every term from the same stores, so the bridge either closes or says it doesn't"
      >
        <div className="overflow-hidden rounded-xl border border-gray-200">
          <table data-erp-table="true" className="w-full table-fixed border-collapse text-[12px]">
            <colgroup>
              <col />
              <col style={{ width: MONEY_COL_W }} />
            </colgroup>
            <tbody className="divide-y divide-gray-100">
              {journal.rows.length === 0 && finTotals.tickets === 0 ? (
                <tr>
                  <td colSpan={2} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="Nothing to reconcile in this window." />
                  </td>
                </tr>
              ) : (
                <>
                  <tr>
                    <td className="px-3 py-2.5 text-left text-gray-700">Financials net — collected less every expense logged (paid or not)</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{currency(finTotals.net)}</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2.5 text-left text-gray-700">+ unpaid bills — in expenses, never left the till as cash</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{money(unpaidBills)}</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2.5 text-left text-gray-700">+ credit payments received — cash the CRM books, the till lines don&apos;t hold</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{money(creditInSum)}</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2.5 text-left text-gray-700">− vendor payments — settling goods-receipt bills, which never entered the expense list</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{money(vendorCash)}</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2.5 text-left text-gray-700">− refunds paid back (completed, cash or original tender)</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{money(refundCash)}</td>
                  </tr>
                  <tr className="bg-gray-50">
                    <td className="px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">
                      = journal net movement {bridgeGap ? '' : '— does NOT close; figures above are printed as read'}
                    </td>
                    <td className={cn('px-3 py-2.5 text-right text-[12px] font-bold tabular-nums', journal.totals.net < 0 ? 'text-red-600' : 'text-emerald-700')}>
                      {currency(journal.totals.net)}
                    </td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-4 text-gray-400">
          Vendor payments settle goods received on the supplier ledger — GRNs are not posted into the expense list (checked: the only
          automatic expense postings are petty payouts and payroll runs), so they are cash out here and not double-counted. Refunds enter
          only when the record says money went back by a named path; store-credit refunds sit on customer accounts instead. Reversed
          tickets totalled {currency(giveBacks)} in this window — the amount is stored on the ticket but the return path is not, so it is
          disclosed here rather than journalled as cash. There is deliberately no running-balance column: no opening cash position is
          stored anywhere, so the first row&apos;s &quot;balance&quot; could only ever be invented.
        </p>
      </Panel>
        </>
      )}
    </div>
  );
}
