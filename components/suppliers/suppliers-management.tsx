'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { getCurrency } from '@/lib/pos-store';
import {
  Plus,
  Search,
  Truck,
  Wallet,
  CalendarClock,
  AlertTriangle,
  ShoppingCart,
  ArrowLeft,
  Phone,
  MapPin,
  Mail,
  FileText,
  Printer,
  X,
  Trash2,
  Receipt as ReceiptIcon,
  Package,
  ClipboardList,
} from 'lucide-react';

/* -------------------------------------------------------------------------- */
/* Supplier Management Screen — Restaurant Management System                   */
/*                                                                             */
/* A self-contained back-office screen that tracks supplier orders, payments   */
/* and outstanding balances. Everything runs on local component state so the   */
/* whole flow (add supplier → add order → record payment → export statement)   */
/* is fully interactive.                                                       */
/*                                                                             */
/* Core rule:  Balance = Total Ordered − Total Paid                            */
/* Every order and payment is a row in the supplier's running ledger.          */
/* -------------------------------------------------------------------------- */

// ------------------------------ Types ------------------------------

type Category = 'Vegetables' | 'Meat' | 'Dairy' | 'Beverages' | 'Bakery' | 'Dry Goods';
type PaymentMethod = 'Cash' | 'Bank' | 'Card';
type BalanceStatus = 'Paid' | 'Partial' | 'Unpaid';

interface OrderItem {
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
}

interface Order {
  id: string;
  invoiceNo: string;
  date: string; // ISO yyyy-mm-dd
  items: OrderItem[];
  amountPaid: number; // paid at time of order entry
  method: PaymentMethod;
  notes?: string;
  receiptName?: string;
}

interface Payment {
  id: string;
  date: string;
  amount: number;
  method: PaymentMethod;
  notes?: string;
  invoiceNo?: string; // optional order this payment is applied to
}

interface Supplier {
  id: string;
  name: string;
  category: Category;
  phone: string;
  email: string;
  address: string;
  openingBalance: number;
  orders: Order[];
  payments: Payment[];
}

// ------------------------------ Constants ------------------------------

const CATEGORIES: Category[] = ['Vegetables', 'Meat', 'Dairy', 'Beverages', 'Bakery', 'Dry Goods'];
const METHODS: PaymentMethod[] = ['Cash', 'Bank', 'Card'];
const OVERDUE_DAYS = 30; // alert threshold

const TODAY = new Date('2026-08-13');

// ------------------------------ Helpers ------------------------------

const money = (n: number) =>
  getCurrency().symbol + ' ' + new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 }).format(Math.round(n));

const orderTotal = (o: Order) => o.items.reduce((s, it) => s + it.qty * it.unitPrice, 0);

const daysBetween = (from: string, to: Date) =>
  Math.floor((to.getTime() - new Date(from).getTime()) / 86_400_000);

function computeTotals(s: Supplier) {
  const ordered = s.orders.reduce((sum, o) => sum + orderTotal(o), 0);
  const paidOnOrders = s.orders.reduce((sum, o) => sum + o.amountPaid, 0);
  const standalonePaid = s.payments.reduce((sum, p) => sum + p.amount, 0);
  const totalOrdered = ordered + Math.max(s.openingBalance, 0);
  const totalPaid = paidOnOrders + standalonePaid;
  const balance = totalOrdered - totalPaid;
  return { totalOrdered, totalPaid, balance, orderCount: s.orders.length };
}

function statusOf(s: Supplier): BalanceStatus {
  const { totalOrdered, totalPaid, balance } = computeTotals(s);
  if (balance <= 0 && totalOrdered > 0) return 'Paid';
  if (totalPaid > 0 && balance > 0) return 'Partial';
  return 'Unpaid';
}

function lastOrderDate(s: Supplier): string | null {
  if (!s.orders.length) return null;
  return s.orders.map((o) => o.date).sort().at(-1) ?? null;
}

function isOverdue(s: Supplier): boolean {
  const { balance } = computeTotals(s);
  if (balance <= 0) return false;
  const last = lastOrderDate(s);
  if (!last) return false;
  return daysBetween(last, TODAY) > OVERDUE_DAYS;
}

const statusStyles: Record<BalanceStatus, string> = {
  Paid: 'bg-emerald-100 text-emerald-700 ring-emerald-600/20',
  Partial: 'bg-amber-100 text-amber-700 ring-amber-600/20',
  Unpaid: 'bg-rose-100 text-rose-700 ring-rose-600/20',
};

