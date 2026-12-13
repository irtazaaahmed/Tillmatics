'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Finance ▸ Receivables — Customer Accounts Receivable Register & Statement Drill-Down.

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Copy,
  Download,
  ReceiptText,
  Scale,
  Search,
  Wallet,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button, EmptyPanel, FieldLabel, Input, Modal, useToast } from '@/components/inventory/inventory-ui';
import { dayShort, round } from '@/lib/expense-model';
import { type RangeId } from '@/lib/dashboard-filters';
import { addCreditTransaction, creditLedgerLines, useCreditTransactions, useCustomers, type LedgerLine } from '@/lib/crm-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { useSession } from '@/lib/session-store';
import { downloadCsv, registerExportProvider } from '@/lib/csv-export';
import { logActivity } from '@/lib/audit-store';

/* -------------------------------- Constants ------------------------------- */

type ScopeFilter = 'all' | 'owing' | 'over' | 'bills';
type ReceivablesView = 'summary' | 'aging';

const SCOPE_OPTIONS: { key: ScopeFilter; label: string }[] = [
  { key: 'all', label: 'All Customers' },
  { key: 'owing', label: 'Balance Owing' },
  { key: 'over', label: 'Over Credit Limit' },
  { key: 'bills', label: 'With Open Bills' },
];

interface ArAgingBuckets {
  d0_30: number;
  d31_60: number;
  d61_90: number;
  d90p: number;
}

interface ReceivableRow {
  customerId: number;
  name: string;
  phone: string;
  outstanding: number;
  creditLimit: number;
  usedPct: number | null;
  openBills: number;
  oldestBill: string | null;
  oldestBillBalance: number;
  aging: ArAgingBuckets;
  lines: LedgerLine[];
}

const COL_WIDTHS = [210, 125, 145, 95, 110, 130, 110, 68];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);
const AGING_COL_WIDTHS = [220, 125, 125, 125, 125, 135, 68];
const AGING_TABLE_MIN_W = AGING_COL_WIDTHS.reduce((a, b) => a + b, 0);

