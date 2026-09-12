'use client';

// One vocabulary for "a shift window".
//
// The app previously had two unrelated definitions of the same idea:
//
//   • `ShiftDefinition` (lib/pos-store.ts)      — morning / evening / night,
//     minutes-from-midnight, used by the register to decide which period a
//     drawer is being opened for.
//   • `ShiftTemplate`   (staff/staff-data.ts)   — Opening / Mid / Closing /
//     Night, "HH:MM" strings + a colour tag, used by the weekly staff roster
//     to stamp planned shifts.
//
// Two editors, two shapes, two storage keys — and staff records pointing at
// one while the till pointed at the other. `ShiftWindow` below is the single
// merged definition: it keeps the minute maths the POS needs AND the colour
// tag the roster needs, plus `cashBearing` to say whether the window owns a
// register drawer.
//
// Nothing else has to be rewritten to benefit: `toShiftDefinition()` and
// `toShiftTemplate()` project a window back into either legacy shape, so the
// existing roster grid and POS consumers keep working unchanged.

import { useSyncExternalStore } from 'react';
import {
  DEFAULT_SHIFT_DEFINITIONS,
  setShiftDefinitions,
  shiftContains,
  type ShiftDefinition,
  type ShiftKind,
} from '@/lib/pos-store';
import { INITIAL_SHIFT_TEMPLATES, type ShiftTemplate } from '@/components/staff/staff-data';
import type { ManagerMode } from '@/lib/manager-store';

/* ---------------------------------------------------------------- types --- */

export interface ShiftWindow {
  id: string;
  kind: ShiftKind;
  name: string;
  /** Planned start, minutes from local midnight (0–1439). */
  startMin: number;
  /** Planned end, minutes from local midnight. If `<= startMin`, crosses midnight. */
  endMin: number;
  /** ROLE_COLORS key — shared identity colour across roster and till. */
  colorTag: string;
  /**
   * Whether this window runs a register drawer. Cash-bearing windows get the
   * open/close/count controls in the Shifts tab; the rest are roster-only
   * (kitchen, prep, cleaning) and only ever carry people.
   */
  cashBearing: boolean;
  /**
   * Staff id of the manager who authorises opening this shift and approving
   * balance movements on it. Each shift can have its own manager, or the same
   * person can be set on every shift for "one manager for all". Undefined means
   * no dedicated manager — any staff member with approve rights may authorise.
   */
  managerId?: string;
  /**
   * Who is allowed to open/close this shift:
   *   • 'global'    — any active manager may enter their PIN. Default.
   *   • 'dedicated' — only the manager in `managerId` may enter their PIN.
   * Left undefined for backward-compat with stored records; treated as 'global'.
   */
  managerMode?: ManagerMode;
}

/* -------------------------------------------------------------- helpers --- */

/** "09:30" → 570 */
export function hhmmToMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number.parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/** 570 → "09:30" (1440 wraps to "00:00") */
export function minToHhmm(min: number): string {
  const v = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}

/** Length of the window in minutes, handling midnight crossing. */
export function windowMinutes(w: Pick<ShiftWindow, 'startMin' | 'endMin'>): number {
  return w.endMin > w.startMin ? w.endMin - w.startMin : 1440 - w.startMin + w.endMin;
}

/** Planned hours, e.g. 8 or 7.5. */
export function windowHours(w: Pick<ShiftWindow, 'startMin' | 'endMin'>): number {
  return Math.round((windowMinutes(w) / 60) * 100) / 100;
}

/** "06:00 – 14:00" */
export function windowLabel(w: Pick<ShiftWindow, 'startMin' | 'endMin'>): string {
  return `${minToHhmm(w.startMin)} – ${minToHhmm(w.endMin)}`;
}

/** Whether a timestamp falls inside the window (delegates to the POS test). */
export function windowContainsTs(w: ShiftWindow, ts: number = Date.now()): boolean {
  const d = new Date(ts);
  return shiftContains(toShiftDefinition(w), d.getHours() * 60 + d.getMinutes());
}

/* ------------------------------------------------- back-compat projections */

export function toShiftDefinition(w: ShiftWindow): ShiftDefinition {
  return { id: w.id, kind: w.kind, name: w.name, startMin: w.startMin, endMin: w.endMin };
}

export function toShiftTemplate(w: ShiftWindow): ShiftTemplate {
  return {
    id: w.id,
    name: w.name,
    startTime: minToHhmm(w.startMin),
    endTime: minToHhmm(w.endMin),
    colorTag: w.colorTag,
  };
}

/* ----------------------------------------------------------------- seed --- */

const POS_COLORS: Record<string, string> = {
  'shift-morning': 'sky',
  'shift-evening': 'amber',
  'shift-night': 'violet',
};

