/**
 * Catering — large advance orders with a schedule, a headcount, a menu package
 * and money in.
 *
 * This is a genuinely new entity: a booking (pos:reservations) holds one table
 * for one evening, and a till ticket is paid on the spot; neither models an
 * event for 120 covers three weeks out with a deposit already taken. So the
 * order gets its own register, `rms:catering`.
 *
 * What the register does NOT do:
 *  - It starts EMPTY, and so do the packages. A "Popular Box Menu — Rs 950/head"
 *    row typed by nobody would be the fabricated demo content every other
 *    screen here exists to avoid; the owner defines packages with their own
 *    agreed prices, and only then can an order pick one.
 *  - It never claims a sale happened. `orderNumber` is a LINK, and `linkOrder`
 *    refuses a number that does not resolve to a real ticket in `pos:orders` —
 *    so any "billed through the till" figure the screen reads is an order that
 *    exists, not a projection. Money not linked stays out of till figures.
 *  - It stores facts the floor entered (quoted total, deposit taken), and every
 *    headline number is arithmetic over those stored rows: deposits collected is
 *    literally the sum of `depositPaid`, balance due is `quotedTotal -
 *    depositPaid` per row, never a margin, never an extrapolation.
 *
 * Day maths comes from lib/batch-expiry's `daysToExpiry` so "in 12 days" means
 * the same thing (local midnights, due today is today) as everywhere else.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { actorName } from '@/lib/session-store';
import { normalizePhone } from '@/lib/crm-store';
import { getOrders } from '@/lib/pos-store';
import { daysToExpiry } from '@/lib/batch-expiry';

const KEY = 'rms:catering';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Shape AND a real calendar day — "2026-02-30" passes the regex and is still not a date. */
function isISODate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
/** Shape AND range — "25:00" is shaped like a time but is not one. */
function isHHMM(value: string): boolean {
  if (!/^\d{2}:\d{2}$/.test(value)) return false;
  const [h, m] = value.split(':').map(Number);
  return h < 24 && m < 60;
}

/**
 * The event's own lifecycle, kept out of the till's vocabulary on purpose:
 * `PosOrder['status']` is about payment and `KitchenStatus` about the pass —
 * neither answers "has this event been delivered?". `settled` is the owner's
 * word for the money being finished; the figures beside it stay arithmetic.
 */
export type CateringStatus = 'quote' | 'confirmed' | 'delivered' | 'settled' | 'cancelled';
export const CATERING_STATUSES: CateringStatus[] = ['quote', 'confirmed', 'delivered', 'settled', 'cancelled'];

/** An owner-defined package. `perHead` is what THEY agreed to charge, entered once. */
export interface CateringPackage {
  id: string;
  label: string;
  /** Agreed price per head — stored, never suggested by this file. */
  perHead: number;
  note: string;
}

export interface CateringOrder {
  id: string;
  customerName: string;
  phone: string;
  /** `YYYY-MM-DD` of the event — `daysToExpiry` reads it like every other date here. */
  eventDate: string;
  /** `HH:MM` service time, '' when not yet fixed. */
  eventTime: string;
  /** Where it goes — free text ('' = not recorded). */
  venue: string;
  headcount: number;
  packageId: string | null;
  /** Agreed order value; null while still unquoted. */
  quotedTotal: number | null;
  /** Cash/transfer genuinely taken. Accumulated by `recordDeposit`, capped at the quote. */
  depositPaid: number;
  status: CateringStatus;
  /** Till ticket the event was billed on, once `linkOrder` has verified it exists. */
  orderNumber: number | null;
  note: string;
  createdAt: number;
  createdBy: string;
}

interface CateringState {
  orders: CateringOrder[];
  packages: CateringPackage[];
}

const EMPTY: CateringState = { orders: [], packages: [] };

let state: CateringState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): CateringState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<CateringState>(window.localStorage.getItem(KEY), EMPTY);
    return {
      orders: Array.isArray(stored?.orders) ? stored.orders : [],
      packages: Array.isArray(stored?.packages) ? stored.packages : [],
    };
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

