'use client';

/**
 * Overview ▸ the six charts the ERP spec asks for. Every figure is read from the
 * live stores the rest of the app writes to — nothing here is sampled, seeded or
 * hardcoded.
 *
 * Two spec slices were deliberately not invented, because the data has no referent
 * for them: `orderType` is only dine-in / takeaway / delivery (no "online"), and
 * there is no branch entity at all. The Order Status donut uses the KITCHEN axis
 * (Pending / Preparing / Ready / Completed) with Cancelled taken from the money
 * axis, because `effectiveKitchenStatus()` maps a cancelled ticket to `closed`.
 */

import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { AXIS_TICK } from '@/components/reports/chart-ui';
import { businessDateOf, type PosOrder } from '@/lib/pos-store';
import type { FinanceDayRow } from '@/lib/finance-rollup';
import type { InventoryItem } from '@/lib/inventory-store';
import { ORDER_TYPE_LABEL, effectiveKitchenStatus } from '@/components/operations/operations-ui';
import { GAUGE, angleFor, clampPercent, isPillFilled, needlePoints, pillAt, pointAt } from '@/lib/gauge-geometry';

// The neutral series: black ink on paper, light ink on black. A literal
// '#000000' disappeared entirely once the dark surface became pure black.
const INK = 'var(--foreground)';
const RED = '#dc2626';
const EMERALD = '#10b981';
const AMBER = '#f59e0b';
const BLUE = '#3b82f6';
const GREY = '#a3a3a3';

type Props = {
  /** Per-day money rows for the banner's period, from `rollupByDay`. */
  rows: FinanceDayRow[];
  /** Every non-cancelled order; this module narrows them to `days`. */
  orders: PosOrder[];
  /** Live inventory items; `status` is already classified by the store. */
  items: InventoryItem[];
  /** Banner period label, so each caption names the window it covers. */
  rangeLabel: string;
};

