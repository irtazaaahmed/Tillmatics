/**
 * Backup destinations — the one place that knows *where* a snapshot goes.
 *
 * A destination is `id / label / available / write / list / read / remove`. The screen
 * only talks to that shape, so a future backend adds a server destination by implementing
 * these five methods and nothing in the UI changes. There is no backend today, and the
 * cloud entries below are deliberately present-but-unavailable rather than absent, so the
 * page can say why they are greyed out instead of leaving it unsaid.
 *
 * IndexedDB, not localStorage, holds the automatic snapshots: putting a backup in the
 * same store it is meant to protect would be a backup in name only.
 */

import type { BackupFile } from '@/lib/backup-core';

type BackupFileHandle = FileSystemFileHandle & {
  getLastModified?: () => Promise<string>;
};

type BackupDirectoryHandle = Omit<FileSystemDirectoryHandle, 'getFileHandle'> & {
  queryPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState>;
  requestPermission: (options: { mode: 'readwrite' }) => Promise<PermissionState>;
  getFileHandle: (name: string, options?: FileSystemGetFileOptions) => Promise<BackupFileHandle>;
  values: () => AsyncIterableIterator<BackupFileHandle | FileSystemDirectoryHandle>;
};

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options: { id: string; mode: 'readwrite' }) => Promise<BackupDirectoryHandle>;
};

export interface DestinationEntry {
  ref: string;
  name: string;
  bytes: number;
  createdAt: string;
}

export interface BackupDestination {
  id: string;
  label: string;
  /** Shown next to the destination so the limit is visible before, not after, a failure. */
  note: string;
  available(): Promise<boolean>;
  write(file: BackupFile, name: string): Promise<DestinationEntry>;
  list(): Promise<DestinationEntry[]>;
  read(ref: string): Promise<BackupFile | null>;
  remove(ref: string): Promise<void>;
}

/* ------------------------------ localStorage ------------------------------- */

/** The `Store` port backed by localStorage, plus the quota figures the health scan needs. */
export function localStorageStore(): {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
} {
  return {
    get: (k) => window.localStorage.getItem(k),
    set: (k, v) => window.localStorage.setItem(k, v),
    remove: (k) => window.localStorage.removeItem(k),
    keys: () => Object.keys(window.localStorage),
  };
}

let cachedUsedBytesValue: number | null = null;
let cachedUsedBytesLength = -1;
let usedBytesTrackerActive = false;

export function invalidateUsedBytes(): void {
  usedBytesTrackerActive = true;
  cachedUsedBytesValue = null;
}

export function usedBytes(): number {
  const len = window.localStorage.length;
  if (usedBytesTrackerActive && cachedUsedBytesValue !== null && cachedUsedBytesLength === len) {
    return cachedUsedBytesValue;
  }
  let total = 0;
  for (let i = 0; i < len; i += 1) {
    const key = window.localStorage.key(i);
    if (key === null) continue;
    total += (key.length + (window.localStorage.getItem(key) ?? '').length) * 2;
  }
  if (usedBytesTrackerActive) {
    cachedUsedBytesValue = total;
    cachedUsedBytesLength = len;
  }
  return total;
}

/**
 * There is no API that returns the quota. 5 MB per origin is the long-standing Chrome
 * figure; the number is only used to warn before a write fails, and a failure is caught
 * and rolled back regardless.
 */
export const QUOTA_ESTIMATE_BYTES = 5 * 1024 * 1024;

/* -------------------------------- IndexedDB -------------------------------- */

const DB_NAME = 'pos-erp-backup';
const SNAPSHOTS = 'snapshots';
const META = 'meta';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOTS)) db.createObjectStore(SNAPSHOTS, { keyPath: 'ref' });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(store, mode);
        const request = run(transaction.objectStore(store));
        request.onsuccess = () => resolve(request.result as T);
        request.onerror = () => reject(request.error);
        transaction.oncomplete = () => db.close();
      }),
  );
}

interface StoredSnapshot {
  ref: string;
  name: string;
  createdAt: string;
  bytes: number;
  file: BackupFile;
}

const sizeOf = (file: BackupFile): number => {
  try {
    return new Blob([JSON.stringify(file)]).size;
  } catch {
    return 0;
  }
};

/** Snapshots held inside the browser but outside localStorage — survives a storage clear
 *  of the app's own keys, which is the whole point. */
export function browserSnapshots(): BackupDestination {
  return {
    id: 'browser',
    label: 'Browser snapshots (IndexedDB)',
    note: 'On this device only. Not a copy — if the machine is lost, these go with it.',
    async available() {
      try {
        await openDb();
        return true;
      } catch {
        return false;
      }
    },
    async write(file, name) {
      const ref = file.manifest.id;
      const record: StoredSnapshot = { ref, name, createdAt: file.manifest.createdAt, bytes: sizeOf(file), file };
      await tx<void>(SNAPSHOTS, 'readwrite', (s) => s.put(record));
      return { ref, name, bytes: record.bytes, createdAt: record.createdAt };
    },
    async list() {
      const all = await tx<StoredSnapshot[]>(SNAPSHOTS, 'readonly', (s) => s.getAll());
      return all
        .map((r) => ({ ref: r.ref, name: r.name, bytes: r.bytes, createdAt: r.createdAt }))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    },
    async read(ref) {
      const found = await tx<StoredSnapshot | undefined>(SNAPSHOTS, 'readonly', (s) => s.get(ref));
      return found?.file ?? null;
    },
    async remove(ref) {
      await tx<void>(SNAPSHOTS, 'readwrite', (s) => s.delete(ref));
    },
  };
}

