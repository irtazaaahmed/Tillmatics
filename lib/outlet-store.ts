/**
 * Outlet register — Administration.
 *
 * Read the header comment above the counter seed in `lib/pos-store.ts`: this app
 * runs a SINGLE till, and no transaction record carries an outlet or branch field.
 * So an outlet here is CONFIGURATION, not a reporting dimension: it is the list of
 * venues the business has told us about, with the opening date and contact details
 * on file.
 *
 * What this module therefore does NOT do:
 *  - It never splits sales, orders or stock by outlet. There is no outlet key on
 *    `PosOrder`, `PosPayment` or any inventory record to split on, and guessing one
 *    would be the exact fabrication this project forbids.
 *  - It seeds no venues. The register starts empty.
 *
 * What IS real and computed here:
 *  - `outletRecords` matches this outlet's name against the two free-text fields in
 *    the app that genuinely hold a place name — `StatutoryDoc.holder` ("the outlet
 *    or the person named on the licence") and `CcpPoint.location` ("where it
 *    physically is, so two chillers in different outlets stay distinct"). Those are
 *    text matches on records that exist, not foreign keys, and the screen labels
 *    them as such.
 *
 * Lifecycle is one-directional: planned → trading → closed. `trading` can only be
 * reached once an opening date is on file, and `closed` is terminal — a venue that
 * re-opens after refurbishment is a new record, so each run keeps its own dates.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope via
 * staff-storage, module state, listeners + emit + subscribe, SSR-guarded read,
 * cross-tab `storage` sync, useSyncExternalStore. Every write is audited.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';

const KEY = 'rms:outlets';
/** Same retention ceiling as the other registers. */
const MAX_OUTLETS = 100;
const NOTE_MAX = 500;

export type OutletStatus = 'planned' | 'trading' | 'closed';

export interface Outlet {
  id: string;
  /** The name staff and paperwork use, e.g. "Gulberg". Matched against licence
   *  holders and HACCP point locations, so it is unique and cannot be blank. */
  name: string;
  address: string;
  phone: string;
  status: OutletStatus;
  /** ISO `yyyy-mm-dd` the doors first opened, or null while it is still planned. */
  openedOn: string | null;
  /** ISO `yyyy-mm-dd` the last trading day was, set when the outlet is closed. */
  closedOn: string | null;
  notes: string;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  updatedBy: string;
  closedBy: string | null;
}

interface OutletState {
  outlets: Outlet[];
}

const EMPTY: OutletState = { outlets: [] };

let state: OutletState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): OutletState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<OutletState>(window.localStorage.getItem(KEY), EMPTY);
    return { outlets: Array.isArray(stored?.outlets) ? stored.outlets : [] };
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

