'use client';

/**
 * REPORTS — Inventory.
 *
 * Stock value, expiry exposure, wastage and movement all read the inventory
 * store's own records: batch lots at their landed cost (the exact basis the
 * Inventory ▸ Batches tab prints), the wastage log with comps excluded, and the
 * transaction ledger's recorded FIFO costs — no fixture arrays, no period
 * scaling. Figures the stores cannot answer (inventory turnover, per-item
 * "consumed" without recipe mapping) are cut, not estimated.
 */

import { useMemo, useState } from 'react';
import { AlertTriangle, Boxes, CalendarClock, PackageCheck, Trash2, Truck, Warehouse } from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_INK,
  CHART_MID,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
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
import {
  useBatches,
  useInventoryItems,
  useSupplierPayments,
  useTransactions,
  useWastage,
  type InventoryTransaction,
  type SupplierPayment,
  type WastageLog,
} from '@/lib/inventory-store';
import { windowDays } from '@/lib/finance-rollup';
import { localDayOf, movementRows, stockExposure, wastageSummary } from '@/lib/report-queries';

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

/** The ledger kinds that count as movement, plus where each windowed source
 *  records its day — one shared predicate drives both the ladder gate and the
 *  window gate. */
const MOVEMENT_TXNS = new Set<InventoryTransaction['type']>([
  'PURCHASE_RECEIPT',
  'SALE_CONSUMPTION',
  'RECIPE_CONSUMPTION',
]);

function realActivityIn(
  daySet: Set<string>,
  txns: InventoryTransaction[],
  logs: WastageLog[],
  payments: SupplierPayment[],
): boolean {
  return (
    txns.some((t) => {
      const day = localDayOf(t.timestamp);
      return day !== null && MOVEMENT_TXNS.has(t.type) && daySet.has(day);
    }) ||
    logs.some((l) => daySet.has(l.date)) ||
    payments.some((p) => daySet.has(p.date))
  );
}

