'use client';

// Finance ▸ Payables — what the business owes its suppliers, and against which bill.
//
// The numbers are the accounts-payable statement the engine already builds
// (`buildSupplierLedger`): GRN and unpaid-expense debits, payment credits, a
// synthetic opening balance for historical payable, and a running balance whose
// last line always equals `computeSupplierBalance(...).outstanding`. Nothing here
// re-derives that arithmetic, so editing an expense or recording a payment moves
// this table and the supplier drawer together.
//
// A debit carries `dueDate` from the supplier's payment terms and `overdue` once
// that date has passed — which is why the drill-down, not a summary row, is where
// a short payment is actually visible.

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Eye, HandCoins, Scale } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import {
  ActionCell,
  ActionHeaderLabel,
  ActionIconBtn,
  Badge,
  money,
} from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { dayShort } from '@/lib/expense-model';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import {
  buildSupplierLedger,
  useExpenses,
  useReceipts,
  useSuppliers,
  useSupplierPayments,
  type LedgerEntry,
} from '@/lib/inventory-store';

/** Column widths for the supplier summary. */
const COL_W = [248, 132, 132, 132, 148, 124, 128, 56];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

/** Column widths for the statement drill-down. */
const LINE_W = [112, 128, 132, 320, 124, 124, 132, 124];
const LINE_MIN_W = LINE_W.reduce((a, b) => a + b, 0);

const TYPE_BADGE: Record<LedgerEntry['type'], string> = {
  Opening: 'bg-gray-100 text-gray-600',
  GRN: 'bg-emerald-100 text-emerald-700',
  Expense: 'bg-amber-100 text-amber-700',
  Payment: 'bg-blue-100 text-blue-700',
};

interface Row {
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
  entries: LedgerEntry[];
}

