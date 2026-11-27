/**
 * Equipment — the kitchen asset and servicing register.
 *
 * An asset is not inventory: a probe thermometer or a walk-in chiller has a
 * serial number, a location, a service interval and a next-due date. This store
 * answers "what needs servicing, and when", never "how many do we have".
 *
 * Nothing is seeded. A venue that has not registered its fryers has an empty
 * register and an honest zero, not a demo week of invented serials. The one
 * real-world fixture here is the category list and the calibration rule: a
 * measuring instrument whose service is overdue invalidates the HACCP readings
 * taken with it (see lib/haccp-store.ts).
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope via
 * staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { daysToExpiry } from '@/lib/batch-expiry';

const KEY = 'rms:equipment';

export type AssetCategory =
  | 'refrigeration'
  | 'cooking'
  | 'hot-holding'
  | 'prep'
  | 'safety'
  | 'measuring';

/** The register's category list — a real-world taxonomy, not invented assets. */
export const ASSET_CATEGORIES: AssetCategory[] = [
  'refrigeration',
  'cooking',
  'hot-holding',
  'prep',
  'safety',
  'measuring',
];

export type AssetStatus = 'operational' | 'faulty' | 'out-of-service' | 'decommissioned';

export interface Asset {
  id: string;
  name: string;
  category: AssetCategory;
  location: string;
  /** Manufacturer's serial — what a warranty claim or calibration certificate cites. */
  serial: string;
  vendor: string;
  /** ISO date (yyyy-mm-dd) the unit was installed, or null if unknown. */
  installedOn: string | null;
  /** Days between services. null = nothing scheduled for this asset. */
  serviceIntervalDays: number | null;
  /** ISO date of the last completed service/calibration, or null if never. */
  lastServicedOn: string | null;
  /** True for measuring instruments — overdue service then means unreliable readings. */
  calibrationRequired: boolean;
  /** HACCP control point ids this physical unit backs (see lib/haccp-store.ts). */
  linkedCcpIds: string[];
  status: AssetStatus;
  notes: string;
}

/** The form-shaped input: dates/interval may still be empty strings upstream. */
export interface AssetDraft {
  name: string;
  category: AssetCategory;
  location: string;
  serial: string;
  vendor?: string;
  installedOn?: string | null;
  serviceIntervalDays?: number | null;
  lastServicedOn?: string | null;
  calibrationRequired?: boolean;
  linkedCcpIds?: string[];
  status?: AssetStatus;
  notes?: string;
}

interface EquipmentState {
  assets: Asset[];
}

const EMPTY: EquipmentState = { assets: [] };

let state: EquipmentState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): EquipmentState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<EquipmentState>(window.localStorage.getItem(KEY), EMPTY);
    return { assets: Array.isArray(stored?.assets) ? stored.assets : [] };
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

function commit(next: EquipmentState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the asset still lives in this tab's memory */
  }
  emit();
}

/** Local-midnight-safe yyyy-mm-dd for a Date. UTC `toISOString` would drift a day. */
function toIsoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function todayIsoDate(now = new Date()): string {
  return toIsoDate(now);
}

/** N calendar days after an ISO date, across month ends and DST safely. */
function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return toIsoDate(new Date(y, m - 1, d + days));
}

/**
 * Next service due, as an ISO date. Anchored on the last service; an asset
 * never serviced falls back to its install date so a new unit still gets a due
 * date. Null when nothing is scheduled.
 */
export function serviceDueDate(asset: Asset): string | null {
  if (asset.serviceIntervalDays === null) return null;
  const anchor = asset.lastServicedOn ?? asset.installedOn;
  if (!anchor) return null;
  return addDays(anchor, asset.serviceIntervalDays);
}

/** Whole days from today until the due date; negative is past due. Reuses batch-expiry's day maths. */
export function daysUntilService(asset: Asset, today = new Date()): number | null {
  const due = serviceDueDate(asset);
  return due ? daysToExpiry(due, today) : null;
}

/** "Due soon" is 30 days — one month's notice for a vendor booking. */
export const DUE_SOON_DAYS = 30;

export type ServiceState = 'overdue' | 'due-soon' | 'ok' | 'unscheduled';

