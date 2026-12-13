'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Staff ▸ Claims — Out-of-Pocket Expense Claims, Receipt Audit, Category Spend & Batch Payroll Settlement.

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Plus,
  Receipt,
  Search,
  Wallet,
  XCircle,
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
  approveClaim,
  CLAIM_CATEGORIES,
  CLAIM_CATEGORY_LABEL,
  claimAmount,
  fileClaim,
  fromPaisa,
  paidThisMonthPaisa,
  rejectClaim,
  settleClaim,
  useExpenseClaims,
  type ClaimCategory,
  type ClaimStatus,
  type ExpenseClaim,
} from '@/lib/expense-claim-store';
import { formatMoney } from '@/lib/pos-store';
import { useCurrentUserId, useStaff } from '@/lib/staff-store';
import { fullName, todayISO } from '@/components/staff/staff-data';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const STATUS_OPTIONS: { key: 'all' | ClaimStatus; label: string }[] = [
  { key: 'all', label: 'All Statuses' },
  { key: 'submitted', label: 'Submitted' },
  { key: 'approved', label: 'Approved' },
  { key: 'paid', label: 'Paid' },
  { key: 'rejected', label: 'Rejected' },
];

const CATEGORY_OPTIONS: { key: 'all' | ClaimCategory; label: string }[] = [
  { key: 'all', label: 'All Categories' },
  ...CLAIM_CATEGORIES.map((c) => ({ key: c, label: CLAIM_CATEGORY_LABEL[c] })),
];

const STATUS_TONE: Record<ClaimStatus, string> = {
  submitted: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  approved: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-600/20',
  paid: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  rejected: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
};

const STATUS_LABEL: Record<ClaimStatus, string> = {
  submitted: 'Submitted',
  approved: 'Approved',
  paid: 'Paid',
  rejected: 'Rejected',
};

const COL_WIDTHS = [240, 120, 105, 110, 105, 105, 170];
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

const fmtTs = (ts: number) =>
  new Date(ts).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/* ---------------------------------- Root ---------------------------------- */

