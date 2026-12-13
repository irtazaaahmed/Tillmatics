'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Staff ▸ Training — Food Safety Certifications, HACCP Compliance Gaps, Renewal Chains & Cost Tracking.

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Ban,
  ChevronDown,
  ChevronRight,
  Clock,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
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
  addCert,
  CERT_KINDS,
  certKindMeta,
  certState,
  daysRemaining,
  holdsCurrent,
  HYGIENE_KINDS,
  kindLabel,
  pointsWithoutTrainedHands,
  readingsLoggedWhileUntrained,
  renewalChain,
  renewCert,
  setCertStatus,
  updateCert,
  useCertifications,
  type CertKind,
  type CertState,
  type StaffCertification,
} from '@/lib/certification-store';
import { useHaccp } from '@/lib/haccp-store';
import { formatMoney } from '@/lib/pos-store';
import { useStaff } from '@/lib/staff-store';
import { fullName, todayISO } from '@/components/staff/staff-data';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const STATE_OPTIONS: { key: 'all' | 'active-valid' | 'expiring' | 'expired' | 'withdrawn'; label: string }[] = [
  { key: 'all', label: 'All Records' },
  { key: 'active-valid', label: 'Valid' },
  { key: 'expiring', label: 'Due / Soon' },
  { key: 'expired', label: 'Expired' },
  { key: 'withdrawn', label: 'Withdrawn' },
];

const KIND_OPTIONS: { key: 'all' | CertKind; label: string }[] = [
  { key: 'all', label: 'All Certificates' },
  ...CERT_KINDS.map((k) => ({ key: k.id, label: k.label })),
];

const STATE_TONE: Record<CertState, string> = {
  valid: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  'no-expiry': 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  soon: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  due: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  expired: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
  withdrawn: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-500/15',
  superseded: 'bg-gray-100 text-gray-500 ring-1 ring-inset ring-gray-400/15',
};

const STATE_LABEL: Record<CertState, string> = {
  valid: 'Valid',
  'no-expiry': 'No Expiry',
  soon: 'Expiring Soon',
  due: 'Due Now',
  expired: 'Expired',
  withdrawn: 'Withdrawn',
  superseded: 'Superseded',
};

const FOOD_ROLES = new Set(['chef', 'cook', 'kitchen', 'manager', 'owner', 'admin', 'waiter']);

const COL_WIDTHS = [205, 185, 145, 95, 110, 95, 110, 140];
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

/* ---------------------------------- Root ---------------------------------- */

