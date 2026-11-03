'use client';

// Finance → Taxes.
//
// Reads the tax the till actually stamped on each order — it never re-derives a
// figure from a rate, because the rate can change between two sales and a filing
// has to report what was collected, not what is configured today. Orders written
// before any rate existed carry no tax field and are counted as zero, which is the
// truth rather than a gap.

import { useMemo, useState } from 'react';
import { CircleDollarSign, Percent, Receipt, Scale } from 'lucide-react';
import { Card, EmptyPanel, FilterSelect, money } from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import { getCurrency, businessDateOf, getBusinessSettings, usePosOrders } from '@/lib/pos-store';
import { taxRowsByDay, taxTotalsOf, withinDates, type TaxDayRow } from '@/lib/tax-rollup';

const COLS = [
  { label: 'Business date', cls: 'text-left pl-16' },
  { label: 'Orders', cls: 'text-center' },
  { label: 'No tax charged', cls: 'text-center' },
  { label: 'Taxable sales', cls: 'text-center' },
  { label: 'GST collected', cls: 'text-center' },
  { label: 'Effective rate', cls: 'text-right pr-3' },
] as const;

const TABLE_MIN_WIDTH = 860;

const DAY_FILTERS = [
  { key: 'all', label: 'All days' },
  { key: 'taxed', label: 'Days with tax' },
  { key: 'untaxed', label: 'Days without tax' },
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
    <div className="flex h-full flex-col gap-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard
          label="GST collected"
          value={money(totals.taxCollected)}
          delta=""
          positive
          hint={`${totals.orders} order${totals.orders === 1 ? '' : 's'} in range`}
        />
        <StatCard
          label="Taxable sales"
          value={money(totals.taxableBase)}
          delta=""
          positive
          hint="Discounted subtotal, delivery excluded"
        />
        <StatCard
          label="Effective rate"
          value={`${totals.effectiveRatePct}%`}
          delta=""
          positive
          hint={`Configured rate now: ${settings.taxRatePct}%`}
        />
        <StatCard
          label="No tax charged"
          value={String(totals.untaxedOrders)}
          delta=""
          positive={totals.untaxedOrders === 0}
          hint="Orders sold at 0%"
        />
      </div>

      {settings.taxRatePct <= 0 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
          <Percent className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <p className="text-[12.5px] text-amber-800">
            No GST rate is set, so the till is adding{' '}
            <span className="font-semibold">{getCurrency().symbol} 0</span> to every sale. Set one in{' '}
            <span className="font-semibold">Admin → Settings → Taxes</span> and it applies from the
            next order — this report will then show what was collected.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <label className="flex items-center gap-2 text-[12px] text-gray-500">
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
          />
        </label>
        <label className="flex items-center gap-2 text-[12px] text-gray-500">
          To
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
          />
        </label>
        <FilterSelect value={dayFilter} onChange={setDayFilter} options={DAY_FILTERS} ariaLabel="Filter days by tax" />
        <span className="ml-auto text-[12px] text-gray-500">
          {rows.length} day{rows.length === 1 ? '' : 's'} in range
        </span>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {rows.length === 0 ? (
          <EmptyPanel
            icon={Receipt}
            title={allRows.length === 0 ? 'No sales to tax yet' : 'No days match this range'}
            hint={
              allRows.length === 0
                ? 'A line appears here for every business date the till has sold on.'
                : 'Widen the date range or clear the day filter.'
            }
          />
        ) : (
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-x-auto overflow-y-auto" style={{ minWidth: TABLE_MIN_WIDTH }}>
            <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_WIDTH }}>
              <colgroup>
                {[22, 13, 17, 18, 17, 13].map((pct, i) => (
                  <col key={i} style={{ width: `${pct}%` }} />
                ))}
              </colgroup>
              <thead>
                <tr className="sticky top-0 z-10 border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  {COLS.map((c) => (
                    <th key={c.label} className={`whitespace-nowrap px-3 py-3 font-normal ${c.cls}`}>
                      <div className={`flex items-center ${c.cls.startsWith('text-left') ? 'justify-start' : c.cls.startsWith('text-right') ? 'justify-end' : 'justify-center'}`}>
                        {c.label}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r: TaxDayRow) => (
                  <tr key={r.date} className="group border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50">
                    <td className="px-3 py-3 pl-16 text-left font-semibold text-gray-900">{r.date}</td>
                    <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.orders}</td>
                    <td className="px-3 py-3 text-center">
                      {r.untaxedOrders > 0 ? (
                        <span className="rounded-md bg-gray-100 px-2 py-0.5 tabular-nums text-gray-600">
                          {r.untaxedOrders}
                        </span>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-center tabular-nums text-gray-900">{money(r.taxableBase)}</td>
                    <td className="px-3 py-3 text-center">
                      <span className={`inline-flex items-center gap-1.5 font-semibold tabular-nums ${r.taxCollected > 0 ? 'text-gray-900' : 'text-gray-400'}`}>
                        <CircleDollarSign className="h-3.5 w-3.5" aria-hidden="true" />
                        {money(r.taxCollected)}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-700">
                      <span className="inline-flex items-center gap-1">
                        <Scale className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
                        {r.effectiveRatePct}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