/** Due today counts as due-soon, not overdue: the day has arrived, not passed. */
export function serviceState(asset: Asset, today = new Date()): ServiceState {
  const days = daysUntilService(asset, today);
  if (days === null) return 'unscheduled';
  if (days < 0) return 'overdue';
  if (days <= DUE_SOON_DAYS) return 'due-soon';
  return 'ok';
}

/**
 * The HACCP consequence: a measuring instrument whose calibration is overdue
 * makes every reading it backed suspect. An unscheduled probe is a paperwork
 * gap, not a proven-bad reading, so this stays false there.
 */
export function isProbeCalibrationOverdue(asset: Asset, today = new Date()): boolean {
  if (!asset.calibrationRequired) return false;
  if (asset.status === 'decommissioned') return false;
  return serviceState(asset, today) === 'overdue';
}

/** Human-readable problems with a draft; an empty array means it is registrable. */
export function validateAsset(input: AssetDraft): string[] {
  const problems: string[] = [];
  if (!input.name.trim()) problems.push('Asset name is required.');
  if (input.calibrationRequired && !input.serial.trim()) {
    problems.push('A serial number is required for calibration-tracked instruments — certificates are issued per serial.');
  }
  const interval = input.serviceIntervalDays;
  if (interval !== null && interval !== undefined) {
    if (!Number.isFinite(interval) || interval < 1 || interval > 3650) {
      problems.push('Service interval must be between 1 and 3650 days, or left blank for nothing scheduled.');
    }
  }
  if (input.installedOn && input.lastServicedOn && input.installedOn > input.lastServicedOn) {
    problems.push('Installed date cannot be after the last service date.');
  }
  return problems;
}

export function addAsset(input: AssetDraft): string {
  const asset: Asset = {
    id: `eq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim(),
    category: input.category,
    location: input.location.trim(),
    serial: input.serial.trim(),
    vendor: input.vendor?.trim() ?? '',
    installedOn: input.installedOn || null,
    serviceIntervalDays: input.serviceIntervalDays ?? null,
    lastServicedOn: input.lastServicedOn || null,
    calibrationRequired: input.calibrationRequired ?? false,
    linkedCcpIds: input.linkedCcpIds ?? [],
    status: input.status ?? 'operational',
    notes: input.notes?.trim() ?? '',
  };
  commit({ ...state, assets: [...state.assets, asset] });
  logActivity('Registered an asset', `${asset.name} · ${asset.location}`, { module: 'administration', severity: 'info' });
  return asset.id;
}

export function updateAsset(id: string, patch: Partial<Omit<Asset, 'id'>>): boolean {
  const found = state.assets.find((a) => a.id === id);
  if (!found) return false;
  commit({ ...state, assets: state.assets.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
  logActivity('Updated an asset', found.name, { module: 'administration', severity: 'info' });
  return true;
}

/**
 * Record a completed service/calibration. This is the one write that clears an
 * overdue state: the due date re-anchors on `dateIso` via serviceDueDate.
 */
export function recordService(id: string, dateIso: string, byStaffId: string): boolean {
  const found = state.assets.find((a) => a.id === id);
  if (!found || !dateIso) return false;
  commit({ ...state, assets: state.assets.map((a) => (a.id === id ? { ...a, lastServicedOn: dateIso } : a)) });
  logActivity(
    found.calibrationRequired ? 'Calibrated an instrument' : 'Serviced equipment',
    `${found.name} · ${dateIso}${byStaffId ? ` · by ${byStaffId}` : ''}`,
    { module: 'administration', severity: 'success' },
  );
  return true;
}

export function setAssetStatus(id: string, status: AssetStatus): boolean {
  const found = state.assets.find((a) => a.id === id);
  if (!found) return false;
  commit({ ...state, assets: state.assets.map((a) => (a.id === id ? { ...a, status } : a)) });
  if (status !== 'operational') {
    logActivity('Took an asset out of service', `${found.name} · ${status}`, { module: 'administration', severity: 'warning' });
  } else {
    logActivity('Returned an asset to service', found.name, { module: 'administration', severity: 'info' });
  }
  return true;
}

export const getEquipment = () => state;

export function useEquipment(): EquipmentState {
  return useSyncExternalStore(subscribe, getEquipment, () => EMPTY);
}
