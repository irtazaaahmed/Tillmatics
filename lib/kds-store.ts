'use client';

// Kitchen Display stations, menu-zone assignment and per-station view settings.
//
// Three slices, all shared and live-synced across tabs the way the rest of the
// POS store is, so a wall screen bookmarked at `?station=ST-GRILL` keeps its own
// view and a change made in the admin tab reaches it without a reload.
//
// Stations are deliberately NOT `pos:counters`/`pos:terminals`: those model tills
// with a cashier assignment and a cash drawer, and putting a stove in the till
// list would mix two things that never move together.

import { useSyncExternalStore } from 'react';
import {
  DEFAULT_KDS_VIEW,
  type KdsStation,
  type KdsView,
  type KdsZone,
} from '@/lib/kds-logic';

const STATIONS_KEY = 'pos:kds-stations';
const ZONES_KEY = 'pos:kds-zones';
const VIEWS_KEY = 'pos:kds-view';

/** Marker so the one-time zone seed never clobbers an operator's own split. */
const ZONES_SEED_KEY = 'pos:kds-zones-seeded';

type Updater<T> = T | ((prev: T) => T);
const resolve = <T,>(u: Updater<T>, prev: T): T =>
  typeof u === 'function' ? (u as (p: T) => T)(prev) : u;

/**
 * The catch-all is first and is not editable: any ticket no station claims is
 * still cookable here, so a routing mistake degrades to "someone at the prep line
 * will see it" instead of "this order never reached the kitchen".
 */
const DEFAULT_STATIONS: KdsStation[] = [
  { id: 'ST-PREP', name: 'Prep Line', zones: [], floors: [], system: true },
  { id: 'ST-GRILL', name: 'Grill', zones: ['menu0'], floors: [] },
  { id: 'ST-COLD', name: 'Cold Kitchen', zones: ['menu1'], floors: [] },
];

/**
 * A starting hot-line / cold-assembly split, applied once by category name.
 * A guess on purpose: it makes the zoning visible immediately, and every entry
 * is editable in Settings. Anything not listed stays `unzoned` and shows on the
 * Prep Line, so a wrong guess can never lose an order.
 */
const ZONE_PRESET: Record<string, KdsZone> = {
  'regular pizza': 'menu0',
  'special pizza': 'menu0',
  burger: 'menu0',
  shawarma: 'menu0',
  paratha: 'menu0',
  platter: 'menu0',
  fries: 'menu0',
  pasta: 'menu0',
  appetizer: 'menu1',
  sandwich: 'menu1',
  roll: 'menu1',
};

const EMPTY_STATIONS: KdsStation[] = [];
const EMPTY_ZONES: Record<string, KdsZone> = {};
const EMPTY_VIEWS: Record<string, KdsView> = {};

let stations: KdsStation[] = DEFAULT_STATIONS;
let zoneMap: Record<string, KdsZone> = {};
let views: Record<string, KdsView> = {};
let hydrated = false;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((cb) => cb());

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const rawStations = window.localStorage.getItem(STATIONS_KEY);
    if (rawStations) {
      stations = JSON.parse(rawStations);
    } else {
      window.localStorage.setItem(STATIONS_KEY, JSON.stringify(stations));
    }
    const rawZones = window.localStorage.getItem(ZONES_KEY);
    if (rawZones) zoneMap = JSON.parse(rawZones);
    const rawViews = window.localStorage.getItem(VIEWS_KEY);
    if (rawViews) views = JSON.parse(rawViews);
  } catch {
    /* ignore malformed storage */
  }
  window.addEventListener('storage', (e) => {
    if (!e.newValue) return;
    try {
      if (e.key === STATIONS_KEY) stations = JSON.parse(e.newValue);
      else if (e.key === ZONES_KEY) zoneMap = JSON.parse(e.newValue);
      else if (e.key === VIEWS_KEY) views = JSON.parse(e.newValue);
      else return;
      emit();
    } catch {
      /* ignore */
    }
  });
  emit();
}

function persist(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota / privacy-mode errors */
  }
}