export default function ExpenseClaimsScreen() {
  const { claims } = useExpenseClaims();
  const staff = useStaff();
  const actorId = useCurrentUserId();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ClaimStatus>('all');
  const [catFilter, setCatFilter] = useState<'all' | ClaimCategory>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // File Claim Modal
  const [fileOpen, setFileOpen] = useState(false);
  const [staffId, setStaffId] = useState('');
  const [category, setCategory] = useState<ClaimCategory>('transport');
  const [amount, setAmount] = useState('');
  const [spentOn, setSpentOn] = useState(todayISO());
  const [receiptRef, setReceiptRef] = useState('');
  const [description, setDescription] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  // Reject Modal
  const [rejectTarget, setRejectTarget] = useState<ExpenseClaim | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectErr, setRejectErr] = useState<string | null>(null);

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const nameOf = (id: string) => {
    const m = staffById.get(id);
    return m ? fullName(m) : id;
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return claims.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (catFilter !== 'all' && c.category !== catFilter) return false;
      if (!q) return true;
      return [nameOf(c.staffId), c.description, CLAIM_CATEGORY_LABEL[c.category], c.receiptRef ?? '', c.id].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [claims, statusFilter, catFilter, search, staffById]);

  const pendingPaisa = claims.reduce((s, c) => (c.status === 'submitted' ? s + c.paisa : s), 0);
  const unpaidPaisa = claims.reduce((s, c) => (c.status === 'approved' ? s + c.paisa : s), 0);
  const paidPaisa = paidThisMonthPaisa(claims);
  const footerPaisa = filtered.reduce((s, c) => s + c.paisa, 0);

  const receiptCount = claims.filter((c) => Boolean(c.receiptRef)).length;
  const receiptPct = claims.length > 0 ? Math.round((receiptCount / claims.length) * 100) : 100;

  const eligibleToApprove = useMemo(
    () => claims.filter((c) => c.status === 'submitted' && c.staffId !== actorId),
    [claims, actorId],
  );
  const readyToSettle = useMemo(
    () => claims.filter((c) => c.status === 'approved' && c.staffId !== actorId),
    [claims, actorId],
  );

  // Category spend breakdown (excluding rejected)
  const categoryBreakdown = useMemo(() => {
    const totals = new Map<ClaimCategory, number>();
    let grand = 0;
    for (const c of claims) {
      if (c.status === 'rejected') continue;
      totals.set(c.category, (totals.get(c.category) ?? 0) + c.paisa);
      grand += c.paisa;
    }
    return CLAIM_CATEGORIES.map((cat) => ({
      cat,
      label: CLAIM_CATEGORY_LABEL[cat],
      paisa: totals.get(cat) ?? 0,
      pct: grand > 0 ? Math.round(((totals.get(cat) ?? 0) / grand) * 100) : 0,
    })).filter((x) => x.paisa > 0);
  }, [claims]);

  useEffect(() => {
    return registerExportProvider('expense-claims', () => ({
      filename: 'staff-expense-claims',
      headers: ['ID', 'Claimant', 'Description', 'Category', 'Spent On', 'Receipt Ref', 'Amount', 'Status', 'Payroll Adj'],
      rows: filtered.map((c) => [
        c.id,
        nameOf(c.staffId),
        c.description,
        CLAIM_CATEGORY_LABEL[c.category],
        c.incurredDate,
        c.receiptRef ?? 'None',
        claimAmount(c),
        STATUS_LABEL[c.status],
        c.adjustmentId ?? '',
      ]),
    }));
  }, [filtered]);

  const openFileModal = () => {
    setStaffId(staff[0]?.id ?? '');
    setCategory('transport');
    setAmount('');
    setSpentOn(todayISO());
    setReceiptRef('');
    setDescription('');
    setFormErr(null);
    setFileOpen(true);
  };

  const handleSubmitClaim = () => {
    setFormErr(null);
    const out = fileClaim({
      staffId,
      category,
      amount: Number.parseFloat(amount.replace(/,/g, '')),
      incurredDate: spentOn,
      receiptRef: receiptRef.trim() || null,
      description,
    });
    if (!out.ok) {
      setFormErr(out.error ?? 'Could not file claim.');
      return;
    }
    push(`Filed claim for ${nameOf(staffId)}`, 'success');
    setFileOpen(false);
  };

  const handleApproveAll = () => {
    let ok = 0;
    for (const c of eligibleToApprove) {
      if (approveClaim(c.id, actorId).ok) ok += 1;
    }
    if (ok > 0) push(`Approved ${ok} submitted claim${ok === 1 ? '' : 's'}`, 'success');
  };

  const handleSettleAll = () => {
    let ok = 0;
    for (const c of readyToSettle) {
      if (settleClaim(c.id, actorId).ok) ok += 1;
    }
    if (ok > 0) push(`Settled ${ok} approved claim${ok === 1 ? '' : 's'} into Staff ▸ Payroll`, 'success');
  };

  const handleConfirmReject = () => {
    if (!rejectTarget) return;
    setRejectErr(null);
    const out = rejectClaim(rejectTarget.id, actorId, rejectReason);
    if (!out.ok) {
      setRejectErr(out.error ?? 'Could not reject claim.');
      return;
    }
    push(`Rejected claim from ${nameOf(rejectTarget.staffId)}`, 'success');
    setRejectTarget(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Pending Approval"
          value={formatMoney(fromPaisa(pendingPaisa))}
          delta=""
          positive={pendingPaisa === 0}
          hint={`${claims.filter((c) => c.status === 'submitted').length} submitted claims`}
          icon={ClipboardList}
        />
        <StatCard
          label="Approved Unpaid"
          value={formatMoney(fromPaisa(unpaidPaisa))}
          delta=""
          positive={unpaidPaisa === 0}
          hint={`${claims.filter((c) => c.status === 'approved').length} awaiting payroll settlement`}
          icon={Wallet}
        />
        <StatCard
          label="Paid This Month"
          value={formatMoney(fromPaisa(paidPaisa))}
          delta=""
          positive
          hint="Settled into Staff ▸ Payroll"
          icon={Banknote}
        />
        <StatCard
          label="Receipt Compliance"
          value={`${receiptPct}%`}
          delta=""
          positive={receiptPct >= 80}
          hint={`${receiptCount} of ${claims.length} claims have a receipt ref`}
          icon={Receipt}
        />
      </div>

      {/* Category Spend Mix Strip */}
      {categoryBreakdown.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-xs shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-bold text-gray-900">Spend Mix:</span>
            {categoryBreakdown.map((item) => (
              <button
                key={item.cat}
                type="button"
                onClick={() => setCatFilter(catFilter === item.cat ? 'all' : item.cat)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                  catFilter === item.cat
                    ? 'border-black bg-black text-white'
                    : 'border-gray-200 bg-gray-50 text-gray-700 hover:border-gray-300'
                }`}
              >
                <span className="font-semibold">{item.label}</span>
                <span className="tabular-nums opacity-80">
                  {formatMoney(fromPaisa(item.paisa))} ({item.pct}%)
                </span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {eligibleToApprove.length > 1 && (
              <Button variant="secondary" onClick={handleApproveAll} className="h-7 px-2.5 text-[11px]">
                <CheckCheck className="h-3 w-3" /> Approve All ({eligibleToApprove.length})
              </Button>
            )}
            {readyToSettle.length > 1 && (
              <Button onClick={handleSettleAll} className="h-7 px-2.5 text-[11px]">
                <Banknote className="h-3 w-3" /> Settle All ({readyToSettle.length})
              </Button>
            )}
          </div>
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
            placeholder="Search staff, description, receipt ref, or category..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{STATUS_OPTIONS.find((s) => s.key === statusFilter)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${statusOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} className="z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
            {STATUS_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setStatusFilter(s.key);
                  setStatusOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  statusFilter === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={catOpen} onOpenChange={setCatOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{CATEGORY_OPTIONS.find((c) => c.key === catFilter)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${catOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} className="z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
            {CATEGORY_OPTIONS.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => {
                  setCatFilter(c.key);
                  setCatOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  catFilter === c.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {c.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        

        <Button onClick={openFileModal} className="h-9 shrink-0">
          <Plus className="h-3.5 w-3.5" /> File Claim
        </Button>
      </div>

      {/* Row 3: ERP Table with Expandable Audit Trail */}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Claimant &amp; Description</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Category</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Receipt</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Spent On</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Amount</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={claims.length === 0 ? 'No expense claims filed yet' : 'No claims match your filter'} />
                  </td>
                </tr>
              ) : (
                filtered.map((c) => {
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
                              <p className="truncate font-semibold text-gray-900">{nameOf(c.staffId)}</p>
                              <p className="truncate text-[10.5px] text-gray-500">{c.description}</p>
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-2.5 align-middle font-medium text-gray-700">
                          {CLAIM_CATEGORY_LABEL[c.category]}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          {c.receiptRef ? (
                            <span className="truncate font-mono text-[10.5px] text-gray-700">{c.receiptRef}</span>
                          ) : (
                            <span className="inline-flex items-center rounded-sm bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                              No receipt
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle text-[11px] tabular-nums text-gray-600">
                          {c.incurredDate}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                          {formatMoney(claimAmount(c))}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span className={`inline-flex items-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[c.status]}`}>
                            {STATUS_LABEL[c.status]}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {c.status === 'submitted' && (
                              <>
                                <Button
                                  onClick={() => {
                                    const out = approveClaim(c.id, actorId);
                                    push(out.ok ? `Approved claim from ${nameOf(c.staffId)}` : out.error ?? 'Refused', out.ok ? 'success' : 'error');
                                  }}
                                  className="h-7 px-2.5 text-[11px]"
                                >
                                  Approve
                                </Button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRejectTarget(c);
                                    setRejectReason('');
                                    setRejectErr(null);
                                  }}
                                  title="Reject claim"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-red-600 hover:bg-red-50"
                                >
                                  <XCircle className="h-4 w-4" />
                                </button>
                              </>
                            )}
                            {c.status === 'approved' && (
                              <Button
                                onClick={() => {
                                  const out = settleClaim(c.id, actorId);
                                  push(out.ok ? `Settled ${formatMoney(claimAmount(c))} into payroll` : out.error ?? 'Refused', out.ok ? 'success' : 'error');
                                }}
                                className="h-7 px-2.5 text-[11px]"
                              >
                                <Banknote className="h-3 w-3" /> Settle
                              </Button>
                            )}
                            {c.status === 'paid' && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Payroll
                              </span>
                            )}
                            {c.status === 'rejected' && (
                              <span className="max-w-[140px] truncate text-[10.5px] text-red-600" title={c.rejectReason ?? ''}>
                                {c.rejectReason ?? 'Rejected'}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>

                      {open && (
                        <tr className="bg-gray-50/80">
                          <td colSpan={COL_WIDTHS.length} className="px-6 py-3 text-[11.5px] text-gray-600">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="font-semibold text-gray-900">Filed:</span> {fmtTs(c.filedAt)}
                                {c.decidedAt && c.decidedBy && (
                                  <>
                                    {' · '}
                                    <span className="font-semibold text-gray-900">
                                      {c.status === 'rejected' ? 'Rejected:' : 'Approved:'}
                                    </span>{' '}
                                    {fmtTs(c.decidedAt)} by {nameOf(c.decidedBy)}
                                  </>
                                )}
                                {c.paidAt && c.paidBy && (
                                  <>
                                    {' · '}
                                    <span className="font-semibold text-gray-900">Settled:</span>{' '}
                                    {fmtTs(c.paidAt)} by {nameOf(c.paidBy)}
                                  </>
                                )}
                              </div>
                              {c.adjustmentId && (
                                <span className="rounded-sm bg-emerald-50 px-2 py-0.5 font-mono text-[10px] text-emerald-700 ring-1 ring-inset ring-emerald-600/15">
                                  Payroll: {c.adjustmentId}
                                </span>
                              )}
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
                  <td className="px-3 py-2.5 text-right text-gray-900">{formatMoney(fromPaisa(footerPaisa))}</td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* File Claim Modal */}
      {fileOpen && (
        <Modal
          open={fileOpen}
          onClose={() => setFileOpen(false)}
          title="File Staff Expense Claim"
          subtitle="Approved claims settle into Staff ▸ Payroll as a one-time bonus adjustment."
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setFileOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSubmitClaim}>Submit Claim</Button>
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
                <FieldLabel>Claimant</FieldLabel>
                <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {fullName(s)} ({s.role})
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Receipt Ref (optional)</FieldLabel>
                <Input value={receiptRef} onChange={(e) => setReceiptRef(e.target.value)} placeholder="e.g. INV-8821" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Category</FieldLabel>
                <Select value={category} onChange={(e) => setCategory(e.target.value as ClaimCategory)}>
                  {CLAIM_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CLAIM_CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Amount</FieldLabel>
                <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" />
              </div>
              <div>
                <FieldLabel>Spent On</FieldLabel>
                <Input type="date" value={spentOn} onChange={(e) => setSpentOn(e.target.value)} />
              </div>
            </div>
            <div>
              <FieldLabel>Description</FieldLabel>
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="What was purchased and why..." />
            </div>
          </div>
        </Modal>
      )}

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <Modal
          open={Boolean(rejectTarget)}
          onClose={() => setRejectTarget(null)}
          title="Reject Expense Claim"
          subtitle={`Provide a reason for rejecting ${nameOf(rejectTarget.staffId)}'s claim (${formatMoney(claimAmount(rejectTarget))}).`}
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={handleConfirmReject}>
                Reject Claim
              </Button>
            </div>
          }
        >
          <div className="space-y-3">
            {rejectErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {rejectErr}
              </div>
            )}
            <div>
              <FieldLabel>Rejection Reason</FieldLabel>
              <Textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                rows={3}
                placeholder="e.g. Missing receipt or outside policy"
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
