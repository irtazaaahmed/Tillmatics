'use client';

// Finance ▸ Invoices — the two bill registers the ERP actually owns.
//
// Customer side: one row per invoice a credit was ever taken against
// (`creditLedgerLines`, the same table the customer drawer reads). A bill paid
// off keeps its line at a zero balance rather than vanishing, which is the point
// of a register.
//
// Supplier side: one row per accounts-payable DEBIT — a GRN or a supplier-linked
// expense — with the due date the supplier's payment terms give it. There is no
// stored supplier invoice record in this app: the bill IS the receipt, so this
// prints the debit the ledger prints and never invents an invoice number.
// Payment settlement is tracked per supplier, not per bill, so the two sides are
// listed side by side rather than netted against each other.

import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Eye, FileText, Files, Scale, Truck } from 'lucide-react';
import {
  FINANCE_TABLE_CELL,
  FINANCE_TABLE_ROW,
  FinanceEmptyState,
  FinanceMetric,
  FinancePanel,
  FinanceTable,
  FinanceToolbar,
} from '@/components/finance/finance-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { ActionCell, ActionHeaderLabel, ActionIconBtn, Badge, money } from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { dayShort } from '@/lib/expense-model';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { creditLedgerLines, useCustomers, useCreditTransactions, type LedgerLine } from '@/lib/crm-store';
import {
  buildSupplierLedger,
  useExpenses,
  useReceipts,
  useSuppliers,
  useSupplierPayments,
  type LedgerEntry,
} from '@/lib/inventory-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';

/** Column widths: customer invoices. */
const INV_W = [124, 152, 240, 124, 124, 132, 128, 56];

/** Column widths: supplier bills. */
const BILL_W = [124, 168, 240, 132, 124, 132, 128, 56];

const INVOICE_STATUS_BADGE: Record<string, string> = {
  PAID: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  PARTIAL: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  UNPAID: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
  CANCELLED: 'bg-muted text-muted-foreground',
};

const BILL_TYPE_BADGE: Record<string, string> = {
  GRN: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  Expense: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  Opening: 'bg-muted text-muted-foreground',
};

/** `YYYY-MM-DD` from either date shape the credit ledger carries. */
const dayOf = (d: string | number) =>
  typeof d === 'number' ? new Date(d).toISOString().slice(0, 10) : d.slice(0, 10);

const inPeriod = (d: string, range: RangeId) => isDayInListWindow(d, range);

const matches = (fields: (string | number | null | undefined)[], q: string) =>
  !q || fields.some((v) => String(v ?? '').toLowerCase().includes(q));

interface Bill {
  id: string;
  supplierId: number;
  supplier: string;
  date: string;
  type: LedgerEntry['type'];
  ref: string;
  description: string;
  debit: number;
  dueDate: string | null;
  overdue: boolean;
}

