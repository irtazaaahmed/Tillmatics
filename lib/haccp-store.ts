/**
 * HACCP — the critical control points a kitchen is legally required to monitor,
 * and the temperature readings logged against them.
 *
 * Points are fixtures (a chiller either holds 0-5°C or it does not); readings are
 * the record. Nothing here invents history: a venue that has never logged a
 * temperature has an empty trail and an honest zero, not a seeded demo week.
 *
 * Follows the house store shape (see lib/audit-store.ts): versioned envelope via
 * staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';

const KEY = 'rms:haccp';

/** The temperature danger zone. Growth of most foodborne pathogens runs 5-63°C. */
export const DANGER_ZONE: [number, number] = [5, 63];

export type CcpKind = 'cold' | 'freezer' | 'hot-holding' | 'cooking' | 'cooling' | 'ambient';

export interface CcpPoint {
  id: string;
  /** What the unit is called on the kitchen floor, e.g. "Walk-in Chiller". */
  name: string;
  /** Where it physically is, so two chillers in different outlets stay distinct. */
  location: string;
  kind: CcpKind;
  unit: '°C';
  /**
   * The safe band. `min` is null for anything that only has a ceiling (freezers,
   * ambient) and `max` is null for anything that only has a floor (hot holding).
   */
  min: number | null;
  max: number | null;
  /** How often the point must be checked; drives the overdue badge. */
  checkEveryHours: number;
  active: boolean;
}

export interface TempReading {
  id: string;
  pointId: string;
  /** Raw value as written on the paper log, in the point's unit. */
  tempC: number;
  /** Epoch ms of the measurement, not of the entry — a back-filled log stays truthful. */
  loggedAt: number;
  /** Staff id of whoever took the reading. */
  byStaffId: string;
  deviation: boolean;
  /**
   * Set the moment a deviation is actioned. A deviation with no corrective action
   * is an open non-conformance, which is the one thing an EHO asks for.
   */
  correctiveAction: string | null;
  note?: string;
}

interface HaccpState {
  points: CcpPoint[];
  readings: TempReading[];
}

/**
 * The control points every commercial kitchen of this type carries. Limits are the
 * widely applied food-safety bands, not a guess at this venue's equipment.
 */
const SEED_POINTS: CcpPoint[] = [
  { id: 'ccp-chiller-1', name: 'Walk-in Chiller', location: 'Main Kitchen', kind: 'cold', unit: '°C', min: 0, max: 5, checkEveryHours: 4, active: true },
  { id: 'ccp-chiller-2', name: 'Prep Fridge', location: 'Line', kind: 'cold', unit: '°C', min: 0, max: 5, checkEveryHours: 4, active: true },
  { id: 'ccp-freezer', name: 'Chest Freezer', location: 'Store Room', kind: 'freezer', unit: '°C', min: null, max: -18, checkEveryHours: 12, active: true },
  { id: 'ccp-hot-counter', name: 'Hot Holding Counter', location: 'Pass', kind: 'hot-holding', unit: '°C', min: 63, max: null, checkEveryHours: 2, active: true },
  { id: 'ccp-bain-marie', name: 'Bain Marie', location: 'Line', kind: 'hot-holding', unit: '°C', min: 63, max: null, checkEveryHours: 2, active: true },
  { id: 'ccp-cooking-core', name: 'Cooking Core Check', location: 'Grill', kind: 'cooking', unit: '°C', min: 75, max: null, checkEveryHours: 6, active: true },
  { id: 'ccp-cooling', name: 'Blast Chiller', location: 'Store Room', kind: 'cooling', unit: '°C', min: null, max: 10, checkEveryHours: 6, active: true },
  { id: 'ccp-ambient', name: 'Dry Store', location: 'Back', kind: 'ambient', unit: '°C', min: null, max: 21, checkEveryHours: 24, active: true },
];

const EMPTY: HaccpState = { points: SEED_POINTS, readings: [] };

let state: HaccpState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): HaccpState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<HaccpState>(window.localStorage.getItem(KEY), EMPTY);
    // Points are seeded, not stored: a venue that has readings but gained a new
    // control point in an update must still see that point.
    const points = Array.isArray(stored?.points) && stored.points.length ? stored.points : SEED_POINTS;
    return { points, readings: Array.isArray(stored?.readings) ? stored.readings : [] };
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

