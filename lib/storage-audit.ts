/**
 * What this device actually holds — the measurement layer behind
 * components/admin/offline-sync-screen.tsx.
 *
 * This app has no backend, so there is nothing to sync with and no server to ask.
 * The honest version of a "sync status" screen is a storage audit: which keys are on
 * this device, how big each one is, how many records it holds, and which of them
 * another tab on the same machine would notice change.
 *
 * Every function here is pure and takes its data as an argument, so the screen can be
 * tested with a synthetic list and so importing this module in Node (or during SSR)
 * touches nothing. Same reason lib/storage-figures.ts exists.
 *
 * Byte maths deliberately matches `usedBytes()` in lib/backup-store.ts —
 * `(key.length + value.length) * 2`, because localStorage holds UTF-16 code units.
 * That is the same number the Backup screen's capacity gauge shows, so the two
 * screens cannot disagree.
 */

import { KEY_INDEX } from '@/lib/backup-manifest';

export interface StorageEntry {
  key: string;
  value: string;
}

/** Same formula as backup-store's usedBytes, applied to one entry. */
export const entryBytes = (entry: Pick<StorageEntry, 'key' | 'value'>): number =>
  (entry.key.length + (entry.value ?? '').length) * 2;

/** Read every key off a Storage-shaped object. Keeps the screen free of loops. */
export function snapshot(store: { length: number; key(i: number): string | null; getItem(k: string): string | null }): StorageEntry[] {
  const out: StorageEntry[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (key === null) continue;
    out.push({ key, value: store.getItem(key) ?? '' });
  }
  return out;
}

export type ValueShape = 'envelope' | 'bare-json' | 'not-json' | 'empty';

/**
 * How a value is stored. The envelope (`{"v":1,"data":…}`, see lib/staff-storage.ts)
 * is the house shape; a bare JSON blob is the older style (the CRM does it); a value
 * that is not JSON at all is something else writing to the same device.
 */
export function valueShape(value: string): ValueShape {
  if (!value) return 'empty';
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return 'not-json';
  }
  if (parsed && typeof parsed === 'object' && 'v' in parsed && 'data' in parsed) return 'envelope';
  return typeof parsed === 'object' && parsed !== null ? 'bare-json' : 'not-json';
}

export interface PayloadInfo {
  /** Σ of the rows in every list the value holds; a lone settings document is 1 record. */
  rows: number;
  /** How many lists (arrays) the value holds, after unwrapping the envelope. */
  lists: number;
  /** True when the value is a settings object rather than a record set. */
  settings: boolean;
}

/**
 * Unwrap the house envelope, then count the lists inside it.
 *
 * The floor matches `countRecords()` in lib/backup-manifest.ts — the house convention,
 * per file, not per row: a value that holds no list at all is a settings document, and
 * one document is one record. A settings blob must never read as empty. The remaining
 * difference is deliberate: an *opened but empty* register (`{ coupons: [] }`) holds a
 * list with nothing in it, and here that reads as 0 rows, not the 1 a per-file backup
 * listing would count — a fresh register is empty, and saying so is the point.
 */
export function payloadInfo(value: string): PayloadInfo {
  if (!value) return { rows: 0, lists: 0, settings: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return { rows: 0, lists: 0, settings: false };
  }
  const inner = parsed && typeof parsed === 'object' && 'v' in parsed && 'data' in parsed
    ? (parsed as { data: unknown }).data
    : parsed;
  if (Array.isArray(inner)) return { rows: inner.length, lists: 1, settings: false };
  if (inner && typeof inner === 'object') {
    const lists = Object.values(inner as Record<string, unknown>).filter(Array.isArray);
    if (lists.length === 0) return { rows: 1, lists: 0, settings: true };
    const rows = lists.reduce((sum, list) => sum + (list as unknown[]).length, 0);
    return { rows, lists: lists.length, settings: false };
  }
  return { rows: 0, lists: 0, settings: false };
}

/** The rows a value actually holds — the number the totals are built from. */
export const rowsIn = (value: string): number => payloadInfo(value).rows;

export interface KeyAudit extends StorageEntry {
  bytes: number;
  rows: number;
  shape: ValueShape;
  /** Whether Backup knows about this key at all. */
  registered: boolean;
  label: string;
  volatile: boolean;
  sensitive: boolean;
}

