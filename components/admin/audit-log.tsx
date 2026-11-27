'use client';

/**
 * Admin → Audit Log
 *
 * The house list page, same as Reservations and the Credit Ledger: a `StatCard`
 * strip, one toolbar card carrying the search and the two filter dropdowns, then a
 * single bordered table with a sticky black head and `LiveEmptyState`.
 *
 * Reads `rms:staff-activity`, which is owned by `lib/audit-store.ts` — a module with
 * no store imports, because every store that records events already sits upstream of
 * `lib/staff-store.ts` and an import back the other way would close a cycle.
 *
 * Coverage is whatever called `logActivity`: staff, attendance, payroll, roles and
 * sign-ins; order cancellations and business settings; credit-ledger movements and
 * gift-card voids; and the stock-adjust / count / transfer writers in
 * `lib/inventory-store.ts`. Catalog edits, wastage, supplier payments and the
 * purchase-order writers still record nothing, so no event from them can appear here.
 */

import { useEffect, useMemo, useState } from 'react';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import { AlertTriangle, ClipboardList, Search, ShieldCheck, Users } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Badge } from '@/components/inventory/inventory-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { useStaff } from '@/lib/staff-store';
import { useActivity, type ActivityEntry } from '@/lib/audit-store';
import { ROLE_META, fullName, type StaffMember } from '@/components/staff/staff-data';

type Severity = 'critical' | 'warning' | 'success' | 'info';
type DayKey = 'today' | 'yesterday' | 'earlier';

interface AuditEntry {
  id: string;
  day: DayKey;
  /** Epoch ms, kept alongside the display text so the CSV sorts chronologically. */
  ts: number;
  time: string;
  actor: { name: string; role: string };
  action: string;
  detail: string;
  severity: Severity;
  module: string;
}

const MODULE_LABELS: Record<string, string> = {
  pos: 'POS Orders',
  inventory: 'Inventory',
  catalog: 'Catalog',
  staff: 'Staff',
  security: 'Security',
  settings: 'Settings',
  finance: 'Finance',
  foh: 'Front of House',
};

/** Solid tiles on purpose — the same recipe the inventory tables' status badges use. */
const SEVERITY_CHIP: Record<Severity, string> = {
  critical: 'bg-red-600 text-white ring-1 ring-red-600',
  warning: 'bg-amber-500 text-white ring-1 ring-amber-500',
  success: 'bg-emerald-600 text-white ring-1 ring-emerald-600',
  info: 'bg-gray-600 text-white ring-1 ring-gray-600',
};

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  warning: 'Warning',
  success: 'Success',
  info: 'Info',
};

const DAY_LABELS: Record<DayKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  earlier: 'Earlier this week',
};

/** Real actions only: the trail is whatever `logActivity()` was called with. */
const MODULE_BY_ACTION: Record<string, string> = {
  login: 'security',
  logout: 'security',
  'Granted permission': 'security',
  'Revoked permission': 'security',
  'Payroll finalized': 'finance',
  'Payroll reopened': 'finance',
  'Attendance rules changed': 'settings',
};

const SEVERITY_BY_ACTION: Record<string, Severity> = {
  'Removed staff': 'critical',
  'Deactivated staff': 'warning',
  'Revoked permission': 'warning',
  'Attendance cleared': 'warning',
  'Leave rejected': 'warning',
  'Payroll reopened': 'warning',
  'Removed shift': 'warning',
  'Deleted shift template': 'warning',
  'Attendance rules changed': 'warning',
  'Reactivated staff': 'success',
  'Granted permission': 'success',
  'Leave approved': 'success',
  'Payroll finalized': 'success',
  'Added staff': 'success',
  'Added shift': 'success',
  'Created shift template': 'success',
  login: 'success',
};

const DAY_MS = 86_400_000;

function dayBucket(ts: number, todayStart: number): DayKey {
  if (ts >= todayStart) return 'today';
  if (ts >= todayStart - DAY_MS) return 'yesterday';
  return 'earlier';
}

/** "2:41 PM" for today/yesterday, "Mon, 8:03 PM" beyond that. */
function timeLabel(ts: number, day: DayKey) {
  const opts: Intl.DateTimeFormatOptions =
    day === 'earlier'
      ? { weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }
      : { hour: 'numeric', minute: '2-digit', hour12: true };
  return new Date(ts).toLocaleString('en-US', opts);
}

