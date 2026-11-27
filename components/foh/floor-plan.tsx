'use client';

/**
 * Floor Plan — the dining room as the stores already describe it.
 *
 * There is no `rms:floor-plan` store on purpose. The room IS three registers
 * that already exist, and a floor plan with its own copy of occupancy is the
 * exact failure mode this project forbids:
 *  - the tables and their areas: `pos:tables` (usePosTables), the same list the
 *    cashier's "Choose table" dropdown and the Tables admin screen read;
 *  - what is sitting on them: the till's held tickets, through
 *    `heldOrderByTable` — the shared rule both of those screens use, so this
 *    plan and the Tables screen cannot disagree about what is occupied;
 *  - what is being kept for later tonight: open bookings whose hold covers
 *    this minute, via `holdIsLive` from lib/reservation-store.
 *
 * Nothing here is stored twice: no per-table state, no invented cleaning flags,
 * no guest counts beyond the party size the booking itself carries. Money is
 * `formatMoney`; the only maths are counts and sums over these rows.
 */

import { useEffect, useMemo, useState } from 'react';
import { Armchair, CalendarClock, LayoutGrid, UtensilsCrossed, Users } from 'lucide-react';
import { EmptyState, Metric, Panel, Rail, StatusChip, Toolbar } from '@/components/shared/module-ui';
import { formatMoney, heldOrderByTable, usePosHeldOrders, usePosTables, type PosHeldOrder, type PosTable } from '@/lib/pos-store';
import { holdIsLive, useReservations, type Reservation } from '@/lib/reservation-store';
import { cn } from '@/lib/utils';

/* Same display helpers the Tables screen uses for its rows (formatting only —
 * the occupancy RULE itself is imported shared, never re-derived here). */
function heldMinutes(o: PosHeldOrder): number {
  const created = typeof o.heldAt === 'number' ? o.heldAt : o.createdAt;
  return Math.max(0, Math.floor((Date.now() - created) / 60000));
}

