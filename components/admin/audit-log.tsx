'use client';

/**
 * Admin → Audit Log
 *
 * Standalone audit-trail screen: severity-coded timeline grouped by day,
 * KPI strip, expandable entries with field-level change diffs, and
 * UI-level search / severity / module filters.
 *
 * UI-level only: every entry is mock data — no store or backend wiring yet.
 * `ponytail:` upgrade path — swap MOCK_ENTRIES for a server feed and move the
 * filter state to the URL once real audit events exist.
 */

import { useMemo, useState } from 'react';
import {
  AlertTriangle, ChevronDown, ClipboardList, Download, KeyRound, Landmark, PackagePlus,
  Receipt, Search, Settings, ShieldCheck, UserPlus, UtensilsCrossed,
} from 'lucide-react';

type Severity = 'critical' | 'warning' | 'success' | 'info';
type DayKey = 'today' | 'yesterday' | 'earlier';

interface AuditEntry {
  id: string;
  day: DayKey;
  time: string;
  actor: { name: string; role: string };
  action: string;
  detail: string;
  severity: Severity;
  module: string;
  meta: { device: string; ip: string; ref: string };
  changes?: Array<{ field: string; from: string; to: string }>;
}

const MODULE_LABELS: Record<string, string> = {
  pos: 'POS Orders',
  inventory: 'Inventory',
  catalog: 'Catalog',
  staff: 'Staff',
  security: 'Security',
  settings: 'Settings',
  finance: 'Finance',
};