export function auditEntry(entry: StorageEntry): KeyAudit {
  const def = KEY_INDEX[entry.key];
  return {
    ...entry,
    bytes: entryBytes(entry),
    rows: rowsIn(entry.value),
    shape: valueShape(entry.value),
    registered: Boolean(def),
    label: def?.label ?? 'Not listed in the Backup manifest',
    volatile: def?.volatile ?? false,
    sensitive: def?.sensitive ?? false,
  };
}

export interface StorageFootprint {
  entries: number;
  bytes: number;
  /** Σ of the registered keys' bytes — the part a backup would actually carry. */
  registeredBytes: number;
  /** Keys present on the device that the Backup manifest never mentions. */
  unregistered: KeyAudit[];
  /** Manifest keys with nothing stored yet — empty on purpose, not lost. */
  untouched: string[];
  largest: KeyAudit | null;
  byShape: Record<ValueShape, number>;
  rows: number;
}

/**
 * One pass over the device, and every number on the screen comes out of it. The
 * partition assertions (unregistered + registered = entries) are what the check proves.
 */
export function footprint(entries: StorageEntry[]): StorageFootprint {
  const audited = entries.map(auditEntry);
  const byShape: Record<ValueShape, number> = { envelope: 0, 'bare-json': 0, 'not-json': 0, empty: 0 };
  let bytes = 0;
  let registeredBytes = 0;
  let rows = 0;
  let largest: KeyAudit | null = null;
  const unregistered: KeyAudit[] = [];
  for (const a of audited) {
    bytes += a.bytes;
    rows += a.rows;
    byShape[a.shape] += 1;
    if (a.registered) registeredBytes += a.bytes;
    else unregistered.push(a);
    if (!largest || a.bytes > largest.bytes) largest = a;
  }
  const present = new Set(audited.map((a) => a.key));
  return {
    entries: audited.length,
    bytes,
    registeredBytes,
    unregistered,
    untouched: Object.keys(KEY_INDEX).filter((k) => !present.has(k)),
    largest,
    byShape,
    rows,
  };
}

/** Manifest keys that have something on this device, biggest first. */
export function filledRegisteredKeys(entries: StorageEntry[]): KeyAudit[] {
  return entries
    .map(auditEntry)
    .filter((a) => a.registered && a.value !== '')
    .sort((a, b) => b.bytes - a.bytes);
}

/**
 * Keys this device holds that another tab would NOT see change.
 *
 * ponytail: this is a claim about the CODE, not about the data: a store only reloads
 * on the `storage` event if its module registers a listener. Derived on 2026-11-27 by
 * listing every lib module that calls setItem and checking it for
 * addEventListener('storage'). It has to be re-checked by hand when a store changes —
 * nothing here can detect a listener at runtime.
 */
export const TAB_LOCAL_KEYS: { key: string; note: string }[] = [
  { key: 'bistro_crm_state_v1', note: 'The CRM store has no storage listener: a second tab keeps showing the customers it loaded until it is reloaded.' },
  { key: 'pos:session', note: 'Sign-in state is per tab on purpose — two tabs can be two different staff.' },
  { key: 'pos:kds-prefs', note: 'Kitchen display preferences are read at mount; edits apply on the next load.' },
  { key: 'pos:notification-prefs', note: 'Alert sound and queue settings are read at mount; edits apply on the next load.' },
];

/** Which of the listed tab-local keys are actually on this device. */
export function tabLocalPresent(entries: StorageEntry[]): { key: string; note: string; bytes: number; rows: number }[] {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  return TAB_LOCAL_KEYS.filter((t) => byKey.has(t.key)).map((t) => {
    const entry = byKey.get(t.key) as StorageEntry;
    return { ...t, bytes: entryBytes(entry), rows: rowsIn(entry.value) };
  });
}

/**
 * Whether a key holds no records yet. A settings blob is NOT empty — it holds the
 * owner's preferences, just no rows — and a value that will not parse is not empty
 * either, it is unreadable. The screen has to tell those three apart.
 */
export function isEmptyPayload(entry: StorageEntry): boolean {
  if (entry.value === '') return true;
  const info = payloadInfo(entry.value);
  return !info.settings && info.rows === 0 && entryValueIsJson(entry.value);
}

const entryValueIsJson = (value: string): boolean => {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
};