/**
 * A row carries only what `ActivityEntry` actually holds — the store records no
 * device, IP or field-level diff. An `actorId` that no longer resolves prints
 * the same 'System' the Staff module's own audit list uses.
 *
 * `range` is the header's day filter. With none supplied the list is unbounded;
 * the admin panel always supplies one, and its default 'Last 7 Days' matches the
 * seven-day tail this screen used to hard-code.
 */
function toRows(activity: ActivityEntry[], staff: StaffMember[], range?: RangeId): AuditEntry[] {
  const period = range === undefined ? undefined : getListWindow(range);
  const cutoff = period ? period.start : 0;
  const ceiling = period ? period.end : Infinity;
  const todayStart = new Date().setHours(0, 0, 0, 0);
  return activity
    .filter((e) => e.ts >= cutoff && e.ts <= ceiling)
    .map((e) => {
      const member = staff.find((s) => s.id === e.actorId);
      const day = dayBucket(e.ts, todayStart);
      return {
        id: e.id,
        day,
        ts: e.ts,
        time: timeLabel(e.ts, day),
        actor: {
          name: member ? fullName(member) : 'System',
          role: member
            ? (ROLE_META as Record<string, { label: string }>)[member.role]?.label ?? '—'
            : '—',
        },
        action: e.action,
        detail: e.detail,
        // Stored first: a writer names its own module and severity now. The name maps
        // below are only the fallback for entries written before the trail carried them.
        severity: e.severity ?? SEVERITY_BY_ACTION[e.action] ?? 'info',
        module: e.module ?? MODULE_BY_ACTION[e.action] ?? 'staff',
      };
    });
}

const SEVERITY_FILTERS: Array<{ id: Severity | 'all'; label: string }> = [
  { id: 'all', label: 'All events' },
  { id: 'critical', label: 'Critical' },
  { id: 'warning', label: 'Warnings' },
  { id: 'success', label: 'Success' },
  { id: 'info', label: 'Info' },
];

const COLUMNS = 7;

