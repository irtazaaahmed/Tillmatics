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
import { ReceiptText, Scale, TrendingUp, Wallet } from 'lucide-react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  FINANCE_TABLE_CELL,
  FINANCE_TABLE_ROW,
  FinanceEmptyState,
  FinanceMetric,
  FinancePanel,
  FinanceTable,
  FinanceToolbar,
} from '@/components/finance/finance-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { AXIS_TICK, ChartTooltip, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { RANGE_OPTIONS, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { dayShort, pctChange } from '@/lib/expense-model';
import { rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { useExpenses } from '@/lib/inventory-store';

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [116, 88, 132, 116, 132, 124, 128, 128, 132];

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

  const chartRows = useMemo(() => [...rows].sort((a, b) => a.day.localeCompare(b.day)), [rows]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="grid w-full shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((c) => (
          <FinanceMetric key={c.label} {...c} />
        ))}
      </div>

      <FinancePanel
        title="Revenue trend"
        subtitle="Daily gross sales against net after costs"
        className="h-[228px] shrink-0"
        action={
          <div className="flex items-center gap-3 text-[10px] font-semibold text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-foreground" />Gross</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-red-500" />Net</span>
          </div>
        }
      >
        <div className="relative h-[172px] w-full text-black dark:text-white">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <ComposedChart data={chartRows} margin={{ top: 12, right: 12, left: 12, bottom: 0 }} barCategoryGap="18%">
              <CartesianGrid strokeDasharray="3 5" stroke="currentColor" className="text-gray-100 dark:text-neutral-800" vertical={false} />
              <XAxis dataKey="day" tick={{ ...AXIS_TICK, fill: 'currentColor' }} tickLine={false} axisLine={false} dy={8} minTickGap={24} tickFormatter={(day: string) => dayShort(day)} />
              <YAxis hide width={0} domain={[0, 'auto']} />
              <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} label={p.label ? dayShort(String(p.label)) : p.label} nameMap={{ gross: 'Gross sales', net: 'Net after costs' }} valueMap={{ gross: formatMoney, net: formatMoney }} />} />
              <Bar dataKey="gross" fill="currentColor" radius={[4, 4, 0, 0]} maxBarSize={30} />
              <Line type="monotone" dataKey="net" stroke="#dc2626" strokeWidth={2} dot={chartRows.length === 1 ? { r: 3 } : false} activeDot={{ r: 4 }} />
            </ComposedChart>
          </ResponsiveContainer>
          {totals.gross === 0 && totals.collected === 0 && (
            <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-muted-foreground">No sales recorded in this period</p>
          )}
        </div>
      </FinancePanel>

      <FinanceToolbar>
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search a day…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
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
      </FinanceToolbar>

      <FinancePanel className="min-h-[280px] flex-1" bodyClassName="overflow-hidden">
        <FinanceTable
          columns={[
            { label: 'Day', width: COL_W[0], align: 'left' },
            { label: 'Tickets', width: COL_W[1], align: 'center' },
            { label: 'Gross', width: COL_W[2], align: 'right' },
            { label: 'Discounts', width: COL_W[3], align: 'right' },
            { label: 'Collected', width: COL_W[4], align: 'right' },
            { label: 'On account', width: COL_W[5], align: 'right' },
            { label: 'Expenses', width: COL_W[6], align: 'right' },
            { label: 'Payroll', width: COL_W[7], align: 'right' },
            { label: 'Net', width: COL_W[8], align: 'right' },
          ]}
          caption="Daily revenue ledger for the selected period"
          ariaLabel="Daily revenue ledger"
          empty={listed.length === 0}
          className="h-full"
        >
          <tbody>
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <FinanceEmptyState
                      icon={ReceiptText}
                      title={isFiltered ? 'No day matches your search' : 'Nothing sold in this period'}
                      description={isFiltered ? 'Try a different date or clear the search to see the full period.' : 'Every day the till takes an order lands here, including days that took none. Widen the period in the banner to see more history.'}
                      action={isFiltered ? <button type="button" onClick={() => setQuery('')} className="rounded-lg bg-foreground px-4 py-2 text-xs font-semibold text-background transition-opacity hover:opacity-90">Clear search</button> : undefined}
                    />
                  </td>
                </tr>
              ) : (
                listed.map((r) => (
                  <tr key={r.day} className={`${FINANCE_TABLE_ROW} text-center even:bg-muted/30`}>
                    <td className={`${FINANCE_TABLE_CELL} text-left`}>
                      <p className="whitespace-nowrap text-[12px] font-medium text-foreground">{dayShort(r.day)}</p>
                      <p className="text-[10px] leading-tight text-muted-foreground">{r.day}</p>
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} tabular-nums text-foreground`}>{r.tickets}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-medium text-foreground`}>{formatMoney(r.gross)}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>
                      {r.discounts ? `−${formatMoney(r.discounts)}` : '—'}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>{formatMoney(r.collected)}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums ${r.onAccount ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'}`}>
                      {r.onAccount ? formatMoney(r.onAccount) : '—'}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>
                      {r.expenses ? formatMoney(r.expenses) : '—'}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>
                      {r.payroll ? formatMoney(r.payroll) : '—'}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-semibold ${r.net < 0 ? 'text-red-600 dark:text-red-400' : 'text-foreground'}`}>
                      {formatMoney(r.net)}
                    </td>
                  </tr>
                ))
              )}
          </tbody>
        </FinanceTable>
      </FinancePanel>

      <p className="shrink-0 text-[10px] text-muted-foreground">
        {rows.length} days in the window · quiet days stay listed · cancelled tickets excluded
      </p>
    </div>
  );
}