export default function InventoryReport({ period = '7d' }: { period?: PeriodId }) {
  const items = useInventoryItems();
  const batches = useBatches();
  const liveLogs = useWastage();
  const liveTxns = useTransactions();
  const livePayments = useSupplierPayments();

  const [range, setRange] = useState<PeriodId>(period);
  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);

  // The window is empty when it holds no real inventory activity — no
  // receipts/consumption in the ledger, no wastage entries, no supplier
  // payments. Stock and batch positions are never windowed, so they always
  // read the live stores.
  const empty = useMemo(
    () => !realActivityIn(daySet, liveTxns, liveLogs, livePayments),
    [daySet, liveTxns, liveLogs, livePayments],
  );

  // Same valuation as components/inventory/batches.tsx: open lots at landed
  // unit cost, banded by expiryBucket — one rule, two screens, no drift.
  const exposure = useMemo(() => stockExposure(batches), [batches]);
  const wastage = useMemo(() => wastageSummary(liveLogs, daySet), [liveLogs, daySet]);
  const movement = useMemo(
    () => movementRows(liveTxns, days).map((m) => ({ ...m, label: dayLabel(m.day) })),
    [liveTxns, days],
  );
  const hasMovement = movement.some((m) => m.received > 0 || m.consumed > 0);

  const attention = useMemo(
    () =>
      items
        .filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock')
        .sort((a, b) => (a.available ?? a.currentStock) - (b.available ?? b.currentStock)),
    [items],
  );

  const windowPayments = useMemo(() => livePayments.filter((p) => daySet.has(p.date)), [livePayments, daySet]);
  const supplierCash = windowPayments.reduce((s, p) => s + p.amount, 0);

  const dueSoonValue =
    exposure.buckets.find((b) => b.bucket === 'Expired')!.value +
    exposure.buckets.find((b) => b.bucket === 'Due ≤7 days')!.value;

  const kpis = [
    { label: 'Stock Value', value: currency(exposure.value), delta: `${exposure.lots} lots`, positive: true, hint: 'Qty remaining × landed unit cost', icon: Warehouse },
    { label: 'Expiry Exposure', value: currency(dueSoonValue), delta: `${exposure.buckets.find((b) => b.bucket === 'Expired')!.lots} expired`, positive: dueSoonValue === 0, hint: 'Past or due within 7 days', icon: CalendarClock },
    { label: 'Wastage', value: currency(wastage.cost), delta: `${wastage.entries} entries`, positive: wastage.entries === 0, hint: `${currency(wastage.comped)} staff meals/comps apart`, icon: Trash2 },
    { label: 'Low / Out of Stock', value: String(attention.length), delta: `${items.length} SKUs`, positive: attention.length === 0, hint: 'Current status, not windowed', icon: AlertTriangle },
    { label: 'SKUs Tracked', value: String(items.length), delta: `${batches.length} lots`, positive: true, hint: 'Items on the inventory register', icon: PackageCheck },
    { label: 'Supplier Cash', value: currency(supplierCash), delta: `${windowPayments.length} payments`, positive: true, hint: 'Paid to vendors in the window', icon: Truck },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>
      </div>

      <ReportControls
        description="What the store is worth at cost, what is expiring, what was wasted and what moved — read from the batch ledger, the wastage log and the inventory transaction ledger."
        period={range}
        onPeriodChange={setRange}
      />

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once stock is received, consumed or written off in this window, the movement picture appears here.
          </p>
        </div>
      ) : (
      <Panel
        title="Stock Movement"
        subtitle="Goods received vs recipe/sale consumption, at the FIFO costs the ledger recorded"
      >
        {!hasMovement ? (
          <p className="py-10 text-center text-sm text-gray-400">
            No receipts or consumption booked in this window. Receiving stock (GRN) and deducting sales
            against recipes will fill this in.
          </p>
        ) : (
          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <ComposedChart data={movement} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                <XAxis dataKey="label" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ received: 'Received', consumed: 'Consumed' }} valueMap={{ received: currency, consumed: currency }} />} />
                <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend({ received: 'Received', consumed: 'Consumed' })} />
                <Bar dataKey="received" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={30} />
                <Line type="monotone" dataKey="consumed" stroke={CHART_MID} strokeWidth={2} dot={{ r: 3, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-2 text-[11px] text-gray-400">
          Assumption on the screen, not hidden in it: consumption only covers items mapped to recipes —
          a sale of an unmapped item books no draw and shows as zero cost.
        </p>
      </Panel>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Shelf-life Exposure" subtitle="Open lots and their value at cost, per expiry band">
          <div className="-mx-1 overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[360px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                  <th className="px-3 py-2.5">Band</th>
                  <th className="px-3 py-2.5 text-right">Lots</th>
                  <th className="px-3 py-2.5 text-right">Value at cost</th>
                </tr>
              </thead>
              <tbody>
                {exposure.lots === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No open lots on hand" />
                    </td>
                  </tr>
                ) : (
                  exposure.buckets.map((b) => (
                    <tr key={b.bucket} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2.5 font-semibold text-gray-900">{b.bucket}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{b.lots || <span className="text-gray-300">—</span>}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{b.value ? currency(b.value) : <span className="text-gray-300">—</span>}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                  <td className="px-3 py-3">Total on hand</td>
                  <td className="px-3 py-3 text-right tabular-nums">{exposure.lots}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{currency(exposure.value)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>

        <Panel title={`Wastage · ${opt.label}`} subtitle="Cost impact recorded in the wastage log, by reason">
          <div className="-mx-1 overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[360px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                  <th className="px-3 py-2.5">Reason</th>
                  <th className="px-3 py-2.5 text-right">Cost</th>
                </tr>
              </thead>
              <tbody>
                {wastage.entries === 0 ? (
                  <tr>
                    <td colSpan={2} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No wastage logged in this window" />
                    </td>
                  </tr>
                ) : (
                  wastage.reasons.map((r) => (
                    <tr key={r.reason} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2.5 font-semibold text-gray-900">{r.reason}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{currency(r.cost)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                  <td className="px-3 py-3">Wastage total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{currency(wastage.cost)}</td>
                </tr>
                <tr className="text-gray-500">
                  <td className="px-3 py-2 text-left text-xs">Staff meals / comps (excluded above)</td>
                  <td className="px-3 py-2 text-right text-xs tabular-nums">{currency(wastage.comped)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>
      </div>

      <Panel
        title="Needs Reordering"
        subtitle="Items currently flagged Low Stock or Out of Stock against their reorder point"
      >
        <div className="-mx-1 overflow-x-auto">
          <table data-erp-table="true" className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5 text-left">Item</th>
                <th className="px-3 py-2.5 text-right">On hand</th>
                <th className="px-3 py-2.5 text-right">Available</th>
                <th className="px-3 py-2.5 text-right">Reorder pt</th>
                <th className="px-3 py-2.5 text-right">Par</th>
                <th className="px-3 py-2.5 text-right">Value at cost</th>
                <th className="px-3 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {attention.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="Nothing is below its reorder point right now" />
                  </td>
                </tr>
              ) : (
                attention.map((i) => (
                  <tr key={i.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-2.5 text-left">
                      <p className="font-semibold text-gray-900" title={i.name}>{i.name}</p>
                      <p className="text-[11px] text-gray-400">{i.sku} · {i.category}</p>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{i.currentStock} {i.unit}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{i.available ?? i.currentStock} {i.unit}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">{i.reorderPoint} {i.unit}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">{i.parLevel} {i.unit}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{currency(i.currentStock * i.unitCost)}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${
                          i.status === 'Out of Stock' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        <Boxes className="h-3 w-3" />
                        {i.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] text-gray-400">
          Status is the store's live flag; “value at cost” uses the item's last recorded unit cost.
          Lot-level valuation lives above — this column is an item-level convenience, not a second ledger.
        </p>
      </Panel>
    </div>
  );
}
