/**
 * Rider payouts — what each linked rider is owed for deliveries, and the ONE
 * money path that pays it.
 *
 * Nothing is invented here. A rider's deliveries are the real POS tickets:
 * `orderType === 'delivery'` with a `completedAt` stamp and a status that did
 * not die (CANCELLED / REVERSED / REFUNDED are not earned drops). A ticket is
 * attributed to a rider by comparing the till's `riderName` text against that
 * rider's roster full name — the only link the order actually carries. This
 * matching rule lives in exactly one module (here) so the Riders screen and the
 * Payouts screen can never disagree about who rode what.
 *
 * Money honesty, the same shape the expense-claim register proved out:
 *  - `recordPayout` locks a set of order keys into a statement row. Once locked,
 *    those tickets are excluded from every future pending figure — an order can
 *    appear on at most ONE payout, ever.
 *  - `settlePayout` appends exactly one bonus `PayrollAdjustment` into
 *    `rms:staff-adjustments` through the existing staff-store API, with a
 *    deterministic id derived from the payout id. `paid` is terminal and a
 *    replayed settle lands no second line. No second cash door exists.
 *
 * Follows the house store shape (see lib/haccp-store.ts).
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { getOrders, type PosOrder } from '@/lib/pos-store';
import { getStaffSnapshot, setAdjustments } from '@/lib/staff-store';
import { fullName, periodOf, todayISO, type PayrollAdjustment } from '@/components/staff/staff-data';
import { getFleetRiders, rosterName, type FleetRider } from '@/lib/fleet-rider-store';
import { toPaisa } from '@/lib/expense-claim-store';

const KEY = 'rms:rider-payouts';
/** Same retention ceiling as the HACCP trail and the claims register. */
const MAX_PAYOUTS = 5000;

export type PayoutStatus = 'recorded' | 'paid';

export interface RiderPayout {
  id: string;
  /** The rider's staff id — the person record lives in staff-store, never here. */
  staffId: string;
  /** Roster name AT RECORD TIME. A later rename cannot rewrite a money row. */
  riderName: string;
  /** Paisa per drop applied to this statement — a later rate change cannot move it. */
  ratePaisa: number;
  /** Stable keys of the tickets folded in. These are excluded from every later pending figure. */
  orderKeys: string[];
  count: number;
  /** count x ratePaisa, whole paisa. The row's amount always foots to its own tickets. */
  paisa: number;
  status: PayoutStatus;
  recordedAt: number;
  recordedBy: string;
  paidAt: number | null;
  paidBy: string | null;
  /** The single payroll adjustment this payout settled into. Null until paid. */
  adjustmentId: string | null;
}

interface RiderPayoutsState {
  payouts: RiderPayout[];
}

const EMPTY: RiderPayoutsState = { payouts: [] };

let state: RiderPayoutsState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): RiderPayoutsState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<RiderPayoutsState>(window.localStorage.getItem(KEY), EMPTY);
    return { payouts: Array.isArray(stored?.payouts) ? stored.payouts : [] };
  } catch {
    return EMPTY;
  }
}

if (typeof window !== 'undefined') {
  state = read();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) {
      state = read();
      emit();
    }
  });
}

function commit(next: RiderPayoutsState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the row still lives in this tab's memory */
  }
  emit();
}

/* --------------------------- the matching rules ---------------------------- */

/** Names and addresses are compared folded: case- and space-insensitive. */
export const normText = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * A ticket's stable key. Till-written orders carry an id; anything that does not
 * (older rows) is still uniquely addressable by number + creation time, which is
 * exactly how pos-store itself matches tickets (markOrderComplete).
 */
export function orderKeyOf(o: PosOrder): string {
  return o.id ?? `bp-${o.orderNumber}-${o.createdAt}`;
}

/** An earned drop: a delivery ticket that completed and did not die afterwards. */
export function isDeliveredTicket(o: PosOrder): boolean {
  return (
    o.orderType === 'delivery' &&
    typeof o.completedAt === 'number' &&
    o.status !== 'CANCELLED' &&
    o.status !== 'REVERSED' &&
    o.status !== 'REFUNDED'
  );
}

