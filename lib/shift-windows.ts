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
   * Whether this window is currently switched on for assignment.
   * `undefined` (the seed/default) means on. The Shifts tab card On/Off
   * switch and the employee-dialog shift chips both read and write this
   * single flag, so the "which shift is open for this employee" decision is
   * the same state the Shift tab reads — two-way by construction.
   */
  enabled?: boolean;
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
function canonicalIdFor(kind: string, _startMin: number): string | undefined {
  if (kind === 'morning') return 'sw-morning';
  if (kind === 'night') return 'sw-night';
  if (kind === 'evening') return 'sw-evening';
  if (kind === 'custom' || kind === 'own') return 'sw-own';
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
 * register and the staff weekly roster.
 * Exactly 4 default shifts: Morning, Evening, Night, Own Shift.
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
    id: 'sw-evening',
    kind: 'evening',
    name: 'Evening',
    startMin: 17 * 60,  // 17:00
    endMin:   1 * 60,   // 01:00 (crosses midnight)
    colorTag: 'amber',
    cashBearing: true,
    managerMode: 'dedicated',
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
  },
  {
    id: 'sw-own',
    kind: 'custom',
    name: 'Own Shift',
    startMin: 9 * 60,   // 09:00
    endMin:   17 * 60,  // 17:00
    colorTag: 'emerald',
    cashBearing: true,
    managerMode: 'global',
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
      // The staff store now saves { v, data }; this key predates that, so accept
      // either shape rather than silently losing a venue's retuned templates.
      const parsed = JSON.parse(raw);
      const legacyTemplates: ShiftTemplate[] = Array.isArray(parsed) ? parsed : parsed?.data ?? [];
      for (const t of legacyTemplates) {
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

const VALID_WINDOW_IDS = new Set(['sw-morning', 'sw-evening', 'sw-night', 'sw-own']);

/**
 * The dummy approvers this store used to name (Majid, Kamran, Raja) are gone, but
 * a browser that already saved `pos:shift-windows` still points its dedicated
 * manager at those ids — and stored values win over the seed here. Rewrite them
 * onto the default staff that replaced them so the Shifts card names a real
 * employee again.
 */
function healManagerIds(list: ShiftWindow[]): ShiftWindow[] {
  // Clear hardcoded legacy manager IDs — managers should be configured
  // by the user in the admin panel, not baked into defaults.
  const LEGACY_IDS = new Set(['s-admin', 's-manager', 's1', 's2', 's3']);
  return list.map((w) => {
    const managerId = w.managerId && LEGACY_IDS.has(w.managerId) ? undefined : w.managerId;
    // A dedicated lane with nobody named can never find an approver for a
    // cashier session ("No eligible manager found" at the gate) — fall back
    // to global, where any active manager/admin can authorise. Naming a
    // dedicated manager in Admin re-enables dedicated mode as-is.
    const managerMode = w.managerMode === 'dedicated' && !managerId ? 'global' : w.managerMode;
    return managerId === w.managerId && managerMode === w.managerMode ? w : { ...w, managerId, managerMode };
  });
}

let hydrated = false;
function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ShiftWindow[];
      const healed = canonicalizeIds(parsed) ?? parsed;
      // Filter out removed shifts (e.g. sw-afternoon or ad-hoc custom shifts) and preserve valid ones
      const valid = healed.filter((w) => VALID_WINDOW_IDS.has(w.id));
      const map = new Map(valid.map((w) => [w.id, w]));
      // Ensure all 4 default shifts exist in the canonical order
      windows = healManagerIds(
        DEFAULT_SHIFT_WINDOWS.map((def) => {
          const existing = map.get(def.id);
          return existing ? { ...def, ...existing, id: def.id, name: def.name } : def;
        }),
      );
      window.localStorage.setItem(STORE_KEY, JSON.stringify(windows));
    } else {
      windows = healManagerIds(DEFAULT_SHIFT_WINDOWS);
      window.localStorage.setItem(STORE_KEY, JSON.stringify(windows));
    }
  } catch {
    /* ignore */
  }

  // Keep the cashier terminal and the admin editor in step across tabs.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE_KEY || !e.newValue) return;
    try {
      const parsed = JSON.parse(e.newValue) as ShiftWindow[];
      const valid = parsed.filter((w) => VALID_WINDOW_IDS.has(w.id));
      const map = new Map(valid.map((w) => [w.id, w]));
      windows = healManagerIds(
        DEFAULT_SHIFT_WINDOWS.map((def) => {
          const existing = map.get(def.id);
          return existing ? { ...def, ...existing, id: def.id, name: def.name } : def;
        }),
      );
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

/** Switch a shift window on (`true`) or off (`false`) for assignment.
 * `undefined` (the seed state) counts as on. The Shifts tab card On/Off switch
 * and the employee-dialog shift chips both call this, so the "is this shift
 * open for the employee" decision is the same flag the Shift tab reads. */
export function setShiftWindowEnabled(id: string, enabled: boolean | undefined) {
  setShiftWindows((prev) =>
    prev.map((w) => (w.id === id ? { ...w, enabled } : w)),
  );
}

/** Current on/off state of a shift window. `undefined` = on (seed/default). */
export function getShiftWindowEnabled(id: string): boolean {
  hydrate();
  const w = windows.find((w) => w.id === id);
  return w?.enabled !== false;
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
