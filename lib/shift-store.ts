'use client';

// Shared register/till shift store.
//
// A "shift" here is a CASH SESSION on the POS register (not staff
// scheduling): opened with a float, accumulating sales, recording cash
// drops/payouts, and closed with a blind count producing the Z-report
// variance.
//
// This used to live as local `useState` inside `register-shifts.tsx`, which
// meant only the admin screen knew about it. The cashier terminal now has to
// know too — it must block selling until a shift is open, and every order it
// creates gets stamped with the shift id. Holding the ledger in a small
// external store (subscribe / getSnapshot via `useSyncExternalStore`) makes
// the cashier screen, the shift gate and the admin ledger read one source of
// truth.
//
// The localStorage key and seed records are unchanged, so shifts saved by the
// previous version still load.

import { useSyncExternalStore } from 'react';
import { getCurrency, TILL_ID, type PosOrder } from '@/lib/pos-store';

/* ---------------------------------------------------------------- types --- */

export type MovementType = 'drop' | 'payout' | 'cash-in';

export interface CashMovement {
  id: string;
  type: MovementType;
  amount: number;
  reason: string;
  at: number;
  /** Who recorded it, and which manager authorized it. */
  byId?: string;
  byName?: string;
  approvedByName?: string;
}

export type ShiftStatus = 'OPEN' | 'CLOSED' | 'RECONCILED';

/**
 * An unpaid break taken inside an open session. Time between `startAt` and
 * `endAt` is deducted from the hours pushed to Attendance/Payroll, so the
 * roster's planned hours and the paid hours can legitimately differ.
 */
export interface ShiftBreak {
  id: string;
  startAt: number;
  endAt?: number;
  byName?: string;
}

/**
 * Note/coin tally counted at close.
 *
 * Keyed by face value as a string (`'5000'`, `'10'`, `'coins'`) so it survives
 * JSON round-tripping. A single typed total hides miscounts; the breakdown makes
 * the count auditable and is what actually catches a swapped note.
 */
export type DenominationCount = Record<string, number>;

/** Pakistani note/coin ladder used by the close dialog. Labels are getters so
 *  the currency chosen in Settings ▸ Taxes is read when a row renders, not when
 *  this module is first imported. */
export const CASH_DENOMINATIONS: { key: string; label: string; value: number }[] = [
  { key: '5000', get label() { return `${getCurrency().symbol} 5,000`; }, value: 5000 },
  { key: '1000', get label() { return `${getCurrency().symbol} 1,000`; }, value: 1000 },
  { key: '500', get label() { return `${getCurrency().symbol} 500`; }, value: 500 },
  { key: '100', get label() { return `${getCurrency().symbol} 100`; }, value: 100 },
  { key: '50', get label() { return `${getCurrency().symbol} 50`; }, value: 50 },
  { key: '20', get label() { return `${getCurrency().symbol} 20`; }, value: 20 },
  { key: '10', get label() { return `${getCurrency().symbol} 10`; }, value: 10 },
  { key: 'coins', label: 'Coins', value: 1 },
];

/** Sum a denomination tally into a cash total. */
export function denominationTotal(d: DenominationCount | undefined): number {
  if (!d) return 0;
  let total = 0;
  for (const den of CASH_DENOMINATIONS) total += (d[den.key] ?? 0) * den.value;
  return total;
}