function commit(next: OutletState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

/* ------------------------------- field rules ------------------------------- */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Local YYYY-MM-DD; a UTC-based "today" would turn a pre-midnight entry into yesterday. */
export function localTodayIso(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

/** `GULBERG  Plaza! ` → `gulberg plaza`. Names are compared, not stored, folded. */
export const foldName = (raw: string): string =>
  (raw ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** E.164-ish is as strict as a phone field gets without a country table. */
const PHONE = /^\+?[\d\s-]{7,20}$/;

export interface OutletInput {
  name: string;
  address: string;
  phone?: string;
  openedOn?: string;
  notes?: string;
}

export type OutletCheck = { ok: true; values: Pick<Outlet, 'name' | 'address' | 'phone' | 'openedOn' | 'notes'> } | { ok: false; error: string };

/** Every rule a create or an edit must pass, before anything is written. */
export function validateOutlet(input: OutletInput, takenNames: string[], today = new Date()): OutletCheck {
  const name = (input.name ?? '').trim();
  if (name.length < 2) return { ok: false, error: 'Name the outlet, e.g. "Gulberg".' };
  if (name.length > 60) return { ok: false, error: 'That name is longer than 60 characters.' };
  if (takenNames.some((n) => foldName(n) === foldName(name))) {
    return { ok: false, error: `An outlet called ${name} is already on the register.` };
  }
  const address = (input.address ?? '').trim();
  if (address.length < 4) return { ok: false, error: 'An outlet needs an address on file — that is the point of the register.' };

  const phone = (input.phone ?? '').trim();
  if (phone && !PHONE.test(phone)) return { ok: false, error: 'That phone number has characters a phone number does not have.' };

  const openedOn = (input.openedOn ?? '').trim() || null;
  if (openedOn && !ISO_DATE.test(openedOn)) return { ok: false, error: 'The opening date must be YYYY-MM-DD.' };
  if (openedOn && openedOn > localTodayIso(today)) return { ok: false, error: 'That opening date has not happened yet. Save it as planned and switch it to trading on the day.' };

  return { ok: true, values: { name, address, phone, openedOn, notes: (input.notes ?? '').trim().slice(0, NOTE_MAX) } };
}

/* --------------------------------- writes ---------------------------------- */

/**
 * Add a venue. It always enters as `planned`: a record cannot declare itself
 * trading before anyone has put an opening date on it.
 */
export function createOutlet(input: OutletInput, actor: string): { ok: true; outlet: Outlet } | { ok: false; error: string } {
  const check = validateOutlet(input, state.outlets.map((o) => o.name));
  if (!check.ok) return check;

  const now = Date.now();
  const outlet: Outlet = {
    id: `out-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ...check.values,
    status: 'planned',
    closedOn: null,
    createdAt: now,
    createdBy: actor,
    updatedAt: now,
    updatedBy: actor,
    closedBy: null,
  };
  commit({ ...state, outlets: [...state.outlets, outlet].slice(0, MAX_OUTLETS) });
  logActivity('Added an outlet', `${outlet.name} · planned · address on file`, { module: 'administration', severity: 'info' });
  return { ok: true, outlet };
}

/**
 * Correct the details. A closed outlet's record is history and refuses edits, and
 * an outlet that is already trading cannot have its opening date rewritten — that
 * date is what every "trading since" statement rests on.
 */
export function updateOutlet(id: string, input: OutletInput, actor: string): { ok: true } | { ok: false; error: string } {
  const found = state.outlets.find((o) => o.id === id);
  if (!found) return { ok: false, error: 'Outlet not found.' };
  if (found.status === 'closed') return { ok: false, error: 'A closed outlet is a historical record. Add a new outlet if the venue re-opens.' };
  if (found.status === 'trading') {
    const openedOn = (input.openedOn ?? '').trim() || null;
    if (openedOn !== found.openedOn) return { ok: false, error: `${found.name} is trading — its opening date (${found.openedOn ?? 'unset'}) stays as recorded.` };
  }
  const check = validateOutlet(input, state.outlets.filter((o) => o.id !== id).map((o) => o.name));
  if (!check.ok) return check;

  const next: Outlet = { ...found, ...check.values, updatedAt: Date.now(), updatedBy: actor };
  commit({ ...state, outlets: state.outlets.map((o) => (o.id === id ? next : o)) });
  logActivity('Edited an outlet', `${next.name} · ${next.status} · by ${actor}`, { module: 'administration', severity: 'info' });
  return { ok: true };
}

/** Start trading. Needs the opening date on file, and it cannot be in the future. */
export function beginTrading(id: string, actor: string, today = new Date()): { ok: true } | { ok: false; error: string } {
  const found = state.outlets.find((o) => o.id === id);
  if (!found) return { ok: false, error: 'Outlet not found.' };
  if (found.status === 'trading') return { ok: false, error: `${found.name} is already trading.` };
  if (found.status === 'closed') return { ok: false, error: 'A closed outlet does not re-open. Record the re-opened venue as a new outlet.' };
  if (!found.openedOn) return { ok: false, error: 'Put the opening date on this outlet first — a trading status with no date behind it is not a fact.' };
  if (found.openedOn > localTodayIso(today)) return { ok: false, error: `${found.name} opens ${found.openedOn}; it cannot trade before that.` };

  const next: Outlet = { ...found, status: 'trading', updatedAt: Date.now(), updatedBy: actor };
  commit({ ...state, outlets: state.outlets.map((o) => (o.id === id ? next : o)) });
  logActivity('Marked an outlet trading', `${next.name} · opened ${next.openedOn}`, { module: 'administration', severity: 'success' });
  return { ok: true };
}

/** Stop trading. Terminal: the dates and who closed it stay on the record. */
export function closeOutlet(id: string, closedOn: string, actor: string, today = new Date()): { ok: true } | { ok: false; error: string } {
  const found = state.outlets.find((o) => o.id === id);
  if (!found) return { ok: false, error: 'Outlet not found.' };
  if (found.status === 'closed') return { ok: false, error: `${found.name} is already closed.` };
  if (found.status === 'planned') return { ok: false, error: `${found.name} never traded — remove it from the register instead of closing it.` };

  const date = (closedOn ?? '').trim();
  if (!ISO_DATE.test(date)) return { ok: false, error: 'The closing date must be YYYY-MM-DD.' };
  if (date > localTodayIso(today)) return { ok: false, error: 'That closing date has not happened yet.' };
  if (found.openedOn && date < found.openedOn) return { ok: false, error: `That is before this outlet opened (${found.openedOn}).` };

  const next: Outlet = { ...found, status: 'closed', closedOn: date, closedBy: actor, updatedAt: Date.now(), updatedBy: actor };
  commit({ ...state, outlets: state.outlets.map((o) => (o.id === id ? next : o)) });
  logActivity('Closed an outlet', `${next.name} · last traded ${date} · by ${actor}`, { module: 'administration', severity: 'warning' });
  return { ok: true };
}

/**
 * Delete. Only a planned outlet that never traded can be removed — once an outlet
 * is trading its record is the backing for licences and HACCP points that name it.
 */
export function removeOutlet(id: string, actor: string): { ok: true } | { ok: false; error: string } {
  const found = state.outlets.find((o) => o.id === id);
  if (!found) return { ok: false, error: 'Outlet not found.' };
  if (found.status !== 'planned') return { ok: false, error: 'Only a planned outlet that never traded can be deleted. Close a trading one to take it off the active list.' };

  commit({ ...state, outlets: state.outlets.filter((o) => o.id !== id) });
  logActivity('Removed a planned outlet', `${found.name} · never traded · by ${actor}`, { module: 'administration', severity: 'warning' });
  return { ok: true };
}

/* --------------------------- derived, pure, assertable --------------------- */

export const outletStats = (outlets: Outlet[]): { total: number; trading: number; planned: number; closed: number } => ({
  total: outlets.length,
  trading: outlets.filter((o) => o.status === 'trading').length,
  planned: outlets.filter((o) => o.status === 'planned').length,
  closed: outlets.filter((o) => o.status === 'closed').length,
});

/** Whole years and months a venue has been open, from the date on file only. */
export function tradingLength(outlet: Pick<Outlet, 'openedOn'>, today = new Date()): string | null {
  if (!outlet.openedOn) return null;
  const [y, m, d] = outlet.openedOn.split('-').map(Number);
  if (!y || !m || !d) return null;
  const opened = new Date(y, m - 1, d);
  if (Number.isNaN(opened.getTime()) || opened > today) return null;
  let months = (today.getFullYear() - opened.getFullYear()) * 12 + (today.getMonth() - opened.getMonth());
  if (today.getDate() < opened.getDate()) months -= 1;
  if (months < 1) return 'under a month';
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [years ? `${years}y` : '', rest ? `${rest}m` : ''].filter(Boolean).join(' ');
}

/**
 * The only cross-store truth available: paperwork and HACCP points that NAME this
 * outlet in their free text. Comparison is exact folded-name equality, so an
 * outlet called "Gulberg" matches a licence held by "Gulberg" and not one held by
 * "Gulberg-3". Anything looser is a guess dressed up as a match.
 */
export function outletRecords<
  D extends { id: string; holder: string },
  P extends { id: string; location: string },
>(outlet: Pick<Outlet, 'name'>, docs: D[], points: P[]): { docs: D[]; points: P[] } {
  const key = foldName(outlet.name);
  if (!key) return { docs: [], points: [] };
  return {
    docs: docs.filter((doc) => foldName(doc.holder ?? '') === key),
    points: points.filter((point) => foldName(point.location ?? '') === key),
  };
}

/* --------------------------------- exports --------------------------------- */

export const getOutlets = () => state;

export function useOutlets(): OutletState {
  return useSyncExternalStore(subscribe, getOutlets, () => EMPTY);
}
