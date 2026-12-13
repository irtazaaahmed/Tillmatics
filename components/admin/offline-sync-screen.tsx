'use client';

/** Local storage and backup audit. Cloud persistence has been disconnected. */

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle,
  Database,
  Download,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
  Upload } from 'lucide-react';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  BTN_GHOST,
  EmptyState,
  Meter,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  auditEntry,
  filledRegisteredKeys,
  footprint,
  isEmptyPayload,
  snapshot,
  tabLocalPresent,
  type KeyAudit,
} from '@/lib/storage-audit';
import { ALL_KEYS, DOMAINS } from '@/lib/backup-manifest';
import { browserSnapshots, downloadDestination, localStorageStore, QUOTA_ESTIMATE_BYTES } from '@/lib/backup-store';
import {
  applyStaged,
  backupFileName,
  buildBackup,
  createWebCrypto,
  planRestore,
  rpoStatus,
  scanHealth,
  validateBackup,
  type Finding,
  type HealthStatus,
} from '@/lib/backup-core';
import { cn } from '@/lib/utils';

const RECORDS_KEY = ['pos', 'backup', 'records'].join('-');
const POLICY_KEY = ['pos', 'backup', 'policy'].join('-');

const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1024 * 1024)).toFixed(2)} MB`;

const SHAPE_LABEL: Record<KeyAudit['shape'], string> = {
  envelope: 'envelope {v,data}',
  'bare-json': 'bare JSON',
  'not-json': 'not JSON',
  empty: 'empty value',
};

const RPO_META: Record<HealthStatus, { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  protected: { label: 'Protected', tone: 'good' },
  'at-risk': { label: 'At risk', tone: 'warn' },
  unprotected: { label: 'Unprotected', tone: 'bad' },
};

const fmtTs = (ms: number) => new Date(ms).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

interface BackupReading {
  
  hasHistoryKey: boolean;
  rows: number;
  lastVerifiedAt: number | null;
  
  verdictKnown: boolean;
  status: HealthStatus;
  lostMinutes: number;
  restoreMinutes: number;
  reason: string;
}

function readBackupRecency(entries: KeyAudit[], now: number): BackupReading {
  const history = entries.find((e) => e.key === RECORDS_KEY);
  const policy = entries.find((e) => e.key === POLICY_KEY);
  let rows: unknown[] = [];
  let lastVerifiedAt: number | null = null;
  if (history && history.shape !== 'not-json') {
    try {
      const parsed = JSON.parse(history.value);
      if (Array.isArray(parsed)) rows = parsed;
    } catch {
      /* unreadable history is reported by the integrity scan, not guessed past */
    }
  }
  for (const raw of rows) {
    const r = raw as { verifiedAt?: string | number; verified?: boolean; createdAt?: string | number };
    const stamp = r.verifiedAt ?? (r.verified === true ? r.createdAt : undefined);
    const ms = typeof stamp === 'number' ? stamp : typeof stamp === 'string' ? Date.parse(stamp) : NaN;
    if (Number.isFinite(ms) && (lastVerifiedAt === null || ms > lastVerifiedAt)) lastVerifiedAt = ms;
  }
  let targetMinutes: number | null = null;
  if (policy && policy.shape !== 'not-json') {
    try {
      const p = JSON.parse(policy.value) as Record<string, unknown>;
      const t = p.targetMinutes ?? p.rpoTargetMinutes;
      if (typeof t === 'number' && Number.isFinite(t) && t > 0) targetMinutes = t;
    } catch {
      /* same: unreadable policy is a finding, not a licence to invent a target */
    }
  }
  const rpo = rpoStatus({ lastVerifiedAt, now, targetMinutes: targetMinutes ?? 0 });
  const verdictKnown = targetMinutes !== null || lastVerifiedAt === null;
  return {
    hasHistoryKey: Boolean(history),
    rows: rows.length,
    lastVerifiedAt,
    verdictKnown,
    status: rpo.status,
    lostMinutes: rpo.lostMinutes,
    restoreMinutes: rpo.restoreMinutes,
    reason: verdictKnown
      ? rpo.reason
      : 'A verified backup exists but no RPO target is saved on this device, so this screen withholds a verdict — only the elapsed reading is a fact.',
  };
}

const auditColumns: TableColumn[] = [
  { label: 'Store', width: 300 },
  { label: 'Size', width: 96, align: 'right' },
  { label: 'Records', width: 92, align: 'right' },
  { label: 'Payload shape', width: 150 },
  { label: 'Flags', width: 190 },
];

export default function OfflineSyncScreen() {
  
  const [entries, setEntries] = useState<KeyAudit[] | null>(null);
  const [scannedAt, setScannedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const measure = () => {
    if (typeof window === 'undefined') return;
    try {
      const now = Date.now();
      setEntries(snapshot(window.localStorage).map(auditEntry));
      setScannedAt(now);
      setError(null);
    } catch {
      setError('This browser refused to read its own storage (private mode or a locked profile).');
      setEntries(null);
    }
  };

  useEffect(() => { measure(); }, []);

  const fp = useMemo(() => (entries ? footprint(entries) : null), [entries]);
  const filled = useMemo(() => (entries ? filledRegisteredKeys(entries) : []), [entries]);
  const tabLocal = useMemo(() => (entries ? tabLocalPresent(entries) : []), [entries]);
  const unregistered = useMemo(() => (entries ? entries.filter((e) => !e.registered) : []), [entries]);
  const emptyRegistered = useMemo(
    () => (entries ? entries.filter((e) => e.registered && isEmptyPayload(e)).length : 0),
    [entries],
  );
  const backup = useMemo(() => (entries && scannedAt ? readBackupRecency(entries, scannedAt) : null), [entries, scannedAt]);
  const findings = useMemo(
    () => (entries ? scanHealth(localStorageStore(), ALL_KEYS, QUOTA_ESTIMATE_BYTES, entryBytesTotal(entries)) : []),
    [entries],
  );

  /* ------------------------- Backup & restore ------------------------- */
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [snapshots, setSnapshots] = useState<Array<{ ref: string; name: string; bytes: number; createdAt: string }>>([]);
  const [pendingRestore, setPendingRestore] = useState<{ label: string; entries: Record<string, string> } | null>(null);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [staleBackup, setStaleBackup] = useState<{ lastAt: number; lostMinutes: number; snapshotSaved: boolean } | null>(null);
  const recencyCheckedRef = useRef(false);

  const loadSnapshots = async () => {
    try {
      setSnapshots(await browserSnapshots().list());
    } catch {
      setSnapshots([]);
    }
  };

  useEffect(() => { void loadSnapshots(); }, []);

  const appendBackupHistory = (name: string, bytes: number, keys: number) => {
    try {
      const raw = window.localStorage.getItem(RECORDS_KEY);
      const rows = raw ? (JSON.parse(raw) as unknown[]) : [];
      const now = Date.now();
      rows.push({ createdAt: new Date(now).toISOString(), verifiedAt: now, name, bytes, keys });
      window.localStorage.setItem(RECORDS_KEY, JSON.stringify(rows.slice(-50)));
    } catch {
      /* the recency panel re-measures from history; a refused write leaves it unchanged */
    }
  };

  const buildFullBackup = async (passphrase?: string) => {
    const countMap = new Map((entries ?? []).map((e) => [e.key, e.rows]));
    const excluded = DOMAINS.flatMap((d) => d.keys.filter((k) => k.sensitive).map((k) => k.key));
    const { file } = await buildBackup({
      keys: ALL_KEYS,
      store: localStorageStore(),
      crypto: createWebCrypto(window.crypto.subtle),
      type: 'full',
      passphrase: passphrase || undefined,
      id: window.crypto.randomUUID?.() ?? `backup-${Date.now()}`,
      createdAt: new Date().toISOString(),
      origin: window.location.origin,
      excluded,
      countOf: (key) => countMap.get(key) ?? 0,
    });
    return file;
  };

  const runBackup = async (kind: 'download' | 'snapshot') => {
    setBackupBusy(true);
    setBackupMsg(null);
    try {
      const passphrase = kind === 'download' && backupPassphrase ? backupPassphrase : undefined;
      const file = await buildFullBackup(passphrase);
      const name = backupFileName({ type: 'full', createdAt: file.manifest.createdAt, encrypted: !!passphrase });
      const dest = kind === 'download' ? downloadDestination() : browserSnapshots();
      const res = await dest.write(file, name);
      appendBackupHistory(name, res.bytes, file.manifest.keyCount);
      if (kind === 'download') setBackupPassphrase('');
      setBackupMsg({ tone: 'good', text: `Backup saved · ${name} · ${formatBytes(res.bytes)} · ${file.manifest.keyCount} keys` });
      if (kind === 'snapshot') await loadSnapshots();
      measure();
    } catch (err) {
      setBackupMsg({ tone: 'bad', text: err instanceof Error ? err.message : 'Backup failed.' });
    } finally {
      setBackupBusy(false);
    }
  };

  /* Startup recency check: if the last verified backup is past the stored
     policy target, save an internal browser snapshot now and warn visibly.
     Downloads/folder copies cannot be written without a user gesture, so
     only the internal snapshot is automatic. */
  useEffect(() => {
    if (!entries || recencyCheckedRef.current) return;
    recencyCheckedRef.current = true;
    const reading = readBackupRecency(entries, Date.now());
    // ponytail: never-backed-up (lastAt 0) counts as overdue too — skipping it
    // meant a till could run for weeks with no recovery point and no warning.
    const lastAt = reading.lastVerifiedAt ?? 0;
    if (reading.status === 'protected' && lastAt > 0) return;
    void (async () => {
      let snapshotSaved = false;
      try {
        const file = await buildFullBackup();
        const name = `auto-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
        const res = await browserSnapshots().write(file, name);
        appendBackupHistory(name, res.bytes, file.manifest.keyCount);
        snapshotSaved = true;
        await loadSnapshots();
      } catch {
        snapshotSaved = false;
      }
      setStaleBackup({ lastAt, lostMinutes: reading.lostMinutes, snapshotSaved });
      measure();
    })();
    // Runs once, on the first successful storage read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);

  const stageRestore = async (raw: unknown, label: string) => {
    setBackupBusy(true);
    setBackupMsg(null);
    try {
      const encrypted = (raw as { manifest?: { encrypted?: boolean } })?.manifest?.encrypted === true;
      let passphrase: string | undefined;
      if (encrypted) {
        const entered = window.prompt('This backup is encrypted. Enter its passphrase:');
        if (!entered) {
          setBackupMsg({ tone: 'bad', text: 'Encrypted restore cancelled — a passphrase is required.' });
          return;
        }
        passphrase = entered;
      }
      const valid = await validateBackup(raw, createWebCrypto(window.crypto.subtle), passphrase);
      if (!valid.ok || !valid.file) {
        setBackupMsg({ tone: 'bad', text: valid.problems[0] ?? 'That file is not a valid backup.' });
        return;
      }
      if (valid.file.manifest.type !== 'full') {
        setBackupMsg({ tone: 'bad', text: 'Differential backup — restore a full backup file instead.' });
        return;
      }
      setPendingRestore({ label, entries: valid.file.entries });
    } catch (err) {
      setBackupMsg({ tone: 'bad', text: err instanceof Error ? err.message : 'Restore could not be read.' });
    } finally {
      setBackupBusy(false);
    }
  };

  const applyPendingRestore = async () => {
    if (!pendingRestore) return;
    setBackupBusy(true);
    setBackupMsg(null);
    try {
      try {
        const preFile = await buildFullBackup();
        const preName = `pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
        await browserSnapshots().write(preFile, preName);
      } catch (err) {
        setBackupMsg({ tone: 'bad', text: `Restore stopped — a pre-restore snapshot could not be saved first (${err instanceof Error ? err.message : 'snapshot failed'}). Nothing was changed.` });
        return;
      }
      const result = applyStaged(planRestore(pendingRestore.entries, localStorageStore(), 'replace'), localStorageStore());
      if (result.rolledBack) {
        setBackupMsg({ tone: 'bad', text: `Restore failed and was rolled back: ${result.error ?? 'write error'}` });
      } else {
        appendBackupHistory(pendingRestore.label, 0, result.applied.length);
        setBackupMsg({ tone: 'good', text: `Restored ${result.applied.length} keys from ${pendingRestore.label}.` });
        setPendingRestore(null);
        measure();
      }
    } finally {
      setBackupBusy(false);
    }
  };

  const restoreSnapshot = async (ref: string, name: string) => {
    setBackupBusy(true);
    try {
      const file = await browserSnapshots().read(ref);
      if (!file) {
        setBackupMsg({ tone: 'bad', text: 'That snapshot could not be read.' });
        return;
      }
      await stageRestore(file, name);
    } finally {
      setBackupBusy(false);
    }
  };

  const quotaPct = fp ? Math.min(100, Math.round((fp.bytes / QUOTA_ESTIMATE_BYTES) * 100)) : 0;
  const meterTone = quotaPct > 95 ? 'red' : quotaPct > 80 ? 'amber' : 'emerald';

  const severityIcon = { critical: TriangleAlert, warning: AlertTriangle, info: ShieldCheck } as const;
  const severityTone = { critical: 'bad', warning: 'warn', info: 'idle' } as const;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        Cloud database disconnected. ERP records are stored on this device. Use Backup & restore below to protect your data.
      </div>
      {staleBackup && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p>
            <strong>Backup is overdue.</strong>{' '}
            {staleBackup.lastAt > 0 ? (
              <>Last verified backup: {fmtTs(staleBackup.lastAt)} ({staleBackup.lostMinutes} min of work behind it). </>
            ) : (
              <>No verified backup exists on this device yet. </>
            )}
            {' '}
            {staleBackup.snapshotSaved
              ? 'An internal browser snapshot was saved automatically just now — download a full backup or save one to a folder as well.'
              : 'The automatic internal snapshot failed — please save a backup now.'}{' '}
            Downloaded and folder copies still need your click (browser permission).
          </p>
          <button type="button" onClick={() => setStaleBackup(null)} className={BTN_GHOST}>Dismiss</button>
        </div>
      )}
      <Toolbar>
        <button type="button" onClick={measure} className={BTN_GHOST}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh storage
        </button>
        <p className="text-[11px] text-muted-foreground">
          {scannedAt ? `Storage measured ${fmtTs(scannedAt)}` : 'Storage not measured yet'}
        </p>
        <p className="ml-auto text-[11px] text-muted-foreground">
          {entries ? `${emptyRegistered} registered keys holding no records` : '-'}
        </p>
      </Toolbar>
      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Panel
            title="Registered stores · biggest first"
            subtitle="The manifest keys that hold something on this device. Sizes match the Backup screen’s capacity gauge exactly."
            action={fp && <StatusChip tone={meterTone === 'red' ? 'bad' : meterTone === 'amber' ? 'warn' : 'good'} label={`${quotaPct}% of quota`} />}
            className="min-h-0 flex-1"
          >
            {!entries ? (
              <EmptyState
                icon={Database}
                title={error ? 'Storage could not be read' : 'Reading this device'}
                description={
                  error
                    ?? 'The audit runs entirely in the browser and cannot execute during server render. Storage is listed as soon as this tab loads it.'
                }
                action={error ? <button type="button" onClick={measure} className={BTN_GHOST}>Try again</button> : undefined}
              />
            ) : (
              <Table columns={auditColumns} caption="Registered localStorage keys on this device, largest first" ariaLabel="Registered storage keys" empty={filled.length === 0}>
                {filled.length === 0 && (
                  <tr>
                    <td colSpan={auditColumns.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No store has written anything yet" />
                    </td>
                  </tr>
                )}
                {filled.map((a) => (
                  <tr key={a.key} className={TABLE_ROW}>
                    <td className={TABLE_CELL}>
                      <p className="truncate font-semibold text-foreground" title={a.label}>{a.label}</p>
                      <p className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">{a.key}</p>
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{formatBytes(a.bytes)}</td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{a.rows}</td>
                    <td className={TABLE_CELL}>
                      <span className="block max-w-[150px] truncate text-muted-foreground" title={SHAPE_LABEL[a.shape]}>{SHAPE_LABEL[a.shape]}</span>
                    </td>
                    <td className={TABLE_CELL}>
                      <span className="flex flex-wrap gap-1">
                        {a.sensitive && <StatusChip tone="warn" label="Credentials inside" />}
                        {a.volatile && <StatusChip tone="idle" label="Session state" />}
                        {!a.sensitive && !a.volatile && <span className="text-[11px] text-muted-foreground">plain record</span>}
                      </span>
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>

          {entries && unregistered.length > 0 && (
            <Panel
              title="On the device, outside the manifest"
              subtitle="Backup will not copy these. Some belong here — a local UI preference is not data. A register that holds records belongs in the manifest."
            >
              <ul className="flex flex-col gap-1.5 p-3">
                {unregistered.map((a) => (
                  <li key={a.key} className="flex items-center justify-between gap-3 text-[11.5px]">
                    <span className="min-w-0 truncate font-mono text-foreground" title={a.key}>{a.key}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{formatBytes(a.bytes)}</span>
                    <StatusChip tone="warn" label="Unregistered" icon={ShieldAlert} />
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel title="Backup & restore" subtitle="Full backup of every registered store. Credential keys (staff PINs, sessions, API keys) are excluded and named in the file manifest.">
            <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-relaxed">
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={backupBusy} onClick={() => void runBackup('download')} className={BTN_GHOST}>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" /> Download full backup
                </button>
                <button type="button" disabled={backupBusy} onClick={() => void runBackup('snapshot')} className={BTN_GHOST}>
                  <Save className="h-3.5 w-3.5" aria-hidden="true" /> Save browser snapshot
                </button>
                <input
                  type="password"
                  value={backupPassphrase}
                  onChange={(e) => setBackupPassphrase(e.target.value)}
                  disabled={backupBusy}
                  placeholder="Passphrase for downloaded backup (optional)"
                  aria-label="Passphrase for downloaded backup (optional)"
                  autoComplete="new-password"
                  className="h-9 w-64 rounded-md border border-border bg-background px-3 text-[12px] text-foreground"
                />
                <label className={cn(BTN_GHOST, backupBusy && 'pointer-events-none opacity-50')}>
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" /> Restore from file…
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    disabled={backupBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      void f.text().then((text) => {
                        try {
                          return stageRestore(JSON.parse(text), f.name);
                        } catch {
                          setBackupMsg({ tone: 'bad', text: 'That file is not readable JSON.' });
                        }
                      });
                    }}
                  />
                </label>
              </div>
              {backupMsg && (
                <p role="status" className={backupMsg.tone === 'good' ? 'text-emerald-700' : 'text-red-600'}>{backupMsg.text}</p>
              )}
              {pendingRestore && (
                <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="text-amber-900">
                    Restore <strong>{pendingRestore.label}</strong> over this device? {Object.keys(pendingRestore.entries).length} keys will be replaced.
                  </p>
                  <div className="flex gap-2">
                    <button type="button" disabled={backupBusy} onClick={() => void applyPendingRestore()} className={BTN_GHOST}>Apply restore</button>
                    <button type="button" onClick={() => setPendingRestore(null)} className={BTN_GHOST}>Cancel</button>
                  </div>
                </div>
              )}
              {snapshots.length > 0 && (
                <ul className="flex flex-col gap-1.5">
                  {snapshots.map((s) => (
                    <li key={s.ref} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2">
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[11px] text-foreground" title={s.name}>{s.name}</span>
                        <span className="text-[10.5px] tabular-nums text-muted-foreground">{s.createdAt ? fmtTs(Date.parse(s.createdAt)) : ''} · {formatBytes(s.bytes)}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        <button type="button" disabled={backupBusy} onClick={() => void restoreSnapshot(s.ref, s.name)} className={BTN_GHOST} title="Stage this snapshot for restore">Restore</button>
                        <button
                          type="button"
                          disabled={backupBusy}
                          title="Delete snapshot"
                          aria-label={`Delete snapshot ${s.name}`}
                          onClick={() => void browserSnapshots().remove(s.ref).then(() => void loadSnapshots())}
                          className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-red-50 hover:text-red-600"
                        >
                          <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-muted-foreground">
                Restoring replaces the keys in the file and leaves everything else untouched. A failed write rolls every key back.
              </p>
              <p className="text-muted-foreground">
                By design, backups exclude staff PINs, integrations/API keys and sign-in sessions. On a new device, recreate staff accounts and PINs, re-enter integration/API keys, and sign in again — a restore cannot bring those back.
              </p>
            </div>
          </Panel>

          <Panel title="Capacity headroom" subtitle="Bytes measured against the ~5 MB per-origin figure the Backup screen warns with.">
            {fp && (
              <div className="flex flex-col gap-3 p-4">
                <div>
                  <div className="flex items-baseline justify-between text-[12px]">
                    <p className="font-bold tabular-nums text-foreground">{formatBytes(fp.bytes)}</p>
                    <p className="text-[11px] tabular-nums text-muted-foreground">{quotaPct}% of {formatBytes(QUOTA_ESTIMATE_BYTES)}</p>
                  </div>
                  <Meter value={fp.bytes} max={QUOTA_ESTIMATE_BYTES} tone={meterTone} className="mt-2 h-2" />
                </div>
                <dl className="flex flex-col gap-1.5 text-[11.5px]">
                  <Line term="Backup would carry" detail={fp ? formatBytes(fp.registeredBytes) : '—'} />
                  <Line term="Largest single store" detail={fp?.largest ? `${shorten(fp.largest.label)} · ${formatBytes(fp.largest.bytes)}` : 'none yet'} />
                  <Line term="Manifest keys not on this device" detail={fp ? `${fp.untouched.length} (never opened — empty on purpose, not lost)` : '—'} />
                  <Line
                    term="Payload shapes"
                    detail={fp ? `${fp.byShape.envelope} envelope · ${fp.byShape['bare-json']} bare · ${fp.byShape['not-json']} unreadable · ${fp.byShape.empty} blank` : '—'}
                  />
                </dl>
              </div>
            )}
          </Panel>

          <Panel
            title="Tabs that won’t see changes live"
            subtitle="Stores with no cross-tab storage listener: a second open tab keeps showing what it loaded until it reloads."
          >
            {tabLocal.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                {entries
                  ? 'None of these keys are on this device yet — nothing is split across tabs right now.'
                  : 'Checked once the device has been read.'}
              </p>
            ) : (
              <ul className="flex flex-col gap-2 p-2">
                {tabLocal.map((t) => (
                  <li key={t.key} className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 truncate font-mono text-[11px] font-semibold text-foreground">{t.key}</p>
                      <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">{formatBytes(t.bytes)}</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{t.note}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Backup recency" subtitle="RPO is measured against the last verified backup, never the last attempt.">
            {backup && (
              <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-relaxed">
                <div className="flex items-center justify-between gap-2">
                  <StatusChip
                    tone={!backup.verdictKnown && backup.lastVerifiedAt ? 'idle' : RPO_META[backup.status].tone}
                    label={!backup.verdictKnown && backup.lastVerifiedAt ? 'No target set' : RPO_META[backup.status].label}
                    icon={backup.status === 'protected' ? ShieldCheck : AlertTriangle}
                  />
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {backup.lastVerifiedAt ? `${backup.lostMinutes} min of work behind it` : 'no verified file'}
                  </span>
                </div>
                <p className="text-muted-foreground">
                  {backup.hasHistoryKey
                    ? `${backup.rows} history record${backup.rows === 1 ? '' : 's'} on this device. ${backup.reason}`
                    : 'The Backup tab has never written its history key on this device, so there is no recovery point to measure — the status above is arithmetic on that absence.'}
                </p>
                {backup.lastVerifiedAt && (
                  <p className="text-muted-foreground">A restore is estimated at {backup.restoreMinutes} minutes of work (flat model in backup-core).</p>
                )}
              </div>
            )}
          </Panel>

          <Panel
            title="Integrity scan"
            subtitle="Read-only sweep over every key: parse failures, duplicate ids, orphan ledger rows, negative stock."
          >
            {findings.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                {entries ? 'Nothing to report — every value scanned parses, and ids are unique.' : 'Runs after the first read of this device.'}
              </p>
            ) : (
              <ul className="flex flex-col gap-2 p-2">
                {findings.map((f, i) => (
                  <FindingRow key={`${f.key}-${i}`} finding={f} icons={severityIcon} tones={severityTone} />
                ))}
              </ul>
            )}
          </Panel>

          <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted-foreground">
            What this screen cannot know, by design: when any local key was last written. The persistence envelope stores
            version and data only — no timestamp — so the audit re-measures on demand instead of inventing clocks.

          </p>
        </Scroll>
      </div>
    </div>
  );
}

/* --------------------------------- pieces ---------------------------------- */

function Line({ term, detail }: { term: string; detail: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{term}</dt>
      <dd className="min-w-0 truncate text-right text-foreground" title={detail}>{detail}</dd>
    </div>
  );
}

function shorten(label: string) {
  return label.length > 40 ? `${label.slice(0, 39)}…` : label;
}

function FindingRow({
  finding,
  icons,
  tones,
}: {
  finding: Finding;
  icons: Record<Finding['severity'], typeof AlertTriangle>;
  tones: Record<Finding['severity'], 'bad' | 'warn' | 'idle'>;
}) {
  const Icon = icons[finding.severity];
  return (
    <li className="flex items-start gap-2.5 rounded-lg border border-border bg-background/60 p-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-[11.5px] leading-relaxed text-foreground">{finding.message}</p>
        <p className="mt-0.5 flex items-center gap-2 font-mono text-[10.5px] text-muted-foreground">
          {finding.key}
          <StatusChip tone={tones[finding.severity]} label={finding.severity} />
        </p>
      </div>
    </li>
  );
}

function entryBytesTotal(entries: KeyAudit[]): number {
  return entries.reduce((sum, e) => sum + e.bytes, 0);
}