export interface RegisterShift {
  id: string;
  /** Human shift number, e.g. SH-0823-01 */
  number: string;
  period: string;
  /**
   * Planned window of the period, snapshotted at open time (minutes from local
   * midnight). Stamping it keeps history honest: retuning a window in Admin
   * later must not rewrite the hours a past session was worked against.
   */
  periodStartMin?: number;
  periodEndMin?: number;
  /** Kept for back-compat with records written before cashierId existed. */
  cashier: string;
  openedAt: number;
  closedAt?: number;
  openingFloat: number;
  movements: CashMovement[];
  openNote?: string;
  status: ShiftStatus;
  /* ---- identity (who is accountable for this drawer) ---- */
  cashierId?: string;
  cashierName?: string;
  openedById?: string;
  openApprovedById?: string;
  openApprovedByName?: string;
  closedById?: string;
  /**
   * The manager who authorised the CLOSE. House rule: the same manager who
   * signed off opening the drawer must sign off closing it, so the pair is
   * always attributable to one person.
   */
  closeApprovedById?: string;
  closeApprovedByName?: string;
  reconciledById?: string;
  reconciledByName?: string;
  reconciledAt?: number;
  /** Which register this session belongs to (single till today). */
  terminalId?: string;
  /* ---- linkage into the roster / attendance side ---- */
  /** The `ShiftWindow` this drawer was opened against. */
  windowId?: string;
  /** True when the cashier wasn't rostered (or was on leave) and a manager overrode it. */
  rosterOverride?: boolean;
  /** Unpaid breaks taken during the session. */
  breaks?: ShiftBreak[];
  /** Set when this session was created by handing over from another one. */
  handoverFromId?: string;
  /** Set on the outgoing session when relief took over. */
  handoverToId?: string;
  /* ---- snapshot stamped at close (Z-report) ---- */
  /* ---- snapshot stamped at close (Z-report) ---- */
  orderCount?: number;
  grossSales?: number;
  cashSales?: number;
  cardSales?: number;
  onlineSales?: number;
  expectedCash?: number;
  countedCash?: number;
  /** Note/coin tally behind `countedCash`, when the drawer was counted properly. */
  denominations?: DenominationCount;
  /** True when `countedCash` was derived from `denominations` rather than typed. */
  countedFromDenoms?: boolean;
  variance?: number;
  closeNote?: string;
}

/* ---------------------------------------------------------- persistence --- */

const STORE_KEY = 'pos:register-shifts';
export const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const DEFAULT_TERMINAL = TILL_ID;

/** Seed history so first run shows a realistic ledger. */
const SEED_SHIFTS: RegisterShift[] = [
  {
    id: 'rs-seed-2',
    number: 'SH-0822-02',
    period: 'Evening',
    cashier: 'Ali Raza',
    cashierName: 'Ali Raza',
    openedAt: NOW - DAY - 10 * 60 * 60 * 1000,
    closedAt: NOW - DAY - 2 * 60 * 60 * 1000,
    openingFloat: 5000,
    movements: [
      { id: 'm-s2a', type: 'drop', amount: 20000, reason: 'Safe drop — drawer over limit', at: NOW - DAY - 5 * 60 * 60 * 1000 },
    ],
    status: 'RECONCILED',
    reconciledByName: 'Raja Aleem',
    terminalId: DEFAULT_TERMINAL,
    orderCount: 74,
    grossSales: 96450,
    cashSales: 58200,
    cardSales: 27350,
    onlineSales: 10900,
    expectedCash: 43200,
    countedCash: 43200,
    variance: 0,
  },
  {
    id: 'rs-seed-1',
    number: 'SH-0822-01',
    period: 'Morning',
    cashier: 'Sana Khan',
    cashierName: 'Sana Khan',
    openedAt: NOW - DAY - 18 * 60 * 60 * 1000,
    closedAt: NOW - DAY - 10 * 60 * 60 * 1000,
    openingFloat: 5000,
    movements: [
      { id: 'm-s1a', type: 'payout', amount: 1200, reason: 'Petty cash — cleaning supplies', at: NOW - DAY - 14 * 60 * 60 * 1000 },
    ],
    status: 'RECONCILED',
    reconciledByName: 'Raja Aleem',
    terminalId: DEFAULT_TERMINAL,
    orderCount: 51,
    grossSales: 61300,
    cashSales: 38900,
    cardSales: 16400,
    onlineSales: 6000,
    expectedCash: 42700,
    countedCash: 42450,
    variance: -250,
    closeNote: 'Short Rs 250 — wrong change on order #38, noted by manager.',
  },
];

let shifts: RegisterShift[] = SEED_SHIFTS;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