/* ----------------------------- Folder (FSA) ------------------------------- */

/**
 * The File System Access API: pick a folder once (a USB drive, or a OneDrive/Dropbox
 * synced folder) and every snapshot becomes a real file off the browser. The directory
 * handle itself is kept in IndexedDB, which is the only place a handle can survive a
 * reload. Permission is re-requested on use, because the browser revokes it.
 */
export function localFolder(): BackupDestination {
  const HANDLE_ID = 'folder-handle';

  const remember = async (handle: unknown) => tx<void>(META, 'readwrite', (s) => s.put({ id: HANDLE_ID, handle }));
  const recall = async (): Promise<BackupDirectoryHandle | null> => {
    try {
      return (await tx<{ handle?: BackupDirectoryHandle } | undefined>(META, 'readonly', (s) => s.get(HANDLE_ID)))?.handle ?? null;
    } catch {
      return null;
    }
  };

  return {
    id: 'folder',
    label: 'Local folder (USB or synced drive)',
    note: 'A real off-browser copy. Needs Chrome or Edge, and permission is re-asked after a reload.',
    async available() {
      return typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
    },
    async write(file, name) {
      const handle = await recall();
      if (!handle) throw new Error('No folder chosen yet.');
      if (handle.queryPermission) {
        const state = await handle.queryPermission({ mode: 'readwrite' });
        if (state !== 'granted') await handle.requestPermission({ mode: 'readwrite' });
      }
      const writable = await (await handle.getFileHandle(name, { create: true })).createWritable();
      const text = JSON.stringify(file, null, 2);
      await writable.write(text);
      await writable.close();
      return { ref: name, name, bytes: new Blob([text]).size, createdAt: file.manifest.createdAt };
    },
    async list() {
      const handle = await recall();
      if (!handle) return [];
      const out: DestinationEntry[] = [];
      for await (const entry of handle.values()) {
        if (entry.kind !== 'file' || !/\.json(\.enc)?$/i.test(entry.name)) continue;
        out.push({ ref: entry.name, name: entry.name, bytes: 0, createdAt: (await entry.getLastModified?.()) ?? '' });
      }
      return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    },
    async read(ref) {
      const handle = await recall();
      if (!handle) return null;
      const file = await handle.getFileHandle(ref);
      const f = await file.getFile();
      return JSON.parse(await f.text()) as BackupFile;
    },
    async remove(ref) {
      const handle = await recall();
      if (handle) await handle.removeEntry(ref);
    },
  };
}

/** Called by the Schedule tab's "Choose folder" button. */
export async function pickFolder(): Promise<{ ok: boolean; error?: string; name?: string }> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (typeof picker !== 'function') return { ok: false, error: 'This browser has no folder access. Use Chrome or Edge.' };
  try {
    const handle = await picker({ id: 'pos-erp-backup', mode: 'readwrite' });
    await browserSnapshots(); // ensures the DB exists before the handle is stored
    await new Promise<void>((resolve, reject) => {
      const db = indexedDB.open(DB_NAME, 1);
      db.onupgradeneeded = () => {
        if (!db.result.objectStoreNames.contains(META)) db.result.createObjectStore(META, { keyPath: 'id' });
      };
      db.onsuccess = () => {
        const t = db.result.transaction(META, 'readwrite');
        t.objectStore(META).put({ id: 'folder-handle', handle });
        t.oncomplete = () => {
          db.result.close();
          resolve();
        };
        t.onerror = () => {
          db.result.close();
          reject(t.error);
        };
      };
      db.onerror = () => reject(db.error);
    });
    return { ok: true, name: handle.name };
  } catch (err) {
    if ((err as DOMException)?.name === 'AbortError') return { ok: false, error: 'No folder chosen.' };
    return { ok: false, error: 'The folder could not be remembered.' };
  }
}

/* ------------------------------- Download ---------------------------------- */

/** The browser's own save dialog. Honest about what it cannot do: it has no list. */
export function downloadDestination(): BackupDestination {
  return {
    id: 'download',
    label: 'Download to this computer',
    note: 'Goes to your Downloads folder. The browser cannot list or re-read what it has already saved.',
    async available() {
      return true;
    },
    async write(file, name) {
      const text = JSON.stringify(file, null, 2);
      const bytes = new Blob([text]).size;
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      return { ref: name, name, bytes, createdAt: file.manifest.createdAt };
    },
    async list() {
      return [];
    },
    async read() {
      return null;
    },
    async remove() {
      /* nothing to remove — the file belongs to the user's disk now */
    },
  };
}

/* --------------------------- Server-only entries --------------------------- */

/**
 * Present but unavailable, so the page can name the missing piece instead of hiding it.
 * Implementing one of these against a real backend is five methods and no UI change.
 */
export function requiresServer(id: string, label: string): BackupDestination {
  return {
    id,
    label,
    note: 'Requires a server. This app has no backend, so nothing is sent anywhere.',
    async available() {
      return false;
    },
    async write() {
      throw new Error(`${label} needs a backend.`);
    },
    async list() {
      return [];
    },
    async read() {
      return null;
    },
    async remove() {
      /* nothing stored */
    },
  };
}

export const SERVER_DESTINATIONS = [
  requiresServer('cloud', 'Cloud storage (S3 / R2)'),
  requiresServer('sftp', 'SFTP / FTP'),
  requiresServer('share', 'Network share'),
];
