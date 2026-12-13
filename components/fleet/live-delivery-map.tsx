'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Gauge,
  Navigation,
  Search,
  Truck,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import {
  EmptyPanel,
  FilterSelect,
} from '@/components/inventory/inventory-ui';
import DeliveryMap from '@/components/fleet/delivery-map-lazy';
import type { MapOrderPoint } from '@/components/fleet/delivery-map';
import { matchZone, useDeliveryZones } from '@/lib/delivery-zones-store';
import { deliveryFeePaisa, liveDeliveryTickets, orderKeyOf } from '@/lib/rider-payout-store';
import { markOrderComplete, usePosOrders } from '@/lib/pos-store';
import { invoiceLabel } from '@/lib/einvoice-store';
import {
  FleetNotice,
  SLA_TARGET_MIN,
  SLA_WARN_MIN,
  codCashOf,
  computeSlaStats,
  fmtElapsed,
  fmtPaisa,
  fmtRupees,
  paymentModeOf,
} from '@/components/fleet/fleet-ui';

type QueueFilter = 'on-road' | 'delayed' | 'delivered' | 'all';

function fmtTimeAgo(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  if (m < 1) return 'just now';
  if (m === 1) return '1 minute ago';
  if (m < 60) return `${m} minutes ago`;
  const hours = Math.floor(m / 60);
  if (hours === 1) return '1 hour ago';
  if (hours < 24) return `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

interface DispatchPoint extends MapOrderPoint {
  orderTotal: number;
  paymentMode: 'COD' | 'Card' | 'Online' | 'Credit' | 'Mixed';
  codCash: number;
  atRisk: boolean;
  customerName: string;
}

export default function LiveDeliveryMapScreen() {
  const { base: liveBase, zones: liveZones } = useDeliveryZones();
  const liveOrders = usePosOrders();
  const liveDeliv = useMemo(() => liveDeliveryTickets(liveOrders), [liveOrders]);

  const base = liveBase;
  const zones = liveZones;
  const deliveryOrders = liveDeliv;
  const storeEmpty = !base && zones.length === 0 && deliveryOrders.length === 0;

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const [queueFilter, setQueueFilter] = useState<QueueFilter>('on-road');
  const [search, setSearch] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(30);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const [feedback, setFeedback] = useState<{ tone: 'emerald' | 'red'; text: string } | null>(null);

  const points: DispatchPoint[] = useMemo(() => {
    return deliveryOrders
      .map((o) => {
        const delivered = typeof o.completedAt === 'number';
        const endTs = delivered ? (o.completedAt as number) : now;
        const minutes = Math.max(0, Math.round((endTs - o.createdAt) / 60_000));
        const address = String(o.deliveryAddress ?? '').trim();
        const zone = matchZone(address, zones);
        const late = !delivered && minutes >= SLA_TARGET_MIN;
        const atRisk = !delivered && !late && minutes >= SLA_WARN_MIN;
        return {
          key: orderKeyOf(o),
          orderNumber: o.orderNumber,
          createdAt: o.createdAt,
          riderName: String(o.riderName ?? '').trim() || 'Unassigned',
          customerName: String(o.customerName ?? '').trim(),
          address: address || 'No address recorded',
          phone: String(o.customerPhone ?? '').trim(),
          zoneName: zone?.name ?? null,
          minutes,
          late,
          atRisk,
          delivered,
          feePaisa: deliveryFeePaisa(o),
          orderTotal: Number(o.total ?? 0),
          paymentMode: paymentModeOf(o),
          codCash: codCashOf(o),
        };
      })
      .sort((a, b) => {
        if (a.delivered !== b.delivered) return a.delivered ? 1 : -1;
        if (a.late !== b.late) return a.late ? -1 : 1;
        if (a.atRisk !== b.atRisk) return a.atRisk ? -1 : 1;
        return b.createdAt - a.createdAt;
      });
  }, [deliveryOrders, zones, now]);

  const zoneCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of points) {
      if (!p.zoneName) continue;
      const z = zones.find((x) => x.name === p.zoneName);
      if (z) counts[z.id] = (counts[z.id] ?? 0) + 1;
    }
    return counts;
  }, [points, zones]);

  const activeCodTotal = useMemo(
    () => points.filter((p) => !p.delivered).reduce((s, p) => s + p.codCash, 0),
    [points],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return points.filter((p) => {
      if (queueFilter === 'on-road' && p.delivered) return false;
      if (queueFilter === 'delayed' && !p.late) return false;
      if (queueFilter === 'delivered' && !p.delivered) return false;
      if (!q) return true;
      return (
        String(p.orderNumber).includes(q) ||
        invoiceLabel(p.orderNumber).toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q) ||
        p.riderName.toLowerCase().includes(q) ||
        p.customerName.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        (p.zoneName ?? '').toLowerCase().includes(q)
      );
    });
  }, [points, queueFilter, search]);

  const kpis = useMemo(() => {
    const onRoad = points.filter((p) => !p.delivered).length;
    const unassigned = points.filter((p) => !p.delivered && p.riderName === 'Unassigned').length;
    const delayed = points.filter((p) => p.late).length;
    const atRisk = points.filter((p) => p.atRisk).length;
    const delivered = points.filter((p) => p.delivered).length;
    const sla = computeSlaStats(deliveryOrders);
    const revenue = points.reduce((s, p) => s + p.orderTotal, 0);
    const feesPaisa = points.reduce((s, p) => s + p.feePaisa, 0);
    return { onRoad, unassigned, delayed, atRisk, delivered, sla, revenue, feesPaisa };
  }, [points, deliveryOrders]);

  function handleMarkDelivered(orderNumber: number, createdAt: number) {
    markOrderComplete(orderNumber, createdAt);
    setFeedback({ tone: 'emerald', text: `Marked Order #${orderNumber} as delivered.` });
  }

  if (storeEmpty) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Live dispatch pins appear here as soon as delivery orders come through the till.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card Restaurant Dispatch KPI Strip */}
      {!expanded && (
        <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Active Dispatches"
            value={String(kpis.onRoad)}
            delta=""
            positive={kpis.unassigned === 0}
            hint={kpis.unassigned > 0 ? `${kpis.unassigned} unassigned waiting` : 'All active drops assigned'}
            icon={Truck}
          />
          <StatCard
            label={`SLA Breaches (>${SLA_TARGET_MIN}m)`}
            value={String(kpis.delayed)}
            delta=""
            positive={kpis.delayed === 0}
            valueClassName={kpis.delayed > 0 ? 'text-red-600' : 'text-gray-900'}
            hint={kpis.atRisk > 0 ? `${kpis.atRisk} at risk (${SLA_WARN_MIN}–${SLA_TARGET_MIN}m)` : 'No orders approaching breach'}
            icon={AlertTriangle}
          />
          <StatCard
            label="On-Time Delivery Rate"
            value={kpis.sla.onTimePct !== null ? `${kpis.sla.onTimePct}%` : '—'}
            delta=""
            positive={kpis.sla.onTimePct === null || kpis.sla.onTimePct >= 85}
            hint={
              kpis.sla.avgMin !== null
                ? `Avg ${kpis.sla.avgMin}m · ${kpis.delivered} delivered`
                : `${kpis.delivered} delivered`
            }
            icon={Gauge}
          />
          <StatCard
            label="Delivery Order Value"
            value={fmtRupees(kpis.revenue)}
            delta=""
            positive
            hint={`Delivery fees: ${fmtPaisa(kpis.feesPaisa)}`}
            icon={Banknote}
          />
        </div>
      )}

      {feedback && (
        <FleetNotice
          tone={feedback.tone}
          action={
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          }
        >
          {feedback.text}
        </FleetNotice>
      )}

      {/* Row 2: Clean Streamlined Dispatch Toolbar */}
      {!expanded && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200/90 bg-white px-3.5 py-2.5 shadow-sm">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order #, address, customer, rider..."
              className="h-9 w-full rounded-lg border border-gray-200 bg-gray-50/60 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-all focus:border-gray-400 focus:bg-white"
            />
          </div>

          <SubtabFilters>
<FilterSelect
            value={queueFilter}
            onChange={(v) => setQueueFilter(v as QueueFilter)}
            width="w-[150px]"
            ariaLabel="Filter deliveries by status"
            options={[
              { key: 'on-road', label: 'On Road' },
              { key: 'delayed', label: 'Delayed' },
              { key: 'delivered', label: 'Delivered' },
              { key: 'all', label: 'All' },
            ]}
          />
</SubtabFilters>
        </div>
      )}

      {/* Row 3: Split Dispatch Queue + Live OpenFreeMap */}
      <div
        className={`grid min-h-0 flex-1 gap-4 overflow-hidden ${
          expanded ? 'grid-cols-1' : 'grid-cols-1 xl:grid-cols-[400px_1fr]'
        }`}
      >
        {!expanded && (
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-gray-900 shadow-sm">
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2.5">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-gray-900">Live Dispatch Queue</span>
                <span className="ml-2 text-xs font-semibold tabular-nums text-gray-500">({filtered.length})</span>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-medium text-gray-600">
                <span className="tabular-nums font-semibold text-gray-900">COD {fmtRupees(activeCodTotal)}</span>
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-5">
                <EmptyPanel
                  icon={Navigation}
                  title="No matching deliveries"
                  hint="Switch the filter or wait for new POS delivery orders."
                />
              </div>
            ) : (
              <div className="inv-no-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
                {filtered.slice(0, visibleLimit).map((p) => {
                  const selected = selectedKey === p.key;
                  return (
                    <div
                      key={p.key}
                      onClick={() => setSelectedKey(selected ? null : p.key)}
                      className={`cursor-pointer overflow-hidden rounded-xl border transition-all ${
                        selected
                          ? 'border-gray-900 bg-gray-50/70 ring-1 ring-gray-900/10'
                          : 'border-gray-200 bg-white hover:border-gray-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-gray-200/80 px-3 py-2">
                        <div className="flex items-baseline gap-2">
                          <span className="text-[12px] font-semibold tracking-tight tabular-nums text-gray-900">
                            {invoiceLabel(p.orderNumber)}
                          </span>
                          <span className="text-[10.5px] font-normal text-gray-400">
                            {p.delivered ? `Delivered · ${fmtTimeAgo(p.minutes)}` : fmtTimeAgo(p.minutes)}
                          </span>
                        </div>
                        <span className="rounded-md bg-gray-100 px-2 py-1 text-[9.5px] font-semibold leading-none tracking-wide text-gray-600">
                          {p.paymentMode}
                        </span>
                      </div>

                      <div className="space-y-1.5 px-3 py-2.5">
                        <div className="text-[11px] leading-snug">
                          <span
                            className={`line-clamp-2 ${
                              p.address === 'No address recorded' ? 'text-gray-400' : 'text-gray-700'
                            }`}
                          >
                            {p.address}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-gray-500">
                          <span className="font-medium text-gray-800">{p.riderName}</span>
                          {p.phone && (
                            <>
                              <span className="text-gray-300">·</span>
                              <span className="font-mono text-gray-500">{p.phone}</span>
                            </>
                          )}
                          <span className="text-gray-300">·</span>
                          <span className="text-gray-500">{p.zoneName ?? 'Outside zones'}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-gray-200/80 px-3 py-2.5">
                        <div className="flex items-center gap-1.5 leading-none tabular-nums">
                          <span className="text-[12px] font-semibold text-gray-900">{fmtRupees(p.orderTotal)}</span>
                          <span className="text-gray-300">·</span>
                          <span className="text-[10.5px] text-gray-400">Fee {fmtPaisa(p.feePaisa)}</span>
                        </div>
                        {!p.delivered && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMarkDelivered(p.orderNumber, p.createdAt);
                            }}
                            className="inline-flex items-center rounded-lg bg-gray-900 px-3 py-2 text-[10.5px] font-medium leading-none text-white transition-colors hover:bg-black"
                          >
                            Mark Delivered
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {filtered.length > visibleLimit && (
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((n) => n + 30)}
                    className="w-full rounded-lg border border-gray-200 bg-white py-2 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-50"
                  >
                    Show 30 more ({filtered.length - visibleLimit} remaining)
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <DeliveryMap
            base={base}
            zones={zones}
            orders={filtered}
            selectedOrderKey={selectedKey}
            onSelectOrder={setSelectedKey}
            onMarkDelivered={handleMarkDelivered}
            zoneCounts={zoneCounts}
            onRoadCount={kpis.onRoad}
            expanded={expanded}
            onToggleExpand={() => setExpanded((v) => !v)}
            className="h-full min-h-[380px] w-full"
          />
        </div>
      </div>
    </div>
  );
}
