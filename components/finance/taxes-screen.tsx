'use client';

// Finance → Taxes.
//
// Reads the tax the till actually stamped on each order — it never re-derives a
// figure from a rate, because the rate can change between two sales and a filing
// has to report what was collected, not what is configured today. Orders written
// before any rate existed carry no tax field and are counted as zero, which is the
// truth rather than a gap.

import { useMemo, useState } from 'react';
import { CircleDollarSign, Percent, ReceiptText, Scale, SearchX } from 'lucide-react';
import {
  FINANCE_TABLE_CELL,
  FINANCE_TABLE_ROW,
  FinanceEmptyState,
  FinanceMetric,
  FinancePanel,
  FinanceTable,
  FinanceToolbar,
} from '@/components/finance/finance-ui';
import { FilterSelect } from '@/components/operations/operations-ui';
import { money } from '@/components/inventory/inventory-ui';
import { dayShort } from '@/lib/expense-model';
import { getCurrency, businessDateOf, getBusinessSettings, usePosOrders } from '@/lib/pos-store';
import { taxRowsByDay, taxTotalsOf, withinDates, type TaxDayRow } from '@/lib/tax-rollup';

const COL_W = [22, 13, 17, 18, 17, 13];
const TABLE_MIN_WIDTH = 860;

const COLS = [
  { label: 'Business date', align: 'left' },
  { label: 'Orders', align: 'right' },
  { label: 'No tax charged', align: 'right' },
  { label: 'Taxable sales', align: 'right' },
  { label: 'GST collected', align: 'right' },
  { label: 'Effective rate', align: 'right' },
] as const;

const DAY_FILTERS = [
  { value: 'all', label: 'All days' },
  { value: 'taxed', label: 'Days with tax' },
  { value: 'untaxed', label: 'Days without tax' },
];

const toInputDate = (d: Date) => d.toISOString().slice(0, 10);

export default function TaxesScreen() {
  const orders = usePosOrders();
  const settings = getBusinessSettings();

  const [from, setFrom] = useState(() => toInputDate(new Date(Date.now() - 29 * 86_400_000)));
  const [to, setTo] = useState(() => toInputDate(new Date()));
  const [dayFilter, setDayFilter] = useState('all');

  const allRows = useMemo(
    () => taxRowsByDay(orders, (o) => businessDateOf(o.createdAt)),
    [orders],
  );

  const rows = useMemo(() => {
    const ranged = withinDates(allRows, (r) => r.date, from, to);
    if (dayFilter === 'taxed') return ranged.filter((r) => r.taxCollected > 0);
    if (dayFilter === 'untaxed') return ranged.filter((r) => r.taxCollected <= 0);
    return ranged;
  }, [allRows, from, to, dayFilter]);

  const totals = useMemo(() => taxTotalsOf(rows), [rows]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="grid w-full shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <FinanceMetric
          label="GST collected"
          value={money(totals.taxCollected)}
          delta=""
          positive
          hint={`${totals.orders} order${totals.orders === 1 ? '' : 's'} in range`}
          icon={CircleDollarSign}
        />
        <FinanceMetric
          label="Taxable sales"
          value={money(totals.taxableBase)}
          delta=""
          positive
          hint="Discounted subtotal, delivery excluded"
          icon={ReceiptText}
        />
        <FinanceMetric
          label="Effective rate"
          value={`${totals.effectiveRatePct}%`}
          delta=""
          positive
          hint={`Configured rate now: ${settings.taxRatePct}%`}
          icon={Scale}
        />
        <FinanceMetric
          label="No tax charged"
          value={String(totals.untaxedOrders)}
          delta=""
          positive={totals.untaxedOrders === 0}
          hint="Orders sold at 0%"
          icon={Percent}
        />
      </div>

      {settings.taxRatePct <= 0 && (
        <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 dark:border-amber-900 dark:bg-amber-950/40">
          <Percent className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <p className="text-[12px] text-amber-900 dark:text-amber-200">
            No GST rate is set, so the till is adding{' '}
            <span className="font-semibold">{getCurrency().symbol} 0</span> to every sale. Set one in{' '}
            <span className="font-semibold">Admin → Settings → Taxes</span> and it applies from the
            next order — this report will then show what was collected.
          </p>
        </div>
      )}

      <FinanceToolbar>
        <label className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
          />
        </label>
        <label className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
          To
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
          />
        </label>
        <FilterSelect
          label="Filter days by tax"
          hideLabel
          value={dayFilter}
          onChange={setDayFilter}
          options={DAY_FILTERS}
          selectClassName="w-44 shrink-0 [&>button]:border-border [&>button]:bg-background [&>button]:text-foreground [&>button]:focus:border-indigo-500 [&>button]:focus:ring-2 [&>button]:focus:ring-indigo-500/15 [&_svg]:text-muted-foreground [&>div]:border-border [&>div]:bg-card [&>div_button]:text-foreground [&>div_button]:hover:bg-muted"
        />
        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
          {rows.length} day{rows.length === 1 ? '' : 's'} in range
        </span>
      </FinanceToolbar>

      <FinancePanel
        title="Daily tax rollup"
        subtitle="Tax stamped on each business day’s orders"
        className="min-h-[280px] flex-1"
        bodyClassName="overflow-hidden"
      >
        {rows.length === 0 ? (
          <FinanceEmptyState
            icon={allRows.length === 0 ? ReceiptText : SearchX}
            title={allRows.length === 0 ? 'No sales to tax yet' : 'No days match this range'}
            description={
              allRows.length === 0
                ? 'A line appears here for every business date the till has sold on.'
                : 'Widen the date range or clear the day filter.'
            }
          />
        ) : (
          <FinanceTable
            columns={COLS.map((column, index) => ({
              ...column,
              width: (TABLE_MIN_WIDTH * COL_W[index]) / 100,
            }))}
            caption="Daily tax collected and taxable sales for the selected date range"
            ariaLabel="Daily tax rollup"
            className="h-full"
          >
            <tbody>
                {rows.map((r: TaxDayRow) => (
                  <tr key={r.date} className={`${FINANCE_TABLE_ROW} even:bg-muted/30`}>
                    <td className={`${FINANCE_TABLE_CELL} text-left font-medium text-foreground`} title={r.date}>{dayShort(r.date)}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>{r.orders}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right`}>
                      {r.untaxedOrders > 0 ? (
                        <span className="rounded-md bg-muted px-2 py-0.5 tabular-nums text-muted-foreground">
                          {r.untaxedOrders}
                        </span>
                      ) : (
                        <span className="text-muted-foreground/60">—</span>
                      )}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>{money(r.taxableBase)}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right`}>
                      <span className={`inline-flex items-center gap-1.5 font-semibold tabular-nums ${r.taxCollected > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted-foreground'}`}>
                        <CircleDollarSign className="h-3.5 w-3.5" aria-hidden="true" />
                        {money(r.taxCollected)}
                      </span>
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>
                      <span className="inline-flex items-center gap-1">
                        <Scale className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                        {r.effectiveRatePct}%
                      </span>
                    </td>
                  </tr>
                ))}
          </tbody>
        </FinanceTable>
        )}
      </FinancePanel>
    </div>
  );
}
