'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// FOH ▸ Rider Console — rebuilt cleanly from scratch.
//
// Live delivery operations board backed directly by `pos:orders`,
// `rms:fleet-riders`, `rms:rider-payouts`, `rms:delivery-zones`, and
// `staff-store`. Supports live delivery SLA tracking, rider assignment,
// marking deliveries completed, and inspecting per-rider payouts.

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  MapPin,
  Package,
  PackageCheck,
  Search,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { registerExportProvider } from '@/lib/csv-export';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Modal,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  formatMoney,
  markOrderComplete,
  orderOvertimeMinutes,
  setOrders,
  usePosOrders,
  type PosOrder,
} from '@/lib/pos-store';
import {
  useFleetRiders,
  VEHICLE_LABEL,
  type FleetRider,
} from '@/lib/fleet-rider-store';
import {
  deliveredTicketsFor,
  deliveryFeePaisa,
  isDeliveredTicket,
  liveDeliveryTickets,
  normText,
  pendingForRider,
  recordedUnpaidPaisa,
  settledThisMonthPaisa,
  useRiderPayouts,
  type RiderPayout,
} from '@/lib/rider-payout-store';
import { matchZone, useDeliveryZones, type DeliveryZone } from '@/lib/delivery-zones-store';
import { useStaff } from '@/lib/staff-store';
import { fullName, type StaffStatus } from '@/components/staff/staff-data';
import { fromPaisa } from '@/lib/expense-claim-store';

/* --------------------------------- Helpers -------------------------------- */

type View = 'riders' | 'queue';

const RIDER_STATUS_OPTIONS = [
  { key: 'all', label: 'All Riders' },
  { key: 'active', label: 'Active Riders' },
  { key: 'parked', label: 'Parked Riders' },
] as const;

const ROSTER_TONE: Record<StaffStatus | 'missing', { label: string; badge: string }> = {
  active: { label: 'On Roster', badge: 'bg-emerald-100 text-emerald-700' },
  'on-leave': { label: 'On Leave', badge: 'bg-amber-100 text-amber-700' },
  inactive: { label: 'Inactive', badge: 'bg-gray-100 text-gray-600' },
  missing: { label: 'Off Roster', badge: 'bg-red-100 text-red-700' },
};

const RIDER_COL_WIDTHS = [180, 128, 138, 98, 86, 94, 96, 120, 104, 70];
const RIDER_TABLE_MIN_W = RIDER_COL_WIDTHS.reduce((a, b) => a + b, 0);

const QUEUE_COL_WIDTHS = [165, 220, 114, 86, 135, 96, 110, 72];
const QUEUE_TABLE_MIN_W = QUEUE_COL_WIDTHS.reduce((a, b) => a + b, 0);

