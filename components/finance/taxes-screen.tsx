'use client';

// Finance ▸ Tax — Daily Tax Rollup, Tax Analytics & Filing Summary.
//
// Reads the tax stamped on live POS orders via `lib/tax-rollup.ts`.

import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  ChevronDown,
  CircleDollarSign,
  Percent,
  ReceiptText,
  Scale,
  Search,
} from 'lucide-react';
import { AXIS_TICK, ChartTooltip, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button, EmptyPanel, Modal, useToast } from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { RANGE_OPTIONS, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { dayShort, round } from '@/lib/expense-model';
import { windowDays } from '@/lib/finance-rollup';
import {
  businessDateOf,
  formatMoney,
  getBusinessSettings,
  usePosOrders,
} from '@/lib/pos-store';
import { taxRowsByDay, taxTotalsOf, withinDates, type TaxDayRow } from '@/lib/tax-rollup';

/* -------------------------------- Constants ------------------------------- */

type View = 'rollup' | 'analytics';
type DayFilter = 'all' | 'taxed' | 'untaxed';

const VIEW_OPTIONS: { key: View; label: string }[] = [
  { key: 'rollup', label: 'Daily Rollup' },
  { key: 'analytics', label: 'Tax Analytics' },
];

const DAY_FILTER_OPTIONS: { key: DayFilter; label: string }[] = [
  { key: 'all', label: 'All Days' },
  { key: 'taxed', label: 'Taxed Days' },
  { key: 'untaxed', label: 'Untaxed Days' },
];

const COL_WIDTHS = [150, 100, 120, 150, 150, 130, 68];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

function fmtDay(iso: string): string {
  if (!iso) return '—';
  const ms = Date.parse(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function goToTab(tab: string) {
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
}

/* ---------------------------------- Root ---------------------------------- */

export default function TaxesScreen({ range = '7d' }: { range?: RangeId }) {
  const orders = usePosOrders();
  const settings = getBusinessSettings();
  const { push } = useToast();

  const [view, setView] = useState<View>('rollup');
  const [viewOpen, setViewOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [dayFilter, setDayFilter] = useState<DayFilter>('all');
  const [dayFilterOpen, setDayFilterOpen] = useState(false);
  const [inspectRow, setInspectRow] = useState<TaxDayRow | null>(null);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => windowDays(startOffset, endOffset), [startOffset, endOffset]);

  // Only the owner's configured rate. A hard-coded 16% would print an "expected
  // tax" figure for a GST regime this shop may not be under at all.
  const configuredRate = settings.taxRatePct > 0 ? settings.taxRatePct : null;

  const fromDate = days[0] ?? '';
  const toDate = days[days.length - 1] ?? '';

  const allRows = useMemo(
    () => taxRowsByDay(orders, (o) => businessDateOf(o.createdAt)),
    [orders],
  );

  const periodRows = useMemo(
    () => withinDates(allRows, (r) => r.date, fromDate, toDate),
    [allRows, fromDate, toDate],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return periodRows.filter((r) => {
      if (dayFilter === 'taxed' && r.taxCollected <= 0) return false;
      if (dayFilter === 'untaxed' && r.taxCollected > 0) return false;
      if (!q) return true;
      return (
        r.date.includes(q) ||
        dayShort(r.date).toLowerCase().includes(q) ||
        fmtDay(r.date).toLowerCase().includes(q)
      );
    });
  }, [periodRows, dayFilter, search]);

  const totals = useMemo(() => taxTotalsOf(periodRows), [periodRows]);
  const filteredTotals = useMemo(() => taxTotalsOf(filtered), [filtered]);
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  const chartRows = useMemo(
    () =>
      [...periodRows]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((r) => ({
          day: dayShort(r.date),
          taxableBase: Math.round(r.taxableBase),
          taxCollected: Math.round(r.taxCollected),
        })),
    [periodRows],
  );

  const taxedOrdersCount = Math.max(0, totals.orders - totals.untaxedOrders);
  const grossWithTax = round(totals.taxableBase + totals.taxCollected);
  const expectedTax = configuredRate === null ? null : round((totals.taxableBase * configuredRate) / 100);
  const taxVariance = expectedTax === null ? null : round(totals.taxCollected - expectedTax);

  useEffect(() => {
    return registerExportProvider('fin-tax-summary', () => ({
      filename: `tax-filing-${range}`,
      headers: [
        'Date',
        'Orders',
        'Taxed Orders',
        'Untaxed Orders',
        'Taxable Sales',
        'Tax Collected',
        'Effective Rate %',
        ...(configuredRate ? ['Expected Tax', 'Variance'] : []),
        'Gross Incl. Tax',
      ],
      rows: filtered.map((r) => {
        const exp = configuredRate === null ? null : round((r.taxableBase * configuredRate) / 100);
        return [
          r.date,
          r.orders,
          Math.max(0, r.orders - r.untaxedOrders),
          r.untaxedOrders,
          r.taxableBase,
          r.taxCollected,
          `${r.effectiveRatePct}%`,
          ...(exp === null ? [] : [exp, round(r.taxCollected - exp)]),
          round(r.taxableBase + r.taxCollected),
        ];
      }),
    }));
  }, [filtered, range, configuredRate]);

  const handleCopyFilingSummary = () => {
    const text = [
      `GST / Tax Filing Summary (${rangeLabel}: ${fromDate} to ${toDate})`,
      `Taxable Sales Base: ${formatMoney(totals.taxableBase)} (${taxedOrdersCount} taxed / ${totals.orders} total orders)`,
      `Untaxed Orders: ${totals.untaxedOrders}`,
      `Configured Rate: ${settings.taxRatePct}% | Effective Rate: ${totals.effectiveRatePct}%`,
      // With no rate configured there is nothing to expect, so the line is absent
      // rather than a made-up target.
      ...(expectedTax === null || configuredRate === null || taxVariance === null
        ? []
        : [
            `Expected Tax (${configuredRate}%): ${formatMoney(expectedTax)}`,
            `Actual Tax Collected: ${formatMoney(totals.taxCollected)}`,
            `Rate/Exemption Variance: ${taxVariance >= 0 ? '+' : ''}${formatMoney(taxVariance)}`,
          ]),
      `Gross Incl. Tax: ${formatMoney(grossWithTax)}`,
    ].join('\n');
    navigator.clipboard?.writeText(text).then(
      () => push('Tax filing summary copied to clipboard', 'success'),
      () => push('Could not access clipboard', 'error'),
    );
  };

  const inspectDayChannels = useMemo(() => {
    if (!inspectRow) return [];
    const map: Record<string, { label: string; orders: number; tax: number }> = {
      'dine-in': { label: 'Dine-In', orders: 0, tax: 0 },
      takeaway: { label: 'Takeaway', orders: 0, tax: 0 },
      delivery: { label: 'Delivery', orders: 0, tax: 0 },
    };
    for (const o of orders) {
      if (o.status === 'CANCELLED') continue;
      if (businessDateOf(o.createdAt) !== inspectRow.date) continue;
      const key = o.orderType === 'takeaway' ? 'takeaway' : o.orderType === 'delivery' ? 'delivery' : 'dine-in';
      map[key].orders += 1;
      map[key].tax = round(map[key].tax + (o.tax?.amount ?? 0));
    }
    return Object.values(map);
  }, [inspectRow, orders]);

  const mixBreakdown = useMemo(
    () =>
      [
        { name: 'Taxable Sales Base', total: round(totals.taxableBase) },
        { name: 'Tax Collected', total: round(totals.taxCollected) },
      ].filter((x) => x.total > 0),
    [totals],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Tax Collected"
          value={formatMoney(totals.taxCollected)}
          delta=""
          positive
          hint={`${totals.orders} order${totals.orders === 1 ? '' : 's'} · ${rangeLabel}`}
          icon={CircleDollarSign}
        />
        <StatCard
          label="Taxable Sales"
          value={formatMoney(totals.taxableBase)}
          delta=""
          positive
          hint="Discounted subtotal, delivery excluded"
          icon={ReceiptText}
        />
        <StatCard
          label="Effective Rate"
          value={`${totals.effectiveRatePct}%`}
          delta=""
          positive
          hint={`Configured GST rate: ${settings.taxRatePct}%`}
          icon={Scale}
        />
        <StatCard
          label="Untaxed Orders"
          value={String(totals.untaxedOrders)}
          delta=""
          positive={totals.untaxedOrders === 0}
          hint={`${taxedOrdersCount} taxed · ${totals.untaxedOrders} at 0%`}
          icon={Percent}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search business date..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* View Dropdown */}
        <Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{VIEW_OPTIONS.find((v) => v.key === view)?.label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {VIEW_OPTIONS.map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => {
                  setView(v.key);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  view === v.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        {view === 'rollup' && (
          <Popover open={dayFilterOpen} onOpenChange={setDayFilterOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
              >
                <span>{DAY_FILTER_OPTIONS.find((d) => d.key === dayFilter)?.label}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-gray-400 transition-transform ${dayFilterOpen ? 'rotate-180' : ''}`}
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={6}
              className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
            >
              {DAY_FILTER_OPTIONS.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => {
                    setDayFilter(d.key);
                    setDayFilterOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                    dayFilter === d.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}
      </div>

      {/* Row 3: Active View */}
      {view === 'rollup' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Business Date</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Orders</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Untaxed</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Taxable Sales</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Tax Collected</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Effective Rate</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No tax records in this range" />
                    </td>
                  </tr>
                ) : (
                  filtered.map((r) => (
                    <tr key={r.date} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="font-semibold text-gray-900">{dayShort(r.date)}</p>
                        <p className="text-[10px] leading-tight text-gray-400">{r.date}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{r.orders}</td>
                      <td className="px-3 py-2.5 align-middle">
                        {r.untaxedOrders > 0 ? (
                          <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium tabular-nums text-gray-700 ring-1 ring-inset ring-gray-500/15">
                            {r.untaxedOrders}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-medium tabular-nums text-gray-900">
                        {formatMoney(r.taxableBase)}
                      </td>
                      <td
                        className={`px-3 py-2.5 align-middle font-semibold tabular-nums ${
                          r.taxCollected > 0 ? 'text-emerald-700' : 'text-gray-500'
                        }`}
                      >
                        {formatMoney(r.taxCollected)}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                            r.effectiveRatePct > 0
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                              : 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15'
                          }`}
                        >
                          {r.effectiveRatePct}%
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        <button
                          type="button"
                          onClick={() => setInspectRow(r)}
                          aria-label={`Inspect tax for ${r.date}`}
                          title="Inspect day tax breakdown"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <img src="/link.png" alt="Inspect" className="h-4 w-4 object-contain" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pinned Bottom Period Total Bar */}
          {filtered.length > 0 && (
            <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
              <table
                data-erp-table="true"
                className="w-full border-collapse text-[12px]"
                style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
              >
                <ColGroup widths={COL_WIDTHS} />
                <tfoot className="font-semibold">
                  <tr className="tabular-nums">
                    <td className="text-gray-900">Period Total ({filtered.length})</td>
                    <td className="text-gray-700">{filteredTotals.orders}</td>
                    <td className="text-gray-700">{filteredTotals.untaxedOrders || '—'}</td>
                    <td className="text-gray-900">{formatMoney(filteredTotals.taxableBase)}</td>
                    <td className="text-emerald-700">{formatMoney(filteredTotals.taxCollected)}</td>
                    <td className="text-gray-900">{filteredTotals.effectiveRatePct}%</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Tax Analytics View (2-row equal-height layout) */
        <div className="grid min-h-0 flex-1 grid-rows-2 gap-4">
          <div className="grid min-h-0 grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left: Taxable Sales vs Tax Collected Chart */}
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm lg:col-span-6">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 pt-4 pb-3">
                <div className="flex flex-col">
                  <h3 className="text-sm font-semibold leading-5 text-gray-900">
                    Taxable Sales vs Tax Collected
                    {chartRows.length > 1 && (
                      <span className="ml-1.5 inline-block text-[11px] font-medium text-red-600">
                        ({chartRows[0].day} - {chartRows[chartRows.length - 1].day})
                      </span>
                    )}
                  </h3>
                  <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
                    Daily taxable sales base compared against GST collected
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[11px] font-semibold text-gray-500">
                  <span className="flex items-center gap-1.5">
                    <span className="h-3 w-2 rounded-full bg-black" />
                    Taxable Sales
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="relative flex h-3 w-5 items-center">
                      <span className="h-[2px] w-full rounded-full bg-red-600" />
                      <span className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-red-600 bg-white" />
                    </span>
                    Tax Collected
                  </span>
                </div>
              </div>
              <div className="min-h-0 flex-1 w-full px-2 pb-2 pt-1 text-black sm:px-4">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <ComposedChart
                    data={chartRows}
                    margin={{ top: 12, right: 8, left: 8, bottom: 0 }}
                    barCategoryGap="16%"
                  >
                    <CartesianGrid
                      yAxisId="left"
                      strokeDasharray="3 5"
                      stroke="currentColor"
                      className="text-gray-100"
                      vertical={false}
                      syncWithTicks
                    />
                    <XAxis
                      dataKey="day"
                      tick={{ ...AXIS_TICK, fontWeight: 400 }}
                      axisLine={false}
                      tickLine={false}
                      dy={8}
                      interval="equidistantPreserveStart"
                      minTickGap={0}
                    />
                    <YAxis yAxisId="left" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                    <YAxis yAxisId="tax" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => (
                        <ChartTooltip
                          {...p}
                          nameMap={{ taxableBase: 'Taxable Sales', taxCollected: 'Tax Collected' }}
                          valueMap={{ taxableBase: formatMoney, taxCollected: formatMoney }}
                        />
                      )}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="taxableBase"
                      fill="currentColor"
                      radius={[3.2256, 3.2256, 0, 0]}
                      maxBarSize={32}
                      activeBar={{ fill: 'currentColor' }}
                    />
                    <Line
                      yAxisId="tax"
                      type="monotone"
                      dataKey="taxCollected"
                      stroke="#dc2626"
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      dot={{ r: 3.5, fill: '#ffffff', stroke: '#dc2626', strokeWidth: 2 }}
                      activeDot={{ r: 5, fill: '#ffffff', stroke: '#dc2626', strokeWidth: 2 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Right: Tax Filing Summary (detached gridded table) */}
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm lg:col-span-6">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-4 pt-4 pb-3">
                <div>
                  <h3 className="text-sm font-semibold leading-5 text-gray-900">Tax Filing Summary</h3>
                  <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
                    Aggregated GST filing figures for {rangeLabel.toLowerCase()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyFilingSummary}
                  className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 transition-colors hover:bg-gray-50"
                >
                  Copy Summary
                </button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col p-3">
                <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto rounded-lg border border-gray-200 bg-white">
                  <table role="grid" className="h-full w-full table-fixed border-collapse text-[12px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[11px] text-white/90 shadow-sm">
                        <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">Metric</th>
                        <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">Rate / Count</th>
                        <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {[
                        { label: 'Taxable Sales Base', meta: `${taxedOrdersCount} orders`, amount: formatMoney(totals.taxableBase), bold: true },
                        { label: 'Gross Incl. Tax', meta: `${totals.orders} total`, amount: formatMoney(grossWithTax), bold: false },
                        { label: 'Untaxed Orders', meta: 'charged 0%', amount: String(totals.untaxedOrders), bold: false },
                        { label: 'Configured Rate', meta: 'Settings', amount: `${settings.taxRatePct}%`, bold: false },
                        { label: 'Effective Rate', meta: 'Actual', amount: `${totals.effectiveRatePct}%`, bold: false },
                        // Without a configured rate there is no expected figure, so
                        // no variance row — the table stays honest instead of guessing.
                        ...(expectedTax === null || taxVariance === null
                          ? []
                          : [
                              {
                                label: 'Expected vs Variance',
                                meta: formatMoney(expectedTax),
                                amount: `${taxVariance >= 0 ? '+' : ''}${formatMoney(taxVariance)}`,
                                bold: false,
                              },
                            ]),
                      ].map((row) => (
                        <tr key={row.label} className="transition-colors hover:bg-gray-50/70">
                          <td className={`border-r border-gray-200 px-4 py-1.5 text-left ${row.bold ? 'font-medium text-gray-900' : 'text-gray-600'}`}>
                            {row.label}
                          </td>
                          <td className="border-r border-gray-200 px-4 py-1.5 text-left tabular-nums text-gray-500">
                            {row.meta}
                          </td>
                          <td className={`px-4 py-1.5 text-left tabular-nums ${row.bold ? 'font-semibold text-gray-900' : 'text-gray-800'}`}>
                            {row.amount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="sticky bottom-0 z-10 border-t border-gray-200 bg-gray-50 font-semibold">
                      <tr>
                        <td className="border-r border-gray-200 px-4 py-2 text-left text-gray-900">Net Tax Collected</td>
                        <td className="border-r border-gray-200 px-4 py-2 text-left tabular-nums text-emerald-600">
                          {totals.effectiveRatePct}%
                        </td>
                        <td className="px-4 py-2 text-left tabular-nums text-gray-900">
                          {formatMoney(totals.taxCollected)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: Tax Composition (unified single container) */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
            <div className="flex shrink-0 flex-col border-b border-gray-200 px-4 pt-4 pb-3">
              <h3 className="text-sm font-semibold leading-5 text-gray-900">Sales &amp; Tax Composition</h3>
              <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
                Proportion of taxable sales base vs collected GST across the selected period
              </p>
            </div>
            {mixBreakdown.length === 0 ? (
              <div className="flex min-h-0 flex-1 items-center justify-center">
                <EmptyPanel icon={Percent} title="No taxable sales in this period" />
              </div>
            ) : (
              (() => {
                const palette = ['#111827', '#dc2626'];
                const totalAll = mixBreakdown.reduce((s, x) => s + x.total, 0);
                const maxVal = Math.max(1, mixBreakdown[0]?.total ?? 1);
                return (
                  <div className="flex min-h-0 flex-1 flex-col items-center gap-8 px-8 py-3 md:flex-row">
                    <div className="relative h-[250px] w-[250px] shrink-0">
                      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                        <PieChart>
                          <Pie
                            data={mixBreakdown}
                            dataKey="total"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius="62%"
                            outerRadius="92%"
                            paddingAngle={3}
                            cornerRadius={4}
                            strokeWidth={0}
                          >
                            {mixBreakdown.map((item, idx) => (
                              <Cell key={item.name} fill={palette[idx % palette.length]} />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#111827',
                              border: 'none',
                              borderRadius: 'var(--radius-sm)',
                              color: '#ffffff',
                              fontSize: '12px',
                              padding: '8px 12px',
                            }}
                            formatter={(val) => formatMoney(Number(val ?? 0))}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-gray-400">
                          Tax Collected
                        </span>
                        <span className="text-[17px] font-semibold tabular-nums text-gray-900">
                          {formatMoney(totals.taxCollected)}
                        </span>
                        <span className="text-[11px] text-gray-400">
                          {totals.effectiveRatePct}% effective
                        </span>
                      </div>
                    </div>

                    <div className="inv-no-scrollbar flex max-h-full min-h-0 w-full flex-1 flex-col overflow-y-auto">
                      <div className="my-auto divide-y divide-gray-100">
                        {mixBreakdown.map((item, idx) => {
                          const pct = totalAll > 0 ? Math.round((item.total / totalAll) * 100) : 0;
                          const color = palette[idx % palette.length];
                          return (
                            <div
                              key={item.name}
                              className="grid grid-cols-[190px_1fr_56px_100px] items-center gap-6 py-2.5 text-[12px]"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-sm"
                                  style={{ backgroundColor: color }}
                                />
                                <span className="truncate font-medium text-gray-900">{item.name}</span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${Math.max(4, Math.round((item.total / maxVal) * 100))}%`,
                                    backgroundColor: color,
                                  }}
                                />
                              </div>
                              <span className="text-right text-[11px] tabular-nums text-gray-500">
                                {pct}%
                              </span>
                              <span className="text-right font-semibold tabular-nums text-gray-900">
                                {formatMoney(item.total)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* Day Tax Inspector Modal */}
      {inspectRow && (
        <Modal
          open={!!inspectRow}
          onClose={() => setInspectRow(null)}
          title={`Tax Breakdown · ${fmtDay(inspectRow.date)}`}
          subtitle={`${inspectRow.orders} orders recorded on ${inspectRow.date}`}
          maxWidth="max-w-lg"
          footer={
            <>
              <Button variant="secondary" onClick={() => setInspectRow(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  setInspectRow(null);
                  goToTab('settings');
                }}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                Tax Settings
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Tax Collected</p>
                <p className="mt-1 text-base font-bold tabular-nums text-emerald-700">
                  {formatMoney(inspectRow.taxCollected)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Effective Rate</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {inspectRow.effectiveRatePct}%
                </p>
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-gray-200">
              <div className="divide-y divide-gray-100 text-[12px]">
                {[
                  { label: 'Business Date', val: fmtDay(inspectRow.date) },
                  { label: 'Total Orders', val: String(inspectRow.orders) },
                  { label: 'Taxed Orders', val: String(Math.max(0, inspectRow.orders - inspectRow.untaxedOrders)) },
                  { label: 'Untaxed Orders (0%)', val: String(inspectRow.untaxedOrders) },
                  { label: 'Taxable Sales Base', val: formatMoney(inspectRow.taxableBase) },
                  // No configured rate means no expected figure to compare against,
                  // so both comparison rows are absent rather than invented.
                  ...(configuredRate === null
                    ? []
                    : [
                        {
                          label: `Expected Tax (${configuredRate}%)`,
                          val: formatMoney(round((inspectRow.taxableBase * configuredRate) / 100)),
                        },
                        {
                          label: 'Rate / Exemption Variance',
                          val: (() => {
                            const v = round(inspectRow.taxCollected - (inspectRow.taxableBase * configuredRate) / 100);
                            return `${v >= 0 ? '+' : ''}${formatMoney(v)}`;
                          })(),
                        },
                      ]),
                  { label: 'Gross Incl. Tax', val: formatMoney(round(inspectRow.taxableBase + inspectRow.taxCollected)) },
                ].map((item) => (
                  <div key={item.label} className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-gray-500">{item.label}</span>
                    <span className="font-semibold tabular-nums text-gray-900">{item.val}</span>
                  </div>
                ))}
              </div>
            </div>

            {inspectDayChannels.length > 0 && (
              <div className="overflow-hidden rounded-lg border border-gray-200">
                <div className="border-b border-gray-100 bg-gray-50/70 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                  Tax by Channel
                </div>
                <div className="divide-y divide-gray-100 text-[12px]">
                  {inspectDayChannels.map((ch) => (
                    <div key={ch.label} className="flex items-center justify-between px-4 py-2">
                      <span className="text-gray-600">
                        {ch.label} <span className="text-gray-400">({ch.orders})</span>
                      </span>
                      <span className="font-semibold tabular-nums text-gray-900">{formatMoney(ch.tax)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
