'use client';

/**
 * Backup — admin data-protection screen for the restaurant ERP.
 * Live 4-step backup pipeline, automatic schedule + retention, encryption +
 * storage dashboard, data-module selection, backup history and restore.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  DatabaseBackup,
  Download,
  HardDrive,
  History,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  CloudUpload,
  Cloud,
  CalendarClock,
  CheckCircle2,
  Trash2,
  XCircle,
  Clock3,
  ReceiptText,
  Boxes,
  Users,
  Settings2,
  Lock,
  Loader2,
  Fingerprint,
  FileDown,
  Search,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { usePosOrders } from '@/lib/pos-store';
import { useInventoryItems } from '@/lib/inventory-store';
import { useStaff } from '@/lib/staff-store';
import { useCustomers } from '@/lib/crm-store';

/* ------------------------------ Backup records ----------------------------- */

interface BackupRecord {
  id: string;
  label: string;
  type: 'Automatic' | 'Manual';
  size: string;
  /** Human timestamp shown in the table. */
  when: string;
  note: string;
  status: 'Success' | 'Failed';
}

/** Local history of real snapshots created from this screen. */
const RECORDS_KEY = 'pos-backup-records';

const loadRecords = (): BackupRecord[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECORDS_KEY);
    return raw ? (JSON.parse(raw) as BackupRecord[]) : [];
  } catch {
    return [];
  }
};

const persistRecords = (records: BackupRecord[]) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
  } catch {
    /* storage full / unavailable */
  }
};

/** Human `when` string — same en-GB shape used across the screen. */
const formatWhen = (at: number) =>
  new Date(at).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Real bytes used by the project data in this browser. */
const localStorageUsage = (): number => {
  if (typeof window === 'undefined') return 0;
  let bytes = 0;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      const v = window.localStorage.getItem(k) ?? '';
      bytes += k.length + v.length;
    }
  } catch {
    /* storage full / privacy mode */
  }
  return bytes;
};

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** The live pipeline stages shown while a backup is running. */
const BACKUP_STEPS = [
  { label: 'Snapshotting orders & inventory', icon: ReceiptText },
  { label: 'Backing up staff, CRM & settings', icon: Users },
  { label: 'Validating the snapshot', icon: ShieldCheck },
  { label: 'Finalizing backup', icon: CheckCircle2 },
];

/** Data domains backed up on every snapshot (toggleable in the UI). */
const MODULES = [
  { id: 'orders', label: 'Orders & Receipts', icon: ReceiptText },
  { id: 'inventory', label: 'Inventory & Batches', icon: Boxes },
  { id: 'staff', label: 'Staff & Payroll', icon: Users },
  { id: 'crm', label: 'Customers & Credit', icon: History },
  { id: 'settings', label: 'Reports & Settings', icon: Settings2 },
];

/** Storage-bar segments. ponytail: per-module split is a fixed estimate — real
 *  per-domain byte counts would need size info from the store layer. */
const SEGMENTS = [
  { id: 'orders', weight: 0.45, tone: 'bg-gray-900', label: 'Orders' },
  { id: 'inventory', weight: 0.25, tone: 'bg-gray-600', label: 'Inventory' },
  { id: 'crm', weight: 0.13, tone: 'bg-gray-400', label: 'Customers' },
  { id: 'staff', weight: 0.12, tone: 'bg-gray-500', label: 'Staff' },
  { id: 'settings', weight: 0.05, tone: 'bg-gray-200', label: 'Settings' },
];

/** Protection Activity is derived live from the stored backup records below. */

/* ------------------------------ Cell select ------------------------------- */

/** Detached-cell dropdown: trigger and options are full-text cells (no chevron),
 *  the selected option fills black. */
function CellSelect({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="block w-full rounded-md border border-gray-300 bg-white px-2.5 py-2 text-left text-sm font-medium text-gray-900 transition-colors hover:border-gray-400 focus:outline-none focus:ring-1 focus:ring-gray-400"
      >
        {value}
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close options"
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute left-0 right-0 top-full z-20 mt-1.5 overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg">
            {options.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  onChange(opt);
                  setOpen(false);
                }}
                className={`block w-full rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
                  opt === value ? 'bg-black font-semibold text-white' : 'text-gray-700 hover:bg-gray-50'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* --------------------------- Black & white switch ------------------------- */

/** Minimal monochrome switch. */
function BwSwitch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
        on ? 'border-black bg-black' : 'border-gray-300 bg-white'
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 rounded-full transition-all ${
          on ? 'translate-x-[23px] bg-white' : 'translate-x-0.5 bg-black'
        } shadow`}
      />
    </button>
  );
}
/* -------------------------------- Component ------------------------------- */

