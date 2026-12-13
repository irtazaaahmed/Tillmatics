'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Supplier Payment & Credit Control.
//
// The financial layer that sits on top of purchasing. Reads the same shared
// store as every other Inventory tab, so a payment recorded here instantly
// lowers the supplier's outstanding on the Suppliers cards, clears credit-limit
// alerts, and flows into the accounts-payable ledger. Nothing is duplicated —
// balances, alerts, and the ledger are all derived from receiving logs,
// supplier-linked expenses, and payments.

import { useEffect, useMemo, useState } from 'react';
import {
  Wallet,
  TriangleAlert,
  Clock,
  CircleDollarSign,
  BookOpen,
  Banknote,
  ArrowDownRight,
  ArrowUpRight,
  Search,
  Undo2,
} from 'lucide-react';
import {
  useSuppliers,
  useExpenses,
  useReceipts,
  useSupplierPayments,
  useSupplierAlerts,
  useSupplierLedger,
  computeSupplierBalance,
  computeReceiptSettlements,
  recordSupplierPayment,
  deleteSupplierPayment,
  isPaymentLocked,
  receiptPayable,
  type Supplier,
  type SupplierPayment,
  type PaymentMethod,
  type SupplierAlert,
} from '@/lib/inventory-store';
import {
  Badge,
  Button,
  IconButton,
  Card,
  Drawer,
  EmptyPanel,
  FieldLabel,
  FilterSelect,
  ActionCell,
  ActionHeaderLabel,
  ActionIconBtn,
  Input,
  Modal,
  Select,
  Textarea,
  money,
  moneyExact,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'Bank Transfer', 'Cheque', 'Card'];

const ALERT_TONE: Record<SupplierAlert['kind'], { badge: string; icon: typeof Clock; label: string }> = {
  overdue: { badge: 'bg-red-100 text-red-700', icon: Clock, label: 'Overdue' },
  'over-limit': { badge: 'bg-red-100 text-red-700', icon: TriangleAlert, label: 'Over limit' },
  'near-limit': { badge: 'bg-amber-100 text-amber-700', icon: TriangleAlert, label: 'Near limit' },
};

/**
 * Detached status filter, matching the Suppliers toolbar — a native <select> is
 * painted by the operating system, which is why every other Inventory tab avoids one.
 */
const STATUS_OPTIONS = [
  { key: 'all', label: 'All Suppliers' },
  { key: 'outstanding', label: 'With Outstanding' },
  { key: 'settled', label: 'Settled' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'limit', label: 'Near / Over Limit' },
];


