'use client';

/**
 * Rider Console — the delivery operations board, rebuilt on the real stores.
 *
 * The previous version was fiction: a hardcoded RESTAURANT coordinate, an
 * INITIAL_RIDERS list, INITIAL_ORDERS demo tickets, star ratings, fabricated
 * earnings, and a `setInterval` that walked fake markers across a Leaflet map.
 * All of it is DELETED, because none of it is backed by a persisted record:
 *   • POS orders store no coordinates, no travel duration and no distance —
 *     there is nothing to plot and nothing to time;
 *   • the app has no location feed and no serviceWorker/BroadcastChannel
 *     machinery, so "live position", "last ping" and ETA cannot exist;
 *   • availability is a roster fact (staff-store `status`), not a heartbeat —
 *     no rider-online indicator is rendered.
 * The map panel is gone rather than replaced with an empty simulation; if a
 * real map is ever wanted, components/fleet/delivery-map-lazy.tsx already
 * centres on the owner-entered base and this board's ticket list feeds it.
 *
 * What this screen reads on every render:
 *   • pos:orders            — via lib/rider-payout-store's own predicates
 *                             (`liveDeliveryTickets`, `isDeliveredTicket`,
 *                             `deliveryFeePaisa`) and `orderOvertimeMinutes`
 *                             from lib/pos-store for the delivery SLA.
 *   • rms:fleet-riders      — the rider register (useFleetRiders).
 *   • rms:rider-payouts     — statements, through `recordedUnpaidPaisa`,
 *                             `settledThisMonthPaisa`, `pendingForRider`,
 *                             `deliveredTicketsFor` — the ONE attribution rule,
 *                             imported, never re-implemented, so this console
 *                             and Fleet ▸ Rider payouts cannot disagree about
 *                             who earned what.
 *   • rms:delivery-zones    — zone names/fees via `matchZone` (zones carry NO
 *                             delivery-time SLA; the UI says so).
 *   • rms:staff (staff-store) — the human behind every rider link.
 */

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Bike,
  Car,
  ClipboardList,
  Clock3,
  Package,
  PackageCheck,
  Search,
  ShieldAlert,
  Truck,
  UserCog,
  Users,
  Wallet,
} from 'lucide-react';
import {
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  formatMoney,
  orderOvertimeMinutes,
  usePosOrders,
} from '@/lib/pos-store';
import {
  DELIVERY_ROLES,
  useFleetRiders,
  VEHICLE_LABEL,
  type FleetRider,
  type VehicleType,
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
} from '@/lib/rider-payout-store';
import { matchZone, useDeliveryZones, type DeliveryZone } from '@/lib/delivery-zones-store';
import { useStaff } from '@/lib/staff-store';
import { fullName, type StaffStatus } from '@/components/staff/staff-data';
import { fromPaisa } from '@/lib/expense-claim-store';
import { cn } from '@/lib/utils';

/* -------------------------------- helpers ---------------------------------- */

const minsSince = (ts: number, now: number): number => Math.max(0, Math.floor((now - ts) / 60_000));

