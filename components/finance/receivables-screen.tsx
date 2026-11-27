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
import { AlertTriangle, Eye, HandCoins, ReceiptText, Scale, SearchX, Wallet } from 'lucide-react';
import {
  FINANCE_TABLE_CELL,
  FINANCE_TABLE_ROW,
  FinanceEmptyState,
  FinanceMeter,
  FinanceMetric,
  FinancePanel,
  FinanceTable,
  FinanceToolbar,
} from '@/components/finance/finance-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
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
const COL_W = [224, 128, 136, 160, 96, 112, 120, 80];

/** Column widths for the ledger drill-down. */
const LINE_W = [112, 132, 128, 124, 124, 340, 132];

const STATUS_BADGE: Record<string, string> = {
  PAID: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  PARTIAL: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  UNPAID: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
  CANCELLED: 'bg-muted text-muted-foreground',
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
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="grid w-full shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((c) => (
          <FinanceMetric key={c.label} {...c} />
        ))}
      </div>

      <FinanceToolbar>
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search customer or phone…"
          className="min-w-[200px] flex-1 [&_svg]:text-muted-foreground"
          inputClassName="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
        />
        <FilterSelect
          label="Scope"
          hideLabel
          value={scope}
          onChange={setScope}
          selectClassName="w-52 shrink-0 [&>button]:border-border [&>button]:bg-background [&>button]:text-foreground [&>button]:focus:border-indigo-500 [&>button]:focus:ring-2 [&>button]:focus:ring-indigo-500/15 [&_svg]:text-muted-foreground [&>div]:border-border [&>div]:bg-card [&>div_button]:text-foreground [&>div_button]:hover:bg-muted"
          options={[
            { value: 'owing', label: 'Owing only' },
            { value: 'bills', label: 'With open invoices' },
            { value: 'over', label: 'Over credit limit' },
            { value: 'all', label: 'All customers' },
          ]}
        />
      </FinanceToolbar>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
        <FinancePanel
          title="Customer balances"
          action={<span className="text-[10px] font-semibold tabular-nums text-muted-foreground">{listed.length} of {rows.length} shown</span>}
          className="min-h-0 flex-1"
          bodyClassName="overflow-hidden"
        >
          <FinanceTable
            columns={[
              { label: 'Customer', width: COL_W[0], align: 'left' },
              { label: 'Outstanding', width: COL_W[1], align: 'right' },
              { label: 'Credit limit', width: COL_W[2], align: 'right' },
              { label: 'Limit used', width: COL_W[3], align: 'right' },
              { label: 'Open bills', width: COL_W[4], align: 'right' },
              { label: 'Oldest bill', width: COL_W[5], align: 'right' },
              { label: 'Phone', width: COL_W[6], align: 'left' },
              { label: <ActionHeaderLabel label="View" />, width: COL_W[7], align: 'right', srLabel: 'Actions' },
            ]}
            caption="Customer receivable balances and credit-limit usage"
            ariaLabel="Customer receivable balances"
            empty={listed.length === 0}
            className="h-full"
          >
            <tbody>
                {listed.length === 0 ? (
                  <tr>
                    <td colSpan={COL_W.length} className="align-middle">
                      <FinanceEmptyState
                        icon={isFiltered ? SearchX : Wallet}
                        title={isFiltered ? 'No customer matches your filters' : 'No customer owes the till'}
                        description={
                          isFiltered
                            ? 'Try another customer or phone number, or clear the filters to see settled accounts.'
                            : 'A bill taken on account at the counter lands here the moment it is held against the customer.'
                        }
                        action={isFiltered ? <button type="button" onClick={() => { setQuery(''); setScope('owing'); }} className="rounded-lg bg-foreground px-4 py-2 text-xs font-semibold text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">Clear filters</button> : undefined}
                      />
                    </td>
                  </tr>
                ) : (
                  listed.map((r) => {
                    const over = r.creditLimit > 0 && r.outstanding > r.creditLimit;
                    return (
                      <tr
                        key={r.customerId}
                        className={`${FINANCE_TABLE_ROW} ${openId === r.customerId ? 'bg-muted' : 'even:bg-muted/30'}`}
                      >
                        <td className={`${FINANCE_TABLE_CELL} text-left`}>
                          <p className="truncate font-medium text-foreground" title={r.name}>
                            {r.name}
                          </p>
                          <p className="truncate text-[10px] leading-tight tabular-nums text-muted-foreground">#{r.customerId}</p>
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right font-semibold tabular-nums ${over ? 'text-red-600 dark:text-red-400' : r.outstanding > 0 ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {money(r.outstanding)}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums ${r.creditLimit > 0 ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {r.creditLimit > 0 ? money(r.creditLimit) : 'no ceiling'}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right`}>
                          {r.usedPct === null ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <div className="flex items-center justify-end gap-2">
                              <span className={`w-9 text-right text-[11px] font-semibold tabular-nums ${over ? 'text-red-600 dark:text-red-400' : 'text-foreground'}`}>
                                {r.usedPct}%
                              </span>
                              <FinanceMeter value={r.usedPct} tone={over ? 'red' : 'indigo'} className="w-12" />
                            </div>
                          )}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums ${r.openBills ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {r.openBills || '—'}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>
                          {r.oldestBill ? dayShort(r.oldestBill) : '—'}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-left text-muted-foreground`}>{r.phone || '—'}</td>
                        <td className="px-1 py-2.5 align-middle">
                          <ActionCell alwaysVisible>
                            <ActionIconBtn
                              label={`${openId === r.customerId ? 'Hide' : 'Show'} the credit ledger for ${r.name}`}
                              aria-expanded={openId === r.customerId}
                              aria-controls={`receivables-ledger-${r.customerId}`}
                              className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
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
          </FinanceTable>
        </FinancePanel>

        {open && (
          <FinancePanel id={`receivables-ledger-${open.customerId}`} title={`Credit ledger — ${open.name}`} className="max-h-[45%] shrink-0" bodyClassName="overflow-hidden">
            <FinanceTable
              columns={[
                { label: 'Date', width: LINE_W[0], align: 'left' },
                { label: 'Invoice', width: LINE_W[1], align: 'left' },
                { label: 'Status', width: LINE_W[2], align: 'left' },
                { label: 'Amount', width: LINE_W[3], align: 'right' },
                { label: 'Balance', width: LINE_W[4], align: 'right' },
                { label: 'Description', width: LINE_W[5], align: 'left' },
                { label: 'Kind', width: LINE_W[6], align: 'left' },
              ]}
              caption={`Credit ledger for ${open.name}`}
              ariaLabel={`Credit ledger for ${open.name}`}
              empty={open.lines.length === 0}
              className="max-h-[360px]"
            >
              <tbody>
                  {open.lines.length === 0 ? (
                    <tr>
                      <td colSpan={LINE_W.length} className="align-middle">
                        <FinanceEmptyState
                          icon={ReceiptText}
                          title="No credit activity on this account"
                          description="Nothing was ever billed out to this customer on account."
                        />
                      </td>
                    </tr>
                  ) : (
                    open.lines.map((l) => (
                      <tr key={l.key} className={`${FINANCE_TABLE_ROW} even:bg-muted/30`}>
                        <td className={`${FINANCE_TABLE_CELL} whitespace-nowrap text-left tabular-nums text-foreground`}>
                          {dayShort(dayOf(l.date))}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-left text-[11px] tabular-nums text-muted-foreground`}>
                          {l.invoice ?? '—'}
                        </td>
                        <td className={FINANCE_TABLE_CELL}>
                          <Badge className={STATUS_BADGE[l.status] ?? 'bg-muted text-muted-foreground'}>{l.status}</Badge>
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>{money(l.amount)}</td>
                        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums ${l.balance > 0 ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {money(l.balance)}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-left`}>
                          <span className="block truncate text-foreground" title={l.description ?? ''}>
                            {l.description ?? '—'}
                          </span>
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-left text-[11px] text-muted-foreground`}>
                          {l.invoice ? 'Invoice' : 'Movement'}
                        </td>
                      </tr>
                    ))
                  )}
              </tbody>
            </FinanceTable>
          </FinancePanel>
        )}
      </div>
    </div>
  );
}
