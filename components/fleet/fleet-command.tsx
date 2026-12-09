'use client';

// Front of House ▸ Delivery — Live Delivery Dispatch Queue, Real Fleet Rider Assignment, ETA Alerts & Order Inspector.

import { useEffect, useMemo, useState } from 'react';
import {
  Bike,
  CheckCircle2,
  ChevronDown,
  Clock,
  MapPin,
  Search,
  Send,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  formatMoney,
  markOrderComplete,
  setOrderKitchenStatus,
  setOrders,
  usePosOrders,
  type PosOrder,
} from '@/lib/pos-store';
import {
  linkRider,
  rosterName,
  setRiderActive,
  useFleetRiders,
  VEHICLE_LABEL,
  VEHICLE_TYPES,
  type VehicleType,
} from '@/lib/fleet-rider-store';
import { useStaff } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { invoiceLabel } from '@/lib/einvoice-store';
import { clickToChatLink } from '@/lib/whatsapp-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

type DispatchStage = 'Preparing' | 'Ready' | 'Delivered';

function stageOf(o: PosOrder): DispatchStage {
  if (o.kitchenStatus === 'served' || o.kitchenStatus === 'closed' || o.completedAt) return 'Delivered';
  if (o.kitchenStatus === 'ready') return 'Ready';
  return 'Preparing';
}

const STAGE_TONE: Record<DispatchStage, string> = {
  Preparing: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Ready: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15',
  Delivered: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
};

const COL_WIDTHS = [110, 215, 165, 110, 95, 110, 155];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

/* ---------------------------------- Root ---------------------------------- */