/**
 * Canonical window id for a legacy POS period. The old `pos:shift-definitions`
 * store keyed its periods `shift-morning` / `shift-evening` / `shift-night`,
 * while every StaffMember's `shiftIds[]` (and this module's defaults) use the
 * `sw-*` ids. Migrating the legacy ids verbatim produced windows nobody pointed
 * at — the Employees tab showed "Own shift" for every row. Mapping by kind
 * (and, for the ambiguous afternoon/evening overlap, by start hour) re-anchors
 * migrated data onto the canonical ids without losing the venue's tuned hours.
 */
function canonicalIdFor(kind: string, startMin: number): string | undefined {
  if (kind === 'morning') return 'sw-morning';
  if (kind === 'night') return 'sw-night';
  if (kind === 'evening') return startMin < 16 * 60 ? 'sw-afternoon' : 'sw-evening';
  return undefined;
}

/**
 * Rewrite any stored window whose id is a legacy `shift-*` key onto its
 * canonical `sw-*` id. Returns null when nothing needed changing so hydrate
 * can skip the re-persist.
 */
function canonicalizeIds(list: ShiftWindow[]): ShiftWindow[] | null {
  let changed = false;
  const out = list.map((w) => {
    const canon = canonicalIdFor(w.kind, w.startMin);
    if (canon && canon !== w.id && !list.some((o) => o.id === canon)) {
      changed = true;
      return { ...w, id: canon };
    }
    return w;
  });
  return changed ? out : null;
}

/**
 * Four named shift windows — the single source of truth for both the POS
 * register and the staff weekly roster. Each window has a unique time range
 * and colour; the four IDs must match the shiftIds[] on every StaffMember.
 *
 * `managerId` is a STAFF id (INITIAL_STAFF / manager-store share the id space),
 * so whoever is picked here shows up on the Employees tab, gates the register's
 * Open Shift dialog, and signs off drawer movements — one wired chain.
 *
 * Seeded to demonstrate both approval arrangements:
 *   • Morning   08:00 – 16:00  global mode — any owner/manager may authorise
 *   • Afternoon 14:00 – 22:00  dedicated → Raja Aleem (s3)
 *   • Evening   17:00 – 01:00  dedicated → Raja Aleem (s3) — one manager
 *                              covering several windows
 *   • Night     22:00 – 06:00  dedicated → Majid Ali (s1, owner)
 */
export const DEFAULT_SHIFT_WINDOWS: ShiftWindow[] = [
  {
    id: 'sw-morning',
    kind: 'morning',
    name: 'Morning',
    startMin: 8 * 60,   // 08:00
    endMin:   16 * 60,  // 16:00
    colorTag: 'sky',
    cashBearing: true,
    managerMode: 'global',
  },
  {
    id: 'sw-afternoon',
    kind: 'evening',
    name: 'Afternoon',
    startMin: 14 * 60,  // 14:00
    endMin:   22 * 60,  // 22:00
    colorTag: 'emerald',
    cashBearing: true,
    managerMode: 'dedicated',
    managerId: 's3',
  },
  {
    id: 'sw-evening',
    kind: 'custom',
    name: 'Evening',
    startMin: 17 * 60,  // 17:00
    endMin:   1 * 60,   // 01:00 (crosses midnight)
    colorTag: 'amber',
    cashBearing: true,
    managerMode: 'dedicated',
    managerId: 's3',
  },
  {
    id: 'sw-night',
    kind: 'night',
    name: 'Night',
    startMin: 22 * 60,  // 22:00
    endMin:   6 * 60,   // 06:00 (crosses midnight)
    colorTag: 'violet',
    cashBearing: true,
    managerMode: 'dedicated',
    managerId: 's1',
  },
];

/* ---------------------------------------------------------- persistence --- */

const STORE_KEY = 'pos:shift-windows';
const LEGACY_POS_KEY = 'pos:shift-definitions';
const LEGACY_STAFF_KEY = 'rms:staff-shift-templates';

let windows: ShiftWindow[] = DEFAULT_SHIFT_WINDOWS;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * Build the first `pos:shift-windows` value out of whatever the two old keys
 * hold, so a venue that already retuned its POS periods or roster templates
 * doesn't silently get the factory hours back.
 */
