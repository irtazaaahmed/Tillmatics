/**
 * Delivery zones and their fees — the ONE table here that is legitimately
 * configuration: a seller decides which areas they serve, what an address
 * keyword looks like, and what a drop into that zone costs the customer.
 * Nothing is seeded; a venue that has never configured a zone has zero zones.
 *
 * What is NOT configuration: usage. Zone order counts, fees actually collected
 * and coverage are computed live from real POS delivery tickets — a ticket
 * belongs to a zone when its stored `deliveryAddress` contains one of the
 * zone's keywords (longest keyword wins). An order never stores a zone id, so
 * this text match is the only honest link that exists, and "outside zones" is
 * shown as a real bucket rather than dropped.
 *
 * `base` is the kitchen's coordinates, set once by the owner. It is config, not
 * data: the live-map screen refuses to render a map until it exists, because
 * every existing map component in this app centres on hardcoded demo coordinates
 * (40.7128, -74.006), which is exactly the fabrication this store prevents.
 *
 * Follows the house store shape (see lib/haccp-store.ts).
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import type { PosOrder } from '@/lib/pos-store';
import { toPaisa } from '@/lib/expense-claim-store';
import { normText, deliveryFeePaisa, liveDeliveryTickets } from '@/lib/rider-payout-store';

const KEY = 'rms:delivery-zones';
const MAX_ZONES = 200;

/** The kitchen's real-world spot. Owner-entered; null until they enter it. */
export interface BaseLocation {
  name: string;
  lat: number;
  lng: number;
}

export interface DeliveryZone {
  id: string;
  /** What the zone is called on the phone, e.g. "DHA". Unique. */
  name: string;
  /** Rupees x 100 charged for a drop in this zone. The customer-facing price. */
  feePaisa: number;
  /** Lower-cased address fragments. A ticket lands here when its delivery
   *  address CONTAINS any one of them. At least one — a zone that cannot match
   *  anything is decoration, so it is refused at write time. */
  keywords: string[];
  /** Circle radius in km for the map. Null = "no ring drawn" — never a guessed one. */
  radiusKm: number | null;
  /** Optional custom drawn geofence polygon vertices as [lng, lat] pairs. */
  polygon?: [number, number][] | null;
  active: boolean;
  createdAt: number;
}

interface DeliveryZonesState {
  base: BaseLocation | null;
  zones: DeliveryZone[];
}

const EMPTY: DeliveryZonesState = { base: null, zones: [] };

let state: DeliveryZonesState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): DeliveryZonesState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<DeliveryZonesState>(window.localStorage.getItem(KEY), EMPTY);
    return {
      base: stored?.base && Number.isFinite(stored.base.lat) && Number.isFinite(stored.base.lng) ? stored.base : null,
      zones: Array.isArray(stored?.zones) ? stored.zones : [],
    };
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

