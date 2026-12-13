'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Finance ▸ Payables — Supplier Accounts Payable Register & Statement Drill-Down.

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Download,
  HandCoins,
  Scale,
  Search,
  Truck,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button, EmptyPanel, FieldLabel, Input, Modal, Select, useToast } from '@/components/inventory/inventory-ui';
import { dayShort, round } from '@/lib/expense-model';
import { type RangeId } from '@/lib/dashboard-filters';
import {
  buildSupplierLedger,
  recordSupplierPayment,
  useExpenses,
  useReceipts,
  useSupplierPayments,
  useSuppliers,
  type LedgerEntry,
  type PaymentMethod,
} from '@/lib/inventory-store';
import { formatMoney } from '@/lib/pos-store';
import { downloadCsv, registerExportProvider } from '@/lib/csv-export';
import { logActivity } from '@/lib/audit-store';

/* -------------------------------- Constants ------------------------------- */

type ScopeFilter = 'all' | 'owed' | 'overdue' | 'settled';
type PayablesView = 'summary' | 'aging';

const SCOPE_OPTIONS: { key: ScopeFilter; label: string }[] = [
  { key: 'all', label: 'All Suppliers' },
  { key: 'owed', label: 'Balance Owed' },
  { key: 'overdue', label: 'Overdue Only' },
  { key: 'settled', label: 'Settled Only' },
];

interface AgingBuckets {
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90p: number;
}

interface PayableRow {
  supplierId: number;
  name: string;
  phone: string;
  terms: string;
  billed: number;
  paid: number;
  outstanding: number;
  overdueCount: number;
  overdueValue: number;
  oldestDue: string | null;
  aging: AgingBuckets;
  entries: LedgerEntry[];
}

const COL_WIDTHS = [220, 110, 125, 125, 135, 115, 110, 68];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);
const AGING_COL_WIDTHS = [210, 115, 115, 115, 115, 115, 125, 68];
const AGING_TABLE_MIN_W = AGING_COL_WIDTHS.reduce((a, b) => a + b, 0);

function computeApAging(entries: LedgerEntry[], paidTotal: number): AgingBuckets {
  const buckets: AgingBuckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90p: 0 };
  let creditPool = Math.max(0, paidTotal);
  const nowMs = Date.now();
  const bills = entries.filter((e) => e.debit > 0).sort((a, b) => a.date.localeCompare(b.date));
  for (const b of bills) {
    const applied = Math.min(creditPool, b.debit);
    creditPool = round(creditPool - applied);
    const rem = round(b.debit - applied);
    if (rem <= 0) continue;
    const refIso = (b.dueDate || b.date || '').slice(0, 10);
    const refMs = Date.parse(`${refIso}T00:00:00`);
    const daysPast = Number.isNaN(refMs) ? 0 : Math.floor((nowMs - refMs) / 86_400_000);
    if (daysPast <= 0) buckets.current = round(buckets.current + rem);
    else if (daysPast <= 30) buckets.d1_30 = round(buckets.d1_30 + rem);
    else if (daysPast <= 60) buckets.d31_60 = round(buckets.d31_60 + rem);
    else if (daysPast <= 90) buckets.d61_90 = round(buckets.d61_90 + rem);
    else buckets.d90p = round(buckets.d90p + rem);
  }
  return buckets;
}

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

function goToTab(tab: string) {
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
}

/* ---------------------------------- Root ---------------------------------- */

