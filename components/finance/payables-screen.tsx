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
import { AlertTriangle, Eye, HandCoins, Scale, SearchX } from 'lucide-react';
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
import {
  buildSupplierLedger,
  useExpenses,
  useReceipts,
  useSuppliers,
  useSupplierPayments,
  type LedgerEntry,
} from '@/lib/inventory-store';

/** Column widths for the supplier summary. */
const COL_W = [232, 124, 120, 136, 184, 112, 120, 80];

/** Column widths for the statement drill-down. */
const LINE_W = [112, 128, 132, 320, 124, 124, 132, 124];

const TYPE_BADGE: Record<LedgerEntry['type'], string> = {
  Opening: 'bg-muted text-muted-foreground',
  GRN: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  Expense: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  Payment: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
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
          placeholder="Search supplier, phone or payment terms…"
          className="min-w-[200px] flex-1 [&_svg]:text-muted-foreground"
          inputClassName="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
        />
        <FilterSelect
          label="Scope"
          hideLabel
          value={scope}
          onChange={setScope}
          selectClassName="w-48 shrink-0 [&>button]:border-border [&>button]:bg-background [&>button]:text-foreground [&>button]:focus:border-indigo-500 [&>button]:focus:ring-2 [&>button]:focus:ring-indigo-500/15 [&_svg]:text-muted-foreground [&>div]:border-border [&>div]:bg-card [&>div_button]:text-foreground [&>div_button]:hover:bg-muted"
          options={[
            { value: 'owed', label: 'Owed only' },
            { value: 'overdue', label: 'Overdue only' },
            { value: 'all', label: 'All suppliers' },
          ]}
        />
      </FinanceToolbar>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
        <FinancePanel
          title="Supplier balances"
          action={<span className="text-[10px] font-semibold tabular-nums text-muted-foreground">{listed.length} of {rows.length} shown</span>}
          className="min-h-0 flex-1"
          bodyClassName="overflow-hidden"
        >
          <FinanceTable
            columns={[
              { label: 'Supplier', width: COL_W[0], align: 'left' },
              { label: 'Billed', width: COL_W[1], align: 'right' },
              { label: 'Paid', width: COL_W[2], align: 'right' },
              { label: 'Outstanding', width: COL_W[3], align: 'right' },
              { label: 'Overdue', width: COL_W[4], align: 'right' },
              { label: 'Oldest due', width: COL_W[5], align: 'right' },
              { label: 'Terms', width: COL_W[6], align: 'left' },
              { label: <ActionHeaderLabel label="View" />, width: COL_W[7], align: 'right', srLabel: 'Actions' },
            ]}
            caption="Supplier payable balances and overdue amounts"
            ariaLabel="Supplier payable balances"
            empty={listed.length === 0}
            className="h-full"
          >
            <tbody>
                {listed.length === 0 ? (
                  <tr>
                    <td colSpan={COL_W.length} className="align-middle">
                      <FinanceEmptyState
                        icon={isFiltered ? SearchX : HandCoins}
                        title={isFiltered ? 'No supplier matches your filters' : 'Nothing owed to any supplier'}
                        description={
                          isFiltered
                            ? 'Try another supplier, phone number or payment term, or clear the filters to see settled suppliers.'
                            : 'Payables accrue when goods are received against a purchase order or an expense is linked to a supplier.'
                        }
                        action={isFiltered ? <button type="button" onClick={() => { setQuery(''); setScope('owed'); }} className="rounded-lg bg-foreground px-4 py-2 text-xs font-semibold text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">Clear filters</button> : undefined}
                      />
                    </td>
                  </tr>
                ) : (
                  listed.map((r) => (
                    <tr
                      key={r.supplierId}
                      className={`${FINANCE_TABLE_ROW} ${openId === r.supplierId ? 'bg-muted' : 'even:bg-muted/30'}`}
                    >
                      <td className={`${FINANCE_TABLE_CELL} text-left`}>
                        <p className="truncate font-medium text-foreground" title={r.name}>
                          {r.name}
                        </p>
                        <p className="truncate text-[10px] leading-tight text-muted-foreground">{r.phone || 'no phone on file'}</p>
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>{money(r.billed)}</td>
                      <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>{money(r.paid)}</td>
                      <td className={`${FINANCE_TABLE_CELL} text-right font-semibold tabular-nums ${r.outstanding > 0 ? 'text-foreground' : 'text-muted-foreground'}`}>
                        {money(r.outstanding)}
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-right`}>
                        {r.overdueCount > 0 ? (
                          <div className="flex flex-col items-end gap-1">
                            <Badge className="tabular-nums bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300">
                              {r.overdueCount} · {money(r.overdueValue)}
                            </Badge>
                            {r.outstanding > 0 && (
                              <FinanceMeter value={r.overdueValue} max={Math.max(r.outstanding, 1)} tone="red" className="w-20" />
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>
                        {r.oldestDue ? dayShort(r.oldestDue) : '—'}
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-left text-muted-foreground`}>
                        <span className="block truncate" title={r.terms}>{r.terms}</span>
                      </td>
                      <td className="px-1 py-2.5 align-middle">
                        <ActionCell alwaysVisible>
                          <ActionIconBtn
                            label={`${openId === r.supplierId ? 'Hide' : 'Show'} the statement for ${r.name}`}
                            aria-expanded={openId === r.supplierId}
                            aria-controls={`payables-statement-${r.supplierId}`}
                            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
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
          </FinanceTable>
        </FinancePanel>

        {open && (
          <FinancePanel id={`payables-statement-${open.supplierId}`} title={`Statement — ${open.name}`} className="max-h-[45%] shrink-0" bodyClassName="overflow-hidden">
            <FinanceTable
              columns={[
                { label: 'Date', width: LINE_W[0], align: 'left' },
                { label: 'Type', width: LINE_W[1], align: 'left' },
                { label: 'Reference', width: LINE_W[2], align: 'left' },
                { label: 'Description', width: LINE_W[3], align: 'left' },
                { label: 'Debit', width: LINE_W[4], align: 'right' },
                { label: 'Credit', width: LINE_W[5], align: 'right' },
                { label: 'Balance', width: LINE_W[6], align: 'right' },
                { label: 'Due', width: LINE_W[7], align: 'right' },
              ]}
              caption={`Payable statement for ${open.name}`}
              ariaLabel={`Statement for ${open.name}`}
              className="max-h-[360px]"
            >
              <tbody>
                  {open.entries.map((e) => (
                    <tr key={e.id} className={`${FINANCE_TABLE_ROW} even:bg-muted/30`}>
                      <td className={`${FINANCE_TABLE_CELL} whitespace-nowrap text-left tabular-nums text-foreground`}>
                        {dayShort(e.date)}
                      </td>
                      <td className={FINANCE_TABLE_CELL}>
                        <Badge className={TYPE_BADGE[e.type]}>{e.type}</Badge>
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-left text-[11px] tabular-nums text-muted-foreground`}>{e.ref}</td>
                      <td className={`${FINANCE_TABLE_CELL} text-left`}>
                        <span className="block truncate text-foreground" title={e.description}>
                          {e.description}
                        </span>
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>
                        {e.debit ? money(e.debit) : '—'}
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums ${e.credit ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted-foreground'}`}>
                        {e.credit ? money(e.credit) : '—'}
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-right font-semibold tabular-nums text-foreground`}>
                        {money(e.balanceAfter)}
                      </td>
                      <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums ${e.overdue ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>
                        {e.dueDate ? dayShort(e.dueDate) : '—'}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </FinanceTable>
          </FinancePanel>
        )}
      </div>
    </div>
  );
}
