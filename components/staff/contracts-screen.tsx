'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Staff ▸ Contracts — Restaurant Employment Contracts, Gap Diagnostics, Probation & Print Sheet.

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileSignature,
  Plus,
  Printer,
  RefreshCw,
  Search,
  UserX,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  Textarea,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  addContract,
  CONTRACT_KINDS,
  daysToEnd,
  endBand,
  EXPIRING_WINDOW_DAYS,
  hireDateConflict,
  isUnsigned,
  kindMeta,
  needsAttention,
  probationEndsOn,
  probationState,
  updateContract,
  useContracts,
  type AttentionReason,
  type ContractKind,
  type StaffContract,
} from '@/lib/contract-store';
import { useStaff } from '@/lib/staff-store';
import { fullName, rateDisplay, todayISO } from '@/components/staff/staff-data';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

type FilterMode = 'all' | 'attention' | 'unsigned' | 'expiring' | 'probation' | 'ended';

const FILTER_OPTIONS: { key: FilterMode; label: string }[] = [
  { key: 'all', label: 'All Contracts' },
  { key: 'attention', label: 'Needs Attention' },
  { key: 'unsigned', label: 'Unsigned' },
  { key: 'expiring', label: `Expiring (${EXPIRING_WINDOW_DAYS}d)` },
  { key: 'probation', label: 'Open Probation' },
  { key: 'ended', label: 'Ended / Overdue' },
];

const KIND_OPTIONS: { key: 'all' | ContractKind; label: string }[] = [
  { key: 'all', label: 'All Types' },
  ...CONTRACT_KINDS.map((k) => ({ key: k.id, label: k.label })),
];

const REASON_LABEL: Record<AttentionReason, string> = {
  unsigned: 'Unsigned paperwork',
  ended: 'Contract ended',
  expiring: 'Expiring soon',
  'probation-lapsed': 'Probation lapsed',
  'date-conflict': 'Starts before hire date',
};

const COL_WIDTHS = [220, 115, 165, 115, 75, 105, 125, 150];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

function printContractSheet(c: StaffContract, staffName: string, role: string, payText: string) {
  const win = window.open('', '_blank', 'width=760,height=640');
  if (!win) return;
  const html = `<!doctype html><html><head><title>Contract ${c.ref}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; padding: 36px; color: #111; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { color: #666; font-size: 12px; margin-bottom: 24px; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
    td { padding: 10px 12px; border-bottom: 1px solid #e5e7eb; }
    td:first-child { font-weight: 600; color: #555; width: 200px; }
    .sig { margin-top: 48px; display: flex; justify-content: space-between; gap: 40px; }
    .sig div { flex: 1; border-top: 1px solid #111; padding-top: 8px; font-size: 12px; color: #555; }
  </style></head><body>
    <h1>Employment Contract Summary — ${c.ref}</h1>
    <div class="sub">Generated ${new Date().toLocaleDateString()} · Restaurant POS ERP HR</div>
    <table>
      <tr><td>Employee</td><td>${staffName} (${role})</td></tr>
      <tr><td>Contract Type</td><td>${kindMeta(c.kind)?.label ?? c.kind}</td></tr>
      <tr><td>Compensation</td><td>${payText}</td></tr>
      <tr><td>Effective Term</td><td>${c.startDate} to ${c.endDate ?? 'Open-ended'}</td></tr>
      <tr><td>Probation Period</td><td>${c.probationMonths > 0 ? `${c.probationMonths} months (ends ${probationEndsOn(c) ?? '—'})` : 'None'}</td></tr>
      <tr><td>Notice Period</td><td>${c.noticePeriodDays} days</td></tr>
      <tr><td>Signed Date</td><td>${c.signedOn ?? 'PENDING SIGNATURE'}</td></tr>
      <tr><td>Notes & Clauses</td><td>${c.notes ?? 'Standard employment terms apply.'}</td></tr>
    </table>
    <div class="sig">
      <div>Employee Signature &amp; Date</div>
      <div>Authorized Manager Signature &amp; Date</div>
    </div>
    <script>window.print();</script>
  </body></html>`;
  win.document.write(html);
  win.document.close();
}

