'use client';

/**
 * Operational cards ported from the old `overview-dashboard.tsx`, behaviour verbatim:
 * the SVG geometry, class strings and empty-state texts are untouched. The only change
 * is placement — each card takes a `className` span for the 12-column board grid
 * instead of the hard-coded `xl:col-start-*` slots of the old 8-column layout.
 * The delivery map did not come: it rendered fictional riders from seed data.
 */

import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usedBytes } from '@/lib/backup-store';
import { allowanceLeft, allowancePercent, CLOUD_ALLOWANCE_LABEL, dialFillPercent, formatBytes } from '@/lib/storage-figures';
import { ARC, DIAL, arcSectorPath, dialPillAt, isDialFilled } from '@/lib/gauge-geometry';
import { businessDateOf, formatMoney, orderTypeIconSrc, usePosHeldOrders, usePosTables, type PosNotification, type PosOrder } from '@/lib/pos-store';
import { resolveKind, type NotificationPriority } from '@/lib/notifications';
import { relativeTime } from '@/lib/pos-analytics';
import type { InventoryItem } from '@/lib/inventory-store';
import { lowStockRows, movementDirection, movementLocation, recentMovements } from '@/lib/overview-stock-cards';
import { effectiveKitchenStatus, ORDER_TYPE_LABEL } from '@/components/operations/operations-ui';

/** The 270° dial arc the card below the strip uses: 30 capsules — round at the hub, nearly
 *  square at the rim — with the value printed inside the ring. Angles, the path, the fill rule and
 *  the pivot all come from `lib/gauge-geometry.ts`. The viewBox is cropped to the ring's bounding
 *  box, so the box may change height without the scale — and the circle's px size — moving. */
