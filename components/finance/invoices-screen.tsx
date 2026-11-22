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
import { AlertTriangle, Eye, Files, Scale } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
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
const INV_MIN_W = INV_W.reduce((a, b) => a + b, 0);

/** Column widths: supplier bills. */
const BILL_W = [124, 168, 240, 132, 124, 132, 128, 56];
const BILL_MIN_W = BILL_W.reduce((a, b) => a + b, 0);

const INVOICE_STATUS_BADGE: Record<string, string> = {
  PAID: 'bg-emerald-100 text-emerald-700',
  PARTIAL: 'bg-amber-100 text-amber-700',
  UNPAID: 'bg-red-100 text-red-700',
  CANCELLED: 'bg-gray-100 text-gray-500',
};

const BILL_TYPE_BADGE: Record<string, string> = {
  GRN: 'bg-emerald-100 text-emerald-700',
  Expense: 'bg-amber-100 text-amber-700',
  Opening: 'bg-gray-100 text-gray-600',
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
          placeholder="Search invoice no, bill ref, customer, supplier or description…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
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
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
        {side !== 'bills' && (
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            <p className="shrink-0 border-b border-gray-100 px-4 py-2 text-[12px] font-semibold text-gray-900">
              Customer invoices · {shownInvoices.length} in this period
            </p>
            <div className="inv-no-scrollbar overflow-auto">
              <table
                className={`w-full border-collapse text-[12px]${shownInvoices.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: INV_MIN_W }}
              >
                <colgroup>
                  {INV_W.map((w, i) => (
                    <col key={i} style={{ width: `${w}px` }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Date</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Invoice</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Customer</th>
                    <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Status</th>
                    <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Billed</th>
                    <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Outstanding</th>
                    <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Kind</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right text-[12px] font-normal">
                      <ActionHeaderLabel className="text-white/90" />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {shownInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={INV_W.length} className="align-middle">
                        <LiveEmptyState
                          filtered={isFiltered}
                          title="No invoice in this period"
                          filteredTitle="No invoice matches your filters"
                          body={
                            <>
                              A bill paid on account at the counter is an invoice, and it stays on this
                              register after it is settled.
                              <br />
                              Widen the period in the banner, or clear the search.
                            </>
                          }
                        />
                      </td>
                    </tr>
                  ) : (
                    shownInvoices.map((r) => (
                      <Fragment key={r.key}>
                      <tr
                        className={`group text-center transition-colors ${
                          openInvoice === r.key ? 'bg-gray-50' : 'hover:bg-gray-50'
                        }`}
                      >
                        <td className="px-3 py-1.5 text-left align-middle text-gray-900">{dayShort(r.day)}</td>
                        <td className="px-3 py-1.5 text-left align-middle font-mono text-[11px] text-gray-700">
                          {r.invoice}
                        </td>
                        <td className="px-3 py-1.5 text-left align-middle">
                          <span className="block truncate text-gray-900" title={r.customer}>
                            {r.customer}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 align-middle">
                          <Badge className={INVOICE_STATUS_BADGE[r.status] ?? 'bg-gray-100 text-gray-600'}>
                            {r.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">{money(r.amount)}</td>
                        <td
                          className={`px-3 py-1.5 align-middle tabular-nums font-semibold ${
                            r.balance > 0 ? 'text-gray-900' : 'text-gray-400'
                          }`}
                        >
                          {money(r.balance)}
                        </td>
                        <td className="px-3 py-1.5 align-middle text-[11px] text-gray-500">
                          {r.balance > 0 ? 'Outstanding' : 'Settled'}
                        </td>
                        <td className="px-1 py-1.5 align-middle">
                          <ActionCell>
                            <ActionIconBtn
                              label={`${openInvoice === r.key ? 'Hide' : 'Show'} the line for invoice ${r.invoice}`}
                              onClick={() => setOpenInvoice(openInvoice === r.key ? null : r.key)}
                            >
                              <Eye />
                            </ActionIconBtn>
                          </ActionCell>
                        </td>
                      </tr>
                      {openInvoice === r.key && (
                        <tr key={`${r.key}-note`} className="bg-gray-50">
                          <td colSpan={INV_W.length} className="px-4 py-2 text-left align-middle text-[11px] text-gray-500">
                            Billed {money(r.amount)}, of which {money(r.balance)} is still owed. The line is the
                            invoice itself; payments against it are recorded in Finance ▸ Receivables.
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {side !== 'invoices' && (
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            <p className="shrink-0 border-b border-gray-100 px-4 py-2 text-[12px] font-semibold text-gray-900">
              Supplier bills · {shownBills.length} in this period
            </p>
            <div className="inv-no-scrollbar overflow-auto">
              <table
                className={`w-full border-collapse text-[12px]${shownBills.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: BILL_MIN_W }}
              >
                <colgroup>
                  {BILL_W.map((w, i) => (
                    <col key={i} style={{ width: `${w}px` }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Date</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Reference</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Supplier</th>
                    <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">From</th>
                    <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Billed</th>
                    <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Due</th>
                    <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Terms</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right text-[12px] font-normal">
                      <ActionHeaderLabel className="text-white/90" />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {shownBills.length === 0 ? (
                    <tr>
                      <td colSpan={BILL_W.length} className="align-middle">
                        <LiveEmptyState
                          filtered={isFiltered}
                          title="No supplier bill in this period"
                          filteredTitle="No bill matches your filters"
                          body={
                            <>
                              A bill is raised the moment goods are received against a purchase order, or an
                              expense is linked to a supplier.
                            </>
                          }
                        />
                      </td>
                    </tr>
                  ) : (
                    shownBills.map((r) => (
                      <Fragment key={r.id}>
                      <tr
                        className={`group text-center transition-colors ${
                          openBill === r.id ? 'bg-gray-50' : 'hover:bg-gray-50'
                        }`}
                      >
                        <td className="px-3 py-1.5 text-left align-middle text-gray-900">{dayShort(r.date)}</td>
                        <td className="px-3 py-1.5 text-left align-middle font-mono text-[11px] text-gray-700">
                          {r.ref}
                        </td>
                        <td className="px-3 py-1.5 text-left align-middle">
                          <span className="block truncate text-gray-900" title={r.supplier}>
                            {r.supplier}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 align-middle">
                          <Badge className={BILL_TYPE_BADGE[r.type] ?? 'bg-gray-100 text-gray-600'}>{r.type}</Badge>
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">{money(r.debit)}</td>
                        <td
                          className={`px-3 py-1.5 align-middle ${
                            r.overdue ? 'font-semibold text-red-600' : 'text-gray-700'
                          }`}
                        >
                          {r.dueDate ? dayShort(r.dueDate) : '—'}
                        </td>
                        <td className="px-3 py-1.5 align-middle text-[11px] text-gray-500">
                          {r.overdue ? 'Past due' : r.dueDate ? 'On terms' : 'No due date'}
                        </td>
                        <td className="px-1 py-1.5 align-middle">
                          <ActionCell>
                            <ActionIconBtn
                              label={`${openBill === r.id ? 'Hide' : 'Show'} the detail for ${r.ref}`}
                              onClick={() => setOpenBill(openBill === r.id ? null : r.id)}
                            >
                              <Eye />
                            </ActionIconBtn>
                          </ActionCell>
                        </td>
                      </tr>
                      {openBill === r.id && (
                        <tr key={`${r.id}-note`} className="bg-gray-50">
                          <td colSpan={BILL_W.length} className="px-4 py-2 text-left align-middle text-[11px] text-gray-500">
                            {r.description}
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
