/**
 * The audit trail — one owner, no dependencies on any other store.
 *
 * Every sensitive write in the app records here: staff, security, POS, settings,
 * inventory, catalog, credit and gift cards.
 *
 * It deliberately does NOT live in `lib/staff-store.ts`, where it started: the
 * stores that must record events already sit upstream of staff-store
 * (staff-store → attendance-rule → shift-windows → pos-store), so an import back the
 * other way would close a cycle. This module imports only `staff-storage`, which
 * itself imports nothing.
 *
 * The localStorage key is unchanged (`rms:staff-activity`) so history written before
 * this split survives.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';

export type AuditSeverity = 'critical' | 'warning' | 'success' | 'info';

export type AuditModule =
  | 'staff'
  | 'security'
  | 'pos'
  | 'settings'
  | 'inventory'
  | 'catalog'
  | 'finance'
  | 'crm'
  | 'administration'
  // Front of House — waitlist, floor plan, catering. Read the module list from
  // data, not code: the Audit Log's label map already falls through to the raw
  // key for anything it has never seen, so an unlabelled module name still shows.
  | 'foh'
  // Fleet — rider register, payouts, delivery zones. Same deal as 'foh': the
  // label map falls through to the raw key until the Audit Log learns the name.
  | 'fleet';

export interface ActivityEntry {
  id: string;
  ts: number; // epoch ms
  actorId: string; // staff id who performed the action
  action: string; // short verb-phrase, e.g. "Ran payroll"
  detail: string; // human context, e.g. "August 2026 · 12 staff"
  /**
   * Stored at write time rather than inferred from the action name — an unrecognised
   * action used to fall through to "staff / Info", which made a new kind of event
   * indistinguishable from a routine one. Entries written before this field existed
   * carry neither, and the Audit Log screen falls back to its name maps for those.
   */
  module?: AuditModule;
  severity?: AuditSeverity;
}

const ACTIVITY_KEY = 'rms:staff-activity';
/** Same ceiling the trail has always had — newest 200 entries. */
const CAP = 200;
/** Window in which a repeat of the same write refreshes one entry instead of adding one. */
const COALESCE_MS = 60_000;

let activity: ActivityEntry[] = [];
let actorId = '';
const EMPTY: ActivityEntry[] = [];

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

const read = (): ActivityEntry[] => {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<ActivityEntry[]>(window.localStorage.getItem(ACTIVITY_KEY), EMPTY);
    return Array.isArray(stored) ? stored : EMPTY;
  } catch {
    return EMPTY;
  }
};

if (typeof window !== 'undefined') {
  activity = read();
  window.addEventListener('storage', (e) => {
    if (e.key === ACTIVITY_KEY && e.newValue) {
      activity = read();
      emit();
    }
  });
}

/**
 * Who the next entries belong to. staff-store's `setCurrentUserId` and the session
 * store both call this, so the trail names an actor without this module having to
 * import either store.
 */
export function setAuditActor(id: string) {
  actorId = id;
}

/** Append one audit entry (newest first), trimmed to the last 200. */
export function logActivity(
  action: string,
  detail: string,
  meta?: { module?: AuditModule; severity?: AuditSeverity },
) {
  const now = Date.now();
  const head = activity[0];
  // Consecutive identical writes — every keystroke in a Settings text field, for
  // instance — refresh one entry instead of appending. Without this a single field
  // edit could push real events out of the 200-entry cap.
  if (
    head &&
    head.action === action &&
    head.detail === detail &&
    head.actorId === actorId &&
    now - head.ts < COALESCE_MS
  ) {
    activity = [{ ...head, ts: now }, ...activity.slice(1)];
  } else {
    const entry: ActivityEntry = {
      id: `act-${now}-${Math.random().toString(36).slice(2, 6)}`,
      ts: now,
      actorId,
      action,
      detail,
      ...meta,
    };
    activity = [entry, ...activity].slice(0, CAP);
  }
  try {
    window.localStorage.setItem(ACTIVITY_KEY, wrap(activity));
  } catch {
    /* quota / privacy mode — the entry still lives in this tab's memory */
  }
  emit();
}

export const getActivity = () => activity;

export function useActivity(): ActivityEntry[] {
  return useSyncExternalStore(subscribe, getActivity, () => EMPTY);
}