function commit(next: DeliveryZonesState) {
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

const cleanKeywords = (list: string[]): string[] =>
  Array.from(new Set(list.map(normText).filter(Boolean)));

const uniqueName = (name: string, zones: DeliveryZone[], exceptId?: string): boolean => {
  const key = normText(name);
  return !zones.some((z) => z.id !== exceptId && normText(z.name) === key);
};

/** Record where the kitchen actually is — the map has no other honest centre. */
export function setBase(input: { name: string; lat: number; lng: number }): WriteResult {
  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Give the kitchen a name, e.g. "Main Kitchen".' };
  if (!Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90) return { ok: false, error: 'Latitude must be between -90 and 90.' };
  if (!Number.isFinite(input.lng) || input.lng < -180 || input.lng > 180) return { ok: false, error: 'Longitude must be between -180 and 180.' };
  commit({ ...state, base: { name, lat: input.lat, lng: input.lng } });
  logActivity('Set the delivery base location', `${name} · ${input.lat.toFixed(5)}, ${input.lng.toFixed(5)}`, {
    module: 'fleet',
    severity: 'info',
  });
  return { ok: true };
}

/** Add a zone. Fee is the price the customer is charged; keywords drive usage. */
export function addZone(input: {
  name: string;
  fee: number;
  keywords: string[];
  radiusKm?: number | null;
  polygon?: [number, number][] | null;
}): { ok: boolean; error?: string; zone?: DeliveryZone } {
  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Name the zone, e.g. "DHA Phase 5".' };
  if (state.zones.length >= MAX_ZONES) return { ok: false, error: `The zone table holds ${MAX_ZONES} zones — remove one before adding another.` };
  if (!uniqueName(name, state.zones)) return { ok: false, error: `A zone called "${name}" already exists — two zones with one name cannot be reported on.` };
  if (!Number.isFinite(input.fee)) return { ok: false, error: 'Enter the zone fee, or 0 for free delivery.' };
  if (input.fee < 0) return { ok: false, error: 'A zone fee cannot be negative.' };
  const keywords = cleanKeywords(input.keywords ?? []);
  if (keywords.length === 0) return { ok: false, error: 'A zone needs at least one address keyword — without it no order can ever land in this zone.' };
  const radiusKm = input.radiusKm ?? null;
  if (radiusKm !== null && (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 100)) {
    return { ok: false, error: 'The map radius must be between 0 and 100 km, or left blank.' };
  }
  const polygon =
    Array.isArray(input.polygon) && input.polygon.length >= 3
      ? input.polygon.filter((pt) => Array.isArray(pt) && pt.length === 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
      : null;
  const zone: DeliveryZone = {
    id: `zone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    feePaisa: toPaisa(input.fee),
    keywords,
    radiusKm,
    ...(polygon && polygon.length >= 3 ? { polygon } : {}),
    active: true,
    createdAt: Date.now(),
  };
  commit({ ...state, zones: [...state.zones, zone] });
  logActivity('Added a delivery zone', `${name} · ${zone.feePaisa} paisa · ${keywords.join(', ')}`, { module: 'fleet', severity: 'info' });
  return { ok: true, zone };
}

export function updateZone(
  id: string,
  patch: { name?: string; fee?: number; keywords?: string[]; radiusKm?: number | null; polygon?: [number, number][] | null },
): WriteResult {
  const found = state.zones.find((z) => z.id === id);
  if (!found) return { ok: false, error: 'Unknown zone.' };
  const name = patch.name !== undefined ? patch.name.trim() : found.name;
  if (!name) return { ok: false, error: 'A zone needs a name.' };
  if (!uniqueName(name, state.zones, id)) return { ok: false, error: `A zone called "${name}" already exists.` };
  if (patch.fee !== undefined && (!Number.isFinite(patch.fee) || patch.fee < 0)) {
    return { ok: false, error: 'A zone fee must be a number 0 or above.' };
  }
  const keywords = patch.keywords !== undefined ? cleanKeywords(patch.keywords) : found.keywords;
  if (keywords.length === 0) return { ok: false, error: 'A zone needs at least one address keyword.' };
  const radiusKm = patch.radiusKm !== undefined ? patch.radiusKm : found.radiusKm;
  if (radiusKm !== null && (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 100)) {
    return { ok: false, error: 'The map radius must be between 0 and 100 km, or left blank.' };
  }
  const polygon = patch.polygon !== undefined ? patch.polygon : found.polygon;
  commit({
    ...state,
    zones: state.zones.map((z) =>
      z.id === id
        ? { ...z, name, feePaisa: patch.fee !== undefined ? toPaisa(patch.fee) : z.feePaisa, keywords, radiusKm, polygon }
        : z,
    ),
  });
  logActivity('Updated a delivery zone', name, { module: 'fleet', severity: 'info' });
  return { ok: true };
}

/** Stop serving a zone without erasing it: its past orders still belong there. */
export function setZoneActive(id: string, active: boolean): WriteResult {
  const found = state.zones.find((z) => z.id === id);
  if (!found) return { ok: false, error: 'Unknown zone.' };
  commit({ ...state, zones: state.zones.map((z) => (z.id === id ? { ...z, active } : z)) });
  logActivity(active ? 'Reactivated a delivery zone' : 'Deactivated a delivery zone', found.name, { module: 'fleet', severity: 'info' });
  return { ok: true };
}

export function removeZone(id: string): WriteResult {
  const found = state.zones.find((z) => z.id === id);
  if (!found) return { ok: false, error: 'Unknown zone.' };
  commit({ ...state, zones: state.zones.filter((z) => z.id !== id) });
  logActivity('Removed a delivery zone', `${found.name} (${found.feePaisa} paisa) — zone usage will re-bucket to outside-zones`, {
    module: 'fleet',
    severity: 'warning',
  });
  return { ok: true };
}

/* ----------------------------- derived, honest ----------------------------- */

/**
 * Which zone a delivery address falls in: longest matching keyword wins, so
 * "gulberg springs" is not stolen by the shorter "gulberg". Inactive zones never
 * claim an order. ponytail: linear scan over zones x keywords; ceiling is the
 * 200-zone cap and one substring test per pair — fine at restaurant scale.
 */
export function matchZone(address: string, zones: DeliveryZone[]): DeliveryZone | null {
  const a = normText(address);
  if (!a) return null;
  let best: DeliveryZone | null = null;
  let bestLen = 0;
  for (const z of zones) {
    if (!z.active) continue;
    for (const k of z.keywords) {
      if (a.includes(k) && k.length > bestLen) {
        best = z;
        bestLen = k.length;
      }
    }
  }
  return best;
}

export interface ZoneUsageRow {
  zone: DeliveryZone;
  count: number;
  /** Sum of the fee the till ACTUALLY charged on this zone's tickets. */
  chargedPaisa: number;
  deliveredCount: number;
}

/**
 * Usage per zone, computed live from POS delivery tickets. `orders` is the full
 * order list; only live (non-cancelled/refunded/reversed) delivery tickets count.
 * matched + outside always foots to the live delivery count — the assertion the
 * check file proves.
 */
export function zoneUsage(orders: PosOrder[], zones: DeliveryZone[]): {
  rows: ZoneUsageRow[];
  outside: { count: number; chargedPaisa: number };
  liveTotal: number;
  liveChargedPaisa: number;
} {
  const live = liveDeliveryTickets(orders);
  const byZone = new Map<string, ZoneUsageRow>();
  for (const z of zones) byZone.set(z.id, { zone: z, count: 0, chargedPaisa: 0, deliveredCount: 0 });
  let outside = { count: 0, chargedPaisa: 0 };
  for (const o of live) {
    const fee = deliveryFeePaisa(o);
    const zone = matchZone(String(o.deliveryAddress ?? ''), zones);
    if (zone) {
      const row = byZone.get(zone.id)!;
      row.count += 1;
      row.chargedPaisa += fee;
      if (typeof o.completedAt === 'number') row.deliveredCount += 1;
    } else {
      outside = { count: outside.count + 1, chargedPaisa: outside.chargedPaisa + fee };
    }
  }
  return {
    rows: zones.map((z) => byZone.get(z.id)!),
    outside,
    liveTotal: live.length,
    liveChargedPaisa: live.reduce((s, o) => s + deliveryFeePaisa(o), 0),
  };
}

/* --------------------------------- exports --------------------------------- */

export const getDeliveryZones = () => state;

export function useDeliveryZones(): DeliveryZonesState {
  return useSyncExternalStore(subscribe, getDeliveryZones, () => EMPTY);
}

export { MAX_ZONES };
