'use client';

/**
 * SALES — Sales screen.
 *
 * Every figure is read off `pos:orders`. The daily rollup, the tender split and
 * the channel split are computed in `lib/finance-rollup` (the same module the
 * Financials screen uses, and the one its checks protect), so gross / discounts
 * / refunds here mean exactly what they mean on Financials.
 *
 * What the screen used to print is gone: a fixed seven-day fixture array scaled
 * by the length of the period, invented +% deltas, an "Online" order channel the
 * till never records (it stores dine-in / takeaway / delivery), and a weekday
 * grid relabelled with this week's dates.
 */

import { useMemo, useState } from 'react';
import { businessDateOf, formatMoney, usePosOrders } from '@/lib/pos-store';
import {
  orderTypeSplit,
  paymentSplit,
  periodChange,
  salesByDay,
  sumSalesRows,
  windowDays,
} from '@/lib/finance-rollup';
import { cn } from '@/lib/utils';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_INK,
  CHART_MID,
  CHART_SERIES,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
  TOOLTIP_LINE_CURSOR,
  renderLegend,
} from '@/components/reports/chart-ui';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/* ------------------------------ Day labels ------------------------------- */

/** `Wed 30` — chart-axis label for an ISO business day. Noon so the date can
 *  never fall before the owner's business-day cut-off and shift buckets. */
const shortDay = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit' });

/** `Wed, 30 Sep 2026` — the table's full label. */
const longDay = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

/* ------------------------------ Component -------------------------------- */