const balanceColor: Record<BalanceStatus, string> = {
  Paid: 'text-emerald-600',
  Partial: 'text-amber-600',
  Unpaid: 'text-rose-600',
};

const categoryStyles: Record<Category, string> = {
  Vegetables: 'bg-green-50 text-green-700 ring-green-600/20',
  Meat: 'bg-red-50 text-red-700 ring-red-600/20',
  Dairy: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  Beverages: 'bg-purple-50 text-purple-700 ring-purple-600/20',
  Bakery: 'bg-orange-50 text-orange-700 ring-orange-600/20',
  'Dry Goods': 'bg-neutral-100 text-neutral-600 ring-neutral-500/20',
};

// ------------------------------ Seed Data ------------------------------

const SEED: Supplier[] = [
  {
    id: 'sup-1',
    name: 'Fresh Valley Farms',
    category: 'Vegetables',
    phone: '+92 300 1234567',
    email: 'orders@freshvalley.pk',
    address: 'Sabzi Mandi, Lahore',
    openingBalance: 0,
    orders: [
      {
        id: 'o-1',
        invoiceNo: 'INV-2026-101',
        date: '2026-08-02',
        items: [
          { name: 'Tomatoes', qty: 120, unit: 'kg', unitPrice: 80 },
          { name: 'Onions', qty: 100, unit: 'kg', unitPrice: 60 },
        ],
        amountPaid: 10000,
        method: 'Bank',
        notes: 'Weekly vegetable supply',
        receiptName: 'inv-101.pdf',
      },
      {
        id: 'o-2',
        invoiceNo: 'INV-2026-108',
        date: '2026-08-10',
        items: [{ name: 'Potatoes', qty: 200, unit: 'kg', unitPrice: 50 }],
        amountPaid: 6000,
        method: 'Cash',
      },
    ],
    payments: [{ id: 'p-1', date: '2026-08-11', amount: 4400, method: 'Bank', invoiceNo: 'INV-2026-101' }],
  },
  {
    id: 'sup-2',
    name: 'Al-Madina Meat Co.',
    category: 'Meat',
    phone: '+92 321 9876543',
    email: 'sales@almadinameat.pk',
    address: 'Township, Lahore',
    openingBalance: 25000,
    orders: [
      {
        id: 'o-3',
        invoiceNo: 'INV-2026-090',
        date: '2026-06-28',
        items: [
          { name: 'Chicken', qty: 80, unit: 'kg', unitPrice: 520 },
          { name: 'Beef', qty: 40, unit: 'kg', unitPrice: 900 },
        ],
        amountPaid: 0,
        method: 'Bank',
        notes: 'Overdue — follow up required',
      },
    ],
    payments: [],
  },
  {
    id: 'sup-3',
    name: 'Metro Dairy Traders',
    category: 'Dairy',
    phone: '+92 333 4567890',
    email: 'accounts@metrodairy.pk',
    address: 'Model Town, Lahore',
    openingBalance: 0,
    orders: [
      {
        id: 'o-4',
        invoiceNo: 'INV-2026-105',
        date: '2026-08-09',
        items: [
          { name: 'Full Cream Milk', qty: 300, unit: 'ltr', unitPrice: 210 },
          { name: 'Butter', qty: 30, unit: 'kg', unitPrice: 1100 },
        ],
        amountPaid: 96000,
        method: 'Bank',
        receiptName: 'inv-105.pdf',
      },
    ],
    payments: [],
  },
  {
    id: 'sup-4',
    name: 'CoolSip Beverages',
    category: 'Beverages',
    phone: '+92 302 1122334',
    email: 'hello@coolsip.pk',
    address: 'Gulberg, Lahore',
    openingBalance: 0,
    orders: [],
    payments: [],
  },
];

// ------------------------------ Root ------------------------------