/* ---------------------------------- Root ---------------------------------- */

export default function ContractsScreen() {
  const contracts = useContracts();
  const staff = useStaff();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [kindFilter, setKindFilter] = useState<'all' | ContractKind>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StaffContract | null>(null);
  const [refNo, setRefNo] = useState('');
  const [staffId, setStaffId] = useState('');
  const [kind, setKind] = useState<ContractKind>('permanent');
  const [startDate, setStartDate] = useState(todayISO());
  const [endDate, setEndDate] = useState('');
  const [probationMonths, setProbationMonths] = useState('3');
  const [noticePeriodDays, setNoticePeriodDays] = useState('30');
  const [signedOn, setSignedOn] = useState('');
  const [notes, setNotes] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const contractedIds = useMemo(() => new Set(contracts.map((c) => c.staffId)), [contracts]);
  const uncontractedStaff = useMemo(
    () => staff.filter((s) => s.status === 'active' && !contractedIds.has(s.id)),
    [staff, contractedIds],
  );

  const openNew = (preselectStaffId?: string, seedFrom?: StaffContract) => {
    setEditing(null);
    setRefNo(`CTR-${new Date().getFullYear()}-${String(contracts.length + 1).padStart(3, '0')}`);
    setStaffId(preselectStaffId ?? seedFrom?.staffId ?? staff[0]?.id ?? '');
    setKind(seedFrom?.kind ?? 'permanent');
    setStartDate(seedFrom?.endDate ?? todayISO());
    if (seedFrom?.endDate) {
      const next = new Date(seedFrom.endDate);
      next.setFullYear(next.getFullYear() + 1);
      setEndDate(next.toISOString().slice(0, 10));
    } else {
      setEndDate('');
    }
    setProbationMonths(String(seedFrom ? 0 : 3));
    setNoticePeriodDays(String(seedFrom?.noticePeriodDays ?? 30));
    setSignedOn('');
    setNotes(seedFrom ? `Renewal of ${seedFrom.ref}` : '');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (c: StaffContract) => {
    setEditing(c);
    setRefNo(c.ref);
    setStaffId(c.staffId);
    setKind(c.kind);
    setStartDate(c.startDate);
    setEndDate(c.endDate ?? '');
    setProbationMonths(String(c.probationMonths));
    setNoticePeriodDays(String(c.noticePeriodDays));
    setSignedOn(c.signedOn ?? '');
    setNotes(c.notes ?? '');
    setFormErr(null);
    setModalOpen(true);
  };

  const rows = useMemo(() => {
    return contracts.map((c) => {
      const m = staffById.get(c.staffId);
      const name = m ? fullName(m) : c.staffId;
      const role = m?.role ?? 'staff';
      const payText = m ? rateDisplay(m) : '—';
      const reasons = needsAttention(c, m);
      const band = endBand(c);
      const days = daysToEnd(c);
      const prob = probationState(c);
      const dateConflict = m ? hireDateConflict(c, m) : false;
      return { c, member: m, name, role, payText, reasons, band, days, prob, dateConflict };
    });
  }, [contracts, staffById]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (kindFilter !== 'all' && r.c.kind !== kindFilter) return false;
      if (filterMode === 'attention' && r.reasons.length === 0) return false;
      if (filterMode === 'unsigned' && !isUnsigned(r.c)) return false;
      if (filterMode === 'expiring' && !(r.days !== null && r.days >= 0 && r.days <= EXPIRING_WINDOW_DAYS)) return false;
      if (filterMode === 'probation' && r.prob !== 'open') return false;
      if (filterMode === 'ended' && r.band !== 'ended') return false;
      if (!q) return true;
      return [r.name, r.role, r.c.ref, kindMeta(r.c.kind)?.label ?? r.c.kind, r.c.notes ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [rows, filterMode, kindFilter, search]);

  const unsignedCount = rows.filter((r) => isUnsigned(r.c)).length;
  const expiringCount = rows.filter((r) => r.days !== null && r.days >= 0 && r.days <= EXPIRING_WINDOW_DAYS).length;
  const openProbationCount = rows.filter((r) => r.prob === 'open').length;
  const attentionCount = rows.filter((r) => r.reasons.length > 0).length;

  useEffect(() => {
    return registerExportProvider('contracts', () => ({
      filename: 'staff-contracts',
      headers: ['Ref', 'Staff', 'Role', 'Pay', 'Type', 'Start Date', 'End Date', 'Probation (mo)', 'Notice (d)', 'Signed On', 'Alerts'],
      rows: filtered.map((r) => [
        r.c.ref,
        r.name,
        r.role,
        r.payText,
        kindMeta(r.c.kind)?.label ?? r.c.kind,
        r.c.startDate,
        r.c.endDate ?? 'Open-ended',
        r.c.probationMonths,
        r.c.noticePeriodDays,
        r.c.signedOn ?? 'Unsigned',
        r.reasons.map((x) => REASON_LABEL[x]).join('; '),
      ]),
    }));
  }, [filtered]);

  const handleSave = () => {
    setFormErr(null);
    const meta = kindMeta(kind);
    const payload = {
      ref: refNo.trim(),
      staffId,
      kind,
      startDate,
      endDate: meta?.allowsEnd && endDate.trim() ? endDate.trim() : null,
      probationMonths: Number.parseInt(probationMonths, 10) || 0,
      noticePeriodDays: Number.parseInt(noticePeriodDays, 10) || 0,
      signedOn: signedOn.trim() || null,
      notes: notes.trim() || null,
    };
    const out = editing ? updateContract(editing.id, payload) : addContract(payload);
    if (!out.ok) {
      setFormErr(out.errors.join(' '));
      return;
    }
    push(editing ? `Updated contract ${payload.ref}` : `Registered contract ${payload.ref}`, 'success');
    setModalOpen(false);
  };

  const activeKindMeta = kindMeta(kind);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Contract Coverage"
          value={`${contracts.length} / ${staff.length}`}
          delta=""
          positive={uncontractedStaff.length === 0}
          hint={uncontractedStaff.length > 0 ? `${uncontractedStaff.length} active staff without contract` : 'Every active staff member covered'}
          icon={Briefcase}
        />
        <StatCard
          label="Unsigned Exposure"
          value={String(unsignedCount)}
          delta=""
          positive={unsignedCount === 0}
          valueClassName={unsignedCount > 0 ? 'text-red-600' : 'text-gray-900'}
          hint="Working without signed terms"
          icon={FileSignature}
        />
        <StatCard
          label={`Expiring (${EXPIRING_WINDOW_DAYS}d)`}
          value={String(expiringCount)}
          delta=""
          positive={expiringCount === 0}
          valueClassName={expiringCount > 0 ? 'text-amber-700' : 'text-gray-900'}
          hint={`${attentionCount} total contracts need action`}
          icon={AlertTriangle}
        />
        <StatCard
          label="Open Probation"
          value={String(openProbationCount)}
          delta=""
          positive
          hint="Track confirmation before probation ends"
          icon={Clock}
        />
      </div>

      {/* Compliance Gap Strip: Uncontracted Staff */}
      {uncontractedStaff.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-900">
          <UserX className="h-3.5 w-3.5 shrink-0 text-amber-700" />
          <span className="font-semibold">Uncontracted roster staff ({uncontractedStaff.length}):</span>
          {uncontractedStaff.slice(0, 6).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => openNew(m.id)}
              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-900 transition-colors hover:bg-gray-900 hover:text-white"
            >
              <Plus className="h-3 w-3" />
              {fullName(m)} ({m.role})
            </button>
          ))}
        </div>
      )}

      {/* Row 2: Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search staff, contract ref, role, or clauses..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{FILTER_OPTIONS.find((f) => f.key === filterMode)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${filterOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} className="z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
            {FILTER_OPTIONS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setFilterMode(f.key);
                  setFilterOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  filterMode === f.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {f.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={kindOpen} onOpenChange={setKindOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{KIND_OPTIONS.find((k) => k.key === kindFilter)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${kindOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} className="z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
            {KIND_OPTIONS.map((k) => (
              <button
                key={k.key}
                type="button"
                onClick={() => {
                  setKindFilter(k.key);
                  setKindOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  kindFilter === k.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {k.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        

        <Button onClick={() => openNew()} className="h-9 shrink-0">
          <Plus className="h-3.5 w-3.5" /> New Contract
        </Button>
      </div>

      {/* Row 3: ERP Table with Expandable HR Detail Sheet */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Staff &amp; Ref</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Type</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Effective Term</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Probation</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Notice</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Signed</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Compliance</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={contracts.length === 0 ? 'No contracts registered yet' : 'No contracts match your filter'} />
                  </td>
                </tr>
              ) : (
                filtered.map(({ c, member, name, role, payText, reasons, band, days, prob, dateConflict }) => {
                  const unsigned = isUnsigned(c);
                  const probEnd = probationEndsOn(c);
                  const open = expandedId === c.id;
                  return (
                    <Fragment key={c.id}>
                      <tr className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle">
                          <button
                            type="button"
                            onClick={() => setExpandedId(open ? null : c.id)}
                            className="flex w-full items-center gap-2 text-left"
                          >
                            {open ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-gray-900">{name}</p>
                              <p className="truncate font-mono text-[10px] text-gray-400">
                                {c.ref} · {role} · {payText}
                              </p>
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-2.5 align-middle font-medium text-gray-800">
                          {kindMeta(c.kind)?.label ?? c.kind}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-[11px] tabular-nums text-gray-600">
                          {c.startDate} → {c.endDate ?? 'Open'}
                          {days !== null && (
                            <p className={`text-[10px] ${days < 0 ? 'text-red-600 font-semibold' : days <= EXPIRING_WINDOW_DAYS ? 'text-amber-700 font-medium' : 'text-gray-400'}`}>
                              {days < 0 ? `${Math.abs(days)}d overdue` : `${days}d remaining`}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-[11px] text-gray-600">
                          {c.probationMonths > 0 ? (
                            <>
                              <span className="font-medium text-gray-800">{c.probationMonths} mo</span>
                              {probEnd && (
                                <p className={`text-[10px] ${prob === 'open' ? 'text-amber-700' : 'text-gray-400'}`}>
                                  {prob === 'open' ? `ends ${probEnd}` : 'completed'}
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-gray-400">None</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle tabular-nums text-gray-700">
                          {c.noticePeriodDays}d
                        </td>
                        <td className="px-3 py-2.5 align-middle text-[11px] tabular-nums">
                          {c.signedOn ? (
                            <span className="text-gray-700">{c.signedOn}</span>
                          ) : (
                            <span className="font-semibold text-red-600">Unsigned</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span
                            className={`inline-flex items-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                              unsigned || band === 'ended'
                                ? 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15'
                                : reasons.length > 0
                                  ? 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20'
                                  : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                            }`}
                          >
                            {unsigned ? 'Unsigned' : band === 'ended' ? 'Ended' : reasons.length > 0 ? `${reasons.length} Alert${reasons.length > 1 ? 's' : ''}` : 'Compliant'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1">
                            {unsigned && (
                              <button
                                type="button"
                                onClick={() => {
                                  const out = updateContract(c.id, { signedOn: todayISO() });
                                  push(out.ok ? `Marked ${c.ref} signed today` : out.errors.join(' '), out.ok ? 'success' : 'error');
                                }}
                                title="Mark signed today"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-50"
                              >
                                <CheckCircle2 className="h-4 w-4" />
                              </button>
                            )}
                            {c.endDate && (
                              <button
                                type="button"
                                onClick={() => openNew(c.staffId, c)}
                                title="Renew / extend contract"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-sky-700 hover:bg-sky-50"
                              >
                                <RefreshCw className="h-4 w-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => printContractSheet(c, name, role, payText)}
                              title="Print contract summary"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
                            >
                              <Printer className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              title="Edit contract"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
                            >
                              <img src="/icons/edit.png" alt="Edit" className="h-[15px] w-[15px] object-contain" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {open && (
                        <tr className="bg-gray-50/80">
                          <td colSpan={COL_WIDTHS.length} className="px-6 py-3.5">
                            <div className="grid gap-3 text-xs sm:grid-cols-3">
                              <div className="rounded-lg border border-gray-200 bg-white p-3">
                                <p className="font-semibold text-gray-900">Roster &amp; Compensation</p>
                                <p className="mt-1 text-gray-600">
                                  Role: <span className="font-medium capitalize text-gray-900">{role}</span> · Pay: <span className="font-medium text-gray-900">{payText}</span>
                                </p>
                                <p className="mt-0.5 text-gray-500">
                                  Hire Date: {member?.hireDate ?? '—'} {dateConflict && <span className="font-semibold text-red-600">(Conflict with contract start)</span>}
                                </p>
                              </div>
                              <div className="rounded-lg border border-gray-200 bg-white p-3">
                                <p className="font-semibold text-gray-900">Compliance Flags</p>
                                {reasons.length === 0 ? (
                                  <p className="mt-1 font-medium text-emerald-700">All terms signed &amp; valid.</p>
                                ) : (
                                  <div className="mt-1.5 flex flex-wrap gap-1">
                                    {reasons.map((r) => (
                                      <span key={r} className="rounded-sm bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20">
                                        {REASON_LABEL[r]}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <div className="rounded-lg border border-gray-200 bg-white p-3">
                                <p className="font-semibold text-gray-900">Clauses &amp; Notes</p>
                                <p className="mt-1 text-gray-600">{c.notes || 'Standard employment clauses apply.'}</p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > 0 && (
          <div className="shrink-0 border-t border-gray-200 bg-gray-50 px-4 py-2.5 text-xs font-semibold text-gray-700">
            Showing {filtered.length} of {contracts.length} contracts · {unsignedCount} unsigned · {expiringCount} expiring within {EXPIRING_WINDOW_DAYS}d · {uncontractedStaff.length} uncontracted staff
          </div>
        )}
      </div>

      {/* Add / Edit Contract Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editing ? `Edit Contract ${editing.ref}` : 'Register Employment Contract'}
          subtitle="Record employment terms, probation length, notice period, and signature date."
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editing ? 'Save Changes' : 'Save Contract'}</Button>
            </div>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Contract Ref</FieldLabel>
                <Input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="CTR-2026-001" />
              </div>
              <div>
                <FieldLabel>Contract Type</FieldLabel>
                <Select value={kind} onChange={(e) => setKind(e.target.value as ContractKind)}>
                  {CONTRACT_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <FieldLabel>Staff Member</FieldLabel>
              <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)} ({s.role})
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Start Date</FieldLabel>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div>
                <FieldLabel>End Date {activeKindMeta?.needsEnd ? '(required)' : '(optional)'}</FieldLabel>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  disabled={!activeKindMeta?.allowsEnd}
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Probation (mo)</FieldLabel>
                <Input value={probationMonths} onChange={(e) => setProbationMonths(e.target.value)} inputMode="numeric" />
              </div>
              <div>
                <FieldLabel>Notice (days)</FieldLabel>
                <Input value={noticePeriodDays} onChange={(e) => setNoticePeriodDays(e.target.value)} inputMode="numeric" />
              </div>
              <div>
                <FieldLabel>Signed On</FieldLabel>
                <Input type="date" value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
              </div>
            </div>
            <div>
              <FieldLabel>Notes &amp; Clauses (optional)</FieldLabel>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Special terms, uniform allowance, probation KPIs..." />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
