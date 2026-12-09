'use client';

/**
 * Durable desktop storage bridge.
 *
 * Keeps synchronous `localStorage` reads intact for all 151 `useSyncExternalStore`
 * subscribers while mirroring every POS/ERP key to Electron's atomic disk store
 * (`pos-erp-storage.json` in `app.getPath('userData')`) via debounced batched IPC.
 * On boot, any keys saved on disk that are missing from `localStorage` are restored
 * automatically.
 */

import { useEffect } from 'react';
import { ALL_KEYS } from '@/lib/backup-manifest';
import { invalidateUsedBytes } from '@/lib/backup-store';

const EXTRA_KEYS = ['admin-integrations-v1', 'pos-kds-settings-v1', 'rms:staff-purged-dummy-v1'];
const TRACKED_KEYS = new Set<string>([...ALL_KEYS, ...EXTRA_KEYS]);

let installed = false;
const pendingSet = new Map<string, string>();
const pendingRemove = new Set<string>();
let flushTimer: number | null = null;

function isTracked(key: string): boolean {
  return (
    TRACKED_KEYS.has(key) ||
    key.startsWith('pos:') ||
    key.startsWith('rms:') ||
    key.startsWith('bistro_') ||
    key.startsWith('admin-')
  );
}

function flushPending() {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  const bridge = window.posDesktop;
  if (!bridge?.storageSave) return;
  if (pendingSet.size === 0 && pendingRemove.size === 0) return;

  const setObj: Record<string, string> = {};
  pendingSet.forEach((v, k) => {
    setObj[k] = v;
  });
  const removeArr = Array.from(pendingRemove);
  pendingSet.clear();
  pendingRemove.clear();

  void bridge.storageSave({ set: setObj, remove: removeArr }).catch(() => {
    /* keep localStorage copy intact if disk write fails */
  });
}

function scheduleFlush() {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(flushPending, 250);
}

export function DesktopStorageSync() {
  useEffect(() => {
    if (typeof window === 'undefined' || installed) return;
    installed = true;

    const proto = window.Storage?.prototype;
    if (proto) {
      const origSet = proto.setItem;
      const origRemove = proto.removeItem;
      const origClear = proto.clear;

      proto.setItem = function patchedSetItem(key: string, value: string) {
        origSet.call(this, key, value);
        if (this === window.localStorage) {
          invalidateUsedBytes();
          if (window.posDesktop?.storageSave && isTracked(key)) {
            pendingRemove.delete(key);
            pendingSet.set(key, String(value));
            scheduleFlush();
          }
        }
      };

      proto.removeItem = function patchedRemoveItem(key: string) {
        origRemove.call(this, key);
        if (this === window.localStorage) {
          invalidateUsedBytes();
          if (window.posDesktop?.storageSave && isTracked(key)) {
            pendingSet.delete(key);
            pendingRemove.add(key);
            scheduleFlush();
          }
        }
      };

      proto.clear = function patchedClear() {
        origClear.call(this);
        if (this === window.localStorage) {
          invalidateUsedBytes();
        }
      };
    }

    const onStorage = () => invalidateUsedBytes();
    window.addEventListener('storage', onStorage);
    window.addEventListener('beforeunload', flushPending);

    const bridge = window.posDesktop;
    const storageLoad = bridge?.storageLoad;
    const storageSave = bridge?.storageSave;
    if (storageLoad && storageSave) {
      void storageLoad()
        .then((disk) => {
          if (!disk || typeof disk !== 'object') return;
          let restored = 0;
          for (const [k, v] of Object.entries(disk)) {
            if (typeof v === 'string' && window.localStorage.getItem(k) === null) {
              window.localStorage.setItem(k, v);
              restored++;
            }
          }
          // Seed disk from any pre-existing localStorage keys not yet persisted.
          const toSeed: Record<string, string> = {};
          for (let i = 0; i < window.localStorage.length; i++) {
            const k = window.localStorage.key(i);
            if (!k || !isTracked(k) || Object.prototype.hasOwnProperty.call(disk, k)) continue;
            const v = window.localStorage.getItem(k);
            if (v !== null) toSeed[k] = v;
          }
          if (Object.keys(toSeed).length > 0) {
            void storageSave({ set: toSeed }).catch(() => {});
          }
          if (restored > 0) {
            invalidateUsedBytes();
            window.dispatchEvent(new Event('storage'));
          }
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('beforeunload', flushPending);
    };
  }, []);

  return null;
}
