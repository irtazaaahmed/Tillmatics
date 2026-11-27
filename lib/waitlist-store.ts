/**
 * Waitlist — the walk-in queue, deliberately NOT a second booking book.
 *
 * The boundary with lib/reservation-store.ts:
 *  - A RESERVATION is an advance promise. It takes a table and HOLDS a window;
 *    `tablesBookedInWindow` stops the till double-selling that table. Bookings
 *    live in `pos:reservations` and are managed from the till's fourth cell and
 *    the Bookings tab.
 *  - A WAITLIST row is the opposite: a party standing in the restaurant NOW with
 *    no prior claim on any table. It holds nothing in advance, never appears in
 *    the booking overlap rules, and cannot block a table. `seatParty` records
 *    where the host actually put them — a fact about a moment, not a live join:
 *    the row stores the table NAME at seating time as history, and the queue's
 *    free-table suggestions are derived live from the SAME stores the Tables
 *    screen uses (pos:tables + pos:held-orders + pos:reservations), never from a
 *    copy of them kept here.
 *
 * The register starts EMPTY like the review store: a queue is about people
 * physically present, so a plausible fake party is worse than no party. Every
 * date/queue duration below is computed from stored timestamps — queuedAt,
 * seatedAt, leftAt — and nothing else.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { actorName } from '@/lib/session-store';
import { normalizePhone } from '@/lib/crm-store';

const KEY = 'rms:waitlist';

export type WaitlistStatus = 'waiting' | 'seated' | 'gone';

export interface WaitlistParty {
  id: string;
  /** What the host called them out to — "the 4 in grey jackets" is a fine name. */
  name: string;
  /** Normalized like a reservation phone, so today's booking for this guest can be found. */
  phone: string;
  partySize: number;
  note: string;
  status: WaitlistStatus;
  /** Epoch ms the party joined the queue. Every wait figure derives from this. */
  queuedAt: number;
  seatedAt: number | null;
  /** Epoch ms the row closed as 'gone' (walked away / called and never came). */
  leftAt: number | null;
  /** `PosTable.name` captured at seating — history, not a foreign key. */
  seatedTable: string | null;
  addedBy: string;
  seatedBy: string | null;
}

interface WaitlistState {
  parties: WaitlistParty[];
}

const EMPTY: WaitlistState = { parties: [] };

/** Ceiling on a queue row. A bigger party is an event, and events belong to Catering. */
export const MAX_WAITLIST_PARTY = 100;

let state: WaitlistState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): WaitlistState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<WaitlistState>(window.localStorage.getItem(KEY), EMPTY);
    return { parties: Array.isArray(stored?.parties) ? stored.parties : [] };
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

function commit(next: WaitlistState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the row still lives in this tab's memory */
  }
  emit();
}

/* -------------------------------- Mutations -------------------------------- */

export type WaitlistResult = { ok: true; party: WaitlistParty } | { ok: false; error: string };
type Refusal = { ok: false; error: string };

/** Put a physically-present party in the queue. All figures the screen shows
 *  later are computed from the timestamps this row accumulates — never typed in. */
