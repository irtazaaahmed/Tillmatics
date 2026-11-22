'use client';

// Finance ▸ Revenue — the money in, one row per day.
//
// Every figure is the same rollup the Overview KPIs and the Financial report read
// (lib/finance-rollup.ts), so a rupee counted here is the same rupee counted
// there: `collected` is cash + card + online actually taken, `onAccount` is the
// credit carried out of the till, `net` is collected minus expenses (a payroll
// run posts ONE expense line, so payroll is a slice of expenses and is never
// subtracted twice). Quiet days stay in the table as zero rows — a revenue ladder
// that skips them hides the quiet weeks.

import { useEffect, useMemo, useState } from 'react';
import { Scale, TrendingUp, Wallet } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { registerExportProvider } from '@/lib/csv-export';
import { RANGE_OPTIONS, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { dayShort, pctChange } from '@/lib/expense-model';
import { rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { useExpenses } from '@/lib/inventory-store';

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [116, 88, 132, 116, 132, 124, 128, 128, 132];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

export default function RevenueScreen({ range }: { range: RangeId }) {
  const orders = usePosOrders();
  const expenses = useExpenses();

  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('desc');

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => windowDays(startOffset, endOffset), [startOffset, endOffset]);

  /** Cancelled tickets are not revenue; refunds stay where the engine puts them. */
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const rows = useMemo(
    () => rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX),
    [days, live, expenses],
  );
  const totals = useMemo(() => sumRows(rows), [rows]);

  const previous = useMemo(() => {
    const span = days.length;
    return sumRows(
      rollupByDay(windowDays(startOffset + span, endOffset + span), live, expenses, PAYROLL_EXPENSE_PREFIX),
    );
  }, [days.length, live, expenses, startOffset, endOffset]);

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? rows.filter((r) =>
          [r.day, dayShort(r.day)].some((v) => (v || '').toLowerCase().includes(q)),
        )
      : rows;
    return [...filtered].sort((a, b) =>
      sort === 'asc' ? a.day.localeCompare(b.day) : b.day.localeCompare(a.day),
    );
  }, [rows, query, sort]);

  const isFiltered = query.trim() !== '';

  useEffect(
    () =>
      registerExportProvider('fin-revenue', () => ({
        filename: 'fin-revenue',
        headers: [
          'Day',
          'Tickets',
          'Gross',
          'Discounts',
          'Collected',
          'On account',
          'Expenses',
          'Payroll',
          'Net after costs',
        ],
        rows: listed.map((r) => [
          r.day,
          r.tickets,
          r.gross,
          r.discounts,
          r.collected,
          r.onAccount,
          r.expenses,
          r.payroll,
          r.net,
        ]),
      })),
    [listed],
  );

  const payrollTotal = rows.reduce((s, r) => s + r.payroll, 0);

  const kpis = [
    {
      label: 'Gross sales',
      value: formatMoney(totals.gross),
      delta: pctChange(totals.gross, previous.gross),
      positive: totals.gross >= previous.gross,
      hint: `${totals.tickets} tickets · ${RANGES.find((r) => r.id === range)?.label ?? ''}`,
      icon: TrendingUp,
    },
    {
      label: 'Collected',
      value: formatMoney(totals.collected),
      delta: pctChange(totals.collected, previous.collected),
      positive: totals.collected >= previous.collected,
      hint: 'cash + card + online taken at the till',
      icon: Wallet,
    },
    {
      label: 'On account',
      value: formatMoney(totals.onAccount),
      delta: pctChange(totals.onAccount, previous.onAccount),
      positive: totals.onAccount <= previous.onAccount,
      hint: 'billed out but not paid in',
      icon: Scale,
    },
    {
      label: 'Net after costs',
      value: formatMoney(totals.net),
      delta: pctChange(totals.net, previous.net),
      positive: totals.net >= previous.net,
      hint: `collected − expenses, payroll ${formatMoney(payrollTotal)} of it`,
      icon: TrendingUp,
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search a day…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <FilterSelect
          label="Order"
          hideLabel
          value={sort}
          onChange={setSort}
          selectClassName="w-44 shrink-0"
          options={[
            { value: 'desc', label: 'Newest day first' },
            { value: 'asc', label: 'Oldest day first' },
          ]}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            className={`w-full border-collapse text-[12px]${listed.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <colgroup>
              {COL_W.map((w, i) => (
                <col key={i} style={{ width: `${w}px` }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Day</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Tickets</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Gross</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Discounts</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Collected</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">On account</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Expenses</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Payroll</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Net</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <LiveEmptyState
                      filtered={isFiltered}
                      title="Nothing sold in this period"
                      filteredTitle="No day matches your search"
                      body={
                        <>
                          Every day the till takes an order lands here, including days that took none.
                          <br />
                          Widen the period in the banner, or clear the search.
                        </>
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map((r) => (
                  <tr key={r.day} className="group text-center transition-colors hover:bg-gray-50">
                    <td className="px-3 py-1.5 text-left align-middle">
                      <p className="whitespace-nowrap text-[12px] text-gray-900">{dayShort(r.day)}</p>
                      <p className="text-[11px] leading-tight text-gray-400">{r.day}</p>
                    </td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">{r.tickets}</td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">{formatMoney(r.gross)}</td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-500">
                      {r.discounts ? `−${formatMoney(r.discounts)}` : '—'}
                    </td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">{formatMoney(r.collected)}</td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-amber-700">
                      {r.onAccount ? formatMoney(r.onAccount) : '—'}
                    </td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">
                      {r.expenses ? formatMoney(r.expenses) : '—'}
                    </td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-500">
                      {r.payroll ? formatMoney(r.payroll) : '—'}
                    </td>
                    <td
                      className={`px-3 py-1.5 align-middle tabular-nums font-semibold ${
                        r.net < 0 ? 'text-red-600' : 'text-gray-900'
                      }`}
                    >
                      {formatMoney(r.net)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="shrink-0 text-[11px] text-gray-400">
        {rows.length} days in the window · quiet days stay listed · cancelled tickets excluded
      </p>
    </div>
  );
}