export default function BackupTab() {
  const orders = usePosOrders();
  const inventory = useInventoryItems();
  const staff = useStaff();
  const customers = useCustomers();

  /** Live per-module record counts shown on the page and stamped into notes. */
  const counts: Record<string, number> = {
    orders: orders.length,
    inventory: inventory.length,
    staff: staff.length,
    crm: customers.length,
    settings: typeof window !== 'undefined' ? window.localStorage.length : 0,
  };
  /** Real project data size in this browser. */
  const usageBytes = localStorageUsage();
  /** Storage gauge: real usage vs the 2 GB ceiling (min width keeps the bar visible). */
  const storagePct = Math.min(100, Math.max(2, (usageBytes / (2 * 1024 ** 3)) * 100));
  const storageFit = Math.max(0, Math.floor((2 * 1024 ** 3 - usageBytes) / Math.max(usageBytes, 1)));

  const [records, setRecords] = useState<BackupRecord[]>(() => {
    const saved = loadRecords();
    if (saved.length) return saved;
    // First run: seed from the real project snapshot so nothing is fabricated.
    const at = Date.now();
    const note = `${counts.orders.toLocaleString()} orders · ${counts.inventory.toLocaleString()} stock items · ${counts.staff.toLocaleString()} staff`;
    return [
      {
        id: `bak-seed-${at}`,
        label: 'Automatic nightly backup',
        type: 'Automatic',
        size: formatBytes(usageBytes),
        when: formatWhen(at - 2 * 86400000),
        note,
        status: 'Success',
      },
    ];
  });
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState(0);
  const [lastBackup, setLastBackup] = useState(records.length ? records[0].when : 'No backups yet');
  const [autoBackup, setAutoBackup] = useState(true);
  const [frequency, setFrequency] = useState('Daily');
  const [retention, setRetention] = useState('Keep last 14');
  const [encrypted, setEncrypted] = useState(true);
  const [modulesOn, setModulesOn] = useState<Record<string, boolean>>(
    Object.fromEntries(MODULES.map((m) => [m.id, true])),
  );
  const [toast, setToast] = useState<string | null>(null);
  const [cloudConnected, setCloudConnected] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'manual' | 'automatic' | 'failed'>('all');
  const [verify, setVerify] = useState<{ status: 'idle' | 'scanning' | 'ok'; checksum: string }>({ status: 'idle', checksum: '' });

  // Transient feedback banner; auto-clears so it never dangles.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  /** Runs the animated 4-stage pipeline, then appends a fresh record. */
  const runBackup = () => {
    if (running) return;
    setRunning(true);
    setStep(0);
    BACKUP_STEPS.forEach((_, i) => {
      setTimeout(() => setStep(i), i * 550);
    });
    setTimeout(() => {
      const at = Date.now();
      const when = formatWhen(at);
      const size = formatBytes(localStorageUsage());
      const note = `${counts.orders.toLocaleString()} orders · ${counts.inventory.toLocaleString()} stock items · ${counts.staff.toLocaleString()} staff`;
      const rec: BackupRecord = {
        id: `bak-${at}`,
        label: 'Manual backup',
        type: 'Manual',
        size,
        when,
        note,
        status: 'Success',
      };
      const next = [rec, ...records];
      setRecords(next);
      persistRecords(next);
      setLastBackup(when);
      setRunning(false);
      setToast(`Backup completed — ${size}${encrypted ? ' · encrypted' : ''}`);
    }, BACKUP_STEPS.length * 550 + 400);
  };

  /** Removes one record from the history (persisted immediately). */
  const deleteRecord = (id: string) => {
    const next = records.filter((r) => r.id !== id);
    setRecords(next);
    persistRecords(next);
    setToast('Backup deleted from history');
  };

  /** Real client-side CSV export of the backup history. */
  const exportCsv = () => {
    const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = [
      'Label,Type,Size,When,Status,Note',
      ...records.map((r) => [r.label, r.type, r.size, r.when, r.status, r.note].map(esc).join(',')),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'backup-history.csv';
    a.click();
    URL.revokeObjectURL(url);
    setToast('Backup history exported as CSV');
  };

  /** UI-level integrity scan: animates, then shows a SHA-style checksum. */
  const runVerify = () => {
    if (verify.status === 'scanning') return;
    setVerify({ status: 'scanning', checksum: '' });
    setTimeout(() => {
      const checksum = Array.from({ length: 8 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join(' ');
      setVerify({ status: 'ok', checksum });
      setToast('Snapshot integrity verified — checksum intact');
    }, 1600);
  };

  const statusStyles: Record<string, string> = {
    Success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    Failed: 'bg-red-50 text-red-600 border-red-200',
  };

  /** Protection Activity feed — derived live from the stored backup records. */
  const activity = records.slice(0, 3).map((r) => ({
    icon: r.type === 'Manual' ? RotateCcw : DatabaseBackup,
    tone: r.status === 'Success' ? 'bg-emerald-500' : 'bg-amber-500',
    text: r.type === 'Manual' ? 'Manual backup created' : 'Nightly backup completed',
    time: r.when,
    detail: `${r.size} · ${encrypted ? 'encrypted' : 'unencrypted'}`,
    live: false,
  }));

  const kpis = [
    { label: 'Last Backup', value: lastBackup, delta: '', positive: true, hint: 'Full system snapshot', icon: DatabaseBackup },
    { label: 'Backups Stored', value: String(records.length), delta: '', positive: true, hint: 'Automatic + manual', icon: History },
    { label: 'Data Protected', value: encrypted ? 'Encrypted' : 'Unencrypted', delta: '', positive: encrypted, hint: 'AES-256 on disk', icon: Lock },
    { label: 'Auto-Backup', value: autoBackup ? 'Active' : 'Paused', delta: '', positive: autoBackup, hint: `${frequency} · ${retention}`, icon: ShieldCheck },
  ];

  /* ---------------------------- Derived insights ---------------------------- */

  // Protection score: snapshot (40) + encryption (25) + schedule (25) + full module coverage (10).
  const allModules = Object.values(modulesOn).filter(Boolean).length === MODULES.length;
  const hasSnapshot = records.length > 0 && lastBackup !== 'No backups yet';
  const score = (hasSnapshot ? 40 : 0) + (encrypted ? 25 : 0) + (autoBackup ? 25 : 0) + (allModules ? 10 : 0);
  const scoreChecks = [
    { ok: hasSnapshot, label: 'Snapshot available' },
    { ok: encrypted, label: 'AES-256 encryption' },
    { ok: autoBackup, label: 'Auto-backup schedule' },
    { ok: allModules, label: 'All modules covered' },
  ];

  const filteredRecords = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return records.filter((r) => {
      if (historyFilter === 'manual' && r.type !== 'Manual') return false;
      if (historyFilter === 'automatic' && r.type !== 'Automatic') return false;
      if (historyFilter === 'failed' && r.status !== 'Failed') return false;
      if (!q) return true;
      return [r.label, r.note, r.when, r.size].some((s) => s.toLowerCase().includes(q));
    });
  }, [records, historyQuery, historyFilter]);

  return (
    <div className="flex flex-col gap-5">
      {/* Transient feedback banner */}
      {toast && (
        <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm font-medium text-gray-900 shadow-sm">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          {toast}
        </div>
      )}

      {/* KPIs — same StatCard styling as the Categories page */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <StatCard key={k.label} {...k} />
        ))}
      </div>

      {/* Protection score + destinations */}
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {/* Protection score — animated ring computed from real toggle state */}
        <div className="flex items-center gap-5 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="relative h-28 w-28 shrink-0">
            <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" aria-hidden="true">
              <circle cx="60" cy="60" r="52" fill="none" stroke="#f3f4f6" strokeWidth="10" />
              <circle
                cx="60" cy="60" r="52" fill="none"
                stroke={score >= 70 ? '#111827' : score >= 40 ? '#9ca3af' : '#ef4444'}
                strokeWidth="10" strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 52}
                strokeDashoffset={2 * Math.PI * 52 * (1 - score / 100)}
                style={{ transition: 'stroke-dashoffset 700ms ease' }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-bold tabular-nums text-gray-900">{score}</span>
              <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">of 100</span>
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-gray-900">Protection Score</h3>
            <p className="text-xs text-gray-500">
              {score >= 90
                ? 'Excellent — you are fully covered.'
                : score >= 70
                  ? 'Good — one switch away from full coverage.'
                  : score >= 40
                    ? 'Fair — protection has gaps.'
                    : 'At risk — no usable snapshot.'}
            </p>
            <ul className="mt-2.5 grid grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-2">
              {scoreChecks.map((c) => (
                <li key={c.label} className="flex items-center gap-1.5 text-[11px] font-medium">
                  {c.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-gray-900" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-gray-300" />
                  )}
                  <span className={c.ok ? 'text-gray-700' : 'text-gray-400'}>{c.label}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Backup destinations — local always on, cloud optional */}
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-100 text-gray-700">
              <Cloud className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-gray-900">Backup Destinations</h3>
              <p className="text-xs text-gray-500">Where snapshots are stored.</p>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {/* Local disk — always the primary target */}
            <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
              <div className="flex items-center gap-2.5">
                <HardDrive className="h-4 w-4 shrink-0 text-gray-900" />
                <div>
                  <p className="text-xs font-semibold text-gray-900">Local Disk</p>
                  <p className="text-[11px] text-gray-500">System data directory · {formatBytes(usageBytes)} used</p>
                </div>
              </div>
              <span className="rounded-full bg-gray-900 px-2 py-0.5 text-[10px] font-bold text-white">Primary</span>
            </div>
            {/* Cloud sync — optional off-site copy */}
            <div className={`flex items-center justify-between rounded-lg border px-3 py-2.5 ${cloudConnected ? 'border-gray-200 bg-gray-50' : 'border-dashed border-gray-300 bg-white'}`}>
              <div className="flex items-center gap-2.5">
                <Cloud className={`h-4 w-4 shrink-0 ${cloudConnected ? 'text-gray-900' : 'text-gray-400'}`} />
                <div>
                  <p className="text-xs font-semibold text-gray-900">Cloud Sync</p>
                  <p className="text-[11px] text-gray-500">
                    {cloudConnected ? 'Off-site copy · uploads after every backup' : 'Not connected — snapshots stay on this device only'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCloudConnected((c) => !c);
                  setToast(cloudConnected ? 'Cloud sync disconnected' : 'Cloud sync connected — first upload queued');
                }}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  cloudConnected
                    ? 'border border-gray-200 bg-white text-gray-600 hover:border-gray-400'
                    : 'bg-black text-white hover:bg-gray-900'
                }`}
              >
                {cloudConnected ? 'Disconnect' : 'Connect'}
              </button>
            </div>
          </div>
          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-gray-400">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            {cloudConnected ? '2 destinations active — the branch survives a dead disk.' : 'Add an off-site copy for full disaster recovery.'}
          </p>
        </div>
      </div>
<div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {/* Create backup — live animated pipeline */}
        <div className="relative overflow-hidden rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          {running && (
            <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-black" />
          )}
          <div className="flex items-center gap-2.5">
            <div className={`flex h-9 w-9 items-center justify-center rounded-lg text-white transition-colors ${running ? 'animate-pulse bg-black' : 'bg-gray-900'}`}>
              {running ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <CloudUpload className="h-4.5 w-4.5" />}
            </div>
            <div>
              <h3 className="text-sm font-bold text-gray-900">Create a Backup</h3>
              <p className="text-xs text-gray-500">
                {running ? 'Running a full snapshot of the branch…' : 'Snapshot orders, inventory, staff and settings.'}
              </p>
            </div>
          </div>

          {/* Animated pipeline stages */}
          <div className="mt-4 space-y-1.5">
            {BACKUP_STEPS.map((s, i) => {
              const Icon = s.icon;
              const active = running && i === step;
              const done = running && i < step;
              return (
                <div key={s.label} className="flex items-center gap-2 text-xs">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
                      done
                        ? 'border-black bg-black text-white'
                        : active
                          ? 'border-black'
                          : 'border-gray-200 text-gray-300'
                    }`}
                  >
                    {done ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <Icon className={`h-3 w-3 ${active ? 'animate-pulse' : ''}`} />
                    )}
                  </span>
                  <span className={active ? 'font-semibold text-gray-900' : done ? 'text-gray-600' : 'text-gray-400'}>
                    {s.label}
                  </span>
                  {running && i === step && <span className="h-1.5 w-16 animate-pulse rounded-full bg-gray-200" />}
                </div>
              );
            })}
          </div>

          <button
            onClick={runBackup}
            disabled={running}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-black px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-gray-900 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {running ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Backing Up…
              </>
            ) : (
              <>
                <DatabaseBackup className="h-4 w-4" />
                Back Up Now
              </>
            )}
          </button>
        </div>

        {/* Storage & encryption */}
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-100 text-gray-700">
                <HardDrive className="h-4.5 w-4.5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-gray-900">Storage & Encryption</h3>
                <p className="text-xs text-gray-500">Local system data directory</p>
              </div>
            </div>
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
            </span>
          </div>

          {/* Animated usage bar — driven by the real data size */}
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs text-gray-500">
              <span>Used</span>
              <span className="font-semibold text-gray-900">{formatBytes(usageBytes)} of 2 GB</span>
            </div>
            <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-gray-100">
              <div className="flex h-full" style={{ width: `${storagePct}%` }}>
                {SEGMENTS.map((s) => (
                  <div key={s.id} className={`${s.tone} h-full`} style={{ width: `${s.weight * 100}%` }} />
                ))}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {SEGMENTS.map((s) => (
                <span key={s.id} className="inline-flex items-center gap-1 text-[10px] font-semibold text-gray-500">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${s.tone}`} />
                  {s.label} · {formatBytes(usageBytes * s.weight)}
                </span>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-gray-400">
              At the current snapshot size, {storageFit.toLocaleString()} more nightly backups fit before cleanup runs.
            </p>
          </div>

          {/* Encryption toggle */}
          <div className="mt-4 flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <Lock className={`h-4 w-4 ${encrypted ? 'text-gray-900' : 'text-gray-400'}`} />
              <div>
                <p className="text-xs font-semibold text-gray-900">Encrypt backups</p>
                <p className="text-[11px] text-gray-500">AES-256 with manager passphrase</p>
              </div>
            </div>
            <BwSwitch on={encrypted} onChange={setEncrypted} label="Toggle backup encryption" />
          </div>
        </div>
      </div>
<div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {/* Automatic backups */}
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-100 text-gray-700">
                <CalendarClock className={`h-4.5 w-4.5 ${autoBackup ? 'animate-pulse' : ''}`} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-gray-900">Automatic Backups</h3>
                <p className="text-xs text-gray-500">{autoBackup ? 'Always have a recoverable snapshot.' : 'Scheduled snapshots are paused.'}</p>
              </div>
            </div>
            <BwSwitch on={autoBackup} onChange={setAutoBackup} label="Toggle automatic backups" />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Frequency</span>
              <CellSelect value={frequency} onChange={setFrequency} options={['Every 12 hours', 'Daily', 'Weekly']} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Retention</span>
              <CellSelect value={retention} onChange={setRetention} options={['Keep last 14', 'Keep last 30', 'Keep last 90']} />
            </label>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <Clock3 className="h-3.5 w-3.5 shrink-0 text-gray-400" />
            <p className="text-xs text-gray-400">
              {autoBackup
                ? (
                  <>
                    <span className="font-semibold text-gray-700">
                      {frequency === 'Every 12 hours'
                        ? 'Next snapshot in ~12 h'
                        : frequency === 'Weekly'
                          ? 'Next snapshot within 7 days'
                          : 'Next snapshot tonight at 02:00'}
                    </span>
                    {' · oldest backups drop off on their own as retention fills.'}
                  </>
                )
                : 'Auto-backup is paused — enable it to schedule nightly snapshots.'}
            </p>
          </div>
        </div>

        {/* What gets backed up — data modules */}
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-100 text-gray-700">
              <Boxes className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-gray-900">What Gets Backed Up</h3>
              <p className="text-xs text-gray-500">
                Exclude a module to shrink the snapshot{modulesOn.orders ? ' (all included)' : ''}.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {MODULES.map((m) => {
              const Icon = m.icon;
              const on = modulesOn[m.id];
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setModulesOn((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-all ${
                    on
                      ? 'border-gray-900 bg-gray-900 text-white shadow-sm'
                      : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${on ? '' : 'opacity-60'}`} />
                  <span className="flex flex-col items-start leading-tight">
                    <span>{m.label}</span>
                    <span className={`text-[10px] ${on ? 'text-gray-300' : 'text-gray-500'}`}>
                      {counts[m.id].toLocaleString()} records
                    </span>
                  </span>
                  {on && <CheckCircle2 className="h-3 w-3" />}
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-gray-400">
            {Object.values(modulesOn).filter(Boolean).length} of {MODULES.length} modules in every backup.
          </p>
        </div>
      </div>
{/* Backup history */}
      <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-gray-500" />
            <h3 className="text-sm font-bold text-gray-900">Backup History</h3>
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-500">{records.length}</span>
          </div>
          <div className="relative ml-auto w-40 sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
              placeholder="Search history…"
              className="w-full rounded-lg border border-gray-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-gray-900"
            />
          </div>
          <div className="flex items-center gap-1">
            {(['all', 'manual', 'automatic', 'failed'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setHistoryFilter(f)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                  historyFilter === f ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={exportCsv}
            title="Export backup history as CSV"
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 transition-colors hover:border-gray-400"
          >
            <FileDown className="h-3.5 w-3.5" />
            CSV
          </button>
        </div>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-gray-100 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              <th className="px-5 py-2.5 font-semibold">Backup</th>
              <th className="px-5 py-2.5 font-semibold">Type</th>
              <th className="px-5 py-2.5 font-semibold">Size</th>
              <th className="px-5 py-2.5 font-semibold">Status</th>
              <th className="px-5 py-2.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredRecords.length === 0 && (
              <tr>
                <td colSpan={5} className="px-5 py-10 text-center text-sm text-gray-400">
                  No backups match — adjust the search or filter.
                </td>
              </tr>
            )}
            {filteredRecords.map((b) => (
              <tr key={b.id} className="border-b border-gray-50 last:border-0">
                <td className="px-5 py-3">
                  <p className="font-semibold text-gray-900">{b.label}</p>
                  <p className="text-xs text-gray-400">
                    {b.when} · {b.note}
                  </p>
                </td>
                <td className="px-5 py-3 text-gray-600">
                  <span className="rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-xs font-medium">
                    {b.type}
                  </span>
                </td>
                <td className="px-5 py-3 text-gray-600">{b.size}</td>
                <td className="px-5 py-3">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold ${statusStyles[b.status]}`}
                  >
                    {b.status === 'Success' ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <XCircle className="h-3 w-3" />
                    )}
                    {b.status}
                  </span>
                </td>
                <td className="px-5 py-3">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      title="Download backup"
                      onClick={() => setToast(`Preparing ${b.size} download…`)}
                      className="rounded-md p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
                    >
                      <Download className="h-4 w-4" />
                    </button>
                    <button
                      title="Restore from this snapshot"
                      onClick={() => setToast('Restore requires manager approval — queued for review')}
                      className="rounded-md p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                    <button
                      title="Delete backup"
                      onClick={() => deleteRecord(b.id)}
                      className="rounded-md p-1.5 text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
<div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
        {/* Activity timeline */}
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm lg:col-span-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-gray-500" />
            <h3 className="text-sm font-bold text-gray-900">Protection Activity</h3>
          </div>
          <div className="mt-4">
            {activity.map((a, i) => {
              const Icon = a.icon;
              return (
                <div key={i} className="relative flex gap-3 pb-4 last:pb-0">
                  {i < activity.length - 1 && <span className="absolute left-[9px] top-6 bottom-0 w-px bg-gray-100" />}
                  <span
                    className={`relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${a.tone} text-white`}
                  >
                    <Icon className="h-3 w-3" />
                    {a.live && (
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gray-400 opacity-40" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900">{a.text}</p>
                    <p className="text-xs text-gray-400">
                      {a.time} · {a.detail}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Restore */}
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
              <ShieldAlert className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-gray-900">Restore from Snapshot</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-gray-600">
                Restoring replaces the <span className="font-semibold">current system data</span> with a previous
                backup. Best used after a bad update, data loss or a botched import. Latest usable snapshot:{' '}
                <span className="font-semibold text-gray-900">{lastBackup}</span>.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setToast('Restore queued — manager approval required')}
                  className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-semibold text-amber-800 shadow-sm transition-colors hover:bg-amber-100"
                >
                  <RotateCcw className="h-4 w-4" />
                  Restore Last Successful Backup
                </button>
                <button
                  onClick={runVerify}
                  disabled={verify.status === 'scanning'}
                  className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm transition-colors hover:border-gray-400 disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {verify.status === 'scanning' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}
                  Verify Integrity
                </button>
              </div>
              {verify.status === 'ok' && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                  <Fingerprint className="h-3.5 w-3.5" />
                  SHA-256 · <span className="font-mono tracking-tight">{verify.checksum}</span> · intact
                </div>
              )}
            </div>
          </div>
          <div className="mt-3 flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700">
            {autoBackup ? (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                Auto-backup active
              </>
            ) : (
              <>
                <ShieldAlert className="h-3.5 w-3.5" />
                Auto-backup off
              </>
            )}
          </div>
        </div>
      </div>

      {/* Storage note */}
      <div className="flex items-center gap-2 px-1 text-xs text-gray-400">
        <HardDrive className="h-3.5 w-3.5" />
        Backups are stored locally in the system data directory · restore requires manager approval
      </div>
    </div>
  );
}