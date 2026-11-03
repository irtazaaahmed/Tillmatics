'use client';

// Reservations — table bookings. Deliberately NOT an order type.
//
// A booking is not a ticket: it never reaches the kitchen, never starts an
// over-time clock and never prints a receipt. That is why it lives in its own
// store instead of becoming a fourth value on `PosOrder['orderType']` — that
// union is branched on in 25 files, and every one of those branches would have
// to answer "what does a reservation do here?". The till's fourth cell opens
// this form; the admin Reservations tab reads the same list.
//
// A booking runs Booked → Seated → Completed, or is Cancelled. A Booked row holds
// its window; a Seated row holds the table until the bill is paid, and closing it
// — billed out or called off — frees the table instead of waiting for the end time.

import { useSyncExternalStore } from 'react';
import { findCustomerByPhone, normalizePhone } from '@/lib/crm-store';
import { actorName } from '@/lib/session-store';

export type ReservationStatus = 'Booked' | 'Seated' | 'Completed' | 'Cancelled';

export interface Reservation {
  id: number;
  guestName: string;
  phone: string;
  /** The CRM customer this phone resolves to, or null for a guest with no record. */
  customerId: number | null;
  /** `YYYY-MM-DD`, the value shape of `<input type="date">`. */
  date: string;
  /** `HH:MM` 24-hour, the value shape of `<input type="time">`. */
  startTime: string;
  endTime: string;
  partySize: number;
  /** A `PosTable.name` ("Table 4") — the same display + match key an order stores. */
  tableNumber: string;
  status: ReservationStatus;
  note: string;
  createdAt: string;
  createdBy: string;
}

export interface ReservationInput {
  guestName: string;
  phone: string;
  date: string;
  startTime: string;
  endTime: string;
  partySize: number | string;
  tableNumber: string;
  note: string;
}

export type ReservationResult =
  | { ok: true; reservation: Reservation }
  | { ok: false; error: string };

const RESERVATIONS_KEY = 'pos:reservations';

let reservations: Reservation[] = [];
let hydrated = false;
const listeners = new Set<() => void>();

function persist() {
  try {
    window.localStorage.setItem(RESERVATIONS_KEY, JSON.stringify(reservations));
  } catch {
    /* quota / private mode — this tab keeps its own copy */
  }
}

const emit = () => listeners.forEach((l) => l());

/** How long a booking stored before end times existed is held for. */
const LEGACY_HOLD_MINUTES = 120;

/** `HH:MM` + minutes → `HH:MM`, clamped at the end of the day. */
export function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const total = Math.min(h * 60 + m + minutes, 24 * 60 - 1);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * A row saved before end times existed gets a two-hour hold so the overlap rule
 * has something to compare. Runs on every load and is idempotent — a row that
 * already carries an endTime is returned as it stands. The stale `time` key is
 * dropped so it cannot outlive the migration.
 */
function withEndTime(row: Reservation): Reservation {
  const legacy = row as Reservation & { time?: string };
  const { time, ...rest } = legacy;
  const startTime = legacy.startTime || time || '';
  return { ...rest, startTime, endTime: legacy.endTime || addMinutes(startTime, LEGACY_HOLD_MINUTES) };
}

/**
 * A booking taken before the customer join existed gets its CRM id from the
 * stored phone. Idempotent — a row that already carries one is left alone.
 */
function withCustomer(row: Reservation): Reservation {
  if (row.customerId != null) return row;
  const found = row.phone ? findCustomerByPhone(row.phone) : undefined;
  return { ...row, customerId: found?.id ?? null };
}

/** `HH:MM` → minutes since midnight, or -1 when the value is unusable. */
function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
}

/**
 * A booking that is finished — billed out or called off. It stops holding its
 * table at once, so a party that leaves at 20:15 does not keep Table 4 locked
 * until the 21:00 it was booked to.
 */
export function isHoldClosed(r: Reservation): boolean {
  return r.status === 'Completed' || r.status === 'Cancelled';
}

/**
 * Does this booking hold its table RIGHT NOW?
 *
 * Both statuses start holding at the booking's start time — until then the table
 * is still sellable, even if a host seated the party early, because the window
 * has not opened. After that they differ:
 *
 *  - `Booked` holds `[start, end)`: half-open, so a no-show that never sat down
 *    stops blocking when the window closes instead of locking the table all day.
 *  - `Seated` holds from `start` with **no end**: a party eating past its window
 *    has not paid, and an unpaid party has not left. Only closing the booking —
 *    billed out or called off — takes the table back, or the day rolling over.
 */
export function holdIsLive(r: Reservation, now = new Date()): boolean {
  if (isHoldClosed(r) || !r.tableNumber || r.date !== todayKey(now)) return false;
  const at = now.getHours() * 60 + now.getMinutes();
  if (r.status === 'Seated') return at >= minutesOf(r.startTime);
  return minutesOf(r.startTime) <= at && at < minutesOf(r.endTime);
}