function computeArAging(openLines: LedgerLine[]): ArAgingBuckets {
  const buckets: ArAgingBuckets = { d0_30: 0, d31_60: 0, d61_90: 0, d90p: 0 };
  const nowMs = Date.now();
  for (const l of openLines) {
    if (l.balance <= 0) continue;
    const dStr = typeof l.date === 'number' ? new Date(l.date).toISOString().slice(0, 10) : l.date.slice(0, 10);
    const ms = Date.parse(`${dStr}T00:00:00`);
    const age = Number.isNaN(ms) ? 0 : Math.max(0, Math.floor((nowMs - ms) / 86_400_000));
    if (age <= 30) buckets.d0_30 = round(buckets.d0_30 + l.balance);
    else if (age <= 60) buckets.d31_60 = round(buckets.d31_60 + l.balance);
    else if (age <= 90) buckets.d61_90 = round(buckets.d61_90 + l.balance);
    else buckets.d90p = round(buckets.d90p + l.balance);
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

const dayOf = (d: string | number) =>
  typeof d === 'number' ? new Date(d).toISOString().slice(0, 10) : d.slice(0, 10);

function goToTab(tab: string) {
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
}

/* ---------------------------------- Root ---------------------------------- */

export default function ReceivablesScreen({ range: _range }: { range: RangeId }) {
  const customers = useCustomers();
  const orders = usePosOrders();
  const transactions = useCreditTransactions();
  const session = useSession();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [view, setView] = useState<ReceivablesView>('summary');
  const [viewOpen, setViewOpen] = useState(false);
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [inspectId, setInspectId] = useState<number | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');

  const linesByCustomer = useMemo(() => {
    const map = new Map<number, LedgerLine[]>();
    for (const l of creditLedgerLines(orders, customers, transactions)) {
      const list = map.get(l.customerId);
      if (list) list.push(l);
      else map.set(l.customerId, [l]);
    }
    return map;
  }, [orders, customers, transactions]);

  const rows = useMemo<ReceivableRow[]>(
    () =>
      customers.map((c) => {
        const lines = linesByCustomer.get(c.id) ?? [];
        const open = lines.filter((l) => l.invoice !== null && l.balance > 0);
        // CRM convention: negative creditBalance = debt owed by customer
        const outstanding = c.creditBalance < 0 ? round(Math.abs(c.creditBalance)) : 0;
        const openSorted = [...open].sort((a, b) => dayOf(a.date).localeCompare(dayOf(b.date)));
        return {
          customerId: c.id,
          name: c.name,
          phone: c.phone,
          outstanding,
          creditLimit: c.creditLimit,
          usedPct: c.creditLimit > 0 ? Math.round((outstanding / c.creditLimit) * 100) : null,
          openBills: open.length,
          oldestBill: openSorted[0] ? dayOf(openSorted[0].date) : null,
          oldestBillBalance: openSorted[0] ? round(openSorted[0].balance) : 0,
          aging: computeArAging(open),
          lines,
        };
      }),
    [customers, linesByCustomer],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (scope === 'owing' && r.outstanding <= 0) return false;
        if (scope === 'over' && !(r.creditLimit > 0 && r.outstanding > r.creditLimit)) return false;
        if (scope === 'bills' && r.openBills === 0) return false;
        if (!q) return true;
        return [r.name, r.phone].some((v) => (v || '').toLowerCase().includes(q));
      })
      .sort((a, b) => b.outstanding - a.outstanding || a.name.localeCompare(b.name));
  }, [rows, scope, search]);

  const kpis = useMemo(() => {
    const totalOwing = round(rows.reduce((s, r) => s + r.outstanding, 0));
    const owingCount = rows.filter((r) => r.outstanding > 0).length;
    const overLimit = rows.filter((r) => r.creditLimit > 0 && r.outstanding > r.creditLimit).length;
    const openBills = rows.reduce((s, r) => s + r.openBills, 0);
    return { totalOwing, owingCount, overLimit, openBills };
  }, [rows]);

  const filteredTotals = useMemo(
    () => ({
      limit: round(filtered.reduce((s, r) => s + r.creditLimit, 0)),
      openBills: filtered.reduce((s, r) => s + r.openBills, 0),
      outstanding: round(filtered.reduce((s, r) => s + r.outstanding, 0)),
      d0_30: round(filtered.reduce((s, r) => s + r.aging.d0_30, 0)),
      d31_60: round(filtered.reduce((s, r) => s + r.aging.d31_60, 0)),
      d61_90: round(filtered.reduce((s, r) => s + r.aging.d61_90, 0)),
      d90p: round(filtered.reduce((s, r) => s + r.aging.d90p, 0)),
    }),
    [filtered],
  );

  useEffect(() => {
    return registerExportProvider('receivables', () => {
      if (view === 'aging') {
        return {
          filename: 'receivables-aging-schedule',
          headers: ['Customer', 'Phone', '0-30 Days', '31-60 Days', '61-90 Days', '90+ Days', 'Total Outstanding'],
          rows: filtered.map((r) => [
            r.name,
            r.phone,
            r.aging.d0_30,
            r.aging.d31_60,
            r.aging.d61_90,
            r.aging.d90p,
            r.outstanding,
          ]),
        };
      }
      return {
        filename: 'receivables-register',
        headers: ['Customer', 'Phone', 'Credit Limit', 'Utilization %', 'Open Bills', 'Oldest Bill', 'Outstanding'],
        rows: filtered.map((r) => [
          r.name,
          r.phone,
          r.creditLimit,
          r.usedPct ?? '',
          r.openBills,
          r.oldestBill ?? '',
          r.outstanding,
        ]),
      };
    });
  }, [filtered, view]);

  const inspectRow = useMemo(
    () => (inspectId !== null ? rows.find((r) => r.customerId === inspectId) ?? null : null),
    [inspectId, rows],
  );

  const handleCollectPayment = () => {
    if (!inspectRow) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      push('Enter a positive payment amount.');
      return;
    }
    const tx = addCreditTransaction({
      customerId: inspectRow.customerId,
      type: 'Payment Received',
      amount: round(amt),
      description: payNote.trim() || 'Payment received via Receivables',
      staffName: session?.name ?? 'Manager',
    });
    if (!tx) {
      push('Could not record payment.');
      return;
    }
    logActivity(
      'Receivable Collected',
      `Collected ${formatMoney(amt)} from ${inspectRow.name}`,
      { module: 'finance', severity: 'success' },
    );
    push(`Collected ${formatMoney(amt)} from ${inspectRow.name}`);
    setPayAmount('');
    setPayNote('');
  };

  const handleExportCustomerStatement = () => {
    if (!inspectRow) return;
    downloadCsv(
      `ar-statement-${inspectRow.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      ['Date', 'Invoice / Ref', 'Status', 'Amount', 'Balance'],
      inspectRow.lines.map((l) => [dayOf(l.date), l.invoice ?? 'Payment', l.status, l.amount, l.balance]),
    );
    push(`Exported AR statement for ${inspectRow.name}`, 'success');
  };

  const handleCopyReminder = () => {
    if (!inspectRow) return;
    const msg = `Hello ${inspectRow.name}, this is a friendly reminder regarding your outstanding account balance of ${formatMoney(inspectRow.outstanding)} (${inspectRow.openBills} open invoice${inspectRow.openBills === 1 ? '' : 's'}). Please settle at your earliest convenience. Thank you!`;
    navigator.clipboard?.writeText(msg).then(
      () => push('Payment reminder copied to clipboard', 'success'),
      () => push('Could not access clipboard', 'error'),
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Receivables"
          value={formatMoney(kpis.totalOwing)}
          delta=""
          positive={kpis.totalOwing === 0}
          hint={`${kpis.owingCount} customer${kpis.owingCount === 1 ? '' : 's'} with open balance`}
          icon={Wallet}
        />
        <StatCard
          label="Open Invoices"
          value={String(kpis.openBills)}
          delta=""
          positive={kpis.openBills === 0}
          hint="Unsettled customer credit bills"
          icon={ReceiptText}
        />
        <StatCard
          label="Over Credit Limit"
          value={String(kpis.overLimit)}
          delta=""
          positive={kpis.overLimit === 0}
          hint="Accounts exceeding agreed limit"
          icon={AlertTriangle}
        />
        <StatCard
          label="Credit Accounts"
          value={String(rows.length)}
          delta=""
          positive
          hint="Tracked in customer ledger"
          icon={Scale}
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
            placeholder="Search customer name or phone..."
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
              <span>{view === 'aging' ? 'AR Aging Schedule' : 'Customer Summary'}</span>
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
                { key: 'summary', label: 'Customer Summary' },
                { key: 'aging', label: 'AR Aging Schedule' },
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
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Customer</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">0–30 Days</th>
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
                        <EmptyPanel row title="No customer receivables match your filters" />
                      </td>
                    </tr>
                  ) : (
                    filtered.map((r) => (
                      <tr key={r.customerId} className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle">
                          <p className="truncate font-semibold text-gray-900">{r.name}</p>
                          <p className="mt-0.5 text-[10px] leading-tight text-gray-400">{r.phone || '—'}</p>
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                          {r.aging.d0_30 > 0 ? formatMoney(r.aging.d0_30) : '—'}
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
                              setInspectId(r.customerId);
                              setPayAmount(r.outstanding > 0 ? String(r.outstanding) : '');
                              setPayNote('');
                            }}
                            title="View customer ledger"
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
                      <td className="text-gray-700">{formatMoney(filteredTotals.d0_30)}</td>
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Customer</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Credit Limit</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Utilization</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Open Bills</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Oldest Bill</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Outstanding</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No customer receivables match your filters" />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const isOver = r.creditLimit > 0 && r.outstanding > r.creditLimit;
                  const statusLabel = isOver ? 'Over Limit' : r.outstanding > 0 ? 'Owing' : 'Clear';
                  const statusTone = isOver
                    ? 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15'
                    : r.outstanding > 0
                    ? 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20'
                    : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15';
                  return (
                    <tr key={r.customerId} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="truncate font-semibold text-gray-900" title={r.name}>
                          {r.name}
                        </p>
                        <p className="mt-0.5 text-[10px] leading-tight text-gray-400">{r.phone || '—'}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {r.creditLimit > 0 ? formatMoney(r.creditLimit) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        {r.usedPct !== null ? (
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-100">
                              <div
                                className={`h-full rounded-full ${isOver ? 'bg-red-600' : 'bg-black'}`}
                                style={{ width: `${Math.min(100, Math.max(r.usedPct > 0 ? 4 : 0, r.usedPct))}%` }}
                              />
                            </div>
                            <span className="text-[11px] tabular-nums text-gray-500">{r.usedPct}%</span>
                          </div>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {r.openBills || '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                        {r.oldestBill ? dayShort(r.oldestBill) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {formatMoney(r.outstanding)}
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
                            setInspectId(r.customerId);
                            setPayAmount(r.outstanding > 0 ? String(r.outstanding) : '');
                            setPayNote('');
                          }}
                          aria-label={`Inspect ledger for ${r.name}`}
                          title="View customer ledger"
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
                  <td className="text-gray-700">{formatMoney(filteredTotals.limit)}</td>
                  <td />
                  <td className="text-gray-700">{filteredTotals.openBills || '—'}</td>
                  <td />
                  <td className="text-gray-900">{formatMoney(filteredTotals.outstanding)}</td>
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

      {/* Customer Receivables Statement Modal */}
      {inspectRow && (
        <Modal
          open={!!inspectRow}
          onClose={() => setInspectId(null)}
          title={`Customer Statement · ${inspectRow.name}`}
          subtitle={`${inspectRow.phone || 'No phone'} · ${inspectRow.lines.length} ledger lines`}
          maxWidth="max-w-3xl"
          footer={
            <>
              {inspectRow.outstanding > 0 && (
                <Button variant="secondary" onClick={handleCopyReminder}>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Reminder
                </Button>
              )}
              <Button variant="secondary" onClick={handleExportCustomerStatement}>
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </Button>
              <Button variant="secondary" onClick={() => setInspectId(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  setInspectId(null);
                  goToTab('credit-ledger');
                }}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                Open Credit Ledger
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Outstanding</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {formatMoney(inspectRow.outstanding)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Credit Limit</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {inspectRow.creditLimit > 0 ? formatMoney(inspectRow.creditLimit) : 'Unlimited'}
                </p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Open Bills</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">{inspectRow.openBills}</p>
              </div>
            </div>

            {inspectRow.outstanding > 0 && (
              <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">Quick Collect Presets</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPayAmount(String(inspectRow.outstanding))}
                      className="rounded-md border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-medium text-gray-700 hover:bg-gray-100"
                    >
                      Full Balance ({formatMoney(inspectRow.outstanding)})
                    </button>
                    {inspectRow.oldestBillBalance > 0 && inspectRow.oldestBillBalance < inspectRow.outstanding && (
                      <button
                        type="button"
                        onClick={() => setPayAmount(String(inspectRow.oldestBillBalance))}
                        className="rounded-md border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-medium text-gray-700 hover:bg-gray-100"
                      >
                        Oldest Bill ({formatMoney(inspectRow.oldestBillBalance)})
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-end gap-2.5">
                <div className="w-36">
                  <FieldLabel>Collect Amount</FieldLabel>
                  <Input
                    type="number"
                    min="1"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="min-w-[160px] flex-1">
                  <FieldLabel>Reference / Note</FieldLabel>
                  <Input
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    placeholder="e.g. Cash settlement"
                  />
                </div>
                <Button onClick={handleCollectPayment}>Record Payment</Button>
                </div>
              </div>
            )}

            {inspectRow.lines.length === 0 ? (
              <div className="rounded-lg border border-gray-200 py-8 text-center text-xs text-gray-400">
                No credit transactions recorded for this customer.
              </div>
            ) : (
              <div className="inv-no-scrollbar max-h-72 overflow-auto rounded-lg border border-gray-200">
                <table role="grid" data-erp-table="true" className="w-full border-collapse text-[12px]">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[11px] text-white/90">
                      <th className="px-3 py-2.5 text-left font-normal">Date</th>
                      <th className="px-3 py-2.5 text-left font-normal">Invoice / Ref</th>
                      <th className="px-3 py-2.5 text-left font-normal">Status</th>
                      <th className="px-3 py-2.5 text-left font-normal">Amount</th>
                      <th className="px-3 py-2.5 text-right font-normal">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {inspectRow.lines.map((l) => (
                      <tr key={l.key} className="hover:bg-gray-50/70">
                        <td className="whitespace-nowrap px-3 py-2 text-gray-700">{dayShort(dayOf(l.date))}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-gray-700">{l.invoice ?? 'Payment'}</td>
                        <td className="px-3 py-2 text-gray-600">{l.status}</td>
                        <td className="px-3 py-2 tabular-nums text-gray-900">{formatMoney(l.amount)}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                          {formatMoney(l.balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
