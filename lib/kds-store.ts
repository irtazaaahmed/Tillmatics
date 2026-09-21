'use client';

// Kitchen Display screen registry + per-screen view settings.
//
// Two slices, both shared and both live-synced across tabs the same way the rest
// of the POS store is: a kitchen monitor opened on `?screen=KDS-2` reads its own
// settings, and changing them from the config drawer updates that screen (and
// every other tab on the same screen id) without a reload.
//
// The registry is deliberately separate from `pos:counters`/`pos:terminals`:
// those model tills with a cashier assignment and a drawer, and mixing kitchen
// screens into them would put a stove in the till list. Screens only need an id,
// a label and a settings blob.

import { useSyncExternalStore } from 'react';
import { DEFAULT_KDS_CONFIG, type KdsConfig } from '@/lib/kds-logic';

export interface KdsScreen {
  id: string;
  /** Kitchen-facing name, e.g. "Grill" or "Cold Station". */
  label: string;
  createdAt: number;
}

const SCREENS_KEY = 'pos:kds-screens';
const CONFIGS_KEY = 'pos:kds-config';

type Updater<T> = T | ((prev: T) => T);
const resolve = <T,>(u: Updater<T>, prev: T): T =>
  typeof u === 'function' ? (u as (p: T) => T)(prev) : u;

const DEFAULT_SCREENS: KdsScreen[] = [
  { id: 'KDS-1', label: 'Main Kitchen', createdAt: 0 },
];

const EMPTY_SCREENS: KdsScreen[] = [];
const EMPTY_CONFIGS: Record<string, KdsConfig> = {};

let screens: KdsScreen[] = DEFAULT_SCREENS;
let configs: Record<string, KdsConfig> = {};
let hydrated = false;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((cb) => cb());

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const rawScreens = window.localStorage.getItem(SCREENS_KEY);
    if (rawScreens) {
      screens = JSON.parse(rawScreens);
    } else {
      window.localStorage.setItem(SCREENS_KEY, JSON.stringify(screens));
    }
    const rawConfigs = window.localStorage.getItem(CONFIGS_KEY);
    if (rawConfigs) configs = JSON.parse(rawConfigs);
  } catch {
    /* ignore malformed storage */
  }
  // Live cross-tab sync: a screen reconfigured in the admin tab updates the
  // kitchen monitor already showing that screen.
  window.addEventListener('storage', (e) => {
    if (!e.newValue) return;
    try {
      if (e.key === SCREENS_KEY) {
        screens = JSON.parse(e.newValue);
        emit();
      } else if (e.key === CONFIGS_KEY) {
        configs = JSON.parse(e.newValue);
        emit();
      }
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

/* -------------------------------- Screens --------------------------------- */

export function addKdsScreen(label: string): KdsScreen {
  let n = screens.length + 1;
  while (screens.some((s) => s.id === `KDS-${n}`)) n += 1;
  const screen: KdsScreen = { id: `KDS-${n}`, label: label.trim() || `Screen ${n}`, createdAt: Date.now() };
  screens = [...screens, screen];
  persist(SCREENS_KEY, screens);
  emit();
  return screen;
}

export function renameKdsScreen(id: string, label: string) {
  screens = screens.map((s) => (s.id === id ? { ...s, label } : s));
  persist(SCREENS_KEY, screens);
  emit();
}

/** Deleting a screen takes its settings with it so the blob cannot accumulate. */
export function removeKdsScreen(id: string) {
  if (screens.length <= 1) return;
  screens = screens.filter((s) => s.id !== id);
  const { [id]: _dropped, ...rest } = configs;
  configs = rest;
  persist(SCREENS_KEY, screens);
  persist(CONFIGS_KEY, configs);
  emit();
}

/* -------------------------------- Settings -------------------------------- */

/** Settings for one screen, always complete: a partial blob fills from defaults. */
export function getKdsConfig(screenId: string): KdsConfig {
  hydrate();
  return { ...DEFAULT_KDS_CONFIG, ...(configs[screenId] ?? {}) };
}

export function updateKdsConfig(screenId: string, patch: Partial<KdsConfig>) {
  configs = {
    ...configs,
    [screenId]: { ...getKdsConfig(screenId), ...patch },
  };
  persist(CONFIGS_KEY, configs);
  emit();
}

/** Back to the stock view for this screen. */
export function resetKdsConfig(screenId: string) {
  updateKdsConfig(screenId, DEFAULT_KDS_CONFIG);
}

/* ----------------------------- Screen identity ---------------------------- */

/**
 * The screen this browser tab is showing, from `?screen=KDS-2`.
 *
 * Unknown ids fall through to the first registered screen rather than being
 * created on the fly — a typo in a bookmarked URL should not add a phantom
 * station to the kitchen's settings list.
 */
export function resolveScreenId(fromUrl: string | null, list: KdsScreen[]): string {
  if (fromUrl && list.some((s) => s.id === fromUrl)) return fromUrl;
  return list[0]?.id ?? 'KDS-1';
}

/** The `?screen=` value of the current URL, or null. Client-only. */
export function readScreenIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return new URL(window.location.href).searchParams.get('screen');
}

/** Bookmarkable link for a screen, used by the "copy link" button. */
export function kdsScreenLink(screenId: string): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.searchParams.set('screen', screenId);
  return url.toString();
}

/* --------------------------------- Hooks ---------------------------------- */

export function useKdsScreens(): KdsScreen[] {
  return useSyncExternalStore(
    subscribe,
    () => {
      hydrate();
      return screens;
    },
    () => EMPTY_SCREENS,
  );
}

export function useKdsConfigs(): Record<string, KdsConfig> {
  return useSyncExternalStore(
    subscribe,
    () => {
      hydrate();
      return configs;
    },
    () => EMPTY_CONFIGS,
  );
}