/** Soonest booking first; the guest name breaks a same-slot tie. */
function compareReservations(a: Reservation, b: Reservation) {
  return (a.date + a.startTime).localeCompare(b.date + b.startTime) || a.guestName.localeCompare(b.guestName);
}

// Kept sorted on write so `getSnapshot` can hand back the same array reference
// between mutations — a sorted copy per read would spin useSyncExternalStore.
function store(next: Reservation[]) {
  reservations = next.sort(compareReservations);
  persist();
  emit();
}

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(RESERVATIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) reservations = parsed.filter((r) => r && typeof r.id === 'number').map(withEndTime).map(withCustomer).sort(compareReservations);
    }
    window.addEventListener('storage', (e) => {
      if (e.key === RESERVATIONS_KEY && e.newValue) {
        try {
          const next = JSON.parse(e.newValue);
          if (Array.isArray(next)) reservations = next.filter((r) => r && typeof r.id === 'number').map(withEndTime).map(withCustomer).sort(compareReservations);
          emit();
        } catch {
          /* ignore malformed cross-tab payload */
        }
      }
    });
    emit();
  } catch {
    /* ignore malformed storage */
  }
}

/* -------------------------------- Pure rules ------------------------------- */

/**
 * The active booking that already holds this table across this window, or null.
 * A closed booking never blocks; a booking not tied to a table cannot clash.
 * Half-open overlap, so a booking ending at 21:00 frees the table for 21:00.
 */
export function findTableConflict(input: ReservationInput, bookings: Reservation[]): Reservation | null {
  const table = input.tableNumber.trim();
  if (!table || !input.date || !input.startTime || !input.endTime) return null;
  return bookings.find(
    (r) =>
      !isHoldClosed(r) &&
      r.tableNumber === table &&
      r.date === input.date &&
      input.startTime < r.endTime && r.startTime < input.endTime,
  ) ?? null;
}

/**
 * Every table another open booking already covers across this window, mapped to
 * the booking that covers it — the booking form's reason for refusing a row.
 * `ignoreId` stops the row being edited from blocking its own table.
 */
export function tablesBookedInWindow(
  bookings: Reservation[],
  slot: { date: string; startTime: string; endTime: string },
  ignoreId: number | null = null,
): Map<string, Reservation> {
  const blocked = new Map<string, Reservation>();
  if (!slot.date || !slot.startTime || !slot.endTime) return blocked;
  for (const r of bookings) {
    if (r.id === ignoreId || isHoldClosed(r) || !r.tableNumber || r.date !== slot.date) continue;
    if (blocked.has(r.tableNumber)) continue;
    if (slot.startTime < r.endTime && r.startTime < slot.endTime) blocked.set(r.tableNumber, r);
  }
  return blocked;
}

/** What a booking must carry before anything is stored. Returns the message. */
export function validateReservation(input: ReservationInput, bookings: Reservation[] = getReservations()): string | null {
  if (!input.guestName.trim()) return 'Enter the guest name.';
  if (!input.date) return 'Pick the booking date.';
  if (!input.startTime) return 'Pick the start time.';
  if (!input.endTime) return 'Pick the end time.';
  if (input.endTime <= input.startTime) return 'The end time must be after the start time.';
  const size = Number(input.partySize);
  if (!Number.isFinite(size) || size < 1) return 'Party size must be at least 1.';
  const clash = findTableConflict(input, bookings);
  if (clash) return `${input.tableNumber.trim()} is held ${clash.startTime}-${clash.endTime} by ${clash.guestName}.`;
  return null;
}

/* -------------------------------- Mutations -------------------------------- */

export function addReservation(input: ReservationInput): ReservationResult {
  const error = validateReservation(input);
  if (error) return { ok: false, error };
  hydrate();
  const id = reservations.length > 0 ? Math.max(...reservations.map((r) => r.id)) + 1 : 1;
  const phone = normalizePhone(input.phone) || input.phone.trim();
  const reservation: Reservation = {
    id,
    guestName: input.guestName.trim(),
    phone,
    // The join that makes "whose bill is this" answerable once the party arrives.
    customerId: findCustomerByPhone(phone)?.id ?? null,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    partySize: Number(input.partySize),
    tableNumber: input.tableNumber.trim(),
    status: 'Booked',
    note: input.note.trim(),
    createdAt: new Date().toISOString(),
    createdBy: actorName(),
  };
  store([...reservations, reservation]);
  return { ok: true, reservation };
}

/**
 * Move a booking along its flow: Booked → Seated → Completed, or Cancel it from
 * either open state. A closed booking is kept, never deleted — it is the record
 * that the table was held.
 */
export function setReservationStatus(id: number, status: ReservationStatus): boolean {
  hydrate();
  if (!reservations.some((r) => r.id === id)) return false;
  store(reservations.map((r) => (r.id === id ? { ...r, status } : r)));
  return true;
}

