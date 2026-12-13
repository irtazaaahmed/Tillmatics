'use client';

// Logged-in POS session.
//
// Before this store existed, login was three hardcoded role codes and the
// app never knew WHICH person was on the terminal — so a till shift's cashier
// had to be typed as free text and no action could be attributed to a real
// employee.
//
// This store holds the authenticated staff member for the session. It is the
// link between login → cashier identity → open shift → every order, and it
// also pushes the id into `staff-store`'s `currentUserId` so the Staff
// module's permission checks and activity log finally resolve against the
// person actually signed in.

import { useSyncExternalStore } from 'react';
import type { RoleKey, StaffMember } from '@/components/staff/staff-data';
import { fullName } from '@/components/staff/staff-data';
import { setCurrentUserId, getStaffSnapshot } from '@/lib/staff-store';
import { logActivity } from '@/lib/audit-store';
import { setCurrentActor, clearCurrentActor, type InventoryRole } from '@/lib/inventory-permissions';

// What the terminal is allowed to do. Derived from the staff role so we never
// store a second, drift-prone permission field.
export type AccessLevel = 'cashier' | 'manager' | 'admin';

export interface PosSession {
  staffId: string;
  name: string;
  role: RoleKey;
  accessLevel: AccessLevel;
  loginAt: number;
}

const SESSION_KEY = 'pos:session';

/** owner → admin, manager → manager, everyone else → cashier. */
export function accessLevelFor(role: RoleKey): AccessLevel {
  if (role === 'owner') return 'admin';
  if (role === 'manager') return 'manager';
  return 'cashier';
}

/** Managers and owners can authorize drawer actions (open / payout / reconcile). */
export function canApprove(role: RoleKey): boolean {
  return role === 'owner' || role === 'manager';
}

/**
 * Staff role → inventory role, least-privilege: only owner/manager get the
 * full inventory permission set; inventory-adjacent roles get store_keeper;
 * everyone else is a viewer (no restricted inventory actions).
 */
function inventoryRoleFor(role: RoleKey): InventoryRole {
  if (role === 'owner') return 'owner';
  if (role === 'manager') return 'manager';
  if (role === 'stock-manager' || role === 'head-chef' || role === 'sous-chef' || role === 'line-cook') return 'store_keeper';
  return 'viewer';
}

function applyInventoryActor(s: PosSession) {
  setCurrentActor({ user: s.name, role: inventoryRoleFor(s.role) });
}

/** No valid PIN-verified session: the staff identity + inventory actor must
 *  not survive on the strength of `rms:staff-session` alone — this store is
 *  the authority, so a dropped/absent session clears both. */
function clearStaffIdentity() {
  setCurrentUserId('');
  clearCurrentActor();
}

let session: PosSession | null = null;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

let hydrated = false;
function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (raw) {
      // Never trust role/name/accessLevel stored in session JSON: re-derive
      // them from the live staff record for the stored staffId. Unknown or
      // inactive staff = signed out (also drops a tampered session).
      const parsed = JSON.parse(raw) as Partial<PosSession> | null;
      const member = parsed?.staffId
        ? getStaffSnapshot().find((m) => m.id === parsed.staffId)
        : undefined;
      if (member && member.status !== 'inactive' && !member.pinChangeRequired) {
        session = {
          staffId: member.id,
          name: fullName(member),
          role: member.role,
          accessLevel: accessLevelFor(member.role),
          loginAt: typeof parsed?.loginAt === 'number' ? parsed.loginAt : Date.now(),
        };
        applyInventoryActor(session);
        setCurrentUserId(member.id);
      } else {
        // Unknown/inactive staff, or a legacy default PIN still awaiting its
        // forced change: a restored session must never bypass PIN-change.
        session = null;
        persist();
        clearStaffIdentity();
        emit();
      }
    } else {
      clearStaffIdentity();
    }
  } catch {
    /* ignore corrupt session */
    session = null;
    clearStaffIdentity();
  }
}

function persist() {
  if (typeof window === 'undefined') return;
  try {
    if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage full or unavailable */
  }
}

function subscribe(cb: () => void) {
  hydrate();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot(): PosSession | null {
  hydrate();
  return session;
}

/** Server render has no session; keeps `useSyncExternalStore` hydration-safe. */
function getServerSnapshot(): PosSession | null {
  return null;
}

/* --------------------------------- Actions -------------------------------- */

export function signIn(member: StaffMember): PosSession {
  const next: PosSession = {
    staffId: member.id,
    name: fullName(member),
    role: member.role,
    accessLevel: accessLevelFor(member.role),
    loginAt: Date.now(),
  };
  session = next;
  persist();
  // Attribute Staff-module permission checks and audit entries to this person.
  setCurrentUserId(member.id);
  // Same person is the inventory actor (permission + SoD checks).
  applyInventoryActor(next);
  logActivity('login', `${next.name} signed in to the ${next.accessLevel} terminal`);
  emit();
  return next;
}

export function signOut() {
  if (session) logActivity('logout', `${session.name} signed out`);
  session = null;
  persist();
  setCurrentUserId('');
  clearCurrentActor();
  emit();
}

/* ---------------------------------- Hooks --------------------------------- */

export function useSession(): PosSession | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function getSession(): PosSession | null {
  hydrate();
  return session;
}

/**
 * The person to credit for a record being written right now — what a
 * "Requested by" / "Received by" / "Staff" column should show.
 *
 * Resolved through the live roster rather than the session's cached name, so
 * renaming an employee in Staff carries through to the rows they create next.
 * 'System' only appears when no one is signed in (a cleared session): pinning
 * that work on a real employee would be a guess.
 */
export function actorName(): string {
  const s = getSession();
  if (!s) return 'System';
  const member = getStaffSnapshot().find((m) => m.id === s.staffId);
  return member ? fullName(member) : s.name;
}