export default function PaymentsCredit() {
  const suppliers = useSuppliers();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const alerts = useSupplierAlerts();

  const [pay, setPay] = useState<Supplier | null>(null);
  const [ledger, setLedger] = useState<Supplier | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  // The payment just recorded, so the screen can confirm it inline — there is no
  // toast surface inside the admin panel, and `useToast()` is a silent no-op here.
  const [last, setLast] = useState<SupplierPayment | null>(null);
  // Re-render on the undo window's own clock so the button retires itself with a
  // reason instead of sitting there doing nothing.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!last) return;
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [last]);

  const rows = useMemo(
    () =>
      suppliers
        .map((s) => ({ s, bal: computeSupplierBalance(suppliers, expenses, payments, s.id) }))
        .sort((a, b) => b.bal.outstanding - a.bal.outstanding),
    [suppliers, expenses, payments],
  );

  const overdueIds = useMemo(
    () => new Set(alerts.filter((a) => a.kind === 'overdue').map((a) => a.supplierId)),
    [alerts],
  );
  const limitIds = useMemo(
    () =>
      new Set(
        alerts
          .filter((a) => a.kind === 'near-limit' || a.kind === 'over-limit')
          .map((a) => a.supplierId),
      ),
    [alerts],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(({ s, bal }) => {
      if (q && !s.name.toLowerCase().includes(q)) return false;
      if (status === 'outstanding') return bal.outstanding > 0;
      if (status === 'settled') return bal.outstanding <= 0;
      if (status === 'overdue') return overdueIds.has(s.id);
      if (status === 'limit') return limitIds.has(s.id);
      return true;
    });
  }, [rows, query, status, overdueIds, limitIds]);

  const lastSupplier = last ? suppliers.find((s) => s.id === last.supplierId) : undefined;
  const lastLocked = last ? isPaymentLocked(last, now) : false;

  const undoLast = () => {
    if (!last) return;
    deleteSupplierPayment(last.id);
    setLast(null);
  };

  const summary = useMemo(() => {
    const outstanding = rows.reduce((t, r) => t + r.bal.outstanding, 0);
    const paid = payments.reduce((t, p) => t + p.amount, 0);
    const overdue = alerts.filter((a) => a.kind === 'overdue').length;
    const withLimit = suppliers.filter((s) => s.creditLimit > 0);
    const totalLimit = withLimit.reduce((t, s) => t + s.creditLimit, 0);
    const usedOfLimit = withLimit.reduce((t, s) => {
      const bal = computeSupplierBalance(suppliers, expenses, payments, s.id).outstanding;
      return t + Math.min(bal, s.creditLimit);
    }, 0);
    const util = totalLimit ? Math.round((usedOfLimit / totalLimit) * 100) : 0;
    return { outstanding, paid, overdue, util };
  }, [rows, payments, alerts, suppliers, expenses]);

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
      <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total Payable" value={money(summary.outstanding)} delta="" positive hint="Owed across suppliers" icon={Wallet} />
        <StatCard label="Credit Utilized" value={`${summary.util}%`} delta="" positive hint="Of total credit limits" icon={CircleDollarSign} />
        <StatCard label="Overdue Suppliers" value={String(summary.overdue)} delta="" positive hint="Past payment terms" icon={Clock} />
        <StatCard label="Total Paid" value={money(summary.paid)} delta="" positive hint="Recorded payments" icon={Banknote} />
      </div>
      </div>

      {/* Toolbar — the same card the Suppliers and Stock Levels screens use: search
          flexing on the left, the status filter beside it. */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search supplier..."
            aria-label="Search supplier"
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <SubtabFilters>
<FilterSelect
          value={status}
          onChange={setStatus}
          options={STATUS_OPTIONS}
          ariaLabel="Filter suppliers by status"
        />
</SubtabFilters>
        <span className="ml-auto text-[12px] text-gray-500">
          {visible.length} of {rows.length} supplier{rows.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Inline confirmation — the admin panel mounts no toast surface, so this is
          the feedback, and it carries the undo while the store's window is open. */}
      {last && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2.5 shadow-sm">
          <Banknote className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-[13px] text-gray-700">
            Paid <span className="font-semibold tabular-nums text-gray-900">{money(last.amount)}</span>
            {' · '}
            {lastSupplier?.name ?? 'supplier'}
            {' · '}
            <span className="tabular-nums text-gray-500">{last.method}</span>
            {last.reference && <> · <span className="font-mono text-gray-500">{last.reference}</span></>}
          </p>
          {lastLocked ? (
            <span className="text-[12px] text-gray-400">Locked after 5 minutes</span>
          ) : (
            <Button variant="secondary" onClick={undoLast}>
              <Undo2 className="h-3.5 w-3.5" />
              Undo
            </Button>
          )}
        </div>
      )}

      {alerts.length > 0 && (
        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2">
            <TriangleAlert className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-bold text-gray-900">Alerts</h3>
            <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-bold text-gray-500">{alerts.length}</span>
          </div>
          <div className="flex flex-col gap-2">
            {alerts.map((a, i) => {
              const tone = ALERT_TONE[a.kind];
              const Icon = tone.icon;
              const supplier = suppliers.find((s) => s.id === a.supplierId);
              return (
                <div key={`${a.supplierId}-${a.kind}-${i}`} className="flex items-center gap-3 rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2.5">
                  <Icon className={`h-4 w-4 shrink-0 ${a.kind === 'near-limit' ? 'text-amber-500' : 'text-red-500'}`} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900">{a.name}</p>
                    <p className="text-xs text-gray-500">{a.detail}</p>
                  </div>
                  <Badge className={tone.badge}>{tone.label}</Badge>
                  <span className="hidden w-24 text-right text-[13px] font-bold tabular-nums text-gray-900 sm:block">{money(a.amount)}</span>
                  {supplier && (
                    <Button variant="secondary" onClick={() => setPay(supplier)}>Pay</Button>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-x-auto overflow-y-auto">
          <table data-erp-table="true" className={`w-full min-w-[920px] table-fixed border-collapse text-sm${visible.length === 0 ? ' h-full' : ''}`}>
            <colgroup>
              {[160, 110, 110, 240, 200, 100].map((w, i) => (
                <col key={i} style={{ width: w }} />
              ))}
            </colgroup>
            <thead>
              {/* Sticky, so the columns stay labelled while the payable list scrolls
                  inside the bounded panel. */}
              <tr className="sticky top-0 z-10 border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[13px] text-white/90 shadow-sm">
                {['Supplier', 'Terms', 'Credit Limit', 'Budget · Given vs Left', 'Utilization', ''].map((h) => (
                  <th key={h} className="text-[11px] whitespace-nowrap px-3 py-3 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No suppliers yet" />
                  </td>
                </tr>
              ) : visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No suppliers match your filters" />
                  </td>
                </tr>
              ) : (
              visible.map(({ s, bal }) => {
                const hasLimit = s.creditLimit > 0;
                const util = hasLimit ? bal.outstanding / s.creditLimit : 0;
                const over = hasLimit && bal.outstanding > s.creditLimit;
                const near = hasLimit && !over && util >= 0.9;
                const tone = over ? 'bg-red-500' : near ? 'bg-amber-500' : 'bg-gray-900';
                return (
                  <tr key={s.id} className="group border-b border-gray-100 last:border-0 hover:bg-gray-50/60">
                    <td className="text-[13px] font-normal px-3 py-3 text-gray-900">{s.name}</td>
                    <td className="text-[13px] font-normal px-3 py-3 text-gray-500">{s.paymentTerms}</td>
                    <td className="text-[13px] font-normal px-3 py-3 tabular-nums text-gray-500">{hasLimit ? money(s.creditLimit) : <span className="text-gray-300">—</span>}</td>
                    <td className="text-[13px] font-normal px-3 py-3">
                      {(() => {
                        const paidPct = bal.billed > 0 ? Math.round((bal.paid / bal.billed) * 100) : bal.paid > 0 ? 100 : 0;
                        return (
                          <div className="min-w-[190px]">
                            <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
                              <span className="font-normal tabular-nums text-emerald-600">{money(bal.paid)} <span className="font-normal text-gray-400">given</span></span>
                              <span className={`font-normal tabular-nums ${bal.outstanding > 0 ? 'text-amber-700' : 'text-gray-400'}`}>{bal.outstanding > 0 ? `${money(bal.outstanding)} left` : 'Settled'}</span>
                            </div>
                            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-amber-100">
                              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${paidPct}%` }} />
                            </div>
                            <p className="mt-1 text-[13px] tabular-nums text-gray-400">of {money(bal.billed)} billed · {paidPct}% paid</p>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="text-[13px] font-normal px-3 py-3">
                      {hasLimit ? (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-gray-100">
                            <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(1, util) * 100}%` }} />
                          </div>
                          <span className={`text-[13px] tabular-nums ${over ? 'text-red-600' : near ? 'text-amber-600' : 'text-gray-500'}`}>{Math.round(util * 100)}%</span>
                        </div>
                      ) : (
                        <span className="text-[13px] text-gray-300">No limit</span>
                      )}
                    </td>
                    <td className="text-[13px] font-normal px-3 py-3">
                      <div className="flex items-center justify-end gap-0.5">
                        <IconButton label="View ledger" onClick={() => setLedger(s)}><BookOpen className="h-4 w-4" /></IconButton>
                        <Button variant="secondary" disabled={bal.outstanding <= 0} onClick={() => setPay(s)}>Record Payment</Button>
                      </div>
                    </td>
                  </tr>
                );
              })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {pay && <RecordPaymentModal supplier={pay} onClose={() => setPay(null)} onRecorded={setLast} />}
      {ledger && <LedgerDrawer supplier={ledger} onClose={() => setLedger(null)} onPay={() => { setPay(ledger); setLedger(null); }} />}
    </div>
  );
}

/* ---------------------------- Record payment ------------------------------ */

function RecordPaymentModal({
  supplier,
  onClose,
  onRecorded,
}: {
  supplier: Supplier;
  onClose: () => void;
  /** Handed back so the screen can confirm it inline and offer undo. */
  onRecorded: (payment: SupplierPayment) => void;
}) {
  const suppliers = useSuppliers();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const receipts = useReceipts().filter((r) => r.supplierId === supplier.id);
  const bal = computeSupplierBalance(suppliers, expenses, payments, supplier.id);

  const [amount, setAmount] = useState<number>(bal.outstanding);
  const [method, setMethod] = useState<PaymentMethod>('Bank Transfer');
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [linked, setLinked] = useState<number[]>([]);

  const toggleReceipt = (id: number) => setLinked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const remaining = +(bal.outstanding - amount).toFixed(2);
  const invalid = amount <= 0 || amount > bal.outstanding + 0.001;

  const save = () => {
    if (invalid) return;
    const recorded = recordSupplierPayment({ supplierId: supplier.id, amount, method, reference, notes, date, linkedReceiptIds: linked });
    onRecorded(recorded);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Record Payment — ${supplier.name}`}
      maxWidth="max-w-md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={invalid}>Save Payment</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-gray-50 p-3">
            <p className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Outstanding</p>
            <p className="mt-1 text-[13px] font-normal tabular-nums text-gray-900">{money(bal.outstanding)}</p>
          </div>
          <div className="rounded-xl bg-gray-50 p-3">
            <p className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Paying</p>
            <p className="mt-1 text-[13px] font-normal tabular-nums text-gray-900">{money(Math.max(0, amount))}</p>
          </div>
          <div className="rounded-xl bg-gray-50 p-3">
            <p className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Remaining</p>
            <p className={`mt-1 text-[13px] font-normal tabular-nums ${remaining > 0 ? 'text-gray-900' : 'text-emerald-600'}`}>{money(Math.max(0, remaining))}</p>
          </div>
        </div>

        <div>
          <FieldLabel>Amount (Rs)</FieldLabel>
          <Input type="number" min={0} max={bal.outstanding} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
          <div className="mt-1.5 flex gap-1.5">
            <button type="button" onClick={() => setAmount(bal.outstanding)} className="rounded-md bg-gray-100 px-2 py-0.5 text-[13px] font-normal text-gray-600 hover:bg-gray-200">Full</button>
            <button type="button" onClick={() => setAmount(+(bal.outstanding / 2).toFixed(2))} className="rounded-md bg-gray-100 px-2 py-0.5 text-[13px] font-normal text-gray-600 hover:bg-gray-200">Half</button>
          </div>
          {amount > bal.outstanding + 0.001 && <p className="mt-1 text-[13px] text-red-600">Amount exceeds the outstanding balance.</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div><FieldLabel>Method</FieldLabel><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>{PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</Select></div>
          <div><FieldLabel>Date</FieldLabel><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>

        <div><FieldLabel>Reference</FieldLabel><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Cheque / transaction no." /></div>

        {receipts.length > 0 && (
          <div>
            <FieldLabel>Settle Against GRNs (optional)</FieldLabel>
            <div className="flex flex-col gap-1 rounded-xl border border-gray-200 p-2">
              {receipts.map((r) => {
                const amt = receiptPayable(r);
                const on = linked.includes(r.id);
                return (
                  <button key={r.id} type="button" onClick={() => toggleReceipt(r.id)} className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${on ? 'bg-gray-900 text-white' : 'hover:bg-gray-50'}`}>
                    <span className="font-mono text-[13px]">{r.receiptNumber}</span>
                    <span className={on ? 'text-gray-300' : 'text-gray-400'}>{r.dateReceived}</span>
                    <span className="font-normal tabular-nums">{money(amt)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div><FieldLabel>Notes</FieldLabel><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional..." /></div>
      </div>
    </Modal>
  );
}

/* ------------------------------- Ledger ----------------------------------- */

function LedgerDrawer({ supplier, onClose, onPay }: { supplier: Supplier; onClose: () => void; onPay: () => void }) {
  const ledger = useSupplierLedger(supplier.id);
  const suppliers = useSuppliers();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const receipts = useReceipts();
  const bal = computeSupplierBalance(suppliers, expenses, payments, supplier.id);
  // Ticks so an undo button retires itself the moment the store's 5-minute window
  // closes, rather than sitting there accepting a click that does nothing.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const totals = useMemo(() => {
    const debit = ledger.reduce((t, e) => t + e.debit, 0);
    const credit = ledger.reduce((t, e) => t + e.credit, 0);
    return { debit, credit };
  }, [ledger]);

  // Per-GRN payment breakdown for THIS supplier, using the SAME canonical
  // settlement the Receiving drawer shows. Each row is one actual receipt: its
  // billed value is the accepted-value payable and its "given" is the payment
  // deterministically allocated to it (earmarked first, then FIFO). This
  // replaces the old PO-date grouping that FIFO-spread the supplier's *total*
  // paid and made freshly received GRNs appear randomly full/half/part paid.
  const batchPayments = useMemo(() => {
    const settlements = computeReceiptSettlements(receipts, payments, supplier.id);
    const mine = receipts
      .filter((r) => r.supplierId === supplier.id)
      .slice()
      .sort((a, b) =>
        a.dateReceived !== b.dateReceived ? (a.dateReceived < b.dateReceived ? -1 : 1) : a.id - b.id,
      );
    return mine
      .map((r, i) => {
        const s = settlements.get(r.id);
        return {
          date: r.dateReceived,
          ref: r.receiptNumber,
          billed: s?.billed ?? 0,
          given: s?.paid ?? 0,
          left: s?.balance ?? 0,
          label: `GRN ${i + 1}`,
        };
      })
      .filter((b) => b.billed > 0)
      // Newest receipt first.
      .reverse();
  }, [receipts, payments, supplier.id]);

  return (
    <Drawer
      open
      onClose={onClose}
      width="w-[520px]"
      title={<div className="flex items-center gap-2"><BookOpen className="h-4 w-4 text-gray-400" /><span>{supplier.name} · Ledger</span></div>}
      footer={<Button onClick={onPay} disabled={bal.outstanding <= 0}><Banknote className="h-3.5 w-3.5" />Record Payment</Button>}
    >
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-gray-200 p-3">
            <p className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Billed</p>
            <p className="mt-1 text-[13px] font-normal tabular-nums text-gray-900">{money(totals.debit)}</p>
          </div>
          <div className="rounded-xl border border-gray-200 p-3">
            <p className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Paid</p>
            <p className="mt-1 text-[13px] font-normal tabular-nums text-emerald-600">{money(totals.credit)}</p>
          </div>
          <div className="rounded-xl border border-gray-200 p-3">
            <p className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Balance</p>
            <p className={`mt-1 text-[13px] font-normal tabular-nums ${bal.outstanding > 0 ? 'text-gray-900' : 'text-gray-400'}`}>{money(bal.outstanding)}</p>
          </div>
        </div>

        {supplier.creditLimit > 0 && (
          <div className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2.5 text-[13px]">
            <span className="text-gray-500">Credit limit</span>
            <span className="font-normal tabular-nums text-gray-700">{money(supplier.creditLimit)}</span>
          </div>
        )}

        {batchPayments.length > 0 && (
          <div>
            <FieldLabel>Payments by Receipt (GRN)</FieldLabel>
            <div className="flex flex-col gap-2">
              {batchPayments.map((b) => {
                const paidPct = b.billed > 0 ? Math.round((b.given / b.billed) * 100) : 0;
                return (
                  <div key={b.ref} className="rounded-xl border border-gray-200 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-gray-900 px-2 py-0.5 font-mono text-[13px] font-normal uppercase tracking-wider text-white">{b.label}</span>
                        <span className="font-mono text-[13px] text-gray-500">{b.ref}</span>
                        <span className="text-[13px] text-gray-400">{b.date}</span>
                      </div>
                      <span
                        className={`rounded-md px-2 py-0.5 font-mono text-[13px] tabular-nums ${b.left > 0 ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}
                      >
                        {b.left > 0 ? `${money(b.left)} left` : 'Settled'}
                      </span>
                    </div>
                    <div className="mt-2 mb-1 flex items-baseline justify-between text-[13px]">
                      <span className="font-normal tabular-nums text-emerald-600">{money(b.given)} <span className="font-normal text-gray-400">given</span></span>
                      <span className="tabular-nums text-gray-400">of {money(b.billed)} billed · {paidPct}%</span>
                    </div>
                    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-amber-100">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${paidPct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <FieldLabel>Statement</FieldLabel>
          <div className="overflow-x-auto rounded-xl border border-gray-200">
            <table data-erp-table="true" className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-left text-[13px] text-gray-500">
                  <th className="text-[11px] px-2.5 py-2 font-normal">Date</th>
                  <th className="text-[11px] px-2.5 py-2 font-normal">Details</th>
                  <th className="text-[11px] px-2.5 py-2 text-right font-normal">Debit</th>
                  <th className="text-[11px] px-2.5 py-2 text-right font-normal">Credit</th>
                  <th className="text-[11px] px-2.5 py-2 text-right font-normal">Balance</th>
                  <th className="text-[11px] w-10 px-2.5 py-2 font-normal" aria-label="Row actions" />
                </tr>
              </thead>
              <tbody>
                {ledger.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No ledger activity yet" />
                    </td>
                  </tr>
                )}
                {ledger.map((e) => (
                  <tr key={e.id} className="border-b border-gray-100 last:border-0">
                    <td className="text-[13px] font-normal whitespace-nowrap px-2.5 py-2 text-gray-500">{e.date}</td>
                    <td className="text-[13px] font-normal px-2.5 py-2">
                      <div className="flex items-center gap-1.5">
                        {e.credit > 0 ? <ArrowDownRight className="h-3.5 w-3.5 text-emerald-500" /> : <ArrowUpRight className="h-3.5 w-3.5 text-gray-400" />}
                        <span className="font-normal text-gray-900">{e.description}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 pl-5">
                        <span className="font-mono text-[13px] text-gray-400">{e.ref}</span>
                        {e.overdue && <Badge className="bg-red-100 text-red-700">Overdue</Badge>}
                        {!e.overdue && e.dueDate && e.debit > 0 && <span className="text-[13px] text-gray-400">due {e.dueDate}</span>}
                      </div>
                    </td>
                    <td className="text-[13px] font-normal px-2.5 py-2 text-right tabular-nums text-gray-700">{e.debit > 0 ? money(e.debit) : ''}</td>
                    <td className="text-[13px] font-normal px-2.5 py-2 text-right tabular-nums text-emerald-600">{e.credit > 0 ? money(e.credit) : ''}</td>
                    <td className="text-[13px] font-normal px-2.5 py-2 text-right tabular-nums text-gray-900">{moneyExact(e.balanceAfter)}</td>
                    <td className="px-2.5 py-2 text-right">
                      {(() => {
                        if (e.type !== 'Payment') return null;
                        const pid = Number(e.id.replace(/^pay-/, ''));
                        const p = payments.find((x) => x.id === pid);
                        if (!p) return null;
                        if (isPaymentLocked(p, now)) {
                          return (
                            <span className="text-[11px] text-gray-300" title="A payment locks 5 minutes after it is recorded">
                              Locked
                            </span>
                          );
                        }
                        return (
                          <ActionIconBtn
                            label="Undo this payment"
                            tone="danger"
                            onClick={() => deleteSupplierPayment(pid)}
                          >
                            <Undo2 className="h-3.5 w-3.5" />
                          </ActionIconBtn>
                        );
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