function commit(next: CateringState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

/* -------------------------------- Mutations -------------------------------- */

type Refusal = { ok: false; error: string };

/** Register a package. Prices are the owner's to define — none ship with the app. */
export function addPackage(input: { label: string; perHead: number | string; note?: string }):
  { ok: true; id: string } | Refusal {
  const label = input.label.trim();
  if (!label) return { ok: false, error: 'Give the package a name.' };
  const perHead = Number(input.perHead);
  if (!Number.isFinite(perHead) || perHead <= 0) {
    return { ok: false, error: 'Enter the agreed price per head — a package without a price cannot quote an event.' };
  }
  if (state.packages.some((p) => p.label.toLowerCase() === label.toLowerCase())) {
    return { ok: false, error: `A package called "${label}" already exists.` };
  }
  // Entropy suffix: two packages registered in the same millisecond (the demo
  // seed does exactly that) previously minted the same id, which per-record
  // cloud sync then treats as one document.
  const id = `pkg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  commit({
    ...state,
    packages: [...state.packages, { id, label, perHead, note: (input.note ?? '').trim() }],
  });
  logActivity('Added a catering package', label, { module: 'foh', severity: 'info' });
  return { ok: true, id };
}

export function addCateringOrder(input: {
  customerName: string;
  phone?: string;
  eventDate: string;
  eventTime?: string;
  venue?: string;
  headcount: number | string;
  packageId?: string | null;
  quotedTotal?: number | string | null;
  depositPaid?: number | string;
  note?: string;
}): { ok: true; order: CateringOrder } | Refusal {
  const customerName = input.customerName.trim();
  if (!customerName) return { ok: false, error: 'Enter the customer name.' };
  if (!isISODate(input.eventDate)) return { ok: false, error: 'Pick the event date — it must be a real calendar day.' };
  const eventTime = (input.eventTime ?? '').trim();
  if (eventTime && !isHHMM(eventTime)) return { ok: false, error: 'Service time must be HH:MM.' };
  const headcount = Number(input.headcount);
  if (!Number.isInteger(headcount) || headcount < 1) return { ok: false, error: 'Guest count must be a whole number of at least 1.' };
  const packageId = input.packageId || null;
  if (packageId && !state.packages.some((p) => p.id === packageId)) {
    return { ok: false, error: 'Unknown menu package — add it first with the agreed price.' };
  }
  const rawQuote = input.quotedTotal;
  let quotedTotal: number | null = null;
  if (rawQuote !== null && rawQuote !== undefined && `${rawQuote}`.trim() !== '') {
    const q = Number(rawQuote);
    if (!Number.isFinite(q) || q < 0) return { ok: false, error: 'The quoted total must be a number, or left blank while still unquoted.' };
    quotedTotal = q;
  }
  const depositPaid = Number(input.depositPaid ?? 0);
  if (!Number.isFinite(depositPaid) || depositPaid < 0) return { ok: false, error: 'Deposit taken must be a number of at least 0.' };
  if (quotedTotal !== null && depositPaid > quotedTotal) {
    return { ok: false, error: 'The deposit cannot exceed the quoted total.' };
  }
  const order: CateringOrder = {
    id: `cat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    customerName,
    phone: normalizePhone(input.phone) || (input.phone ?? '').trim(),
    eventDate: input.eventDate,
    eventTime,
    venue: (input.venue ?? '').trim(),
    headcount,
    packageId,
    quotedTotal,
    depositPaid,
    status: 'quote',
    orderNumber: null,
    note: (input.note ?? '').trim(),
    createdAt: Date.now(),
    createdBy: actorName(),
  };
  commit({ ...state, orders: [order, ...state.orders] });
  logActivity('Took a catering order', `${customerName} · ${input.eventDate} · ${headcount} guests`, { module: 'foh', severity: 'info' });
  return { ok: true, order };
}

/** Move an event along its lifecycle. A cancelled row is kept — it is the record
 *  the enquiry existed; deletion would quietly erase the funnel. */
export function setCateringStatus(id: string, status: CateringStatus): { ok: true } | Refusal {
  const found = state.orders.find((o) => o.id === id);
  if (!found) return { ok: false, error: 'That catering order no longer exists.' };
  if (!CATERING_STATUSES.includes(status)) return { ok: false, error: 'Unknown status.' };
  if (found.status === status) return { ok: false, error: `This order is already marked ${status}.` };
  commit({ ...state, orders: state.orders.map((o) => (o.id === id ? { ...o, status } : o)) });
  logActivity('Changed a catering order status', `${found.customerName} · ${found.eventDate} → ${status}`, {
    module: 'foh',
    severity: status === 'cancelled' ? 'warning' : 'info',
  });
  return { ok: true };
}

/** Record money actually taken — the new total, not a delta, so the audit trail
 *  and the screen agree on what the till drawer saw. Capped at the agreed quote. */
export function recordDeposit(id: string, amount: number | string): { ok: true } | Refusal {
  const found = state.orders.find((o) => o.id === id);
  if (!found) return { ok: false, error: 'That catering order no longer exists.' };
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return { ok: false, error: 'Deposit taken must be a number of at least 0.' };
  if (found.status === 'cancelled') return { ok: false, error: 'This order is cancelled — reopen it before taking money against it.' };
  if (found.quotedTotal !== null && value > found.quotedTotal) {
    return { ok: false, error: `The deposit cannot exceed the quoted total (${found.quotedTotal}).` };
  }
  if (value < found.depositPaid) {
    return { ok: false, error: 'A deposit already taken is only reversed by a refund, not by retyping the box.' };
  }
  commit({ ...state, orders: state.orders.map((o) => (o.id === id ? { ...o, depositPaid: value } : o)) });
  logActivity('Recorded a catering deposit', `${found.customerName} · ${found.eventDate}`, { module: 'foh', severity: 'success' });
  return { ok: true };
}