/**
 * A bill ending the bookings on its table. Generating the bill is what takes the
 * table back — paid, part-paid or walked out on account alike — so nobody has to
 * press Complete: the party has ordered, so the table is theirs no longer.
 *
 * It closes the booking the ticket was seated from (its stamped `reservationId`,
 * honoured only while that row is still open and still on this table) AND every
 * other open booking whose hold covers the moment the bill was rung. The second
 * set matters because one table can carry overlapping bookings from re-bookings
 * at the till: billing the table vacates it, which is what clears the till's
 * reservation detail and un-greys the row. A booking for a LATER window is never
 * touched, so a lunch bill cannot cancel tonight's table.
 *
 * A ticket with no stamped id — taken from Live Orders, or rung up without
 * seating the party — is matched by its table alone.
 */
export function closeReservationsOnBill(
  ticket: { reservationId?: number | null; tableNumber?: string },
  now = new Date(),
): Reservation[] {
  hydrate();
  const table = (ticket.tableNumber ?? '').trim();
  if (!table) return [];
  const stamped = ticket.reservationId != null ? getReservationById(ticket.reservationId) : undefined;
  const onTable = (r: Reservation) => r.tableNumber === table && !isHoldClosed(r);
  const holdsNow = (r: Reservation) => onTable(r) && holdIsLive(r, now);
  const targets = reservations.filter((r) => (stamped && r.id === stamped.id && onTable(r)) || holdsNow(r));
  if (targets.length === 0) return [];
  const ids = new Set(targets.map((r) => r.id));
  store(reservations.map((r) => (ids.has(r.id) ? { ...r, status: 'Completed' as const } : r)));
  return targets;
}

/**
 * Replace a saved booking. Every rule re-runs — including the overlap check,
 * which is handed the list minus this row so an edit never clashes with itself.
 */
export function updateReservation(id: number, input: ReservationInput): ReservationResult {
  hydrate();
  const existing = reservations.find((r) => r.id === id);
  if (!existing) return { ok: false, error: 'That booking no longer exists.' };
  const error = validateReservation(input, reservations.filter((r) => r.id !== id));
  if (error) return { ok: false, error };
  const phone = normalizePhone(input.phone) || input.phone.trim();
  const updated: Reservation = {
    ...existing,
    guestName: input.guestName.trim(),
    phone,
    customerId: findCustomerByPhone(phone)?.id ?? null,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    partySize: Number(input.partySize),
    tableNumber: input.tableNumber.trim(),
    note: input.note.trim(),
  };
  store(reservations.map((r) => (r.id === id ? updated : r)));
  return { ok: true, reservation: updated };
}

/**
 * Remove a booking from the list entirely. This is the one deliberate exception
 * to "a booking is never deleted" — cancelling keeps the record; deleting the
 * row from the till's list does not.
 */
export function deleteReservation(id: number): boolean {
  hydrate();
  if (!reservations.some((r) => r.id === id)) return false;
  store(reservations.filter((r) => r.id !== id));
  return true;
}

/* -------------------------------- Hand-off --------------------------------- */

/** Fired when a booking is seated; the till listens for it and loads the table. */
export const SEAT_EVENT = 'pos:seat-reservation';
const SEAT_SLOT = '__posPendingSeat';

const seatSlot = () => window as unknown as Record<string, unknown>;

/**
 * Seat a booking and hand it to the till: status first, then the same two-case
 * deep link the Live Orders "Send to Payment" jump uses — a slot for a cashier
 * that is not open yet, and an event for one that already is.
 */
export function seatAndHandOff(id: number): Reservation | null {
  const seated = setReservationStatus(id, 'Seated') ? getReservationById(id) : null;
  if (!seated) return null;
  if (typeof window !== 'undefined') {
    try {
      seatSlot()[SEAT_SLOT] = seated;
      window.dispatchEvent(new CustomEvent(SEAT_EVENT, { detail: seated }));
    } catch {
      /* the status change already stands; the till just won't be pre-filled */
    }
  }
  return seated;
}

/** Read and clear a pending hand-off. Safe to call when there is none. */
export function takePendingSeat(): Reservation | null {
  if (typeof window === 'undefined') return null;
  const pending = seatSlot()[SEAT_SLOT] as Reservation | undefined;
  seatSlot()[SEAT_SLOT] = undefined;
  return pending && typeof pending.id === 'number' ? pending : null;
}

/* --------------------------------- Readers --------------------------------- */

export function getReservations(): Reservation[] {
  hydrate();
  return reservations;
}

/** The booking a Seat hand-off refers to. */
export function getReservationById(id: number): Reservation | null {
  return getReservations().find((r) => r.id === id) ?? null;
}

export function useReservations(): Reservation[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => {
      hydrate();
      return reservations;
    },
    () => reservations,
  );
}

/** The `YYYY-MM-DD` the booking form should open on. */
export function todayKey(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
