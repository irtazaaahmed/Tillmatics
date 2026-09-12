'use client';

import { useMemo, useState, type ReactNode } from 'react';
import {
  Plus,
  Search,
  ChevronRight,
  ChevronDown,
  Phone,
  Mail,
  Star,
  Zap,
  Wallet,
  Pencil,
  Power,
  Trash2,
  FileText,
  Receipt,
  X,
} from 'lucide-react';

// ----------------------------- Types -----------------------------

type PaymentTerms = 'NET 15' | 'NET 30' | 'COD';
type SupplierStatus = 'Active' | 'Inactive';
type POStatus = 'Draft' | 'Sent' | 'Confirmed' | 'Received' | 'Cancelled';
type PaymentMethod = 'Bank Transfer' | 'Cash' | 'Cheque' | 'Online';

interface Supplier {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  paymentTerms: PaymentTerms;
  creditLimit: number;
  status: SupplierStatus;
  rating: number;
}

interface LineItem {
  name: string;
  qty: number;
  unit: string;
  rate: number;
}

interface PurchaseOrder {
  id: string;
  supplierId: string;
  poNumber: string;
  date: string;
  status: POStatus;
  lineItems: LineItem[];
}

interface Allocation {
  poId: string;
  amount: number;
}

interface Payment {
  id: string;
  supplierId: string;
  txnNumber: string;
  method: PaymentMethod;
  date: string;
  amount: number;
  allocations: Allocation[];
}

// ----------------------------- Seed Data -----------------------------

const SEED_SUPPLIERS: Supplier[] = [
  {
    id: 'sup-1',
    name: 'Fresh Valley Farms',
    contactPerson: 'Ayesha Khan',
    phone: '+92 300 1234567',
    email: 'orders@freshvalley.com',
    paymentTerms: 'NET 30',
    creditLimit: 500000,
    status: 'Active',
    rating: 4,
  },
  {
    id: 'sup-2',
    name: 'Punjab Spice Co.',
    contactPerson: 'Bilal Ahmed',
    phone: '+92 321 9876543',
    email: 'sales@punjabspice.com',
    paymentTerms: 'NET 15',
    creditLimit: 300000,
    status: 'Active',
    rating: 5,
  },
  {
    id: 'sup-3',
    name: 'Metro Dairy Traders',
    contactPerson: 'Sana Malik',
    phone: '+92 333 4567890',
    email: 'accounts@metrodairy.com',
    paymentTerms: 'COD',
    creditLimit: 150000,
    status: 'Inactive',
    rating: 3,
  },
];

const SEED_POS: PurchaseOrder[] = [
  {
    id: 'po-1',
    supplierId: 'sup-1',
    poNumber: 'PO-2026-0001',
    date: '2026-01-05',
    status: 'Received',
    lineItems: [
      { name: 'Tomatoes', qty: 200, unit: 'kg', rate: 80 },
      { name: 'Onions', qty: 150, unit: 'kg', rate: 60 },
    ],
  },
  {
    id: 'po-2',
    supplierId: 'sup-1',
    poNumber: 'PO-2026-0002',
    date: '2026-01-18',
    status: 'Confirmed',
    lineItems: [{ name: 'Potatoes', qty: 300, unit: 'kg', rate: 50 }],
  },
  {
    id: 'po-3',
    supplierId: 'sup-2',
    poNumber: 'PO-2026-0003',
    date: '2026-01-22',
    status: 'Sent',
    lineItems: [
      { name: 'Red Chili Powder', qty: 40, unit: 'kg', rate: 450 },
      { name: 'Turmeric', qty: 25, unit: 'kg', rate: 380 },
    ],
  },
  {
    id: 'po-4',
    supplierId: 'sup-3',
    poNumber: 'PO-2026-0004',
    date: '2026-02-01',
    status: 'Draft',
    lineItems: [
      { name: 'Full Cream Milk', qty: 500, unit: 'ltr', rate: 210 },
      { name: 'Butter', qty: 60, unit: 'kg', rate: 1100 },
    ],
  },
];

const SEED_PAYMENTS: Payment[] = [
  {
    id: 'pay-1',
    supplierId: 'sup-1',
    txnNumber: 'TXN-10001',
    method: 'Bank Transfer',
    date: '2026-01-20',
    amount: 30000,
    allocations: [
      { poId: 'po-1', amount: 22000 },
      { poId: 'po-2', amount: 8000 },
    ],
  },
  {
    id: 'pay-2',
    supplierId: 'sup-2',
    txnNumber: 'TXN-10002',
    method: 'Online',
    date: '2026-01-25',
    amount: 15000,
    allocations: [{ poId: 'po-3', amount: 15000 }],
  },
];

// ----------------------------- Helpers -----------------------------

const currency = (n: number) =>
  new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    maximumFractionDigits: 0,
  }).format(n);

const poTotal = (po: PurchaseOrder) =>
  po.lineItems.reduce((sum, li) => sum + li.qty * li.rate, 0);

// Days granted by each payment term.
const TERM_DAYS: Record<PaymentTerms, number> = {
  'NET 15': 15,
  'NET 30': 30,
  COD: 0,
};

const dayDiff = (from: Date, to: Date) =>
  Math.floor((to.getTime() - from.getTime()) / 86_400_000);