function Panel({
  title,
  sub,
  empty,
  config = {},
  className = '',
  fill = false,
  bare = false,
  children,
}: {
  title: string;
  sub: string;
  empty: boolean;
  config?: ChartConfig;
  className?: string;
  fill?: boolean;
  /** Renders `children` in the sized box instead of the recharts container — for the
   *  one panel whose plot is plain SVG, since `ChartContainer` wraps in `ResponsiveContainer`. */
  bare?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Card className={fill ? 'flex flex-1 flex-col pt-0 pb-0' : 'pt-0 pb-0'}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-4">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-gray-500">{title}</CardTitle>
          <span className="text-[11px] text-gray-400">{sub}</span>
        </div>
      </CardHeader>
      <CardContent className={fill ? 'flex min-h-0 flex-1 flex-col px-4 py-4' : 'px-4 py-4'}>
        {empty ? (
          <p className={`flex items-center justify-center text-[12px] text-gray-400 ${fill ? 'flex-1' : 'h-[260px]'}`}>
            Nothing recorded in this period.
          </p>
        ) : bare ? (
          <div className={fill ? 'min-h-[160px] w-full flex-1' : className}>{children}</div>
        ) : (
          <ChartContainer config={config} className={fill ? 'min-h-[160px] w-full flex-1' : className}>
            {children}
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The speedometer: 20 radial capsules across a 180° sweep — each one slim where it meets the
 * pivot and fuller at the rim — the ones the value has passed painted red and the rest left as
 * a light track, ticks at 0/25/50/75/100, and a tapered needle on a hollow pivot. Plain SVG,
 * because recharts has no segmented gauge. Every coordinate comes from
 * `lib/gauge-geometry.ts`, which `__tests__/overview-gauge.check.mjs` exercises.
 */
function Gauge({ value }: { value: number }) {
  const clamped = clampPercent(value);
  const needle = needlePoints(clamped);

  return (
    <svg
      viewBox="0 0 200 118"
      role="img"
      aria-label={`Gauge reading ${clamped.toFixed(0)} out of 100`}
      className="mx-auto block h-full w-full"
    >
      {Array.from({ length: GAUGE.segments }, (_, i) => {
        const p = pillAt(i);
        return (
          <path
            key={i}
            d={p.d}
            transform={`translate(${GAUGE.cx} ${GAUGE.cy}) rotate(${p.rotate})`}
            className={isPillFilled(i, clamped) ? 'fill-red-600' : 'fill-gray-200 dark:fill-neutral-700'}
          />
        );
      })}
      {GAUGE.ticks.map((tick) => {
        const p = pointAt(angleFor(tick), GAUGE.tickRadius);
        return (
          <text
            key={tick}
            x={p.x}
            y={p.y}
            textAnchor="middle"
            dominantBaseline="middle"
            className="fill-gray-500 text-[10px] font-medium dark:fill-gray-400"
          >
            {tick}
          </text>
        );
      })}
      <polygon
        points={needle.map((p) => `${p.x},${p.y}`).join(' ')}
        className="fill-indigo-900 dark:fill-indigo-300"
      />
      <circle
        cx={GAUGE.cx}
        cy={GAUGE.cy}
        r={5.5}
        strokeWidth={2.5}
        className="fill-card stroke-indigo-900 dark:stroke-indigo-300"
      />
    </svg>
  );
}

/** Channel-count circles over the margin gauge, in the 3-KPI column beside Financial Overview. */
export function OverviewSideCharts({ rows, orders, rangeLabel }: { rows: FinanceDayRow[]; orders: PosOrder[]; rangeLabel: string }) {
  /** Net as a share of revenue across the window — the gauge's 0-100 sweep. Null when the
   *  window settled nothing, so the needle can rest at 0 instead of inventing a ratio. */
  const margin = useMemo(() => {
    const revenue = rows.reduce((s, r) => s + r.gross, 0);
    return revenue > 0 ? (rows.reduce((s, r) => s + r.net, 0) / revenue) * 100 : null;
  }, [rows]);
  const days = useMemo(() => new Set(rows.map((r) => r.day)), [rows]);
  const channelCounts = useMemo(() => {
    const counts: Record<PosOrder['orderType'], number> = { 'dine-in': 0, takeaway: 0, delivery: 0 };
    for (const o of orders) {
      if (o.status === 'CANCELLED' || !days.has(businessDateOf(o.createdAt))) continue;
      counts[o.orderType] += 1;
    }
    return counts;
  }, [orders, days]);

  return (
    <>
      <div className="relative grid grid-cols-3 gap-2">
        {(Object.keys(ORDER_TYPE_LABEL) as Array<PosOrder['orderType']>).map((key) => (
          <Card key={key} className="relative z-10 flex aspect-square flex-col items-center justify-center gap-1 rounded-full pt-0 pb-0">
            <span className="text-xl font-bold tabular-nums text-gray-900">{channelCounts[key]}</span>
            <span className="text-[12px] font-medium text-gray-500">{ORDER_TYPE_LABEL[key]}</span>
          </Card>
        ))}
        <span aria-hidden="true" className="absolute left-1/6 right-1/6 top-1/2 z-0 h-4 -translate-y-1/2 rounded-full border bg-card shadow-sm" />
      </div>

      <Panel
        bare
        fill
        title="Net Profit Margin"
        sub={
          margin === null
            ? `Nothing settled in this window · ${rangeLabel}`
            : `${margin.toFixed(1)}% of revenue kept as net · ${rangeLabel}`
        }
        empty={false}
      >
        {/* A loss clamps the needle at 0; the caption above still prints the real negative figure. */}
        <Gauge value={margin ?? 0} />
      </Panel>
    </>
  );
}

export default function OverviewCharts({ rows, orders, items, rangeLabel }: Props) {
  const days = useMemo(() => new Set(rows.map((r) => r.day)), [rows]);

  /** Every order inside the banner window, cancelled still included. */
  const windowed = useMemo(
    () => orders.filter((o) => days.has(businessDateOf(o.createdAt))),
    [orders, days],
  );
  /** The same window with cancellations dropped, for anything that is a sale. */
  const inWindow = useMemo(
    () => windowed.filter((o) => o.status !== 'CANCELLED'),
    [windowed],
  );

  const byType = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of inWindow) counts.set(o.orderType, (counts.get(o.orderType) ?? 0) + 1);
    return (Object.keys(ORDER_TYPE_LABEL) as Array<keyof typeof ORDER_TYPE_LABEL>)
      .map((key, i) => ({
        type: key,
        label: ORDER_TYPE_LABEL[key],
        value: counts.get(key) ?? 0,
        fill: [INK, BLUE, AMBER][i],
      }))
      .filter((d) => d.value > 0);
  }, [inWindow]);

  const topItems = useMemo(() => {
    const qty = new Map<string, number>();
    for (const o of inWindow) {
      for (const line of o.items ?? []) {
        if (!line?.name) continue;
        qty.set(line.name, (qty.get(line.name) ?? 0) + (Number(line.quantity) || 0));
      }
    }
    return [...qty.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8)
      .reverse();
  }, [inWindow]);

  /** Kitchen axis, with Cancelled lifted from the money axis — all window-scoped. */
  const byStage = useMemo(() => {
    const bucket = { Pending: 0, Preparing: 0, Ready: 0, Completed: 0 };
    let cancelled = 0;
    for (const o of windowed) {
      if (o.status === 'CANCELLED') {
        cancelled += 1;
        continue;
      }
      const stage = effectiveKitchenStatus(o);
      if (stage === 'new' || stage === 'kitchen') bucket.Pending += 1;
      else if (stage === 'preparing') bucket.Preparing += 1;
      else if (stage === 'ready') bucket.Ready += 1;
      else bucket.Completed += 1;
    }
    const tones: Record<string, string> = { Pending: AMBER, Preparing: BLUE, Ready: EMERALD, Completed: INK, Cancelled: RED };
    return [...Object.entries(bucket), ['Cancelled', cancelled] as [string, number]]
      .map(([label, value]) => ({ label, value: Number(value), fill: tones[label] }))
      .filter((d) => d.value > 0);
  }, [windowed]);

  const health = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of items) counts.set(it.status, (counts.get(it.status) ?? 0) + 1);
    const tones: Record<string, string> = { 'In Stock': EMERALD, 'Low Stock': AMBER, 'Out of Stock': RED, Expired: GREY };
    return ['In Stock', 'Low Stock', 'Out of Stock', 'Expired']
      .map((label) => ({ label, value: counts.get(label) ?? 0, fill: tones[label] }))
      .filter((d) => d.value > 0);
  }, [items]);

  const typeCfg = Object.fromEntries(byType.map((d) => [d.type, { label: d.label, color: d.fill }])) as ChartConfig;
  const topCfg = { value: { label: 'Units sold', color: INK } } satisfies ChartConfig;
  const stageCfg = Object.fromEntries(byStage.map((d) => [d.label, { label: d.label, color: d.fill }])) as ChartConfig;
  const healthCfg = Object.fromEntries(health.map((d) => [d.label, { label: d.label, color: d.fill }])) as ChartConfig;

  const donut = (data: Array<{ label: string; value: number; fill: string }>) => (
    <PieChart>
      <Pie dataKey="value" nameKey="label" data={data} innerRadius="58%" outerRadius="86%" paddingAngle={2} strokeWidth={0} />
      <ChartTooltip
        content={<ChartTooltipContent indicator="dot" formatter={(v, name) => [String(v), String(name)]} />}
      />
    </PieChart>
  );

  return (
    <div className="grid w-full grid-cols-1 gap-2 lg:grid-cols-2">
      <Panel title="Sales by Order Type" sub="Tickets per channel · dine-in, takeaway, delivery" empty={byType.length === 0} config={typeCfg} className="h-[260px] w-full">
        {donut(byType)}
      </Panel>

      <Panel title="Top-Selling Products" sub="Units sold in the period, highest eight" empty={topItems.length === 0} config={topCfg} className="h-[260px] w-full">
        <BarChart data={topItems} layout="vertical" margin={{ top: 4, right: 24, left: 8, bottom: 4 }}>
          <XAxis type="number" tickLine={false} axisLine={false} tick={{ ...AXIS_TICK, fontSize: 11 }} allowDecimals={false} />
          <YAxis type="category" dataKey="name" width={132} tickLine={false} axisLine={false} tick={{ ...AXIS_TICK, fontSize: 11 }} />
          <ChartTooltip content={<ChartTooltipContent indicator="dot" formatter={(v, name) => [String(v), String(name)]} />} />
          <Bar dataKey="value" fill={INK} radius={[0, 4, 4, 0]} maxBarSize={18}>
            <LabelList dataKey="value" position="right" fill="#374151" fontSize={11} />
          </Bar>
        </BarChart>
      </Panel>

      <Panel title="Order Status" sub="Kitchen stages, cancelled read from the payment axis" empty={byStage.length === 0} config={stageCfg} className="h-[260px] w-full">
        {donut(byStage)}
      </Panel>

      <Panel title="Inventory Health" sub="Item status as the store classifies it today" empty={health.length === 0} config={healthCfg} className="h-[260px] w-full">
        {donut(health)}
      </Panel>
    </div>
  );
}
