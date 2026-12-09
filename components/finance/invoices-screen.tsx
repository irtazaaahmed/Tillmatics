'use client';

// Finance ▸ Invoices — Unified Customer Invoice & Supplier Bill Register.
//
// Reads live records from:
//   • Customer invoices: `creditLedgerLines(orders, customers, transactions)` (crm-store)
//   • Supplier bills:    `buildSupplierLedger(suppliers, receipts, expenses, payments)` (inventory-store)

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Files,
  Scale,
  Search,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button, EmptyPanel, Input, Modal, useToast } from '@/components/inventory/inventory-ui';
import { isDayInListWindow, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { dayShort, round } from '@/lib/expense-model';
import {
  addCreditTransaction,
  creditLedgerLines,
  useCreditTransactions,
  useCustomers,
  type LedgerLine,
} from '@/lib/crm-store';
import {
  buildSupplierLedger,
  recordSupplierPayment,
  useExpenses,
  useReceipts,
  useSupplierPayments,
  useSuppliers,
} from '@/lib/inventory-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { registerExportProvider } from '@/lib/csv-export';
import { useSession } from '@/lib/session-store';

/* ---------------------------------- Types --------------------------------- */

type RegisterFilter = 'all' | 'customer' | 'supplier';
type StatusFilter = 'All' | 'Paid' | 'Partial' | 'Unpaid' | 'Overdue' | 'On Terms';
type SortMode = 'newest' | 'overdue' | 'highest-billed' | 'highest-balance';

interface UnifiedInvoice {
  id: string;
  side: 'customer' | 'supplier';
  counterpartyId: number;
  date: string;
  ref: string;
  counterparty: string;
  description: string;
  docType: string;
  billed: number;
  balance: number | null;
  dueDate: string | null;
  ageDays: number;
  overdueDays: number;
  status: 'Paid' | 'Partial' | 'Unpaid' | 'Overdue' | 'On Terms' | 'Cancelled';
}

const SORT_OPTIONS: { key: SortMode; label: string }[] = [
  { key: 'newest', label: 'Newest First' },
  { key: 'overdue', label: 'Overdue First' },
  { key: 'highest-billed', label: 'Highest Billed' },
  { key: 'highest-balance', label: 'Highest Balance' },
];

function daysBetween(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
}

const REGISTER_OPTIONS: { key: RegisterFilter; label: string }[] = [
  { key: 'all', label: 'All Registers' },
  { key: 'customer', label: 'Customer Invoices' },
  { key: 'supplier', label: 'Supplier Bills' },
];

const STATUS_OPTIONS: StatusFilter[] = ['All', 'Paid', 'Partial', 'Unpaid', 'Overdue', 'On Terms'];

const STATUS_TONE: Record<UnifiedInvoice['status'], string> = {
  Paid: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  'On Terms': 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  Partial: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Unpaid: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Overdue: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
  Cancelled: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-500/15',
};

const COL_WIDTHS = [116, 150, 220, 120, 120, 130, 110, 68];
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

const dayOf = (d: string | number) =>
  typeof d === 'number' ? new Date(d).toISOString().slice(0, 10) : d.slice(0, 10);

function fmtDay(iso: string): string {
  if (!iso) return '—';
  const ms = Date.parse(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function goToTab(tab: string) {
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
}

function mapCustomerStatus(s: string): UnifiedInvoice['status'] {
  if (s === 'PAID') return 'Paid';
  if (s === 'PARTIAL') return 'Partial';
  if (s === 'CANCELLED') return 'Cancelled';
  return 'Unpaid';
}

/* ---------------------------------- Root ---------------------------------- */

export default function InvoicesScreen({ range }: { range: RangeId }) {
  const orders = usePosOrders();
  const customers = useCustomers();
  const transactions = useCreditTransactions();

  const suppliers = useSuppliers();
  const receipts = useReceipts();
  const expenses = useExpenses();
  const payments = useSupplierPayments();

  const session = useSession();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [register, setRegister] = useState<RegisterFilter>('all');
  const [registerOpen, setRegisterOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [statusOpen, setStatusOpen] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [sortOpen, setSortOpen] = useState(false);
  const [inspectItem, setInspectItem] = useState<UnifiedInvoice | null>(null);
  const [settleAmt, setSettleAmt] = useState('');
  const [settleNote, setSettleNote] = useState('');

  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c.name])), [customers]);

  // Unified register across Customer Invoices & Supplier Bills
  const allDocs = useMemo<UnifiedInvoice[]>(() => {
    const out: UnifiedInvoice[] = [];

    for (const l of creditLedgerLines(orders, customers, transactions)) {
      if (!l.invoice) continue;
      const line = l as LedgerLine;
      const dStr = dayOf(line.date);
      const age = daysBetween(dStr);
      out.push({
        id: `cust:${line.key}`,
        side: 'customer',
        counterpartyId: line.customerId,
        date: dStr,
        ref: line.invoice as string,
        counterparty: customerMap.get(line.customerId) ?? `Customer #${line.customerId}`,
        description: line.balance > 0 ? 'Credit sale invoice' : 'Settled customer invoice',
        docType: 'Invoice',
        billed: round(line.amount),
        balance: round(line.balance),
        dueDate: null,
        ageDays: age,
        overdueDays: line.balance > 0 ? age : 0,
        status: mapCustomerStatus(line.status),
      });
    }

    for (const s of suppliers) {
      const ledger = buildSupplierLedger(suppliers, receipts, expenses, payments, s.id);
      for (const e of ledger) {
        if (e.type === 'Payment' || e.debit <= 0) continue;
        const due = e.dueDate ?? null;
        out.push({
          id: `sup:${s.id}:${e.id}`,
          side: 'supplier',
          counterpartyId: s.id,
          date: e.date,
          ref: e.ref,
          counterparty: s.name,
          description: e.description || `${e.type} bill`,
          docType: e.type,
          billed: round(e.debit),
          balance: null,
          dueDate: due,
          ageDays: daysBetween(e.date),
          overdueDays: e.overdue && due ? daysBetween(due) : 0,
          status: e.overdue ? 'Overdue' : 'On Terms',
        });
      }
    }

    return out.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }, [orders, customers, transactions, customerMap, suppliers, receipts, expenses, payments]);

  // The selected period is the period. Falling back to the whole history when the
  // window held no documents printed all-time totals under a period label.
  const periodDocs = useMemo(
    () => allDocs.filter((d) => isDayInListWindow(d.date, range)),
    [allDocs, range],
  );

  const activeDocs = periodDocs;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = activeDocs.filter((d) => {
      if (register !== 'all' && d.side !== register) return false;
      if (statusFilter !== 'All' && d.status !== statusFilter) return false;
      if (!q) return true;
      return [d.ref, d.counterparty, d.description, d.docType, d.status, d.date].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
    return [...list].sort((a, b) => {
      if (sortMode === 'overdue') {
        const aScore = a.status === 'Overdue' ? 2 : a.overdueDays > 0 ? 1 : 0;
        const bScore = b.status === 'Overdue' ? 2 : b.overdueDays > 0 ? 1 : 0;
        return bScore - aScore || b.overdueDays - a.overdueDays || b.date.localeCompare(a.date);
      }
      if (sortMode === 'highest-billed') return b.billed - a.billed || b.date.localeCompare(a.date);
      if (sortMode === 'highest-balance') return (b.balance ?? b.billed) - (a.balance ?? a.billed);
      return b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
    });
  }, [activeDocs, register, statusFilter, search, sortMode]);

  useEffect(() => {
    return registerExportProvider('fin-invoices', () => ({
      filename: `invoices-${register}-${range}`,
      headers: ['Date', 'Side', 'Reference', 'Counterparty', 'Type', 'Billed', 'Balance', 'Due Date', 'Age (Days)', 'Status'],
      rows: filtered.map((d) => [
        d.date,
        d.side === 'customer' ? 'Customer' : 'Supplier',
        d.ref,
        d.counterparty,
        d.docType,
        d.billed,
        d.balance ?? '',
        d.dueDate ?? '',
        d.ageDays,
        d.status,
      ]),
    }));
  }, [filtered, register, range]);

  const handleQuickSettle = () => {
    if (!inspectItem) return;
    const defaultAmt = inspectItem.side === 'customer' ? (inspectItem.balance ?? 0) : inspectItem.billed;
    const amt = Number(settleAmt || defaultAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      push('Enter a valid payment amount', 'error');
      return;
    }
    if (inspectItem.side === 'customer') {
      addCreditTransaction({
        customerId: inspectItem.counterpartyId,
        type: 'Payment Received',
        amount: amt,
        description: settleNote.trim() || `Payment against ${inspectItem.ref}`,
        // A payment is recorded under the signed-in staff only; an invented
        // "Manager" would credit the receipt to a person who may not exist.
        staffName: session?.name,
      });
      push(`Recorded ${formatMoney(amt)} payment for ${inspectItem.counterparty}`, 'success');
    } else {
      recordSupplierPayment({
        supplierId: inspectItem.counterpartyId,
        date: new Date().toISOString().slice(0, 10),
        amount: amt,
        method: 'Bank Transfer',
        reference: settleNote.trim() || inspectItem.ref,
        notes: `Settled against ${inspectItem.ref}`,
      });
      push(`Recorded ${formatMoney(amt)} supplier payment for ${inspectItem.counterparty}`, 'success');
    }
    setSettleAmt('');
    setSettleNote('');
    setInspectItem(null);
  };

  const kpis = useMemo(() => {
    const cust = activeDocs.filter((d) => d.side === 'customer');
    const sup = activeDocs.filter((d) => d.side === 'supplier');
    const openCust = cust.filter((d) => (d.balance ?? 0) > 0);
    const overdueSup = sup.filter((d) => d.status === 'Overdue');
    return {
      totalBilled: round(activeDocs.reduce((s, d) => s + d.billed, 0)),
      totalCount: activeDocs.length,
      openCustVal: round(openCust.reduce((s, d) => s + (d.balance ?? 0), 0)),
      openCustCount: openCust.length,
      supVal: round(sup.reduce((s, d) => s + d.billed, 0)),
      supCount: sup.length,
      overdueVal: round(overdueSup.reduce((s, d) => s + d.billed, 0)),
      overdueCount: overdueSup.length,
    };
  }, [activeDocs]);

  const filteredTotals = useMemo(
    () => ({
      billed: round(filtered.reduce((s, d) => s + d.billed, 0)),
      balance: round(filtered.reduce((s, d) => s + (d.balance ?? 0), 0)),
    }),
    [filtered],
  );

  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Invoiced"
          value={formatMoney(kpis.totalBilled)}
          delta=""
          positive
          hint={`${kpis.totalCount} documents · ${rangeLabel}`}
          icon={Files}
        />
        <StatCard
          label="Customer Receivables"
          value={formatMoney(kpis.openCustVal)}
          delta=""
          positive={kpis.openCustVal === 0}
          hint={`${kpis.openCustCount} open customer invoice${kpis.openCustCount === 1 ? '' : 's'}`}
          icon={Scale}
        />
        <StatCard
          label="Supplier Bills"
          value={formatMoney(kpis.supVal)}
          delta=""
          positive
          hint={`${kpis.supCount} bill${kpis.supCount === 1 ? '' : 's'} debited to payables`}
          icon={Truck}
        />
        <StatCard
          label="Past Due Bills"
          value={formatMoney(kpis.overdueVal)}
          delta=""
          positive={kpis.overdueCount === 0}
          hint={`${kpis.overdueCount} bill${kpis.overdueCount === 1 ? '' : 's'} beyond terms`}
          icon={AlertTriangle}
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
            placeholder="Search invoice #, bill ref, customer, or supplier..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Register Dropdown */}
        <Popover open={registerOpen} onOpenChange={setRegisterOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{REGISTER_OPTIONS.find((r) => r.key === register)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${registerOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {REGISTER_OPTIONS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => {
                  setRegister(r.key);
                  setRegisterOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  register === r.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {r.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        {/* Compact Filters & Sort Popover */}
        {(() => {
          const activeCount = (statusFilter !== 'All' ? 1 : 0) + (sortMode !== 'newest' ? 1 : 0);
          return (
            <Popover open={statusOpen} onOpenChange={setStatusOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    activeCount > 0
                      ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                      : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Filters</span>
                  {activeCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-semibold">
                      {activeCount}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={6}
                className="z-[120] w-64 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-900">Filter &amp; Sort</span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter('All');
                        setSortMode('newest');
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Status</label>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s === 'All' ? 'All Statuses' : s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Sort By</label>
                    <select
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SortMode)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {SORT_OPTIONS.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          );
        })()}
      </div>

      {/* Row 3: Unified ERP Table */}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Date</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Reference</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Counterparty</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Type</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Billed</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Balance / Due</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No invoices or bills found" />
                  </td>
                </tr>
              ) : (
                filtered.map((doc) => (
                  <tr key={doc.id} className="transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2.5 align-middle">
                      <p className="font-medium text-gray-900">{dayShort(doc.date)}</p>
                      <p className="text-[10px] leading-tight text-gray-400">{doc.date}</p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-mono text-[11px] font-medium text-gray-900" title={doc.ref}>
                        {doc.ref}
                      </p>
                      <p className="mt-0.5 text-[10px] text-gray-400">
                        {doc.side === 'customer' ? 'Customer' : 'Supplier'}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-semibold text-gray-900" title={doc.counterparty}>
                        {doc.counterparty}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] leading-tight text-gray-400" title={doc.description}>
                        {doc.description}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                        {doc.docType}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {formatMoney(doc.billed)}
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                      {doc.side === 'customer' ? (
                        <div>
                          <span className={doc.balance && doc.balance > 0 ? 'font-semibold text-gray-900' : 'text-gray-400'}>
                            {formatMoney(doc.balance ?? 0)}
                          </span>
                          {doc.balance && doc.balance > 0 ? (
                            <p className={`text-[10px] leading-tight ${doc.ageDays > 30 ? 'text-red-600' : 'text-gray-400'}`}>
                              Age {doc.ageDays}d
                            </p>
                          ) : null}
                        </div>
                      ) : doc.dueDate ? (
                        <div>
                          <span className={doc.status === 'Overdue' ? 'font-medium text-red-600' : 'text-gray-600'}>
                            Due {dayShort(doc.dueDate)}
                          </span>
                          {doc.overdueDays > 0 && (
                            <p className="text-[10px] leading-tight text-red-600">{doc.overdueDays}d overdue</p>
                          )}
                        </div>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[doc.status]}`}
                      >
                        {doc.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle">
                      <button
                        type="button"
                        onClick={() => setInspectItem(doc)}
                        aria-label={`Inspect ${doc.ref}`}
                        title="Inspect document"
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
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td />
                  <td />
                  <td className="text-gray-900">{formatMoney(filteredTotals.billed)}</td>
                  <td className="text-gray-700">
                    {filteredTotals.balance > 0 ? formatMoney(filteredTotals.balance) : '—'}
                  </td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Document Inspector Modal */}
      {inspectItem && (
        <Modal
          open={!!inspectItem}
          onClose={() => setInspectItem(null)}
          title={`${inspectItem.side === 'customer' ? 'Customer Invoice' : 'Supplier Bill'} · ${inspectItem.ref}`}
          subtitle={`${inspectItem.counterparty} · ${fmtDay(inspectItem.date)}`}
          maxWidth="max-w-lg"
          footer={
            <>
              <Button variant="secondary" onClick={() => setInspectItem(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  const target = inspectItem.side === 'customer' ? 'credit-ledger' : 'suppliers';
                  setInspectItem(null);
                  goToTab(target);
                }}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                {inspectItem.side === 'customer' ? 'Open Credit Ledger' : 'Open Suppliers'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Billed Amount</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {formatMoney(inspectItem.billed)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  {inspectItem.side === 'customer' ? 'Remaining Balance' : 'Due Date'}
                </p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {inspectItem.side === 'customer'
                    ? formatMoney(inspectItem.balance ?? 0)
                    : inspectItem.dueDate
                    ? fmtDay(inspectItem.dueDate)
                    : 'On terms'}
                </p>
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-gray-200">
              <div className="divide-y divide-gray-100 text-[12px]">
                {[
                  { label: 'Register', val: inspectItem.side === 'customer' ? 'Customer Invoices' : 'Supplier Bills' },
                  { label: 'Reference', val: inspectItem.ref },
                  { label: 'Counterparty', val: inspectItem.counterparty },
                  { label: 'Document Type', val: inspectItem.docType },
                  { label: 'Date', val: fmtDay(inspectItem.date) },
                  { label: 'Age', val: `${inspectItem.ageDays} day${inspectItem.ageDays === 1 ? '' : 's'}${inspectItem.overdueDays > 0 ? ` (${inspectItem.overdueDays}d overdue)` : ''}` },
                  { label: 'Status', val: inspectItem.status },
                  { label: 'Description', val: inspectItem.description },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-4 px-4 py-2.5">
                    <span className="text-gray-500">{row.label}</span>
                    <span className="truncate font-medium text-gray-900">{row.val}</span>
                  </div>
                ))}
              </div>
            </div>

            {((inspectItem.side === 'customer' && (inspectItem.balance ?? 0) > 0) ||
              (inspectItem.side === 'supplier' && inspectItem.status !== 'Paid')) && (
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-xs font-semibold text-gray-900">
                  {inspectItem.side === 'customer' ? 'Record Customer Payment' : 'Record Supplier Payment'}
                </p>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[120px_1fr_auto]">
                  <Input
                    type="number"
                    min="1"
                    value={settleAmt}
                    onChange={(e) => setSettleAmt(e.target.value)}
                    placeholder={String(inspectItem.side === 'customer' ? (inspectItem.balance ?? 0) : inspectItem.billed)}
                  />
                  <Input
                    value={settleNote}
                    onChange={(e) => setSettleNote(e.target.value)}
                    placeholder="Reference / payment note..."
                  />
                  <button
                    type="button"
                    onClick={handleQuickSettle}
                    style={{ fontWeight: 500, fontSize: '0.75rem' }}
                    className="inline-flex shrink-0 items-center justify-center rounded-md bg-black px-4 py-2 text-xs text-white shadow-sm transition-all hover:bg-neutral-800"
                  >
                    Record Payment
                  </button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