function subscribe(cb: () => void) {
  hydrate();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/* -------------------------------- Stations -------------------------------- */

export function addStation(name: string, zones: KdsZone[] = []): KdsStation {
  let n = stations.length + 1;
  while (stations.some((s) => s.id === `ST-${n}`)) n += 1;
  const station: KdsStation = {
    id: `ST-${n}`,
    name: name.trim() || `Station ${n}`,
    zones,
    floors: [],
  };
  stations = [...stations, station];
  persist(STATIONS_KEY, stations);
  emit();
  return station;
}

/** The catch-all's name is editable; its zones and floors are not. */
export function updateStation(id: string, patch: Partial<Omit<KdsStation, 'id' | 'system'>>) {
  stations = stations.map((s) => {
    if (s.id !== id) return s;
    if (s.system) return { ...s, name: patch.name ?? s.name };
    return { ...s, ...patch };
  });
  persist(STATIONS_KEY, stations);
  emit();
}

export function removeStation(id: string) {
  const target = stations.find((s) => s.id === id);
  if (!target || target.system) return;
  const { [id]: _dropped, ...rest } = views;
  stations = stations.filter((s) => s.id !== id);
  views = rest;
  persist(STATIONS_KEY, stations);
  persist(VIEWS_KEY, views);
  emit();
}

/* ------------------------------ Menu zoning ------------------------------- */

/**
 * Assign every category the venue has to Menu 0 or Menu 1, once, from a preset.
 *
 * Takes the live category list rather than reading the order store, so it maps
 * against the categories actually in use instead of a hardcoded id list — and it
 * refuses to run again once the marker is set, so an operator's own split is
 * never overwritten by an upgrade.
 */
export function ensureZoneSeed(categories: { id: string; name: string }[]) {
  hydrate();
  if (typeof window === 'undefined' || !categories.length) return;
  if (window.localStorage.getItem(ZONES_SEED_KEY)) return;
  window.localStorage.setItem(ZONES_SEED_KEY, '1');
  const next: Record<string, KdsZone> = {};
  for (const c of categories) {
    const zone = ZONE_PRESET[c.name.toLowerCase()];
    if (zone) next[c.id] = zone;
  }
  zoneMap = { ...next, ...zoneMap };
  persist(ZONES_KEY, zoneMap);
  emit();
}

export function setCategoryZone(categoryId: string, zone: KdsZone | null) {
  if (zone === null) {
    const { [categoryId]: _dropped, ...rest } = zoneMap;
    zoneMap = rest;
  } else {
    zoneMap = { ...zoneMap, [categoryId]: zone };
  }
  persist(ZONES_KEY, zoneMap);
  emit();
}

/** Categories with no zone yet. These tickets only ever reach the catch-all. */
export function unzonedCategoryIds(
  categories: { id: string }[],
  map: Record<string, KdsZone> = zoneMap,
): string[] {
  return categories.filter((c) => !map[c.id]).map((c) => c.id);
}

/* ----------------------------- Station views ------------------------------ */

export function getStationView(stationId: string): KdsView {
  hydrate();
  return { ...DEFAULT_KDS_VIEW, ...(views[stationId] ?? {}) };
}

export function setStationView(stationId: string, patch: Partial<KdsView>) {
  views = { ...views, [stationId]: { ...getStationView(stationId), ...patch } };
  persist(VIEWS_KEY, views);
  emit();
}

export function resetStationView(stationId: string) {
  setStationView(stationId, DEFAULT_KDS_VIEW);
}

/* ----------------------------- Station identity --------------------------- */

/**
 * The `?station=` value of the current URL, or null. An unknown id is not created
 * on the fly: a typo in a bookmark should fall back to a real station rather than
 * add a phantom one to the kitchen's settings.
 */
export function readStationIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return new URL(window.location.href).searchParams.get('station');
}

export function resolveStationId(
  fromUrl: string | null,
  list: KdsStation[],
  remembered: string | null,
): string {
  if (fromUrl && list.some((s) => s.id === fromUrl)) return fromUrl;
  if (remembered && list.some((s) => s.id === remembered)) return remembered;
  return list.find((s) => !s.system)?.id ?? list[0]?.id ?? 'ST-PREP';
}

export function kdsStationLink(stationId: string): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.searchParams.set('station', stationId);
  return url.toString();
}

/* --------------------------------- Hooks ---------------------------------- */

export function useKdsStations(): KdsStation[] {
  return useSyncExternalStore(
    subscribe,
    () => {
      hydrate();
      return stations;
    },
    () => EMPTY_STATIONS,
  );
}

export function useKdsZoneMap(): Record<string, KdsZone> {
  return useSyncExternalStore(
    subscribe,
    () => {
      hydrate();
      return zoneMap;
    },
    () => EMPTY_ZONES,
  );
}

export function useKdsViews(): Record<string, KdsView> {
  return useSyncExternalStore(
    subscribe,
    () => {
      hydrate();
      return views;
    },
    () => EMPTY_VIEWS,
  );
}
