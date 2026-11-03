'use client';

/**
 * Administration → Backup & Disaster Recovery.
 *
 * Every rule lives in `lib/backup-core.ts` (pure, injectable) and every side effect in
 * `lib/backup-store.ts` (destinations). This file only decides what to show and in what
 * order, which is what makes the dangerous parts testable without a browser.
 *
 * Three limits are stated in the interface rather than hidden in a tooltip, because each
 * one is a way a restaurant could lose data believing it was safe:
 *   • scheduled snapshots only run while this tab is open — a closed browser has no clock;
 *   • anything stored in this browser is not an off-device copy;
 *   • localStorage can be cleared by the owner, by Chrome, or by the OS at any time.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowBigUp,
  CalendarClock,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileSearch,
  FolderOpen,
  HardDrive,
  History,
  Lock,
  Pin,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StatCard } from '@/components/reports/report-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { GroupHeader } from '@/components/admin/settings-screen';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { printScreenNode } from '@/components/cashier/direct-printer';
import { downloadCsv } from '@/lib/csv-export';
import { logActivity } from '@/lib/audit-store';
import { canApprove, getSession, useSession } from '@/lib/session-store';
import { getStaffSnapshot } from '@/lib/staff-store';
import { BOARD_WINDOW_MS, lastTouchedAt } from '@/lib/kds-settings';
import { ALL_KEYS, KEY_INDEX, MODULES, type ModuleChild } from '@/lib/backup-manifest';
import {
  PRESETS,
  applyStaged,
  backupFileName,
  buildBackup,
  changedAgainstDigests,
  createWebCrypto,
  diffStates,
  digestsFor,
  mergeChain,
  planRestore,
  pruneRetention,
  resolveBase,
  rpoStatus,
  scanHealth,
  validateBackup,
  type BackupFile,
  type BaseRef,
  type PresetId,
  type Store,
} from '@/lib/backup-core';
import {
  QUOTA_ESTIMATE_BYTES,
  SERVER_DESTINATIONS,
  browserSnapshots,
  downloadDestination,
  localFolder,
  localStorageStore,
  pickFolder,
  usedBytes,
  type BackupDestination,
  type DestinationEntry,
} from '@/lib/backup-store';

/* ------------------------------- Local types ------------------------------- */

const POLICY_KEY = 'pos-backup-policy';
const RECORDS_KEY = 'pos-backup-records';

interface HistoryRow {
  id: string;
  createdAt: string;
  type: 'full' | 'diff';
  baseId?: string;
  destination: string;
  ref: string;
  name: string;
  bytes: number;
  keys: number;
  records: number;
  encrypted: boolean;
  verified: boolean;
  verifiedAt?: string;
  actor?: string;
  label?: string;
  modules: string[];
  pinned?: boolean;
  excluded?: string[];
  terminal?: string;
}

interface Policy {
  enabled: boolean;
  everyHours: number;
  atShiftClose: boolean;
  endOfDay: boolean;
  beforeRiskyActions: boolean;
  destination: string;
  passphraseHint: string;
  keepLast: number;
  dailyForDays: number;
  weeklyForWeeks: number;
  rpoTargetMinutes: number;
  excludeSensitive: boolean;
  lastRunAt?: string;
  nextRunAt?: string;
}

const DEFAULT_POLICY: Policy = {
  enabled: false,
  everyHours: 6,
  atShiftClose: false,
  endOfDay: true,
  beforeRiskyActions: true,
  destination: 'browser',
  passphraseHint: '',
  keepLast: 14,
  dailyForDays: 7,
  weeklyForWeeks: 4,
  rpoTargetMinutes: 240,
  excludeSensitive: false,
};


const DESTINATIONS: BackupDestination[] = [downloadDestination(), browserSnapshots(), localFolder(), ...SERVER_DESTINATIONS];

/** One input skin for every text control on this page. */
const fieldCls =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-[12px] text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-gray-400';

const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);
const formatCount = (n: number) => n.toLocaleString('en-US');
const shortTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Rows a stored value holds — the same rule the manifest check asserts. */
function countRows(raw: string): number {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return 0;
  }
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') {
    let total = 0;
    for (const inner of Object.values(value)) if (Array.isArray(inner)) total += inner.length;
    return total || 1;
  }
  return value === null || value === undefined ? 0 : 1;
}

/* --------------------------------- Screen ---------------------------------- */