/** Every ticket already locked into a payout statement, any status. */
export function recordedOrderKeys(payouts: RiderPayout[]): Set<string> {
  const out = new Set<string>();
  for (const p of payouts) for (const k of p.orderKeys) out.add(k);
  return out;
}

/**
 * Delivered tickets attributable to a rider name, minus anything already on a
 * payout. `exclude` makes double-payment structurally impossible: a recorded
 * statement removes its tickets from the pool forever.
 */
export function deliveredTicketsFor(
  riderNameText: string,
  orders: PosOrder[],
  exclude: Set<string>,
): PosOrder[] {
  const key = normText(riderNameText);
  if (!key) return [];
  return orders.filter((o) => isDeliveredTicket(o) && normText(String(o.riderName ?? '')) === key && !exclude.has(orderKeyOf(o)));
}

/** Delivery tickets that still stand (any stage) — the zone-usage and fee pool. */
export function liveDeliveryTickets(orders: PosOrder[]): PosOrder[] {
  return orders.filter(
    (o) => o.orderType === 'delivery' && o.status !== 'CANCELLED' && o.status !== 'REVERSED' && o.status !== 'REFUNDED',
  );
}

/** Fee charged on a ticket, in paisa. The till's `deliveryFee`, never an estimate. */
export function deliveryFeePaisa(o: PosOrder): number {
  return toPaisa(Number(o.deliveryFee ?? 0));
}

/* --------------------------------- actions --------------------------------- */

/**
 * What a rider is owed RIGHT NOW that no statement has captured: their delivered
 * tickets outside every recorded payout, at their CURRENT rate. Pricing at the
 * current rate is exactly why the screen tells the manager to record before
 * changing a rate — once recorded, the row's snapshot amount is frozen.
 */
export function pendingForRider(
  rider: FleetRider,
  orders: PosOrder[],
  payouts: RiderPayout[],
): { tickets: PosOrder[]; count: number; paisa: number } {
  const name = rosterName(rider.staffId);
  const tickets = deliveredTicketsFor(name, orders, recordedOrderKeys(payouts));
  return { tickets, count: tickets.length, paisa: tickets.length * rider.ratePaisa };
}

/**
 * Close a period for one rider: fold every outstanding delivered ticket into a
 * statement row. Money has NOT moved — status starts at `recorded`.
 */