function ageLabel(mins: number): string {
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m ago` : `${h}h ago`;
}

interface TableCardProps {
  table: PosTable;
  order: PosHeldOrder | null;
  booking: Reservation | null;
}

function TableCard({ table, order, booking }: TableCardProps) {
  const tone = !table.isActive ? 'idle' : order ? 'warn' : booking ? 'good' : 'idle';
  const label = !table.isActive ? 'Off floor' : order ? 'Occupied' : booking ? 'Booked hold' : 'Vacant';
  const mins = order ? heldMinutes(order) : 0;
  return (
    <div
      className={cn(
        'flex min-w-[180px] flex-1 basis-[200px] gap-3 rounded-xl border border-border bg-card p-3 shadow-sm transition-colors motion-reduce:transition-none',
        tone === 'warn' && 'border-amber-300 dark:border-amber-800',
        tone === 'good' && 'border-emerald-300 dark:border-emerald-800',
      )}
    >
      <Rail tone={tone} className="self-stretch" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="truncate text-[13px] font-bold text-foreground">{table.name}</p>
          <StatusChip tone={tone} label={label} />
        </div>
        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
          <Users className="h-3 w-3" aria-hidden="true" />
          {table.seats} seats
        </p>
        {order && (
          <div className="mt-2 space-y-0.5 border-t border-border pt-2 text-[11px]">
            <p className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Ticket</span>
              <span className="font-semibold tabular-nums text-foreground">{formatMoney(order.total ?? 0)}</span>
            </p>
            <p className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Held</span>
              <span className="tabular-nums text-muted-foreground" title={new Date(order.createdAt).toLocaleString()}>
                {ageLabel(mins)}
              </span>
            </p>
            {order.customerName && (
              <p className="flex items-center justify-between gap-2">
                <span className="shrink-0 text-muted-foreground">For</span>
                <span className="truncate text-foreground">{order.customerName}</span>
              </p>
            )}
            {order.waiterName && (
              <p className="flex items-center justify-between gap-2">
                <span className="shrink-0 text-muted-foreground">Waiter</span>
                <span className="truncate text-foreground">{order.waiterName}</span>
              </p>
            )}
          </div>
        )}
        {!order && booking && (
          <p className="mt-2 border-t border-border pt-2 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
              <CalendarClock className="h-3 w-3" aria-hidden="true" />
              {booking.guestName}
            </span>{' '}
            · {booking.startTime}–{booking.endTime} · {booking.partySize} guests
          </p>
        )}
        {!order && !booking && table.isActive && (
          <p className="mt-2 text-[11px] text-muted-foreground">Ready to seat</p>
        )}
      </div>
    </div>
  );
}

export default function FloorPlanScreen() {
  const tables = usePosTables();
  const held = usePosHeldOrders();
  const reservations = useReservations();

  // Held tickets age minute by minute; repaint on a slow tick like the till does.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const orderByTable = useMemo(() => heldOrderByTable(held), [held]);

  // Bookings whose live hold covers this minute — the reservation store's own
  // rule (Booked holds its window, Seated holds until the bill closes it).
  const holdsByName = useMemo(() => {
    const at = new Date(now);
    const map = new Map<string, Reservation>();
    for (const r of reservations) {
      if (r.tableNumber && holdIsLive(r, at) && !map.has(r.tableNumber)) map.set(r.tableNumber, r);
    }
    return map;
  }, [reservations, now]);

  const ordered = useMemo(() => tables.slice().sort((a, b) => a.sortOrder - b.sortOrder), [tables]);

  // Areas come from the tables themselves — PosTable.area is the only section
  // concept the app stores; there is no separate sections table to invent.
  const areas = useMemo(() => {
    const out: { name: string; tables: PosTable[] }[] = [];
    for (const t of ordered) {
      const area = t.area || 'Unassigned';
      const last = out[out.length - 1];
      if (last && last.name === area) last.tables.push(t);
      else out.push({ name: area, tables: [t] });
    }
    return out;
  }, [ordered]);

  const active = ordered.filter((t) => t.isActive);
  const occupied = active.filter((t) => orderByTable.has(t.name));
  const vacant = active.length - occupied.length;
  const holdsLive = [...holdsByName.values()];
  const covers = active.reduce((n, t) => n + t.seats, 0);
  const coversIn = occupied.reduce((n, t) => n + t.seats, 0);

  if (ordered.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Panel className="flex-1">
          <EmptyState
            icon={LayoutGrid}
            title="No tables on the floor yet"
            description="This plan draws straight from the shared table register the cashier picks from. Add tables in the Tables tab and they appear here — occupied, vacant and sectioned exactly as the till sees them."
          />
        </Panel>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Tables on floor" value={active.length} hint={`${ordered.length - active.length} off floor · ${areas.length} ${areas.length === 1 ? 'area' : 'areas'}`} icon={Armchair} />
        <Metric
          label="Occupied"
          value={occupied.length}
          hint={`${coversIn} seats taken — held till tickets, same rule as the Tables screen`}
          icon={UtensilsCrossed}
          tone={occupied.length ? 'warn' : 'neutral'}
        />
        <Metric label="Vacant" value={vacant} hint={`${covers} seats on the active floor`} icon={Users} tone={occupied.length === 0 ? 'good' : 'neutral'} />
        <Metric
          label="Booking holds"
          value={holdsLive.length}
          hint={holdsLive.length ? 'tables an open booking is holding now' : 'no open booking is holding a table at this minute'}
          icon={CalendarClock}
          tone={holdsLive.length ? 'good' : 'neutral'}
        />
      </div>

      <Toolbar className="shrink-0 justify-between">
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Occupied = a ticket the till is holding against that table (shared rule with the Tables screen). Booked hold = an open
          reservation whose window covers now. The plan stores nothing of its own.
        </p>
        <p className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{new Date(now).toLocaleTimeString()}</p>
      </Toolbar>

      <div className="min-h-0 flex-1 overflow-y-auto inv-no-scrollbar">
        <div className="flex flex-col gap-3 pb-2">
          {areas.map((area) => {
            const areaTables = area.tables;
            const areaActive = areaTables.filter((t) => t.isActive);
            const areaOccupied = areaActive.filter((t) => orderByTable.has(t.name));
            return (
              <Panel
                key={area.name}
                title={area.name}
                subtitle={`${areaActive.length} active of ${areaTables.length} · ${areaOccupied.length} occupied · ${areaActive.reduce((n, t) => n + t.seats, 0)} seats`}
              >
                <div className="flex flex-wrap gap-3 p-4">
                  {areaTables.map((t) => (
                    <TableCard key={t.id} table={t} order={orderByTable.get(t.name) ?? null} booking={holdsByName.get(t.name) ?? null} />
                  ))}
                </div>
              </Panel>
            );
          })}
        </div>
      </div>
    </div>
  );
}
