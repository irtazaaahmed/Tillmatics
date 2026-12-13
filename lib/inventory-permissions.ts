'use client';

// Inventory / procurement permissions model (spec §22).
//
// A tiny, framework-agnostic authorization layer used by the inventory store to
// gate every RESTRICTED procurement action. It is intentionally decoupled from
// the store: this module NEVER imports `inventory-store`, so the dependency is
// one-way (store → permissions) and there is no import cycle.
//
// Two things are modelled here:
//   1. A fixed set of named permissions and the roles that hold them.
//   2. Separation of duties (SoD) — when enabled, the person who received a
//      GRN may not also approve their own restricted over-receipt or correction.
//
// The "current actor" (who is performing an action) lives in a small external
// store consumed via `useSyncExternalStore`, exactly like the inventory store,
// so a role switch in the UI instantly re-gates every screen.

import { useSyncExternalStore } from 'react';

/* -------------------------------- Permissions ----------------------------- */

/** The exact restricted actions from spec §22, one permission each. */
export type InventoryPermission =
  | 'create_purchase_order'
  | 'approve_purchase_order'
  | 'receive_goods'
  | 'approve_over_receipt'
  | 'correct_grn'
  | 'edit_batch_metadata'
  | 'adjust_stock'
  | 'cancel_po_balance'
  | 'return_to_supplier'
  | 'view_audit_history';

export const ALL_PERMISSIONS: InventoryPermission[] = [
  'create_purchase_order',
  'approve_purchase_order',
  'receive_goods',
  'approve_over_receipt',
  'correct_grn',
  'edit_batch_metadata',
  'adjust_stock',
  'cancel_po_balance',
  'return_to_supplier',
  'view_audit_history',
];

/** Human-readable labels for the permission chips in the UI. */
export const PERMISSION_LABEL: Record<InventoryPermission, string> = {
  create_purchase_order: 'Create purchase order',
  approve_purchase_order: 'Approve purchase order',
  receive_goods: 'Receive goods',
  approve_over_receipt: 'Approve over-receipt',
  correct_grn: 'Correct GRN',
  edit_batch_metadata: 'Edit batch metadata',
  adjust_stock: 'Adjust stock',
  cancel_po_balance: 'Cancel PO balance',
  return_to_supplier: 'Return to supplier',
  view_audit_history: 'View audit history',
};

/* ---------------------------------- Roles --------------------------------- */

export type InventoryRole =
  | 'owner'
  | 'manager'
  | 'buyer'
  | 'store_keeper'
  | 'viewer';

export const ROLE_LABEL: Record<InventoryRole, string> = {
  owner: 'Owner',
  manager: 'Manager',
  buyer: 'Buyer / Purchaser',
  store_keeper: 'Store Keeper',
  viewer: 'Viewer',
};

/**
 * Role → permission map. The split is deliberately built to make separation of
 * duties meaningful: a `buyer` raises and approves orders but cannot receive;
 * a `store_keeper` receives but can neither approve over-receipts nor cancel PO
 * balances. The `owner` holds everything; the `viewer` can only read audit.
 */
export const ROLE_PERMISSIONS: Record<InventoryRole, InventoryPermission[]> = {
  owner: [...ALL_PERMISSIONS],
  manager: [
    'create_purchase_order',
    'approve_purchase_order',
    'receive_goods',
    'approve_over_receipt',
    'correct_grn',
    'edit_batch_metadata',
    'adjust_stock',
    'cancel_po_balance',
    'return_to_supplier',
    'view_audit_history',
  ],
  buyer: [
    'create_purchase_order',
    'approve_purchase_order',
    'cancel_po_balance',
    'view_audit_history',
  ],
  store_keeper: [
    'receive_goods',
    'correct_grn',
    'edit_batch_metadata',
    'return_to_supplier',
    'view_audit_history',
  ],
  viewer: ['view_audit_history'],
};

/** Does a role statically hold a permission? */
export function roleCan(role: InventoryRole, perm: InventoryPermission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(perm) ?? false;
}

/* ------------------------------- Current actor ---------------------------- */

export interface Actor {
  /** Display name, matched against `receivedBy` / `createdBy` for SoD checks. */
  user: string;
  role: InventoryRole;
}

interface PermissionState {
  actor: Actor;
  /** When true, a GRN's receiver may not approve their own over-receipt/correction. */
  separationOfDuties: boolean;
}

// No fallback actor: until the signed-in user is wired in via setCurrentActor
// (session-store signIn), the actor is an empty viewer who holds no restricted
// permission. Separation of duties is ON by default.
const NO_ACTOR: Actor = { user: '', role: 'viewer' };
let state: PermissionState = {
  actor: NO_ACTOR,
  separationOfDuties: true,
};

const listeners = new Set<() => void>();

function emit() {
  state = { ...state };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCurrentActor(): Actor {
  return state.actor;
}

export function setCurrentActor(actor: Actor) {
  state = { ...state, actor };
  emit();
}

/** Clear the signed-in actor (logout). Back to the empty viewer: no permissions. */
export function clearCurrentActor() {
  state = { ...state, actor: NO_ACTOR };
  emit();
}

export function isSeparationOfDutiesEnabled(): boolean {
  return state.separationOfDuties;
}

export function setSeparationOfDuties(enabled: boolean) {
  state = { ...state, separationOfDuties: enabled };
  emit();
}

/* -------------------------------- Authorize ------------------------------- */

export interface AuthResult {
  ok: boolean;
  reason?: string;
  actor: Actor;
}

/** Does the CURRENT actor hold `perm`? */
export function can(perm: InventoryPermission): boolean {
  return roleCan(state.actor.role, perm);
}

/**
 * Gate an action for the current actor. Returns a structured result the store
 * can bubble straight up to the UI as a field-level error (spec §21).
 */
export function authorize(perm: InventoryPermission): AuthResult {
  const actor = state.actor;
  if (!actor.user) {
    return {
      ok: false,
      actor,
      reason: 'No user is signed in. Sign in with a staff PIN to perform this action.',
    };
  }
  if (!roleCan(actor.role, perm)) {
    return {
      ok: false,
      actor,
      reason: `${ROLE_LABEL[actor.role]} "${actor.user}" lacks the "${PERMISSION_LABEL[perm]}" permission.`,
    };
  }
  return { ok: true, actor };
}

/**
 * Separation-of-duties gate for approvals/corrections. On top of the permission
 * check, when SoD is enabled the acting user may NOT be the same person who
 * originated the record they are now approving/correcting (spec §22).
 */
export function authorizeSeparation(
  perm: InventoryPermission,
  originatingUser: string | null | undefined,
): AuthResult {
  const base = authorize(perm);
  if (!base.ok) return base;
  if (
    state.separationOfDuties &&
    originatingUser != null &&
    originatingUser === state.actor.user
  ) {
    return {
      ok: false,
      actor: state.actor,
      reason: `Separation of duties: "${state.actor.user}" received these goods and cannot also approve/correct them. Another authorized user must sign off.`,
    };
  }
  return base;
}

/* ---------------------------------- Hooks --------------------------------- */

export function useCurrentActor(): Actor {
  return useSyncExternalStore(subscribe, () => state.actor, () => state.actor);
}

export function useSeparationOfDuties(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => state.separationOfDuties,
    () => state.separationOfDuties,
  );
}

/** Reactive `can` for hiding/disabling controls the actor may not use. */
export function useCan(perm: InventoryPermission): boolean {
  const actor = useCurrentActor();
  return roleCan(actor.role, perm);
}
