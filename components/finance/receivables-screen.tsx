'use client';

// Finance ▸ Receivables — what customers still owe the till.
//
// The headline number is the customer's own stored `creditBalance`, never a
// re-summation of movements: an invoice line carries what is still owed, while a
// movement line carries the account balance AFTER it, and adding those two
// together would double-count the same rupee. The drill-down is the ledger the
// customer drawer already shows (`creditLedgerLines`) — one line per invoice the
// credit was taken against, plus every recorded movement that names no bill.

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
import { creditLedgerLines, useCreditTransactions, useCustomers, type LedgerLine } from '@/lib/crm-store';
import { usePosOrders } from '@/lib/pos-store';

/** Column widths for the customer summary. */
const COL_W = [240, 132, 140, 132, 96, 104, 124, 56];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

/** Column widths for the ledger drill-down. */
const LINE_W = [112, 132, 128, 124, 124, 340, 132];
const LINE_MIN_W = LINE_W.reduce((a, b) => a + b, 0);

const STATUS_BADGE: Record<string, string> = {
  PAID: 'bg-emerald-100 text-emerald-700',
  PARTIAL: 'bg-amber-100 text-amber-700',
  UNPAID: 'bg-red-100 text-red-700',
  CANCELLED: 'bg-gray-100 text-gray-500',
};

interface Row {
  customerId: number;
  name: string;
  phone: string;
  outstanding: number;
  creditLimit: number;
  usedPct: number | null;
  openBills: number;
  oldestBill: string | null;
  lines: LedgerLine[];
}

/** `YYYY-MM-DD` from either date shape the ledger carries. */
const dayOf = (d: string | number) =>
  typeof d === 'number' ? new Date(d).toISOString().slice(0, 10) : d.slice(0, 10);

