'use client';

/**
 * Tier 3 — where the money came from and where it went, as charts.
 *
 * `FinancialOverviewCard` and `OrderTrendCard` are the cards the previous board already drew,
 * carried across with their tuned geometry intact: bars on band centres so the two time axes line
 * up column for column, the period's own mean as the dashed `#dc2626` reference line, and one
 * accent colour only. `PaymentDistributionCard` keeps its hand-plotted elbow labels for the same
 * reason. `ExpenseBreakdownCard` is new: money out grouped by the category the expense was posted
 * against, which is the one breakdown a P&L reader asks for after sales.
 */

import { useMemo } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AXIS_TICK, ChartTooltip, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
import { PAY, arcSectorPath, paySegmentPath } from '@/lib/gauge-geometry';
import { dayShort } from '@/lib/expense-model';
import { businessDateOf, formatMoney, orderTypeIconSrc, type PosOrder } from '@/lib/pos-store';
import { givenBackOf, paymentSplit, type FinanceDayRow } from '@/lib/finance-rollup';
import { expenseByCategory, type ExpenseCategoryLike } from '@/lib/overview-metrics';
import { ORDER_TYPE_LABEL } from '@/components/operations/operations-ui';
import { CardFrame, CardLink, FO_LINE_INK, SourceNote, formatKpiMoney } from './shell';

type Totals = Omit<FinanceDayRow, 'day'>;

/* ---------------------------- money per day, two scales --------------------- */