export default function FleetCommand({ heightClass = 'h-full' }: { heightClass?: string }) {
  const orders = usePosOrders();
  const { riders } = useFleetRiders();
  const staff = useStaff();
  const { push } = useToast();

  const [view, setView] = useState<'dispatch' | 'riders'>('dispatch');
  const [viewOpen, setViewOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<'all' | 'active' | DispatchStage>('active');
  const [riderFilter, setRiderFilter] = useState('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [inspectOrder, setInspectOrder] = useState<PosOrder | null>(null);

  // Add Rider Modal (triggered by pos:add-rider header button)
  const [addRiderOpen, setAddRiderOpen] = useState(false);
  const [staffId, setStaffId] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('motorcycle');
  const [licensePlate, setLicensePlate] = useState('');
  const [rate, setRate] = useState('150');
  const [riderErr, setRiderErr] = useState<string | null>(null);

  useEffect(() => {
    const onAdd = () => {
      setStaffId('');
      setVehicleType('motorcycle');
      setLicensePlate('');
      setRate('150');
      setRiderErr(null);
      setAddRiderOpen(true);
    };
    window.addEventListener('pos:add-rider', onAdd as EventListener);
    return () => window.removeEventListener('pos:add-rider', onAdd as EventListener);
  }, []);

  const deliveryOrders = useMemo(
    () =>
      orders
        .filter((o) => o.orderType === 'delivery' && o.status !== 'CANCELLED' && o.status !== 'REVERSED')
        .sort((a, b) => b.createdAt - a.createdAt),
    [orders],
  );

  const activeRiderNames = useMemo(
    () =>
      riders
        .filter((r) => r.active)
        .map((r) => ({ id: r.staffId, name: rosterName(r.staffId) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [riders],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deliveryOrders.filter((o) => {
      const st = stageOf(o);
      if (stageFilter === 'active' && st === 'Delivered') return false;
      if (stageFilter !== 'all' && stageFilter !== 'active' && st !== stageFilter) return false;
      if (riderFilter !== 'all' && (o.riderName || 'Unassigned') !== riderFilter) return false;
      if (!q) return true;
      return [
        invoiceLabel(o.orderNumber),
        o.customerName ?? '',
        o.deliveryPhone ?? o.customerPhone ?? '',
        o.deliveryAddress ?? '',
        o.riderName ?? '',
      ].some((v) => v.toLowerCase().includes(q));
    });
  }, [deliveryOrders, stageFilter, riderFilter, search]);

  const kpis = useMemo(() => {
    const active = deliveryOrders.filter((o) => stageOf(o) !== 'Delivered');
    const ready = deliveryOrders.filter((o) => stageOf(o) === 'Ready');
    const activeRidersCount = riders.filter((r) => r.active).length;
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayRev = deliveryOrders
      .filter((o) => Number.isFinite(o.createdAt) && new Date(o.createdAt).toISOString().slice(0, 10) === todayIso)
      .reduce((s, o) => s + (o.total || 0), 0);
    return {
      active: active.length,
      ready: ready.length,
      activeRiders: activeRidersCount,
      totalRiders: riders.length,
      todayRev,
    };
  }, [deliveryOrders, riders]);

  useEffect(() => {
    return registerExportProvider('delivery', () => ({
      filename: 'foh-delivery-dispatch',
      headers: ['Invoice', 'Customer', 'Phone', 'Address', 'Rider', 'Total', 'Payment', 'Stage'],
      rows: filtered.map((o) => [
        invoiceLabel(o.orderNumber),
        o.customerName || 'Delivery Guest',
        o.deliveryPhone || o.customerPhone || '',
        o.deliveryAddress || '',
        o.riderName || 'Unassigned',
        o.total,
        o.paymentMethod,
        stageOf(o),
      ]),
    }));
  }, [filtered]);

  const assignRiderToOrder = (o: PosOrder, riderName: string) => {
    setOrders((prev) =>
      prev.map((x) =>
        x.orderNumber === o.orderNumber && x.createdAt === o.createdAt
          ? { ...x, riderName: riderName || undefined }
          : x,
      ),
    );
    push(riderName ? `Assigned ${riderName} to ${invoiceLabel(o.orderNumber)}` : `Unassigned rider on ${invoiceLabel(o.orderNumber)}`, 'success');
  };

  const handleLinkRider = () => {
    setRiderErr(null);
    if (!staffId) {
      setRiderErr('Select a staff member to link as a rider.');
      return;
    }
    const res = linkRider({
      staffId,
      vehicleType,
      licensePlate: licensePlate.trim() || undefined,
      rate: Number(rate) || 0,
    });
    if (!res.ok) {
      setRiderErr(res.error ?? 'Could not link rider.');
      return;
    }
    push(`Added ${rosterName(staffId)} to delivery fleet`, 'success');
    setAddRiderOpen(false);
  };

  const activeFilters = (stageFilter !== 'active' ? 1 : 0) + (riderFilter !== 'all' ? 1 : 0);

  return (
    <div className={`flex ${heightClass} min-h-0 flex-col gap-4 overflow-hidden`}>
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Deliveries"
          value={String(kpis.active)}
          delta=""
          positive
          hint={`${deliveryOrders.length} total delivery orders`}
          icon={Truck}
        />
        <StatCard
          label="Ready for Dispatch"
          value={String(kpis.ready)}
          delta=""
          positive={kpis.ready <= 2}
          hint="Packed & awaiting rider pickup"
          icon={Clock}
        />
        <StatCard
          label="Online Riders"
          value={`${kpis.activeRiders} / ${kpis.totalRiders}`}
          delta=""
          positive={kpis.activeRiders > 0}
          hint="Active fleet riders available"
          icon={Bike}
        />
        <StatCard
          label="Today Delivery Sales"
          value={rs(kpis.todayRev)}
          delta=""
          positive
          hint="Gross delivery revenue today"
          icon={CheckCircle2}
        />
      </div>

      {/* Row 2: Clean Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice #, customer, phone, address, or rider..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{view === 'riders' ? `Rider Board (${riders.length})` : 'Dispatch Queue'}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                { key: 'dispatch', label: 'Dispatch Queue' },
                { key: 'riders', label: `Rider Board (${riders.length})` },
              ] as const
            ).map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => {
                  setView(v.key);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs hover:bg-gray-100 ${
                  view === v.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        {view === 'dispatch' && (
          <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                  activeFilters > 0
                    ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                    : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Filters</span>
                {activeFilters > 0 && (
                  <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-semibold">
                    {activeFilters}
                  </span>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={6}
              className="z-[120] w-64 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-900">Filter Deliveries</span>
                {activeFilters > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setStageFilter('active');
                      setRiderFilter('all');
                    }}
                    className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-gray-500">Dispatch Stage</label>
                  <select
                    value={stageFilter}
                    onChange={(e) => setStageFilter(e.target.value as typeof stageFilter)}
                    className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                  >
                    <option value="active">Active Only</option>
                    <option value="all">All Deliveries</option>
                    <option value="Preparing">Preparing</option>
                    <option value="Ready">Ready for Dispatch</option>
                    <option value="Delivered">Delivered</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-gray-500">Rider</label>
                  <select
                    value={riderFilter}
                    onChange={(e) => setRiderFilter(e.target.value)}
                    className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                  >
                    <option value="all">All Riders</option>
                    <option value="Unassigned">Unassigned</option>
                    {activeRiderNames.map((r) => (
                      <option key={r.id} value={r.name}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>

      {/* Row 3: Active View */}
      {view === 'riders' ? (
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          {riders.length === 0 ? (
            <EmptyPanel icon={Bike} title="No fleet riders linked" hint="Click + Add Rider in the header to link a staff member to delivery dispatch." />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {riders.map((r) => {
                const name = rosterName(r.staffId);
                const assignedActive = deliveryOrders.filter(
                  (o) => o.riderName === name && stageOf(o) !== 'Delivered',
                ).length;
                const deliveredTotal = deliveryOrders.filter(
                  (o) => o.riderName === name && stageOf(o) === 'Delivered',
                ).length;
                return (
                  <div key={r.staffId} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-gray-900">{name}</p>
                        <p className="text-[11px] text-gray-500">
                          {VEHICLE_LABEL[r.vehicleType]}
                          {r.licensePlate ? ` · ${r.licensePlate}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRiderActive(r.staffId, !r.active);
                          push(`${name} is now ${r.active ? 'offline' : 'online'}`, 'success');
                        }}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                          r.active ? 'bg-black text-white' : 'border border-gray-200 bg-gray-100 text-gray-600'
                        }`}
                      >
                        {r.active ? 'Online' : 'Offline'}
                      </button>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-gray-100 pt-2.5 text-xs">
                      <div>
                        <p className="text-[10px] text-gray-400">Active Runs</p>
                        <p className="font-semibold tabular-nums text-gray-900">{assignedActive}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-gray-400">Delivered</p>
                        <p className="font-semibold tabular-nums text-gray-900">{deliveredTotal}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Invoice</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Customer &amp; Address</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Assigned Rider</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Order Total</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Elapsed</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Stage</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No delivery orders in queue" />
                    </td>
                  </tr>
                ) : (
                  filtered.map((o) => {
                    const st = stageOf(o);
                    const mins = Math.max(0, Math.floor((Date.now() - o.createdAt) / 60_000));
                    const phone = o.deliveryPhone || o.customerPhone || '';
                    return (
                      <tr
                        key={`${o.orderNumber}-${o.createdAt}`}
                        onClick={() => setInspectOrder(o)}
                        className="cursor-pointer transition-colors hover:bg-gray-50"
                      >
                        <td className="px-3 py-2.5 align-middle font-mono text-[11px] font-semibold text-gray-900">
                          {invoiceLabel(o.orderNumber)}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <p className="truncate font-semibold text-gray-900">{o.customerName || 'Delivery Guest'}</p>
                          <p className="truncate text-[10px] text-gray-400">
                            {o.deliveryAddress || phone || 'Address not entered'}
                          </p>
                        </td>
                        <td
                          className="px-3 py-2.5 align-middle"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <select
                            value={o.riderName || ''}
                            onChange={(e) => assignRiderToOrder(o, e.target.value)}
                            className="h-7 w-full rounded-md border border-gray-200 bg-white px-2 text-[11px] text-gray-800 outline-none focus:border-gray-400"
                          >
                            <option value="">Unassigned</option>
                            {activeRiderNames.map((r) => (
                              <option key={r.id} value={r.name}>
                                {r.name}
                              </option>
                            ))}
                            {o.riderName && !activeRiderNames.some((r) => r.name === o.riderName) && (
                              <option value={o.riderName}>{o.riderName}</option>
                            )}
                          </select>
                        </td>
                        <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                          {rs(o.total)}
                        </td>
                        <td className={`px-3 py-2.5 align-middle tabular-nums ${st !== 'Delivered' && mins >= 35 ? 'font-semibold text-red-600' : 'text-gray-600'}`}>
                          {mins}m
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STAGE_TONE[st]}`}>
                            {st}
                          </span>
                        </td>
                        <td
                          className="px-3 py-2.5 text-right align-middle"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {phone && (
                              <button
                                type="button"
                                onClick={() => {
                                  const msg = `Hello ${o.customerName || 'there'}, your delivery order ${invoiceLabel(o.orderNumber)} (${rs(o.total)})${o.riderName ? ` is with rider ${o.riderName}` : ' is on its way'}!`;
                                  const url = clickToChatLink(phone, msg);
                                  if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                }}
                                title="Send WhatsApp delivery update"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-600 hover:bg-gray-100"
                              >
                                <Send className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {st === 'Preparing' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOrderKitchenStatus(o.orderNumber, o.createdAt, 'ready');
                                  push(`${invoiceLabel(o.orderNumber)} marked Ready for Dispatch`, 'success');
                                }}
                                className="inline-flex h-7 items-center rounded-md bg-black px-2.5 text-[11px] font-medium text-white hover:bg-neutral-800"
                              >
                                Dispatch
                              </button>
                            )}
                            {st === 'Ready' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOrderKitchenStatus(o.orderNumber, o.createdAt, 'served');
                                  markOrderComplete(o.orderNumber, o.createdAt);
                                  push(`${invoiceLabel(o.orderNumber)} marked Delivered`, 'success');
                                }}
                                className="inline-flex h-7 items-center rounded-md bg-black px-2.5 text-[11px] font-medium text-white hover:bg-neutral-800"
                              >
                                Delivered
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {filtered.length > 0 && (
            <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
              <table
                data-erp-table="true"
                className="w-full border-collapse text-[12px]"
                style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
              >
                <ColGroup widths={COL_WIDTHS} />
                <tfoot className="font-semibold">
                  <tr className="tabular-nums">
                    <td className="text-gray-900">Total ({filtered.length})</td>
                    <td />
                    <td />
                    <td className="text-gray-900">{rs(filtered.reduce((s, o) => s + (o.total || 0), 0))}</td>
                    <td />
                    <td />
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Delivery Order Inspector Modal */}
      {inspectOrder && (
        <Modal
          open
          onClose={() => setInspectOrder(null)}
          title={`Delivery · ${invoiceLabel(inspectOrder.orderNumber)}`}
          subtitle={`${inspectOrder.customerName || 'Delivery Guest'} · ${stageOf(inspectOrder)}`}
          maxWidth="520px"
          footer={<Button onClick={() => setInspectOrder(null)}>Close</Button>}
        >
          <div className="space-y-4">
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-xs">
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Customer</span>
                <span className="font-semibold text-gray-900">{inspectOrder.customerName || '—'}</span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Phone</span>
                <span className="font-medium text-gray-900">{inspectOrder.deliveryPhone || inspectOrder.customerPhone || '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-4 px-3.5 py-2">
                <span className="shrink-0 text-gray-500">Address</span>
                <span className="text-right font-medium text-gray-900">{inspectOrder.deliveryAddress || '—'}</span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Rider</span>
                <span className="font-medium text-gray-900">{inspectOrder.riderName || 'Unassigned'}</span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Order Total</span>
                <span className="font-semibold tabular-nums text-gray-900">{rs(inspectOrder.total)}</span>
              </div>
            </div>
            <div className="rounded-lg border border-gray-200 p-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                Items ({inspectOrder.items.length})
              </p>
              <div className="space-y-1.5 text-xs">
                {inspectOrder.items.map((item, idx) => (
                  <div key={`${item.name}-${idx}`} className="flex items-center justify-between">
                    <span className="text-gray-800">
                      {item.quantity}× {item.name}
                    </span>
                    <span className="tabular-nums text-gray-600">{rs(item.price * item.quantity)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Add Rider Modal */}
      {addRiderOpen && (
        <Modal
          open={addRiderOpen}
          onClose={() => setAddRiderOpen(false)}
          title="Add Fleet Rider"
          subtitle="Link a staff member to the delivery dispatch roster"
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddRiderOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleLinkRider}>Add Rider</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {riderErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {riderErr}
              </div>
            )}
            <div>
              <FieldLabel>Staff Member *</FieldLabel>
              <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                <option value="">Select staff…</option>
                {staff
                  .filter((s) => s.status === 'active')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {fullName(s)} ({s.role})
                    </option>
                  ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Vehicle Type</FieldLabel>
                <Select value={vehicleType} onChange={(e) => setVehicleType(e.target.value as VehicleType)}>
                  {VEHICLE_TYPES.map((v) => (
                    <option key={v} value={v}>
                      {VEHICLE_LABEL[v]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Per-Drop Rate (Rs)</FieldLabel>
                <Input type="number" min="0" value={rate} onChange={(e) => setRate(e.target.value)} />
              </div>
            </div>
            <div>
              <FieldLabel>License Plate (Optional)</FieldLabel>
              <Input value={licensePlate} onChange={(e) => setLicensePlate(e.target.value)} placeholder="e.g. KHI-4821" />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
