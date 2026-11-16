'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Banknote, CircleDollarSign, Clock, PackageX, Receipt, TrendingDown } from 'lucide-react';
import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatCard } from '@/components/reports/report-ui';
import { AXIS_TICK, ChartTooltip, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
import type { RangeId } from '@/lib/dashboard-filters';
import { RANGE_OPTIONS } from '@/lib/dashboard-filters';
import { usedBytes } from '@/lib/backup-store';
import { allowanceLeft, allowancePercent, CLOUD_ALLOWANCE_LABEL, dialFillPercent, formatBytes } from '@/lib/storage-figures';
import { rollupByDay, sumRows, windowDays, type FinanceDayRow } from '@/lib/finance-rollup';
import { DIAL, dialPillAt, isDialFilled } from '@/lib/gauge-geometry';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { businessDateOf, formatMoney, getCurrency, orderTypeIconSrc, usePosHeldOrders, usePosOrders, usePosTables, type PosOrder } from '@/lib/pos-store';
import { dayShort, pctChange } from '@/lib/expense-model';
import { useExpenses, useInventoryItems } from '@/lib/inventory-store';
import { INITIAL_ORDERS, INITIAL_RIDERS } from '@/components/fleet/data';

import FleetMap from '@/components/fleet/fleet-map-lazy';
import { effectiveKitchenStatus, ORDER_TYPE_LABEL } from '@/components/operations/operations-ui';

/** The 270° dial arc the card below the strip uses: 30 capsules — round at the hub, nearly
 *  square at the rim — with the value printed inside the ring. Angles, the path, the fill rule and
 *  the pivot all come from `lib/gauge-geometry.ts`. The viewBox is cropped to the ring's bounding
 *  box, so the box may change height without the scale — and the circle's px size — moving. */
function DialArc({ value, label, children }: { value: number; label: string; children: React.ReactNode }) {
  const pills = useMemo(() => Array.from({ length: DIAL.segments }, (_, i) => dialPillAt(i)), []);

  return (
    <div className="relative mx-auto h-[238.3px] w-[283.3px] translate-y-[11.1px]">
      <svg
        viewBox="-8.8651 21.649 217.7302 183.1454"
        role="img"
        aria-label={label}
        className="block h-full w-full"
      >
        {pills.map((p, i) => (
          <path
            key={i}
            d={p.d}
            transform={`translate(${DIAL.cx} ${DIAL.cy}) rotate(${p.rotate})`}
            className={isDialFilled(i, value) ? 'fill-[#000000]' : 'fill-[#EBEBEB] dark:fill-neutral-700'}
          />
        ))}
      </svg>
      {/* Second lift: the box is fixed, so the circle scales down inside the viewBox again — apex
          still flush with the top, now 24px of air under it. The pivot has come within 6.625
          viewBox units (8.6px) of the box's centre, which the readout mirrors. */}
      <div className="pointer-events-none absolute inset-0 flex translate-y-[8.6px] flex-col items-center justify-center gap-1">
        {children}
      </div>
    </div>
  );
}

/** House card chrome for a dial: the black-banner tab's title + caption header, then the arc. */
function DialCard({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <Card className="col-span-2 h-[300.7px] gap-0 pt-0 pb-0 xl:col-start-4">
      {/* The shared CardHeader carries `[.border-b]:pb-6`, which out-specifies our `py-*` and sat
          the text high in the band, so the variant is re-stated at the same value every time —
          that is what lets twMerge drop it and keeps the padding symmetric. */}
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">{title}</CardTitle>
          <span className="text-[11px] text-gray-400">{sub}</span>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 items-center justify-center px-4 py-0">{children}</CardContent>
    </Card>
  );
}

/**
 * The numerator is measured, not assumed: `usedBytes()` walks the live keys of the origin this
 * app persists to. The ceiling is the owner's declared allowance in `lib/storage-figures.ts`,
 * so the card reads "how much of your allowance this dataset would take" — and the `local` in
 * the caption is the disclosure that it was measured on the device, because there is no cloud to
 * ask. The figures themselves live in that module so the check can load them.
 */
function StorageDial({ used }: { used: number | null }) {
  const pct = allowancePercent(used);
  return (
    <DialCard
      title="Data Storage"
      sub={
        used === null
          ? `Reading local dataset · ${CLOUD_ALLOWANCE_LABEL} allowance`
          : `${formatBytes(used)} local · ${CLOUD_ALLOWANCE_LABEL} allowance`
      }
    >
      <DialArc value={dialFillPercent(used, DIAL.segments)} label={`Storage ${pct.toFixed(2)} percent of the ${CLOUD_ALLOWANCE_LABEL} allowance`}>
        <span className="text-[19.6px] leading-[28.8px] font-bold tabular-nums text-red-600">{formatBytes(allowanceLeft(used))}</span>
        <span className="text-[12px] font-medium text-gray-500 dark:text-gray-400">Data usage limit</span>
      </DialArc>
    </DialCard>
  );
}

const FO_BAR_INK = '#000000';
const FO_LINE_INK = '#dc2626';

function FinancialOverviewCard({ rows, rangeLabel }: { rows: FinanceDayRow[]; rangeLabel: string }) {
  const data = useMemo(
    () => rows.map((r) => ({ day: r.day, revenue: Math.round(r.gross), expenses: Math.round(r.expenses) })),
    [rows],
  );

  return (
    <Card className="col-span-2 h-[300.7px] pt-0 pb-0 md:col-span-3 xl:col-span-3">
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
            <span className="h-3 w-2 rounded-full" style={{ background: FO_BAR_INK }} />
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
              <Bar yAxisId="left" dataKey="revenue" fill={FO_BAR_INK} radius={[3.2256, 3.2256, 0, 0]} maxBarSize={32} activeBar={{ fill: FO_BAR_INK }} />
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
      </CardContent>
    </Card>
  );
}

/** Order volume over the same window, on the same daily rollup the money chart uses, so the
 *  two cards can never disagree on a day. The dashed line is the period's own mean — it moves
 *  with the filter, which is what makes a quiet day readable as quiet. */
function OrderTrendCard({ rows, rangeLabel }: { rows: FinanceDayRow[]; rangeLabel: string }) {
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
    <Card className="col-span-2 h-[300.7px] pt-0 pb-0 md:col-span-3 xl:col-span-3 xl:col-start-1">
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
              <CartesianGrid strokeDasharray="3 5" stroke="currentColor" className="text-gray-100 dark:text-neutral-800" vertical={false} syncWithTicks />
              {/* Band, not point: the money chart above draws bars on band centres, so sharing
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
                  fill="none"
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

function ChannelCounts({ orders, inWindow }: { orders: PosOrder[]; inWindow: Set<string> }) {
  const tables = usePosTables();
  const heldOrders = usePosHeldOrders();
  const activeTables = tables.filter((table) => table.isActive).sort((a, b) => a.sortOrder - b.sortOrder).slice(0, 10);
  const occupiedTables = new Set(heldOrders.map((order) => order.tableNumber));
  const counts = useMemo(() => {
    const c: Record<PosOrder['orderType'], number> = { 'dine-in': 0, takeaway: 0, delivery: 0 };
    for (const o of orders) {
      if (!inWindow.has(businessDateOf(o.createdAt))) continue;
      c[o.orderType] += 1;
    }
    return c;
  }, [orders, inWindow]);

  return (
    <div className="col-span-2 grid min-h-[300.7px] grid-cols-3 grid-rows-[auto_minmax(0,1fr)] gap-2 self-stretch md:col-span-2 xl:col-span-3 xl:col-start-6">
      {(Object.keys(ORDER_TYPE_LABEL) as Array<PosOrder['orderType']>).map((key) => (
        <Card key={key} className="flex aspect-[1/0.65] flex-col items-center justify-center gap-2 pt-0 pb-0">
          {/* The app's own channel art — the same hosted PNGs `orderTypeIconSrc` gives the
              cashier's order-type selector, and `mix-blend-multiply` for the same reason it
              does: the glyphs are dark on transparent, and on a white card a plain render shows
              a halo. Decorative, because the label underneath already names the channel. */}
          <img src={orderTypeIconSrc(key)} alt="" className="h-7 w-7 mix-blend-multiply" />
          <span className="text-xl font-bold tabular-nums text-red-600">{String(counts[key]).padStart(2, '0')}</span>
          <span className="text-[11px] font-semibold text-black dark:text-white">{ORDER_TYPE_LABEL[key]}</span>
        </Card>
      ))}
      <Card aria-label="Live table occupancy" className="col-span-3 grid min-h-0 grid-cols-5 grid-rows-2 gap-1 overflow-auto bg-white p-2">
        {activeTables.map((table) => {
          const occupied = occupiedTables.has(table.name);
          return (
            <div key={table.id} title={`${table.name} · ${table.seats} seats · ${table.area}`} className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-1 rounded-md border px-1 py-1 ${occupied ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-black'}`}>
              <img src="/icons/overview-table.png" alt="" className={`h-7 w-7 shrink-0 object-contain ${occupied ? 'invert' : ''}`} />
              <span className="w-full truncate text-center text-[10px] font-semibold">{table.name}</span>
            </div>
          );
        })}
        {!activeTables.length && <p className="col-span-5 self-center text-center text-[11px] text-gray-400">No active tables</p>}
      </Card>
    </div>
  );
}

