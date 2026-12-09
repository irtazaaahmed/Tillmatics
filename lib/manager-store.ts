'use client';

// Manager store — the identities allowed to authorise a shift open/close.
//
// Approvers are not a second list of people: they are a live view over the staff
// roster — every `owner` and `manager` employee, projected onto the shape the
// approval dialogs read. Same ids, names and PINs as the Employees tab shows, at
// the moment the PIN is checked, so updating a password in Staff and saving it
// changes what the shift prompt accepts. This replaced a hand-maintained copy
// persisted under `pos:managers`, which went stale silently and could not be
// edited anywhere.
//
// In a real system these credentials would come from an auth service; the PIN is
// still compared in plain text here, and this layer has no audit log, no expiry
// and no rate limits by design.

import {
  fullName,
  type RoleKey,
  type StaffMember,
} from '@/components/staff/staff-data';
import { getStaffSnapshot, useStaff } from '@/lib/staff-store';
import { hasConfiguredPin, verifyPin } from '@/lib/pin-security';

export interface ManagerRecord {
  id: string;
  name: string;
  role: RoleKey;
  /** The staff record's saved POS PIN, compared live against the approval prompt. */
  pin: string;
  active: boolean;
}

/** Only an owner or manager may authorise a drawer (`validateManagerAuth` enforces it). */
const APPROVER_ROLES: RoleKey[] = ['owner', 'manager'];

function toManagerRecord(s: StaffMember): ManagerRecord {
  return {
    id: s.id,
    name: fullName(s),
    role: s.role,
    pin: s.pin ?? '',
    active: s.status !== 'inactive',
  };
}

// Cached on the roster reference the staff store hands out, which only changes
// on a real edit — so React consumers get a stable array between saves.
let cache: { src: StaffMember[]; out: ManagerRecord[] } | null = null;

function approversFrom(src: StaffMember[]): ManagerRecord[] {
  if (!cache || cache.src !== src) {
    cache = {
      src,
      out: src.filter((s) => APPROVER_ROLES.includes(s.role)).map(toManagerRecord),
    };
  }
  return cache.out;
}

/** Live approvers, for callers outside React (the check at submit time). */
export function approverList(): ManagerRecord[] {
  return approversFrom(getStaffSnapshot());
}

export function useManagers(): ManagerRecord[] {
  return approversFrom(useStaff());
}

/**
 * Authenticate a bare PIN from a prompt that has no approver picker (stock
 * counts, stock transfers): it passes only if an *active* owner or manager has
 * that exact PIN saved on their staff record right now. Because the roster is
 * read at call time, changing a password in Staff takes effect on the next
 * keystroke — no restart, no cached copy.
 */
export function verifyApproverPin(pin: string): ManagerRecord | undefined {
  if (!/^\d{6}$/.test(pin)) return undefined;
  return approverList().find((m) => m.active && verifyPin(pin, m.pin));
}

export function getManagerById(id: string | undefined): ManagerRecord | undefined {
  if (!id) return undefined;
  return approverList().find((m) => m.id === id && m.active);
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
  if (mode === 'dedicated') {
    const m = approverList().find((x) => x.id === dedicatedManagerId && x.active);
    return m ? [m] : [];
  }
  // Default (undefined / 'global') — every active manager.
  return approverList().filter((m) => m.active);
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
  if (!approverId) {
    return { ok: false, reason: 'Select an approver.' };
  }
  if (!pin) {
    return { ok: false, reason: 'Enter the 6-digit manager PIN.' };
  }
  if (!/^\d{6}$/.test(pin.trim())) {
    return { ok: false, reason: 'PIN must be exactly 6 digits.' };
  }
  const approver = approverList().find((m) => m.id === approverId && m.active);
  if (!approver) {
    return { ok: false, reason: 'Unknown or inactive manager.' };
  }
  if (approver.role !== 'owner' && approver.role !== 'manager') {
    return { ok: false, reason: 'Only an owner or manager can authorise this.' };
  }
  if (!hasConfiguredPin(approver.pin)) {
    return { ok: false, reason: 'This approver has no PIN. Save a 6-digit password for them in Staff first.' };
  }
  if (!verifyPin(pin.trim(), approver.pin)) {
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