export default function SuppliersManagement() {
  const [suppliers, setSuppliers] = useState<Supplier[]>(SEED);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | Category>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | BalanceStatus>('all');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [supplierForm, setSupplierForm] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const notify = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 2600);
  };

  const detail = detailId ? suppliers.find((s) => s.id === detailId) ?? null : null;

  // ----- dashboard aggregates -----
  const totalPayable = suppliers.reduce((sum, s) => sum + Math.max(computeTotals(s).balance, 0), 0);
  const paidThisMonth = suppliers.reduce((sum, s) => {
    const inMonth = (d: string) => d.slice(0, 7) === '2026-08';
    const fromOrders = s.orders.filter((o) => inMonth(o.date)).reduce((x, o) => x + o.amountPaid, 0);
    const fromPayments = s.payments.filter((p) => inMonth(p.date)).reduce((x, p) => x + p.amount, 0);
    return sum + fromOrders + fromPayments;
  }, 0);
  const overdueSuppliers = suppliers.filter(isOverdue);
  const recentOrders = suppliers
    .flatMap((s) => s.orders.map((o) => ({ supplier: s.name, order: o })))
    .sort((a, b) => b.order.date.localeCompare(a.order.date))
    .slice(0, 5);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return suppliers.filter((s) => {
      const matchQ =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q);
      const matchCat = categoryFilter === 'all' || s.category === categoryFilter;
      const matchStatus = statusFilter === 'all' || statusOf(s) === statusFilter;
      return matchQ && matchCat && matchStatus;
    });
  }, [suppliers, query, categoryFilter, statusFilter]);

  // ----- mutations -----
  const addSupplier = (data: Omit<Supplier, 'id' | 'orders' | 'payments'>) => {
    setSuppliers((prev) => [
      ...prev,
      { ...data, id: `sup-${Date.now()}`, orders: [], payments: [] },
    ]);
    setSupplierForm(false);
    notify(`Supplier "${data.name}" added`);
  };

  const addOrder = (supplierId: string, order: Omit<Order, 'id'>) => {
    setSuppliers((prev) =>
      prev.map((s) =>
        s.id === supplierId ? { ...s, orders: [...s.orders, { ...order, id: `o-${Date.now()}` }] } : s,
      ),
    );
    notify('Order recorded');
  };

  const recordPayment = (supplierId: string, payment: Omit<Payment, 'id'>) => {
    setSuppliers((prev) =>
      prev.map((s) =>
        s.id === supplierId ? { ...s, payments: [...s.payments, { ...payment, id: `p-${Date.now()}` }] } : s,
      ),
    );
    notify('Payment recorded — balance updated');
  };

  if (detail) {
    return (
      <SupplierDetail
        supplier={detail}
        onBack={() => setDetailId(null)}
        onAddOrder={(o) => addOrder(detail.id, o)}
        onRecordPayment={(p) => recordPayment(detail.id, p)}
        toast={toast}
      />
    );
  }

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <Toast message={toast} />

      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-900 text-white">
              <Truck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-balance">Suppliers</h1>
              <p className="text-sm text-neutral-500">Orders, payments &amp; outstanding balances</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSupplierForm(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-700"
          >
            <Plus className="h-4 w-4" />
            Add New Supplier
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {/* Overdue alert */}
        {overdueSuppliers.length > 0 && (
          <div className="mb-5 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              <span className="font-semibold">{overdueSuppliers.length} supplier{overdueSuppliers.length === 1 ? '' : 's'}</span>{' '}
              {overdueSuppliers.length === 1 ? 'has' : 'have'} a balance overdue beyond {OVERDUE_DAYS} days:{' '}
              {overdueSuppliers.map((s) => s.name).join(', ')}.
            </p>
          </div>
        )}

        {/* Dashboard summary */}
        <section className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard
            label="Total Payable"
            value={money(totalPayable)}
            hint="To all suppliers"
            icon={Wallet}
            tone="rose"
          />
          <SummaryCard
            label="Paid This Month"
            value={money(paidThisMonth)}
            hint="August 2026"
            icon={CalendarClock}
            tone="emerald"
          />
          <SummaryCard
            label="Overdue Suppliers"
            value={String(overdueSuppliers.length)}
            hint={`Beyond ${OVERDUE_DAYS} days`}
            icon={AlertTriangle}
            tone="amber"
          />
          <RecentOrdersCard recent={recentOrders} />
        </section>

        {/* Toolbar */}
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, phone or category..."
              className="w-full rounded-lg border border-neutral-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | Category)}
            className="rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-neutral-400"
          >
            <option value="all">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | BalanceStatus)}
            className="rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-neutral-400"
          >
            <option value="all">All statuses</option>
            <option value="Paid">Paid</option>
            <option value="Partial">Partially Paid</option>
            <option value="Unpaid">Unpaid</option>
          </select>
        </div>

        {/* Suppliers table */}
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-12 text-center text-neutral-500">
              <Truck className="h-8 w-8 text-neutral-300" />
              <p className="text-sm">No suppliers match your filters.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] font-semibold uppercase tracking-widest text-neutral-500">
                    <th className="px-4 py-3">Supplier</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Contact</th>
                    <th className="px-4 py-3 text-right">Ordered</th>
                    <th className="px-4 py-3 text-right">Paid</th>
                    <th className="px-4 py-3 text-right">Balance</th>
                    <th className="px-4 py-3">Last Order</th>
                    <th className="px-4 py-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((s) => {
                    const t = computeTotals(s);
                    const status = statusOf(s);
                    const last = lastOrderDate(s);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => setDetailId(s.id)}
                        className="cursor-pointer border-b border-neutral-100 transition-colors last:border-0 hover:bg-neutral-50"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-xs font-bold text-white">
                              {s.name.slice(0, 2).toUpperCase()}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-neutral-900">{s.name}</span>
                              {isOverdue(s) && (
                                <span title="Overdue">
                                  <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${categoryStyles[s.category]}`}>
                            {s.category}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-neutral-500">{s.phone}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-neutral-700">{money(t.totalOrdered)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-neutral-700">{money(t.totalPaid)}</td>
                        <td className={`whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums ${balanceColor[status]}`}>
                          {money(t.balance)}
                        </td>
                        <td className="px-4 py-3 text-neutral-500">{last ?? '—'}</td>
                        <td className="px-4 py-3 text-center">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusStyles[status]}`}>
                            {status === 'Partial' ? 'Partially Paid' : status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      {supplierForm && (
        <SupplierFormModal onClose={() => setSupplierForm(false)} onSave={addSupplier} />
      )}
    </div>
  );
}