export function recordPayout(staffId: string, recordedBy: string): { ok: boolean; error?: string; payout?: RiderPayout } {
  const rider = getFleetRiders().riders.find((r) => r.staffId === staffId);
  if (!rider) return { ok: false, error: 'That person is not in the rider register — link them under Fleet ▸ Riders first.' };
  if (!rider.active) return { ok: false, error: 'That rider is deactivated — reactivate them on Fleet ▸ Riders before recording a payout.' };
  const writer = getStaffSnapshot().find((s) => s.id === recordedBy);
  if (!writer) return { ok: false, error: 'The recording manager must be a staff member on the roster.' };
  // Defensive: a roster row can be removed after linking; the snapshot needs a real name.
  const riderMember = getStaffSnapshot().find((s) => s.id === rider.staffId);
  if (!riderMember) return { ok: false, error: 'That rider is no longer on the staff roster — relink them under Fleet ▸ Riders first.' };
  if (rider.ratePaisa <= 0) {
    return { ok: false, error: 'This rider has no per-delivery rate (Rs 0). Set one on Fleet ▸ Riders, or pay them through their normal salary.' };
  }
  const pending = pendingForRider(rider, getOrders(), state.payouts);
  if (pending.count === 0) {
    return { ok: false, error: 'No new deliveries for this rider — every delivered ticket is already on a payout.' };
  }
  const payout: RiderPayout = {
    id: `pout-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    staffId: rider.staffId,
    riderName: fullName(riderMember),
    ratePaisa: rider.ratePaisa,
    orderKeys: pending.tickets.map(orderKeyOf),
    count: pending.count,
    paisa: pending.paisa,
    status: 'recorded',
    recordedAt: Date.now(),
    recordedBy,
    paidAt: null,
    paidBy: null,
    adjustmentId: null,
  };
  commit({ ...state, payouts: [payout, ...state.payouts].slice(0, MAX_PAYOUTS) });
  logActivity(
    'Recorded a rider payout',
    `${rosterName(staffId)} · ${payout.count} delivered ${payout.count === 1 ? 'ticket' : 'tickets'} · ${payout.paisa} paisa · awaiting settlement`,
    { module: 'fleet', severity: 'info' },
  );
  return { ok: true, payout };
}

/**
 * Settle — the ONE money step, identical in shape to settleClaim: exactly one
 * bonus adjustment with a deterministic id through the existing staff-store API,
 * then the payout is terminal. The payer must be a real staff member and cannot
 * be the rider themselves — a rider paying themselves out is refused and audited
 * as critical, the same fraud rule the claims register enforces.
 */
export function settlePayout(id: string, payerId: string): { ok: boolean; error?: string; adjustmentId?: string } {
  const payout = state.payouts.find((p) => p.id === id);
  if (!payout) return { ok: false, error: 'Payout not found.' };
  const payer = getStaffSnapshot().find((s) => s.id === payerId);
  if (!payer) return { ok: false, error: 'The payer must be a staff member on the roster.' };
  if (payout.staffId === payerId) {
    logActivity('Refused a self-settled rider payout', `${fullName(payer)} tried to settle their own payout ${id}`, {
      module: 'fleet',
      severity: 'critical',
    });
    return { ok: false, error: 'Self-settlement refused — a rider cannot pay themselves out.' };
  }
  if (payout.status === 'paid') {
    return { ok: false, error: 'Already settled — a payout pays out exactly once.' };
  }

  const adjustmentId = `adj-payout-${payout.id}`;
  const period = periodOf(todayISO());
  const adjustment: PayrollAdjustment = {
    id: adjustmentId,
    staffId: payout.staffId,
    period,
    type: 'bonus',
    amount: payout.paisa / 100,
    note: `Rider payout ${payout.id} — ${payout.count} ${payout.count === 1 ? 'delivery' : 'deliveries'}`,
  };
  // Idempotent append through the ONE existing pay path: deterministic id, and a
  // list that already carries it is returned untouched. Belt to the terminal-state braces.
  setAdjustments((prev) => (prev.some((a) => a.id === adjustmentId) ? prev : [...prev, adjustment]));

  commit({
    ...state,
    payouts: state.payouts.map((p) =>
      p.id === id ? { ...p, status: 'paid' as const, paidAt: Date.now(), paidBy: payerId, adjustmentId } : p,
    ),
  });
  logActivity(
    'Settled a rider payout',
    `${rosterName(payout.staffId)} · ${payout.count} ${payout.count === 1 ? 'delivery' : 'deliveries'} · ${payout.paisa} paisa · bonus in payroll ${period} (${adjustmentId}) · paid by ${fullName(payer)}`,
    { module: 'fleet', severity: 'success' },
  );
  return { ok: true, adjustmentId };
}

/* --------------------------- derived, pure, assertable --------------------- */

const currentMonth = (): string => periodOf(todayISO());
const monthOf = (ts: number): string => periodOf(new Date(ts).toISOString());

/** Recorded but not yet settled — what the venue currently owes on statements. */
export function recordedUnpaidPaisa(payouts: RiderPayout[]): number {
  return payouts.reduce((sum, p) => (p.status === 'recorded' ? sum + p.paisa : sum), 0);
}

/** Statement rows settled in the given "YYYY-MM" (defaults to this month). */
export function settledThisMonthPaisa(payouts: RiderPayout[], month = currentMonth()): number {
  return payouts.reduce((sum, p) => (p.status === 'paid' && p.paidAt !== null && monthOf(p.paidAt) === month ? sum + p.paisa : sum), 0);
}

/** Every delivered ticket not on any statement, across all riders, with its rider. */
export function outstandingByRider(
  riders: FleetRider[],
  orders: PosOrder[],
  payouts: RiderPayout[],
): { rider: FleetRider; count: number; paisa: number }[] {
  return riders
    .map((rider) => {
      const { count, paisa } = pendingForRider(rider, orders, payouts);
      return { rider, count, paisa };
    })
    .filter((row) => row.count > 0);
}

/* --------------------------------- exports --------------------------------- */

export const getRiderPayouts = () => state;

export function useRiderPayouts(): RiderPayoutsState {
  return useSyncExternalStore(subscribe, getRiderPayouts, () => EMPTY);
}