export default function ReceivablesScreen({ range }: { range: RangeId }) {
  const customers = useCustomers();
  const orders = usePosOrders();
  const transactions = useCreditTransactions();

  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('owing');
  const [openId, setOpenId] = useState<number | null>(null);

  const linesByCustomer = useMemo(() => {
    const map = new Map<number, LedgerLine[]>();
    for (const l of creditLedgerLines(orders, customers, transactions)) {
      const list = map.get(l.customerId);
      if (list) list.push(l);
      else map.set(l.customerId, [l]);
    }
    return map;
  }, [orders, customers, transactions]);

  const rows = useMemo<Row[]>(
    () =>
      customers.map((c) => {
        const lines = linesByCustomer.get(c.id) ?? [];
        const open = lines.filter((l) => l.invoice !== null && l.balance > 0);
        const outstanding = +Math.max(0, c.creditBalance).toFixed(2);
        const dates = open.map((l) => dayOf(l.date)).sort();
        return {
          customerId: c.id,
          name: c.name,
          phone: c.phone,
          outstanding,
          creditLimit: c.creditLimit,
          usedPct: c.creditLimit > 0 ? +((outstanding / c.creditLimit) * 100).toFixed(0) : null,
          openBills: open.length,
          oldestBill: dates[0] ?? null,
          lines,
        };
      }),
    [customers, linesByCustomer],
  );

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (scope === 'owing' && r.outstanding <= 0) return false;
        if (scope === 'over' && !(r.creditLimit > 0 && r.outstanding > r.creditLimit)) return false;
        if (scope === 'bills' && r.openBills === 0) return false;
        if (!q) return true;
        return [r.name, r.phone].some((v) => (v || '').toLowerCase().includes(q));
      })
      .sort((a, b) => b.outstanding - a.outstanding || a.name.localeCompare(b.name));
  }, [rows, scope, query]);

  const totals = useMemo(() => {
    const outstanding = rows.reduce((t, r) => t + r.outstanding, 0);
    const owing = rows.filter((r) => r.outstanding > 0).length;
    const overLimit = rows.filter((r) => r.creditLimit > 0 && r.outstanding > r.creditLimit).length;
    const collected = +transactions
      .filter((t) => t.type === 'Payment Received' && isDayInListWindow(t.date, range))
      .reduce((s, t) => s + t.amount, 0)
      .toFixed(2);
    return { outstanding, owing, overLimit, collected };
  }, [rows, transactions, range]);

  const isFiltered = query.trim() !== '' || scope !== 'owing';

  useEffect(
    () =>
      registerExportProvider('receivables', () => ({
        filename: 'receivables',
        headers: ['Customer', 'Phone', 'Outstanding', 'Credit limit', 'Limit used %', 'Open bills', 'Oldest open bill'],
        rows: listed.map((r) => [
          r.name,
          r.phone,
          r.outstanding,
          r.creditLimit,
          r.usedPct ?? '',
          r.openBills,
          r.oldestBill ?? '',
        ]),
      })),
    [listed],
  );

  const open = openId === null ? null : rows.find((r) => r.customerId === openId) ?? null;

  const kpis = [
    {
      label: 'Total receivable',
      value: money(totals.outstanding),
      delta: '',
      positive: totals.outstanding > 0,
      hint: `${totals.owing} of ${rows.length} customers owing`,
      icon: Scale,
    },
    {
      label: 'Over credit limit',
      value: String(totals.overLimit),
      delta: '',
      positive: totals.overLimit === 0,
      hint: 'owed past the ceiling set on the customer',
      icon: AlertTriangle,
    },
    {
      label: 'Collected in period',
      value: money(totals.collected),
      delta: '',
      positive: true,
      hint: 'payments received against account bills',
      icon: HandCoins,
    },
    {
      label: 'Open invoices',
      value: String(rows.reduce((t, r) => t + r.openBills, 0)),
      delta: '',
      positive: true,
      hint: 'bills with a balance still owed',
      icon: Eye,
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
          placeholder="Search customer or phone…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <FilterSelect
          label="Scope"
          hideLabel
          value={scope}
          onChange={setScope}
          selectClassName="w-52 shrink-0"
          options={[
            { value: 'owing', label: 'Owing only' },
            { value: 'bills', label: 'With open invoices' },
            { value: 'over', label: 'Over credit limit' },
            { value: 'all', label: 'All customers' },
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
                  <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Customer</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Outstanding</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Credit limit</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Limit used</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Open bills</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Oldest bill</th>
                  <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Phone</th>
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
                        title="No customer owes the till"
                        filteredTitle="No customer matches your filters"
                        body={
                          <>
                            A bill taken on account at the counter lands here the moment it is held against
                            the customer.
                            <br />
                            Clear the filters to see customers already settled.
                          </>
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  listed.map((r) => {
                    const over = r.creditLimit > 0 && r.outstanding > r.creditLimit;
                    return (
                      <tr
                        key={r.customerId}
                        className={`group text-center transition-colors ${
                          openId === r.customerId ? 'bg-gray-50' : 'hover:bg-gray-50'
                        }`}
                      >
                        <td className="px-3 py-1.5 text-left align-middle">
                          <p className="truncate text-[12px] font-normal text-gray-900" title={r.name}>
                            {r.name}
                          </p>
                          <p className="truncate text-[11px] leading-tight text-gray-400">#{r.customerId}</p>
                        </td>
                        <td
                          className={`px-3 py-1.5 align-middle tabular-nums font-semibold ${
                            over ? 'text-red-600' : r.outstanding > 0 ? 'text-gray-900' : 'text-gray-400'
                          }`}
                        >
                          {money(r.outstanding)}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">
                          {r.creditLimit > 0 ? money(r.creditLimit) : 'no ceiling'}
                        </td>
                        <td className="px-3 py-1.5 align-middle">
                          {r.usedPct === null ? (
                            <span className="text-gray-400">—</span>
                          ) : (
                            <Badge className={over ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'}>
                              {r.usedPct}%
                            </Badge>
                          )}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">
                          {r.openBills || '—'}
                        </td>
                        <td className="px-3 py-1.5 align-middle text-gray-700">
                          {r.oldestBill ? dayShort(r.oldestBill) : '—'}
                        </td>
                        <td className="px-3 py-1.5 align-middle text-gray-500">{r.phone || '—'}</td>
                        <td className="px-1 py-1.5 align-middle">
                          <ActionCell>
                            <ActionIconBtn
                              label={`${openId === r.customerId ? 'Hide' : 'Show'} the credit ledger for ${r.name}`}
                              onClick={() => setOpenId(openId === r.customerId ? null : r.customerId)}
                            >
                              <Eye />
                            </ActionIconBtn>
                          </ActionCell>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {open && (
          <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            <p className="shrink-0 border-b border-gray-100 px-4 py-2 text-[12px] font-semibold text-gray-900">
              Credit ledger — {open.name}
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
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Invoice</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Status</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Amount</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Balance</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-normal">Description</th>
                    <th className="whitespace-nowrap px-3 py-2 font-normal">Kind</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {open.lines.length === 0 ? (
                    <tr>
                      <td colSpan={LINE_W.length} className="align-middle">
                        <LiveEmptyState
                          filtered={false}
                          title="No credit activity on this account"
                          body="Nothing was ever billed out to this customer on account."
                        />
                      </td>
                    </tr>
                  ) : (
                    open.lines.map((l) => (
                      <tr key={l.key} className="text-center">
                        <td className="whitespace-nowrap px-3 py-1.5 text-left align-middle text-gray-900">
                          {dayShort(dayOf(l.date))}
                        </td>
                        <td className="px-3 py-1.5 align-middle font-mono text-[11px] text-gray-700">
                          {l.invoice ?? '—'}
                        </td>
                        <td className="px-3 py-1.5 align-middle">
                          <Badge className={STATUS_BADGE[l.status] ?? 'bg-gray-100 text-gray-600'}>{l.status}</Badge>
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">{money(l.amount)}</td>
                        <td
                          className={`px-3 py-1.5 align-middle tabular-nums ${
                            l.balance > 0 ? 'text-gray-900' : 'text-gray-400'
                          }`}
                        >
                          {money(l.balance)}
                        </td>
                        <td className="px-3 py-1.5 text-left align-middle">
                          <span className="block truncate text-gray-700" title={l.description ?? ''}>
                            {l.description ?? '—'}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 align-middle text-[11px] text-gray-500">
                          {l.invoice ? 'Invoice' : 'Movement'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