function ageLabel(mins: number): string {
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const fmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString(undefined, { day: '2-digit', month: 'short' });

const VEHICLE_ICON: Record<VehicleType, typeof Bike> = {
  motorcycle: Bike,
  bicycle: Bike,
  car: Car,
  van: Truck,
};

/** Roster availability — a staff-record fact, never a heartbeat. */
const ROSTER_CHIP: Record<StaffStatus, { tone: 'good' | 'warn' | 'idle'; label: string }> = {
  active: { tone: 'good', label: 'On roster' },
  'on-leave': { tone: 'warn', label: 'On leave' },
  inactive: { tone: 'idle', label: 'Inactive' },
};

/**
 * The ticket a rider is currently carrying: a live (not dead) delivery ticket
 * with no completedAt stamp. `liveDeliveryTickets` is the store's own filter —
 * no second liveness rule is written here.
 */
const outForDelivery = (orders: ReturnType<typeof usePosOrders>) =>
  liveDeliveryTickets(orders).filter((o) => typeof o.completedAt !== 'number');

/**
 * The till's free-text `riderName` on a ticket is the only ticket→rider link
 * that exists. Matching uses the payout store's OWN `normText` folding — the
 * same primitive `deliveredTicketsFor` compares with — so this console and the
 * payout screen resolve a name identically.
 */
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

/* --------------------------------- screen ---------------------------------- */

export default function RiderConsole() {
  const orders = usePosOrders();
  const { riders } = useFleetRiders();
  const { payouts } = useRiderPayouts();
  const { zones } = useDeliveryZones();
  const staff = useStaff();

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'parked'>('all');

  const slaMin = orderOvertimeMinutes('delivery');

  const out = useMemo(() => {
    return outForDelivery(orders)
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt);
  }, [orders]);

  const deliveredAll = useMemo(() => orders.filter(isDeliveredTicket), [orders]);

  const rows = useMemo<RiderRow[]>(() => {
    const q = query.trim().toLowerCase();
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
      .filter((r) => {
        if (statusFilter !== 'all' && (statusFilter === 'active') !== r.rider.active) return false;
        if (q && !(r.name.toLowerCase().includes(q) || r.role.toLowerCase().includes(q))) return false;
        return true;
      })
      .sort((a, b) => b.pendingPaisa - a.pendingPaisa || b.delivered - a.delivered);
  }, [riders, staff, orders, payouts, out, query, statusFilter]);

  /** Roster staff whose role says "rides out" but who are not linked yet. */
  const unlinkedDeliveryStaff = useMemo(() => {
    const linked = new Set(riders.map((r) => r.staffId));
    return staff.filter(
      (s) => DELIVERY_ROLES.includes(String(s.role)) && !linked.has(s.id) && s.status === 'active',
    );
  }, [staff, riders]);

  const zoneOf = (address: unknown): DeliveryZone | null =>
    zones.length ? matchZone(String(address ?? ''), zones) : null;

  const now = Date.now();
  const owedPaisa = recordedUnpaidPaisa(payouts);
  const settledMonthPaisa = settledThisMonthPaisa(payouts);
  const overOut = out.filter((o) => now - o.createdAt > slaMin * 60_000);

  const columns: TableColumn[] = [
    { label: 'Rider', width: 168 },
    { label: 'Availability', width: 130 },
    { label: 'Vehicle', width: 136 },
    { label: 'Per drop', width: 96, align: 'right' },
    { label: 'Delivered', width: 92, align: 'right' },
    { label: 'Out now', width: 78, align: 'right' },
    { label: 'Unpaid earnings', width: 132, align: 'right' },
    { label: 'Last drop', width: 92 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Riders linked"
          value={riders.length}
          hint={
            riders.length
              ? `${riders.filter((r) => r.active).length} active · every row is a staff-roster person`
              : 'The register is empty — link staff under Fleet ▸ Riders. Nothing is seeded.'
          }
          icon={Users}
          tone={riders.length ? 'neutral' : 'warn'}
        />
        <Metric
          label="Out for delivery"
          value={out.length}
          hint="Live delivery tickets with no completedAt stamp (pos:orders)"
          icon={Package}
          tone={out.length ? 'warn' : 'good'}
        />
        <Metric
          label="Delivered tickets"
          value={deliveredAll.length}
          hint="Completed deliveries whose status did not die afterwards"
          icon={PackageCheck}
          tone={deliveredAll.length ? 'good' : 'neutral'}
        />
        <Metric
          label="Owed on statements"
          value={formatMoney(fromPaisa(owedPaisa))}
          hint={`Recorded, not settled · ${formatMoney(fromPaisa(settledMonthPaisa))} paid out this month`}
          icon={Wallet}
          tone={owedPaisa ? 'warn' : 'good'}
        />
      </div>

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-foreground">Attribution is the payout store&apos;s own rule</strong> — a ticket
          belongs to the rider whose roster name matches the till&apos;s <em>riderName</em> text, exactly how Fleet ▸
          Rider payouts counts earned drops, so the two screens cannot disagree. Orders store no coordinates,
          duration or distance and the app has no location feed, so there is{' '}
          <strong className="text-foreground">no map, no positions and no ETA here</strong> — availability comes from
          the staff roster. Delivery zones hold fees and address keywords but no time promise; the &quot;past SLA&quot;
          flag uses the till&apos;s delivery over-time setting (currently {slaMin} min, Settings ▸ Order buzzer).
        </p>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                aria-label="Search riders by name or role"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rider, role…"
                className={cn(FIELD, 'w-52 pl-7')}
              />
            </div>
            <div role="group" aria-label="Rider status filter" className="flex rounded-lg border border-border p-0.5">
              {(
                [
                  ['all', 'All'],
                  ['active', 'Linked & active'],
                  ['parked', 'Parked'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStatusFilter(id)}
                  aria-pressed={statusFilter === id}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                    statusFilter === id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="ml-auto text-[11px] text-muted-foreground">
              {out.length} ticket{out.length === 1 ? '' : 's'} out · {overOut.length} past the {slaMin}-min SLA
            </p>
          </Toolbar>

          <Panel
            title="Rider register"
            subtitle="Every figure is computed from live POS delivery tickets through the payout store's shared functions — nothing is stored as a counter here, so it cannot drift."
            className="min-h-0 flex-1"
          >
            {riders.length === 0 ? (
              <EmptyState
                icon={UserCog}
                title="No riders linked yet"
                description="The rider register (rms:fleet-riders) starts empty by design: a rider is a link to a staff-roster person, made under Fleet ▸ Riders. Deliveries, earnings and payouts all derive from real tickets once riders exist — an empty register shows zeros because nothing has been recorded, not because anyone performed badly."
              />
            ) : (
              <Table columns={columns} caption="Rider register with live delivery figures" ariaLabel="Rider register">
                {rows.map((r) => {
                  const Icon = VEHICLE_ICON[r.rider.vehicleType] ?? Bike;
                  const chip = r.roster === 'missing' ? null : ROSTER_CHIP[r.roster];
                  return (
                    <tr key={r.rider.staffId} className={cn(TABLE_ROW, !r.rider.active && 'opacity-60')}>
                      <td className={cn(TABLE_CELL, 'font-semibold text-foreground')}>
                        <span className="block truncate" title={`Staff id ${r.rider.staffId}`}>{r.name}</span>
                        <span className="mt-0.5 block truncate text-[10.5px] font-normal normal-case tracking-normal text-muted-foreground">
                          {r.role}
                        </span>
                      </td>
                      <td className={TABLE_CELL}>
                        <div className="flex flex-wrap items-center gap-1">
                          {chip ? (
                            <StatusChip tone={chip.tone} label={chip.label} />
                          ) : (
                            <StatusChip tone="bad" label="Off roster" />
                          )}
                          {!r.rider.active && <StatusChip tone="idle" label="Parked" icon={ClipboardList} />}
                        </div>
                      </td>
                      <td className={cn(TABLE_CELL, 'text-foreground')}>
                        <span className="flex items-center gap-1.5">
                          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="truncate">{VEHICLE_LABEL[r.rider.vehicleType]}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-[10.5px] tabular-nums text-muted-foreground">
                          {r.rider.licensePlate ?? 'no plate recorded'}
                        </span>
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>
                        {r.rider.ratePaisa > 0 ? formatMoney(fromPaisa(r.rider.ratePaisa)) : <span className="text-muted-foreground">salary only</span>}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')} title={`${r.delivered} delivered tickets, including any already on a payout`}>
                        {r.delivered}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums', r.outNow ? 'font-bold text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>
                        {r.outNow}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')} title={`${r.pendingCount} delivered ticket${r.pendingCount === 1 ? '' : 's'} not on any statement, at the current rate`}>
                        {r.pendingCount ? formatMoney(fromPaisa(r.pendingPaisa)) : <span className="font-normal text-muted-foreground">—</span>}
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>
                        {r.lastDeliveredAt ? fmtDate(r.lastDeliveredAt) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel
            title="Out for delivery"
            subtitle={
              zones.length
                ? 'Live delivery tickets, oldest first. Zone = the store\'s own keyword match on the recorded address.'
                : 'Live delivery tickets, oldest first. No delivery zones are configured, so tickets are not bucketed by area.'
            }
          >
            {out.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                Nothing is out right now — every live delivery ticket has been marked delivered.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {out.map((o) => {
                  const mins = minsSince(o.createdAt, now);
                  const over = mins * 60_000 > slaMin * 60_000;
                  const zone = zoneOf(o.deliveryAddress);
                  return (
                    <div key={o.id ?? ticketLabel(o)} className="rounded-lg border border-border bg-background/60 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-semibold text-foreground">{ticketLabel(o)}</p>
                          <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={o.customerName ? `${o.customerName} · ${String(o.deliveryAddress ?? 'no address stored')}` : String(o.deliveryAddress ?? 'no address stored')}>
                            {o.customerName ?? 'Walk-in'} · {o.riderName ? `rider: ${o.riderName}` : 'no rider name on ticket'}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-[12px] font-bold tabular-nums text-foreground">{formatMoney(o.total)}</p>
                          <p className="mt-0.5 text-[10.5px] tabular-nums text-muted-foreground">
                            <Clock3 className="mr-0.5 inline h-3 w-3 align-[-2px]" aria-hidden="true" />
                            {ageLabel(mins)}
                          </p>
                        </div>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {over ? (
                          <StatusChip tone="bad" label={`Past ${slaMin}-min SLA`} icon={AlertTriangle} />
                        ) : (
                          <StatusChip tone="good" label="Within SLA" />
                        )}
                        {zones.length > 0 &&
                          (zone ? (
                            <StatusChip tone="idle" label={zone.name} />
                          ) : (
                            <StatusChip tone="idle" label="Outside zones" />
                          ))}
                        <span className="ml-auto text-[10.5px] tabular-nums text-muted-foreground">
                          fee {formatMoney(fromPaisa(deliveryFeePaisa(o)))}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel
            title="Payout statements"
            subtitle="rms:rider-payouts, newest first. Recording locks tickets; settling appends one payroll bonus. This console is read-only."
          >
            {payouts.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No payout has been recorded yet. Unpaid earnings sit on the rider rows above until a manager records
                them under Fleet ▸ Rider payouts.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {payouts.slice(0, 8).map((p) => (
                  <div key={p.id} className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-semibold text-foreground" title={`Rate ${formatMoney(fromPaisa(p.ratePaisa))} per drop, snapshotted at record time`}>
                          {p.riderName}
                        </p>
                        <p className="mt-0.5 text-[10.5px] tabular-nums text-muted-foreground">
                          {p.count} {p.count === 1 ? 'ticket' : 'tickets'} · recorded {fmtDate(p.recordedAt)}
                          {p.status === 'paid' && p.paidAt ? ` · settled ${fmtDate(p.paidAt)}` : ''}
                        </p>
                      </div>
                      <p className="shrink-0 text-[12px] font-bold tabular-nums text-foreground">{formatMoney(fromPaisa(p.paisa))}</p>
                    </div>
                    <div className="mt-1.5">
                      {p.status === 'recorded' ? (
                        <StatusChip tone="warn" label="Recorded · owed" icon={Wallet} />
                      ) : (
                        <StatusChip tone="good" label="Paid via payroll" icon={Banknote} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="Rider-role staff not linked"
            subtitle="Active roster members whose role is rider/driver but who have no register row yet."
          >
            {unlinkedDeliveryStaff.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                {riders.length === 0
                  ? 'Nothing to cross-check yet — no riders are linked.'
                  : 'Every active rider-role staff member is in the register.'}
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5 p-3">
                {unlinkedDeliveryStaff.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="min-w-0 truncate text-foreground">{fullName(s)}</span>
                    <span className="shrink-0 text-muted-foreground">{String(s.role)}</span>
                  </li>
                ))}
                <li className="mt-1 px-1 text-[10.5px] leading-relaxed text-muted-foreground">
                  Linking happens on Fleet ▸ Riders — this console never writes the register.
                </li>
              </ul>
            )}
          </Panel>
        </Scroll>
      </div>

      <p role="status" aria-live="polite" className="min-h-[16px] shrink-0 text-[11px] leading-relaxed text-muted-foreground">
        {rows.length} of {riders.length} riders shown · {out.length} ticket{out.length === 1 ? '' : 's'} out for
        delivery ({overOut.length} past the {slaMin}-min SLA) · {deliveredAll.length} delivered on record ·{' '}
        {formatMoney(fromPaisa(owedPaisa))} awaiting settlement. No location data exists on any order, so no
        distance, position or ETA is shown anywhere on this screen.
      </p>
    </div>
  );
}