function commit(next: HaccpState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the reading still lives in this tab's memory */
  }
  emit();
}

/** Is a value inside the point's safe band? A point with no bound on one side only checks the other. */
export function isDeviation(point: CcpPoint, tempC: number): boolean {
  if (point.min !== null && tempC < point.min) return true;
  if (point.max !== null && tempC > point.max) return true;
  return false;
}

export function inBandLabel(point: CcpPoint): string {
  if (point.min !== null && point.max !== null) return `${point.min} to ${point.max}${point.unit}`;
  if (point.min !== null) return `≥ ${point.min}${point.unit}`;
  if (point.max !== null) return `≤ ${point.max}${point.unit}`;
  return 'no limit';
}

/** Log a measurement. Deviation is derived here, never passed in by the caller. */
export function logReading(input: {
  pointId: string;
  tempC: number;
  byStaffId: string;
  loggedAt?: number;
  note?: string;
}): { ok: boolean; error?: string; deviation?: boolean } {
  const point = state.points.find((p) => p.id === input.pointId);
  if (!point) return { ok: false, error: 'Unknown control point' };
  if (!Number.isFinite(input.tempC)) return { ok: false, error: 'Enter a temperature' };
  // A probe only ever reads this range; anything outside is a typing slip or a
  // broken thermometer, and recording it would corrupt the trail an EHO reviews.
  if (input.tempC < -40 || input.tempC > 120) return { ok: false, error: 'Reading outside probe range (-40 to 120°C)' };

  const deviation = isDeviation(point, input.tempC);
  const reading: TempReading = {
    id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    pointId: point.id,
    tempC: input.tempC,
    loggedAt: input.loggedAt ?? Date.now(),
    byStaffId: input.byStaffId,
    deviation,
    correctiveAction: null,
    note: input.note,
  };
  commit({ ...state, readings: [reading, ...state.readings].slice(0, 5000) });
  logActivity(
    deviation ? 'Logged a HACCP deviation' : 'Logged a HACCP reading',
    `${point.name} · ${input.tempC}${point.unit}`,
    { module: 'administration', severity: deviation ? 'critical' : 'success' },
  );
  return { ok: true, deviation };
}

/** Close out a deviation. Leaving this null is what keeps it an open non-conformance. */
export function setCorrectiveAction(readingId: string, action: string): boolean {
  const found = state.readings.find((r) => r.id === readingId);
  if (!found) return false;
  const trimmed = action.trim();
  if (!trimmed) return false;
  commit({
    ...state,
    readings: state.readings.map((r) => (r.id === readingId ? { ...r, correctiveAction: trimmed } : r)),
  });
  logActivity('Actioned a HACCP deviation', `${found.pointId} · ${trimmed}`, {
    module: 'administration',
    severity: 'warning',
  });
  return true;
}

export function addPoint(point: Omit<CcpPoint, 'id'>): string {
  const id = `ccp-${Date.now().toString(36)}`;
  commit({ ...state, points: [...state.points, { ...point, id }] });
  logActivity('Added a control point', `${point.name} · ${point.location}`, { module: 'administration', severity: 'info' });
  return id;
}

export function setPointActive(id: string, active: boolean) {
  commit({ ...state, points: state.points.map((p) => (p.id === id ? { ...p, active } : p)) });
}

export const getHaccp = () => state;

/** Newest reading per point, for the board. */
export function latestByPoint(readings: TempReading[]): Map<string, TempReading> {
  const out = new Map<string, TempReading>();
  // readings are stored newest-first, so the first hit per point wins.
  for (const r of readings) if (!out.has(r.pointId)) out.set(r.pointId, r);
  return out;
}

/** A point is overdue when the newest reading is older than its check interval. */
export function isOverdue(point: CcpPoint, latest: TempReading | undefined, now = Date.now()): boolean {
  if (!point.active) return false;
  if (!latest) return true;
  return now - latest.loggedAt > point.checkEveryHours * 3600_000;
}

/** Readings in the last `hours`, newest first. */
export function withinWindow(readings: TempReading[], hours: number, now = Date.now()): TempReading[] {
  const from = now - hours * 3600_000;
  return readings.filter((r) => r.loggedAt >= from);
}

export function useHaccp(): HaccpState {
  return useSyncExternalStore(subscribe, getHaccp, () => EMPTY);
}