function RiderColGroup() {
  return (
    <colgroup>
      {RIDER_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

function QueueColGroup() {
  return (
    <colgroup>
      {QUEUE_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

const minsSince = (ts: number, now: number): number =>
  Math.max(0, Math.floor((now - ts) / 60_000));

function ageLabel(mins: number): string {
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const fmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

const outForDelivery = (orders: PosOrder[]) =>
  liveDeliveryTickets(orders).filter((o) => typeof o.completedAt !== 'number');

const ticketBelongsTo = (riderNameText: string, ticketRider: unknown): boolean =>
  normText(String(ticketRider ?? '')) === normText(riderNameText);

const ticketLabel = (o: { orderNumber: number; tokenNumber: number }) =>
  `BP-${String(o.orderNumber).padStart(5, '0')}${o.tokenNumber ? ` · T${o.tokenNumber}` : ''}`;

interface RiderRow {
  rider: FleetRider;
  name: string;
  role: string;
  roster: StaffStatus | 'missing';
  delivered: number;
  outNow: number;
  pendingCount: number;
  pendingPaisa: number;
  lastDeliveredAt: number;
}

/* ---------------------------------- Root ---------------------------------- */

export default function RiderConsole() {
  const orders = usePosOrders();
  const { riders } = useFleetRiders();
  const { payouts } = useRiderPayouts();
  const { zones } = useDeliveryZones();
  const staff = useStaff();
  const { push } = useToast();

  const [view, setView] = useState<View>('riders');
  const [viewOpen, setViewOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'parked'>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [queueRiderFilter, setQueueRiderFilter] = useState('all');
  const [queueRiderOpen, setQueueRiderOpen] = useState(false);

  const [openRiderId, setOpenRiderId] = useState<string | null>(null);
  const [openTicketKey, setOpenTicketKey] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const slaMin = orderOvertimeMinutes('delivery');

  const out = useMemo(
    () =>
      outForDelivery(orders)
        .slice()
        .sort((a, b) => a.createdAt - b.createdAt),
    [orders],
  );

  const deliveredAll = useMemo(() => orders.filter(isDeliveredTicket), [orders]);

  const allRiderRows = useMemo<RiderRow[]>(() => {
    return riders
      .map<RiderRow>((rider) => {
        const member = staff.find((s) => s.id === rider.staffId);
        const name = member ? fullName(member) : rider.staffId;
        const delivered = deliveredTicketsFor(name, orders, new Set());
        const pending = pendingForRider(rider, orders, payouts);
        return {
          rider,
          name,
          role: member?.role ?? '—',
          roster: member?.status ?? 'missing',
          delivered: delivered.length,
          outNow: out.filter((o) => ticketBelongsTo(name, o.riderName)).length,
          pendingCount: pending.count,
          pendingPaisa: pending.paisa,
          lastDeliveredAt: delivered.reduce((m, o) => Math.max(m, o.completedAt ?? 0), 0),
        };
      })
      .sort((a, b) => b.outNow - a.outNow || b.pendingPaisa - a.pendingPaisa || b.delivered - a.delivered);
  }, [riders, staff, orders, payouts, out]);

  const filteredRiders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRiderRows.filter((r) => {
      if (statusFilter === 'active' && !r.rider.active) return false;
      if (statusFilter === 'parked' && r.rider.active) return false;
      if (!q) return true;
      return [r.name, r.role, VEHICLE_LABEL[r.rider.vehicleType], r.rider.licensePlate].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
  }, [allRiderRows, statusFilter, search]);

  const zoneOf = (address: unknown): DeliveryZone | null =>
    zones.length ? matchZone(String(address ?? ''), zones) : null;

  const filteredQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return out.filter((o) => {
      const rName = (o.riderName ?? '').trim();
      if (queueRiderFilter === 'unassigned' && rName !== '') return false;
      if (
        queueRiderFilter !== 'all' &&
        queueRiderFilter !== 'unassigned' &&
        !ticketBelongsTo(queueRiderFilter, rName)
      ) {
        return false;
      }
      if (!q) return true;
      const zone = zoneOf(o.deliveryAddress);
      return [
        ticketLabel(o),
        o.customerName,
        o.deliveryAddress,
        o.riderName,
        zone?.name,
      ].some((v) => (v || '').toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out, queueRiderFilter, search, zones]);

  const activeRiderNames = useMemo(
    () => allRiderRows.filter((r) => r.rider.active).map((r) => r.name),
    [allRiderRows],
  );

  const owedPaisa = recordedUnpaidPaisa(payouts);
  const settledMonthPaisa = settledThisMonthPaisa(payouts);
  const overOut = out.filter((o) => now - o.createdAt > slaMin * 60_000);

  useEffect(
    () =>
      registerExportProvider('rider-console', () => ({
        filename: 'rider-operations',
        headers: ['Rider', 'Role', 'Status', 'Vehicle', 'Plate', 'Per Drop', 'Delivered', 'Open Tickets', 'Unpaid Drops', 'Unpaid Earnings', 'Last Delivery'],
        rows: filteredRiders.map((r) => [
          r.name,
          r.role,
          ROSTER_TONE[r.roster].label,
          VEHICLE_LABEL[r.rider.vehicleType],
          r.rider.licensePlate || '',
          r.rider.ratePaisa > 0 ? fromPaisa(r.rider.ratePaisa) : 0,
          r.delivered,
          r.outNow,
          r.pendingCount,
          fromPaisa(r.pendingPaisa),
          r.lastDeliveredAt ? fmtDate(r.lastDeliveredAt) : '',
        ]),
      })),
    [filteredRiders],
  );

  const openRider = allRiderRows.find((r) => r.rider.staffId === openRiderId) ?? null;
  const openTicket =
    out.find((o) => `${o.orderNumber}-${o.createdAt}` === openTicketKey) ?? null;

  const handleAssignRider = (order: PosOrder, riderName: string) => {
    const clean = riderName.trim();
    setOrders((prev) =>
      prev.map((o) =>
        o.orderNumber === order.orderNumber && o.createdAt === order.createdAt
          ? { ...o, riderName: clean || undefined }
          : o,
      ),
    );
    push(
      clean
        ? `Assigned ${clean} to ${ticketLabel(order)}`
        : `Cleared rider on ${ticketLabel(order)}`,
      'success',
    );
  };

  const handleMarkDelivered = (order: PosOrder) => {
    markOrderComplete(order.orderNumber, order.createdAt);
    push(`${ticketLabel(order)} marked as delivered`, 'success');
    setOpenTicketKey(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Riders Linked"
          value={String(riders.length)}
          delta=""
          positive
          hint={`${riders.filter((r) => r.active).length} active in register`}
          icon={Users}
        />
        <StatCard
          label="Open Deliveries"
          value={String(out.length)}
          delta=""
          positive={overOut.length === 0}
          hint={`${overOut.length} past ${slaMin}m target`}
          icon={Package}
        />
        <StatCard
          label="Delivered Tickets"
          value={String(deliveredAll.length)}
          delta=""
          positive
          hint="Completed deliveries on record"
          icon={PackageCheck}
        />
        <StatCard
          label="Unsettled Statements"
          value={formatMoney(fromPaisa(owedPaisa))}
          delta=""
          positive={owedPaisa === 0}
          hint={`${formatMoney(fromPaisa(settledMonthPaisa))} paid this month`}
          icon={Wallet}
        />
      </div>

      {/* Search & Filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              view === 'riders'
                ? 'Search rider, role, vehicle or plate...'
                : 'Search ticket, customer, address, zone or rider...'
            }
            aria-label="Search riders or deliveries"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* View dropdown filter */}
        <SubtabFilters>
<Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Select view"
              className="relative w-auto min-w-[11rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {view === 'riders' ? 'Riders' : 'Delivery Queue'}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setView('riders');
                setViewOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                view === 'riders' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              Riders
            </button>
            <button
              type="button"
              onClick={() => {
                setView('queue');
                setViewOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                view === 'queue' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              Delivery Queue
            </button>
          </PopoverContent>
        </Popover>
{view === 'riders' ? (
          <Popover open={statusOpen} onOpenChange={setStatusOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Filter by rider status"
                className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
              >
                {RIDER_STATUS_OPTIONS.find((o) => o.key === statusFilter)?.label ?? 'All Riders'}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="end"
              side="bottom"
              sideOffset={4}
            >
              {RIDER_STATUS_OPTIONS.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(o.key);
                    setStatusOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    statusFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        ) : (
          <Popover open={queueRiderOpen} onOpenChange={setQueueRiderOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Filter queue by rider"
                className="relative w-auto min-w-[10.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
              >
                {queueRiderFilter === 'all'
                  ? 'All Riders'
                  : queueRiderFilter === 'unassigned'
                    ? 'Unassigned'
                    : queueRiderFilter}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[120] max-h-64 w-auto min-w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="end"
              side="bottom"
              sideOffset={4}
            >
              {[
                { key: 'all', label: 'All Riders' },
                { key: 'unassigned', label: 'Unassigned' },
                ...activeRiderNames.map((n) => ({ key: n, label: n })),
              ].map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => {
                    setQueueRiderFilter(o.key);
                    setQueueRiderOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    queueRiderFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}
</SubtabFilters>

        
      </div>

      {/* Active Table */}
      {view === 'riders' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filteredRiders.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: RIDER_TABLE_MIN_W }}
            >
              <RiderColGroup />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Rider / Role</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Status</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Vehicle</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Per Drop</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Delivered</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Open</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Unpaid Drops</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Unpaid Earnings</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Last Delivery</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredRiders.length === 0 ? (
                  <tr>
                    <td colSpan={RIDER_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel
                        row
                        title={riders.length === 0 ? 'No riders linked yet' : 'No riders match your filters'}
                      />
                    </td>
                  </tr>
                ) : (
                  filteredRiders.map((row) => {
                    const tone = ROSTER_TONE[row.roster];
                    return (
                      <tr
                        key={row.rider.staffId}
                        className={`text-center transition-colors hover:bg-gray-50 ${
                          !row.rider.active ? 'opacity-70' : ''
                        }`}
                      >
                        <td className="px-3 py-2.5 text-left align-middle">
                          <p className="truncate font-semibold text-gray-900">{row.name}</p>
                          <p className="truncate text-[11px] leading-tight text-gray-400">{row.role}</p>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <div className="flex flex-col items-center gap-1">
                            <span
                              className={`inline-flex w-[86px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${tone.badge}`}
                            >
                              {tone.label}
                            </span>
                            {!row.rider.active && (
                              <span className="text-[10px] text-gray-400">Parked</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <p className="font-medium text-gray-900">{VEHICLE_LABEL[row.rider.vehicleType]}</p>
                          <p className="truncate text-[11px] leading-tight text-gray-400">
                            {row.rider.licensePlate || 'No plate'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                          {row.rider.ratePaisa > 0
                            ? formatMoney(fromPaisa(row.rider.ratePaisa))
                            : 'Salary'}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums font-medium text-gray-900">
                          {row.delivered}
                        </td>
                        <td
                          className={`px-3 py-2.5 align-middle tabular-nums ${
                            row.outNow > 0 ? 'font-semibold text-amber-700' : 'text-gray-400'
                          }`}
                        >
                          {row.outNow}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                          {row.pendingCount}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums font-medium text-gray-900">
                          {formatMoney(fromPaisa(row.pendingPaisa))}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-500">
                          {row.lastDeliveredAt ? fmtDate(row.lastDeliveredAt) : '—'}
                        </td>
                        <td className="px-2 py-2.5 align-middle">
                          <div className="flex items-center justify-center">
                            <button
                              type="button"
                              onClick={() => setOpenRiderId(row.rider.staffId)}
                              title={`Inspect ${row.name}`}
                              aria-label={`Inspect ${row.name}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-gray-700 transition-colors hover:border-gray-200 hover:bg-gray-100"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filteredQueue.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: QUEUE_TABLE_MIN_W }}
            >
              <QueueColGroup />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Ticket / Customer</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Address / Zone</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Status</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Open For</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Rider</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Fee</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Total</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredQueue.length === 0 ? (
                  <tr>
                    <td colSpan={QUEUE_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No open delivery tickets" />
                    </td>
                  </tr>
                ) : (
                  filteredQueue.map((order) => {
                    const mins = minsSince(order.createdAt, now);
                    const over = now - order.createdAt > slaMin * 60_000;
                    const zone = zoneOf(order.deliveryAddress);
                    const key = `${order.orderNumber}-${order.createdAt}`;
                    return (
                      <tr
                        key={key}
                        className={`text-center transition-colors ${
                          over ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-gray-50'
                        }`}
                      >
                        <td className="px-3 py-2.5 text-left align-middle">
                          <p className="truncate font-mono font-semibold text-gray-900">
                            {ticketLabel(order)}
                          </p>
                          <p className="truncate text-[11px] leading-tight text-gray-400">
                            {order.customerName || 'Walk-in'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-left align-middle">
                          <p className="truncate text-gray-900" title={String(order.deliveryAddress ?? '')}>
                            {order.deliveryAddress || 'No address'}
                          </p>
                          <p className="truncate text-[11px] leading-tight text-gray-400">
                            {zones.length ? zone?.name ?? 'Outside zones' : 'No zone set'}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span
                            className={`inline-flex w-[96px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${
                              over ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                            }`}
                          >
                            {over ? 'Past Target' : 'Out / Open'}
                          </span>
                        </td>
                        <td
                          className={`px-3 py-2.5 align-middle tabular-nums ${
                            over ? 'font-semibold text-red-600' : 'text-gray-700'
                          }`}
                        >
                          {ageLabel(mins)}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span className="block truncate text-gray-700">
                            {order.riderName || 'Unassigned'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                          {formatMoney(fromPaisa(deliveryFeePaisa(order)))}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums font-medium text-gray-900">
                          {formatMoney(order.total)}
                        </td>
                        <td className="px-2 py-2.5 align-middle">
                          <div className="flex items-center justify-center">
                            <button
                              type="button"
                              onClick={() => setOpenTicketKey(key)}
                              title={`Inspect ${ticketLabel(order)}`}
                              aria-label={`Inspect ${ticketLabel(order)}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-gray-700 transition-colors hover:border-gray-200 hover:bg-gray-100"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Rider Detail Modal */}
      {openRider && (
        <RiderDetailModal
          row={openRider}
          openOrders={out.filter((o) => ticketBelongsTo(openRider.name, o.riderName))}
          payouts={payouts.filter((p) => p.staffId === openRider.rider.staffId || normText(p.riderName) === normText(openRider.name))}
          now={now}
          onClose={() => setOpenRiderId(null)}
          onInspectOrder={(order) => {
            setOpenRiderId(null);
            setOpenTicketKey(`${order.orderNumber}-${order.createdAt}`);
          }}
        />
      )}

      {/* Delivery Ticket Modal */}
      {openTicket && (
        <DeliveryTicketModal
          order={openTicket}
          zone={zoneOf(openTicket.deliveryAddress)}
          now={now}
          slaMin={slaMin}
          riderChoices={activeRiderNames}
          onClose={() => setOpenTicketKey(null)}
          onAssignRider={(name) => handleAssignRider(openTicket, name)}
          onMarkDelivered={() => handleMarkDelivered(openTicket)}
        />
      )}
    </div>
  );
}

/* ----------------------------- Rider Detail Modal ------------------------- */

function RiderDetailModal({
  row,
  openOrders,
  payouts,
  now,
  onClose,
  onInspectOrder,
}: {
  row: RiderRow;
  openOrders: PosOrder[];
  payouts: RiderPayout[];
  now: number;
  onClose: () => void;
  onInspectOrder: (order: PosOrder) => void;
}) {
  const recentPayouts = useMemo(
    () => payouts.slice().sort((a, b) => b.recordedAt - a.recordedAt).slice(0, 6),
    [payouts],
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={row.name}
      subtitle={`${row.role} · ${VEHICLE_LABEL[row.rider.vehicleType]}${row.rider.licensePlate ? ` (${row.rider.licensePlate})` : ''}`}
      icon={<Truck className="h-5 w-5" />}
      maxWidth="max-w-2xl"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Delivered</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">{row.delivered}</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Open Now</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-amber-700">{row.outNow}</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Unpaid Drops</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">{row.pendingCount}</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Unpaid Earnings</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {formatMoney(fromPaisa(row.pendingPaisa))}
            </p>
          </div>
        </div>

        {/* Active Deliveries */}
        <div className="space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Active Deliveries ({openOrders.length})
          </p>
          {openOrders.length === 0 ? (
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-3 text-[12px] text-gray-500">
              No active deliveries currently assigned to {row.name}.
            </div>
          ) : (
            <div className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white">
              {openOrders.map((o) => (
                <div key={`${o.orderNumber}-${o.createdAt}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[12px]">
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-gray-900">
                      {ticketLabel(o)}{' '}
                      <span className="font-sans font-normal text-gray-500">· {o.customerName || 'Walk-in'}</span>
                    </p>
                    <p className="truncate text-[11px] text-gray-400">
                      {o.deliveryAddress || 'No address'} · {ageLabel(minsSince(o.createdAt, now))}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-semibold tabular-nums text-gray-900">{formatMoney(o.total)}</span>
                    <button
                      type="button"
                      onClick={() => onInspectOrder(o)}
                      className="rounded-md border border-gray-200 px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-100"
                    >
                      Open
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Payout Statements */}
        <div className="space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Recent Payout Statements ({recentPayouts.length})
          </p>
          {recentPayouts.length === 0 ? (
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-3 text-[12px] text-gray-500">
              No payout statements recorded for {row.name} yet.
            </div>
          ) : (
            <div className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white">
              {recentPayouts.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[12px]">
                  <div>
                    <p className="font-medium text-gray-900">
                      {p.count} drop{p.count === 1 ? '' : 's'} · {fmtDate(p.recordedAt)}
                    </p>
                    {p.paidAt && (
                      <p className="text-[11px] text-gray-400">Settled {fmtDate(p.paidAt)}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex w-[64px] items-center justify-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${
                        p.status === 'paid'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-700'
                      }`}
                    >
                      {p.status === 'paid' ? 'Paid' : 'To Pay'}
                    </span>
                    <span className="font-semibold tabular-nums text-gray-900">
                      {formatMoney(fromPaisa(p.paisa))}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ---------------------------- Delivery Ticket Modal ----------------------- */

function DeliveryTicketModal({
  order,
  zone,
  now,
  slaMin,
  riderChoices,
  onClose,
  onAssignRider,
  onMarkDelivered,
}: {
  order: PosOrder;
  zone: DeliveryZone | null;
  now: number;
  slaMin: number;
  riderChoices: string[];
  onClose: () => void;
  onAssignRider: (riderName: string) => void;
  onMarkDelivered: () => void;
}) {
  const [riderOpen, setRiderOpen] = useState(false);
  const mins = minsSince(order.createdAt, now);
  const over = now - order.createdAt > slaMin * 60_000;

  return (
    <Modal
      open
      onClose={onClose}
      title={ticketLabel(order)}
      subtitle={`${order.customerName || 'Walk-in'}${zone ? ` · ${zone.name}` : ''}`}
      icon={<Package className="h-5 w-5" />}
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={onMarkDelivered}>
            <CheckCircle2 className="h-4 w-4" />
            Mark Delivered
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Status</p>
            <span
              className={`mt-1.5 inline-flex items-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${
                over ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
              }`}
            >
              {over ? 'Past Target' : 'Out / Open'}
            </span>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Open For</p>
            <p className={`mt-1 text-base font-semibold tabular-nums ${over ? 'text-red-600' : 'text-gray-900'}`}>
              {ageLabel(mins)}
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Delivery Fee</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {formatMoney(fromPaisa(deliveryFeePaisa(order)))}
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Order Total</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {formatMoney(order.total)}
            </p>
          </div>
        </div>

        {/* Address */}
        <div className="flex items-start gap-2.5 rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-[12px]">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" />
          <div className="min-w-0">
            <p className="font-medium text-gray-900">{order.deliveryAddress || 'No address recorded'}</p>
            {order.customerPhone && (
              <p className="text-[11px] text-gray-500">{order.customerPhone}</p>
            )}
          </div>
        </div>

        {/* Assign Rider */}
        <div>
          <FieldLabel>Assigned Rider</FieldLabel>
          <Popover open={riderOpen} onOpenChange={setRiderOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
              >
                <span className={order.riderName ? 'text-gray-900' : 'text-gray-400'}>
                  {order.riderName || 'Unassigned'}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[160] max-h-56 w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="start"
              side="bottom"
              sideOffset={4}
            >
              <button
                type="button"
                onClick={() => {
                  onAssignRider('');
                  setRiderOpen(false);
                }}
                className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  !order.riderName ? 'font-semibold text-gray-900' : 'text-gray-600'
                }`}
              >
                Unassigned
              </button>
              {riderChoices.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    onAssignRider(name);
                    setRiderOpen(false);
                  }}
                  className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                    ticketBelongsTo(name, order.riderName)
                      ? 'font-semibold text-gray-900'
                      : 'text-gray-700'
                  }`}
                >
                  {name}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </div>

        {/* Order Items */}
        <div className="space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Order Items ({order.items.length})
          </p>
          <div className="inv-no-scrollbar max-h-52 overflow-y-auto rounded-lg border border-gray-200">
            <table data-erp-table="true" className="w-full border-collapse text-[12px]">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-white/90">
                  <th className="px-3 py-2.5 text-left font-normal">Item</th>
                  <th className="px-3 py-2.5 text-center font-normal">Qty</th>
                  <th className="px-3 py-2.5 text-right font-normal">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {order.items.map((it, idx) => (
                  <tr key={`${it.id}-${idx}`}>
                    <td className="px-3 py-2 text-left font-medium text-gray-900">{it.name}</td>
                    <td className="px-3 py-2 text-center tabular-nums text-gray-700">{it.quantity}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium text-gray-900">
                      {formatMoney(it.price * it.quantity)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  );
}
