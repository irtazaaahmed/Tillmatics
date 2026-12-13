'use client';

import { createElement, useEffect, useState, type ReactNode } from 'react';
import { ALL_KEYS } from '@/lib/backup-manifest';
import { invalidateUsedBytes } from '@/lib/backup-store';

const TRACKED_KEYS = new Set([...ALL_KEYS, 'admin-integrations-v1', 'pos-kds-settings-v1', 'rms:staff-purged-dummy-v1']);
const pending = new Map<string, { value: string | null }>();
const listeners = new Set<() => void>();
let installed = false;
let ready = false;
let loading: Promise<void> | null = null;
let loadError = '';
let saveError = '';
let failures = 0;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let saving = false;

function notify() { listeners.forEach((listener) => listener()); }
function isTracked(key: string) {
  return TRACKED_KEYS.has(key) || ['pos:', 'rms:', 'bistro_', 'admin-'].some((prefix) => key.startsWith(prefix));
}
function scheduleFlush(delay = 250) {
  if (flushTimer !== null || failures >= 3) return;
  flushTimer = setTimeout(() => { flushTimer = null; void flushPending(); }, delay);
}
function queueChange(key: string, value: string | null) {
  if (!isTracked(key)) return;
  pending.set(key, { value });
  scheduleFlush();
}
async function flushPending() {
  if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
  if (saving || !pending.size || !window.posDesktop?.storageSave) return;
  saving = true;
  const batch = new Map(pending);
  const set: Record<string, string> = {};
  const remove: string[] = [];
  batch.forEach(({ value }, key) => { if (value === null) remove.push(key); else set[key] = value; });
  try {
    const result = await window.posDesktop.storageSave({ set, remove });
    if (!result.ok) throw new Error('The desktop could not save its data file.');
    // A newer edit must survive an older batch finishing.
    batch.forEach((operation, key) => { if (pending.get(key) === operation) pending.delete(key); });
    failures = 0;
    saveError = '';
  } catch {
    failures++;
    saveError = 'The safety copy could not be saved. Keep Tillmatics open, check free disk space and folder permissions, then retry.';
  } finally {
    saving = false;
    notify();
    if (pending.size) scheduleFlush(1000 * Math.max(1, failures));
  }
}
function retrySaving() {
  failures = 0;
  void flushPending();
}
function installMirror() {
  if (installed) return;
  installed = true;
  const proto = window.Storage.prototype;
  const originalSet = proto.setItem;
  const originalRemove = proto.removeItem;
  const originalClear = proto.clear;
  proto.setItem = function (key: string, value: string) {
    originalSet.call(this, key, value);
    if (this === window.localStorage) { invalidateUsedBytes(); queueChange(key, String(value)); }
  };
  proto.removeItem = function (key: string) {
    originalRemove.call(this, key);
    if (this === window.localStorage) { invalidateUsedBytes(); queueChange(key, null); }
  };
  proto.clear = function () {
    const keys = this === window.localStorage ? Object.keys(this).filter(isTracked) : [];
    originalClear.call(this);
    if (this === window.localStorage) { invalidateUsedBytes(); keys.forEach((key) => queueChange(key, null)); }
  };
  window.addEventListener('storage', invalidateUsedBytes);
  window.addEventListener('beforeunload', (event) => {
    if (!pending.size) return;
    void flushPending();
    event.preventDefault();
    event.returnValue = '';
  });
}
async function loadDesktopStorage() {
  if (ready) return;
  if (loading) return loading;
  loadError = '';
  notify();
  loading = Promise.resolve().then(async () => {
    try {
      const bridge = window.posDesktop;
      if (bridge && (!bridge.storageLoad || !bridge.storageSave)) throw new Error('Restart Tillmatics to load the updated desktop storage bridge.');
      if (bridge?.storageLoad) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const disk = await Promise.race([
          bridge.storageLoad(),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The desktop data file did not respond. Restart Tillmatics and retry.')), 15000); }),
        ]).finally(() => clearTimeout(timer));
        if (!disk || typeof disk !== 'object' || Array.isArray(disk) || Object.values(disk).some((value) => typeof value !== 'string')) throw new Error('The desktop data file is invalid. Restore a verified backup before continuing.');
        for (const [key, value] of Object.entries(disk)) {
          if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value);
        }
        installMirror();
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          if (!key || !isTracked(key)) continue;
          const value = window.localStorage.getItem(key);
          if (value !== null && disk[key] !== value) queueChange(key, value);
        }
        invalidateUsedBytes();
        window.dispatchEvent(new Event('storage'));
      }
      ready = true;
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
    } finally {
      loading = null;
      notify();
    }
  });
  return loading;
}

/** Mount data-writing screens only after the durable desktop data has been restored. */
export function DesktopStorageSync({ children }: { children: ReactNode }) {
  const [, update] = useState(0);
  useEffect(() => {
    const listener = () => update((value) => value + 1);
    listeners.add(listener);
    void loadDesktopStorage();
    return () => { listeners.delete(listener); };
  }, []);
  if (!ready) return createElement('div', { role: loadError ? 'alert' : 'status', className: 'flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center' },
    createElement('p', null, loadError ? `Tillmatics could not safely open your saved data. ${loadError}` : 'Opening saved data…'),
    loadError && createElement('button', { type: 'button', className: 'rounded-lg border px-4 py-2', onClick: () => { void loadDesktopStorage(); } }, 'Retry opening data'));
  return createElement('div', { className: 'contents' },
    saveError && createElement('div', { role: 'alert', className: 'sticky top-0 z-[9999] flex flex-wrap items-center justify-between gap-4 bg-red-50 p-4 text-sm text-red-950 shadow-md' },
      createElement('p', null, saveError),
      createElement('button', { type: 'button', className: 'shrink-0 rounded-lg border border-red-300 px-4 py-2', onClick: retrySaving }, 'Retry saving')),
    children);
}