export default function PayablesScreen({ range: _range }: { range: RangeId }) {
  const suppliers = useSuppliers();
  const receipts = useReceipts();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [view, setView] = useState<PayablesView>('summary');
  const [viewOpen, setViewOpen] = useState(false);
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [inspectId, setInspectId] = useState<number | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Bank Transfer');
  const [payRef, setPayRef] = useState('');

  const rows = useMemo<PayableRow[]>(
    () =>
      suppliers.map((s) => {
        const entries = buildSupplierLedger(suppliers, receipts, expenses, payments, s.id);
        const billed = round(entries.reduce((t, e) => t + e.debit, 0));
        const paid = round(entries.reduce((t, e) => t + e.credit, 0));
        const outstanding = entries.length ? round(entries[entries.length - 1].balanceAfter ?? 0) : 0;
        const overdue = entries.filter((e) => e.overdue);
        const dues = entries
          .map((e) => e.dueDate)
          .filter((d): d is string => !!d)
          .sort();
        return {
          supplierId: s.id,
          name: s.name,
          phone: s.phone,
          terms: s.paymentTerms,
          billed,
          paid,
          outstanding,
          overdueCount: overdue.length,
          overdueValue: round(overdue.reduce((t, e) => t + e.debit, 0)),
          oldestDue: dues[0] ?? null,
          aging: computeApAging(entries, paid),
          entries,
        };
      }),
    [suppliers, receipts, expenses, payments],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (scope === 'owed' && r.outstanding <= 0) return false;
        if (scope === 'overdue' && r.overdueCount === 0) return false;
        if (scope === 'settled' && r.outstanding > 0) return false;
        if (!q) return true;
        return [r.name, r.phone, r.terms].some((v) => (v || '').toLowerCase().includes(q));
      })
      .sort((a, b) => b.outstanding - a.outstanding || a.name.localeCompare(b.name));
  }, [rows, scope, search]);

  const kpis = useMemo(() => {
    const totalOwed = round(rows.reduce((s, r) => s + Math.max(0, r.outstanding), 0));
    const totalPaid = round(rows.reduce((s, r) => s + r.paid, 0));
    const owedCount = rows.filter((r) => r.outstanding > 0).length;
    const overdueVal = round(rows.reduce((s, r) => s + r.overdueValue, 0));
    const overdueCount = rows.reduce((s, r) => s + r.overdueCount, 0);
    return { totalOwed, totalPaid, owedCount, overdueVal, overdueCount };
  }, [rows]);

  const filteredTotals = useMemo(
    () => ({
      billed: round(filtered.reduce((s, r) => s + r.billed, 0)),
      paid: round(filtered.reduce((s, r) => s + r.paid, 0)),
      outstanding: round(filtered.reduce((s, r) => s + r.outstanding, 0)),
      current: round(filtered.reduce((s, r) => s + r.aging.current, 0)),
      d1_30: round(filtered.reduce((s, r) => s + r.aging.d1_30, 0)),
      d31_60: round(filtered.reduce((s, r) => s + r.aging.d31_60, 0)),
      d61_90: round(filtered.reduce((s, r) => s + r.aging.d61_90, 0)),
      d90p: round(filtered.reduce((s, r) => s + r.aging.d90p, 0)),
    }),
    [filtered],
  );

  useEffect(() => {
    return registerExportProvider('payables', () => {
      if (view === 'aging') {
        return {
          filename: 'payables-aging-schedule',
          headers: ['Supplier', 'Current', '1-30 Days', '31-60 Days', '61-90 Days', '90+ Days', 'Total Outstanding'],
          rows: filtered.map((r) => [
            r.name,
            r.aging.current,
            r.aging.d1_30,
            r.aging.d31_60,
            r.aging.d61_90,
            r.aging.d90p,
            r.outstanding,
          ]),
        };
      }
      return {
        filename: 'payables-register',
        headers: ['Supplier', 'Phone', 'Terms', 'Total Billed', 'Paid', 'Outstanding', 'Overdue Bills', 'Next Due'],
        rows: filtered.map((r) => [
          r.name,
          r.phone,
          r.terms,
          r.billed,
          r.paid,
          r.outstanding,
          r.overdueCount,
          r.oldestDue ?? '',
        ]),
      };
    });
  }, [filtered, view]);

  const inspectRow = useMemo(
    () => (inspectId !== null ? rows.find((r) => r.supplierId === inspectId) ?? null : null),
    [inspectId, rows],
  );

  const handleRecordPayment = () => {
    if (!inspectRow) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      push('Enter a positive payment amount.');
      return;
    }
    recordSupplierPayment({
      supplierId: inspectRow.supplierId,
      amount: round(amt),
      method: payMethod,
      reference: payRef.trim() || `PAY-${Date.now().toString().slice(-5)}`,
      notes: 'Recorded via Finance Payables',
    });
    logActivity(
      'Supplier Payment Recorded',
      `${formatMoney(amt)} paid to ${inspectRow.name} via ${payMethod}`,
      { module: 'finance', severity: 'success' },
    );
    push(`Recorded ${formatMoney(amt)} payment to ${inspectRow.name}`);
    setPayAmount('');
    setPayRef('');
  };

  const handleExportSupplierStatement = () => {
    if (!inspectRow) return;
    downloadCsv(
      `ap-statement-${inspectRow.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      ['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Balance'],
      inspectRow.entries.map((e) => [
        e.date,
        e.type,
        e.ref,
        e.description ?? '',
        e.debit,
        e.credit,
        e.balanceAfter ?? 0,
      ]),
    );
    push(`Exported AP statement for ${inspectRow.name}`, 'success');
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Payable"
          value={formatMoney(kpis.totalOwed)}
          delta=""
          positive={kpis.totalOwed === 0}
          hint={`${kpis.owedCount} of ${rows.length} suppliers owed`}
          icon={HandCoins}
        />
        <StatCard
          label="Overdue Exposure"
          value={formatMoney(kpis.overdueVal)}
          delta=""
          positive={kpis.overdueCount === 0}
          hint={`${kpis.overdueCount} bill${kpis.overdueCount === 1 ? '' : 's'} past due terms`}
          icon={AlertTriangle}
        />
        <StatCard
          label="Total Settled"
          value={formatMoney(kpis.totalPaid)}
          delta=""
          positive
          hint="Payments recorded against bills"
          icon={Scale}
        />
        <StatCard
          label="Active Suppliers"
          value={String(rows.length)}
          delta=""
          positive
          hint="Tracked in accounts payable"
          icon={Truck}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier name, phone, or payment terms..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{view === 'aging' ? 'AP Aging Schedule' : 'Supplier Summary'}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                { key: 'summary', label: 'Supplier Summary' },
                { key: 'aging', label: 'AP Aging Schedule' },
              ] as const
            ).map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => {
                  setView(v.key);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  view === v.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={scopeOpen} onOpenChange={setScopeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{SCOPE_OPTIONS.find((s) => s.key === scope)?.label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${scopeOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {SCOPE_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setScope(s.key);
                  setScopeOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  scope === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        
      </div>

      {/* Row 3: Clean ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        {view === 'aging' ? (
          <>
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table
                data-erp-table="true"
                className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: AGING_TABLE_MIN_W }}
              >
                <ColGroup widths={AGING_COL_WIDTHS} />
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Supplier</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Current</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">1–30 Days</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">31–60 Days</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">61–90 Days</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">90+ Days</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Outstanding</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={AGING_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No supplier payables match your filters" />
                      </td>
                    </tr>
                  ) : (
                    filtered.map((r) => (
                      <tr key={r.supplierId} className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle">
                          <p className="truncate font-semibold text-gray-900">{r.name}</p>
                          <p className="mt-0.5 text-[10px] leading-tight text-gray-400">{r.terms}</p>
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                          {r.aging.current > 0 ? formatMoney(r.aging.current) : '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                          {r.aging.d1_30 > 0 ? formatMoney(r.aging.d1_30) : '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-amber-700">
                          {r.aging.d31_60 > 0 ? formatMoney(r.aging.d31_60) : '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-red-600">
                          {r.aging.d61_90 > 0 ? formatMoney(r.aging.d61_90) : '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-red-600">
                          {r.aging.d90p > 0 ? formatMoney(r.aging.d90p) : '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                          {formatMoney(r.outstanding)}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectId(r.supplierId);
                              setPayAmount(r.outstanding > 0 ? String(r.outstanding) : '');
                              setPayRef('');
                            }}
                            title="View supplier statement"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                          >
                            <img src="/link.png" alt="Inspect" className="h-4 w-4 object-contain" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {filtered.length > 0 && (
              <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
                <table
                  data-erp-table="true"
                  className="w-full border-collapse text-[12px]"
                  style={{ tableLayout: 'fixed', minWidth: AGING_TABLE_MIN_W }}
                >
                  <ColGroup widths={AGING_COL_WIDTHS} />
                  <tfoot className="font-semibold">
                    <tr className="tabular-nums">
                      <td className="text-gray-900">Total ({filtered.length})</td>
                      <td className="text-gray-700">{formatMoney(filteredTotals.current)}</td>
                      <td className="text-gray-700">{formatMoney(filteredTotals.d1_30)}</td>
                      <td className="text-amber-700">{formatMoney(filteredTotals.d31_60)}</td>
                      <td className="text-red-600">{formatMoney(filteredTotals.d61_90)}</td>
                      <td className="text-red-600">{formatMoney(filteredTotals.d90p)}</td>
                      <td className="text-gray-900">{formatMoney(filteredTotals.outstanding)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        ) : (
        <>
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Supplier</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Terms</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Total Billed</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Paid</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Outstanding</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Next Due</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No supplier payables match your filters" />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const statusLabel =
                    r.overdueCount > 0 ? 'Overdue' : r.outstanding > 0 ? 'Owed' : 'Settled';
                  const statusTone =
                    r.overdueCount > 0
                      ? 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15'
                      : r.outstanding > 0
                      ? 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20'
                      : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15';
                  return (
                    <tr key={r.supplierId} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="truncate font-semibold text-gray-900" title={r.name}>
                          {r.name}
                        </p>
                        <p className="mt-0.5 text-[10px] leading-tight text-gray-400">{r.phone || '—'}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                          {r.terms}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {formatMoney(r.billed)}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-emerald-700">
                        {formatMoney(r.paid)}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {formatMoney(r.outstanding)}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                        {r.oldestDue ? dayShort(r.oldestDue) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${statusTone}`}
                        >
                          {statusLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectId(r.supplierId);
                            setPayAmount(r.outstanding > 0 ? String(r.outstanding) : '');
                            setPayRef('');
                          }}
                          aria-label={`Inspect statement for ${r.name}`}
                          title="View supplier statement"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <img src="/link.png" alt="Inspect" className="h-4 w-4 object-contain" />
                        </button>
                      </td>
                    </tr>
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
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td className="text-gray-900">{formatMoney(filteredTotals.billed)}</td>
                  <td className="text-emerald-700">{formatMoney(filteredTotals.paid)}</td>
                  <td className="text-gray-900">{formatMoney(filteredTotals.outstanding)}</td>
                  <td />
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        </>
        )}
      </div>

      {/* Supplier Payables Statement Modal */}
      {inspectRow && (
        <Modal
          open={!!inspectRow}
          onClose={() => setInspectId(null)}
          title={`Payables Statement · ${inspectRow.name}`}
          subtitle={`${inspectRow.terms} terms · ${inspectRow.entries.length} ledger entries`}
          maxWidth="max-w-3xl"
          footer={
            <>
              <Button variant="secondary" onClick={handleExportSupplierStatement}>
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </Button>
              <Button variant="secondary" onClick={() => setInspectId(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  setInspectId(null);
                  goToTab('suppliers');
                }}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                Settle in Suppliers
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Total Billed</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">{formatMoney(inspectRow.billed)}</p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Paid</p>
                <p className="mt-1 text-base font-bold tabular-nums text-emerald-700">{formatMoney(inspectRow.paid)}</p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Outstanding</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {formatMoney(inspectRow.outstanding)}
                </p>
              </div>
            </div>

            {inspectRow.outstanding > 0 && (
              <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">Quick Pay Presets</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPayAmount(String(inspectRow.outstanding))}
                      className="rounded-md border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-medium text-gray-700 hover:bg-gray-100"
                    >
                      Pay Full ({formatMoney(inspectRow.outstanding)})
                    </button>
                    {inspectRow.overdueValue > 0 && (
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(Math.min(inspectRow.outstanding, inspectRow.overdueValue)))}
                        className="rounded-md border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                      >
                        Overdue ({formatMoney(Math.min(inspectRow.outstanding, inspectRow.overdueValue))})
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-end gap-2.5">
                <div className="w-32">
                  <FieldLabel>Pay Amount</FieldLabel>
                  <Input
                    type="number"
                    min="1"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="w-36">
                  <FieldLabel>Method</FieldLabel>
                  <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cash">Cash</option>
                    <option value="Check">Check</option>
                    <option value="Card">Card</option>
                  </Select>
                </div>
                <div className="min-w-[130px] flex-1">
                  <FieldLabel>Reference</FieldLabel>
                  <Input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="e.g. TXN-8812"
                  />
                </div>
                <Button onClick={handleRecordPayment}>Record Payment</Button>
                </div>
              </div>
            )}

            <div className="inv-no-scrollbar max-h-72 overflow-auto rounded-lg border border-gray-200">
              <table role="grid" data-erp-table="true" className="w-full border-collapse text-[12px]">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[11px] text-white/90">
                    <th className="px-3 py-2.5 text-left font-normal">Date</th>
                    <th className="px-3 py-2.5 text-left font-normal">Type</th>
                    <th className="px-3 py-2.5 text-left font-normal">Ref</th>
                    <th className="px-3 py-2.5 text-left font-normal">Debit</th>
                    <th className="px-3 py-2.5 text-left font-normal">Credit</th>
                    <th className="px-3 py-2.5 text-right font-normal">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {inspectRow.entries.map((e) => (
                    <tr key={e.id} className="hover:bg-gray-50/70">
                      <td className="whitespace-nowrap px-3 py-2 text-gray-700">{dayShort(e.date)}</td>
                      <td className="px-3 py-2">
                        <span className="inline-flex rounded-sm bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                          {e.type}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-gray-600">{e.ref}</td>
                      <td className="px-3 py-2 tabular-nums text-gray-900">
                        {e.debit > 0 ? formatMoney(e.debit) : '—'}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-emerald-700">
                        {e.credit > 0 ? formatMoney(e.credit) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                        {formatMoney(e.balanceAfter ?? 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