interface Aging {
  label: string;
  cls: string;
  dot: string;
}

// Compute aging for a PO given its terms and whether it is fully settled.
const agingFor = (
  po: PurchaseOrder,
  terms: PaymentTerms,
  settled: boolean,
): Aging => {
  if (settled) {
    return {
      label: 'Clear',
      cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
      dot: 'bg-emerald-500',
    };
  }
  const due = new Date(po.date);
  due.setDate(due.getDate() + TERM_DAYS[terms]);
  const overdue = dayDiff(due, new Date());

  if (overdue <= 0) {
    return {
      label: 'Not due',
      cls: 'bg-neutral-100 text-neutral-500 ring-neutral-400/20',
      dot: 'bg-neutral-300',
    };
  }
  if (overdue >= 30) {
    return {
      label: `${overdue}d`,
      cls: 'bg-rose-50 text-rose-700 ring-rose-600/20',
      dot: 'bg-rose-500',
    };
  }
  return {
    label: `${overdue}d`,
    cls: 'bg-amber-50 text-amber-700 ring-amber-600/20',
    dot: 'bg-amber-500',
  };
};

const termsStyles: Record<PaymentTerms, string> = {
  'NET 15': 'bg-sky-50 text-sky-700 ring-sky-600/20',
  'NET 30': 'bg-violet-50 text-violet-700 ring-violet-600/20',
  COD: 'bg-amber-50 text-amber-700 ring-amber-600/20',
};

// ----------------------------- Component -----------------------------