// ------------------------------ Dashboard cards ------------------------------

function SummaryCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'rose' | 'emerald' | 'amber';
}) {
  const tones = {
    rose: 'bg-rose-50 text-rose-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
  };
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-widest text-neutral-500">{label}</p>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${tones[tone]}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-3 text-2xl font-bold tracking-tight tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-neutral-400">{hint}</p>
    </div>
  );
}

function RecentOrdersCard({ recent }: { recent: { supplier: string; order: Order }[] }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-widest text-neutral-500">Recent Orders</p>
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-neutral-100 text-neutral-600">
          <ClipboardList className="h-4 w-4" />
        </span>
      </div>
      <ul className="mt-3 flex flex-col gap-1.5">
        {recent.length === 0 && <li className="text-xs text-neutral-400">No orders yet</li>}
        {recent.map(({ supplier, order }) => (
          <li key={order.id} className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate text-neutral-600">{supplier}</span>
            <span className="shrink-0 font-semibold tabular-nums text-neutral-900">{money(orderTotal(order))}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------ Supplier detail ------------------------------

interface LedgerRow {
  date: string;
  type: 'Opening' | 'Order' | 'Payment';
  ref: string;
  debit: number; // increases balance (orders / opening)
  credit: number; // decreases balance (payments)
  running: number;
  order?: Order;
  method?: PaymentMethod;
}

function buildLedger(s: Supplier): LedgerRow[] {
  const rows: Omit<LedgerRow, 'running'>[] = [];
  if (s.openingBalance > 0) {
    rows.push({ date: '—', type: 'Opening', ref: 'Opening balance', debit: s.openingBalance, credit: 0 });
  }
  for (const o of s.orders) {
    rows.push({ date: o.date, type: 'Order', ref: o.invoiceNo, debit: orderTotal(o), credit: 0, order: o });
    if (o.amountPaid > 0) {
      rows.push({
        date: o.date,
        type: 'Payment',
        ref: `Paid on ${o.invoiceNo}`,
        debit: 0,
        credit: o.amountPaid,
        method: o.method,
      });
    }
  }
  for (const p of s.payments) {
    rows.push({
      date: p.date,
      type: 'Payment',
      ref: p.invoiceNo ? `Payment · ${p.invoiceNo}` : 'Payment',
      debit: 0,
      credit: p.amount,
      method: p.method,
    });
  }
  rows.sort((a, b) => (a.date === '—' ? -1 : b.date === '—' ? 1 : a.date.localeCompare(b.date)));
  let running = 0;
  return rows.map((r) => {
    running += r.debit - r.credit;
    return { ...r, running };
  });
}

function SupplierDetail({
  supplier,
  onBack,
  onAddOrder,
  onRecordPayment,
  toast,
}: {
  supplier: Supplier;
  onBack: () => void;
  onAddOrder: (o: Omit<Order, 'id'>) => void;
  onRecordPayment: (p: Omit<Payment, 'id'>) => void;
  toast: string | null;
}) {
  const [orderForm, setOrderForm] = useState(false);
  const [paymentForm, setPaymentForm] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);

  const t = computeTotals(supplier);
  const status = statusOf(supplier);
  const ledger = buildLedger(supplier);

  const exportPdf = () => {
    const node = printRef.current;
    if (!node) return;
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>Statement — ${supplier.name}</title>
      <style>
        body{font-family:Inter,system-ui,sans-serif;color:#171717;padding:32px;}
        h1{font-size:20px;margin:0 0 4px;}
        .muted{color:#737373;font-size:12px;margin:0 0 16px;}
        table{width:100%;border-collapse:collapse;font-size:12px;margin-top:12px;}
        th,td{border:1px solid #e5e5e5;padding:6px 8px;text-align:left;}
        th{background:#fafafa;text-transform:uppercase;font-size:10px;letter-spacing:.05em;}
        .r{text-align:right;}
        .totals{margin-top:16px;font-size:13px;}
      </style></head><body>${node.innerHTML}</body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <Toast message={toast} />

      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={onBack}
              className="rounded-lg border border-neutral-200 bg-white p-2 text-neutral-600 transition-colors hover:bg-neutral-50"
              aria-label="Back to suppliers"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-lg font-semibold tracking-tight">{supplier.name}</h1>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${categoryStyles[supplier.category]}`}>
                  {supplier.category}
                </span>
              </div>
              <p className="truncate text-sm text-neutral-500">Supplier profile &amp; ledger</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={exportPdf}
              className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50"
            >
              <Printer className="h-4 w-4" />
              Export PDF
            </button>
            <button
              onClick={() => setPaymentForm(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-neutral-900 bg-white px-3 py-2 text-sm font-medium text-neutral-900 transition-colors hover:bg-neutral-100"
            >
              <Wallet className="h-4 w-4" />
              Record Payment
            </button>
            <button
              onClick={() => setOrderForm(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-neutral-700"
            >
              <Plus className="h-4 w-4" />
              Add New Order
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {isOverdue(supplier) && (
          <div className="mb-5 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>This supplier has an outstanding balance overdue beyond {OVERDUE_DAYS} days.</p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[300px_1fr]">
          {/* Supplier info */}
          <aside className="flex flex-col gap-4">
            <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-semibold text-neutral-900">Supplier Info</h2>
              <div className="flex flex-col gap-2.5 text-sm">
                <InfoRow icon={Phone} value={supplier.phone} />
                <InfoRow icon={Mail} value={supplier.email} />
                <InfoRow icon={MapPin} value={supplier.address} />
                <div className="mt-1 flex items-center justify-between border-t border-neutral-100 pt-2.5 text-xs">
                  <span className="text-neutral-500">Opening balance</span>
                  <span className="font-semibold tabular-nums">{money(supplier.openingBalance)}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-neutral-500">Current status</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusStyles[status]}`}>
                    {status === 'Partial' ? 'Partially Paid' : status}
                  </span>
                </div>
              </div>
            </div>
          </aside>

          {/* Right column */}
          <div className="flex flex-col gap-6">
            {/* Summary cards */}
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MiniStat label="Total Purchases" value={money(t.totalOrdered)} icon={ShoppingCart} />
              <MiniStat label="Total Paid" value={money(t.totalPaid)} icon={Wallet} />
              <MiniStat label="Total Due" value={money(t.balance)} icon={AlertTriangle} highlight={status} />
              <MiniStat label="Orders" value={String(t.orderCount)} icon={Package} />
            </section>

            {/* Order / receipt history + ledger (printable) */}
            <div ref={printRef}>
              <div className="mb-3 hidden print:block">
                <h1>{supplier.name} — Statement</h1>
                <p className="muted">
                  {supplier.phone} · {supplier.email} · {supplier.address}
                </p>
              </div>

              <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
                <div className="flex items-center gap-2 border-b border-neutral-200 bg-neutral-50 px-4 py-3">
                  <ReceiptIcon className="h-4 w-4 text-neutral-500" />
                  <h2 className="text-sm font-semibold text-neutral-900">Order / Receipt History</h2>
                </div>
                {supplier.orders.length === 0 ? (
                  <div className="p-8 text-center text-sm text-neutral-500">No orders recorded yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[820px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-neutral-200 text-left text-[11px] font-semibold uppercase tracking-widest text-neutral-500">
                          <th className="px-4 py-2.5">Invoice</th>
                          <th className="px-4 py-2.5">Date</th>
                          <th className="px-4 py-2.5">Items</th>
                          <th className="px-4 py-2.5 text-right">Total</th>
                          <th className="px-4 py-2.5 text-right">Paid</th>
                          <th className="px-4 py-2.5 text-right">Balance</th>
                          <th className="px-4 py-2.5">Method</th>
                          <th className="px-4 py-2.5">Receipt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {supplier.orders.map((o) => {
                          const total = orderTotal(o);
                          const bal = total - o.amountPaid;
                          return (
                            <tr key={o.id} className="border-b border-neutral-100 align-top last:border-0">
                              <td className="px-4 py-3 font-medium text-neutral-900">{o.invoiceNo}</td>
                              <td className="px-4 py-3 text-neutral-500">{o.date}</td>
                              <td className="px-4 py-3 text-neutral-600">
                                <div className="flex flex-col gap-0.5">
                                  {o.items.map((it, i) => (
                                    <span key={i} className="text-xs">
                                      {it.name} — {it.qty} {it.unit} × {money(it.unitPrice)}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-neutral-900">{money(total)}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-neutral-700">{money(o.amountPaid)}</td>
                              <td className={`whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums ${bal > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                                {money(bal)}
                              </td>
                              <td className="px-4 py-3 text-neutral-500">{o.method}</td>
                              <td className="px-4 py-3">
                                {o.receiptName ? (
                                  <span className="inline-flex items-center gap-1 text-xs text-neutral-500">
                                    <FileText className="h-3.5 w-3.5" />
                                    {o.receiptName}
                                  </span>
                                ) : (
                                  <span className="text-xs text-neutral-300">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Running ledger */}
              <section className="mt-6 overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
                <div className="flex items-center gap-2 border-b border-neutral-200 bg-neutral-50 px-4 py-3">
                  <ClipboardList className="h-4 w-4 text-neutral-500" />
                  <h2 className="text-sm font-semibold text-neutral-900">Transaction Ledger</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-neutral-200 text-left text-[11px] font-semibold uppercase tracking-widest text-neutral-500">
                        <th className="px-4 py-2.5">Date</th>
                        <th className="px-4 py-2.5">Detail</th>
                        <th className="px-4 py-2.5 text-right">Charge</th>
                        <th className="px-4 py-2.5 text-right">Payment</th>
                        <th className="px-4 py-2.5 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.map((r, i) => (
                        <tr key={i} className="border-b border-neutral-100 last:border-0">
                          <td className="px-4 py-2.5 text-neutral-500">{r.date}</td>
                          <td className="px-4 py-2.5 text-neutral-700">{r.ref}</td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-neutral-700">
                            {r.debit ? money(r.debit) : '—'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-emerald-600">
                            {r.credit ? money(r.credit) : '—'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">{money(r.running)}</td>
                        </tr>
                      ))}
                    </tbody>
                      <tfoot>
                        <tr className="border-t border-neutral-200 bg-neutral-50 text-sm font-semibold">
                          <td className="px-4 py-3" colSpan={2}>Closing balance</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(t.totalOrdered)}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-emerald-600">{money(t.totalPaid)}</td>
                          <td className={`whitespace-nowrap px-4 py-3 text-right tabular-nums ${balanceColor[status]}`}>{money(t.balance)}</td>
                        </tr>
                      </tfoot>
                  </table>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>

      {orderForm && (
        <OrderFormModal
          supplierName={supplier.name}
          onClose={() => setOrderForm(false)}
          onSave={(o) => {
            onAddOrder(o);
            setOrderForm(false);
          }}
        />
      )}
      {paymentForm && (
        <PaymentFormModal
          supplier={supplier}
          onClose={() => setPaymentForm(false)}
          onSave={(p) => {
            onRecordPayment(p);
            setPaymentForm(false);
          }}
        />
      )}
    </div>
  );
}

function InfoRow({ icon: Icon, value }: { icon: React.ComponentType<{ className?: string }>; value: string }) {
  return (
    <div className="flex items-center gap-2.5 text-neutral-600">
      <Icon className="h-4 w-4 shrink-0 text-neutral-400" />
      <span className="truncate">{value || '—'}</span>
    </div>
  );
}

function MiniStat({
  label,
  value,
  icon: Icon,
  highlight,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  highlight?: BalanceStatus;
}) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-neutral-400">
        <Icon className="h-4 w-4" />
        <span className="text-[11px] font-semibold uppercase tracking-widest">{label}</span>
      </div>
      <p className={`mt-2 text-xl font-bold tracking-tight tabular-nums ${highlight ? balanceColor[highlight] : 'text-neutral-900'}`}>
        {value}
      </p>
    </div>
  );
}

// ------------------------------ Modals ------------------------------

function ModalShell({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-neutral-900/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-neutral-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-neutral-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-neutral-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        <div className="flex items-center justify-end gap-2 border-t border-neutral-200 px-5 py-4">{footer}</div>
      </div>
    </div>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <label className="mb-1 block text-xs font-semibold text-neutral-600">{children}</label>;
}

const inputCls =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400';

function SupplierFormModal({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (s: Omit<Supplier, 'id' | 'orders' | 'payments'>) => void;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<Category>('Vegetables');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    if (!name.trim()) {
      setError('Supplier name is required');
      return;
    }
    onSave({
      name: name.trim(),
      category,
      phone: phone.trim(),
      email: email.trim(),
      address: address.trim(),
      openingBalance: Math.max(0, Number(openingBalance) || 0),
    });
  };

  return (
    <ModalShell
      title="Add New Supplier"
      subtitle="Create a supplier record"
      onClose={onClose}
      wide
      footer={
        <>
          <button onClick={onClose} className="rounded-lg border border-neutral-200 px-3.5 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
            Cancel
          </button>
          <button onClick={submit} className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-neutral-700">
            <Plus className="h-4 w-4" />
            Add Supplier
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FieldLabel>Supplier name</FieldLabel>
          <input className={inputCls} value={name} onChange={(e) => { setName(e.target.value); setError(''); }} placeholder="e.g. Fresh Valley Farms" />
          {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
        </div>
        <div>
          <FieldLabel>Category</FieldLabel>
          <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <FieldLabel>Phone / Contact</FieldLabel>
          <input className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92 300 1234567" />
        </div>
        <div>
          <FieldLabel>Email</FieldLabel>
          <input className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="orders@example.pk" />
        </div>
        <div>
          <FieldLabel>Opening balance (Rs)</FieldLabel>
          <input className={inputCls} type="number" min={0} value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} placeholder="0" />
        </div>
        <div className="sm:col-span-2">
          <FieldLabel>Address</FieldLabel>
          <input className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="City, area" />
        </div>
      </div>
    </ModalShell>
  );
}

interface DraftItem {
  key: string;
  name: string;
  qty: string;
  unit: string;
  unitPrice: string;
}

const blankItem = (): DraftItem => ({
  key: `it-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: '',
  qty: '',
  unit: 'kg',
  unitPrice: '',
});

function OrderFormModal({
  supplierName,
  onClose,
  onSave,
}: {
  supplierName: string;
  onClose: () => void;
  onSave: (o: Omit<Order, 'id'>) => void;
}) {
  const [date, setDate] = useState('2026-08-13');
  const [items, setItems] = useState<DraftItem[]>([blankItem()]);
  const [amountPaid, setAmountPaid] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [notes, setNotes] = useState('');
  const [receiptName, setReceiptName] = useState('');
  const [error, setError] = useState('');

  const total = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0), 0);
  const paid = Math.max(0, Number(amountPaid) || 0);
  const balanceDue = total - paid;

  const updateItem = (key: string, patch: Partial<DraftItem>) =>
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  const submit = () => {
    const clean = items
      .filter((it) => it.name.trim() && Number(it.qty) > 0)
      .map((it) => ({
        name: it.name.trim(),
        qty: Number(it.qty),
        unit: it.unit,
        unitPrice: Number(it.unitPrice) || 0,
      }));
    if (clean.length === 0) {
      setError('Add at least one item with a quantity');
      return;
    }
    const year = 2026;
    onSave({
      invoiceNo: `INV-${year}-${Math.floor(Math.random() * 900 + 100)}`,
      date,
      items: clean,
      amountPaid: Math.min(paid, total),
      method,
      notes: notes.trim() || undefined,
      receiptName: receiptName.trim() || undefined,
    });
  };

  return (
    <ModalShell
      title="Add New Order"
      subtitle={`Supplier: ${supplierName}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button onClick={onClose} className="rounded-lg border border-neutral-200 px-3.5 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
            Cancel
          </button>
          <button onClick={submit} className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-neutral-700">
            <Plus className="h-4 w-4" />
            Save Order
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <FieldLabel>Order date</FieldLabel>
            <input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <FieldLabel>Upload receipt / invoice</FieldLabel>
            <input className={inputCls} value={receiptName} onChange={(e) => setReceiptName(e.target.value)} placeholder="e.g. invoice-109.pdf" />
          </div>
        </div>

        <div>
          <FieldLabel>Items</FieldLabel>
          <div className="flex flex-col gap-2">
            {items.map((it) => (
              <div key={it.key} className="grid grid-cols-[1fr_60px_60px_80px_28px] items-center gap-2">
                <input className={inputCls} value={it.name} onChange={(e) => { updateItem(it.key, { name: e.target.value }); setError(''); }} placeholder="Item name" />
                <input className={inputCls} type="number" min={0} value={it.qty} onChange={(e) => updateItem(it.key, { qty: e.target.value })} placeholder="Qty" />
                <select className={inputCls} value={it.unit} onChange={(e) => updateItem(it.key, { unit: e.target.value })}>
                  {['kg', 'g', 'ltr', 'pcs', 'box', 'dozen'].map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
                <input className={inputCls} type="number" min={0} value={it.unitPrice} onChange={(e) => updateItem(it.key, { unitPrice: e.target.value })} placeholder="Price" />
                <button
                  onClick={() => setItems((prev) => (prev.length > 1 ? prev.filter((x) => x.key !== it.key) : prev))}
                  className="flex h-9 w-7 items-center justify-center rounded-md text-neutral-400 hover:bg-rose-50 hover:text-rose-600"
                  aria-label="Remove item"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
          <button onClick={() => setItems((prev) => [...prev, blankItem()])} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-neutral-700 hover:text-neutral-900">
            <Plus className="h-3.5 w-3.5" />
            Add item
          </button>
          {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <FieldLabel>Amount paid now (Rs)</FieldLabel>
            <input className={inputCls} type="number" min={0} value={amountPaid} onChange={(e) => setAmountPaid(e.target.value)} placeholder="0" />
          </div>
          <div>
            <FieldLabel>Payment method</FieldLabel>
            <select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <FieldLabel>Notes</FieldLabel>
          <textarea className={inputCls} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes" />
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-xl bg-neutral-50 p-3 text-sm">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-neutral-400">Total</p>
            <p className="font-semibold tabular-nums">{money(total)}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-neutral-400">Paid</p>
            <p className="font-semibold tabular-nums">{money(Math.min(paid, total))}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-neutral-400">Balance due</p>
            <p className={`font-semibold tabular-nums ${balanceDue > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{money(Math.max(balanceDue, 0))}</p>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

function PaymentFormModal({
  supplier,
  onClose,
  onSave,
}: {
  supplier: Supplier;
  onClose: () => void;
  onSave: (p: Omit<Payment, 'id'>) => void;
}) {
  const { balance } = computeTotals(supplier);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('2026-08-13');
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [invoiceNo, setInvoiceNo] = useState<'overall' | string>('overall');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const outstandingOrders = supplier.orders.filter((o) => orderTotal(o) - o.amountPaid > 0);

  const submit = () => {
    const amt = Number(amount) || 0;
    if (amt <= 0) {
      setError('Enter a payment amount greater than zero');
      return;
    }
    onSave({
      date,
      amount: amt,
      method,
      invoiceNo: invoiceNo === 'overall' ? undefined : invoiceNo,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <ModalShell
      title="Record Payment"
      subtitle={`Outstanding balance: ${money(balance)}`}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="rounded-lg border border-neutral-200 px-3.5 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
            Cancel
          </button>
          <button onClick={submit} className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-neutral-700">
            <Wallet className="h-4 w-4" />
            Save Payment
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <FieldLabel>Apply to</FieldLabel>
          <select className={inputCls} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)}>
            <option value="overall">Overall balance</option>
            {outstandingOrders.map((o) => (
              <option key={o.id} value={o.invoiceNo}>
                {o.invoiceNo} — due {money(orderTotal(o) - o.amountPaid)}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <FieldLabel>Payment amount (Rs)</FieldLabel>
            <input className={inputCls} type="number" min={0} value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} placeholder="0" />
            {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
          </div>
          <div>
            <FieldLabel>Payment date</FieldLabel>
            <input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <div>
          <FieldLabel>Payment method</FieldLabel>
          <div className="flex gap-2">
            {METHODS.map((m) => (
              <button
                key={m}
                onClick={() => setMethod(m)}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                  method === m ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
        <div>
          <FieldLabel>Notes</FieldLabel>
          <textarea className={inputCls} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes" />
        </div>
      </div>
    </ModalShell>
  );
}

// ------------------------------ Toast ------------------------------

function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="fixed left-1/2 top-4 z-[60] -translate-x-1/2 rounded-lg bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
      {message}
    </div>
  );
}
