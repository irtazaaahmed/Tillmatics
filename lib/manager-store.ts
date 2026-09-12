'use client';

// Manager store — dummy data for the shift open/close authorisation flow.
//
// In a real system manager credentials would be issued by an auth service. Here
// we keep a fixed list of managers with a 4–6 digit PIN each, in sync with the
// `owner` and `manager` roles in the staff roster. The PIN is the same value
// every admin uses in the demo (e.g. "1234"); the open/close dialogs just look
// the manager up by id and compare what was typed against the stored PIN.
//
// The store is intentionally tiny — no audit log, no expiry, no rate limits —
// because this layer only exists so the Shifts tab can demonstrate the
// "Global Manager vs Dedicated Manager" rule from the spec.

import { useSyncExternalStore } from 'react';
import type { RoleKey } from '@/components/staff/staff-data';

export interface ManagerRecord {
  id: string;
  name: string;
  role: RoleKey;
  /** Demo PIN — compared in plain text against the manager-approval prompt. */
  pin: string;
  active: boolean;
}

const STORE_KEY = 'pos:managers';

const DEFAULT_MANAGERS: ManagerRecord[] = [
  // Ids match INITIAL_STAFF in components/staff/staff-data.ts on purpose:
  // `ShiftWindow.managerId` is resolved against BOTH lists (the staff module
  // looks up the employee record, the drawer dialogs look up this one), so a
  // single id space keeps the Employees and Shifts screens wired together.
  // PINs match the main login screen's role codes so the same code a user
  // types at login is also the one they type to authorise a shift open/close.
  { id: 's1', name: 'Majid Ali', role: 'owner', pin: '333333', active: true },
  { id: 's2', name: 'Kamran Javed', role: 'manager', pin: '222222', active: true },
  { id: 's3', name: 'Raja Aleem', role: 'manager', pin: '222222', active: true },
];

let managers: ManagerRecord[] = DEFAULT_MANAGERS;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

let hydrated = false;
function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) managers = JSON.parse(raw) as ManagerRecord[];
    else window.localStorage.setItem(STORE_KEY, JSON.stringify(DEFAULT_MANAGERS));
  } catch {
    /* ignore */
  }
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE_KEY || !e.newValue) return;
    try {
      managers = JSON.parse(e.newValue) as ManagerRecord[];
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
    window.localStorage.setItem(STORE_KEY, JSON.stringify(managers));
  } catch {
    /* ignore */
  }
}

function subscribe(cb: () => void) {
  hydrate();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot(): ManagerRecord[] {
  hydrate();
  return managers;
}
function getServerSnapshot(): ManagerRecord[] {
  return DEFAULT_MANAGERS;
}

export function useManagers(): ManagerRecord[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function getManagerById(id: string | undefined): ManagerRecord | undefined {
  hydrate();
  if (!id) return undefined;
  return managers.find((m) => m.id === id && m.active);
}

/* ---------------------- Authorisation: Global vs Dedicated ------------------ */

/**
 * The result of trying to authorise a shift open/close. The dialog uses
 * `ok` to decide whether to commit, and `reason` to explain why not on
 * failure.
 */
export interface ManagerAuthResult {
  ok: boolean;
  reason?: string;
  managerId?: string;
  managerName?: string;
}

export type ManagerMode = 'global' | 'dedicated';

/**
 * Pick which manager ids are eligible to authorise a given shift, given the
 * shift's `managerMode` and (for dedicated) its `managerId`. The caller hands
 * the resulting set to the UI to populate the approver picker.
 */
export function eligibleManagers(
  mode: ManagerMode | undefined,
  dedicatedManagerId: string | undefined,
): ManagerRecord[] {
  hydrate();
  if (mode === 'dedicated') {
    const m = managers.find((x) => x.id === dedicatedManagerId && x.active);
    return m ? [m] : [];
  }
  // Default (undefined / 'global') — every active manager.
  return managers.filter((m) => m.active);
}

/**
 * Validate a manager id + PIN against a shift's mode.
 *
 *   • dedicated + managerId set → that exact manager must match, with the right
 *     PIN. No other manager will be accepted even if they have the right PIN.
 *   • global  → any active manager can authorise, provided their PIN matches.
 *   • unknown mode → defaults to global.
 *
 * The PIN must be exactly 6 digits (the demo only; production would let the
 * auth service decide length and policy).
 */
export function validateManagerAuth(
  mode: ManagerMode | undefined,
  dedicatedManagerId: string | undefined,
  approverId: string,
  pin: string,
): ManagerAuthResult {
  hydrate();
  if (!approverId) {
    return { ok: false, reason: 'Select an approver.' };
  }
  if (!pin) {
    return { ok: false, reason: 'Enter the 6-digit manager PIN.' };
  }
  if (!/^\d{6}$/.test(pin.trim())) {
    return { ok: false, reason: 'PIN must be exactly 6 digits.' };
  }
  const approver = managers.find((m) => m.id === approverId && m.active);
  if (!approver) {
    return { ok: false, reason: 'Unknown or inactive manager.' };
  }
  if (approver.role !== 'owner' && approver.role !== 'manager') {
    return { ok: false, reason: 'Only an owner or manager can authorise this.' };
  }
  if (approver.pin !== pin.trim()) {
    return { ok: false, reason: 'Incorrect PIN.' };
  }
  if (mode === 'dedicated') {
    if (!dedicatedManagerId) {
      return { ok: false, reason: 'Shift has Dedicated mode but no manager assigned.' };
    }
    if (approver.id !== dedicatedManagerId) {
      return {
        ok: false,
        reason: 'This shift is restricted to its dedicated manager. Pick the assigned approver.',
      };
    }
  }
  return { ok: true, managerId: approver.id, managerName: approver.name };
}