function migrateFromLegacy(): ShiftWindow[] {
  const merged: ShiftWindow[] = [];
  const seen = new Set<string>();

  try {
    const raw = window.localStorage.getItem(LEGACY_POS_KEY);
    if (raw) {
      for (const d of JSON.parse(raw) as ShiftDefinition[]) {
        if (!d?.id || seen.has(d.id)) continue;
        // Re-key legacy periods onto the canonical sw-* ids (deduping against
        // anything already merged) so staff shiftIds[] keep matching.
        const canonical = canonicalIdFor(d.kind, d.startMin);
        const id = canonical && !seen.has(canonical) ? canonical : d.id;
        if (seen.has(id)) continue;
        seen.add(id);
        merged.push({
          id,
          kind: d.kind,
          name: d.name,
          startMin: d.startMin,
          endMin: d.endMin,
          colorTag: POS_COLORS[d.id] ?? 'sky',
          cashBearing: true,
          managerMode: 'global',
        });
      }
    }
  } catch {
    /* ignore corrupt legacy definitions */
  }

  try {
    const raw = window.localStorage.getItem(LEGACY_STAFF_KEY);
    if (raw) {
      const ranges = new Set(merged.map((w) => `${w.startMin}-${w.endMin}`));
      for (const t of JSON.parse(raw) as ShiftTemplate[]) {
        if (!t?.id || seen.has(t.id)) continue;
        const startMin = hhmmToMin(t.startTime);
        const endMin = hhmmToMin(t.endTime);
        if (ranges.has(`${startMin}-${endMin}`)) continue;
        seen.add(t.id);
        ranges.add(`${startMin}-${endMin}`);
        merged.push({
          id: t.id,
          kind: 'custom',
          name: t.name,
          startMin,
          endMin,
          colorTag: t.colorTag ?? 'sky',
          cashBearing: false,
        });
      }
    }
  } catch {
    /* ignore corrupt legacy templates */
  }

  // Never end up with an empty picker.
  return merged.length ? merged : DEFAULT_SHIFT_WINDOWS;
}

let hydrated = false;
function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) {
      windows = JSON.parse(raw) as ShiftWindow[];
      // One-time heal: stores written before id canonicalization may hold
      // legacy `shift-*` ids no StaffMember points at. Re-key them so the
      // Employees tab matches again, and restore any canonical window the
      // legacy set never had (e.g. Evening) so all four shifts exist. Only
      // runs when a rename actually happened, so later deliberate deletions
      // are never undone on reload.
      const healed = canonicalizeIds(windows);
      if (healed) {
        const missing = DEFAULT_SHIFT_WINDOWS.filter((d) => !healed.some((w) => w.id === d.id));
        windows = [...healed, ...missing];
        window.localStorage.setItem(STORE_KEY, JSON.stringify(windows));
      }
    } else {
      windows = migrateFromLegacy();
      window.localStorage.setItem(STORE_KEY, JSON.stringify(windows));
    }
  } catch {
    /* ignore */
  }

  // Keep the cashier terminal and the admin editor in step across tabs.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE_KEY || !e.newValue) return;
    try {
      windows = JSON.parse(e.newValue) as ShiftWindow[];
      emit();
    } catch {
      /* ignore */
    }
  });

  emit();
}

function persist() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(windows));
  } catch {
    /* storage full or unavailable */
  }
}

function subscribe(cb: () => void) {
  hydrate();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const getSnapshot = () => {
  hydrate();
  return windows;
};
const getServerSnapshot = () => DEFAULT_SHIFT_WINDOWS;

/* -------------------------------------------------------------- actions --- */

type Updater = ShiftWindow[] | ((prev: ShiftWindow[]) => ShiftWindow[]);

export function setShiftWindows(u: Updater) {
  hydrate();
  windows = typeof u === 'function' ? u(windows) : u;
  persist();
  emit();
}

export function upsertShiftWindow(w: ShiftWindow) {
  setShiftWindows((prev) =>
    prev.some((p) => p.id === w.id) ? prev.map((p) => (p.id === w.id ? w : p)) : [...prev, w],
  );
}

export function removeShiftWindow(id: string) {
  setShiftWindows((prev) => prev.filter((p) => p.id !== id));
}

/**
 * Retime a shift window in every place it is stored. The window ledger and the
 * legacy `pos:shift-definitions` (which the staff form and the register's
 * period-detection still read) share ids, so one retune has to land in both or
 * the two screens drift apart. Keeps the merged "one vocabulary" promise true.
 */
export function retimeShiftWindow(id: string, startMin: number, endMin: number) {
  setShiftWindows((prev) => prev.map((w) => (w.id === id ? { ...w, startMin, endMin } : w)));
  setShiftDefinitions((prev) => prev.map((d) => (d.id === id ? { ...d, startMin, endMin } : d)));
}

/** Assign (or clear, with `undefined`) the manager who authorises a shift. */
export function setShiftWindowManager(id: string, managerId: string | undefined) {
  setShiftWindows((prev) => prev.map((w) => (w.id === id ? { ...w, managerId } : w)));
}

/** Set the per-shift manager permission mode (global vs dedicated). */
export function setShiftWindowManagerMode(id: string, mode: ManagerMode | undefined) {
  setShiftWindows((prev) =>
    prev.map((w) => (w.id === id ? { ...w, managerMode: mode ?? 'global' } : w)),
  );
}

/* ---------------------------------------------------------------- hooks --- */

export function useShiftWindows(): ShiftWindow[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function getShiftWindows(): ShiftWindow[] {
  hydrate();
  return windows;
}

/** The window whose hours contain `ts`, preferring cash-bearing lanes. */
export function detectWindow(list: ShiftWindow[], ts: number = Date.now()): ShiftWindow | undefined {
  const hit = list.filter((w) => windowContainsTs(w, ts));
  return hit.find((w) => w.cashBearing) ?? hit[0];
}