export function addToWaitlist(input: {
  name: string;
  phone?: string;
  partySize: number | string;
  note?: string;
}): WaitlistResult {
  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Enter what to call the party.' };
  const size = Number(input.partySize);
  if (!Number.isFinite(size) || size < 1) return { ok: false, error: 'Party size must be at least 1.' };
  if (!Number.isInteger(size)) return { ok: false, error: 'Party size must be a whole number of guests.' };
  if (size > MAX_WAITLIST_PARTY) {
    return { ok: false, error: `A party over ${MAX_WAITLIST_PARTY} is an event, not a queue row — take it through Catering.` };
  }
  const party: WaitlistParty = {
    id: `wl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    phone: normalizePhone(input.phone) || (input.phone ?? '').trim(),
    partySize: size,
    note: (input.note ?? '').trim(),
    status: 'waiting',
    queuedAt: Date.now(),
    seatedAt: null,
    leftAt: null,
    seatedTable: null,
    addedBy: actorName(),
    seatedBy: null,
  };
  commit({ ...state, parties: [party, ...state.parties] });
  logActivity('Added a walk-in to the waitlist', `${name} · ${size} guests`, { module: 'foh', severity: 'info' });
  return { ok: true, party };
}

/**
 * Close a waiting row by seating it. The table name is the host's record of
 * where the party actually went; the queue never holds tables, so nothing here
 * touches the reservation overlap rules.
 */
export function seatParty(id: string, tableNumber: string, now = Date.now()): { ok: true } | Refusal {
  const found = state.parties.find((p) => p.id === id);
  if (!found) return { ok: false, error: 'That party is no longer on the waitlist.' };
  if (found.status !== 'waiting') return { ok: false, error: 'This party has already been closed out.' };
  const table = tableNumber.trim();
  if (!table) return { ok: false, error: 'Pick the table the party was seated at.' };
  commit({
    ...state,
    parties: state.parties.map((p) =>
      p.id === id ? { ...p, status: 'seated' as const, seatedAt: now, seatedTable: table, seatedBy: actorName() } : p,
    ),
  });
  logActivity('Seated a waitlist party', `${found.name} · ${found.partySize} guests · ${table}`, { module: 'foh', severity: 'success' });
  return { ok: true };
}

/** The party walked away (or was called and never came). Keeps the row — it is
 *  the record that the queue lost a cover, which is what "walked out" reports read. */
export function markGone(id: string, now = Date.now()): { ok: true } | Refusal {
  const found = state.parties.find((p) => p.id === id);
  if (!found) return { ok: false, error: 'That party is no longer on the waitlist.' };
  if (found.status !== 'waiting') return { ok: false, error: 'This party has already been closed out.' };
  commit({
    ...state,
    parties: state.parties.map((p) =>
      p.id === id ? { ...p, status: 'gone' as const, leftAt: now } : p,
    ),
  });
  logActivity('Took a walk-in off the queue', `${found.name} · ${found.partySize} guests`, { module: 'foh', severity: 'warning' });
  return { ok: true };
}

/* ------------------------------ Derived reads ------------------------------- */
/* Pure functions over stored rows — the check script exercises the same ones. */

/** Parties currently waiting, longest first (queuedAt ascending). */
export function waitingRows(parties: WaitlistParty[]): WaitlistParty[] {
  return parties.filter((p) => p.status === 'waiting').sort((a, b) => a.queuedAt - b.queuedAt);
}

/** Covers the queue is holding right now — the sum of the waiting rows' own sizes. */
export function peopleWaiting(parties: WaitlistParty[]): number {
  return waitingRows(parties).reduce((n, p) => n + p.partySize, 0);
}

/** Minutes the front of the queue has stood. Null when nobody waits. */
export function longestWaitMins(parties: WaitlistParty[], now = Date.now()): number | null {
  const front = waitingRows(parties)[0];
  return front ? Math.max(0, Math.round((now - front.queuedAt) / 60_000)) : null;
}

/** Local-calendar day test — same "day = local midnight to midnight" convention as lib/batch-expiry. */
export function sameLocalDay(ts: number, day = new Date()): boolean {
  const d = new Date(ts);
  return d.getFullYear() === day.getFullYear() && d.getMonth() === day.getMonth() && d.getDate() === day.getDate();
}

/** A closed row's wait, from its own two timestamps. Open rows have none. */
export function waitToSeatMins(p: WaitlistParty, now = Date.now()): number | null {
  const ended = p.status === 'seated' ? p.seatedAt : p.status === 'gone' ? p.leftAt : null;
  if (ended === null) return null;
  return Math.max(0, Math.round((ended - p.queuedAt) / 60_000));
}

/** Mean wait-to-seat over the rows that CLOSED today, in minutes. Null until a
 *  row has actually closed — the screen shows "—", never an estimate. */
export function averageWaitToSeatMins(parties: WaitlistParty[], day = new Date()): number | null {
  const closed = parties.filter(
    (p) => (p.status === 'seated' && p.seatedAt !== null && sameLocalDay(p.seatedAt, day)) ||
      (p.status === 'gone' && p.leftAt !== null && sameLocalDay(p.leftAt, day)),
  );
  if (!closed.length) return null;
  const total = closed.reduce((n, p) => n + (waitToSeatMins(p) ?? 0), 0);
  return Math.round(total / closed.length);
}

export const getWaitlist = () => state;

export function useWaitlist(): WaitlistState {
  return useSyncExternalStore(subscribe, getWaitlist, () => EMPTY);
}