export default function AuditLog({ range }: { range?: RangeId }) {
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState<Severity | 'all'>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');

  const activity = useActivity();
  const staff = useStaff();
  const entries = useMemo(() => toRows(activity, staff, range), [activity, staff, range]);

  const kpis = useMemo(
    () => ({
      total: entries.length,
      critical: entries.filter((e) => e.severity === 'critical').length,
      warning: entries.filter((e) => e.severity === 'warning').length,
      actors: new Set(entries.filter((e) => e.actor.name !== 'System').map((e) => e.actor.name)).size,
    }),
    [entries],
  );

  const modules = useMemo(() => Array.from(new Set(entries.map((e) => e.module))), [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (severity !== 'all' && e.severity !== severity) return false;
      if (moduleFilter !== 'all' && e.module !== moduleFilter) return false;
      if (!q) return true;
      return [e.action, e.detail, e.actor.name, MODULE_LABELS[e.module] ?? e.module]
        .some((s) => s.toLowerCase().includes(q));
    });
  }, [entries, query, severity, moduleFilter]);

  // Newest first — the trail is read from the bottom up in an incident, and the
  // day grouping that used to imply it is now a column.
  const listed = useMemo(() => [...filtered].sort((a, b) => b.ts - a.ts), [filtered]);

  // The banner's Export writes the rows currently on screen — the same Period
  // window and the same severity/module/search filters. ISO timestamp included
  // because the on-screen time is display-only text that will not sort.
  useEffect(
    () =>
      registerExportProvider('audit-log', () => ({
        filename: 'audit-log',
        headers: ['Date', 'Timestamp', 'Day', 'Action', 'Module', 'Severity', 'Actor', 'Role', 'Detail'],
        rows: filtered.map((e) => {
          const d = new Date(e.ts);
          const pad = (n: number) => String(n).padStart(2, '0');
          return [
            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
            d.toISOString(),
            DAY_LABELS[e.day],
            e.action,
            MODULE_LABELS[e.module] ?? e.module,
            e.severity,
            e.actor.name,
            e.actor.role,
            e.detail,
          ];
        }),
      })),
    [filtered],
  );

  return (
    <div className="flex h-full flex-col gap-5" style={{ fontFamily: 'Rubik, sans-serif' }}>
      {/* Summary cards — same StatCard strip as Reservations and the Customers tab */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Events" value={String(kpis.total)} delta="" positive hint="In the selected period" icon={ClipboardList} />
        <StatCard label="Critical" value={String(kpis.critical)} delta="" positive={kpis.critical === 0} hint="Reversible only by an owner" icon={AlertTriangle} />
        <StatCard label="Warnings" value={String(kpis.warning)} delta="" positive hint="Reopens, revokes and removals" icon={ShieldCheck} />
        <StatCard label="Active actors" value={String(kpis.actors)} delta="" positive hint="People behind these events" icon={Users} />
      </div>

      {/* Toolbar — the house card: flexing search on the left, then the two filter
          dropdowns, Severity then Module, on the right */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search action, detail, actor or module..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        {/* Severity — the same dropdown as Module. */}
        <span className="inline-flex w-44 shrink-0">
          <FloatingSelect
            value={severity}
            placeholder="All events"
            ariaLabel="Filter by severity"
            liveOrdersTrigger
            hideCheck
            options={SEVERITY_FILTERS.map((t) => ({ value: t.id, label: t.label }))}
            onChange={(v) => setSeverity(v as Severity | 'all')}
          />
        </span>
        <span className="inline-flex w-44 shrink-0">
          <FloatingSelect
            value={moduleFilter}
            placeholder="All Modules"
            ariaLabel="Filter by module"
            liveOrdersTrigger
            options={[
              { value: 'all', label: 'All Modules' },
              ...modules.map((m) => ({ value: m, label: MODULE_LABELS[m] ?? m })),
            ]}
            onChange={setModuleFilter}
          />
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table className={`w-full min-w-[1080px] border-collapse text-[12px]${listed.length === 0 ? ' h-full' : ''}`}>
            <thead className="sticky top-0 z-20">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                <th className="w-[150px] px-3 py-3 text-center font-normal">Day</th>
                <th className="w-[110px] px-3 py-3 text-center font-normal">Time</th>
                <th className="w-[112px] px-3 py-3 text-center font-normal">Severity</th>
                <th className="w-[128px] px-3 py-3 text-center font-normal">Module</th>
                <th className="px-3 py-3 text-center font-normal">Action</th>
                <th className="w-[190px] px-3 py-3 text-center font-normal">Actor</th>
                <th className="px-3 py-3 text-center font-normal">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {listed.length === 0 && (
                <tr>
                  <td colSpan={COLUMNS} className="px-3 py-0 align-middle">
                    <LiveEmptyState
                      filtered={entries.length > 0}
                      title="No events recorded"
                      filteredTitle="No matching events"
                      body="Actions from staff, attendance, payroll and sign-in land here as they happen."
                      filteredBody="Try a different search term, severity or module."
                      glyph={<ClipboardList className="h-7 w-7" />}
                    />
                  </td>
                </tr>
              )}
              {listed.map((e) => (
                <tr key={e.id} className="group text-center transition-colors hover:bg-gray-50/70">
                  <td className="px-3 py-3 text-center align-middle text-[12px] font-normal text-gray-500">
                    {DAY_LABELS[e.day]}
                  </td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] font-semibold tabular-nums text-gray-700">
                    {e.time}
                  </td>
                  <td className="px-3 py-3 align-middle">
                    <Badge className={`w-24 ${SEVERITY_CHIP[e.severity]}`}>
                      {SEVERITY_LABEL[e.severity]}
                    </Badge>
                  </td>
                  <td className="px-3 py-3 align-middle text-[12px] text-gray-600">
                    {MODULE_LABELS[e.module] ?? e.module}
                  </td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] font-semibold text-gray-900">
                    {e.action}
                  </td>
                  <td className="px-3 py-3 text-center align-middle text-[12px]">
                    <span className="block truncate text-gray-900">{e.actor.name}</span>
                    <span className="block truncate text-[11px] leading-tight text-gray-400">{e.actor.role}</span>
                  </td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] leading-snug text-gray-600">
                    {e.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