let hydrated = false;
function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) shifts = JSON.parse(raw) as RegisterShift[];
    else window.localStorage.setItem(STORE_KEY, JSON.stringify(SEED_SHIFTS));
  } catch {
    /* ignore corrupt ledger */
  }

  // Live-sync across browser tabs / windows: the cashier terminal and the
  // admin ledger are usually open side by side, and without this an open or
  // close performed in one of them only appeared in the other after a reload.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE_KEY || !e.newValue) return;
    try {
      shifts = JSON.parse(e.newValue) as RegisterShift[];
      emit();
    } catch {
      /* ignore */
    }
  });

  // The saved ledger almost always differs from the seed snapshot React
  // rendered on the server, so wake subscribers now that the real data is in.
  emit();
}

function persist() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(shifts));
  } catch {
    /* storage full or unavailable */
  }
}

function commit(next: RegisterShift[]) {
  hydrated = true; // a write is authoritative; never let a late hydrate undo it
  shifts = next;
  persist();
  emit();
}

function subscribe(cb: () => void) {
  hydrate();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot(): RegisterShift[] {
  hydrate();
  return shifts;
}

function getServerSnapshot(): RegisterShift[] {
  return SEED_SHIFTS;
}

/* -------------------------------------------------------------- helpers --- */

/** Next sequential shift number for today, e.g. SH-0823-02. */
export function nextShiftNumber(existing: RegisterShift[]) {
  const d = new Date();
  const stamp = `${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const todayCount = existing.filter((s) => s.number.includes(`-${stamp}-`)).length;
  return `SH-${stamp}-${String(todayCount + 1).padStart(2, '0')}`;
}

/**
 * Cash physically collected into the drawer for one paid order.
 * A split payment only contributes the cash tendered minus change given back.
 */
export function cashPortion(o: PosOrder) {
  if (o.paymentMethod === 'cash') return o.total;
  if (o.paymentMethod === 'split') return Math.max(0, (o.cash ?? 0) - (o.change ?? 0));
  return 0;
}

export function movementTotals(movements: CashMovement[]) {
  let drops = 0;
  let payouts = 0;
  let cashIns = 0;
  for (const m of movements) {
    if (m.type === 'drop') drops += m.amount;
    else if (m.type === 'payout') payouts += m.amount;
    else cashIns += m.amount;
  }
  return { drops, payouts, cashIns };
}

/** Expected cash in the drawer right now / at close. */
export function expectedCashOf(openingFloat: number, cashSales: number, movements: CashMovement[]) {
  const { drops, payouts, cashIns } = movementTotals(movements);
  return openingFloat + cashSales + cashIns - drops - payouts;
}

/* ------------------------------------------------- locking + break maths --- */

/**
 * A reconciled session is history: no movement, break, close or handover may
 * touch it again. Every mutator below funnels through this so the rule lives in
 * one place instead of being re-asserted (and eventually forgotten) per action.
 */
export function isLocked(s: RegisterShift): boolean {
  return s.status === 'RECONCILED';
}

/** The break currently running on a session, if any. */
export function openBreakOf(s: RegisterShift): ShiftBreak | undefined {
  return (s.breaks ?? []).find((b) => b.endAt === undefined);
}

/** Total break minutes taken on a session (a running break counts up to now). */
export function breakMinutes(s: RegisterShift, now = Date.now()): number {
  let ms = 0;
  for (const b of s.breaks ?? []) ms += Math.max(0, (b.endAt ?? now) - b.startAt);
  return Math.round(ms / 60000);
}

/** Paid hours for a session: wall-clock time on the drawer minus unpaid breaks. */
export function paidHoursOf(s: RegisterShift, now = Date.now()): number {
  const mins = Math.max(0, Math.round(((s.closedAt ?? now) - s.openedAt) / 60000)) - breakMinutes(s, now);
  return Math.round((Math.max(0, mins) / 60) * 100) / 100;
}

export interface ShiftSales {
  orderCount: number;
  gross: number;
  cash: number;
  card: number;
  online: number;
}

/**
 * Sales belonging to a shift.
 *
 * Primary match is the `shiftId` stamped on the order at checkout, which is
 * exact. Orders created before stamping existed (or by an external flow) fall
 * back to the old time-window test so seeded history still reports numbers.
 *
 * Cancelled orders are excluded entirely — they're on the books for traceability
 * but they never contributed cash to the drawer, so they should not inflate
 * the shift's earnings total.
 */
export function salesForShift(orders: PosOrder[], shift: RegisterShift): ShiftSales {
  let orderCount = 0;
  let gross = 0;
  let cash = 0;
  let card = 0;
  let online = 0;
  for (const o of orders) {
    if (o.status !== 'PAID') continue;
    const tagged = o.shiftId !== undefined;
    const mine = tagged
      ? o.shiftId === shift.id
      : o.createdAt >= shift.openedAt &&
        (shift.closedAt === undefined || o.createdAt <= shift.closedAt);
    if (!mine) continue;
    orderCount += 1;
    gross += o.total;
    cash += cashPortion(o);
    card += o.card ?? 0;
    online += o.online ?? 0;
  }
  return { orderCount, gross, cash, card, online };
}

/**
 * Distinct shift-window count a cashier has worked on a given business day.
 * Used to enforce the per-employee `maxShiftsPerDay` cap on open.
 */
export function distinctWindowCountForCashierToday(
  shifts: RegisterShift[],
  cashierId: string,
  dayStartMs: number,
  dayEndMs: number,
): number {
  const ids = new Set<string>();
  for (const s of shifts) {
    if (s.cashierId !== cashierId) continue;
    const opened = s.openedAt;
    if (opened < dayStartMs || opened >= dayEndMs) continue;
    if (s.windowId) ids.add(s.windowId);
  }
  return ids.size;
}

/* --------------------------------- Actions -------------------------------- */

export interface OpenShiftInput {
  period: string;
  openingFloat: number;
  note?: string;
  cashierId: string;
  cashierName: string;
  approvedById?: string;
  approvedByName?: string;
  terminalId?: string;
  /** The `ShiftWindow` the drawer is being opened against. */
  windowId?: string;
  /** Planned hours of that window, snapshotted so later edits can't rewrite history. */
  periodStartMin?: number;
  periodEndMin?: number;
  /** True when the cashier wasn't rostered / was on leave and a manager overrode it. */
  rosterOverride?: boolean;
  /** Float carried over from the session being handed over from. */
  handoverFromId?: string;
}

export function openShift(input: OpenShiftInput): RegisterShift {
  // Read the saved ledger first. Opening a shift is often the very first thing
  // that touches this store on a fresh load (the cashier gate can fire before
  // the admin table has ever subscribed), and without this the new session was
  // appended to the seed array — overwriting every previously saved shift and
  // making the ledger look like it had reverted to dummy data.
  hydrate();
  const shift: RegisterShift = {
    id: `rs-${Date.now()}`,
    number: nextShiftNumber(shifts),
    period: input.period,
    periodStartMin: input.periodStartMin,
    periodEndMin: input.periodEndMin,
    cashier: input.cashierName,
    cashierId: input.cashierId,
    cashierName: input.cashierName,
    openedAt: Date.now(),
    openingFloat: input.openingFloat,
    movements: [],
    openNote: input.note || undefined,
    status: 'OPEN',
    openedById: input.cashierId,
    openApprovedById: input.approvedById,
    openApprovedByName: input.approvedByName,
    terminalId: input.terminalId ?? DEFAULT_TERMINAL,
    windowId: input.windowId,
    rosterOverride: input.rosterOverride || undefined,
    handoverFromId: input.handoverFromId,
    breaks: [],
  };
  commit([shift, ...shifts]);
  return shift;
}

export function addMovement(
  shiftId: string,
  movement: {
    type: MovementType;
    amount: number;
    reason: string;
    byId?: string;
    byName?: string;
    approvedByName?: string;
  },
) {
  hydrate();
  commit(
    shifts.map((s) =>
      s.id === shiftId && !isLocked(s)
        ? {
            ...s,
            movements: [
              ...s.movements,
              { id: `m-${Date.now()}`, at: Date.now(), ...movement },
            ],
          }
        : s,
    ),
  );
}

/* ------------------------------------------------------- breaks (unpaid) --- */

/** Start an unpaid break on an open session. No-op if one is already running. */
export function startBreak(shiftId: string, byName?: string) {
  hydrate();
  commit(
    shifts.map((s) => {
      if (s.id !== shiftId || isLocked(s) || s.status !== 'OPEN') return s;
      if (openBreakOf(s)) return s;
      return {
        ...s,
        breaks: [...(s.breaks ?? []), { id: `b-${Date.now()}`, startAt: Date.now(), byName }],
      };
    }),
  );
}

/** End the running break, if there is one. */
export function endBreak(shiftId: string) {
  hydrate();
  commit(
    shifts.map((s) => {
      if (s.id !== shiftId || isLocked(s)) return s;
      const running = openBreakOf(s);
      if (!running) return s;
      return {
        ...s,
        breaks: (s.breaks ?? []).map((b) =>
          b.id === running.id ? { ...b, endAt: Date.now() } : b,
        ),
      };
    }),
  );
}

export interface CloseShiftOptions {
  closedById?: string;
  /** Manager authorising the close — must be the one who authorised the open. */
  closeApprovedById?: string;
  closeApprovedByName?: string;
  /** Note/coin tally counted at close. */
  denominations?: DenominationCount;
  /** True when `countedCash` was summed from the tally rather than typed. */
  countedFromDenoms?: boolean;
}

/** Stamp the Z-report onto a session. Pure — used by close and by handover. */
function closedRecord(
  s: RegisterShift,
  sales: ShiftSales,
  countedCash: number,
  closeNote: string,
  opts: CloseShiftOptions = {},
): RegisterShift {
  const now = Date.now();
  const expected = expectedCashOf(s.openingFloat, sales.cash, s.movements);
  return {
    ...s,
    status: 'CLOSED',
    closedAt: now,
    closedById: opts.closedById,
    closeApprovedById: opts.closeApprovedById,
    closeApprovedByName: opts.closeApprovedByName,
    // A drawer handed over mid-break would otherwise leave a break running
    // forever and inflate the deduction against the next session's hours.
    breaks: (s.breaks ?? []).map((b) => (b.endAt === undefined ? { ...b, endAt: now } : b)),
    orderCount: sales.orderCount,
    grossSales: sales.gross,
    cashSales: sales.cash,
    cardSales: sales.card,
    onlineSales: sales.online,
    expectedCash: expected,
    countedCash,
    denominations: opts.denominations,
    countedFromDenoms: opts.countedFromDenoms,
    variance: countedCash - expected,
    closeNote: closeNote || undefined,
  };
}

export function closeShift(
  shiftId: string,
  sales: ShiftSales,
  countedCash: number,
  closeNote: string,
  opts: CloseShiftOptions = {},
) {
  hydrate();
  commit(
    shifts.map((s) =>
      s.id === shiftId && !isLocked(s) ? closedRecord(s, sales, countedCash, closeNote, opts) : s,
    ),
  );
}

/* ------------------------------------------------------------- handover --- */

export interface HandoverInput {
  /** The open session being relieved. */
  shiftId: string;
  /** Live takings for the outgoing session, so its Z-report is exact. */
  sales: ShiftSales;
  /** Cash counted out of the drawer by the outgoing cashier. */
  countedCash: number;
  /** Amount left in the drawer as the incoming session's float. */
  carryFloat: number;
  note?: string;
  cashierId: string;
  cashierName: string;
  approvedById?: string;
  approvedByName?: string;
  denominations?: DenominationCount;
  countedFromDenoms?: boolean;
}

/**
 * Relief handover: close the outgoing session with a real count and open a
 * successor for the incoming cashier carrying the agreed float, cross-linked
 * both ways.
 *
 * Doing this as one atomic commit is the point. Closing and re-opening by hand
 * left a window where no shift was open — during which the sell gate would
 * block the terminal and any order rung up belonged to nobody.
 */
export function handoverShift(input: HandoverInput): RegisterShift | null {
  hydrate();
  const outgoing = shifts.find((s) => s.id === input.shiftId);
  if (!outgoing || outgoing.status !== 'OPEN' || isLocked(outgoing)) return null;

  const successor: RegisterShift = {
    id: `rs-${Date.now()}`,
    number: nextShiftNumber(shifts),
    period: outgoing.period,
    periodStartMin: outgoing.periodStartMin,
    periodEndMin: outgoing.periodEndMin,
    cashier: input.cashierName,
    cashierId: input.cashierId,
    cashierName: input.cashierName,
    openedAt: Date.now(),
    openingFloat: input.carryFloat,
    movements: [],
    breaks: [],
    openNote: input.note || `Relief handover from ${outgoing.cashierName ?? outgoing.cashier}`,
    status: 'OPEN',
    openedById: input.cashierId,
    openApprovedById: input.approvedById,
    openApprovedByName: input.approvedByName,
    terminalId: outgoing.terminalId ?? DEFAULT_TERMINAL,
    windowId: outgoing.windowId,
    handoverFromId: outgoing.id,
  };

  const closed = {
    ...closedRecord(outgoing, input.sales, input.countedCash, input.note ?? '', {
      closedById: outgoing.cashierId,
      denominations: input.denominations,
      countedFromDenoms: input.countedFromDenoms,
    }),
    handoverToId: successor.id,
  };

  commit([successor, ...shifts.map((s) => (s.id === outgoing.id ? closed : s))]);
  return successor;
}

/* ---------------------------------------------------------- selectors --- */

export interface CashierVariance {
  cashierId: string;
  cashierName: string;
  sessions: number;
  net: number;
  short: number;
  over: number;
  worst: number;
}

/**
 * Variance grouped by the person accountable for the drawer.
 *
 * A per-session list hides a pattern: one cashier Rs 200 short eight times
 * reads as eight small mistakes until it's totalled against their name.
 */
export function varianceByCashier(list: RegisterShift[]): CashierVariance[] {
  const byPerson = new Map<string, CashierVariance>();
  for (const s of list) {
    if (s.status === 'OPEN' || s.variance === undefined) continue;
    const name = s.cashierName ?? s.cashier;
    const key = s.cashierId ?? name;
    const row =
      byPerson.get(key) ??
      { cashierId: key, cashierName: name, sessions: 0, net: 0, short: 0, over: 0, worst: 0 };
    row.sessions += 1;
    row.net += s.variance;
    if (s.variance < 0) row.short += Math.abs(s.variance);
    else if (s.variance > 0) row.over += s.variance;
    if (Math.abs(s.variance) > Math.abs(row.worst)) row.worst = s.variance;
    byPerson.set(key, row);
  }
  return [...byPerson.values()].sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
}

export function reconcileShift(shiftId: string, byId?: string, byName?: string) {
  hydrate();
  commit(
    shifts.map((s) =>
      s.id === shiftId && s.status === 'CLOSED'
        ? {
            ...s,
            status: 'RECONCILED' as ShiftStatus,
            reconciledById: byId,
            reconciledByName: byName,
            reconciledAt: Date.now(),
          }
        : s,
    ),
  );
}

/* ---------------------------------- Hooks --------------------------------- */

export function useRegisterShifts(): RegisterShift[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** The single OPEN session, or null when the register is closed. */
export function useOpenShift(): RegisterShift | null {
  const list = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return list.find((s) => s.status === 'OPEN') ?? null;
}

export function getOpenShift(): RegisterShift | null {
  hydrate();
  return shifts.find((s) => s.status === 'OPEN') ?? null;
}
