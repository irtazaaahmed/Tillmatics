'use client';

/**
 * Tier 3 — where the money came from and where it went, as charts.
 *
 * `FinancialOverviewCard` and `OrderTrendCard` are the cards the previous board already drew,
 * carried across with their tuned geometry intact: bars on band centres so the two time axes line
 * up column for column, the period's own mean as the dashed `#dc2626` reference line, and one
 * accent colour only. `ExpenseBreakdownCard` is new: money out grouped by the category the expense was posted
 * against, which is the one breakdown a P&L reader asks for after sales.
 */

import { useMemo } from 'react';
import { Area, Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AXIS_TICK, ChartTooltip, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
import { dayShort } from '@/lib/expense-model';
import { businessDateOf, formatMoney, type PosOrder } from '@/lib/pos-store';
import { useReservations } from '@/lib/reservation-store';
import { givenBackOf, type FinanceDayRow } from '@/lib/finance-rollup';
import { expenseByCategory, type ExpenseCategoryLike } from '@/lib/overview-metrics';
import { ORDER_TYPE_LABEL } from '@/components/operations/operations-ui';
import { OverviewTabLink, CardFrame, CardLink, FO_LINE_INK, formatKpiMoney } from './shell';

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
    <Card className={`h-[352px] min-h-[352px] max-h-[352px] min-w-0 gap-3 border-border py-0 shadow-none ${className}`}>
      <CardHeader className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3.5 [.border-b]:pb-3.5">
        <div className="grid gap-1">
          <CardTitle className="text-sm font-semibold text-gray-900 dark:text-white">
            <OverviewTabLink tab="fin-revenue">Financial Overview</OverviewTabLink>
            {rows.length > 1 && (
              <span className="ml-1.5 inline-block text-[11px] font-medium text-red-600">
                ({dayShort(rows[0].day)} - {dayShort(rows[rows.length - 1].day)})
              </span>
            )}
          </CardTitle>
          <span className="text-xs text-muted-foreground">Daily totals · {rangeLabel}</span>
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
      <CardContent className="min-h-0 flex-1 px-2 pb-2 sm:px-4">
        {quiet ? (
          <div className="flex h-full items-center justify-center rounded-lg bg-muted/40 px-4 text-center text-xs text-muted-foreground">
            No sales and no expenses in this period
          </div>
        ) : (
        <div className="h-full w-full">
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
                zIndex={1101}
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

export const ORDER_TREND_HEIGHT = 'h-[352px] min-h-[352px] max-h-[352px]';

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
    <Card className={`${ORDER_TREND_HEIGHT} min-w-0 gap-3 border-border py-0 shadow-none ${className}`}>
      <CardHeader className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3.5 [.border-b]:pb-3.5">
        <div className="grid gap-1">
          <CardTitle className="text-sm font-semibold text-gray-900 dark:text-white">
            <OverviewTabLink tab="analytics">Order Trend</OverviewTabLink>
            {rows.length > 1 && (
              <span className="ml-1.5 inline-block text-[11px] font-medium text-red-600">
                ({dayShort(rows[0].day)} - {dayShort(rows[rows.length - 1].day)})
              </span>
            )}
          </CardTitle>
          <span title="Cancelled orders excluded" className="text-xs text-muted-foreground">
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
      <CardContent className="min-h-0 flex-1 px-2 pb-2 sm:px-4">
        {total > 0 ? (
        <div className="h-full w-full text-black dark:text-white">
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
                  dot={({ cx, cy }) => (
                    <circle cx={cx} cy={cy} r={3.5} stroke="currentColor" strokeWidth={2} style={{ fill: '#ffffff', fillOpacity: 1, opacity: 1 }} />
                  )}
                  activeDot={{ r: 5, fill: '#ffffff', fillOpacity: 1, stroke: 'currentColor', strokeWidth: 2 }}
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
        </div>
        ) : (
          <p className="flex h-full items-center justify-center rounded-lg bg-muted/40 px-4 text-center text-xs text-muted-foreground">
            No orders in this period
          </p>
        )}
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
    { key: 'cash', name: 'Cash', wedge: 'fill-[#171717] dark:fill-[#e5e5e5]' },
    { key: 'card', name: 'Card', wedge: 'fill-[#404040] dark:fill-[#d4d4d4]' },
    { key: 'online', name: 'Online', wedge: 'fill-[#737373] dark:fill-[#a3a3a3]' },
    { key: 'split', name: 'Split', wedge: 'fill-[#a3a3a3]' },
  ] as const;
  const total = methods.reduce((sum, method) => sum + counts[method.key], 0);
  const values = useMemo(() => {
    const result: Record<PosOrder['paymentMethod'], number> = { cash: 0, card: 0, online: 0, split: 0 };
    for (const order of orders) {
      if (order.status !== 'PAID' && order.status !== 'PARTIAL') continue;
      if (!inWindow.has(businessDateOf(order.createdAt))) continue;
      result[order.paymentMethod] += order.total || 0;
    }
    return result;
  }, [orders, inWindow]);
  const slices = methods.map((method) => ({ ...method, count: counts[method.key], amount: values[method.key] })).filter((slice) => slice.count > 0);

  return (
    <CardFrame
      title={<OverviewTabLink tab="analytics">Payment distribution</OverviewTabLink>}
      sub="Settled orders"
      className={className}
      bodyClassName="flex min-h-0 flex-1 flex-col px-4 py-3"
    >
      <div className="flex min-h-0 flex-1 items-center justify-center [container-type:size]">
        <div className="relative aspect-square w-[min(100cqw,100cqh)] shrink-0">
          <div className="absolute inset-[2%]">
            {slices.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={slices}
                    dataKey="count"
                    nameKey="name"
                    innerRadius="75%"
                    outerRadius="100%"
                    paddingAngle={slices.length > 1 ? 2 : 0}
                    cornerRadius={3}
                    startAngle={90}
                    endAngle={-270}
                  >
                    {slices.map((slice) => (
                      <Cell key={slice.key} className={`${slice.wedge} stroke-none`} />
                    ))}
                  </Pie>
                  <Tooltip
                    wrapperStyle={{ zIndex: 20 }}
                    content={({ active, payload }) => {
                      const slice = payload?.[0]?.payload as (typeof slices)[number] | undefined;
                      if (!active || !slice) return null;
                      return (
                        <ChartTooltip
                          active
                          label={slice.name}
                          hideIndicators
                          payload={[
                            { graphicalItemId: 'payment-count', dataKey: 'count', name: 'Orders', value: slice.count, color: 'var(--foreground)' },
                            { graphicalItemId: 'payment-share', dataKey: 'share', name: 'Share', value: slice.count / total * 100, color: 'var(--muted-foreground)' },
                            { graphicalItemId: 'payment-amount', dataKey: 'amount', name: 'Order value', value: slice.amount, color: 'var(--foreground)' },
                          ]}
                          valueMap={{ share: (value) => `${Math.round(value)}%`, amount: formatMoney }}
                        />
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <svg viewBox="0 0 200 200" className="mx-auto block h-full w-auto">
                <circle cx="100" cy="100" r="86" fill="none" strokeWidth="26" className="stroke-muted" />
              </svg>
            )}
            <div className="pointer-events-none absolute inset-[18%] flex flex-col items-center justify-center gap-2 rounded-full border border-border/50 bg-card px-3 text-center shadow-sm">
              <p className="text-[11px] leading-tight font-medium text-muted-foreground">Total Orders</p>
              <p className="text-[19.6px] leading-[28.8px] font-bold tabular-nums">
                {total.toLocaleString()}
              </p>
            </div>
          </div>
        </div>
      </div>
    </CardFrame>
  );
}

/** Tender rows are money, and money excludes a cancelled ticket. */
function liveInWindow(orders: PosOrder[], inWindow: Set<string>): PosOrder[] {
  return orders.filter((o) => o.status !== 'CANCELLED' && inWindow.has(businessDateOf(o.createdAt)));
}

/* ------------------------------- channel mix ------------------------------ */

export function ChannelMixCard({ orders, inWindow, className = 'col-span-12 md:col-span-6 xl:col-span-4' }: { orders: PosOrder[]; inWindow: Set<string>; className?: string }) {
  const reservations = useReservations();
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
    const activeReservations = reservations.filter(
      (r) => r.status !== 'Cancelled' && inWindow.has(r.date),
    );
    const resKeys = new Set(activeReservations.map((r) => `${r.date}|${r.tableNumber}`));
    let resNet = 0;
    let resGivenBack = 0;
    for (const o of inRange) {
      if (o.orderType === 'dine-in' && o.tableNumber && resKeys.has(`${businessDateOf(o.createdAt)}|${o.tableNumber}`)) {
        resNet += o.total || 0;
        resGivenBack += givenBackOf(o);
      }
    }
    const totalNet = inRange.reduce((s, o) => s + (o.total || 0), 0);
    const baseRows = (Object.keys(ORDER_TYPE_LABEL) as Array<PosOrder['orderType']>).map((key) => {
      const r = byType.get(key) ?? { tickets: 0, net: 0, givenBack: 0 };
      return {
        key: key as string,
        name: ORDER_TYPE_LABEL[key],
        unit: r.tickets === 1 ? 'ticket' : 'tickets',
        ...r,
        share: totalNet ? (r.net / totalNet) * 100 : 0,
      };
    });
    baseRows.push({
      key: 'reservation',
      name: 'Reservation',
      unit: activeReservations.length === 1 ? 'booking' : 'bookings',
      tickets: activeReservations.length,
      net: resNet,
      givenBack: resGivenBack,
      share: totalNet ? (resNet / totalNet) * 100 : 0,
    });
    return baseRows;
  }, [orders, inWindow, reservations]);
  const busiest = rows.reduce((best, r) => (r.tickets > best.tickets ? r : best), rows[0]);

  const empty = !busiest || rows.every((r) => r.tickets === 0);
  return (
    <CardFrame
      title={<OverviewTabLink tab="channels">Channels</OverviewTabLink>}
      sub="Tickets & net sales"
      className={className}
      bodyClassName={empty ? "grid flex-1 place-items-center px-4 py-3" : "flex min-h-0 flex-1 flex-col px-4 py-3"}
    >
      {empty ? (
        <p className="text-center text-xs text-muted-foreground">No orders</p>
      ) : (
        <ul className="grid flex-1 auto-rows-fr gap-2">
          {rows.map((r) => (
            <li key={r.key} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 transition-colors hover:border-foreground/25 hover:bg-muted/25">
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold text-foreground">
                  {r.name}
                </p>
                <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                  {r.tickets} {r.unit}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-base leading-tight font-semibold tracking-tight tabular-nums text-foreground">{formatKpiMoney(r.net)}</p>
                <p className="mt-1 inline-flex rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">{Math.round(r.share)}% of sales</p>
              </div>
            </li>
          ))}
        </ul>
      )}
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
      sub="Expenses by category"
      right={<CardLink tab="fin-expenses">Expenses</CardLink>}
      className={className}
      bodyClassName="px-4 py-3"
    >
      {!rows.length ? (
        <p className="py-6 text-center text-xs text-muted-foreground">No expense lines posted in this period</p>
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