/** Set (or move) the agreed quote. Money already taken can't be left above it. */
export function setQuotedTotal(id: string, amount: number | string | null): { ok: true } | Refusal {
  const found = state.orders.find((o) => o.id === id);
  if (!found) return { ok: false, error: 'That catering order no longer exists.' };
  let quotedTotal: number | null = null;
  if (amount !== null && `${amount}`.trim() !== '') {
    const q = Number(amount);
    if (!Number.isFinite(q) || q < 0) return { ok: false, error: 'The quoted total must be a number, or blank while unquoted.' };
    quotedTotal = q;
  }
  if (quotedTotal !== null && quotedTotal < found.depositPaid) {
    return { ok: false, error: 'The quote cannot fall below the deposit already taken.' };
  }
  commit({ ...state, orders: state.orders.map((o) => (o.id === id ? { ...o, quotedTotal } : o)) });
  logActivity('Set a catering quote', `${found.customerName} · ${found.eventDate}`, { module: 'foh', severity: 'info' });
  return { ok: true };
}

/**
 * Link the till ticket this event was billed on. Refused unless the number
 * resolves to a REAL record in `pos:orders` — a link that points at nothing is
 * exactly how a "linked sale" figure becomes fiction.
 */
export function linkCateringOrder(id: string, orderNumber: number | string): { ok: true } | Refusal {
  const found = state.orders.find((o) => o.id === id);
  if (!found) return { ok: false, error: 'That catering order no longer exists.' };
  const n = Number(orderNumber);
  if (!Number.isInteger(n) || n < 1) return { ok: false, error: 'Enter the till order number.' };
  const ticket = getOrders().find((o) => o.orderNumber === n);
  if (!ticket) return { ok: false, error: `No till ticket #${n} exists — link only orders that were actually rung up.` };
  commit({ ...state, orders: state.orders.map((o) => (o.id === id ? { ...o, orderNumber: n } : o)) });
  logActivity('Linked a catering order to a till ticket', `${found.customerName} · #${n}`, { module: 'foh', severity: 'success' });
  return { ok: true };
}

/* ------------------------------ Derived reads ------------------------------- */
/* Pure functions over stored rows — the check script exercises the same ones. */

/** Days until the event, via the app-wide local-midnight day maths. Today reads 0. */
export function daysToEvent(order: CateringOrder, today = new Date()): number {
  return daysToExpiry(order.eventDate, today);
}

/** An event still ahead of the floor: not cancelled, date today-or-later, not yet delivered. */
export function isUpcoming(order: CateringOrder, today = new Date()): boolean {
  return order.status !== 'cancelled' && order.status !== 'delivered' && order.status !== 'settled' && daysToEvent(order, today) >= 0;
}

/** What is still owed on one row — pure arithmetic over its stored fields.
 *  Null quote means not yet agreed, which is NOT the same as zero. */
export function balanceDue(order: CateringOrder): number | null {
  if (order.quotedTotal === null) return null;
  return Math.max(0, order.quotedTotal - order.depositPaid);
}

export interface CateringTotals {
  openOrders: number;
  upcomingEvents: number;
  upcomingCovers: number;
  depositsCollected: number;
  quotedAgreed: number;
  balanceOutstanding: number;
  unquotedOpen: number;
}

/**
 * The headline numbers, as arithmetic over the rows. Cancelled orders count in
 * nothing; `quotedAgreed` only sums rows that carry a quote, and the screen
 * says so — a balance of 0 when everything is unquoted would read as "paid".
 */
export function cateringTotals(orders: CateringOrder[], today = new Date()): CateringTotals {
  const open = orders.filter((o) => o.status !== 'cancelled');
  const upcoming = open.filter((o) => isUpcoming(o, today));
  let depositsCollected = 0;
  let quotedAgreed = 0;
  let balanceOutstanding = 0;
  let unquotedOpen = 0;
  for (const o of open) {
    depositsCollected += o.depositPaid;
    if (o.quotedTotal === null) unquotedOpen += 1;
    else {
      quotedAgreed += o.quotedTotal;
      balanceOutstanding += balanceDue(o) ?? 0;
    }
  }
  return {
    openOrders: open.length,
    upcomingEvents: upcoming.length,
    upcomingCovers: upcoming.reduce((n, o) => n + o.headcount, 0),
    depositsCollected,
    quotedAgreed,
    balanceOutstanding,
    unquotedOpen,
  };
}

/**
 * Catering rows whose till link resolves to a real `pos:orders` ticket, paired
 * with it. Rows with a dangling link (order deleted later) drop out, so the
 * "billed through the till" figure can never count a sale that is not there.
 */
export function linkedTickets(orders: CateringOrder[]): { order: CateringOrder; total: number }[] {
  const live = new Map(getOrders().map((o) => [o.orderNumber, o.total]));
  return orders.flatMap((o) => {
    if (o.orderNumber === null) return [];
    const total = live.get(o.orderNumber);
    return total === undefined ? [] : [{ order: o, total }];
  });
}

export const getCatering = () => state;

export function useCatering(): CateringState {
  return useSyncExternalStore(subscribe, getCatering, () => EMPTY);
}