export default function BackupTab() {
  const session = useSession();
  const store = useMemo(() => localStorageStore() as Store, []);
  const crypto = useMemo(() => createWebCrypto(globalThis.crypto.subtle), []);

  const [selected, setSelected] = useState<Record<string, boolean>>(() => Object.fromEntries(ALL_KEYS.map((k) => [k, true])));
  const [backupType, setBackupType] = useState<'full' | 'diff'>('full');
  const [preset, setPreset] = useState<PresetId>('full');
  const [excludeSensitive, setExcludeSensitive] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [policy, setPolicy] = useState<Policy>(DEFAULT_POLICY);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyType, setHistoryType] = useState('all');
  const [storeQuery, setStoreQuery] = useState('');
  const [storeModule, setStoreModule] = useState('all');
  const [folderName, setFolderName] = useState<string | null>(null);
  const runbookRef = useRef<HTMLDivElement>(null);

  // Restore state
  const [candidate, setCandidate] = useState<{ file: BackupFile; source: string } | null>(null);
  const [candidateProblems, setCandidateProblems] = useState<string[]>([]);
  const [restoreKeys, setRestoreKeys] = useState<Record<string, boolean>>({});
  const [restoreMode, setRestoreMode] = useState<'replace' | 'fill-empty'>('replace');
  const [pinInput, setPinInput] = useState('');
  const [phraseInput, setPhraseInput] = useState('');
  const [integrity, setIntegrity] = useState<string[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    try {
      const rows = JSON.parse(window.localStorage.getItem(RECORDS_KEY) ?? '[]');
      setHistory(Array.isArray(rows) ? rows : []);
    } catch {
      setHistory([]);
    }
    try {
      const raw = window.localStorage.getItem(POLICY_KEY);
      if (raw) setPolicy({ ...DEFAULT_POLICY, ...JSON.parse(raw) });
    } catch {
      /* a corrupt policy falls back to the defaults rather than blocking the page */
    }
  }, []);

  useEffect(() => {
    load();
    localFolder()
      .available()
      .then(async (ok) => {
        if (!ok) return;
        const entries = await localFolder().list().catch(() => []);
        if (entries.length) setFolderName(entries[0].name.split('.json')[0] ?? null);
      });
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const say = (text: string, tone: 'ok' | 'bad' = 'ok') => setToast({ text, tone });

  const persistHistory = (rows: HistoryRow[]) => {
    setHistory(rows);
    try {
      window.localStorage.setItem(RECORDS_KEY, JSON.stringify(rows));
    } catch {
      say('The history list is full — the snapshot itself was still written.', 'bad');
    }
  };

  const persistPolicy = (next: Policy) => {
    setPolicy(next);
    try {
      window.localStorage.setItem(POLICY_KEY, JSON.stringify(next));
    } catch {
      say('The policy could not be saved.', 'bad');
    }
  };

  /* ------------------------------- Selection ------------------------------- */

  const sensitiveKeys = useMemo(() => ALL_KEYS.filter((k) => KEY_INDEX[k]?.sensitive), []);

  const chosenKeys = useMemo(() => {
    const pick = PRESETS[preset];
    return ALL_KEYS.filter((k) => selected[k] && pick(k) && !(excludeSensitive && sensitiveKeys.includes(k)));
  }, [selected, preset, excludeSensitive, sensitiveKeys]);

  const chosenTotals = useMemo(() => {
    let records = 0;
    let bytes = 0;
    for (const k of chosenKeys) {
      const raw = store.get(k);
      if (raw === null) continue;
      records += countRows(raw);
      bytes += (k.length + raw.length) * 2;
    }
    return { records, bytes };
  }, [chosenKeys, store]);

  const moduleOf = (key: string) => MODULES.find((m) => m.children.some((c) => (c.keys ?? []).includes(key)))?.label ?? 'Other';

  /* -------------------------------- Backup --------------------------------- */

  const lastFull = useMemo(() => history.find((h) => h.type === 'full'), [history]);

  const runBackup = async (opts?: { silent?: boolean; kind?: 'full' | 'diff'; destinationId?: string; passphraseOverride?: string }) => {
    const kind = opts?.kind ?? backupType;
    const destination = DESTINATIONS.find((d) => d.id === (opts?.destinationId ?? policy.destination)) ?? browserSnapshots();
    const keys = opts?.silent ? ALL_KEYS.filter((k) => !policy.excludeSensitive || !sensitiveKeys.includes(k)) : chosenKeys;
    if (keys.length === 0) {
      if (!opts?.silent) say('Nothing selected — pick at least one store.', 'bad');
      return null;
    }
    if (!(await destination.available())) {
      if (!opts?.silent) say(`${destination.label} is not available on this browser.`, 'bad');
      return null;
    }

    setBusy(true);
    try {
      const createdAt = new Date().toISOString();
      const currentDigests = await digestsFor(
        Object.fromEntries(keys.map((k) => [k, store.get(k) ?? '']).filter(([, v]) => v !== '')),
        crypto,
      );
      const entries: Record<string, string> = {};
      for (const k of keys) {
        const raw = store.get(k);
        if (raw === null) continue;
        entries[k] = raw;
      }

      // A differential is decided from the base's digests, so an unchanged day writes no file.
      let effectiveType = kind;
      let base = kind === 'diff' ? await baseRef(lastFull?.id) : null;
      if (kind === 'diff' && !base) {
        effectiveType = 'full';
        if (!opts?.silent) say('No previous full backup on this device — taking a full one instead.');
      } else if (kind === 'diff' && base && changedAgainstDigests(base.digests, currentDigests).length === 0) {
        if (!opts?.silent) say('Nothing has changed since the last full backup — no snapshot written.');
        logActivity('Backup skipped', 'Differential found no changed stores', { module: 'administration', severity: 'info' });
        return null;
      }

      const built = await buildBackup({
        keys,
        store,
        crypto,
        type: effectiveType,
        base: base ?? undefined,
        id: `bak-${Date.now()}`,
        createdAt,
        origin: window.location.origin,
        terminal: session?.staffId ? `${session.name}` : 'device',
        branch: folderName ?? undefined,
        label: label || undefined,
        note: note || undefined,
        actor: session?.name,
        passphrase: (opts?.passphraseOverride ?? passphrase) || undefined,
        excluded: excludeSensitive ? sensitiveKeys : [],
        countOf: (_k, raw) => countRows(raw),
      });

      const name = backupFileName({
        branch: session?.name ?? 'device',
        type: built.file.manifest.type,
        createdAt,
        encrypted: built.file.manifest.encrypted,
      });
      const written = await destination.write(built.file, name);

      persistHistory([
        {
          id: built.file.manifest.id,
          createdAt,
          type: built.file.manifest.type,
          baseId: built.file.manifest.baseId,
          destination: destination.id,
          ref: written.ref,
          name,
          bytes: written.bytes,
          keys: built.file.manifest.keyCount,
          records: built.file.manifest.recordCount,
          encrypted: built.file.manifest.encrypted,
          verified: false,
          actor: session?.name,
          label: label || undefined,
          modules: [...new Set(keys.map(moduleOf))],
          excluded: built.file.manifest.excluded,
          terminal: built.file.manifest.terminal,
        },
        ...history,
      ]);
      // The digests live inside the file. Caching them in localStorage would add a key
      // per backup that the manifest does not own — and the health scan would rightly
      // report it as an unmapped store.
      logActivity('Backup created', `${name} · ${built.file.manifest.keyCount} stores · ${built.file.manifest.recordCount} records · ${destination.label}`, {
        module: 'administration',
        severity: 'success',
      });
      if (!opts?.silent) {
        say(`${name} written to ${destination.label}${built.file.manifest.encrypted ? ' (encrypted)' : ''}.`);
        setLabel('');
        setNote('');
      }
      return built.file;
    } catch (err) {
      logActivity('Backup failed', (err as Error)?.message ?? 'unknown error', { module: 'administration', severity: 'critical' });
      if (!opts?.silent) say(`Backup failed — ${(err as Error)?.message ?? 'unknown error'}`, 'bad');
      return null;
    } finally {
      setBusy(false);
    }
  };

  /**
   * The digests of a previous backup, read from the file wherever it went. An encrypted
   * base carries none — its manifest is in the clear — so it returns null and the caller
   * takes a full instead of guessing at what changed.
   */
  async function baseRef(id?: string): Promise<BaseRef | null> {
    if (!id) return null;
    const row = history.find((h) => h.id === id);
    if (!row) return null;
    const destination = DESTINATIONS.find((d) => d.id === row.destination);
    const file = destination ? await destination.read(row.ref).catch(() => null) : null;
    const digests = file?.manifest.digests;
    return digests && Object.keys(digests).length > 0 ? { id, digests } : null;
  }

  /* -------------------------------- Verify --------------------------------- */

  const verify = async (row: HistoryRow, quiet = false) => {
    const destination = DESTINATIONS.find((d) => d.id === row.destination);
    if (!destination) {
      if (!quiet) say('That destination is no longer available.', 'bad');
      return false;
    }
    const file = await destination.read(row.ref).catch(() => null);
    if (!file) {
      logActivity('Verify failed', `${row.name} could not be read from ${row.destination}`, { module: 'administration', severity: 'critical' });
      if (!quiet) say('The file cannot be read back — it may have been moved or deleted.', 'bad');
      return false;
    }
    const result = await validateBackup(file, crypto, quiet ? undefined : passphrase || undefined);
    if (!result.ok && quiet) return false;
    if (!result.ok) {
      logActivity('Verify failed', `${row.name}: ${result.problems.join('; ')}`, { module: 'administration', severity: 'critical' });
      say(`Not verifiable — ${result.problems[0]}`, 'bad');
      return false;
    }
    persistHistory(history.map((h) => (h.id === row.id ? { ...h, verified: true, verifiedAt: new Date().toISOString() } : h)));
    logActivity('Backup verified', `${row.name} · checksum recomputed`, { module: 'administration', severity: 'success' });
    if (!quiet) say(`${row.name} verified — checksum matches its contents.`);
    return true;
  };

  /* ------------------------------- Schedule -------------------------------- */

  useEffect(() => {
    if (!policy.enabled) return;
    const due = policy.nextRunAt ? Date.parse(policy.nextRunAt) <= now : false;
    if (!due) return;
    void (async () => {
      const file = await runBackup({ silent: true, kind: 'full', destinationId: policy.destination, passphraseOverride: policy.passphraseHint || undefined });
      const next = new Date(Date.now() + policy.everyHours * 3_600_000).toISOString();
      persistPolicy({ ...policy, lastRunAt: new Date().toISOString(), nextRunAt: file ? next : new Date(Date.now() + 15 * 60_000).toISOString() });
      if (file) logActivity('Scheduled backup run', `next at ${shortTime(next)}`, { module: 'administration', severity: 'info' });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, policy.enabled, policy.nextRunAt]);

  /* ---------------------------- Banner ▸ Back up now ---------------------------- */

  // The black banner owns the button and this screen owns the run, so the event is the only
  // seam between them. A click while a snapshot is in flight is dropped, not queued.
  useEffect(() => {
    if (!session || !canApprove(session.role)) return;
    const onBackupNow = () => {
      if (busy) return;
      void runBackup({ kind: 'full' });
    };
    window.addEventListener('pos:backup-now', onBackupNow);
    return () => window.removeEventListener('pos:backup-now', onBackupNow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, session]);

  const prune = () => {
    const result = pruneRetention(history, { keepLast: policy.keepLast, dailyForDays: policy.dailyForDays, weeklyForWeeks: policy.weeklyForWeeks });
    if (result.remove.length === 0) {
      say('Nothing is due for pruning.');
      return;
    }
    for (const id of result.remove) {
      const row = history.find((h) => h.id === id);
      if (row?.destination === 'browser') void browserSnapshots().remove(row.ref).catch(() => undefined);
    }
    persistHistory(history.filter((h) => !result.remove.includes(h.id)));
    logActivity('Retention prune', `${result.remove.length} snapshot(s) pruned, ${result.keep.length} kept`, { module: 'administration', severity: 'warning' });
    say(`Pruned ${result.remove.length}, kept ${result.keep.length}.`);
  };

  /* -------------------------------- Restore -------------------------------- */

  const acceptFile = async (raw: unknown, source: string) => {
    const result = await validateBackup(raw, crypto, restorePassphrase || undefined);
    setCandidateProblems(result.problems);
    if (!result.ok || !result.file) {
      setCandidate(null);
      logActivity('Restore attempted', `rejected — ${result.problems[0] ?? 'invalid file'}`, { module: 'administration', severity: 'critical' });
      say(result.problems[0] ?? 'That file is not a readable backup.', 'bad');
      return;
    }
    setCandidate({ file: result.file, source });
    setRestoreKeys(Object.fromEntries(Object.keys(result.file.entries).map((k) => [k, true])));
    logActivity('Restore attempted', `${source} passed validation — awaiting confirmation`, { module: 'administration', severity: 'warning' });
  };

  const rowsForRestore = useMemo(() => {
    if (!candidate) return [];
    return diffStates(candidate.file.entries, store, (_k, raw) => countRows(raw));
  }, [candidate, store]);

  const activeOrderCount = useMemo(() => {
    try {
      const orders = JSON.parse(store.get('pos:orders') ?? '[]') as { createdAt: number; completedAt?: number; kitchenStatusChangedAt?: number }[];
      if (!Array.isArray(orders)) return 0;
      const cutoff = Date.now() - BOARD_WINDOW_MS;
      return orders.filter((o) => !o?.completedAt && lastTouchedAt(o) > cutoff).length;
    } catch {
      return 0;
    }
  }, [store]);

  const pinOk = useMemo(() => {
    if (!pinInput) return false;
    const live = getStaffSnapshot();
    return live.some((s) => s.pin === pinInput && canApprove(s.role) && s.status === 'active');
  }, [pinInput]);

  const mayRestore = !!session && canApprove(session.role) && !!candidate && candidateProblems.length === 0 && pinOk && phraseInput.trim().toUpperCase() === 'RESTORE';

  const doRestore = async () => {
    if (!candidate || !mayRestore) return;
    // Always first, whatever the policy says: a restore you cannot undo is not a restore.
    const pre = await runBackup({ silent: true, kind: 'full', destinationId: 'browser' });
    if (!pre) {
      say('The pre-restore snapshot failed, so nothing was applied.', 'bad');
      logActivity('Restore aborted', 'pre-restore snapshot failed', { module: 'administration', severity: 'critical' });
      return;
    }
    const entries = Object.fromEntries(Object.entries(candidate.file.entries).filter(([k]) => restoreKeys[k] && ALL_KEYS.includes(k)));
    const plan = planRestore(entries, store, restoreMode);
    const result = applyStaged(plan, store);
    if (result.rolledBack) {
      logActivity('Restore rolled back', `${result.error} — every key returned to its prior value`, { module: 'administration', severity: 'critical' });
      say(`Restore rolled back — ${result.error}. Nothing was changed.`, 'bad');
      return;
    }
    logActivity('Restore succeeded', `${result.applied.length} stores applied (${restoreMode})`, { module: 'administration', severity: 'critical' });
    const report = scanHealth(store, ALL_KEYS, QUOTA_ESTIMATE_BYTES, usedBytes());
    setIntegrity([
      `${result.applied.length} stores written, ${result.skipped.length} skipped by fill-empty.`,
      `${report.length} data-health finding(s) after the restore.`,
      ...report.slice(0, 5).map((f) => `${f.severity}: ${f.key} — ${f.message}`),
    ]);
    setCandidate(null);
    say('Applied. Reload the page so every screen re-reads its store.');
  };

  /* --------------------------------- Health -------------------------------- */

  const findings = useMemo(
    () => scanHealth(store, ALL_KEYS, QUOTA_ESTIMATE_BYTES, usedBytes()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, now],
  );

  const unmapped = findings.filter((f) => f.message.startsWith('Not in the backup manifest'));

  // One predicate feeds both the table and this count, so the number above the table can
  // never disagree with the rows under it.
  const shownStores = useMemo(
    () =>
      MODULES.reduce(
        (total, group) =>
          total +
          group.children.reduce(
            (n, child) => n + (child.keys ?? []).filter((k) => storeVisible(k, child.label, group.label, preset, storeModule, storeQuery)).length,
            0,
          ),
        0,
      ),
    [preset, storeModule, storeQuery],
  );

  /* -------------------------------- Overview -------------------------------- */

  const lastVerified = useMemo(() => {
    const row = history.filter((h) => h.verified).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    return row ? Date.parse(row.createdAt) : null;
  }, [history]);

  const rpo = rpoStatus({ lastVerifiedAt: lastVerified, now, targetMinutes: policy.rpoTargetMinutes, sizeBytes: history[0]?.bytes ?? 0 });

  const trend = useMemo(() => {
    const byDay = new Map<string, { size: number; ok: number; bad: number }>();
    for (const h of history) {
      const day = h.createdAt.slice(5, 10);
      const row = byDay.get(day) ?? { size: 0, ok: 0, bad: 0 };
      row.size += h.bytes;
      if (h.verified) row.ok += 1;
      else row.bad += 1;
      byDay.set(day, row);
    }
    return [...byDay.entries()].reverse().map(([day, v]) => ({ day, kb: Math.round(v.size / 1024), ok: v.ok, bad: v.bad }));
  }, [history]);

  const nextRun = policy.enabled && policy.nextRunAt ? shortTime(policy.nextRunAt) : 'Not scheduled';

  /* ------------------------------- Rendering ------------------------------- */

  if (!session || !canApprove(session.role)) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 rounded-2xl border border-gray-200 bg-white p-10 text-center shadow-sm">
        <Lock className="h-8 w-8 text-gray-300" />
        <p className="text-sm font-bold text-gray-900">Manager access required</p>
        <p className="max-w-md text-[12px] leading-relaxed text-gray-500">
          Backup can overwrite every store on this device, so it is limited to managers and owners.
          Signed in as {session ? session.name : 'nobody'} ({session ? session.accessLevel : 'no session'}).
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col gap-4" style={{ fontFamily: 'Rubik, sans-serif' }}>
      {/* The page's KPI strip: all seven figures on one row above every band, with the
          caption shrunk to 10px because seven cards leave each one little room to wrap. */}
      <div className="grid w-full grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
        <StatCard label="Last backup" value={history[0] ? shortTime(history[0].createdAt) : 'Never'} delta="" positive={!!history[0]} hint={history[0] ? `${formatBytes(history[0].bytes)} · ${history[0].destination}` : 'No snapshot yet'} icon={DatabaseBackup} hintClassName="mt-2 text-[10px] leading-snug" />
        <StatCard label="Verified" value={history.filter((h) => h.verified).length ? 'Yes' : 'No'} delta="" positive={!!lastVerified} hint={lastVerified ? `Re-read ${shortTime(new Date(lastVerified).toISOString())}` : 'Never re-read'} icon={FileSearch} hintClassName="mt-2 text-[10px] leading-snug" />
        <StatCard label="Next scheduled" value={nextRun} delta="" positive={policy.enabled} hint={policy.enabled ? `Every ${policy.everyHours}h while open` : 'Automatic snapshots off'} icon={CalendarClock} hintClassName="mt-2 text-[10px] leading-snug" />
        <StatCard label="Data at risk" value={`${formatCount(rpo.lostMinutes)} min`} delta="" positive={rpo.lostMinutes <= policy.rpoTargetMinutes} hint={`RTO ${rpo.restoreMinutes} min · target ${Math.round(policy.rpoTargetMinutes / 60)}h`} icon={Activity} hintClassName="mt-2 text-[10px] leading-snug" />
        <StatCard label="Storage used" value={formatBytes(usedBytes())} delta="" positive={usedBytes() < QUOTA_ESTIMATE_BYTES} hint={`of ~${formatBytes(QUOTA_ESTIMATE_BYTES)}, estimated`} icon={HardDrive} hintClassName="mt-2 text-[10px] leading-snug" />
        <StatCard label="Unmapped stores" value={String(unmapped.length)} delta="" positive={unmapped.length === 0} hint={unmapped.length === 0 ? 'All stores mapped' : 'Missing from the manifest'} icon={AlertTriangle} hintClassName="mt-2 text-[10px] leading-snug" />
        <StatCard label="Snapshots held" value={formatCount(history.length)} delta="" positive={history.length > 0} hint={`${history.filter((h) => h.pinned).length} pinned · keep last ${policy.keepLast}`} icon={Archive} hintClassName="mt-2 text-[10px] leading-snug" />
      </div>

      {/* ── Work area: write a snapshot on the left, automate it on the right ─────── */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Section id="backup" title="Take a backup" blurb="Choose the stores, then write the snapshot">
        {/* One filter bar in the house recipe: search, module dropdown, presets, live count. */}
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2.5 shadow-sm">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              value={storeQuery}
              onChange={(e) => setStoreQuery(e.target.value)}
              placeholder="Search store, key or module…"
              className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 outline-none transition-colors placeholder:text-gray-400 hover:border-gray-400 focus:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
            />
          </div>

          <span className="inline-flex w-44 shrink-0">
            <FloatingSelect
              value={storeModule}
              placeholder="All modules"
              ariaLabel="Filter stores by module"
              liveOrdersTrigger
              autoPanelWidth
              options={[{ value: 'all', label: 'All modules' }, ...MODULES.map((m) => ({ value: m.label, label: m.label }))]}
              onChange={setStoreModule}
            />
          </span>

          <span className="h-6 w-px shrink-0 bg-gray-200" aria-hidden="true" />

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Preset</span>
            {(['full', 'transactional', 'master', 'settings'] as PresetId[]).map((p) => (
              <button key={p} type="button" onClick={() => setPreset(p)} className={`rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors ${preset === p ? 'bg-black text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                {p === 'master' ? 'Master data' : p === 'full' ? 'Full' : p === 'transactional' ? 'Transactions' : p}
              </button>
            ))}
          </div>

          <span className="ml-auto shrink-0 text-[11px] text-gray-400">
            {shownStores} of {ALL_KEYS.length} stores shown
          </span>
        </div>

        {unmapped.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <p className="text-[12px] leading-relaxed text-red-700">
              {unmapped.length} store(s) are not in the manifest and will not be in this file: {unmapped.map((f) => f.key).join(', ')}.
            </p>
          </div>
        )}

        <div className="flex max-h-[60vh] min-h-[320px] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar flex-1 overflow-auto">
            <table className={`w-full min-w-[900px] border-collapse text-[12px]${shownStores === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-20">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                  <th className="w-[44px] px-3 py-3 font-normal" />
                  <th className="px-3 py-3 text-left font-normal">Store</th>
                  <th className="w-[150px] px-3 py-3 text-left font-normal">Module</th>
                  <th className="w-[100px] px-3 py-3 font-normal">Records</th>
                  <th className="w-[90px] px-3 py-3 font-normal">Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {shownStores === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-0 text-center align-middle">
                      <LiveEmptyState
                        filtered={storeQuery.trim() !== '' || storeModule !== 'all'}
                        title="Nothing to back up here"
                        filteredTitle="No stores match this filter"
                        body="Every store in this app is already covered by a preset above."
                        filteredBody="Clear the search or choose All modules."
                        glyph={<Search className="h-7 w-7" />}
                      />
                    </td>
                  </tr>
                )}
                {MODULES.map((m) => (
                  <ModuleRows key={m.id} group={m} selected={selected} store={store} onToggle={setSelected} preset={preset} query={storeQuery} module={storeModule} />
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-3 border-t border-gray-100 p-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              <FormRow label="Backup type">
                <span className="inline-flex w-full">
                  <FloatingSelect
                    value={backupType}
                    placeholder="Full"
                    ariaLabel="Backup type"
                    liveOrdersTrigger
                    options={[
                      { value: 'full', label: 'Full backup' },
                      { value: 'diff', label: 'Differential', meta: lastFull ? `since ${shortTime(lastFull.createdAt)}` : 'needs a full first' },
                    ]}
                    onChange={(v) => setBackupType(v as 'full' | 'diff')}
                  />
                </span>
              </FormRow>
              <FormRow label="Label" hint="Shown in History and written into the manifest.">
                <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Friday close" className={fieldCls} />
              </FormRow>
              <FormRow label="Note" hint="Why this snapshot exists — for whoever restores it.">
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Before the menu change" className={fieldCls} />
              </FormRow>
              <FormRow label="Passphrase" hint="Blank keeps the file as plain JSON. A lost passphrase cannot be recovered by anyone.">
                <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="AES-256-GCM" className={fieldCls} />
              </FormRow>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-gray-200 bg-gray-50/70 p-3 text-[12px] leading-relaxed text-gray-700">
              <input type="checkbox" checked={excludeSensitive} onChange={(e) => setExcludeSensitive(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-black" />
              <span>
                <span className="font-semibold text-gray-900">Exclude credentials</span> — leaves out the {sensitiveKeys.length} stores that hold staff
                PINs and API keys. The file is then safe to hand to an accountant, but it cannot restore a sign-in.
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-3">
              <p className="text-[12px] text-gray-500">
                <span className="font-semibold text-gray-900">{chosenKeys.length}</span> stores ·{' '}
                <span className="font-semibold text-gray-900">{formatCount(chosenTotals.records)}</span> records · about{' '}
                <span className="font-semibold text-gray-900">{formatBytes(chosenTotals.bytes)}</span>
              </p>
              <button type="button" onClick={() => void runBackup()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-black px-5 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-gray-800 disabled:opacity-50">
                <Download className="h-4 w-4" />
                {busy ? 'Working…' : `Write to ${DESTINATIONS.find((d) => d.id === policy.destination)?.label.split(' (')[0] ?? 'browser'}`}
              </button>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <p className="text-[11px] leading-snug text-gray-400 lg:col-span-2">
            Each terminal holds its own data — restoring a bundle replaces this till's orders, staff and settings wholesale.
          </p>
          <Card title="Device bundle" icon={ArrowBigUp}>
            <p className="text-[12px] text-gray-600">A full snapshot tagged with this terminal's identity, for cloning a till or moving a setup to new hardware.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => void runBackup({ kind: 'full', destinationId: 'download' })} className="rounded-lg bg-black px-4 py-2 text-[12px] font-semibold text-white hover:bg-gray-800">Export device bundle</button>
              <button type="button" onClick={() => fileRef.current?.click()} className="rounded-lg border border-gray-300 px-4 py-2 text-[12px] font-semibold text-gray-700 hover:bg-gray-50">Import device bundle</button>
            </div>
          </Card>
          <Card title="Readable exports" icon={Archive}>
            <p className="text-[12px] text-gray-600">Plain CSV of the data itself, for accounting and offline archives. These are not restore-grade and cannot be imported back.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <MiniButton onClick={() => exportCsvOf(store, 'pos:orders', 'orders')}>Orders</MiniButton>
              <MiniButton onClick={() => exportCsvOf(store, 'bistro_crm_state_v1', 'customers')}>Customers</MiniButton>
              <MiniButton onClick={() => exportCsvOf(store, 'pos:inventory-state-v2', 'inventory')}>Inventory</MiniButton>
              <MiniButton onClick={() => exportCsvOf(store, 'rms:staff', 'staff')}>Staff</MiniButton>
              <MiniButton onClick={() => exportCsvOf(store, 'rms:staff-payroll-runs', 'payroll-runs')}>Payroll</MiniButton>
            </div>
          </Card>
        </div>
          </Section>
        </div>

        <Section id="schedule" title="Automation" blurb="Scheduled snapshots, destinations and retention">
        <div className="flex flex-col gap-4">
          <Card title="Automatic snapshots" icon={CalendarClock}>
            <div className="flex flex-col gap-3">
              <Toggle on={policy.enabled} onChange={(v) => persistPolicy({ ...policy, enabled: v, nextRunAt: v ? new Date(Date.now() + policy.everyHours * 3_600_000).toISOString() : undefined })} label="Automatic backups" />
              <label className="flex items-center justify-between gap-3 text-[12px] text-gray-700">
                Every
                <input type="number" min={1} max={72} value={policy.everyHours} onChange={(e) => persistPolicy({ ...policy, everyHours: Number(e.target.value) || 6 })} className="w-20 rounded-lg border border-gray-200 px-2 py-1.5 text-right text-[12px] outline-none focus:border-gray-400" />
                hours
              </label>
              <Toggle on={policy.endOfDay} onChange={(v) => persistPolicy({ ...policy, endOfDay: v })} label="Also at end of day" />
              <Toggle on={policy.atShiftClose} onChange={(v) => persistPolicy({ ...policy, atShiftClose: v })} label="Also at shift close" />
              <Toggle on={policy.beforeRiskyActions} onChange={(v) => persistPolicy({ ...policy, beforeRiskyActions: v })} label="Before a restore or factory reset" />
              <p className="text-[11px] leading-snug text-gray-400">A closed browser has no clock — snapshots only run while this app is open.</p>
            </div>
          </Card>

          <Card title="Destinations" icon={FolderOpen}>
            <div className="flex flex-col gap-2">
              {DESTINATIONS.map((d) => (
                <DestinationRow key={d.id} dest={d} active={policy.destination === d.id} onPick={() => persistPolicy({ ...policy, destination: d.id })} onPickFolder={async () => {
                  const res = await pickFolder();
                  if (res.ok) {
                    setFolderName(res.name ?? null);
                    persistPolicy({ ...policy, destination: 'folder' });
                    say(`Snapshots will be written to "${res.name}".`);
                  } else say(res.error ?? 'Folder not chosen.', 'bad');
                }} />
              ))}
            </div>
          </Card>

          <Card title="Retention" icon={Archive}>
            <div className="flex flex-col gap-3">
              <Num label="Keep the last" value={policy.keepLast} onChange={(v) => persistPolicy({ ...policy, keepLast: v })} />
              <Num label="Daily copies for" value={policy.dailyForDays} onChange={(v) => persistPolicy({ ...policy, dailyForDays: v })} suffix="days" />
              <Num label="Weekly copies for" value={policy.weeklyForWeeks} onChange={(v) => persistPolicy({ ...policy, weeklyForWeeks: v })} suffix="weeks" />
              <p className="text-[11px] text-gray-400">Pinned snapshots are never pruned.</p>
              <button type="button" onClick={prune} className="w-fit rounded-lg border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-700 transition-colors hover:bg-gray-50">
                Apply retention now
              </button>
            </div>
          </Card>

          <Card title="Recovery objectives" icon={Activity}>
            <div className="flex flex-col gap-3">
              <Num label="RPO target" value={Math.round(policy.rpoTargetMinutes / 60)} onChange={(v) => persistPolicy({ ...policy, rpoTargetMinutes: v * 60 })} suffix="hours" />
              <p className="text-[11px] leading-relaxed text-gray-500">
                If the last verified snapshot is older than this, the Overview banner turns to At risk and
                the Notifications module raises it. RPO is measured against verified backups only.
              </p>
              <label className="flex items-center justify-between gap-3 text-[12px] text-gray-700">
                Passphrase for scheduled snapshots
                <input type="password" value={policy.passphraseHint} onChange={(e) => persistPolicy({ ...policy, passphraseHint: e.target.value })} className="w-44 rounded-lg border border-gray-200 px-2 py-1.5 text-[12px] outline-none focus:border-gray-400" placeholder="optional" />
              </label>
              <Toggle on={policy.excludeSensitive} onChange={(v) => persistPolicy({ ...policy, excludeSensitive: v })} label="Scheduled snapshots exclude credentials" />
            </div>
          </Card>
        </div>
        </Section>
      </div>

      <Section id="history" title="Snapshots" blurb="Every file this device has written, and what can be done with it">
        <div className="flex max-h-[60vh] min-h-[320px] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 p-3">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input value={historyQuery} onChange={(e) => setHistoryQuery(e.target.value)} placeholder="Search label, file, actor or module…" className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 outline-none transition-colors placeholder:text-gray-400 hover:border-gray-400 focus:border-gray-400 focus:ring-2 focus:ring-gray-900/10" />
            </div>
            <span className="inline-flex w-40">
              <FloatingSelect
                value={historyType}
                placeholder="All types"
                ariaLabel="Filter by type"
                liveOrdersTrigger
                options={[
                  { value: 'all', label: 'All types' },
                  { value: 'full', label: 'Full' },
                  { value: 'diff', label: 'Differential' },
                  { value: 'verified', label: 'Verified only' },
                ]}
                onChange={setHistoryType}
              />
            </span>
            <button type="button" onClick={() => downloadCsv('backup-history', ['When', 'Type', 'Destination', 'Stores', 'Records', 'Bytes', 'Encrypted', 'Verified', 'Actor', 'Label', 'File'], history.map((h) => [h.createdAt, h.type, h.destination, h.keys, h.records, h.bytes, h.encrypted ? 'yes' : 'no', h.verified ? 'yes' : 'no', h.actor ?? '', h.label ?? '', h.name]))} className="rounded-lg border border-gray-200 px-3 py-2 text-[12px] font-semibold text-gray-600 hover:bg-gray-50">
              Export list
            </button>
          </div>
          <div className="inv-no-scrollbar overflow-auto">
            <table className={`w-full min-w-[1100px] border-collapse text-[12px]${history.length === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-20">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                  <th className="px-3 py-3 text-left font-normal">When</th>
                  <th className="w-[80px] px-3 py-3 font-normal">Type</th>
                  <th className="w-[120px] px-3 py-3 text-left font-normal">Destination</th>
                  <th className="w-[80px] px-3 py-3 font-normal">Stores</th>
                  <th className="w-[90px] px-3 py-3 font-normal">Records</th>
                  <th className="w-[90px] px-3 py-3 font-normal">Size</th>
                  <th className="w-[90px] px-3 py-3 font-normal">Encrypted</th>
                  <th className="w-[90px] px-3 py-3 font-normal">Verified</th>
                  <th className="w-[110px] px-3 py-3 text-left font-normal">Actor</th>
                  <th className="px-3 py-3 text-left font-normal">Label / file</th>
                  <th className="w-[230px] px-3 py-3 font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredHistory(history, historyQuery, historyType).map((h) => (
                  <tr key={h.id} className="text-center transition-colors hover:bg-gray-50/70">
                    <td className="px-3 py-3 text-left align-middle text-gray-900">{shortTime(h.createdAt)}</td>
                    <td className="px-3 py-3 align-middle">{h.type}</td>
                    <td className="px-3 py-3 text-left align-middle text-gray-600">{h.destination}</td>
                    <td className="px-3 py-3 align-middle tabular-nums text-gray-600">{h.keys}</td>
                    <td className="px-3 py-3 align-middle tabular-nums text-gray-900">{formatCount(h.records)}</td>
                    <td className="px-3 py-3 align-middle tabular-nums text-gray-600">{formatBytes(h.bytes)}</td>
                    <td className="px-3 py-3 align-middle">{h.encrypted ? <Lock className="mx-auto h-4 w-4 text-gray-700" /> : <span className="text-gray-300">—</span>}</td>
                    <td className="px-3 py-3 align-middle">
                      {h.verified ? <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-600" /> : <XCircle className="mx-auto h-4 w-4 text-gray-300" />}
                    </td>
                    <td className="px-3 py-3 text-left align-middle text-gray-600">{h.actor ?? '—'}</td>
                    <td className="px-3 py-3 text-left align-middle">
                      <span className="block truncate text-gray-900">{h.label ?? '—'}</span>
                      <span className="block truncate font-mono text-[11px] text-gray-400">{h.name}</span>
                    </td>
                    <td className="px-3 py-3 align-middle">
                      <div className="flex items-center justify-center gap-1">
                        <MiniButton onClick={() => void verify(h)}>Verify</MiniButton>
                        <MiniButton
                          onClick={async () => {
                            const dest = DESTINATIONS.find((d) => d.id === h.destination);
                            const file = dest ? await dest.read(h.ref) : null;
                            if (!file) return say('The file is not readable from that destination.', 'bad');
                            await downloadDestination().write(file, h.name);
                          }}
                        >
                          Download
                        </MiniButton>
                        <MiniButton onClick={() => { jumpTo('restore'); void loadFromHistory(h); }}>Restore</MiniButton>
                        <MiniButton onClick={() => persistHistory(history.map((x) => (x.id === h.id ? { ...x, pinned: !x.pinned } : x)))} active={h.pinned}>
                          <Pin className="h-3.5 w-3.5" />
                        </MiniButton>
                        <MiniButton
                          onClick={() => {
                            const dest = DESTINATIONS.find((d) => d.id === h.destination);
                            if (dest && h.destination !== 'download') void dest.remove(h.ref).catch(() => undefined);
                            persistHistory(history.filter((x) => x.id !== h.id));
                            logActivity('Snapshot deleted', `${h.name} removed from ${h.destination}`, { module: 'administration', severity: 'warning' });
                          }}
                          danger
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </MiniButton>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredHistory(history, historyQuery, historyType).length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-3 py-0 align-middle">
                      <LiveEmptyState
                        filtered={history.length > 0}
                        title="No backups yet"
                        filteredTitle="No matching backups"
                        body="Use the Backup section above to write the first snapshot."
                        filteredBody="Try a different search term or type."
                        glyph={<History className="h-7 w-7" />}
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      {/* ── Recovery work: restore on the left, integrity on the right ────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section id="restore" title="Restore" blurb="Read the dry run before anything is applied">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2.5 shadow-sm">
            <input ref={fileRef} type="file" accept="application/json,.json,.enc" className="hidden" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                await acceptFile(JSON.parse(await f.text()), f.name);
              } catch {
                setCandidateProblems(['The file is not readable JSON.']);
                setCandidate(null);
              }
              e.target.value = '';
            }} />
            <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-[12px] font-semibold text-gray-700 hover:bg-gray-50">
              <Upload className="h-4 w-4" />
              From a file
            </button>
            <FormRow label="Stored snapshot">
              <span className="inline-flex w-64">
                <FloatingSelect
                  value=""
                  placeholder="From a stored snapshot"
                  ariaLabel="Choose a stored snapshot"
                  liveOrdersTrigger
                  options={history.map((h) => ({ value: h.id, label: `${shortTime(h.createdAt)} · ${h.type}`, meta: `${h.keys} stores · ${h.destination}` }))}
                  onChange={(id) => {
                    const row = history.find((h) => h.id === id);
                    if (row) void loadFromHistory(row);
                  }}
                />
              </span>
            </FormRow>
            <FormRow label="Passphrase">
              <input type="password" value={restorePassphrase} onChange={(e) => setRestorePassphrase(e.target.value)} placeholder="For encrypted files" className={`${fieldCls} w-56`} />
            </FormRow>
          </div>

          {candidateProblems.length > 0 && !candidate && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3">
              <p className="text-[12px] font-semibold text-red-700">Rejected — nothing was applied</p>
              <ul className="mt-1 list-disc pl-5 text-[12px] text-red-700">
                {candidateProblems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </div>
          )}

          {candidate && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4">
                <div>
                  <p className="text-[13px] font-bold text-gray-900">{candidate.source}</p>
                  <p className="text-[12px] text-gray-600">
                    {candidate.file.manifest.type} · {candidate.file.manifest.keyCount} stores · {formatCount(candidate.file.manifest.recordCount)} records · {shortTime(candidate.file.manifest.createdAt)}
                  </p>
                  {candidate.file.manifest.type === 'diff' && (
                    <p className="mt-1 text-[11px] text-amber-700">
                      This is a differential. {resolveBase(candidate.file.manifest, history).missing
                        ? 'Its base full backup is not on this device, so restoring it alone would leave data missing.'
                        : `Its base (${shortTime(history.find((h) => h.id === candidate.file.manifest.baseId)?.createdAt ?? '')}) will be applied first.`}
                    </p>
                  )}
                  {candidate.file.manifest.terminal && candidate.file.manifest.terminal !== session.name && (
                    <p className="mt-1 text-[11px] text-red-600">Produced on terminal “{candidate.file.manifest.terminal}”, not this one ({session.name}).</p>
                  )}
                </div>
                <span className="inline-flex w-44">
                  <FloatingSelect
                    value={restoreMode}
                    placeholder="Replace"
                    ariaLabel="Restore mode"
                    liveOrdersTrigger
                    options={[
                      { value: 'replace', label: 'Replace current data' },
                      { value: 'fill-empty', label: 'Fill empty only' },
                    ]}
                    onChange={(v) => setRestoreMode(v as 'replace' | 'fill-empty')}
                  />
                </span>
              </div>

              <div className="flex max-h-[60vh] min-h-[320px] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
                <div className="border-b border-gray-100 px-4 py-3">
                  <p className="text-[13px] font-semibold text-gray-900">Dry run — what this would do</p>
                </div>
                <div className="inv-no-scrollbar overflow-auto">
                  <table className="w-full min-w-[820px] border-collapse text-[12px]">
                    <thead className="sticky top-0 z-20">
                      <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                        <th className="w-[44px] px-3 py-3 font-normal" />
                        <th className="px-3 py-3 text-left font-normal">Store</th>
                        <th className="w-[150px] px-3 py-3 font-normal">Effect</th>
                        <th className="w-[130px] px-3 py-3 font-normal">In backup</th>
                        <th className="w-[130px] px-3 py-3 font-normal">On device now</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {rowsForRestore.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-3 py-0 text-center align-middle">
                            <LiveEmptyState
                              filtered={!!candidate}
                              title="No file chosen yet"
                              filteredTitle="Nothing differs from this device"
                              body="Load a backup above and the dry run lists every store it would touch."
                              filteredBody="This file holds the same stores the device already has."
                              glyph={<FileSearch className="h-7 w-7" />}
                            />
                          </td>
                        </tr>
                      )}
                      {rowsForRestore.map((row) => (
                        <tr key={row.key} className="text-center transition-colors hover:bg-gray-50/70">
                          <td className="px-3 py-3 align-middle">
                            <input type="checkbox" checked={!!restoreKeys[row.key]} onChange={() => setRestoreKeys((s) => ({ ...s, [row.key]: !s[row.key] }))} aria-label={`Restore ${row.key}`} className="h-4 w-4 cursor-pointer accent-black" />
                          </td>
                          <td className="px-3 py-3 text-left align-middle">
                            <span className="block text-gray-900">{KEY_INDEX[row.key]?.label ?? row.key}</span>
                            <span className="block font-mono text-[11px] text-gray-400">{row.key}</span>
                          </td>
                          <td className="px-3 py-3 align-middle">
                            <span className={`inline-flex items-center rounded-sm px-2.5 py-1 text-[12px] font-normal text-white ring-1 ${STATE_TONE[row.state]}`}>{row.state}</span>
                          </td>
                          <td className="px-3 py-3 align-middle tabular-nums text-gray-700">{formatCount(row.backupRecords)}</td>
                          <td className="px-3 py-3 align-middle tabular-nums text-gray-700">{formatCount(row.currentRecords)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl border border-red-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-red-100 pb-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
                    <div>
                      <p className="text-[13px] font-bold text-gray-900">
                        {activeOrderCount > 0 ? `${activeOrderCount} ticket(s) are live on the board right now` : 'No live tickets on the board'}
                      </p>
                      <p className="mt-0.5 text-[12px] leading-relaxed text-gray-600">
                        A restore replaces the stores underneath them. A fresh snapshot is taken first, and
                        the write is staged, so any failure rolls the whole thing back.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 pt-3 md:grid-cols-3">
                  <FormRow label="Manager PIN" hint="Checked against the live staff record — not a stored copy.">
                    <input type="password" value={pinInput} onChange={(e) => setPinInput(e.target.value)} placeholder="6-digit PIN" className={fieldCls} />
                  </FormRow>
                  <FormRow label="Confirmation" hint="Type RESTORE to release the button.">
                    <input value={phraseInput} onChange={(e) => setPhraseInput(e.target.value)} placeholder="RESTORE" className={fieldCls} />
                  </FormRow>
                  <div className="flex flex-col justify-end gap-2">
                    <button type="button" onClick={() => void doRestore()} disabled={!mayRestore || busy} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 px-5 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40">
                      <RefreshCw className="h-4 w-4" />
                      {busy ? 'Working…' : 'Restore now'}
                    </button>
                    {!pinOk && <span className="text-[11px] leading-snug text-red-600">A manager or owner PIN from the live staff list is required.</span>}
                  </div>
                </div>
              </div>

              {integrity && (
                <div className="rounded-2xl border border-gray-200 bg-white p-4">
                  <p className="text-[13px] font-semibold text-gray-900">Post-restore integrity</p>
                  <ul className="mt-2 list-disc pl-5 text-[12px] text-gray-600">
                    {integrity.map((i) => <li key={i}>{i}</li>)}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
        </Section>

        <Section id="data-health" title="Data Health" blurb="Integrity checks over every store — read only">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3 shadow-sm">
            <p className="text-[13px] font-semibold text-gray-900">{findings.length === 0 ? 'No integrity problems found' : `${findings.length} finding(s)`}</p>
            <button type="button" onClick={() => jumpTo('backup')} className="rounded-lg border border-gray-200 px-3 py-1.5 text-[12px] font-semibold text-gray-600 hover:bg-gray-50">Back up before fixing</button>
          </div>
          <div className="inv-no-scrollbar max-h-[60vh] min-h-[320px] overflow-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
            <table className={`w-full min-w-[760px] border-collapse text-[12px]${findings.length === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-20">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                  <th className="w-[110px] px-3 py-3 font-normal">Severity</th>
                  <th className="w-[220px] px-3 py-3 text-left font-normal">Store</th>
                  <th className="px-3 py-3 text-left font-normal">Finding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {findings.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-3 py-0 text-center align-middle">
                      <Stethoscope className="mx-auto h-7 w-7 text-gray-300" />
                      <p className="mt-2 text-[13px] font-semibold text-gray-700">Nothing to report</p>
                      <p className="mt-1 text-[12px] text-gray-400">Every mapped store parses, ids are unique, stock is not negative and no ledger entry is orphaned.</p>
                    </td>
                  </tr>
                )}
                {findings.map((f) => (
                  <tr key={`${f.key}-${f.message}`} className="transition-colors hover:bg-gray-50/70">
                    <td className="px-3 py-3 text-center align-middle">
                      <span className={`inline-flex items-center rounded-sm px-2.5 py-1 text-[12px] font-normal text-white ring-1 ${f.severity === 'critical' ? 'bg-red-600 ring-red-600' : f.severity === 'warning' ? 'bg-amber-500 ring-amber-500' : 'bg-gray-600 ring-gray-600'}`}>{f.severity}</span>
                    </td>
                    <td className="px-3 py-3 text-left align-middle font-mono text-[11px] text-gray-500">{f.key}</td>
                    <td className="px-3 py-3 text-left align-middle text-gray-700">{f.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        </Section>
      </div>

      <Section id="disaster-recovery" title="Recovery" blurb="The runbook for a dead terminal, and the button that clears this one">
        <div ref={runbookRef} className="flex flex-col gap-4">
          <Card title="Recovery runbook" icon={ShieldCheck}>
            <ol className="list-decimal space-y-2 pl-5 text-[12px] leading-relaxed text-gray-600">
              <li>Confirm the device actually failed — a frozen browser is a reload, not a disaster.</li>
              <li>Install the same build. The app is browser-only; there is no server to lose.</li>
              <li>Open Backup → Restore and load the newest <b>verified</b> file you hold off-device.</li>
              <li>Read the dry run. If stores you expect are missing, the file is a differential whose base is absent — restore the full first, then the differentials in order.</li>
              <li>Enter a manager PIN from the live staff list and type RESTORE.</li>
              <li>Reload. Check Data Health, then sign in at the till and ring one test order through.</li>
              <li>Re-pin each KDS screen to its station, re-pair the printers, and re-check the Kitchen Display mode.</li>
            </ol>
          </Card>
          <div className="flex gap-2">
            <button type="button" onClick={() => runbookRef.current && void printScreenNode(runbookRef.current, 'DR runbook')} className="rounded-lg border border-gray-200 px-4 py-2 text-[12px] font-semibold text-gray-700 hover:bg-gray-50">Print runbook</button>
          </div>
        </div>

        <div className="rounded-2xl border border-red-200 bg-white p-5 shadow-sm">
          <p className="text-[13px] font-bold text-red-600">Danger zone</p>
          <p className="mt-1 text-[12px] leading-relaxed text-gray-600">
            Clears every store this app writes on this device. It is refused unless a snapshot was written
            in the last 24 hours, and it needs a manager PIN and the word RESET.
          </p>
          <DangerZone history={history} pinInput={pinInput} phraseInput={phraseInput} onPin={setPinInput} onPhrase={setPhraseInput} store={store} session={session} onDone={() => say('Cleared. Reload the page.')} />
        </div>
      </Section>


      {toast && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-[60] -translate-x-1/2">
          <div className={`pointer-events-auto flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg ${toast.tone === 'bad' ? 'bg-red-600' : 'bg-gray-900'}`}>
            {toast.text}
          </div>
        </div>
      )}
    </div>
  );

  /* ------------------------------ Local helpers ----------------------------- */

  async function loadFromHistory(row: HistoryRow) {
    const dest = DESTINATIONS.find((d) => d.id === row.destination);
    const file = dest ? await dest.read(row.ref).catch(() => null) : null;
    if (!file) {
      setCandidateProblems([`The snapshot is not readable from ${row.destination}. Downloaded files must be re-uploaded from disk.`]);
      setCandidate(null);
      return;
    }
    // A differential is only meaningful on top of its base. Both have to be readable and
    // unencrypted to merge here; an encrypted chain is restored one file at a time.
    if (file.manifest.type === 'diff' && !file.manifest.encrypted) {
      const chain = resolveBase(file.manifest, history);
      const baseRow = chain.base ? history.find((h) => h.id === chain.base!.id) : undefined;
      const baseDest = baseRow ? DESTINATIONS.find((d) => d.id === baseRow.destination) : undefined;
      const baseFile = baseRow && baseDest ? await baseDest.read(baseRow.ref).catch(() => null) : null;
      if (baseFile && !baseFile.manifest.encrypted) {
        await acceptFile({ ...file, entries: mergeChain(baseFile.entries, [file]) }, `${baseRow!.name} + ${row.name}`);
        return;
      }
    }
    await acceptFile(file, row.name);
  }
}

/* ------------------------------ Sub-components ------------------------------ */

const STATE_TONE: Record<string, string> = {
  new: 'bg-emerald-600 ring-emerald-600',
  overwritten: 'bg-amber-500 ring-amber-500',
  unchanged: 'bg-gray-600 ring-gray-600',
  'will-be-emptied': 'bg-red-600 ring-red-600',
};

/** One band of the stacked page, opened by the same black header the Settings page uses. */
function Section({ id, title, blurb, children }: { id: string; title: string; blurb: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-2 flex-col gap-3">
      <GroupHeader title={title} blurb={blurb} />
      {children}
    </section>
  );
}

/** Bringing a band into view — all the old tab switch ever did. */
function jumpTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function Card({ title, icon: Icon, children }: { title: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-gray-500" />
        <p className="text-[13px] font-semibold text-gray-900">{title}</p>
      </div>
      {children}
    </div>
  );
}

/** The one muted empty state, so no panel ever shows a bare gap. */
function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-gray-200 px-4 py-8 text-center">
      <p className="text-[12px] leading-relaxed text-gray-400">{children}</p>
    </div>
  );
}

/** One labelled control, so a form row never depends on the control's own width. */
function FormRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{label}</span>
      {children}
      {hint && <span className="text-[11px] leading-snug text-gray-400">{hint}</span>}
    </label>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex items-center justify-between gap-3 text-[12px] text-gray-700">
      <span>{label}</span>
      <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${on ? 'border-black bg-black' : 'border-gray-300 bg-white'}`}>
        <span className={`inline-block h-5 w-5 rounded-full shadow transition-transform ${on ? 'translate-x-[22px] bg-white' : 'translate-x-0.5 bg-gray-300'}`} />
      </span>
    </button>
  );
}

function Num({ label, value, onChange, suffix }: { label: string; value: number; onChange: (v: number) => void; suffix?: string }) {
  return (
    <label className="flex items-center justify-between gap-3 text-[12px] text-gray-700">
      <span>{label}</span>
      <span className="flex items-center gap-2">
        <input type="number" min={1} value={value} onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))} className="w-20 rounded-lg border border-gray-200 px-2 py-1.5 text-right text-[12px] outline-none focus:border-gray-400" />
        {suffix}
      </span>
    </label>
  );
}

function MiniButton({ children, onClick, active, danger }: { children: React.ReactNode; onClick: () => void; active?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
        danger ? 'border-red-200 text-red-600 hover:bg-red-50' : active ? 'border-black bg-black text-white' : 'border-gray-200 text-gray-600 hover:border-gray-400 hover:bg-gray-50'
      }`}
    >
      {children}
    </button>
  );
}

function DestinationRow({ dest, active, onPick, onPickFolder }: { dest: BackupDestination; active: boolean; onPick: () => void; onPickFolder: () => void }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    void dest.available().then(setOk);
  }, [dest]);
  const disabled = ok === false;
  return (
    <div className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 ${active ? 'border-black bg-gray-50' : 'border-gray-200'} ${disabled ? 'opacity-55' : ''}`}>
      <div className="min-w-0">
        <p className="text-[12px] font-semibold text-gray-900">{dest.label}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-gray-500">{dest.note}</p>
      </div>
      {disabled ? (
        <span className="shrink-0 rounded-md bg-gray-100 px-2 py-1 text-[11px] font-semibold text-gray-500">Requires server</span>
      ) : dest.id === 'folder' ? (
        <button type="button" onClick={onPickFolder} className="shrink-0 rounded-md border border-gray-200 px-2.5 py-1 text-[11px] font-semibold text-gray-600 hover:bg-gray-50">Choose folder</button>
      ) : (
        <button type="button" onClick={onPick} className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold ${active ? 'bg-black text-white' : 'border border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{active ? 'Selected' : 'Select'}</button>
      )}
    </div>
  );
}

/**
 * Whether one store appears in the Backup picker. The rows and the count above them call
 * this same predicate, so the number can never disagree with the table under it.
 */
function storeVisible(key: string, childLabel: string, groupLabel: string, preset: PresetId, module: string, query: string): boolean {
  if (!PRESETS[preset](key)) return false;
  if (module !== 'all' && groupLabel !== module) return false;
  const q = query.trim().toLowerCase();
  if (q === '') return true;
  return (
    key.toLowerCase().includes(q) ||
    (KEY_INDEX[key]?.label ?? '').toLowerCase().includes(q) ||
    childLabel.toLowerCase().includes(q)
  );
}

function ModuleRows({ group, selected, store, onToggle, preset, query, module }: {
  group: (typeof MODULES)[number];
  selected: Record<string, boolean>;
  store: Store;
  onToggle: (next: Record<string, boolean>) => void;
  preset: PresetId;
  /** Search text from the picker's filter bar. */
  query: string;
  /** A module label, or 'all'. */
  module: string;
}) {
  const owned = group.children.flatMap((c) => c.keys ?? []);
  if (owned.length === 0) return null;
  const visible = (c: ModuleChild) => (c.keys ?? []).filter((k) => storeVisible(k, c.label, group.label, preset, module, query));
  // A group header with no rows under it is noise, so the whole group goes.
  if (group.children.every((c) => visible(c).length === 0)) return null;
  const pick = PRESETS[preset];
  const on = owned.filter((k) => pick(k)).every((k) => selected[k]);
  return (
    <>
      <tr className="bg-gray-50/80">
        <td className="px-3 py-2 text-center align-middle">
          <input
            type="checkbox"
            checked={on}
            onChange={() => {
              const next = { ...selected };
              for (const k of owned) if (pick(k)) next[k] = !on;
              onToggle(next);
            }}
            aria-label={`Toggle ${group.label}`}
            className="h-4 w-4 cursor-pointer accent-black"
          />
        </td>
        <td colSpan={4} className="px-3 py-2 text-left align-middle text-[12px] font-bold uppercase tracking-wide text-gray-500">{group.label}</td>
      </tr>
      {group.children.map((c: ModuleChild) => (
        visible(c).map((k) => {
          const raw = store.get(k);
          return (
            <tr key={k} className="text-center transition-colors hover:bg-gray-50/70">
              <td className="px-3 py-2.5 align-middle">
                <input
                  type="checkbox"
                  checked={!!selected[k]}
                  onChange={() => onToggle({ ...selected, [k]: !selected[k] })}
                  aria-label={`Include ${KEY_INDEX[k]?.label ?? k}`}
                  className="h-4 w-4 cursor-pointer accent-black"
                />
              </td>
              <td className="px-3 py-2.5 text-left align-middle">
                <span className="block text-gray-900">{KEY_INDEX[k]?.label ?? k}</span>
                <span className="block font-mono text-[11px] text-gray-400">{k}</span>
                {KEY_INDEX[k]?.sensitive && <span className="mt-0.5 inline-block rounded-sm bg-amber-500 px-1.5 py-0.5 text-[10px] font-normal text-white">credentials</span>}
              </td>
              <td className="px-3 py-2.5 align-middle text-gray-500">{c.label}</td>
              <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">{raw === null ? '—' : formatCount(countRows(raw))}</td>
              <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">{raw === null ? '—' : formatBytes((k.length + raw.length) * 2)}</td>
            </tr>
          );
        })
      ))}
    </>
  );
}

function DangerZone({ history, pinInput, phraseInput, onPin, onPhrase, store, session, onDone }: {
  history: HistoryRow[];
  pinInput: string;
  phraseInput: string;
  onPin: (v: string) => void;
  onPhrase: (v: string) => void;
  store: Store;
  session: { name: string; role: string } | null;
  onDone: () => void;
}) {
  const fresh = history.some((h) => Date.parse(h.createdAt) > Date.now() - 86_400_000);
  const pinOk = getStaffSnapshot().some((s) => s.pin === pinInput && canApprove(s.role) && s.status === 'active');
  const ready = fresh && pinOk && phraseInput.trim().toUpperCase() === 'RESET';
  return (
    <div className="mt-3 flex flex-col gap-2">
      <p className="text-[11px] text-gray-500">{fresh ? 'A snapshot exists from the last 24 hours.' : 'Blocked: take a snapshot in the last 24 hours first.'}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="password" value={pinInput} onChange={(e) => onPin(e.target.value)} placeholder="Manager PIN" className="w-40 rounded-lg border border-gray-300 px-3 py-2 text-[12px] outline-none focus:border-gray-400" />
        <input value={phraseInput} onChange={(e) => onPhrase(e.target.value)} placeholder="Type RESET" className="w-40 rounded-lg border border-gray-300 px-3 py-2 text-[12px] outline-none focus:border-gray-400" />
        <button
          type="button"
          disabled={!ready}
          onClick={() => {
            for (const key of ALL_KEYS) store.remove(key);
            logActivity('Factory reset', `all ${ALL_KEYS.length} stores cleared by ${session?.name ?? 'unknown'}`, { module: 'administration', severity: 'critical' });
            onDone();
          }}
          className="rounded-lg bg-red-600 px-4 py-2 text-[12px] font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Clear all data
        </button>
      </div>
    </div>
  );
}

/* --------------------------------- Utilities -------------------------------- */

function filteredHistory(rows: HistoryRow[], query: string, type: string) {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => {
    if (type === 'full' && r.type !== 'full') return false;
    if (type === 'diff' && r.type !== 'diff') return false;
    if (type === 'verified' && !r.verified) return false;
    if (!q) return true;
    return [r.name, r.label ?? '', r.actor ?? '', r.destination, ...r.modules].some((s) => s.toLowerCase().includes(q));
  });
}

/** Flatten the first array found in a store into a readable CSV. */
function exportCsvOf(store: Store, key: string, name: string) {
  const raw = store.get(key);
  if (!raw) return;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return;
  }
  const rows: unknown[] = Array.isArray(value) ? value : Object.values(value ?? {}).find(Array.isArray) as unknown[] ?? [];
  const columns = [...new Set(rows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : [])))].filter((c) => c !== 'pin').slice(0, 24);
  downloadCsv(name, columns, rows.map((r) => columns.map((c) => String((r as Record<string, unknown>)?.[c] ?? ''))));
}