const SEVERITY_STYLES: Record<Severity, { chip: string; node: string; icon: string; label: string }> = {
  critical: { chip: 'bg-red-50 text-red-700 ring-1 ring-red-200', node: 'bg-red-50 ring-red-200', icon: 'text-red-600', label: 'Critical' },
  warning: { chip: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200', node: 'bg-amber-50 ring-amber-200', icon: 'text-amber-600', label: 'Warning' },
  success: { chip: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', node: 'bg-emerald-50 ring-emerald-200', icon: 'text-emerald-600', label: 'Success' },
  info: { chip: 'bg-gray-100 text-gray-700 ring-1 ring-gray-200', node: 'bg-gray-100 ring-gray-200', icon: 'text-gray-600', label: 'Info' },
};

const DAY_LABELS: Record<DayKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  earlier: 'Earlier this week',
};

const MOCK_ENTRIES: AuditEntry[] = [
  {
    id: 'a-1042', day: 'today', time: '2:41 PM',
    actor: { name: 'Imran Sheikh', role: 'Manager' },
    action: 'Order voided after billing', severity: 'critical', module: 'pos',
    detail: 'Voided order #ORD-2847 (PKR 3,450) with manager override. Reason: duplicate ticket printed twice.',
    meta: { device: 'Register 02 · Chrome', ip: '192.168.1.24', ref: 'ORD-2847' },
    changes: [{ field: 'Order status', from: 'Paid', to: 'Voided' }],
  },
  {
    id: 'a-1041', day: 'today', time: '2:12 PM',
    actor: { name: 'Sana Malik', role: 'Cashier' },
    action: 'Discount override applied', severity: 'warning', module: 'pos',
    detail: 'Applied 15% staff-meal discount on order #ORD-2844 without a linked employee badge.',
    meta: { device: 'Register 01 · Chrome', ip: '192.168.1.31', ref: 'ORD-2844' },
  },
  {
    id: 'a-1040', day: 'today', time: '1:58 PM',
    actor: { name: 'Imran Sheikh', role: 'Manager' },
    action: 'Recipe cost updated', severity: 'info', module: 'catalog',
    detail: 'Updated ingredient cost for Chicken Biryani after supplier price change.',
    meta: { device: 'Back office · Edge', ip: '192.168.1.10', ref: 'RCP-118' },
    changes: [
      { field: 'Chicken (per kg)', from: 'PKR 720', to: 'PKR 765' },
      { field: 'Plate cost', from: 'PKR 284', to: 'PKR 301' },
    ],
  },
  {
    id: 'a-1039', day: 'today', time: '1:30 PM',
    actor: { name: 'Adnan Raza', role: 'Inventory' },
    action: 'Stock received against PO-77', severity: 'success', module: 'inventory',
    detail: 'Received 24 kg chicken, 10 L cooking oil and 60 burger buns from K&N Fresh.',
    meta: { device: 'Tablet · Android', ip: '192.168.1.42', ref: 'PO-77' },
  },
  {
    id: 'a-1038', day: 'today', time: '12:47 PM',
    actor: { name: 'Hina Yousaf', role: 'Cashier' },
    action: 'Shift opened on Register 03', severity: 'success', module: 'finance',
    detail: 'Opening float declared: PKR 8,000. Drawer count matched on open.',
    meta: { device: 'Register 03 · Chrome', ip: '192.168.1.35', ref: 'SHIFT-212' },
  },
  {
    id: 'a-1037', day: 'today', time: '11:04 AM',
    actor: { name: 'Unknown device', role: '—' },
    action: 'Failed sign-in x3 on admin account', severity: 'critical', module: 'security',
    detail: 'Three consecutive wrong passwords for "imran@bffb.pk" from an unrecognized device. Account locked for 15 minutes.',
    meta: { device: 'Unknown · Firefox', ip: '39.51.20.187', ref: 'AUTH-5581' },
  },
  {
    id: 'a-1036', day: 'today', time: '10:31 AM',
    actor: { name: 'Imran Sheikh', role: 'Manager' },
    action: 'Tax rate changed on Dine-in category', severity: 'warning', module: 'settings',
    detail: 'GST applied to the dine-in menu category was changed ahead of Friday filing.',
    meta: { device: 'Back office · Edge', ip: '192.168.1.10', ref: 'TAX-04' },
    changes: [{ field: 'GST rate', from: '8%', to: '8.5%' }],
  },
  {
    id: 'a-1035', day: 'yesterday', time: '9:12 PM',
    actor: { name: 'Imran Sheikh', role: 'Manager' },
    action: 'Day closed — Z report generated', severity: 'success', module: 'finance',
    detail: 'Cash drawer counted: PKR 46,320 against expected PKR 46,320. Variance PKR 0.',
    meta: { device: 'Back office · Edge', ip: '192.168.1.10', ref: 'Z-88' },
  },
  {
    id: 'a-1034', day: 'yesterday', time: '6:55 PM',
    actor: { name: 'Adnan Raza', role: 'Inventory' },
    action: 'Wastage logged — 2.5 kg Chicken Karahi', severity: 'warning', module: 'inventory',
    detail: 'Spoilage recorded for prep area chiller. Reason logged: compressor failure overnight.',
    meta: { device: 'Tablet · Android', ip: '192.168.1.42', ref: 'WST-91' },
  },
  {
    id: 'a-1033', day: 'yesterday', time: '5:20 PM',
    actor: { name: 'Sana Malik', role: 'Cashier' },
    action: 'Refund issued — PKR 1,180', severity: 'critical', module: 'pos',
    detail: 'Cash refund on order #ORD-2790 after customer complaint. Manager PIN verified.',
    meta: { device: 'Register 01 · Chrome', ip: '192.168.1.31', ref: 'ORD-2790' },
    changes: [{ field: 'Order status', from: 'Paid', to: 'Refunded' }],
  },
  {
    id: 'a-1032', day: 'yesterday', time: '3:48 PM',
    actor: { name: 'Imran Sheikh', role: 'Manager' },
    action: 'New staff account created', severity: 'info', module: 'staff',
    detail: 'Created cashier account for Bilal Ahmed with Register 01/02 access, 10 AM–6 PM shift.',
    meta: { device: 'Back office · Edge', ip: '192.168.1.10', ref: 'EMP-067' },
  },
  {
    id: 'a-1031', day: 'yesterday', time: '11:26 AM',
    actor: { name: 'Imran Sheikh', role: 'Manager' },
    action: 'Combo deal price edited', severity: 'info', module: 'catalog',
    detail: 'Iftaar Family Deal repriced for the weekend promotion window.',
    meta: { device: 'Back office · Edge', ip: '192.168.1.10', ref: 'CMB-12' },
    changes: [{ field: 'Deal price', from: 'PKR 2,499', to: 'PKR 2,299' }],
  },
  {
    id: 'a-1030', day: 'earlier', time: 'Mon, 8:03 PM',
    actor: { name: 'Hina Yousaf', role: 'Cashier' },
    action: 'Receipt printer offline detected', severity: 'warning', module: 'settings',
    detail: 'Register 02 printer stopped responding mid-shift; orders routed to Register 01 printer.',
    meta: { device: 'Register 02 · Chrome', ip: '192.168.1.24', ref: 'PRT-02' },
  },
  {
    id: 'a-1029', day: 'earlier', time: 'Mon, 7:15 AM',
    actor: { name: 'System', role: 'Automated' },
    action: 'Nightly backup completed', severity: 'success', module: 'settings',
    detail: 'Full backup (orders, catalog, inventory) encrypted and uploaded. 1.2 GB, 4 min 12 s.',
    meta: { device: 'Server job · cron', ip: '127.0.0.1', ref: 'BAK-114' },
  },
];

const MODULE_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  pos: Receipt,
  inventory: PackagePlus,
  catalog: UtensilsCrossed,
  staff: UserPlus,
  security: KeyRound,
  settings: Settings,
  finance: Landmark,
};