export function FinancialOverviewCard({ rows, rangeLabel, className = '' }: { rows: FinanceDayRow[]; rangeLabel: string; className?: string }) {
  const data = useMemo(
    () => rows.map((r) => ({ day: r.day, revenue: Math.round(r.gross), expenses: Math.round(r.expenses) })),
    [rows],
  );
  /** A period with nothing on either scale is not a flat line to read — it is a period with no
   *  records, so the card says so instead of leaving one stray expense dot on an empty plot. */
  const quiet = data.every((d) => !d.revenue && !d.expenses);

  return (
    <Card className={`h-[300.7px] pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">
            Financial Overview
            {rows.length > 1 && (
              <span className="ml-1.5 inline-block text-[11px] font-medium text-red-600">
                ({dayShort(rows[0].day)} - {dayShort(rows[rows.length - 1].day)})
              </span>
            )}
          </CardTitle>
          <span className="text-[11px] text-gray-400">Daily amounts · {rangeLabel} · Separate scales</span>
        </div>
        {/* Legend swatches drawn in each series' own grammar: a pill for the bars, a ringed dot
            on a stroke for the line, so the key reads even without colour. */}
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
            <span className="h-3 w-2 rounded-full bg-black dark:bg-white" />
            Sales
          </span>
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
            <span className="relative flex h-3 w-5 items-center">
              <span className="h-[2px] w-full rounded-full" style={{ background: FO_LINE_INK }} />
              <span className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 bg-white" style={{ borderColor: FO_LINE_INK }} />
            </span>
            Expenses
          </span>
        </div>
      </CardHeader>
      <CardContent className="px-2 pb-2 sm:px-4">
        {quiet ? (
          <div className="flex h-[210px] items-center justify-center text-[12px] text-gray-400">
            No sales and no expenses in this period
          </div>
        ) : (
        <div className="h-[210px] w-full">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <ComposedChart data={data} margin={{ top: 12, right: 8, left: 8, bottom: 0 }} barCategoryGap="16%">
              <CartesianGrid yAxisId="left" strokeDasharray="3 5" stroke="currentColor" className="text-gray-100 dark:text-neutral-800" vertical={false} syncWithTicks />
              <XAxis dataKey="day" tick={{ ...AXIS_TICK, fontWeight: 400 }} axisLine={false} tickLine={false} dy={8} interval="equidistantPreserveStart" minTickGap={0} tickFormatter={(day: string) => day.slice(-2)} />
              <YAxis yAxisId="left" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
              <YAxis yAxisId="expenses" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
              <Tooltip
                cursor={TOOLTIP_CURSOR}
                content={(p) => (
                  <ChartTooltip
                    {...p}
                    label={p.label ? dayShort(String(p.label)) : p.label}
                    nameMap={{ revenue: 'Sales', expenses: 'Expenses' }}
                    valueMap={{ revenue: formatMoney, expenses: formatMoney }}
                  />
                )}
              />
              <Bar yAxisId="left" dataKey="revenue" fill="currentColor" radius={[3.2256, 3.2256, 0, 0]} maxBarSize={32} activeBar={{ fill: 'currentColor' }} />
              <Line
                yAxisId="expenses"
                type="monotone"
                dataKey="expenses"
                stroke={FO_LINE_INK}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={{ r: 3.5, fill: '#ffffff', stroke: FO_LINE_INK, strokeWidth: 2 }}
                activeDot={{ r: 5, fill: '#ffffff', stroke: FO_LINE_INK, strokeWidth: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        )}
      </CardContent>
    </Card>
  );
}

/* -------------------------------- ticket trend ---------------------------- */

export function OrderTrendCard({ rows, rangeLabel, className = '' }: { rows: FinanceDayRow[]; rangeLabel: string; className?: string }) {
  const total = rows.reduce((sum, r) => sum + r.tickets, 0);
  const average = rows.length ? total / rows.length : 0;
  const data = useMemo(
    () => rows.map((r) => ({ day: r.day, orders: r.tickets, average })),
    [rows, average],
  );
  const peak = useMemo(
    () => rows.reduce((best, r) => (r.tickets > best.tickets ? r : best), { day: '', tickets: 0 }),
    [rows],
  );

  return (
    <Card className={`h-[300.7px] pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">
            Order Trend
            {rows.length > 1 && (
              <span className="ml-1.5 inline-block text-[11px] font-medium text-red-600">
                ({dayShort(rows[0].day)} - {dayShort(rows[rows.length - 1].day)})
              </span>
            )}
          </CardTitle>
          <span title="Cancelled orders excluded" className="text-[11px] text-gray-400">
            Daily orders · {rangeLabel}
            {total > 0 && ` · Peak ${peak.tickets} on ${dayShort(peak.day)}`}
          </span>
        </div>
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
            <span className="relative flex h-3 w-5 items-center">
              <span className="h-[2px] w-full rounded-full bg-black dark:bg-white" />
              <span className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-black bg-white dark:border-white" />
            </span>
            Orders
          </span>
          {rows.length > 1 && (
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
              <span className="h-[2px] w-5" style={{ backgroundImage: `repeating-linear-gradient(90deg, ${FO_LINE_INK} 0 4px, transparent 4px 7px)` }} />
              Average
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="px-2 pb-2 sm:px-4">
        <div className="relative h-[210px] w-full text-black dark:text-white">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <ComposedChart data={data} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
              <defs>
                {/* currentColor, so the wash follows the card's ink in both themes instead of
                    carrying a second palette of its own. */}
                <linearGradient id="overview-order-trend-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity={0.16} />
                  <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 5" stroke="currentColor" className="text-gray-100 dark:text-neutral-800" vertical={false} syncWithTicks />
              {/* Band, not point: the money chart beside this card draws bars on band centres, so sharing
                  the scale lines the two time axes up column for column — and gives a lone
                  day (Today / Yesterday) the middle of the plot instead of the left edge. */}
              <XAxis dataKey="day" scale="band" tick={{ ...AXIS_TICK, fontWeight: 400 }} axisLine={false} tickLine={false} dy={8} interval="equidistantPreserveStart" minTickGap={0} tickFormatter={(day: string) => day.slice(-2)} />
              <YAxis hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} allowDecimals={false} />
              <Tooltip
                cursor={TOOLTIP_CURSOR}
                content={(p) => (
                  <ChartTooltip
                    {...p}
                    label={p.label ? dayShort(String(p.label)) : p.label}
                    nameMap={{ orders: 'Orders', average: 'Daily average' }}
                    valueMap={{ average: (v: number) => v.toFixed(1) }}
                  />
                )}
              />
              {data.length > 1 && (
                <Area
                  type="monotone"
                  dataKey="orders"
                  stroke="currentColor"
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="url(#overview-order-trend-fill)"
                  dot={{ r: 3.5, fill: '#ffffff', stroke: 'currentColor', strokeWidth: 2 }}
                  activeDot={{ r: 5, fill: '#ffffff', stroke: 'currentColor', strokeWidth: 2 }}
                />
              )}
              {data.length > 1 && (
                <Line type="linear" dataKey="average" stroke={FO_LINE_INK} strokeWidth={1.5} strokeDasharray="5 4" dot={false} activeDot={false} />
              )}
              {/* One day has no trend to draw — a line through a single point is a stray dot,
                  so Today / Yesterday borrow the money chart's single-bar grammar instead. */}
              {data.length === 1 && (
                <Bar dataKey="orders" fill="currentColor" radius={[3.2256, 3.2256, 0, 0]} maxBarSize={32} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
          {!total && (
            <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-gray-400">No orders in this period</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/* -------------------------------- tenders taken --------------------------- */

export function PaymentDistributionCard({ orders, inWindow, className = '' }: { orders: PosOrder[]; inWindow: Set<string>; className?: string }) {
  const counts = useMemo(() => {
    const result: Record<PosOrder['paymentMethod'], number> = { cash: 0, card: 0, online: 0, split: 0 };
    for (const order of orders) {
      if (order.status !== 'PAID' && order.status !== 'PARTIAL') continue;
      if (!inWindow.has(businessDateOf(order.createdAt))) continue;
      result[order.paymentMethod] += 1;
    }
    return result;
  }, [orders, inWindow]);
  const methods = [
    { key: 'cash', name: 'Cash', color: '#dc2626' },
    { key: 'card', name: 'Card', color: '#f59e0b' },
    { key: 'online', name: 'Online', color: '#10b981' },
    { key: 'split', name: 'Split', color: '#0ea5e9' },
  ] as const;
  const total = methods.reduce((sum, m) => sum + counts[m.key], 0);
  // Boundaries as angles: fraction 0 at the top, running clockwise — what the circle's
  // rotate(-90 100 90) did to a dasharray measured from 3 o'clock.
  const payAngle = (f: number) => -Math.PI / 2 + 2 * Math.PI * f;
  let sweep = 0;
  const segments = methods.map((method, slot) => {
    const fraction = total ? counts[method.key] / total : 0;
    const start = sweep;
    sweep += fraction;
    return { ...method, slot, fraction, start, pct: Math.round(fraction * 100) };
  });
  // Elbow connectors: rim (PAY.rOuter) -> 93 -> 8.8 across, in the ring svg's own
  // units; the label hangs off the elbow end in painted px. The reach is tuned so
  // growing the ring does NOT move the labels — the square stays the same size.
  const VB_X = 277.9 / 200;
  const VB_Y = 242.8 / 180;
  // With real tickets only the slices that exist get a label — a 0-count method
  // would land on its neighbour's boundary and stack. With nothing settled all
  // four sit at the quarter angles so the card still reads as a labelled donut.
  const labelSource = total ? segments.filter((s) => s.fraction > 0) : segments;
  const labels = labelSource.map((s) => {
    // One fixed slot per method, whatever the data mix: a method that drops out
    // takes its own label with it and never shifts its neighbours.
    const mid = (s.slot + 0.5) / methods.length;
    const angle = ((mid * 360 - 90) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const side = cos >= 0 ? 1 : -1;
    const near = Math.abs(cos) < 0.2;
    const p1 = { x: 100 + PAY.rOuter * cos, y: 90 + PAY.rOuter * sin };
    const reach = near ? 91.1 : 95.1;
    const p2 = { x: 100 + reach * cos, y: 90 + reach * sin };
    const p3 = near ? p2 : { x: p2.x + side * 12.6, y: p2.y };
    return {
      ...s,
      pts: [p1, p2, ...(near ? [] : [p3])]
        .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(' '),
      bx: +p3.x.toFixed(1),
      by: +p3.y.toFixed(1),
      // A straight radial line has no horizontal run, so the ball would land
      // behind the two-line block instead of at the line's end — skip it there.
      hasBall: !near,
      // The ball sits on the line's end, so the label clears it by 2px.
      x: +((p3.x - 100) * VB_X + (near ? 0 : side * 4.7)).toFixed(1),
      y: +((p3.y - 90) * VB_Y + (near ? Math.sign(sin) * 2 : 0)).toFixed(1),
      anchorX: near ? '-50%' : side > 0 ? '0%' : '-100%',
    };
  });
  /** Rupees per tender, so the donut is not the only way in: `paymentSplit` is the same
   *  expression the Financials screen totals, and change is never tender. */
  const amounts = useMemo(() => paymentSplit(liveInWindow(orders, inWindow)), [orders, inWindow]);

  return (
    <Card className={`h-[300.7px] gap-1 pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">Payment Distribution</CardTitle>
          <span className="text-[11px] text-gray-400">Settled orders by payment method</span>
        </div>
      </CardHeader>
      <CardContent className="relative flex min-h-0 flex-1 flex-col items-center justify-center px-3">
        <div className="pointer-events-none absolute inset-0 flex -translate-y-[1.75px] flex-col items-center justify-center">
          <div className="text-[19.6px] font-extrabold leading-none text-black dark:text-white">{total}</div>
          <div className="mt-1 text-[12px] leading-none text-neutral-500">orders</div>
        </div>
        <svg viewBox="0 0 200 180" preserveAspectRatio="none" role="img" aria-label={`Payment distribution, ${total} settled orders`} className="mx-auto block h-[242.8px] w-full max-w-[277.9px] -translate-y-[1.75px] overflow-visible">
          {total === 0 && (
            <circle
              cx="100"
              cy="90"
              r={PAY.rMid}
              fill="none"
              stroke="#dedede"
              strokeWidth={PAY.rOuter - PAY.rInner}
            />
          )}
          {segments.map((s) =>
            s.fraction ? (
              <path
                key={s.key}
                d={paySegmentPath(payAngle(s.start), payAngle(s.start + s.fraction))}
                fill={s.color}
              />
            ) : null,
          )}
          {labels.map((l) => (
            <polyline
              key={`elbow-${l.key}`}
              points={l.pts}
              fill="none"
              stroke="#000000"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {labels.filter((l) => l.hasBall).map((l) => (
            <circle key={`ball-${l.key}`} cx={l.bx} cy={l.by} r={2} fill="#dc2626" />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 -translate-y-[1.75px]">
          {labels.map((l) => (
            <div
              key={l.key}
              className="absolute whitespace-nowrap"
              style={{ left: `calc(50% + ${l.x}px)`, top: `calc(50% + ${l.y}px)`, transform: `translate(${l.anchorX}, -50%)` }}
            >
              <p className="text-[12px] font-semibold leading-[14px] text-neutral-700">{l.name}</p>
              <p className="text-[12px] leading-[14px] text-neutral-500">{l.pct}%</p>
            </div>
          ))}
        </div>
      </CardContent>
      {amounts.length > 0 && (
        <div className="grid grid-cols-2 gap-x-3 border-t border-gray-100 px-4 py-2 text-[11px] sm:grid-cols-4 dark:border-neutral-800">
          {amounts.map((a) => (
            <div key={a.name} className="flex items-baseline justify-between gap-2">
              <span className="text-gray-500 dark:text-gray-400">{a.name}</span>
              <span className="font-semibold tabular-nums text-black dark:text-white">{formatKpiMoney(a.amount)}</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/** Tender rows are money, and money excludes a cancelled ticket. */
function liveInWindow(orders: PosOrder[], inWindow: Set<string>): PosOrder[] {
  return orders.filter((o) => o.status !== 'CANCELLED' && inWindow.has(businessDateOf(o.createdAt)));
}

/* ------------------------------- channel mix ------------------------------ */

export function ChannelMixCard({ orders, inWindow, className = 'col-span-12 md:col-span-6 xl:col-span-4' }: { orders: PosOrder[]; inWindow: Set<string>; className?: string }) {
  const rows = useMemo(() => {
    const inRange = liveInWindow(orders, inWindow);
    const byType = new Map<string, { tickets: number; net: number; givenBack: number }>();
    for (const o of inRange) {
      const slot = byType.get(o.orderType) ?? { tickets: 0, net: 0, givenBack: 0 };
      slot.tickets += 1;
      slot.net += o.total || 0;
      slot.givenBack += givenBackOf(o);
      byType.set(o.orderType, slot);
    }
    const totalNet = inRange.reduce((s, o) => s + (o.total || 0), 0);
    return (Object.keys(ORDER_TYPE_LABEL) as Array<PosOrder['orderType']>).map((key) => {
      const r = byType.get(key) ?? { tickets: 0, net: 0, givenBack: 0 };
      return { key, name: ORDER_TYPE_LABEL[key], ...r, share: totalNet ? (r.net / totalNet) * 100 : 0 };
    });
  }, [orders, inWindow]);
  const busiest = rows.reduce((best, r) => (r.tickets > best.tickets ? r : best), rows[0]);

  return (
    <CardFrame
      title="Channels"
      sub="Tickets and net sales per order type · cancelled excluded"
      className={className}
      bodyClassName="px-4 py-3"
    >
      {!busiest || rows.every((r) => r.tickets === 0) ? (
        <p className="py-6 text-center text-[11px] text-gray-400">No orders in this period</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="flex items-center gap-2 text-[12px] font-semibold text-black dark:text-white">
                  <img src={orderTypeIconSrc(r.key)} alt="" className="h-4 w-4 mix-blend-multiply" />
                  {r.name}
                </span>
                <span className="shrink-0 text-[12px] tabular-nums text-gray-500 dark:text-gray-400">
                  {r.tickets} · {formatKpiMoney(r.net)}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-neutral-800">
                <div className="h-full rounded-full bg-black dark:bg-white" style={{ width: `${Math.min(100, Math.max(r.share, r.tickets ? 1.5 : 0))}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <SourceNote>Share is each channel's net sales against the window's total.</SourceNote>
    </CardFrame>
  );
}

/* ------------------------------ money out mix ----------------------------- */

export function ExpenseBreakdownCard({
  expenses,
  inWindow,
  totals,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  expenses: ExpenseCategoryLike[];
  inWindow: Set<string>;
  totals: Totals;
  className?: string;
}) {
  const rows = useMemo(() => expenseByCategory(expenses, inWindow).slice(0, 6), [expenses, inWindow]);
  const max = rows.reduce((m, r) => Math.max(m, r.amount), 0);

  return (
    <CardFrame
      title="Money out"
      sub="Expense lines by the category they were posted against"
      right={<CardLink tab="fin-expenses">Expenses</CardLink>}
      className={className}
      bodyClassName="px-4 py-3"
    >
      {!rows.length ? (
        <p className="py-6 text-center text-[11px] text-gray-400">No expense lines posted in this period</p>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((r) => (
            <li key={r.category}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[12px] font-semibold text-black dark:text-white" title={r.category}>
                  {r.category}
                  <span className="ml-1.5 font-normal text-gray-400">
                    {r.lines === 1 ? '1 line' : `${r.lines} lines`}
                  </span>
                </span>
                <span className="shrink-0 text-[12px] font-semibold tabular-nums text-black dark:text-white">
                  {formatKpiMoney(r.amount)}
                  <span className="ml-1.5 font-normal tabular-nums text-gray-400">{Math.round(r.share)}%</span>
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-neutral-800">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${max ? Math.max((r.amount / max) * 100, 2) : 0}%`, background: FO_LINE_INK }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </CardFrame>
  );
}
