'use client';

/**
 * Overview ▸ what drives sales — the ReUI `c-chart-22` ring in the donut's slot.
 *
 * The plot is that component's: a centred SVG `Label` inside the ring, `innerRadius={55}`
 * with `cornerRadius={5}` and `paddingAngle={3}`, a 3px separator stroke, the `activeShape`
 * sector that grows 10px on hover, the in-chart legend and the dot-indicator tooltip.
 *
 * Two deliberate deviations, both stated rather than hidden:
 *   - Its demo config paints with `--chart-1..5`, which are chroma-0 greys in this app — the
 *     muddy ribbons you just had me recolour. The slices keep the emerald/amber/sky hues.
 *   - Its separator is `var(--background)`; this ring sits on the card, so it uses
 *     `var(--card)` or the gaps read as dark seams in dark mode.
 *
 * The data is ours: net sales per `orderType` (gross less that ticket's own discount) from
 * the same non-cancelled orders the KPI strip counts. Reservations are NOT a slice —
 * `lib/reservation-store.ts` stores no amount and no `orderId`/`orderNumber`, so a booking
 * cannot be attributed a rupee without inventing one; it is listed as covers underneath.
 */

import { useMemo, type CSSProperties } from 'react';
import { Label, Pie, PieChart, Sector, type PieSectorDataItem } from 'recharts';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart';
import { RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { discountOf, grossOf, windowDays } from '@/lib/finance-rollup';
import { businessDateOf, formatMoney, usePosOrders } from '@/lib/pos-store';
import { useReservations } from '@/lib/reservation-store';

const CHANNELS = [
  { key: 'dineIn', label: 'Dine-in', color: '#10b981' },
  { key: 'takeaway', label: 'Takeaway', color: '#f59e02' },
  { key: 'delivery', label: 'Delivery', color: '#0ea5e9' },
] as const;

const chartConfig = {
  netSales: { label: 'Net sales' },
  dineIn: { label: 'Dine-in', color: CHANNELS[0].color },
  takeaway: { label: 'Takeaway', color: CHANNELS[1].color },
  delivery: { label: 'Delivery', color: CHANNELS[2].color },
} satisfies ChartConfig;

export default function OverviewChannelCard({ range = '7d' }: { range?: RangeId }) {
  const orders = usePosOrders();
  const reservations = useReservations();

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const inDays = useMemo(() => new Set(days), [days]);
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  /** Net sales per channel — gross less that ticket's own discount. */
  const slices = useMemo(() => {
    const acc: Record<string, number> = { dineIn: 0, takeaway: 0, delivery: 0 };
    for (const o of live) {
      if (!inDays.has(businessDateOf(o.createdAt))) continue;
      const key = o.orderType === 'dine-in' ? 'dineIn' : o.orderType === 'takeaway' ? 'takeaway' : 'delivery';
      acc[key] += grossOf(o) - discountOf(o);
    }
    return CHANNELS.map((c) => ({ channel: c.label, sales: Math.round(acc[c.key]), fill: `var(--color-${c.key})` })).filter((r) => r.sales > 0);
  }, [live, inDays]);

  const total = useMemo(() => slices.reduce((s, r) => s + r.sales, 0), [slices]);
  const top = useMemo(() => [...slices].sort((a, b) => b.sales - a.sales)[0], [slices]);

  /** Bookings in the same window, counted — they have no amount to draw. */
  const covers = useMemo(() => {
    const open = reservations.filter((r) => inDays.has(r.date) && r.status !== 'Cancelled');
    return { bookings: open.length, guests: open.reduce((s, r) => s + (Number(r.partySize) || 0), 0) };
  }, [reservations, inDays]);

  return (
    <Card className="h-full min-h-0 pt-0">
      <CardHeader className="gap-1 border-b py-5">
        <CardTitle>What Drives Sales</CardTitle>
        <CardDescription>
          {total
            ? `${((top.sales / total) * 100).toFixed(1)}% of net sales is ${top.channel.toLowerCase()}, ${opt.label.toLowerCase()}`
            : `Net sales by channel, ${opt.label.toLowerCase()}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col px-2 pt-2 sm:px-4">
        {slices.length === 0 ? (
          <p className="py-16 text-center text-[13px] text-gray-500 dark:text-gray-400">
            No settled tickets in this window, so there is nothing to split.
          </p>
        ) : (
          <>
            {/* The reference sizes this `aspect-square max-h-[300px]`; here the box must fill
                the card or the row overshoots the sidebar's bottom line again — and it needs a
                floor, because `innerRadius={55}` in a box shorter than ~120px leaves the ring
                as a hairline the eye reads as missing. */}
            <ChartContainer config={chartConfig} className="mx-auto aspect-auto min-h-[240px] w-full flex-1">
              <PieChart accessibilityLayer>
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      className="min-w-40 gap-2.5"
                      formatter={(value, name) => (
                        <div className="flex w-full items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <div
                              className="h-2.5 w-2.5 shrink-0 rounded-xs bg-(--color-bg)"
                              style={{ '--color-bg': `var(--color-${name})` } as CSSProperties}
                            />
                            <span className="text-muted-foreground">
                              {chartConfig[name as keyof typeof chartConfig]?.label || name}
                            </span>
                          </div>
                          <span className="text-foreground font-semibold tabular-nums">{formatMoney(Number(value))}</span>
                        </div>
                      )}
                    />
                  }
                />
                <ChartLegend content={<ChartLegendContent nameKey="channel" />} className="-translate-y-2" />
                <Pie
                  data={slices}
                  dataKey="sales"
                  nameKey="channel"
                  innerRadius={55}
                  cornerRadius={5}
                  paddingAngle={3}
                  stroke="var(--card)"
                  strokeWidth={3}
                  activeShape={({ outerRadius = 0, ...props }: PieSectorDataItem) => <Sector {...props} outerRadius={outerRadius + 10} />}
                >
                  <Label
                    content={({ viewBox }) => {
                      if (viewBox && 'cx' in viewBox && 'cy' in viewBox) {
                        return (
                          <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                            <tspan x={viewBox.cx} y={viewBox.cy} className="fill-foreground text-2xl font-bold tabular-nums">
                              {formatMoney(total)}
                            </tspan>
                            <tspan x={viewBox.cx} y={(viewBox.cy || 0) + 20} className="fill-muted-foreground text-xs">
                              Net sales
                            </tspan>
                          </text>
                        );
                      }
                    }}
                  />
                </Pie>
              </PieChart>
            </ChartContainer>

            <ul className="mt-3 flex flex-col gap-1.5 text-[12px]">
              {slices.map((s) => (
                <li key={s.channel} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: s.fill }} />
                  <span className="min-w-0 flex-1 truncate text-gray-600 dark:text-gray-300">{s.channel}</span>
                  <span className="w-12 text-right tabular-nums text-gray-400">{((s.sales / total) * 100).toFixed(1)}%</span>
                  <span className="w-24 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(s.sales)}</span>
                </li>
              ))}
              <li className="mt-1 flex items-center gap-2 border-t border-gray-100 pt-2 text-gray-500 dark:border-neutral-800 dark:text-gray-400">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm border border-dashed border-gray-400 dark:border-neutral-500" />
                <span className="min-w-0 flex-1 truncate">Reservations</span>
                <span className="w-12 text-right tabular-nums">{covers.bookings}</span>
                <span className="w-24 text-right font-semibold tabular-nums">{covers.guests} guests</span>
              </li>
            </ul>
          </>
        )}
      </CardContent>
      <p className="border-t border-gray-100 px-4 py-3 text-[11px] leading-relaxed text-gray-500 dark:border-neutral-800 dark:text-gray-400">
        A booking stores no amount and no order link, so it is counted as covers rather than drawn as a slice.
      </p>
    </Card>
  );
}