function initials(name: string) {
  return name.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');
}

const FILTER_SEVERITIES: Array<{ id: Severity | 'all'; label: string }> = [
  { id: 'all', label: 'All events' },
  { id: 'critical', label: 'Critical' },
  { id: 'warning', label: 'Warnings' },
  { id: 'success', label: 'Success' },
  { id: 'info', label: 'Info' },
];

export default function AuditLog() {
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState<Severity | 'all'>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [expanded, setExpanded] = useState<string | null>(null);

  const kpis = useMemo(
    () => ({
      total: MOCK_ENTRIES.length,
      critical: MOCK_ENTRIES.filter((e) => e.severity === 'critical').length,
      warning: MOCK_ENTRIES.filter((e) => e.severity === 'warning').length,
      actors: new Set(MOCK_ENTRIES.filter((e) => e.actor.name !== 'System' && e.actor.name !== 'Unknown device').map((e) => e.actor.name)).size,
    }),
    [],
  );

  const counts = useMemo(() => {
    const bySev: Record<string, number> = { all: MOCK_ENTRIES.length };
    for (const e of MOCK_ENTRIES) bySev[e.severity] = (bySev[e.severity] ?? 0) + 1;
    return bySev;
  }, []);

  const modules = useMemo(() => Array.from(new Set(MOCK_ENTRIES.map((e) => e.module))), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MOCK_ENTRIES.filter((e) => {
      if (severity !== 'all' && e.severity !== severity) return false;
      if (moduleFilter !== 'all' && e.module !== moduleFilter) return false;
      if (!q) return true;
      return [e.action, e.detail, e.actor.name, e.meta.ref, MODULE_LABELS[e.module] ?? e.module]
        .some((s) => s.toLowerCase().includes(q));
    });
  }, [query, severity, moduleFilter]);

  const groups = (['today', 'yesterday', 'earlier'] as DayKey[])
    .map((day) => ({ day, entries: filtered.filter((e) => e.day === day) }))
    .filter((g) => g.entries.length > 0);

  return (
    <div className="flex flex-col gap-5" style={{ fontFamily: 'Rubik, sans-serif' }}>
      {/* Intro */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <p className="max-w-2xl text-sm text-gray-600">
            Tamper-evident trail of every sensitive action — voids, refunds, price edits,
            sign-ins and system jobs, newest first.
          </p>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1.5 text-[12px] font-semibold text-gray-500">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            Live tail
          </span>
        </div>
        <button className="flex shrink-0 items-center gap-1.5 rounded-md bg-black px-4 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-gray-900">
          <Download className="h-4 w-4" />
          Export
        </button>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gray-100">
            <ClipboardList className="h-5 w-5 text-gray-700" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Events · 7 days</p>
            <p className="text-xl font-bold text-gray-900">{kpis.total}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50">
            <AlertTriangle className="h-5 w-5 text-red-600" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Critical</p>
            <p className="text-xl font-bold text-red-600">{kpis.critical}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Warnings</p>
            <p className="text-xl font-bold text-amber-600">{kpis.warning}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gray-900">
            <ShieldCheck className="h-5 w-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Active actors</p>
            <p className="text-xl font-bold text-gray-900">{kpis.actors}</p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm md:flex-row md:items-center">
        <div className="relative w-full md:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search action, actor, reference…"
            className="w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 outline-none transition-all duration-150 placeholder:text-gray-400 focus:border-gray-900"
          />
        </div>
        <div className="flex flex-1 flex-wrap items-center gap-1.5">
          {FILTER_SEVERITIES.map((f) => {
            const active = severity === f.id;
            return (
              <button
                key={f.id}
                onClick={() => setSeverity(f.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors duration-150 ${
                  active ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {f.label}
                <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold ${active ? 'bg-white/20 text-white' : 'bg-white text-gray-500'}`}>
                  {counts[f.id] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-[13px] font-semibold text-gray-700 outline-none transition-colors duration-150 focus:border-gray-900"
        >
          <option value="all">All modules</option>
          {modules.map((m) => (
            <option key={m} value={m}>{MODULE_LABELS[m] ?? m}</option>
          ))}
        </select>
      </div>

      {/* Timeline — grouped by day, severity-coded, expandable diffs */}
      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-dashed border-gray-200 bg-white py-16 text-center shadow-sm">
          <ClipboardList className="h-8 w-8 text-gray-300" />
          <p className="text-sm font-semibold text-gray-700">No events match your filters</p>
          <p className="text-xs text-gray-400">Try a different search term, severity or module.</p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.day} className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2.5">
              <h3 className="text-[13px] font-bold uppercase tracking-wide text-gray-500">{DAY_LABELS[group.day]}</h3>
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-bold text-gray-500">{group.entries.length}</span>
              <div className="h-px flex-1 bg-gray-100" />
            </div>
            <div className="flex flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
              {group.entries.map((entry, i) => {
                const ModuleIcon = MODULE_ICON[entry.module] ?? ClipboardList;
                const sev = SEVERITY_STYLES[entry.severity];
                const open = expanded === entry.id;
                return (
                  <div key={entry.id} className={i > 0 ? 'border-t border-gray-100' : undefined}>
                    <button
                      onClick={() => setExpanded(open ? null : entry.id)}
                      className="flex w-full items-start gap-4 px-5 py-4 text-left transition-colors duration-150 hover:bg-gray-50"
                    >
                      <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ${sev.node}`}>
                        <ModuleIcon className={`h-4 w-4 ${sev.icon}`} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-gray-900">{entry.action}</span>
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${sev.chip}`}>{sev.label}</span>
                          <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-500">{MODULE_LABELS[entry.module] ?? entry.module}</span>
                        </div>
                        <p className="mt-1 text-[13px] leading-snug text-gray-600">{entry.detail}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-400">
                          <span className="font-semibold text-gray-600">{entry.time}</span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-900 text-[9px] font-bold text-white">{initials(entry.actor.name)}</span>
                            <span className="font-medium text-gray-600">{entry.actor.name}</span>
                            <span>· {entry.actor.role}</span>
                          </span>
                          <span>{entry.meta.device}</span>
                          <span>IP {entry.meta.ip}</span>
                          <span className="font-mono tracking-tight">{entry.meta.ref}</span>
                        </div>
                      </div>
                      <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && entry.changes && entry.changes.length > 0 && (
                      <div className="px-5 pb-4">
                        <div className="rounded-xl bg-gray-50 p-4 ring-1 ring-gray-100">
                          <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wide text-gray-400">Field changes</p>
                          <ul className="flex flex-col gap-2">
                            {entry.changes.map((c) => (
                              <li key={c.field} className="flex flex-wrap items-center gap-2 text-[12px]">
                                <span className="w-40 shrink-0 font-semibold text-gray-600">{c.field}</span>
                                <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] text-red-600 line-through ring-1 ring-gray-200">{c.from}</span>
                                <span className="text-gray-300">→</span>
                                <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] text-emerald-700 ring-1 ring-gray-200">{c.to}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}


