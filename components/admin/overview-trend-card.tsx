'use client';

/**
 * Overview ▸ Sales, Expenses & Profit — the shadcn interactive area card, on real money.
 *
 * The card shell, the range select, the gradient fills, the focus dot, the legend and the
 * 250px plot are the reference's; only the numbers are ours. They come from the same
 * `rollupByDay` pass the KPI strip above reads — gross as Sales, the day's cost lines as
 * Expenses, `collected − expenses` as Profit — so the chart and the cards cannot disagree,
 * and a quiet day stays on the axis at zero instead of vanishing.
 *
 * One deliberate difference: the reference stacks its two series. These three cannot —
 * Profit is what is left of Sales after Expenses, and a day can lose money, so a negative
 * segment would fold the stack over. They overlay as gradient areas instead.
 */

import { useMemo } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, Tooltip, XAxis, YAxis } from 'recharts';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AXIS_TICK } from '@/components/reports/chart-ui';
import { RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { useExpenses } from '@/lib/inventory-store';
import { rollupByDay, windowDays } from '@/lib/finance-rollup';

/**
 * Three hues, not the grayscale ladder: on a full-width plot the three `--chart-*` grays
 * stacked into one muddy band. Emerald is money in, red is money out — the app's own accent
 * pair, the same one the CRM drawer uses — and cyan is the residual. All three are mid-tone,
 * so they stay legible on the white card and on the dark one.
 */
const chartConfig = {
  sales: { label: 'Sales', color: '#10b981' },
  expenses: { label: 'Expenses', color: '#ef4444' },
  profit: { label: 'Profit', color: '#0ea5e9' },
} satisfies ChartConfig;

const dayLabel = (value: string | number) =>
  new Date(`${value}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function OverviewTrendCard({
  range = '7d',
  onRange,
}: {
  range?: RangeId;
  /** The window is owned by the page so this card and the donut beside it cannot drift. */
  onRange?: (next: RangeId) => void;
}) {
  const orders = usePosOrders();
  const expenses = useExpenses();

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const data = useMemo(
    () =>
      rollupByDay(windowDays(opt.startOffset, opt.endOffset), live, expenses, PAYROLL_EXPENSE_PREFIX).map((r) => ({
        date: r.day,
        sales: Math.round(r.gross),
        expenses: Math.round(r.expenses),
        profit: Math.round(r.net),
      })),
    [opt, live, expenses],
  );

  return (
    <Card className="h-full min-h-0 pt-0">
      <CardHeader className="flex items-center gap-2 space-y-0 border-b py-5 sm:flex-row">
        <div className="grid flex-1 gap-1">
          <CardTitle>Sales, Expenses &amp; Profit</CardTitle>
          <CardDescription>One point per day, {opt.label.toLowerCase()} — settled tickets and posted costs only</CardDescription>
        </div>
        <Select value={range} onValueChange={(v) => v && onRange?.(v)}>
          <SelectTrigger aria-label="Select a value" className="hidden w-[160px] rounded-lg sm:flex">
            <SelectValue placeholder={opt.label} />
          </SelectTrigger>
          <SelectContent className="rounded-xl">
            {RANGE_OPTIONS.map((o) => (
              <SelectItem key={o.id} value={o.id} className="rounded-lg">
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col px-2 pt-4 sm:px-6 sm:pt-6">
        <ChartContainer
          config={chartConfig}
          className="aspect-auto min-h-0 w-full flex-1"
          aria-label="Sales, expenses and profit per day"
        >
          <ComposedChart data={data}>
            <defs>
              {(['sales', 'expenses', 'profit'] as const).map((key) => (
                <linearGradient key={key} id={`fill-${key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={`var(--color-${key})`} stopOpacity={0.8} />
                  <stop offset="95%" stopColor={`var(--color-${key})`} stopOpacity={0.1} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={24}
              tick={{ ...AXIS_TICK, fontSize: 10 }}
              tickFormatter={dayLabel}
            />
            <YAxis stroke="none" tick={false} axisLine={false} width={14} tickFormatter={(v: number) => String(v)} />
            <Tooltip
              cursor={{ stroke: 'var(--chart-2)', strokeWidth: 1, strokeDasharray: '4 4' }}
              content={
                <ChartTooltipContent
                  indicator="dot"
                  labelFormatter={(value) => dayLabel(value as string)}
                  formatter={(value, name) => [formatMoney(Number(value)), chartConfig[name as keyof typeof chartConfig]?.label ?? String(name)]}
                />
              }
            />
            <Area
              type="natural"
              dataKey="sales"
              stroke={`var(--color-sales)`}
              strokeWidth={2}
              fill={`url(#fill-sales)`}
              fillOpacity={0.35}
              dot={false}
              activeDot={{ r: 4 }}
            />
            <Area
              type="natural"
              dataKey="expenses"
              stroke={`var(--color-expenses)`}
              strokeWidth={2}
              fill={`url(#fill-expenses)`}
              fillOpacity={0.35}
              dot={false}
              activeDot={{ r: 4 }}
            />
            <Line
              type="natural"
              dataKey="profit"
              stroke={`var(--color-profit)`}
              strokeWidth={2.5}
              dot={false}
              activeDot={{ r: 4 }}
            />
            <ChartLegend content={<ChartLegendContent />} className="px-1.25 pb-1.25" />
          </ComposedChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