export default function CertificationsScreen() {
  const certs = useCertifications();
  const haccp = useHaccp();
  const staff = useStaff();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'active-valid' | 'expiring' | 'expired' | 'withdrawn'>('all');
  const [kindFilter, setKindFilter] = useState<'all' | CertKind>('all');
  const [stateOpen, setStateOpen] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Add / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StaffCertification | null>(null);
  const [staffId, setStaffId] = useState('');
  const [kind, setKind] = useState<CertKind>('food-hygiene');
  const [issuer, setIssuer] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [issuedOn, setIssuedOn] = useState(todayISO());
  const [expiresOn, setExpiresOn] = useState('');
  const [cost, setCost] = useState('');
  const [notes, setNotes] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  // Renew Modal
  const [renewTarget, setRenewTarget] = useState<StaffCertification | null>(null);
  const [renewIssued, setRenewIssued] = useState(todayISO());
  const [renewExpires, setRenewExpires] = useState('');
  const [renewCost, setRenewCost] = useState('');
  const [renewErr, setRenewErr] = useState<string | null>(null);

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const nameOf = (id: string) => {
    const m = staffById.get(id);
    return m ? fullName(m) : id;
  };

  // Cross-module HACCP & Food Hygiene compliance diagnostics
  const uncoveredPoints = useMemo(
    () => pointsWithoutTrainedHands(certs, staff, haccp.points),
    [certs, staff, haccp.points],
  );
  const untrainedReadings = useMemo(
    () => readingsLoggedWhileUntrained(certs, haccp.points, haccp.readings),
    [certs, haccp.points, haccp.readings],
  );
  const uncertifiedFoodStaff = useMemo(
    () =>
      staff.filter(
        (s) =>
          s.status === 'active' &&
          FOOD_ROLES.has(s.role.toLowerCase()) &&
          !holdsCurrent(certs, s.id, HYGIENE_KINDS),
      ),
    [staff, certs],
  );

  const rows = useMemo(() => {
    return certs
      .filter((c) => c.status !== 'superseded')
      .map((c) => ({
        c,
        name: nameOf(c.staffId),
        st: certState(c),
        days: daysRemaining(c),
        chainLen: renewalChain(certs, c.chainId).length,
      }));
  }, [certs, staffById]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (kindFilter !== 'all' && r.c.kind !== kindFilter) return false;
      if (stateFilter === 'active-valid' && r.st !== 'valid' && r.st !== 'no-expiry') return false;
      if (stateFilter === 'expiring' && r.st !== 'due' && r.st !== 'soon') return false;
      if (stateFilter === 'expired' && r.st !== 'expired') return false;
      if (stateFilter === 'withdrawn' && r.st !== 'withdrawn') return false;
      if (!q) return true;
      return [r.name, kindLabel(r.c.kind), r.c.issuer, r.c.referenceNo ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [rows, stateFilter, kindFilter, search]);

  const validCount = rows.filter((r) => r.st === 'valid' || r.st === 'no-expiry').length;
  const expiringCount = rows.filter((r) => r.st === 'due' || r.st === 'soon').length;
  const expiredCount = rows.filter((r) => r.st === 'expired').length;
  const totalCost = filtered.reduce((s, r) => s + (r.c.cost ?? 0), 0);

  useEffect(() => {
    return registerExportProvider('certifications', () => ({
      filename: 'staff-certifications',
      headers: ['Staff', 'Certificate', 'Issuer', 'Ref No', 'Issued On', 'Expires On', 'Cost', 'State'],
      rows: filtered.map((r) => [
        r.name,
        kindLabel(r.c.kind),
        r.c.issuer,
        r.c.referenceNo ?? '',
        r.c.issuedOn ?? '',
        r.c.expiresOn ?? 'No expiry',
        r.c.cost ?? '',
        STATE_LABEL[r.st],
      ]),
    }));
  }, [filtered]);

  const openNew = (preselectStaffId?: string, preselectKind: CertKind = 'food-hygiene') => {
    setEditing(null);
    setStaffId(preselectStaffId ?? staff[0]?.id ?? '');
    setKind(preselectKind);
    setIssuer('Punjab Food Authority');
    setReferenceNo('');
    setIssuedOn(todayISO());
    const nextYear = new Date();
    nextYear.setFullYear(nextYear.getFullYear() + 1);
    setExpiresOn(certKindMeta(preselectKind)?.expiry === 'never' ? '' : nextYear.toISOString().slice(0, 10));
    setCost('');
    setNotes('');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (c: StaffCertification) => {
    setEditing(c);
    setStaffId(c.staffId);
    setKind(c.kind);
    setIssuer(c.issuer);
    setReferenceNo(c.referenceNo ?? '');
    setIssuedOn(c.issuedOn ?? '');
    setExpiresOn(c.expiresOn ?? '');
    setCost(c.cost !== null ? String(c.cost) : '');
    setNotes(c.notes ?? '');
    setFormErr(null);
    setModalOpen(true);
  };

  const handleSave = () => {
    setFormErr(null);
    const meta = certKindMeta(kind);
    const parsedCost = cost.trim() ? Number.parseFloat(cost.replace(/,/g, '')) : null;
    const payload = {
      staffId,
      kind,
      issuer: issuer.trim(),
      referenceNo: referenceNo.trim() || null,
      issuedOn: issuedOn.trim() || null,
      expiresOn: meta?.expiry === 'never' ? null : expiresOn.trim() || null,
      cost: parsedCost !== null && Number.isFinite(parsedCost) ? parsedCost : null,
      renewalLeadDays: meta?.defaultLeadDays ?? 14,
      notes: notes.trim() || null,
      status: editing?.status ?? ('active' as const),
    };
    const out = editing ? updateCert(editing.id, payload) : addCert(payload);
    if (!out.ok) {
      setFormErr(out.errors.join(' '));
      return;
    }
    push(editing ? `Updated certificate for ${nameOf(staffId)}` : `Registered certificate for ${nameOf(staffId)}`, 'success');
    setModalOpen(false);
  };

  const handleRenew = () => {
    if (!renewTarget) return;
    setRenewErr(null);
    const parsedCost = renewCost.trim() ? Number.parseFloat(renewCost.replace(/,/g, '')) : null;
    const out = renewCert(renewTarget.id, {
      issuedOn: renewIssued.trim() || null,
      expiresOn: renewExpires.trim(),
      cost: parsedCost !== null && Number.isFinite(parsedCost) ? parsedCost : null,
    });
    if (!out.ok) {
      setRenewErr(out.errors.join(' '));
      return;
    }
    push(`Renewed ${kindLabel(renewTarget.kind)} for ${nameOf(renewTarget.staffId)}`, 'success');
    setRenewTarget(null);
  };

  const activeKindMeta = certKindMeta(kind);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Valid Certificates"
          value={String(validCount)}
          delta=""
          positive
          hint={`${rows.length} current credentials`}
          icon={BadgeCheck}
        />
        <StatCard
          label="Due / Expiring Soon"
          value={String(expiringCount)}
          delta=""
          positive={expiringCount === 0}
          valueClassName={expiringCount > 0 ? 'text-amber-700' : 'text-gray-900'}
          hint={`${expiredCount} expired credentials`}
          icon={Clock}
        />
        <StatCard
          label="HACCP Coverage Gaps"
          value={String(uncoveredPoints.length)}
          delta=""
          positive={uncoveredPoints.length === 0}
          valueClassName={uncoveredPoints.length > 0 ? 'text-red-600' : 'text-gray-900'}
          hint={
            untrainedReadings.length > 0
              ? `${untrainedReadings.length} logs by untrained staff`
              : 'All active CCP points covered'
          }
          icon={ShieldAlert}
        />
        <StatCard
          label="Food-Hygiene Gaps"
          value={String(uncertifiedFoodStaff.length)}
          delta=""
          positive={uncertifiedFoodStaff.length === 0}
          valueClassName={uncertifiedFoodStaff.length > 0 ? 'text-amber-700' : 'text-gray-900'}
          hint="Food-handling staff without hygiene cert"
          icon={ShieldCheck}
        />
      </div>

      {/* Live Food-Safety & HACCP Compliance Action Strip */}
      {(uncertifiedFoodStaff.length > 0 || uncoveredPoints.length > 0) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-900">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
          {uncoveredPoints.length > 0 && (
            <span className="font-semibold text-red-700">
              {uncoveredPoints.length} HACCP control point{uncoveredPoints.length === 1 ? '' : 's'} lack trained handlers ·
            </span>
          )}
          {uncertifiedFoodStaff.length > 0 && (
            <>
              <span className="font-semibold">Needs Food Hygiene cert:</span>
              {uncertifiedFoodStaff.slice(0, 5).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => openNew(m.id, 'food-hygiene')}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-900 hover:bg-gray-900 hover:text-white"
                >
                  <Plus className="h-3 w-3" />
                  {fullName(m)} ({m.role})
                </button>
              ))}
            </>
          )}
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
            placeholder="Search staff, certificate, issuer, or reference #..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={stateOpen} onOpenChange={setStateOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{STATE_OPTIONS.find((s) => s.key === stateFilter)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${stateOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} className="z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
            {STATE_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setStateFilter(s.key);
                  setStateOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  stateFilter === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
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
          <Plus className="h-3.5 w-3.5" /> Add Certificate
        </Button>
      </div>

      {/* Row 3: ERP Table with Expandable Renewal Chain */}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Staff Member</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Certificate</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Issuer &amp; Ref</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Issued</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Expires</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Cost</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={rows.length === 0 ? 'No training certificates logged' : 'No certificates match your filter'} />
                  </td>
                </tr>
              ) : (
                filtered.map(({ c, name, st, days, chainLen }) => {
                  const canRenew = c.status === 'active' && certKindMeta(c.kind)?.expiry !== 'never';
                  const open = expandedId === c.id;
                  const chain = open ? renewalChain(certs, c.chainId) : [];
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
                              {chainLen > 1 && (
                                <p className="inline-flex items-center gap-1 text-[10px] text-gray-400">
                                  <History className="h-2.5 w-2.5" /> {chainLen} records in chain
                                </p>
                              )}
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-2.5 align-middle font-medium text-gray-800">{kindLabel(c.kind)}</td>
                        <td className="px-3 py-2.5 align-middle">
                          <p className="truncate text-gray-800">{c.issuer}</p>
                          {c.referenceNo && (
                            <p className="truncate font-mono text-[10px] text-gray-400">{c.referenceNo}</p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-[11px] tabular-nums text-gray-600">
                          {c.issuedOn ?? '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-[11px] tabular-nums">
                          {c.expiresOn ? (
                            <>
                              <span className="text-gray-800">{c.expiresOn}</span>
                              {days !== null && (
                                <p className={`text-[10px] ${days < 0 ? 'font-semibold text-red-600' : days <= 30 ? 'font-medium text-amber-700' : 'text-gray-400'}`}>
                                  {days < 0 ? `${Math.abs(days)}d ago` : `${days}d left`}
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-gray-400">Never</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle tabular-nums text-gray-700">
                          {c.cost !== null ? formatMoney(c.cost) : '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span className={`inline-flex items-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATE_TONE[st]}`}>
                            {STATE_LABEL[st]}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              title="Edit certificate"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100"
                            >
                              <img src="/icons/edit.png" alt="Edit" className="h-[15px] w-[15px] object-contain" />
                            </button>
                            {canRenew && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRenewTarget(c);
                                  setRenewIssued(todayISO());
                                  const next = new Date();
                                  next.setFullYear(next.getFullYear() + 1);
                                  setRenewExpires(next.toISOString().slice(0, 10));
                                  setRenewCost(c.cost !== null ? String(c.cost) : '');
                                  setRenewErr(null);
                                }}
                                title="Renew certificate"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-50"
                              >
                                <RefreshCw className="h-4 w-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const nextStatus = c.status === 'active' ? 'withdrawn' : 'active';
                                const out = setCertStatus(c.id, nextStatus);
                                push(
                                  out.ok ? `${nextStatus === 'withdrawn' ? 'Withdrew' : 'Restored'} certificate` : out.errors.join(' '),
                                  out.ok ? 'success' : 'error',
                                );
                              }}
                              title={c.status === 'active' ? 'Withdraw' : 'Restore'}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
                            >
                              {c.status === 'active' ? <Ban className="h-4 w-4 text-red-600" /> : <RotateCcw className="h-4 w-4 text-emerald-700" />}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {open && (
                        <tr className="bg-gray-50/80">
                          <td colSpan={COL_WIDTHS.length} className="space-y-2.5 px-6 py-3.5 text-xs">
                            {c.notes && (
                              <p className="text-gray-600">
                                <span className="font-semibold text-gray-900">Notes:</span> {c.notes}
                              </p>
                            )}
                            <div>
                              <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-gray-500">
                                Renewal History Chain ({chain.length})
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {chain.map((link) => {
                                  const lst = certState(link);
                                  return (
                                    <div
                                      key={link.id}
                                      className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-[11px]"
                                    >
                                      <div className="flex items-center gap-2">
                                        <span className="font-semibold text-gray-900">{link.issuedOn ?? '—'} → {link.expiresOn ?? 'No expiry'}</span>
                                        <span className={`rounded-sm px-1.5 py-0.5 text-[10px] font-medium ${STATE_TONE[lst]}`}>
                                          {STATE_LABEL[lst]}
                                        </span>
                                      </div>
                                      <p className="mt-0.5 text-gray-500">
                                        {link.issuer}{link.referenceNo ? ` · ${link.referenceNo}` : ''}{link.cost !== null ? ` · ${formatMoney(link.cost)}` : ''}
                                      </p>
                                    </div>
                                  );
                                })}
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
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="px-3 py-2.5 text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td />
                  <td />
                  <td />
                  <td className="px-3 py-2.5 text-right text-gray-900">{formatMoney(totalCost)}</td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Certificate Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editing ? 'Edit Training Certificate' : 'Add Training Certificate'}
          subtitle="Track food safety, HACCP, allergen, and workplace training credentials."
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editing ? 'Save Changes' : 'Add Certificate'}</Button>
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
                <FieldLabel>Staff Member</FieldLabel>
                <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {fullName(s)} ({s.role})
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Certificate Type</FieldLabel>
                <Select value={kind} onChange={(e) => setKind(e.target.value as CertKind)}>
                  {CERT_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Issuing Body</FieldLabel>
                <Input value={issuer} onChange={(e) => setIssuer(e.target.value)} placeholder="Punjab Food Authority" />
              </div>
              <div>
                <FieldLabel>Reference # (optional)</FieldLabel>
                <Input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} placeholder="PFA-2026-102" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Issued On</FieldLabel>
                <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
              </div>
              <div>
                <FieldLabel>
                  Expires {activeKindMeta?.expiry === 'never' ? '(none)' : activeKindMeta?.expiry === 'required' ? '(req)' : '(opt)'}
                </FieldLabel>
                <Input
                  type="date"
                  value={expiresOn}
                  onChange={(e) => setExpiresOn(e.target.value)}
                  disabled={activeKindMeta?.expiry === 'never'}
                />
              </div>
              <div>
                <FieldLabel>Training Cost</FieldLabel>
                <Input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" placeholder="Optional" />
              </div>
            </div>
            <div>
              <FieldLabel>Notes (optional)</FieldLabel>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Training provider, grade, or scope..." />
            </div>
          </div>
        </Modal>
      )}

      {/* Renew Modal */}
      {renewTarget && (
        <Modal
          open={Boolean(renewTarget)}
          onClose={() => setRenewTarget(null)}
          title="Renew Certificate"
          subtitle={`Supersede ${kindLabel(renewTarget.kind)} for ${nameOf(renewTarget.staffId)} while preserving history in its renewal chain.`}
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setRenewTarget(null)}>
                Cancel
              </Button>
              <Button onClick={handleRenew}>Confirm Renewal</Button>
            </div>
          }
        >
          <div className="space-y-3.5">
            {renewErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {renewErr}
              </div>
            )}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>New Issue Date</FieldLabel>
                <Input type="date" value={renewIssued} onChange={(e) => setRenewIssued(e.target.value)} />
              </div>
              <div>
                <FieldLabel>New Expiry Date</FieldLabel>
                <Input type="date" value={renewExpires} onChange={(e) => setRenewExpires(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Renewal Cost</FieldLabel>
                <Input value={renewCost} onChange={(e) => setRenewCost(e.target.value)} inputMode="decimal" placeholder="Optional" />
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