export default function InvoicesScreen({ range }: { range: RangeId }) {
  const orders = usePosOrders();
  const customers = useCustomers();
  const transactions = useCreditTransactions();

  const suppliers = useSuppliers();
  const receipts = useReceipts();
  const expenses = useExpenses();
  const payments = useSupplierPayments();

  const [query, setQuery] = useState('');
  const [side, setSide] = useState('both');
  const [openInvoice, setOpenInvoice] = useState<string | null>(null);
  const [openBill, setOpenBill] = useState<string | null>(null);

  const customerName = useMemo(() => new Map(customers.map((c) => [c.id, c.name])), [customers]);

  /** Only invoice-bearing lines: a movement that names no bill is not an invoice. */
  const invoices = useMemo(
    () =>
      creditLedgerLines(orders, customers, transactions)
        .filter((l): l is LedgerLine => l.invoice !== null)
        .map((l) => ({
          key: l.key,
          day: dayOf(l.date),
          invoice: l.invoice as string,
          customer: customerName.get(l.customerId) ?? `customer #${l.customerId}`,
          status: l.status,
          amount: l.amount,
          balance: l.balance,
        })),
    [orders, customers, transactions, customerName],
  );

  const bills = useMemo<Bill[]>(
    () =>
      suppliers.flatMap((s) =>
        buildSupplierLedger(suppliers, receipts, expenses, payments, s.id)
          .filter((e) => e.type !== 'Payment' && e.debit > 0)
          .map((e) => ({
            id: `${s.id}:${e.id}`,
            supplierId: s.id,
            supplier: s.name,
            date: e.date,
            type: e.type,
            ref: e.ref,
            description: e.description,
            debit: e.debit,
            dueDate: e.dueDate ?? null,
            overdue: !!e.overdue,
          })),
      ),
    [suppliers, receipts, expenses, payments],
  );

  const q = query.trim().toLowerCase();

  const shownInvoices = useMemo(
    () =>
      side === 'bills'
        ? []
        : invoices.filter((r) => inPeriod(r.day, range) && matches([r.invoice, r.customer, r.status], q)),
    [invoices, side, range, q],
  );

  const shownBills = useMemo(
    () =>
      side === 'invoices'
        ? []
        : bills.filter((r) => inPeriod(r.date, range) && matches([r.ref, r.supplier, r.description, r.type], q)),
    [bills, side, range, q],
  );

  const totals = useMemo(() => {
    const open = invoices.filter((r) => r.balance > 0);
    const paid = invoices.filter((r) => r.status === 'PAID');
    const overdue = bills.filter((b) => b.overdue);
    return {
      openCount: open.length,
      openValue: +open.reduce((t, r) => t + r.balance, 0).toFixed(2),
      paidCount: paid.length,
      billCount: bills.length,
      billValue: +bills.reduce((t, b) => t + b.debit, 0).toFixed(2),
      overdueCount: overdue.length,
      overdueValue: +overdue.reduce((t, b) => t + b.debit, 0).toFixed(2),
    };
  }, [invoices, bills]);

  const isFiltered = q !== '' || side !== 'both';

  useEffect(
    () =>
      registerExportProvider('fin-invoices', () => ({
        filename: 'fin-invoices',
        headers: ['Side', 'Date', 'Reference', 'Counterparty', 'Type', 'Amount', 'Balance / due', 'Status'],
        rows: [
          ...shownInvoices.map((r) => ['Customer invoice', r.day, r.invoice, r.customer, r.status, r.amount, r.balance, r.balance > 0 ? 'Outstanding' : 'Settled']),
          ...shownBills.map((r) => ['Supplier bill', r.date, r.ref, r.supplier, r.type, r.debit, r.dueDate ?? '', r.overdue ? 'Overdue' : 'On terms']),
        ],
      })),
    [shownInvoices, shownBills],
  );

  const kpis = [
    {
      label: 'Invoices outstanding',
      value: String(totals.openCount),
      delta: '',
      positive: totals.openValue === 0,
      hint: `${formatMoney(totals.openValue)} still owed to the till`,
      icon: Files,
    },
    {
      label: 'Invoices settled',
      value: String(totals.paidCount),
      delta: '',
      positive: true,
      hint: 'paid bills keep their line at zero',
      icon: Scale,
    },
    {
      label: 'Supplier bills raised',
      value: String(totals.billCount),
      delta: '',
      positive: true,
      hint: `${formatMoney(totals.billValue)} debited to payables`,
      icon: Files,
    },
    {
      label: 'Bills past due',
      value: String(totals.overdueCount),
      delta: '',
      positive: totals.overdueCount === 0,
      hint: `${formatMoney(totals.overdueValue)} beyond the agreed terms`,
      icon: AlertTriangle,
    },
  ];

  return (
    <div className="flex min-h-full flex-col gap-4 sm:h-full sm:min-h-0">
      <div className="grid w-full shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((c) => (
          <FinanceMetric key={c.label} {...c} />
        ))}
      </div>

      <FinanceToolbar>
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search invoice no, bill ref, customer, supplier or description…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
        />
        <FilterSelect
          label="Register"
          hideLabel
          value={side}
          onChange={setSide}
          selectClassName="w-48 shrink-0"
          options={[
            { value: 'both', label: 'Both registers' },
            { value: 'invoices', label: 'Customer invoices' },
            { value: 'bills', label: 'Supplier bills' },
          ]}
        />
      </FinanceToolbar>

      <div className="flex min-h-0 flex-col gap-4 overflow-visible sm:flex-1 sm:overflow-hidden">
        {side !== 'bills' && (
          <FinancePanel
            title="Customer invoices"
            subtitle={`${shownInvoices.length} in this period · settled invoices remain listed`}
            className="min-h-[320px] flex-none sm:min-h-0 sm:flex-1"
            bodyClassName="overflow-hidden"
          >
            <FinanceTable
              columns={[
                { label: 'Date', width: INV_W[0], align: 'left' },
                { label: 'Invoice', width: INV_W[1], align: 'left' },
                { label: 'Customer', width: INV_W[2], align: 'left' },
                { label: 'Status', width: INV_W[3], align: 'left' },
                { label: 'Billed', width: INV_W[4], align: 'right' },
                { label: 'Outstanding', width: INV_W[5], align: 'right' },
                { label: 'Kind', width: INV_W[6], align: 'left' },
                { label: <ActionHeaderLabel />, width: INV_W[7], align: 'right', srLabel: 'Actions' },
              ]}
              caption="Customer invoice register for the selected period"
              ariaLabel="Customer invoice register"
              empty={shownInvoices.length === 0}
              className="h-full"
            >
              <tbody>
                  {shownInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={INV_W.length} className="align-middle">
                        <FinanceEmptyState
                          icon={FileText}
                          title={isFiltered ? 'No invoice matches your filters' : 'No invoice in this period'}
                          description={isFiltered ? 'Try another invoice, customer, status, or register, or clear the search to restore both registers.' : 'On-account sales appear here as invoices and remain listed after settlement. Widen the period in the banner to see more history.'}
                          action={isFiltered ? <button type="button" onClick={() => { setQuery(''); setSide('both'); }} className="rounded-lg bg-foreground px-4 py-2 text-xs font-semibold text-background transition-opacity hover:opacity-90">Clear filters</button> : undefined}
                        />
                      </td>
                    </tr>
                  ) : (
                    shownInvoices.map((r) => (
                      <Fragment key={r.key}>
                        <tr className={`${FINANCE_TABLE_ROW} ${openInvoice === r.key ? 'bg-muted/60' : 'even:bg-muted/30'}`}>
                          <td className={`${FINANCE_TABLE_CELL} whitespace-nowrap text-left text-foreground`}>{dayShort(r.day)}</td>
                          <td className={`${FINANCE_TABLE_CELL} text-left font-mono text-[11px] text-muted-foreground`}>{r.invoice}</td>
                          <td className={`${FINANCE_TABLE_CELL} text-left`}>
                            <span className="block truncate font-medium text-foreground" title={r.customer}>{r.customer}</span>
                          </td>
                          <td className={FINANCE_TABLE_CELL}>
                            <Badge className={INVOICE_STATUS_BADGE[r.status] ?? 'bg-muted text-muted-foreground'}>{r.status}</Badge>
                          </td>
                          <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>{money(r.amount)}</td>
                          <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-semibold ${r.balance > 0 ? 'text-foreground' : 'text-muted-foreground'}`}>{money(r.balance)}</td>
                          <td className={`${FINANCE_TABLE_CELL} text-left text-[11px] text-muted-foreground`}>{r.balance > 0 ? 'Outstanding' : 'Settled'}</td>
                          <td className={`${FINANCE_TABLE_CELL} px-1`}>
                            <ActionCell alwaysVisible>
                              <ActionIconBtn
                                label={`${openInvoice === r.key ? 'Hide' : 'Show'} the line for invoice ${r.invoice}`}
                                aria-expanded={openInvoice === r.key}
                                aria-controls={`invoice-detail-${r.key}`}
                                className="text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                                onClick={() => setOpenInvoice(openInvoice === r.key ? null : r.key)}
                              >
                                <Eye />
                              </ActionIconBtn>
                            </ActionCell>
                          </td>
                        </tr>
                        {openInvoice === r.key && (
                          <tr id={`invoice-detail-${r.key}`} className="bg-muted/40">
                            <td colSpan={INV_W.length} className="px-4 py-3 text-left align-middle text-[11px] leading-relaxed text-muted-foreground">
                              Billed {money(r.amount)}, of which {money(r.balance)} is still owed. The line is the invoice itself; payments against it are recorded in Finance ▸ Receivables.
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))
                  )}
              </tbody>
            </FinanceTable>
          </FinancePanel>
        )}

        {side !== 'invoices' && (
          <FinancePanel
            title="Supplier bills"
            subtitle={`${shownBills.length} in this period · receipt-backed payables`}
            className="min-h-[320px] flex-none sm:min-h-0 sm:flex-1"
            bodyClassName="overflow-hidden"
          >
            <FinanceTable
              columns={[
                { label: 'Date', width: BILL_W[0], align: 'left' },
                { label: 'Reference', width: BILL_W[1], align: 'left' },
                { label: 'Supplier', width: BILL_W[2], align: 'left' },
                { label: 'From', width: BILL_W[3], align: 'left' },
                { label: 'Billed', width: BILL_W[4], align: 'right' },
                { label: 'Due', width: BILL_W[5], align: 'left' },
                { label: 'Terms', width: BILL_W[6], align: 'left' },
                { label: <ActionHeaderLabel />, width: BILL_W[7], align: 'right', srLabel: 'Actions' },
              ]}
              caption="Supplier bill register for the selected period"
              ariaLabel="Supplier bill register"
              empty={shownBills.length === 0}
              className="h-full"
            >
              <tbody>
                  {shownBills.length === 0 ? (
                    <tr>
                      <td colSpan={BILL_W.length} className="align-middle">
                        <FinanceEmptyState
                          icon={Truck}
                          title={isFiltered ? 'No bill matches your filters' : 'No supplier bill in this period'}
                          description={isFiltered ? 'Try another reference, supplier, description, or register, or clear the search to restore both registers.' : 'Bills appear when goods are received against a purchase order or an expense is linked to a supplier.'}
                          action={isFiltered ? <button type="button" onClick={() => { setQuery(''); setSide('both'); }} className="rounded-lg bg-foreground px-4 py-2 text-xs font-semibold text-background transition-opacity hover:opacity-90">Clear filters</button> : undefined}
                        />
                      </td>
                    </tr>
                  ) : (
                    shownBills.map((r) => (
                      <Fragment key={r.id}>
                        <tr className={`${FINANCE_TABLE_ROW} ${openBill === r.id ? 'bg-muted/60' : 'even:bg-muted/30'}`}>
                          <td className={`${FINANCE_TABLE_CELL} whitespace-nowrap text-left text-foreground`}>{dayShort(r.date)}</td>
                          <td className={`${FINANCE_TABLE_CELL} text-left font-mono text-[11px] text-muted-foreground`}>{r.ref}</td>
                          <td className={`${FINANCE_TABLE_CELL} text-left`}>
                            <span className="block truncate font-medium text-foreground" title={r.supplier}>{r.supplier}</span>
                          </td>
                          <td className={FINANCE_TABLE_CELL}>
                            <Badge className={BILL_TYPE_BADGE[r.type] ?? 'bg-muted text-muted-foreground'}>{r.type}</Badge>
                          </td>
                          <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-medium text-foreground`}>{money(r.debit)}</td>
                          <td className={`${FINANCE_TABLE_CELL} whitespace-nowrap text-left ${r.overdue ? 'font-semibold text-red-600 dark:text-red-400' : 'text-foreground'}`}>{r.dueDate ? dayShort(r.dueDate) : '—'}</td>
                          <td className={`${FINANCE_TABLE_CELL} text-left text-[11px] ${r.overdue ? 'font-semibold text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>{r.overdue ? 'Past due' : r.dueDate ? 'On terms' : 'No due date'}</td>
                          <td className={`${FINANCE_TABLE_CELL} px-1`}>
                            <ActionCell alwaysVisible>
                              <ActionIconBtn
                                label={`${openBill === r.id ? 'Hide' : 'Show'} the detail for ${r.ref}`}
                                aria-expanded={openBill === r.id}
                                aria-controls={`bill-detail-${r.id}`}
                                className="text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                                onClick={() => setOpenBill(openBill === r.id ? null : r.id)}
                              >
                                <Eye />
                              </ActionIconBtn>
                            </ActionCell>
                          </td>
                        </tr>
                        {openBill === r.id && (
                          <tr id={`bill-detail-${r.id}`} className="bg-muted/40">
                            <td colSpan={BILL_W.length} className="px-4 py-3 text-left align-middle text-[11px] leading-relaxed text-muted-foreground">{r.description}</td>
                          </tr>
                        )}
                      </Fragment>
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
