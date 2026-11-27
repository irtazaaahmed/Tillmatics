/**
 * The rider register — which real staff members carry deliveries, on what
 * vehicle, and at what per-drop rate.
 *
 * A rider is NOT a second person record. `lib/staff-store.ts` owns the human;
 * a row here is only a link: staffId + delivery configuration. Linking refuses
 * anyone not on the roster, so a payout can always resolve to a named employee
 * and a payroll adjustment. The register starts EMPTY and seeds nothing — a
 * venue with no rider set up sees an honest zero, not a demo fleet.
 *
 * Position data deliberately does NOT live here: nothing in this app receives
 * a GPS feed from a rider's phone, so an "online / last pinged" column would be
 * a fiction. Deliveries, earnings and history are derived live from POS
 * delivery tickets (see lib/rider-payout-store.ts), never stored as counters
 * that could drift from the orders they came from.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, module state, listeners + emit + subscribe, SSR-guarded
 * read, cross-tab `storage` sync, commit in try/catch, useSyncExternalStore,
 * audit on every sensitive write.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { getStaffSnapshot } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
// Same paisa rule the claims register uses (it wraps einvoice's roundMoney), so
// a rate typed here rounds exactly like a claim and an invoice round.
import { toPaisa } from '@/lib/expense-claim-store';

const KEY = 'rms:fleet-riders';

export const VEHICLE_TYPES = ['motorcycle', 'bicycle', 'car', 'van'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const VEHICLE_LABEL: Record<VehicleType, string> = {
  motorcycle: 'Motorcycle',
  bicycle: 'Bicycle',
  car: 'Car',
  van: 'Van',
};

/** Roster roles that mean "this person rides out" — used only to point at the
 *  next real action (an unlinked rider), never to invent one. */
export const DELIVERY_ROLES: readonly string[] = ['rider', 'driver'];

export interface FleetRider {
  /** The staff id. Row identity IS the person — a duplicate link is impossible. */
  staffId: string;
  vehicleType: VehicleType;
  /** Registration plate as written on the vehicle. null = "none recorded". */
  licensePlate: string | null;
  /** Rupees x 100 paid per delivered ticket. 0 means "salary only, no per-drop pay". */
  ratePaisa: number;
  active: boolean;
  addedAt: number;
}

interface FleetRidersState {
  riders: FleetRider[];
}

const EMPTY: FleetRidersState = { riders: [] };

let state: FleetRidersState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): FleetRidersState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<FleetRidersState>(window.localStorage.getItem(KEY), EMPTY);
    return { riders: Array.isArray(stored?.riders) ? stored.riders : [] };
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

function commit(next: FleetRidersState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the row still lives in this tab's memory */
  }
  emit();
}

/* --------------------------------- actions --------------------------------- */

type WriteResult = { ok: true } | { ok: false; error: string };

const isVehicle = (v: string): v is VehicleType =>
  (VEHICLE_TYPES as readonly string[]).includes(v);

/** Shared validation for link and edit — one place, so the two can never disagree. */
function validate(input: { staffId: string; vehicleType: string; rate: number }): string | null {
  if (!getStaffSnapshot().some((s) => s.id === input.staffId)) {
    return 'That person is not on the staff roster — add them under Staff first, then link them here.';
  }
  if (!isVehicle(input.vehicleType)) return 'Pick one of the vehicle types listed.';
  if (!Number.isFinite(input.rate)) return 'Enter a per-delivery rate, or 0 for salary-only riders.';
  if (input.rate < 0) return 'A per-delivery rate cannot be negative.';
  return null;
}

/** Link a roster member as a rider. One row per person, enforced here. */
export function linkRider(input: {
  staffId: string;
  vehicleType: string;
  licensePlate?: string;
  rate: number;
}): { ok: boolean; error?: string; rider?: FleetRider } {
  const error = validate(input);
  if (error) return { ok: false, error };
  if (state.riders.some((r) => r.staffId === input.staffId)) {
    return { ok: false, error: 'This person is already in the rider register — edit their row instead of linking them twice.' };
  }
  const rider: FleetRider = {
    staffId: input.staffId,
    vehicleType: input.vehicleType as VehicleType,
    licensePlate: (input.licensePlate ?? '').trim() || null,
    ratePaisa: toPaisa(input.rate),
    active: true,
    addedAt: Date.now(),
  };
  commit({ ...state, riders: [...state.riders, rider] });
  const name = rosterName(rider.staffId);
  logActivity('Linked a rider', `${name} · ${VEHICLE_LABEL[rider.vehicleType]} · ${rider.ratePaisa} paisa per delivery`, {
    module: 'fleet',
    severity: 'info',
  });
  return { ok: true, rider };
}

/** Edit an existing link. The staffId never changes — the row IS that person. */
export function updateRider(
  staffId: string,
  patch: { vehicleType: string; licensePlate?: string; rate: number },
): WriteResult {
  const found = state.riders.find((r) => r.staffId === staffId);
  if (!found) return { ok: false, error: 'Unknown rider.' };
  const error = validate({ staffId, vehicleType: patch.vehicleType, rate: patch.rate });
  if (error) return { ok: false, error };
  commit({
    ...state,
    riders: state.riders.map((r) =>
      r.staffId === staffId
        ? {
            ...r,
            vehicleType: patch.vehicleType as VehicleType,
            licensePlate: (patch.licensePlate ?? '').trim() || null,
            ratePaisa: toPaisa(patch.rate),
          }
        : r,
    ),
  });
  logActivity('Updated a rider', `${rosterName(staffId)} · ${VEHICLE_LABEL[patch.vehicleType as VehicleType]}`, {
    module: 'fleet',
    severity: 'info',
  });
  return { ok: true };
}

/** Park a rider without deleting the link — no new deliveries accrue to them. */
export function setRiderActive(staffId: string, active: boolean): WriteResult {
  const found = state.riders.find((r) => r.staffId === staffId);
  if (!found) return { ok: false, error: 'Unknown rider.' };
  commit({ ...state, riders: state.riders.map((r) => (r.staffId === staffId ? { ...r, active } : r)) });
  logActivity(active ? 'Reactivated a rider' : 'Deactivated a rider', rosterName(staffId), {
    module: 'fleet',
    severity: 'info',
  });
  return { ok: true };
}

/**
 * Unlink a rider. Payout records carry their own staffId, rider name and rate
 * snapshot, so history survives this; only FUTURE tickets stop accruing.
 */
export function unlinkRider(staffId: string): WriteResult {
  const found = state.riders.find((r) => r.staffId === staffId);
  if (!found) return { ok: false, error: 'Unknown rider.' };
  commit({ ...state, riders: state.riders.filter((r) => r.staffId !== staffId) });
  logActivity('Unlinked a rider', `${rosterName(staffId)} — payout history stays on record`, {
    module: 'fleet',
    severity: 'warning',
  });
  return { ok: true };
}

/* --------------------------------- helpers --------------------------------- */

/** Resolve a staff id against the live roster; fall back to the raw id. */
export function rosterName(staffId: string): string {
  const m = getStaffSnapshot().find((s) => s.id === staffId);
  return m ? fullName(m) : staffId;
}

/* --------------------------------- exports --------------------------------- */

export const getFleetRiders = () => state;

export function useFleetRiders(): FleetRidersState {
  return useSyncExternalStore(subscribe, getFleetRiders, () => EMPTY);
}