export function DialArc({ value, label, children }: { value: number; label: string; children: React.ReactNode }) {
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
            className={isDialFilled(i, value) ? 'fill-[#000000] dark:fill-white' : 'fill-[#EBEBEB] dark:fill-neutral-700'}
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
export function DialCard({
  title,
  sub,
  children,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  title: string;
  sub: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={`h-[300.7px] gap-0 pt-0 pb-0 ${className}`}>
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
 *
 * `used` keeps the old dashboard's contract (it re-measured whenever a packed store changed);
 * omitted, the card measures this device's footprint once on mount.
 */
export function StorageDial({ used, className }: { used?: number | null; className?: string }) {
  const [measured, setMeasured] = useState<number | null>(null);
  useEffect(() => {
    if (used === undefined) setMeasured(usedBytes());
  }, [used]);
  const value = used ?? measured;
  const pct = allowancePercent(value);
  return (
    <DialCard
      title="Data Storage"
      sub={
        value === null
          ? `Reading local dataset · ${CLOUD_ALLOWANCE_LABEL} allowance`
          : `${formatBytes(value)} local · ${CLOUD_ALLOWANCE_LABEL} allowance`
      }
      className={className}
    >
      <DialArc value={dialFillPercent(value, DIAL.segments)} label={`Storage ${pct.toFixed(2)} percent of the ${CLOUD_ALLOWANCE_LABEL} allowance`}>
        {/* The caption used to call the headroom "Data usage limit" in permanent red, which read as
            an alarm at 4 percent used. Red is reserved for the band where the allowance is tight. */}
        <span className={`text-[19.6px] leading-[28.8px] font-bold tabular-nums ${pct >= 80 ? 'text-red-600' : 'text-black dark:text-white'}`}>
          {formatBytes(allowanceLeft(value))}
        </span>
        <span className="text-[12px] font-medium text-gray-500 dark:text-gray-400">free of the {CLOUD_ALLOWANCE_LABEL} allowance</span>
      </DialArc>
    </DialCard>
  );
}

export function ChannelCounts({
  orders,
  inWindow,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  orders: PosOrder[];
  inWindow: Set<string>;
  className?: string;
}) {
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
    <div className={`grid min-h-[300.7px] grid-cols-3 grid-rows-[auto_minmax(0,1fr)] gap-2 self-stretch ${className}`}>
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

export function OrderStatusCard({
  orders,
  inWindow,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  orders: PosOrder[];
  inWindow: Set<string>;
  className?: string;
}) {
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
    { label: 'Completed', color: 'light-dark(#171717, #e5e5e5)', tint: 'light-dark(#e5e5e5, #262626)', detail: 'Served or closed orders' },
    { label: 'Preparing', color: 'light-dark(#404040, #d4d4d4)', tint: 'light-dark(#ebebeb, #2a2a2a)', detail: 'In the kitchen or preparing' },
    { label: 'Pending', color: 'light-dark(#737373, #a3a3a3)', tint: 'light-dark(#f0f0f0, #2e2e2e)', detail: 'New orders or ready to be served' },
    { label: 'Cancelled', color: '#a3a3a3', tint: 'light-dark(#f2f2f2, #303030)', detail: 'Cancelled orders' },
  ];
  let offset = 0;

  return (
    <Card className={`h-[300.7px] gap-3 pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">Order Status</CardTitle>
          <span className="text-[11px] text-gray-400">Orders by current status</span>
        </div>
      </CardHeader>
      <CardContent className="px-3 pb-3">
        <svg viewBox="0 0 200 104" role="img" aria-label={`Order status distribution, ${total} orders`} className="mx-auto block w-full max-w-[260px]">
          <path d={arcSectorPath(Math.PI, 2 * Math.PI)} fill="#ebebeb" />
          {statuses.map((status, index) => {
            const fraction = total ? counts[index] / total : 0;
            const start = Math.PI + offset * Math.PI;
            offset += fraction;
            if (!fraction) return null;
            // The daylight each segment leaves before the next, as an angle on the radius the old
            // stroke ran along. A lone status keeps the whole sweep, as its dasharray did.
            const end = Math.PI + offset * Math.PI - (fraction < 1 ? ARC.gap / ARC.rMid : 0);
            return <path key={status.label} d={arcSectorPath(start, end)} fill={status.color} />;
          })}
        </svg>
        <div className="grid grid-cols-4 gap-1">
          {statuses.map((status, index) => (
            <div key={status.label} title={status.detail} className="flex min-w-0 flex-col items-center gap-2 rounded-md px-0.5 py-2.5" style={{ backgroundColor: status.tint }}>
              <span className="flex items-center gap-1 text-[11px] font-bold tabular-nums" style={{ color: index === 3 ? 'light-dark(#525252, #a3a3a3)' : status.color }}>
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

/**
 * The five most recent inventory movements inside the selected period. The row logic is the one
 * already written for the old dashboard (`recentMovements` newest-first, `movementDirection` from
 * the signed quantity, `movementLocation` resolving a seed row's name-as-id as well as a live
 * slug), so this card only supplies the Overview shell and the window filter every other card on
 * this page already respects.
 */
export function StockMovementsCard({
  txns,
  inWindow,
  locations,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  txns: Parameters<typeof recentMovements>[0];
  inWindow: Set<string>;
  locations: { id: string; name: string }[];
  className?: string;
}) {
  const rows = useMemo(() => recentMovements(txns.filter((t) => inWindow.has(t.timestamp.slice(0, 10)))), [txns, inWindow]);
  return (
    <Card className={`h-[300.7px] gap-0 pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">Stock Movements</CardTitle>
          <span className="text-[11px] text-gray-400">Latest inventory in and out</span>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-100 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400">
              <th className="px-4 py-2">Date</th>
              <th className="px-3 py-2">Product</th>
              <th className="px-3 py-2">Type</th>
              <th className="px-3 py-2">Qty</th>
              <th className="px-4 py-2 text-right">Location</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const dir = movementDirection(t);
              return (
                <tr key={t.id} className="border-b border-gray-100 text-[12px] text-gray-700 last:border-0 dark:text-gray-300">
                  <td className="whitespace-nowrap px-4 py-2">
                    {new Date(t.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </td>
                  <td className="px-3 py-2 font-medium text-black dark:text-white">{t.itemName}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${dir === 'In' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                      {dir}
                    </span>
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {Math.abs(t.quantity)}
                    <span className="ml-1 text-gray-400">{t.unit}</span>
                  </td>
                  <td className="px-4 py-2 text-right">{movementLocation(t, locations)}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[11px] text-gray-400">
                  No stock movements in this period
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

/**
 * The items that need ordering, ranked by how far under their reorder point they sit — the
 * `lowStockRows` rule already written for the old dashboard, so the ranking matches what that page
 * shows and the two never disagree. Stock is a point-in-time readout, so this card deliberately
 * ignores the period filter: a par level does not age with the window.
 *
 * `Order qty` is par level less on hand and `Est. cost` that quantity at the item's own unit cost —
 * both derived here, from fields the store already carries, and nothing is written anywhere.
 */
export function ReorderQueueCard({
  items,
  suppliers,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  items: InventoryItem[];
  suppliers: { id: number; name: string }[];
  className?: string;
}) {
  const rows = useMemo(() => lowStockRows(items), [items]);
  return (
    <Card className={`h-[300.7px] gap-0 pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">Reorder Queue</CardTitle>
          <span className="text-[11px] text-gray-400">Items at or under their reorder point</span>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        {/* table-fixed plus a percentage budget: without it a long supplier name wraps to three
            lines and the five rows measure 358px against the card's 240px of content. */}
        <table className="w-full table-fixed">
          <thead>
            <tr className="border-b border-gray-100 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400">
              <th className="w-[27%] px-4 py-2">Item</th>
              <th className="w-[13%] px-3 py-2 text-right">On hand</th>
              <th className="w-[9%] px-3 py-2 text-right">Par</th>
              <th className="w-[25%] px-3 py-2">Supplier</th>
              <th className="w-[13%] px-3 py-2 text-right">Order qty</th>
              <th className="w-[13%] px-4 py-2 text-right">Est. cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const orderQty = Math.max(0, i.parLevel - i.currentStock);
              const supplier = suppliers.find((s) => s.id === i.preferredSupplierId)?.name ?? '—';
              return (
                <tr key={i.id} className="border-b border-gray-100 text-[12px] text-gray-700 last:border-0 dark:text-gray-300">
                  <td className="truncate px-4 py-2 font-medium text-black dark:text-white" title={i.name}>{i.name}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {i.currentStock}
                    <span className="ml-1 text-gray-400">{i.unit}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-gray-500">{i.parLevel}</td>
                  <td className="truncate px-3 py-2" title={supplier}>{supplier}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {orderQty}
                    <span className="ml-1 text-gray-400">{i.unit}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatMoney(orderQty * i.unitCost)}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-[11px] text-gray-400">
                  Nothing below its reorder level
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

/** The dot carries the priority the alert registry assigns, so this card and the Notifications tab
 *  cannot disagree about how urgent something is. */
export const PRIORITY_DOT: Record<NotificationPriority, string> = {
  critical: 'bg-red-500',
  warning: 'bg-amber-500',
  info: 'bg-blue-500',
  success: 'bg-emerald-500',
};

/**
 * The alert feed as a card: newest first, unread in bold, the age from the same `relativeTime` the
 * analytics page uses. Read-only on purpose — marking an alert read belongs to the tab that owns
 * it, not to a glance at the dashboard, so nothing here writes to the store.
 */
export function NotificationsCard({
  notifications,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  notifications: PosNotification[];
  className?: string;
}) {
  const rows = useMemo(() => [...notifications].sort((a, b) => b.timestamp - a.timestamp), [notifications]);
  const unread = useMemo(() => rows.filter((n) => !n.read).length, [rows]);
  return (
    <Card className={`h-[300.7px] gap-0 pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">Notifications</CardTitle>
          <span className="text-[11px] text-gray-400">Alerts raised by the system, newest first</span>
        </div>
        {unread > 0 && (
          <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-600">
            {unread} new
          </span>
        )}
      </CardHeader>
      <CardContent className="min-h-0 flex-1 overflow-y-auto px-0 pb-0">
        <ul>
          {rows.map((n) => {
            const kind = resolveKind(n.type);
            return (
              <li key={n.id} className="flex items-start gap-2.5 border-b border-gray-100 px-4 py-2 last:border-0">
                <span className={`mt-[6px] h-2 w-2 shrink-0 rounded-full ${PRIORITY_DOT[kind.priority]}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <p className={`truncate text-[12px] ${n.read ? 'font-semibold text-gray-600 dark:text-gray-300' : 'font-bold text-gray-900 dark:text-white'}`}>
                      {n.title}
                    </p>
                    <span className="ml-auto shrink-0 text-[11px] tabular-nums text-gray-400">{relativeTime(n.timestamp)}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-gray-500">{n.message}</p>
                </div>
              </li>
            );
          })}
          {!rows.length && (
            <li className="px-4 py-6 text-center text-[11px] text-gray-400">Nothing needs you right now</li>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}