function OrderStatusCard({ orders, inWindow }: { orders: PosOrder[]; inWindow: Set<string> }) {
  const counts = useMemo(() => {
    const result = [0, 0, 0, 0];
    for (const order of orders) {
      if (!inWindow.has(businessDateOf(order.createdAt))) continue;
      if (order.status === 'CANCELLED') {
        result[3] += 1;
        continue;
      }
      const stage = effectiveKitchenStatus(order);
      result[stage === 'served' || stage === 'closed' ? 0 : stage === 'kitchen' || stage === 'preparing' ? 1 : 2] += 1;
    }
    return result;
  }, [orders, inWindow]);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const statuses = [
    { label: 'Completed', color: '#171717', tint: '#e5e5e5', detail: 'Served or closed orders' },
    { label: 'Preparing', color: '#404040', tint: '#ebebeb', detail: 'In the kitchen or preparing' },
    { label: 'Pending', color: '#737373', tint: '#f0f0f0', detail: 'New orders or ready to be served' },
    { label: 'Cancelled', color: '#a3a3a3', tint: '#f2f2f2', detail: 'Cancelled orders' },
  ];
  let offset = 0;

  return (
    <Card className="col-span-2 h-[300.7px] gap-3 pt-0 pb-0 xl:col-start-4">
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">Order Status</CardTitle>
          <span className="text-[11px] text-gray-400">Orders by current status</span>
        </div>
      </CardHeader>
      <CardContent className="px-3 pb-3">
        <svg viewBox="0 0 200 104" role="img" aria-label={`Order status distribution, ${total} orders`} className="mx-auto block w-full max-w-[260px]">
          <path d="M 22 90 A 78 78 0 0 1 178 90" fill="none" stroke="#ebebeb" strokeWidth="24" />
          {statuses.map((status, index) => {
            const fraction = total ? counts[index] / total : 0;
            const start = Math.PI + offset * Math.PI;
            offset += fraction;
            const end = Math.PI + offset * Math.PI;
            if (!fraction) return null;
            return (
              <path
                key={status.label}
                d={`M ${100 + 78 * Math.cos(start)} ${90 + 78 * Math.sin(start)} A 78 78 0 0 1 ${100 + 78 * Math.cos(end)} ${90 + 78 * Math.sin(end)}`}
                fill="none"
                stroke={status.color}
                strokeWidth="24"
                strokeDasharray={fraction < 1 ? `${Math.max(0, fraction * Math.PI * 78 - 1.5)} 1000` : undefined}
              />
            );
          })}
        </svg>
        <div className="grid grid-cols-4 gap-1">
          {statuses.map((status, index) => (
            <div key={status.label} title={status.detail} className="flex min-w-0 flex-col items-center gap-2 rounded-md px-0.5 py-2.5" style={{ backgroundColor: status.tint }}>
              <span className="flex items-center gap-1 text-[11px] font-bold tabular-nums" style={{ color: index === 3 ? '#525252' : status.color }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: status.color }} />
                {total ? Math.round(counts[index] / total * 100) : 0}%
              </span>
              <span className="text-[13px] font-bold tabular-nums text-black">{counts[index]}</span>
              <span className="text-[9px] font-semibold text-black">{status.label}</span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function PaymentDistributionCard({ orders, inWindow }: { orders: PosOrder[]; inWindow: Set<string> }) {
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
  const circumference = 2 * Math.PI * 72;
  let sweep = 0;
  const segments = methods.map((method, slot) => {
    const fraction = total ? counts[method.key] / total : 0;
    const start = sweep;
    sweep += fraction;
    return { ...method, slot, fraction, start, pct: Math.round(fraction * 100) };
  });
  // Elbow connectors: rim (86 units) -> 93 -> 8.8 across, in the ring svg's own
  // units; the label hangs off the elbow end in painted px. The reach is tuned so
  // growing the ring does NOT move the labels — the square stays the same size.
  const VB_X = 269.9 / 200;
  const VB_Y = 238.8 / 180;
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
    const p1 = { x: 100 + 86 * cos, y: 90 + 86 * sin };
    // A straight-up/down label has no room to grow: the card ends right there, so
    // only the two-part elbows get the longer reach.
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

  return (
    <Card className="col-span-2 h-[340.7px] gap-1 pt-0 pb-0 xl:col-start-4">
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
        <svg viewBox="0 0 200 180" preserveAspectRatio="none" role="img" aria-label={`Payment distribution, ${total} settled orders`} className="mx-auto block h-[238.8px] w-full max-w-[269.9px] -translate-y-[1.75px] overflow-visible">
          {total === 0 && <circle cx="100" cy="90" r="72" fill="none" stroke="#dedede" strokeWidth="28" />}
          {segments.map((s) =>
            s.fraction ? (
              <circle
                key={s.key}
                cx="100"
                cy="90"
                r="72"
                fill="none"
                stroke={s.color}
                strokeWidth="28"
                strokeDasharray={`${Math.max(0, s.fraction * circumference - 4)} ${circumference}`}
                strokeDashoffset={-(s.start * circumference + 2)}
                transform="rotate(-90 100 90)"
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
    </Card>
  );
}

function DeliveryMapCard() {
  return (
    <Card className="col-span-2 h-[300.7px] self-start gap-0 overflow-hidden bg-white pt-0 pb-0 xl:col-span-3 xl:col-start-6">
      <CardHeader className="mx-4 flex flex-row items-center justify-between gap-4 border-b px-0 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">Delivery Map</CardTitle>
          <span className="text-[11px] text-gray-400">Riders and delivery routes</span>
        </div>
      </CardHeader>
      <CardContent className="min-h-0 flex-1 px-0 pb-0">
        <FleetMap
          riders={INITIAL_RIDERS}
          orders={INITIAL_ORDERS}
          showRiders
          showOrders
          showRoutes
          showHeatmap={false}
          zoomSignal={{ dir: 0, n: 0 }}
          onSelectRider={() => {}}
          onSelectOrder={() => {}}
          onForceClockOut={() => {}}
          readOnly
        />
      </CardContent>
    </Card>
  );
}

/** en-US is pinned: the live en-IN locale compacts to T/L/Cr, not K/M. */
function formatKpiMoney(value: number) {
  if (Math.abs(value) < 1000) return formatMoney(value);
  return `${getCurrency().symbol} ${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}`;
}

export default function OverviewDashboard({ range = '7d' }: { range?: RangeId }) {
  const orders = usePosOrders();
  const expenses = useExpenses();
  const items = useInventoryItems();

  /** Live localStorage footprint. Null until the first client read; re-measured whenever a
   *  store the backup packs changes, so the figure cannot go stale under a growing board. */
  const [storageUsed, setStorageUsed] = useState<number | null>(null);
  useEffect(() => {
    setStorageUsed(usedBytes());
  }, [orders, expenses, items]);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => windowDays(startOffset, endOffset), [startOffset, endOffset]);
  const inWindow = useMemo(() => new Set(days), [days]);
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const rows = useMemo(() => rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX), [days, live, expenses]);
  const totals = useMemo(() => sumRows(rows), [rows]);
  const previous = useMemo(() => {
    const span = days.length;
    return sumRows(rollupByDay(windowDays(startOffset + span, endOffset + span), live, expenses, PAYROLL_EXPENSE_PREFIX));
  }, [days.length, live, expenses, startOffset, endOffset]);

  const lineCount = useMemo(() => expenses.filter((e) => inWindow.has(e.date)).length, [expenses, inWindow]);

  const avgTicket = totals.tickets ? totals.gross / totals.tickets : 0;
  const prevAvg = previous.tickets ? previous.gross / previous.tickets : 0;

  /** Kitchen-side backlog in the window: anything not yet served or billed. */
  const pendingOrders = useMemo(
    () =>
      live.filter((o) => {
        if (!inWindow.has(businessDateOf(o.createdAt))) return false;
        const stage = effectiveKitchenStatus(o);
        return stage === 'new' || stage === 'kitchen' || stage === 'preparing' || stage === 'ready';
      }).length,
    [live, inWindow],
  );
  const lowStock = useMemo(() => items.filter((i) => i.status === 'Low Stock').length, [items]);
  const outOfStock = useMemo(() => items.filter((i) => i.status === 'Out of Stock').length, [items]);

  return (
    <div className="flex min-h-full flex-col gap-4">
      <div className="grid w-full grid-cols-2 gap-2 [&>div:nth-child(-n+8)]:h-[110px] [&>div:nth-child(-n+8)]:overflow-hidden [&>div:nth-child(-n+8)]:pt-[13px] md:grid-cols-4 xl:grid-cols-8">
        <StatCard label="Sales" value={formatKpiMoney(totals.gross)} delta={pctChange(totals.gross, previous.gross)} positive={totals.gross >= previous.gross} hint={`${opt.label.replace(/^Last /, '')} · less ${formatKpiMoney(totals.discounts)}`} icon={CircleDollarSign} />
        <StatCard label="Orders" value={String(totals.tickets)} delta={pctChange(totals.tickets, previous.tickets)} positive={totals.tickets >= previous.tickets} hint="cancelled excluded" icon={Receipt} />
        <StatCard label="Net Profit" value={formatKpiMoney(totals.net)} delta={pctChange(totals.net, previous.net)} positive={totals.net >= previous.net} hint="collected − expenses" icon={Banknote} />
        <StatCard label="Expenses" value={formatKpiMoney(totals.expenses)} delta={pctChange(totals.expenses, previous.expenses)} positive={totals.expenses <= previous.expenses} hint={`${lineCount} lines`} icon={TrendingDown} />
        <StatCard label="Avg order value" value={avgTicket ? formatKpiMoney(avgTicket) : '—'} delta={pctChange(avgTicket, prevAvg)} positive={avgTicket >= prevAvg} hint="gross ÷ tickets" icon={Activity} />
        <StatCard label="Pending orders" value={String(pendingOrders)} delta="" positive={pendingOrders === 0} hint="not served or billed yet" icon={Clock} />
        <StatCard label="Low stock" value={String(lowStock)} delta="" positive={lowStock === 0} hint="at or under reorder point" icon={AlertTriangle} />
        <StatCard label="Out of stock" value={String(outOfStock)} delta="" positive={outOfStock === 0} hint="nothing left on hand" icon={PackageX} />

        <FinancialOverviewCard rows={rows} rangeLabel={opt.label} />
        <StorageDial used={storageUsed} />
        <ChannelCounts orders={live} inWindow={inWindow} />
        {/* Placed before Order Status so the grid cursor drops to a fresh row at column 1 —
            after it, the same card would land on a fourth row and leave this slot empty. */}
        <OrderTrendCard rows={rows} rangeLabel={opt.label} />
        <OrderStatusCard orders={orders} inWindow={inWindow} />
        <DeliveryMapCard />
        {/* col-start-4 drops it to a fresh row directly under Order Status. */}
        <PaymentDistributionCard orders={orders} inWindow={inWindow} />
      </div>
    </div>
  );
}