export default function PayablesScreen({ range }: { range: RangeId }) {
  const suppliers = useSuppliers();
  const receipts = useReceipts();
  const expenses = useExpenses();
  const payments = useSupplierPayments();

  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('owed');
  const [openId, setOpenId] = useState<number | null>(null);

  const rows = useMemo<Row[]>(
    () =>
      suppliers.map((s) => {
        const entries = buildSupplierLedger(suppliers, receipts, expenses, payments, s.id);
        const billed = +entries.reduce((t, e) => t + e.debit, 0).toFixed(2);
        const paid = +entries.reduce((t, e) => t + e.credit, 0).toFixed(2);
        const outstanding = entries.length ? +(entries[entries.length - 1].balanceAfter ?? 0) : 0;
        const overdue = entries.filter((e) => e.overdue);
        const dues = entries.map((e) => e.dueDate).filter((d): d is string => !!d).sort();
        return {
          supplierId: s.id,
          name: s.name,
          phone: s.phone,
          terms: s.paymentTerms,
          billed,
          paid,
          outstanding: +outstanding.toFixed(2),
          overdueCount: overdue.length,
          overdueValue: +overdue.reduce((t, e) => t + e.debit, 0).toFixed(2),
          oldestDue: dues[0] ?? null,
          entries,
        };
      }),
    [suppliers, receipts, expenses, payments],
  );

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (scope === 'owed' && r.outstanding <= 0) return false;
        if (scope === 'overdue' && r.overdueCount === 0) return false;
        if (!q) return true;
        return [r.name, r.phone, r.terms].some((v) => (v || '').toLowerCase().includes(q));
      })
      .sort((a, b) => b.outstanding - a.outstanding || a.name.localeCompare(b.name));
  }, [rows, scope, query]);

  const totals = useMemo(() => {
    const outstanding = rows.reduce((t, r) => t + Math.max(0, r.outstanding), 0);
    const overdueValue = rows.reduce((t, r) => t + r.overdueValue, 0);
    const owed = rows.filter((r) => r.outstanding > 0).length;
    const overdueCount = rows.reduce((t, r) => t + r.overdueCount, 0);
    const paidWindow = +payments
      .filter((p) => isDayInListWindow(p.date, range))
      .reduce((t, p) => t + p.amount, 0)
      .toFixed(2);
    return { outstanding, overdueValue, owed, overdueCount, paidWindow };
  }, [rows, payments, range]);

  const isFiltered = query.trim() !== '' || scope !== 'owed';

  useEffect(
    () =>
      registerExportProvider('payables', () => ({
        filename: 'payables',
        headers: ['Supplier', 'Phone', 'Payment terms', 'Billed', 'Paid', 'Outstanding', 'Overdue bills', 'Overdue value', 'Oldest due'],
        rows: listed.map((r) => [
          r.name,
          r.phone,
          r.terms,
          r.billed,
          r.paid,
          r.outstanding,
          r.overdueCount,
          r.overdueValue,
          r.oldestDue ?? '',
        ]),
      })),
    [listed],
  );

  const open = openId === null ? null : rows.find((r) => r.supplierId === openId) ?? null;

  const kpis = [
    {
      label: 'Total payable',
      value: money(totals.outstanding),
      delta: '',
      positive: totals.outstanding > 0,
      hint: `${totals.owed} of ${rows.length} suppliers owed`,
      icon: Scale,
    },
    {
      label: 'Overdue',
      value: money(totals.overdueValue),
      delta: '',
      positive: totals.overdueValue === 0,
      hint: `${totals.overdueCount} bills past their due date`,
      icon: AlertTriangle,
    },
    {
      label: 'Paid in period',
      value: money(totals.paidWindow),
      delta: '',
      positive: true,
      hint: `${payments.length} payments on record`,
      icon: HandCoins,
    },
    {
      label: 'Billed to date',
      value: money(rows.reduce((t, r) => t + r.billed, 0)),
      delta: '',
      positive: true,
      hint: 'GRNs, unpaid expenses and opening payable',
      icon: Scale,
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search supplier, phone or payment terms…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <FilterSelect
          label="Scope"
          hideLabel
          value={scope}
          onChange={setScope}
          selectClassName="w-48 shrink-0"
          options={[
            { value: 'owed', label: 'Owed only' },
            { value: 'overdue', label: 'Overdue only' },
            { value: 'all', label: 'All suppliers' },
          ]}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
        <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 overflow-auto">
            <table
              className={`w-full border-collapse text-[12px]${listed.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <colgroup>
                {COL_W.map((w, i) => (
                  <col key={i} style={{ width: `${w}px` }} />
                ))}
              </colgroup>
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Supplier</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Billed</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Paid</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Outstanding</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Overdue</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Oldest due</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Terms</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right text-[12px] font-normal">
                    <ActionHeaderLabel className="text-white/90" />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {listed.length === 0 ? (
                  <tr>
                    <td colSpan={COL_W.length} className="align-middle">
                      <LiveEmptyState
                        filtered={isFiltered}
                        title="Nothing owed to any supplier"
                        filteredTitle="No supplier matches your filters"
                        body={
                          <>
                            Payables accrue the moment goods are received against a purchase order or an
                            expense is linked to a supplier.
                            <br />
                            Clear the filters to see suppliers already settled.
                          </>
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  listed.map((r) => (
                    <tr
                      key={r.supplierId}
                      className={`group text-center transition-colors ${
                        openId === r.supplierId ? 'bg-gray-50' : 'hover:bg-gray-50'
                      }`}
                    >
                      <td className="px-3 py-1.5 text-left align-middle">
                        <p className="truncate text-[12px] font-normal text-gray-900" title={r.name}>
                          {r.name}
                        </p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">{r.phone || 'no phone on file'}</p>
                      </td>
                      <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">{money(r.billed)}</td>
                      <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">{money(r.paid)}</td>
                      <td
                        className={`px-3 py-1.5 align-middle tabular-nums font-semibold ${
                          r.outstanding > 0 ? 'text-gray-900' : 'text-gray-400'
                        }`}
                      >
                        {money(r.outstanding)}
                      </td>
                      <td className="px-3 py-1.5 align-middle">
                        {r.overdueCount > 0 ? (
                          <Badge className="bg-red-100 text-red-700">
                            {r.overdueCount} · {money(r.overdueValue)}
                          </Badge>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 align-middle text-gray-700">
                        {r.oldestDue ? dayShort(r.oldestDue) : '—'}
                      </td>
                      <td className="px-3 py-1.5 align-middle text-gray-500">{r.terms}</td>
                      <td className="px-1 py-1.5 align-middle">
                        <ActionCell>
                          <ActionIconBtn
                            label={`${openId === r.supplierId ? 'Hide' : 'Show'} the statement for ${r.name}`}
                            onClick={() => setOpenId(openId === r.supplierId ? null : r.supplierId)}
                          >
                            <Eye />
                          </ActionIconBtn>
                        </ActionCell>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {open && (
          <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            <p className="shrink-0 border-b border-gray-100 px-4 py-2 text-[12px] font-semibold text-gray-900">
              Statement — {open.name}
            </p>
            <div className="inv-no-scrollbar overflow-auto">
              <table className="w-full border-collapse text-[12px]" style={{ tableLayout: 'fixed', minWidth: LINE_MIN_W }}>
                <colgroup>
                  {LINE_W.map((w, i) => (
                    <col key={i} style={{ width: `${w}px` }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-gray-200 bg-gray-50 text-[12px] text-center text-gray-600">
                    <th className="whitespace-nowrap px-3 py-2 text-left font-normal">Date</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Type</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Reference</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-normal">Description</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Debit</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Credit</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Balance</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {open.entries.map((e) => (
                    <tr key={e.id} className="text-center">
                      <td className="whitespace-nowrap px-3 py-1.5 text-left align-middle text-gray-900">
                        {dayShort(e.date)}
                      </td>
                      <td className="px-3 py-1.5 align-middle">
                        <Badge className={TYPE_BADGE[e.type]}>{e.type}</Badge>
                      </td>
                      <td className="px-3 py-1.5 align-middle font-mono text-[11px] text-gray-700">{e.ref}</td>
                      <td className="px-3 py-1.5 text-left align-middle">
                        <span className="block truncate text-gray-800" title={e.description}>
                          {e.description}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">
                        {e.debit ? money(e.debit) : '—'}
                      </td>
                      <td className="px-3 py-1.5 align-middle tabular-nums text-blue-700">
                        {e.credit ? money(e.credit) : '—'}
                      </td>
                      <td className="px-3 py-1.5 align-middle tabular-nums font-semibold text-gray-900">
                        {money(e.balanceAfter)}
                      </td>
                      <td className={`px-3 py-1.5 align-middle ${e.overdue ? 'text-red-600' : 'text-gray-500'}`}>
                        {e.dueDate ? dayShort(e.dueDate) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