export default function SupplierLedgerApp() {
  const [suppliers, setSuppliers] = useState<Supplier[]>(SEED_SUPPLIERS);
  const [purchaseOrders, setPurchaseOrders] =
    useState<PurchaseOrder[]>(SEED_POS);
  const [payments, setPayments] = useState<Payment[]>(SEED_PAYMENTS);
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // When set, the New PO modal is open. A supplierId preselects that supplier.
  const [poModal, setPoModal] = useState<{ supplierId: string | null } | null>(
    null,
  );
  // When set, the Record Payment modal is open for that supplier.
  const [paymentModal, setPaymentModal] = useState<{ supplierId: string } | null>(
    null,
  );

  const totalsBySupplier = useMemo(() => {
    const map: Record<string, { ordered: number; paid: number }> = {};
    for (const s of suppliers) map[s.id] = { ordered: 0, paid: 0 };
    for (const po of purchaseOrders) {
      if (po.status === 'Cancelled') continue;
      if (map[po.supplierId]) map[po.supplierId].ordered += poTotal(po);
    }
    for (const pay of payments) {
      if (map[pay.supplierId]) map[pay.supplierId].paid += pay.amount;
    }
    return map;
  }, [suppliers, purchaseOrders, payments]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) =>
      [s.name, s.contactPerson, s.phone, s.email]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [suppliers, search]);

  const toggleExpand = (id: string) =>
    setExpandedId((prev) => (prev === id ? null : id));

  const toggleActive = (id: string) =>
    setSuppliers((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, status: s.status === 'Active' ? 'Inactive' : 'Active' }
          : s,
      ),
    );

  const deleteSupplier = (id: string) => {
    setSuppliers((prev) => prev.filter((s) => s.id !== id));
    setExpandedId((prev) => (prev === id ? null : prev));
  };

  const createPO = (supplierId: string, lineItems: LineItem[]) => {
    const year = new Date().getFullYear();
    const nextSeq =
      purchaseOrders.reduce((max, po) => {
        const m = po.poNumber.match(/PO-\d{4}-(\d+)/);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0) + 1;

    const newPO: PurchaseOrder = {
      id: `po-${Date.now()}`,
      supplierId,
      poNumber: `PO-${year}-${String(nextSeq).padStart(4, '0')}`,
      date: new Date().toISOString().slice(0, 10),
      status: 'Draft',
      lineItems,
    };

    setPurchaseOrders((prev) => [...prev, newPO]);
    setExpandedId(supplierId); // refresh/reveal the ledger immediately
    setPoModal(null);
  };

  const recordPayment = (
    supplierId: string,
    amount: number,
    method: PaymentMethod,
    allocations: Allocation[],
  ) => {
    const nextSeq =
      payments.reduce((max, p) => {
        const m = p.txnNumber.match(/TXN-(\d+)/);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0) + 1;

    const newPayment: Payment = {
      id: `pay-${Date.now()}`,
      supplierId,
      txnNumber: `TXN-${String(nextSeq).padStart(5, '0')}`,
      method,
      date: new Date().toISOString().slice(0, 10),
      amount,
      allocations,
    };

    setPayments((prev) => [...prev, newPayment]);
    setExpandedId(supplierId); // refresh/reveal the ledger immediately
    setPaymentModal(null);
  };

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">
              Supplier Ledger
            </h1>
            <p className="text-sm text-neutral-500">
              Purchase orders &amp; payments overview
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPoModal({ supplierId: null })}
            className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-700"
          >
            <Plus className="h-4 w-4" />
            New Purchase Order
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        {/* Search */}
        <div className="relative mb-5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, contact, phone, or email"
            className="w-full rounded-lg border border-neutral-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
          />
        </div>

        {/* Supplier list */}
        <div className="flex flex-col gap-3">
          {filteredSuppliers.length === 0 && (
            <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-sm text-neutral-500">
              No suppliers match your search.
            </div>
          )}

          {filteredSuppliers.map((supplier) => {
            const totals = totalsBySupplier[supplier.id] ?? {
              ordered: 0,
              paid: 0,
            };
            const balance = totals.ordered - totals.paid;
            const isExpanded = expandedId === supplier.id;

            const balancePill =
              balance > 0
                ? { label: 'Due', cls: 'bg-rose-50 text-rose-700 ring-rose-600/20' }
                : balance < 0
                  ? {
                      label: 'Advance',
                      cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
                    }
                  : {
                      label: 'Settled',
                      cls: 'bg-neutral-100 text-neutral-600 ring-neutral-500/20',
                    };

            return (
              <div
                key={supplier.id}
                className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm"
              >
                {/* Collapsed row */}
                <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center">
                  {/* Chevron + identity */}
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleExpand(supplier.id)}
                      aria-label={isExpanded ? 'Collapse' : 'Expand'}
                      aria-expanded={isExpanded}
                      className="mt-0.5 rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </button>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            supplier.status === 'Active'
                              ? 'bg-emerald-500'
                              : 'bg-neutral-300'
                          }`}
                          title={supplier.status}
                        />
                        <p className="truncate font-medium">{supplier.name}</p>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${termsStyles[supplier.paymentTerms]}`}
                        >
                          {supplier.paymentTerms}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-sm text-neutral-500">
                        {supplier.contactPerson}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-500">
                        <span className="inline-flex items-center gap-1">
                          <Phone className="h-3.5 w-3.5" />
                          {supplier.phone}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Mail className="h-3.5 w-3.5" />
                          {supplier.email}
                        </span>
                      </div>
                      {/* Rating stars placeholder */}
                      <div className="mt-1.5 flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((i) => (
                          <Star
                            key={i}
                            className={`h-3.5 w-3.5 ${
                              i <= supplier.rating
                                ? 'fill-amber-400 text-amber-400'
                                : 'text-neutral-300'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Totals */}
                  <div className="flex items-center gap-6 lg:gap-8">
                    <div className="text-right">
                      <p className="text-[11px] uppercase tracking-wide text-neutral-400">
                        Ordered
                      </p>
                      <p className="text-sm font-semibold tabular-nums">
                        {currency(totals.ordered)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] uppercase tracking-wide text-neutral-400">
                        Paid
                      </p>
                      <p className="text-sm font-semibold tabular-nums">
                        {currency(totals.paid)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] uppercase tracking-wide text-neutral-400">
                        Balance
                      </p>
                      <span
                        className={`mt-0.5 inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${balancePill.cls}`}
                      >
                        {balancePill.label} · {currency(Math.abs(balance))}
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 border-t border-neutral-100 pt-3 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
                    <IconAction
                      label="Quick PO"
                      onClick={() => setPoModal({ supplierId: supplier.id })}
                    >
                      <Zap className="h-4 w-4" />
                    </IconAction>
                    <IconAction
                      label="Record Payment"
                      onClick={() => setPaymentModal({ supplierId: supplier.id })}
                    >
                      <Wallet className="h-4 w-4" />
                    </IconAction>
                    <IconAction label="Edit" onClick={() => {}}>
                      <Pencil className="h-4 w-4" />
                    </IconAction>
                    <IconAction
                      label="Toggle Active"
                      onClick={() => toggleActive(supplier.id)}
                    >
                      <Power className="h-4 w-4" />
                    </IconAction>
                    <IconAction
                      label="Delete"
                      danger
                      onClick={() => deleteSupplier(supplier.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </IconAction>
                  </div>
                </div>

                {/* Expanded ledger panel */}
                {isExpanded && (
                  <div className="border-t border-neutral-200 bg-neutral-50 px-4 py-6">
                    <SupplierLedger
                      supplier={supplier}
                      purchaseOrders={purchaseOrders}
                      payments={payments}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </main>

      {poModal && (
        <NewPurchaseOrderModal
          suppliers={suppliers}
          initialSupplierId={poModal.supplierId}
          onClose={() => setPoModal(null)}
          onSave={createPO}
        />
      )}

      {paymentModal && (
        <RecordPaymentModal
          supplier={suppliers.find((s) => s.id === paymentModal.supplierId)!}
          purchaseOrders={purchaseOrders}
          payments={payments}
          onClose={() => setPaymentModal(null)}
          onSave={recordPayment}
        />
      )}
    </div>
  );
}

// ----------------------------- Subcomponents -----------------------------

function IconAction({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`rounded-md p-2 text-neutral-500 transition-colors hover:bg-neutral-100 ${
        danger ? 'hover:bg-rose-50 hover:text-rose-600' : 'hover:text-neutral-900'
      }`}
    >
      {children}
    </button>
  );
}

// ----------------------------- New Purchase Order Modal -----------------------------

interface DraftLine {
  key: string;
  name: string;
  qty: string;
  unit: string;
  rate: string;
}

const blankLine = (): DraftLine => ({
  key: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name: '',
  qty: '',
  unit: 'kg',
  rate: '',
});

function NewPurchaseOrderModal({
  suppliers,
  initialSupplierId,
  onClose,
  onSave,
}: {
  suppliers: Supplier[];
  initialSupplierId: string | null;
  onClose: () => void;
  onSave: (supplierId: string, lineItems: LineItem[]) => void;
}) {
  const [supplierId, setSupplierId] = useState<string>(
    initialSupplierId ?? suppliers[0]?.id ?? '',
  );
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]);

  const updateLine = (key: string, patch: Partial<DraftLine>) =>
    setLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    );

  const addLine = () => setLines((prev) => [...prev, blankLine()]);

  const removeLine = (key: string) =>
    setLines((prev) =>
      prev.length === 1 ? prev : prev.filter((l) => l.key !== key),
    );

  const orderTotal = useMemo(
    () =>
      lines.reduce(
        (sum, l) => sum + (Number(l.qty) || 0) * (Number(l.rate) || 0),
        0,
      ),
    [lines],
  );

  const validLines = useMemo(
    () =>
      lines
        .filter((l) => l.name.trim() && Number(l.qty) > 0 && Number(l.rate) > 0)
        .map<LineItem>((l) => ({
          name: l.name.trim(),
          qty: Number(l.qty),
          unit: l.unit.trim() || 'unit',
          rate: Number(l.rate),
        })),
    [lines],
  );

  const canSave = supplierId !== '' && validLines.length > 0;

  const handleSave = () => {
    if (!canSave) return;
    onSave(supplierId, validLines);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-neutral-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="po-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal header */}
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
          <div>
            <h2 id="po-modal-title" className="text-base font-semibold">
              New Purchase Order
            </h2>
            <p className="text-xs text-neutral-500">
              Saved as a draft with today&apos;s date
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-2 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {/* Supplier */}
          <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-neutral-500">
            Supplier
          </label>
          <select
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className="mb-5 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          {/* Line items */}
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-neutral-500">
              Line Items
            </span>
          </div>

          {/* Column headers */}
          <div className="mb-1 hidden grid-cols-[1fr_72px_72px_88px_88px_32px] gap-2 px-1 text-[11px] uppercase tracking-wide text-neutral-400 sm:grid">
            <span>Item</span>
            <span className="text-right">Qty</span>
            <span>Unit</span>
            <span className="text-right">Rate</span>
            <span className="text-right">Amount</span>
            <span />
          </div>

          <div className="flex flex-col gap-2">
            {lines.map((line) => {
              const amount =
                (Number(line.qty) || 0) * (Number(line.rate) || 0);
              return (
                <div
                  key={line.key}
                  className="grid grid-cols-2 gap-2 rounded-lg border border-neutral-200 p-2 sm:grid-cols-[1fr_72px_72px_88px_88px_32px] sm:border-0 sm:p-0"
                >
                  <input
                    type="text"
                    value={line.name}
                    onChange={(e) =>
                      updateLine(line.key, { name: e.target.value })
                    }
                    placeholder="Item name"
                    className="col-span-2 rounded-md border border-neutral-200 px-2.5 py-2 text-sm outline-none focus:border-neutral-400 sm:col-span-1"
                  />
                  <input
                    type="number"
                    min="0"
                    value={line.qty}
                    onChange={(e) =>
                      updateLine(line.key, { qty: e.target.value })
                    }
                    placeholder="Qty"
                    className="rounded-md border border-neutral-200 px-2.5 py-2 text-right text-sm tabular-nums outline-none focus:border-neutral-400"
                  />
                  <input
                    type="text"
                    value={line.unit}
                    onChange={(e) =>
                      updateLine(line.key, { unit: e.target.value })
                    }
                    placeholder="Unit"
                    className="rounded-md border border-neutral-200 px-2.5 py-2 text-sm outline-none focus:border-neutral-400"
                  />
                  <input
                    type="number"
                    min="0"
                    value={line.rate}
                    onChange={(e) =>
                      updateLine(line.key, { rate: e.target.value })
                    }
                    placeholder="Rate"
                    className="rounded-md border border-neutral-200 px-2.5 py-2 text-right text-sm tabular-nums outline-none focus:border-neutral-400"
                  />
                  <div className="flex items-center justify-end px-1 text-sm font-medium tabular-nums text-neutral-700">
                    {amount > 0 ? currency(amount) : '—'}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeLine(line.key)}
                    aria-label="Remove line item"
                    disabled={lines.length === 1}
                    className="flex items-center justify-center rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={addLine}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-600 transition-colors hover:border-neutral-400 hover:bg-neutral-50"
          >
            <Plus className="h-4 w-4" />
            Add line item
          </button>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-4 border-t border-neutral-200 px-5 py-4">
          <div className="text-sm">
            <span className="text-neutral-500">Order total</span>
            <span className="ml-2 text-base font-semibold tabular-nums">
              {currency(orderTotal)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3.5 py-2 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSave}
              className="rounded-lg bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Save as Draft
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ----------------------------- Record Payment Modal -----------------------------

const PAYMENT_METHODS: PaymentMethod[] = [
  'Bank Transfer',
  'Cash',
  'Cheque',
  'Online',
];

function RecordPaymentModal({
  supplier,
  purchaseOrders,
  payments,
  onClose,
  onSave,
}: {
  supplier: Supplier;
  purchaseOrders: PurchaseOrder[];
  payments: Payment[];
  onClose: () => void;
  onSave: (
    supplierId: string,
    amount: number,
    method: PaymentMethod,
    allocations: Allocation[],
  ) => void;
}) {
  // Open POs for this supplier (exclude cancelled) with outstanding balance.
  const openPOs = useMemo(() => {
    const allocatedByPo: Record<string, number> = {};
    for (const p of payments) {
      if (p.supplierId !== supplier.id) continue;
      for (const a of p.allocations) {
        allocatedByPo[a.poId] = (allocatedByPo[a.poId] ?? 0) + a.amount;
      }
    }
    return purchaseOrders
      .filter((po) => po.supplierId === supplier.id && po.status !== 'Cancelled')
      .map((po) => {
        const total = poTotal(po);
        const paid = allocatedByPo[po.id] ?? 0;
        return { po, total, paid, outstanding: Math.max(total - paid, 0) };
      })
      .filter((row) => row.outstanding > 0)
      .sort((a, b) => a.po.date.localeCompare(b.po.date)); // oldest first
  }, [purchaseOrders, payments, supplier.id]);

  const [amountInput, setAmountInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('Bank Transfer');
  // Allocation amounts keyed by PO id, stored as strings for editable inputs.
  const [allocInputs, setAllocInputs] = useState<Record<string, string>>({});

  const amount = Number(amountInput) || 0;

  const allocatedTotal = useMemo(
    () =>
      openPOs.reduce((sum, row) => sum + (Number(allocInputs[row.po.id]) || 0), 0),
    [openPOs, allocInputs],
  );

  const remaining = amount - allocatedTotal;

  const setAlloc = (poId: string, value: string) =>
    setAllocInputs((prev) => ({ ...prev, [poId]: value }));

  const autoAllocate = () => {
    let left = amount;
    const next: Record<string, string> = {};
    for (const row of openPOs) {
      if (left <= 0) {
        next[row.po.id] = '';
        continue;
      }
      const applied = Math.min(left, row.outstanding);
      next[row.po.id] = applied > 0 ? String(applied) : '';
      left -= applied;
    }
    setAllocInputs(next);
  };

  const allocations: Allocation[] = openPOs
    .map((row) => ({ poId: row.po.id, amount: Number(allocInputs[row.po.id]) || 0 }))
    .filter((a) => a.amount > 0);

  // Save only when a positive amount is fully allocated (exact match).
  const canSave =
    amount > 0 &&
    Math.abs(remaining) < 0.01 &&
    allocations.length > 0 &&
    // no single allocation may exceed its PO's outstanding
    openPOs.every(
      (row) => (Number(allocInputs[row.po.id]) || 0) <= row.outstanding + 0.01,
    );

  const handleSave = () => {
    if (!canSave) return;
    onSave(supplier.id, amount, method, allocations);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-neutral-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pay-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
          <div>
            <h2 id="pay-modal-title" className="text-base font-semibold">
              Record Payment
            </h2>
            <p className="text-xs text-neutral-500">{supplier.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-2 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {/* Amount + method */}
          <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-neutral-500">
                Amount
              </label>
              <input
                type="number"
                min="0"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-neutral-200 px-3 py-2.5 text-sm tabular-nums outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-neutral-500">
                Method
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Allocation section */}
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-neutral-500">
              Allocate to Purchase Orders
            </span>
            <button
              type="button"
              onClick={autoAllocate}
              disabled={amount <= 0 || openPOs.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 px-2.5 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Zap className="h-3.5 w-3.5" />
              Auto-allocate (oldest first)
            </button>
          </div>

          {openPOs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center text-sm text-neutral-500">
              No open purchase orders to allocate against.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {openPOs.map((row) => {
                const val = Number(allocInputs[row.po.id]) || 0;
                const over = val > row.outstanding + 0.01;
                return (
                  <div
                    key={row.po.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-neutral-800">
                        {row.po.poNumber}
                      </p>
                      <p className="text-xs text-neutral-500">
                        {row.po.date} · Outstanding{' '}
                        <span className="tabular-nums">
                          {currency(row.outstanding)}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-neutral-400">Rs</span>
                      <input
                        type="number"
                        min="0"
                        value={allocInputs[row.po.id] ?? ''}
                        onChange={(e) => setAlloc(row.po.id, e.target.value)}
                        placeholder="0"
                        className={`w-28 rounded-md border px-2.5 py-1.5 text-right text-sm tabular-nums outline-none focus:ring-2 ${
                          over
                            ? 'border-rose-300 focus:border-rose-400 focus:ring-rose-100'
                            : 'border-neutral-200 focus:border-neutral-400 focus:ring-neutral-200'
                        }`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-4 border-t border-neutral-200 px-5 py-4">
          <div className="text-sm">
            {Math.abs(remaining) < 0.01 && amount > 0 ? (
              <span className="font-medium text-emerald-600">
                Fully allocated
              </span>
            ) : (
              <span
                className={
                  remaining < 0 ? 'font-medium text-rose-600' : 'text-neutral-500'
                }
              >
                <span className="tabular-nums">{currency(Math.abs(remaining))}</span>{' '}
                {remaining < 0 ? 'over-allocated' : 'remaining to allocate'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3.5 py-2 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSave}
              className="rounded-lg bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Save Payment
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ----------------------------- Running Account Ledger -----------------------------

type LedgerEntry =
  | { kind: 'po'; date: string; po: PurchaseOrder; amount: number }
  | { kind: 'payment'; date: string; payment: Payment; amount: number };

function SupplierLedger({
  supplier,
  purchaseOrders,
  payments,
}: {
  supplier: Supplier;
  purchaseOrders: PurchaseOrder[];
  payments: Payment[];
}) {
  const supplierPOs = useMemo(
    () =>
      purchaseOrders.filter(
        (po) => po.supplierId === supplier.id && po.status !== 'Cancelled',
      ),
    [purchaseOrders, supplier.id],
  );

  const supplierPayments = useMemo(
    () => payments.filter((p) => p.supplierId === supplier.id),
    [payments, supplier.id],
  );

  // Sum of all allocations applied to a given PO (across every payment).
  const allocatedByPo = useMemo(() => {
    const map: Record<string, number> = {};
    for (const pay of supplierPayments) {
      for (const alloc of pay.allocations) {
        map[alloc.poId] = (map[alloc.poId] ?? 0) + alloc.amount;
      }
    }
    return map;
  }, [supplierPayments]);

  // Merge POs + payments into one chronological array, running balance as we go.
  const rows = useMemo(() => {
    const merged: LedgerEntry[] = [
      ...supplierPOs.map((po) => ({
        kind: 'po' as const,
        date: po.date,
        po,
        amount: poTotal(po),
      })),
      ...supplierPayments.map((payment) => ({
        kind: 'payment' as const,
        date: payment.date,
        payment,
        amount: payment.amount,
      })),
    ].sort((a, b) => {
      const d = a.date.localeCompare(b.date);
      if (d !== 0) return d;
      // POs before payments on the same date so a same-day settlement reads naturally.
      return a.kind === b.kind ? 0 : a.kind === 'po' ? -1 : 1;
    });

    let balance = 0;
    return merged.map((entry) => {
      if (entry.kind === 'po') balance += entry.amount;
      else balance -= entry.amount;
      return { entry, balance };
    });
  }, [supplierPOs, supplierPayments]);

  const totalPurchase = useMemo(
    () => supplierPOs.reduce((sum, po) => sum + poTotal(po), 0),
    [supplierPOs],
  );
  const totalPayment = useMemo(
    () => supplierPayments.reduce((sum, p) => sum + p.amount, 0),
    [supplierPayments],
  );
  const finalBalance = totalPurchase - totalPayment;

  const overallPill =
    finalBalance > 0
      ? { label: 'Due', cls: 'bg-rose-50 text-rose-700 ring-rose-600/20' }
      : finalBalance < 0
        ? {
            label: 'Advance',
            cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
          }
        : {
            label: 'Settled',
            cls: 'bg-neutral-100 text-neutral-600 ring-neutral-500/20',
          };

  // Credit exposure (outstanding balance vs credit limit).
  const exposure = supplier.creditLimit > 0 ? finalBalance / supplier.creditLimit : 0;
  const exposurePct = Math.min(Math.max(exposure, 0), 1) * 100;
  const overLimit = finalBalance > supplier.creditLimit;

  // Receipt drawer target (a PO or a payment row).
  const [receipt, setReceipt] = useState<
    | { kind: 'po'; po: PurchaseOrder }
    | { kind: 'payment'; payment: Payment }
    | null
  >(null);

  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
      {/* Ledger header */}
      <div className="flex flex-col gap-3 border-b border-neutral-200 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold">Running Account</h3>
          <p className="text-xs text-neutral-500">
            {supplierPOs.length} purchase order
            {supplierPOs.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-700">
            Purchased
            <span className="tabular-nums">{currency(totalPurchase)}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
            Paid
            <span className="tabular-nums">{currency(totalPayment)}</span>
          </span>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${overallPill.cls}`}
          >
            {overallPill.label} · {currency(Math.abs(finalBalance))}
          </span>
        </div>
      </div>

      {/* Credit exposure bar */}
      {supplier.creditLimit > 0 && (
        <div className="border-b border-neutral-200 px-4 py-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="text-neutral-500">Credit exposure</span>
            <span
              className={`tabular-nums ${overLimit ? 'font-semibold text-rose-600' : 'text-neutral-600'}`}
            >
              {currency(Math.max(finalBalance, 0))} / {currency(supplier.creditLimit)}
              {overLimit && ' · over limit'}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
            <div
              className={`h-full rounded-full transition-all ${overLimit ? 'bg-rose-500' : 'bg-neutral-900'}`}
              style={{ width: `${overLimit ? 100 : exposurePct}%` }}
            />
          </div>
        </div>
      )}

      {/* Ledger table */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wide text-neutral-400">
              <th className="px-4 py-2.5 font-medium">Date</th>
              <th className="px-4 py-2.5 font-medium">Details</th>
              <th className="px-4 py-2.5 text-right font-medium">Purchase</th>
              <th className="px-4 py-2.5 text-right font-medium">Payment</th>
              <th className="px-4 py-2.5 font-medium">Settlement</th>
              <th className="px-4 py-2.5 font-medium">Aging</th>
              <th className="px-4 py-2.5 text-right font-medium">Balance</th>
              <th className="px-4 py-2.5 font-medium">Receipt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={8}
                  className="px-4 py-8 text-center text-sm text-neutral-500"
                >
                  No transactions yet.
                </td>
              </tr>
            )}

            {rows.map(({ entry, balance }) => {
              if (entry.kind === 'po') {
                const total = entry.amount;
                const allocated = allocatedByPo[entry.po.id] ?? 0;
                const settled = allocated >= total;
                const itemCount = entry.po.lineItems.length;
                let settlement: { label: string; cls: string };
                if (settled) {
                  settlement = {
                    label: 'PAID',
                    cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
                  };
                } else if (allocated > 0) {
                  settlement = {
                    label: `PARTIAL — ${currency(allocated)} paid`,
                    cls: 'bg-amber-50 text-amber-700 ring-amber-600/20',
                  };
                } else {
                  settlement = {
                    label: 'UNPAID',
                    cls: 'bg-neutral-100 text-neutral-500 ring-neutral-400/20',
                  };
                }

                const aging = agingFor(entry.po, supplier.paymentTerms, settled);

                return (
                  <tr key={entry.po.id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                      {entry.date}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-2">
                        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" />
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-medium text-neutral-800">
                              {entry.po.poNumber}
                            </p>
                            <span className="inline-flex items-center rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600">
                              {itemCount} item{itemCount === 1 ? '' : 's'}
                            </span>
                            <span className="inline-flex items-center rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                              1 PO
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-neutral-500">
                            {entry.po.lineItems
                              .map((li) => `${li.name} (${li.qty}${li.unit})`)
                              .join(', ')}
                          </p>
                          <span className="mt-1 inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-500 ring-1 ring-inset ring-neutral-200">
                            {entry.po.status}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-neutral-800">
                      {currency(total)}
                    </td>
                    <td className="px-4 py-3 text-right text-neutral-300">—</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${settlement.cls}`}
                      >
                        {settlement.label}
                      </span>
                      {/* Real-time debt: how much of this bill is still owed. Recomputed
                          from allocations, so it drops as payments are recorded. */}
                      {!settled && (
                        <p className="mt-1 text-[11px] font-semibold tabular-nums text-rose-600">
                          {currency(Math.max(total - allocated, 0))} left to pay
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${aging.cls}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${aging.dot}`} />
                        {aging.label}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
                      {currency(balance)}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setReceipt({ kind: 'po', po: entry.po })}
                        className="inline-flex items-center gap-1 rounded-md border border-neutral-200 px-2 py-1 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
                      >
                        <Receipt className="h-3.5 w-3.5" />
                        View
                      </button>
                    </td>
                  </tr>
                );
              }

              // Payment row
              return (
                <tr key={entry.payment.id} className="align-top bg-emerald-50/30">
                  <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                    {entry.date}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-start gap-2">
                      <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-medium text-neutral-800">
                            {entry.payment.txnNumber}
                          </p>
                          <span className="inline-flex items-center rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                            {entry.payment.allocations.length} PO
                            {entry.payment.allocations.length === 1 ? '' : 's'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-neutral-500">
                          {entry.payment.method}
                        </p>
                        {/* After this payment, how much debt remains with the supplier.
                            `balance` is the running account balance at this row: > 0 means
                            still owed, <= 0 means the account is fully cleared. */}
                        {balance > 0.01 ? (
                          <p className="mt-1 text-[11px] font-semibold tabular-nums text-rose-600">
                            {currency(balance)} left to pay
                          </p>
                        ) : (
                          <p className="mt-1 text-[11px] font-semibold text-emerald-600">
                            Fully paid
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right text-neutral-300">—</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-emerald-700">
                    {currency(entry.amount)}
                  </td>
                  <td className="px-4 py-3 text-neutral-300">—</td>
                  <td className="px-4 py-3 text-neutral-300">—</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
                    {currency(balance)}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() =>
                        setReceipt({ kind: 'payment', payment: entry.payment })
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-neutral-200 px-2 py-1 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      View
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-neutral-300 bg-neutral-50 font-semibold">
              <td className="px-4 py-3" colSpan={2}>
                BALANCE DUE
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                {currency(totalPurchase)}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-emerald-700">
                {currency(totalPayment)}
              </td>
              <td className="px-4 py-3" />
              <td className="px-4 py-3" />
              <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                {currency(finalBalance)}
              </td>
              <td className="px-4 py-3" />
            </tr>
          </tfoot>
        </table>
      </div>

      {receipt && (
        <ReceiptModal
          supplier={supplier}
          target={receipt}
          purchaseOrders={purchaseOrders}
          payments={payments}
          onClose={() => setReceipt(null)}
        />
      )}
    </div>
  );
}

// ----------------------------- Receipt Modal -----------------------------

function ReceiptRow({
  label,
  value,
  strong,
}: {
  label: string;
  value: React.ReactNode;
  strong?: boolean;
}) {
  return (
    <div className="flex items-center justify-between py-1 text-sm">
      <span className="text-neutral-500">{label}</span>
      <span
        className={
          strong ? 'font-semibold text-neutral-900' : 'text-neutral-700'
        }
      >
        {value}
      </span>
    </div>
  );
}

function ReceiptModal({
  supplier,
  target,
  purchaseOrders,
  payments,
  onClose,
}: {
  supplier: Supplier;
  target:
    | { kind: 'po'; po: PurchaseOrder }
    | { kind: 'payment'; payment: Payment };
  purchaseOrders: PurchaseOrder[];
  payments: Payment[];
  onClose: () => void;
}) {
  const isPO = target.kind === 'po';

  // For a PO: which payments (and amounts) were applied to it.
  const poSettlements = useMemo(() => {
    if (target.kind !== 'po') return [];
    const out: { txnNumber: string; date: string; amount: number }[] = [];
    for (const p of payments) {
      for (const a of p.allocations) {
        if (a.poId === target.po.id) {
          out.push({ txnNumber: p.txnNumber, date: p.date, amount: a.amount });
        }
      }
    }
    return out;
  }, [target, payments]);

  const title = isPO ? 'Purchase Order Receipt' : 'Payment Receipt';
  const ref = isPO ? target.po.poNumber : target.payment.txnNumber;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-neutral-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-full ${
                isPO ? 'bg-neutral-100 text-neutral-600' : 'bg-emerald-50 text-emerald-600'
              }`}
            >
              {isPO ? (
                <FileText className="h-4 w-4" />
              ) : (
                <Wallet className="h-4 w-4" />
              )}
            </span>
            <div>
              <h2 id="receipt-title" className="text-sm font-semibold">
                {title}
              </h2>
              <p className="text-xs text-neutral-500">{ref}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-2 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="mb-3 rounded-lg bg-neutral-50 px-3 py-2">
            <ReceiptRow label="Supplier" value={supplier.name} />
            <ReceiptRow label="Terms" value={supplier.paymentTerms} />
          </div>

          {target.kind === 'po' ? (
            <PoReceiptBody po={target.po} settlements={poSettlements} />
          ) : (
            <PaymentReceiptBody
              payment={target.payment}
              purchaseOrders={purchaseOrders}
            />
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-neutral-200 px-5 py-3.5 text-center text-[11px] uppercase tracking-wide text-neutral-400">
          Computer-generated receipt · No signature required
        </div>
      </div>
    </div>
  );
}

function PoReceiptBody({
  po,
  settlements,
}: {
  po: PurchaseOrder;
  settlements: { txnNumber: string; date: string; amount: number }[];
}) {
  const total = poTotal(po);
  const paid = settlements.reduce((s, x) => s + x.amount, 0);
  const outstanding = Math.max(total - paid, 0);

  return (
    <>
      <ReceiptRow label="Date" value={po.date} />
      <ReceiptRow label="Status" value={po.status} />

      <div className="my-3 border-t border-dashed border-neutral-200" />

      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-400">
        Line Items
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-neutral-400">
            <th className="pb-1 font-medium">Item</th>
            <th className="pb-1 text-right font-medium">Qty</th>
            <th className="pb-1 text-right font-medium">Rate</th>
            <th className="pb-1 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {po.lineItems.map((li, i) => (
            <tr key={`${li.name}-${i}`}>
              <td className="py-1.5 text-neutral-700">{li.name}</td>
              <td className="py-1.5 text-right tabular-nums text-neutral-500">
                {li.qty}
                {li.unit}
              </td>
              <td className="py-1.5 text-right tabular-nums text-neutral-500">
                {currency(li.rate)}
              </td>
              <td className="py-1.5 text-right tabular-nums text-neutral-700">
                {currency(li.qty * li.rate)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="my-3 border-t border-dashed border-neutral-200" />

      <ReceiptRow label="Order total" value={currency(total)} strong />
      <ReceiptRow label="Paid" value={currency(paid)} />
      <ReceiptRow label="Outstanding" value={currency(outstanding)} strong />

      {settlements.length > 0 && (
        <>
          <div className="my-3 border-t border-dashed border-neutral-200" />
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-400">
            Settled By
          </p>
          {settlements.map((s, i) => (
            <ReceiptRow
              key={`${s.txnNumber}-${i}`}
              label={`${s.txnNumber} · ${s.date}`}
              value={currency(s.amount)}
            />
          ))}
        </>
      )}
    </>
  );
}

function PaymentReceiptBody({
  payment,
  purchaseOrders,
}: {
  payment: Payment;
  purchaseOrders: PurchaseOrder[];
}) {
  const poById = useMemo(() => {
    const map: Record<string, PurchaseOrder> = {};
    for (const po of purchaseOrders) map[po.id] = po;
    return map;
  }, [purchaseOrders]);

  return (
    <>
      <ReceiptRow label="Date" value={payment.date} />
      <ReceiptRow label="Method" value={payment.method} />
      <ReceiptRow label="Amount" value={currency(payment.amount)} strong />

      <div className="my-3 border-t border-dashed border-neutral-200" />

      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-400">
        Allocated To
      </p>
      {payment.allocations.map((a, i) => (
        <ReceiptRow
          key={`${a.poId}-${i}`}
          label={poById[a.poId]?.poNumber ?? a.poId}
          value={currency(a.amount)}
        />
      ))}
    </>
  );
}