export default function SalesReport({ period = '7d' }: { period?: PeriodId }) {
  const orders = usePosOrders();

  // Cancelled tickets are dropped exactly as Financials and the dashboard drop
  // them, so no two screens disagree about what a sale was worth.
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  // The admin shell hands down an opening period; switching buckets re-reads
  // the live orders.
  const [range, setRange] = useState<PeriodId>(period);
  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const inWindow = useMemo(() => new Set(days), [days]);

  // The window is empty when no settled ticket falls inside it — the page then
  // says so instead of drawing charts over zeros.
  const empty = useMemo(
    () => !live.some((o) => inWindow.has(businessDateOf(o.createdAt))),
    [live, inWindow],
  );

  const rows = useMemo(() => salesByDay(days, live), [days, live]);
  const totals = useMemo(() => sumSalesRows(rows), [rows]);

  // The equally-long window immediately before this one, so every delta on the
  // cards is a real comparison instead of a decoration.
  const previous = useMemo(() => {
    const span = days.length;
    return sumSalesRows(salesByDay(windowDays(opt.startOffset + span, opt.endOffset + span), live));
  }, [days.length, live, opt.startOffset, opt.endOffset]);

  const windowOrders = useMemo(
    () => live.filter((o) => inWindow.has(businessDateOf(o.createdAt))),
    [live, inWindow],
  );
  const payMix = useMemo(() => paymentSplit(windowOrders), [windowOrders]);
  const typeMix = useMemo(() => orderTypeSplit(windowOrders), [windowOrders]);
  const chart = useMemo(() => rows.map((r) => ({ ...r, label: shortDay(r.day) })), [rows]);

  const kpis = [
    {
      label: 'Gross Sales',
      value: currency(totals.gross),
      ...periodChange(totals.gross, previous.gross),
      hint: 'Pre-discount, cancels excluded',
    },
    {
      label: 'Net Sales',
      value: currency(totals.net),
      ...periodChange(totals.net, previous.net),
      hint: 'After discounts, GST included',
    },
    {
      label: 'Orders',
      value: totals.tickets.toLocaleString(),
      ...periodChange(totals.tickets, previous.tickets),
      hint: 'Settled tickets in window',
    },
    {
      label: 'Avg Order Value',
      value: formatMoney(totals.aov),
      ...periodChange(totals.aov, previous.aov),
      hint: 'Net sales per order',
    },
    {
      label: 'Refunded / Reversed',
      value: currency(totals.givenBack),
      ...periodChange(totals.givenBack, previous.givenBack),
      // Money going back out is not a gain.
      positive: totals.givenBack <= previous.givenBack,
      hint: 'Give-backs on these tickets',
    },
    {
      label: 'Tax Collected',
      value: currency(totals.tax),
      ...periodChange(totals.tax, previous.tax),
      hint: 'GST stamped at checkout',
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((card) => (
            <StatCard key={card.label} {...card} />
          ))}
        </div>
      </div>

      <ReportControls
        description="Daily sales, deductions and tender mix, counted off the live order ledger for the window you pick."
        period={range}
        onPeriodChange={setRange}
      />

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once tickets are rung up in this window, the sales breakdown appears here.
          </p>
        </div>
      ) : (
        <>
      <Panel title="Sales Trend" subtitle="Net sales and ticket volume per business day">
        <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <ComposedChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                <XAxis dataKey="label" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                <YAxis
                  yAxisId="left"
                  tick={AXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                  width={52}
                  tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                />
                <YAxis yAxisId="right" orientation="right" tick={AXIS_TICK} axisLine={false} tickLine={false} width={36} />
                <Tooltip
                  cursor={TOOLTIP_LINE_CURSOR}
                  content={(p) => (
                    <ChartTooltip
                      {...p}
                      nameMap={{ net: 'Net Sales', tickets: 'Orders' }}
                      valueMap={{ net: currency }}
                    />
                  )}
                />
                <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend({ net: 'Net Sales', tickets: 'Orders' })} />
                <Bar yAxisId="left" dataKey="net" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={40} />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="tickets"
                  stroke={CHART_MID}
                  strokeWidth={2}
                  dot={{ r: 3, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }}
                  activeDot={{ r: 5, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Sales by Order Type" subtitle="Net sales by the channel the ticket was rung up on">
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <PieChart>
                  <Pie data={typeMix} dataKey="net" nameKey="name" outerRadius={92} paddingAngle={3} cornerRadius={4} stroke="#fff" strokeWidth={2}>
                    {typeMix.map((entry) => (
                      <Cell key={entry.name} fill={CHART_SERIES[typeMix.indexOf(entry) % CHART_SERIES.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ net: currency }} />} />
                  <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend()} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-1 text-center text-[11px] text-gray-400">
              {typeMix
                .map((t) => `${t.name}: ${t.tickets} ticket${t.tickets === 1 ? '' : 's'}`)
                .join(' · ')}
            </p>
          </Panel>

          <Panel title="Sales by Payment Method" subtitle="Tender actually taken at the till">
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <ComposedChart data={payMix} layout="vertical" margin={{ top: 8, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} horizontal={false} />
                  <XAxis
                    type="number"
                    tick={AXIS_TICK}
                    axisLine={AXIS_LINE}
                    tickLine={false}
                    tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                  />
                  <YAxis type="category" dataKey="name" width={80} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                  <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} valueMap={{ amount: currency }} />} />
                  <Bar dataKey="amount" fill={CHART_INK} radius={[0, 4, 4, 0]} maxBarSize={26}>
                    {payMix.map((entry) => (
                      <Cell key={entry.name} fill={CHART_SERIES[payMix.indexOf(entry) % CHART_SERIES.length]} />
                    ))}
                  </Bar>
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-1 text-center text-[11px] text-gray-400">
              Change given back is not counted as tender; &quot;On account&quot; is credit still owed to you.
            </p>
          </Panel>
      </div>

      <Panel title="Daily Sales Breakdown" subtitle="Gross, deductions, tax and net per business day">
        <div className="-mx-1 overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[720px] border-collapse text-sm [&_td]:text-center [&_th]:text-center">
              <thead>
                <tr className="border-b border-gray-200 bg-black text-xs font-bold uppercase tracking-wide text-gray-100">
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Tickets</th>
                  <th className="px-3 py-2.5">Gross</th>
                  <th className="px-3 py-2.5">Discounts</th>
                  <th className="px-3 py-2.5">Tax</th>
                  <th className="px-3 py-2.5">Net Sales</th>
                  <th className="px-3 py-2.5">Refunded / Reversed</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.day} className="border-b border-gray-100 hover:bg-gray-50">
                    <td
                      className="px-3 py-2.5 font-semibold text-gray-900"
                      title={`Business day ${d.day}`}
                    >
                      {longDay(d.day)}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-gray-700">
                      {d.tickets || <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-gray-700">
                      {d.gross ? formatMoney(d.gross) : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-gray-500">
                      {d.discounts ? `−${formatMoney(d.discounts)}` : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-gray-700">
                      {d.tax ? formatMoney(d.tax) : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-3 py-2.5 font-bold tabular-nums text-gray-900">
                      {d.net ? formatMoney(d.net) : <span className="text-gray-300">—</span>}
                    </td>
                    <td className={cn('px-3 py-2.5 tabular-nums', d.givenBack ? 'text-red-600' : 'text-gray-300')}>
                      {d.givenBack ? `−${formatMoney(d.givenBack)}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                  <td className="px-3 py-3">Total · {opt.label}</td>
                  <td className="px-3 py-3 tabular-nums">{totals.tickets.toLocaleString()}</td>
                  <td className="px-3 py-3 tabular-nums">{formatMoney(totals.gross)}</td>
                  <td className="px-3 py-3 tabular-nums">{totals.discounts ? `−${formatMoney(totals.discounts)}` : '—'}</td>
                  <td className="px-3 py-3 tabular-nums">{totals.tax ? formatMoney(totals.tax) : '—'}</td>
                  <td className="px-3 py-3 tabular-nums">{formatMoney(totals.net)}</td>
                  <td className="px-3 py-3 tabular-nums">{totals.givenBack ? `−${formatMoney(totals.givenBack)}` : '—'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
      </Panel>
        </>
      )}
    </div>
  );
}
