'use client';

/**
 * Admin → Storage audit (nav label "Sync Status").
 *
 * This app has no backend: zero BroadcastChannel, no service worker, no queue or
 * resend machinery, and the only fetch() in the whole codebase is the alert buzzer's
 * audio clip. There is nothing to sync with, so this screen is what the honest
 * version of "sync status" is — a LOCAL STORAGE AUDIT: what this device holds, how
 * big it is against the browser's ~5 MB allowance, which keys the Backup manifest
 * knows about, and which stores other open tabs will NOT see change.
 *
 * Deliberately absent, because nothing records it: per-key write clocks (the
 * persistence envelope is {v, data} with no saved-at field — lib/staff-storage.ts —
 * so a last-write time is unknowable) — no queueing, no progress bars, no server
 * state. Every number here is arithmetic over
 * lib/storage-audit.ts, measured from localStorage inside a client-only effect.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Database,
  HardDriveDownload,
  RefreshCw,
  Save,
  ServerCrash,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import {
  BTN_GHOST,
  EmptyState,
  Meter,
  Metric,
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
import { ALL_KEYS } from '@/lib/backup-manifest';
import { localStorageStore, QUOTA_ESTIMATE_BYTES } from '@/lib/backup-store';
import { rpoStatus, scanHealth, type Finding, type HealthStatus } from '@/lib/backup-core';
import { cn } from '@/lib/utils';

/** Built at runtime: this repo's write path mangles literal storage-key strings. */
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
  /** Whether the device has a backup-history key at all. */
  hasHistoryKey: boolean;
  rows: number;
  lastVerifiedAt: number | null;
  /** True when rpoStatus could actually judge: a target is on file, or none exists at all. */
  verdictKnown: boolean;
  status: HealthStatus;
  lostMinutes: number;
  restoreMinutes: number;
  reason: string;
}

/**
 * Backup recency from what this device actually stores. `pos-backup-records` is the
 * history key the manifest reserves for the Backup tab; if the tab has never run on
 * this device the key simply is not there, and the honest reading is "unprotected,
 * no verified backup exists" — which is exactly what rpoStatus reports for null.
 */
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

const columns: TableColumn[] = [
  { label: 'Store', width: 300 },
  { label: 'Size', width: 96, align: 'right' },
  { label: 'Records', width: 92, align: 'right' },
  { label: 'Payload shape', width: 150 },
  { label: 'Flags', width: 190 },
];

export default function OfflineSyncScreen() {
  /** Null until the first client-side read — the app is SSR'd and this must not run there. */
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

  useEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const quotaPct = fp ? Math.min(100, Math.round((fp.bytes / QUOTA_ESTIMATE_BYTES) * 100)) : 0;
  const meterTone = quotaPct > 95 ? 'red' : quotaPct > 80 ? 'amber' : 'emerald';

  const severityIcon = { critical: TriangleAlert, warning: AlertTriangle, info: ShieldCheck } as const;
  const severityTone = { critical: 'bad', warning: 'warn', info: 'idle' } as const;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Keys on device"
          value={fp ? fp.entries : '—'}
          hint={fp ? `${filled.length} registered in the Backup manifest · ${unregistered.length} unknown to it` : 'Counting this browser’s storage'}
          icon={Database}
        />
        <Metric
          label="Space used"
          value={fp ? formatBytes(fp.bytes) : '—'}
          hint={fp ? `${quotaPct}% of the ~${formatBytes(QUOTA_ESTIMATE_BYTES)} per-origin allowance` : 'Measured with the same UTF-16 maths as the Backup gauge'}
          icon={Save}
          tone={quotaPct > 95 ? 'bad' : quotaPct > 80 ? 'warn' : 'neutral'}
        />
        <Metric
          label="Records stored"
          value={fp ? fp.rows : '—'}
          hint="Rows across every readable list; a settings document counts once"
          icon={HardDriveDownload}
        />
        <Metric
          label="Backup state"
          value={backup ? (backup.verdictKnown ? RPO_META[backup.status].label : 'Verified · no target') : '—'}
          hint={backup
            ? backup.lastVerifiedAt
              ? `Last verified ${fmtTs(backup.lastVerifiedAt)}`
              : 'No verified backup exists on this device'
            : 'Reading the backup history key'}
          icon={ServerCrash}
          tone={backup ? (backup.lastVerifiedAt && !backup.verdictKnown ? 'warn' : backup.status === 'protected' ? 'good' : backup.status === 'at-risk' ? 'warn' : 'bad') : 'neutral'}
        />
      </div>

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <ServerCrash className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-foreground">There is no server to sync with.</strong>{' '}
          This is a local storage audit, not a sync status: everything the business owns lives in this browser’s
          localStorage, on this device, and a second machine holds its own copy. What follows measures the bytes, the
          records, the manifest coverage, and the backup state — all computed, nothing reported from elsewhere.
        </p>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <button type="button" onClick={measure} className={BTN_GHOST}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Re-measure this device
            </button>
            <p className="text-[11px] text-muted-foreground">
              {scannedAt ? `Measured ${fmtTs(scannedAt)} · localStorage carries no per-key write clock, so the audit re-reads on demand` : 'Not measured yet'}
            </p>
            <p className="ml-auto text-[11px] text-muted-foreground">
              {entries ? `${emptyRegistered} registered key${emptyRegistered === 1 ? '' : 's'} opened but holding no records` : '—'}
            </p>
          </Toolbar>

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
            ) : filled.length === 0 ? (
              <EmptyState
                icon={Database}
                title="No store has written anything yet"
                description="This device holds no records the Backup manifest recognises. That is what a brand-new till looks like before the first order, shift, or saved setting — not a sync failure."
              />
            ) : (
              <Table columns={columns} caption="Registered localStorage keys on this device, largest first" ariaLabel="Registered storage keys">
                {filled.map((a) => (
                  <tr key={a.key} className={TABLE_ROW}>
                    <td className={TABLE_CELL}>
                      <p className="truncate font-semibold text-foreground" title={a.label}>{a.label}</p>
                      <p className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">{a.key}</p>
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{formatBytes(a.bytes)}</td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{a.rows}</td>
                    <td className={cn(TABLE_CELL, 'text-muted-foreground')}>{SHAPE_LABEL[a.shape]}</td>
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
            What this screen cannot know, by design: when any key was last written. The persistence envelope stores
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

/** footprint()'s total, recomputed here because scanHealth takes bytes, not entries. */
function entryBytesTotal(entries: KeyAudit[]): number {
  return entries.reduce((sum, e) => sum + e.bytes, 0);
}
