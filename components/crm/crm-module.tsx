'use client';

// CRM ▸ Advanced Enterprise Segments, 360° Customers, and FIFO Credit Ledger (Udhaar).

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cake,
  ChevronDown,
  Coins,
  CreditCard,
  Download,
  HandCoins,
  Heart,
  LayoutGrid,
  Mail,
  MapPin,
  MessageSquare,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  Users,
  Utensils,
  Wallet,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DateField } from '@/components/ui/date-field';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  Textarea,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  addCreditTransaction,
  allocatePaymentToFifo,
  creditInvoiceRows,
  deleteCustomer,
  normalizePhone,
  restoreBuiltinSegments,
  segmentMembers,
  setSegmentsList,
  settleCustomerBill,
  updateCustomer,
  upsertCustomer,
  useComplaints,
  useCreditTransactions,
  useCustomers,
  useFeedback,
  useSegments,
  type CreditTransaction,
  type CreditType,
  type Customer,
  type CustomerStatus,
  type Segment,
  type SegmentDefType,
  type SegmentRule,
  type SegmentType,
} from '@/lib/crm-store';
import { type RangeId } from '@/lib/dashboard-filters';
import {
  formatMoney,
  getCurrency,
  setOrders as setPosOrders,
  usePosOrders,
  type PosOrder,
} from '@/lib/pos-store';
import { invoiceLabel } from '@/lib/einvoice-store';
import { clickToChatLink, sendReceiptImageToCustomerWhatsApp } from '@/lib/whatsapp-store';
import { actorName } from '@/lib/session-store';
import { downloadCsv, registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

const SEGMENT_TYPES: SegmentType[] = [
  'VIP',
  'Regular',
  'New',
  'At Risk',
  'Lost',
  'Corporate',
  'Family',
  'Custom',
];

const CUSTOMER_STATUSES: CustomerStatus[] = ['Active', 'Inactive', 'Blacklisted'];

const CREDIT_TYPES: CreditType[] = [
  'Payment Received',
  'Credit Added',
  'Credit Used',
  'Refund Issued',
  'Adjustment',
];

const RULE_FIELDS: { value: SegmentRule['field']; label: string }[] = [
  { value: 'totalSpent', label: 'Total Spent (Rs)' },
  { value: 'totalOrders', label: 'Total Orders' },
  { value: 'averageOrderValue', label: 'Avg Order Value (Rs)' },
  { value: 'loyaltyPoints', label: 'Loyalty Points' },
  { value: 'lastOrderDate', label: 'Days Since Last Order' },
  { value: 'city', label: 'City' },
  { value: 'tags', label: 'Tag' },
];

const RULE_OPS: SegmentRule['operator'][] = ['>', '>=', '<', '<=', '==', 'contains'];

const SEGMENT_TONE: Record<string, string> = {
  VIP: 'bg-purple-50 text-purple-700 ring-1 ring-inset ring-purple-600/15',
  Regular: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15',
  New: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  'At Risk': 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Lost: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  Corporate: 'bg-cyan-50 text-cyan-700 ring-1 ring-inset ring-cyan-600/15',
  Family: 'bg-pink-50 text-pink-700 ring-1 ring-inset ring-pink-600/15',
  Custom: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
};

const STATUS_TONE: Record<CustomerStatus, string> = {
  Active: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  Inactive: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  Blacklisted: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
};

const CREDIT_TONE: Record<CreditType, string> = {
  'Payment Received': 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  'Credit Added': 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15',
  'Credit Used': 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
  'Refund Issued': 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Adjustment: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
};

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

const fmtDate = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

function formatCreditDescription(t: CreditTransaction): string {
  const raw = t.description || '';
  if (!raw) return t.orderId ? `Invoice ${invoiceLabel(t.orderId)}` : '—';
  return raw
    .replace(/\bOrder\s+#(\d+)\b/gi, (_, num) => `Invoice ${invoiceLabel(Number(num))}`)
    .replace(/(^|\s)#(\d+)\b/g, (m, pre, num) =>
      t.orderId || /\bsettled\b/i.test(raw) ? `${pre}${invoiceLabel(Number(num))}` : m,
    );
}

function creditInvoiceNumber(t: CreditTransaction): string {
  if (typeof t.orderId === 'number' && t.orderId > 0) {
    return invoiceLabel(t.orderId);
  }
  const raw = t.description || '';
  const bpMatches = raw.match(/\bBP-\d+\b/gi);
  if (bpMatches && bpMatches.length > 0) {
    return Array.from(new Set(bpMatches.map((m) => m.toUpperCase()))).join(', ');
  }
  const orderMatch = raw.match(/\bOrder\s+#(\d+)\b/i);
  if (orderMatch) return invoiceLabel(Number(orderMatch[1]));
  if (/\bsettled\b/i.test(raw)) {
    const hashNums = Array.from(raw.matchAll(/(?:^|\s)#(\d+)\b/g)).map((m) => invoiceLabel(Number(m[1])));
    if (hashNums.length > 0) return Array.from(new Set(hashNums)).join(', ');
  }
  return '—';
}

const daysSince = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
};

function daysUntilAnnualDate(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = new Date(now.getFullYear(), d.getMonth(), d.getDate());
  if (next.getTime() < today.getTime()) {
    next = new Date(now.getFullYear() + 1, d.getMonth(), d.getDate());
  }
  return Math.round((next.getTime() - today.getTime()) / 86_400_000);
}

function evalSegmentRule(r: SegmentRule, c: Customer): boolean {
  if (r.field === 'city') {
    const val = (c.city || '').toLowerCase();
    const target = String(r.value || '').toLowerCase();
    return r.operator === 'contains' ? val.includes(target) : val === target;
  }
  if (r.field === 'tags') {
    const target = String(r.value || '').toLowerCase();
    return c.tags.some((t) =>
      r.operator === 'contains' ? t.toLowerCase().includes(target) : t.toLowerCase() === target,
    );
  }
  const numVal =
    r.field === 'totalSpent'
      ? c.totalSpent
      : r.field === 'totalOrders'
        ? c.totalOrders
        : r.field === 'averageOrderValue'
          ? c.averageOrderValue
          : r.field === 'loyaltyPoints'
            ? c.loyaltyPoints
            : (daysSince(c.lastOrderDate) ?? 999);
  const target = Number(r.value) || 0;
  if (r.operator === '>') return numVal > target;
  if (r.operator === '>=') return numVal >= target;
  if (r.operator === '<') return numVal < target;
  if (r.operator === '<=') return numVal <= target;
  return numVal === target;
}

const SEGMENT_PRESETS: { label: string; name: string; type: SegmentDefType; description: string; rules: SegmentRule[] }[] = [
  {
    label: 'High-Spend VIPs',
    name: 'High-Spend VIPs',
    type: 'VIP',
    description: `Guests spending ${formatMoney(15000)}+ across 5+ orders`,
    rules: [
      { field: 'totalSpent', operator: '>=', value: 15000 },
      { field: 'totalOrders', operator: '>=', value: 5 },
    ],
  },
  {
    label: '30d Win-Back',
    name: '30-Day Win-Back',
    type: 'At Risk',
    description: 'Past regulars with no order in 30+ days',
    rules: [
      { field: 'lastOrderDate', operator: '>=', value: 30 },
      { field: 'totalOrders', operator: '>=', value: 2 },
    ],
  },
  {
    label: 'High-AOV Diners',
    name: 'High-AOV Diners',
    type: 'Custom',
    description: `Average ticket ${formatMoney(2500)} or above`,
    rules: [{ field: 'averageOrderValue', operator: '>=', value: 2500 }],
  },
];

function healthOf(c: Customer): { label: string; cls: string } {
  const days = daysSince(c.lastOrderDate);
  if (c.totalOrders === 0 || days === null) {
    return { label: 'New', cls: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15' };
  }
  if (days <= 21) {
    return { label: 'Healthy', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15' };
  }
  if (days <= 60) {
    return { label: 'Cooling', cls: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20' };
  }
  if (days <= 150) {
    return { label: 'At Risk', cls: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15' };
  }
  return { label: 'Dormant', cls: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15' };
}

const orderPhoneOf = (o: PosOrder): string =>
  normalizePhone(
    (o as unknown as { customerPhone?: string }).customerPhone ||
      o.dineInPhone ||
      (o as unknown as { deliveryPhone?: string }).deliveryPhone ||
      (o as unknown as { takeawayPhone?: string }).takeawayPhone ||
      '',
  );

const parseTags = (raw: string): string[] =>
  raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/* ========================================================================== */
/*                   360° CUSTOMER PROFILE INSPECTOR MODAL                    */
/* ========================================================================== */

function CustomerProfileModal({
  customer,
  onClose,
  onEdit,
}: {
  customer: Customer;
  onClose: () => void;
  onEdit: (c: Customer) => void;
}) {
  const orders = usePosOrders();
  const txns = useCreditTransactions();
  const feedback = useFeedback();
  const complaints = useComplaints();
  const { push } = useToast();

  const [tab, setTab] = useState<'overview' | 'orders' | 'credit' | 'feedback'>('overview');
  const [settleAmt, setSettleAmt] = useState('');
  const [settleNote, setSettleNote] = useState('');
  const [grantPts, setGrantPts] = useState('');
  const [sendingOrder, setSendingOrder] = useState<number | null>(null);

  const norm = normalizePhone(customer.phone);
  const custOrders = useMemo(
    () =>
      orders
        .filter((o) => norm && orderPhoneOf(o) === norm)
        .sort((a, b) => b.createdAt - a.createdAt),
    [orders, norm],
  );
  const custTxns = useMemo(
    () => txns.filter((t) => t.customerId === customer.id).sort((a, b) => b.id - a.id),
    [txns, customer.id],
  );
  const custFeedback = useMemo(
    () => feedback.filter((f) => f.customerId === customer.id),
    [feedback, customer.id],
  );
  const custComplaints = useMemo(
    () => complaints.filter((c) => c.customerId === customer.id),
    [complaints, customer.id],
  );

  const topDishes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of custOrders) {
      if (o.status === 'CANCELLED') continue;
      for (const it of o.items ?? []) {
        counts.set(it.name, (counts.get(it.name) ?? 0) + (it.quantity || 1));
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [custOrders]);

  const health = healthOf(customer);
  const debt = customer.creditBalance < 0 ? Math.abs(customer.creditBalance) : 0;
  const utilPct =
    customer.creditLimit > 0 ? Math.min(100, Math.round((debt / customer.creditLimit) * 100)) : 0;

  const handleQuickSettle = () => {
    const amt = Number(settleAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      push('Enter a valid positive settlement amount.');
      return;
    }
    const settled = settleCustomerBill({
      customerId: customer.id,
      orders,
      amount: amt,
      staffName: actorName(),
      description: settleNote.trim() || 'Payment Received',
    });
    if (settled.result.updatedOrders !== orders) {
      setPosOrders(settled.result.updatedOrders);
    }
    push(`Settled ${rs(amt)} for ${customer.name}`);
    setSettleAmt('');
    setSettleNote('');
  };

  const handleGrantPoints = () => {
    const pts = Math.floor(Number(grantPts));
    if (!Number.isFinite(pts) || pts <= 0) return;
    updateCustomer(customer.id, { loyaltyPoints: customer.loyaltyPoints + pts });
    push(`Granted ${pts} pts to ${customer.name}`);
    setGrantPts('');
  };

  const handleSendWhatsApp = async (o: PosOrder) => {
    setSendingOrder(o.orderNumber);
    const out = await sendReceiptImageToCustomerWhatsApp(customer.phone, {
      reference: typeof o.orderNumber === 'number' ? invoiceLabel(o.orderNumber) : undefined,
      lines: o.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        amount: i.total ?? i.price * i.quantity,
      })),
      discount: typeof o.discount === 'number' ? o.discount : o.discount?.amount,
      tax: o.tax?.amount,
      total: o.total,
      currency: getCurrency().symbol,
      customerName: customer.name,
      customerPhone: customer.phone,
      orderType:
        o.orderType === 'dine-in'
          ? 'Dine-In'
          : o.orderType === 'takeaway'
          ? 'Takeaway'
          : 'Delivery',
    });
    setSendingOrder(null);
    push(
      out.ok
        ? `Sent receipt PNG to +${out.phone}`
        : out.error ?? 'Could not send WhatsApp receipt.',
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`${customer.name} — 360° Profile`}
      subtitle={`${customer.phone || 'No phone'} · ${customer.segment} · ${customer.status}`}
      maxWidth="760px"
      bodyClassName="flex flex-col overflow-hidden"
      footerClassName="[&_button]:!text-xs [&_button]:!font-[500] [&_button]:!rounded-md [&_button]:!px-4 [&_button]:!py-2"
      footer={
        <>
          <button
            type="button"
            onClick={() => onEdit(customer)}
            style={{ fontWeight: 500, fontSize: '0.75rem' }}
            className="inline-flex items-center justify-center rounded-md border border-gray-200 bg-white px-4 py-2 text-xs text-gray-700 transition-all hover:bg-gray-50"
          >
            Edit Profile
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{ fontWeight: 500, fontSize: '0.75rem' }}
            className="inline-flex items-center justify-center rounded-md bg-black px-4 py-2 text-xs text-white shadow-sm transition-all hover:bg-neutral-800"
          >
            Close
          </button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
        {/* Top 4 KPI Cards (matches ERP StatCard styling, no icons) */}
        <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard
            compact
            label="Lifetime Spend"
            value={rs(customer.totalSpent)}
            delta=""
            positive
            hint={`${customer.totalOrders} order${customer.totalOrders === 1 ? '' : 's'} · AOV ${rs(customer.averageOrderValue || 0)}`}
          />
          <StatCard
            compact
            label="Credit Balance"
            value={
              debt > 0
                ? `-${rs(debt)}`
                : customer.creditBalance > 0
                ? `+${rs(customer.creditBalance)}`
                : rs(0)
            }
            delta=""
            positive={debt === 0}
            valueClassName={
              debt > 0
                ? 'text-red-600'
                : customer.creditBalance > 0
                ? 'text-emerald-700'
                : 'text-gray-900'
            }
            hint={`Limit: ${customer.creditLimit > 0 ? `${rs(customer.creditLimit)} (${utilPct}%)` : 'No limit'}`}
          />
          <StatCard
            compact
            label="Loyalty Points"
            value={`${customer.loyaltyPoints.toLocaleString('en-PK')} pts`}
            delta=""
            positive
            hint={`Last visit: ${fmtDate(customer.lastOrderDate)}`}
          />
          <StatCard
            compact
            label="Retention"
            value={
              <span className={`inline-flex rounded-sm px-2 py-0.5 text-[11px] font-medium ${health.cls}`}>
                {health.label}
              </span>
            }
            delta=""
            positive={health.label === 'Healthy' || health.label === 'New'}
            hint={
              daysSince(customer.lastOrderDate) !== null
                ? `${daysSince(customer.lastOrderDate)}d since last order`
                : 'No orders yet'
            }
          />
        </div>

        {/* Full-Width 4-Segment Switch */}
        <div className="grid w-full shrink-0 grid-cols-4 gap-1 rounded-lg border border-gray-200 bg-gray-100/80 p-1">
          {(
            [
              ['overview', 'Overview'],
              ['orders', 'Orders'],
              ['credit', 'Credit Ledger'],
              ['feedback', 'Feedback'],
            ] as const
          ).map(([k, lbl]) => {
            const active = tab === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`inline-flex w-full items-center justify-center rounded-md px-2 py-2 text-xs transition-all ${
                  active
                    ? 'bg-black font-semibold text-white shadow-sm'
                    : 'font-medium text-gray-600 hover:bg-white/70 hover:text-gray-900'
                }`}
              >
                <span className="truncate">{lbl}</span>
              </button>
            );
          })}
        </div>

        {/* Tab 1: Balanced 2-Column Executive Overview — fills full width & height */}
        {tab === 'overview' && (
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 text-xs sm:grid-cols-2">
            {/* Left Card: Guest Profile & Preferences */}
            <div className="inv-no-scrollbar flex min-h-0 flex-col divide-y divide-gray-100 overflow-y-auto rounded-xl border border-gray-200 bg-white">
              <div className="p-3.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  Contact &amp; Dates
                </p>
                <div className="mt-2 space-y-1.5">
                  <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5">
                    <span className="shrink-0 text-gray-500">Email :</span>
                    <span className={customer.email ? 'truncate font-medium text-gray-900' : 'text-gray-400'}>
                      {customer.email || '—'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5">
                    <span className="shrink-0 text-gray-500">Address :</span>
                    <span
                      className={
                        customer.address || customer.city
                          ? 'truncate font-medium text-gray-900'
                          : 'text-gray-400'
                      }
                    >
                      {[customer.address, customer.city].filter(Boolean).join(', ') || '—'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5">
                    <span className="shrink-0 text-gray-500">Birthday :</span>
                    <span className={customer.dateOfBirth ? 'font-medium text-gray-900' : 'text-gray-400'}>
                      {fmtDate(customer.dateOfBirth)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5">
                    <span className="shrink-0 text-gray-500">Anniversary :</span>
                    <span className={customer.anniversary ? 'font-medium text-gray-900' : 'text-gray-400'}>
                      {fmtDate(customer.anniversary)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-3.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  Preferences &amp; Tags
                </p>
                <div className="mt-2 space-y-1.5">
                  <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5">
                    <span className="shrink-0 text-gray-500">Allergies :</span>
                    <div className="flex flex-wrap gap-1">
                      {customer.allergies.length > 0 ? (
                        customer.allergies.map((a) => (
                          <span
                            key={a}
                            className="rounded-sm bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 ring-1 ring-inset ring-red-600/15"
                          >
                            {a}
                          </span>
                        ))
                      ) : (
                        <span className="text-gray-400">None</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5">
                    <span className="shrink-0 text-gray-500">Dietary :</span>
                    <div className="flex flex-wrap gap-1">
                      {customer.dietaryPreferences.length > 0 ? (
                        customer.dietaryPreferences.map((d) => (
                          <span
                            key={d}
                            className="rounded-sm bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15"
                          >
                            {d}
                          </span>
                        ))
                      ) : (
                        <span className="text-gray-400">None</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5">
                    <span className="shrink-0 text-gray-500">Tags :</span>
                    <div className="flex flex-wrap gap-1">
                      {customer.tags.length > 0 ? (
                        customer.tags.map((t) => (
                          <span
                            key={t}
                            className="rounded-sm bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15"
                          >
                            {t}
                          </span>
                        ))
                      ) : (
                        <span className="text-gray-400">None</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Card: Top Dishes & Quick Bonus Points */}
            <div className="flex min-h-0 flex-col divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
              <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Most Ordered Dishes
                  </p>
                  {topDishes.length > 0 && (
                    <span className="text-[10px] text-gray-400">Top {topDishes.length}</span>
                  )}
                </div>
                {topDishes.length === 0 ? (
                  <p className="mt-3 text-gray-400">No order history yet.</p>
                ) : (
                  <ul className="mt-3 space-y-2.5">
                    {topDishes.map(([dish, qty], idx) => {
                      const maxQty = topDishes[0]?.[1] || 1;
                      const pct = Math.max(12, Math.round((qty / maxQty) * 100));
                      return (
                        <li
                          key={dish}
                          className="space-y-1.5 rounded-lg border border-gray-200 px-3 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="text-[11px] font-medium tabular-nums text-gray-400">
                                {idx + 1}.
                              </span>
                              <span className="truncate font-medium text-gray-900">{dish}</span>
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums text-gray-700">
                              {qty}×
                            </span>
                          </div>
                          <div className="h-1 w-full overflow-hidden rounded-full bg-gray-100">
                            <div
                              className="h-full rounded-full bg-gray-900"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="space-y-2.5 p-4">
                {custOrders.length > 0 && (() => {
                  let dineIn = 0;
                  let takeaway = 0;
                  let delivery = 0;
                  for (const o of custOrders) {
                    if (o.orderType === 'takeaway') takeaway += 1;
                    else if (o.orderType === 'delivery') delivery += 1;
                    else dineIn += 1;
                  }
                  const sortedTs = custOrders.map((o) => o.createdAt).sort((a, b) => a - b);
                  const avgCadence =
                    sortedTs.length >= 2
                      ? Math.max(1, Math.round((sortedTs[sortedTs.length - 1] - sortedTs[0]) / (sortedTs.length - 1) / 86_400_000))
                      : null;
                  return (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 text-[11px] text-gray-600">
                      <span>
                        Dine-In <strong className="text-gray-900">{dineIn}</strong> · Takeaway{' '}
                        <strong className="text-gray-900">{takeaway}</strong> · Delivery{' '}
                        <strong className="text-gray-900">{delivery}</strong>
                      </span>
                      {avgCadence !== null && (
                        <span className="text-gray-500">
                          Visits every <strong className="text-gray-900">{avgCadence}d</strong>
                        </span>
                      )}
                    </div>
                  );
                })()}
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Grant Bonus Points
                  </p>
                  <div className="flex items-center gap-1">
                    {[25, 50, 100].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setGrantPts(String(preset))}
                        className="rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                      >
                        +{preset}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min="1"
                    value={grantPts}
                    onChange={(e) => setGrantPts(e.target.value)}
                    placeholder="Enter points..."
                  />
                  <button
                    type="button"
                    onClick={handleGrantPoints}
                    style={{ fontWeight: 500, fontSize: '0.75rem' }}
                    className="inline-flex shrink-0 items-center justify-center rounded-md bg-black px-4 py-2 text-xs text-white shadow-sm transition-all hover:bg-neutral-800"
                  >
                    Grant
                  </button>
                </div>
                {customer.notes && (
                  <p className="pt-1 text-[11px] text-gray-500">
                    <span className="font-medium text-gray-700">Note:</span> {customer.notes}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Orders */}
        {tab === 'orders' && (
          <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto rounded-lg border border-gray-200 bg-white">
            {custOrders.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-xs text-gray-400">
                No POS orders linked to {customer.phone || 'this customer'}.
              </div>
            ) : (
              <table role="grid" className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[11px] text-white/90 shadow-sm">
                    <th className="px-3 py-2 font-medium">Invoice</th>
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Channel</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 text-right font-medium">Total</th>
                    <th className="px-3 py-2 text-right font-medium">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {custOrders.map((o) => (
                    <tr key={`${o.orderNumber}-${o.createdAt}`}>
                      <td className="px-3 py-2 font-mono font-semibold text-gray-900">
                        {invoiceLabel(o.orderNumber)}
                      </td>
                      <td className="px-3 py-2 text-gray-500">
                        {new Date(o.createdAt).toLocaleDateString('en-GB', {
                          day: '2-digit',
                          month: 'short',
                        })}
                      </td>
                      <td className="px-3 py-2 capitalize text-gray-600">{o.orderType}</td>
                      <td className="px-3 py-2">
                        <span className="rounded-sm bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-700">
                          {o.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                        {rs(o.total)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          disabled={sendingOrder === o.orderNumber}
                          onClick={() => void handleSendWhatsApp(o)}
                          title="Send WhatsApp receipt PNG"
                          className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-[10px] font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-40"
                        >
                          <Send className="h-3 w-3" />
                          {sendingOrder === o.orderNumber ? 'Sending' : 'WhatsApp'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Tab 3: Credit Ledger + Inline FIFO Settle */}
        {tab === 'credit' && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
            <div className="shrink-0 rounded-lg border border-gray-200 bg-gray-50/70 p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[120px_1fr_auto]">
                <Input
                  type="number"
                  min="1"
                  value={settleAmt}
                  onChange={(e) => setSettleAmt(e.target.value)}
                  placeholder={debt > 0 ? String(debt) : 'Amount'}
                />
                <Input
                  value={settleNote}
                  onChange={(e) => setSettleNote(e.target.value)}
                  placeholder="Reference / cash received at counter..."
                />
                <button
                  type="button"
                  onClick={handleQuickSettle}
                  style={{ fontWeight: 500, fontSize: '0.75rem' }}
                  className="inline-flex shrink-0 items-center justify-center rounded-md bg-black px-4 py-2 text-xs text-white shadow-sm transition-all hover:bg-neutral-800"
                >
                  Record Payment
                </button>
              </div>
            </div>
            <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto rounded-lg border border-gray-200 bg-white">
              {custTxns.length === 0 ? (
                <div className="flex flex-1 items-center justify-center text-xs text-gray-400">
                  No credit transactions for this customer.
                </div>
              ) : (
                <table role="grid" className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[11px] text-white/90 shadow-sm">
                      <th className="px-3 py-2 font-medium">Invoice</th>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Type</th>
                      <th className="px-3 py-2 font-medium">Description</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {custTxns.map((t) => {
                      const inv = creditInvoiceNumber(t);
                      return (
                        <tr key={t.id}>
                          <td className={`px-3 py-2 font-mono ${inv === '—' ? 'text-gray-400' : 'font-semibold text-gray-900'}`}>
                            {inv}
                          </td>
                          <td className="px-3 py-2 text-gray-500">{fmtDate(t.date)}</td>
                          <td className="px-3 py-2 font-medium text-gray-800">{t.type}</td>
                          <td className="px-3 py-2 truncate text-gray-600">{formatCreditDescription(t)}</td>
                          <td
                            className={`px-3 py-2 text-right font-semibold tabular-nums ${
                              t.type === 'Credit Used' ? 'text-red-600' : 'text-emerald-700'
                            }`}
                          >
                            {t.type === 'Credit Used' ? '-' : '+'}
                            {rs(Math.abs(t.amount))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* Tab 4: Feedback & Complaints */}
        {tab === 'feedback' && (
          <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col space-y-2 overflow-y-auto">
            {custFeedback.length === 0 && custComplaints.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-lg border border-gray-200 bg-white text-xs text-gray-400">
                No feedback or complaints logged for {customer.name}.
              </div>
            ) : (
              <>
                {custFeedback.map((f) => (
                  <div key={`fb-${f.id}`} className="rounded-lg border border-gray-200 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-gray-900">
                        Feedback · {f.rating}/5 ({f.category})
                      </span>
                      <span className="text-gray-400">{f.date}</span>
                    </div>
                    <p className="mt-1 text-gray-700">{f.comment}</p>
                    {f.response && (
                      <p className="mt-1 text-[11px] text-emerald-700">Reply: {f.response}</p>
                    )}
                  </div>
                ))}
                {custComplaints.map((c) => (
                  <div key={`co-${c.id}`} className="rounded-lg border border-red-200 bg-red-50/40 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-red-800">
                        Complaint · {c.subject} ({c.status})
                      </span>
                      <span className="text-gray-500">{c.date}</span>
                    </div>
                    <p className="mt-1 text-gray-700">{c.description}</p>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ========================================================================== */
/*                             1. SEGMENTS VIEW                               */
/* ========================================================================== */

const SEG_COLS = [215, 105, 220, 125, 125, 115, 95, 96];
const SEG_MIN_W = SEG_COLS.reduce((a, b) => a + b, 0);

function SegmentsView() {
  const segments = useSegments();
  const customers = useCustomers();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'auto' | 'manual'>('all');
  const [modeOpen, setModeOpen] = useState(false);

  // Add / Edit modal
  const [editSeg, setEditSeg] = useState<Segment | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<SegmentDefType>('Custom');
  const [description, setDescription] = useState('');
  const [autoAssign, setAutoAssign] = useState(true);
  const [rules, setRules] = useState<SegmentRule[]>([
    { field: 'totalSpent', operator: '>', value: 2000 },
  ]);
  const [formErr, setFormErr] = useState<string | null>(null);

  // Cohort Inspector modal
  const [inspectSeg, setInspectSeg] = useState<{ seg: Segment; members: Customer[] } | null>(null);
  const [cohortBonus, setCohortBonus] = useState('50');
  const [profileCustomer, setProfileCustomer] = useState<Customer | null>(null);

  const openNew = () => {
    setEditSeg(null);
    setName('');
    setType('Custom');
    setDescription('');
    setAutoAssign(true);
    setRules([{ field: 'totalSpent', operator: '>', value: 2000 }]);
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (s: Segment) => {
    setEditSeg(s);
    setName(s.name);
    setType(s.type);
    setDescription(s.description);
    setAutoAssign(s.autoAssign);
    setRules(
      s.rules.length > 0
        ? s.rules.map((r) => ({ ...r }))
        : [{ field: 'totalSpent', operator: '>', value: 0 }],
    );
    setFormErr(null);
    setModalOpen(true);
  };

  useEffect(() => {
    const onAdd = () => openNew();
    window.addEventListener('crm:add-segment', onAdd as EventListener);
    return () => window.removeEventListener('crm:add-segment', onAdd as EventListener);
  }, []);

  const enriched = useMemo(() => {
    return segments.map((s) => {
      const members = segmentMembers(s, customers);
      const rev = members.reduce((sum, c) => sum + (c.totalSpent || 0), 0);
      const orders = members.reduce((sum, c) => sum + (c.totalOrders || 0), 0);
      return {
        seg: s,
        members,
        count: members.length,
        sharePct: customers.length > 0 ? Math.round((members.length / customers.length) * 100) : 0,
        revenue: rev,
        aov: orders > 0 ? rev / orders : 0,
      };
    });
  }, [segments, customers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ seg }) => {
      if (modeFilter === 'auto' && !seg.autoAssign) return false;
      if (modeFilter === 'manual' && seg.autoAssign) return false;
      if (!q) return true;
      return [seg.name, seg.type, seg.description, seg.criteria].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
  }, [enriched, modeFilter, search]);

  const totalMembers = filtered.reduce((s, r) => s + r.count, 0);
  const totalRevenue = filtered.reduce((s, r) => s + r.revenue, 0);
  const autoCount = segments.filter((s) => s.autoAssign).length;

  useEffect(() => {
    return registerExportProvider('segments', () => ({
      filename: 'crm-segments',
      headers: ['Segment', 'Type', 'Mode', 'Criteria', 'Members', 'Revenue', 'Avg Order'],
      rows: filtered.map(({ seg, count, revenue, aov }) => [
        seg.name,
        seg.type,
        seg.autoAssign ? 'Auto' : 'Manual',
        seg.criteria || seg.description,
        count,
        revenue,
        aov,
      ]),
    }));
  }, [filtered]);

  const draftRulePreview = useMemo(() => {
    if (!modalOpen || !autoAssign || rules.length === 0) return null;
    const matched = customers.filter((c) => rules.every((r) => evalSegmentRule(r, c)));
    const revenue = matched.reduce((s, c) => s + (c.totalSpent || 0), 0);
    return { count: matched.length, revenue };
  }, [modalOpen, autoAssign, rules, customers]);

  const handleSyncAll = () => {
    const autoSegs = segments.filter((s) => s.autoAssign);
    let updated = 0;
    for (const c of customers) {
      let matched: SegmentType = 'Regular';
      for (const s of autoSegs) {
        const hit =
          s.rules && s.rules.length > 0
            ? s.rules.every((r) => evalSegmentRule(r, c))
            : segmentMembers(s, [c]).length > 0;
        if (hit) {
          matched = s.type;
          break;
        }
      }
      if (c.segment !== matched) {
        updateCustomer(c.id, { segment: matched });
        updated += 1;
      }
    }
    push(
      updated > 0
        ? `Re-segmented ${updated} customer${updated === 1 ? '' : 's'} using live rules`
        : 'All customers already match their auto-segment rules',
    );
  };

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setFormErr('Segment name is required.');
      return;
    }
    const criteria =
      rules.length > 0
        ? rules.map((r) => `${r.field} ${r.operator} ${r.value}`).join(' · ')
        : 'Manual assignment';

    setSegmentsList((prev) => {
      if (editSeg) {
        return prev.map((s) =>
          s.id === editSeg.id
            ? { ...s, name: trimmed, type, description: description.trim(), criteria, autoAssign, rules }
            : s,
        );
      }
      const nextId = prev.reduce((m, s) => Math.max(m, s.id), 0) + 1;
      return [
        ...prev,
        {
          id: nextId,
          name: trimmed,
          type,
          description: description.trim(),
          criteria,
          customerCount: 0,
          totalRevenue: 0,
          avgOrderValue: 0,
          color: '#111111',
          autoAssign,
          rules,
        },
      ];
    });
    push(editSeg ? `Updated segment "${trimmed}"` : `Created segment "${trimmed}"`);
    setModalOpen(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Segments"
          value={String(segments.length)}
          delta=""
          positive
          hint={`${autoCount} auto-assigned · ${segments.length - autoCount} manual`}
          icon={LayoutGrid}
        />
        <StatCard
          label="Matched Customers"
          value={String(totalMembers)}
          delta=""
          positive
          hint={`Across ${customers.length} CRM profiles`}
          icon={Users}
        />
        <StatCard
          label="Cohort Revenue"
          value={rs(totalRevenue)}
          delta=""
          positive
          hint="Combined lifetime spend of matched guests"
          icon={Wallet}
        />
        <StatCard
          label="Auto Rule Engine"
          value={`${autoCount} Rules`}
          delta=""
          positive
          hint="Evaluated live on RFM spend & recency"
          icon={Sparkles}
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
            placeholder="Search segment name, type, or criteria..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <Popover open={modeOpen} onOpenChange={setModeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>
                {modeFilter === 'all'
                  ? 'All Modes'
                  : modeFilter === 'auto'
                  ? 'Auto-Assign'
                  : 'Manual Only'}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${modeOpen ? 'rotate-180' : ''}`}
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
                ['all', 'All Modes'],
                ['auto', 'Auto-Assign'],
                ['manual', 'Manual Only'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setModeFilter(k);
                  setModeOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  modeFilter === k ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        <button
          type="button"
          onClick={handleSyncAll}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Sync Customers
        </button>

        {segments.length < 4 && (
          <button
            type="button"
            onClick={() => {
              const added = restoreBuiltinSegments();
              push(added > 0 ? `Restored ${added} built-in segment(s)` : 'All built-in segments present');
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restore Built-Ins
          </button>
        )}
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: SEG_MIN_W }}
          >
            <ColGroup widths={SEG_COLS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Segment</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Type</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Criteria</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Members</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Revenue</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Avg Order</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Mode</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={SEG_COLS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No segments found" />
                  </td>
                </tr>
              ) : (
                filtered.map(({ seg, members, count, sharePct, revenue, aov }) => (
                  <tr
                    key={seg.id}
                    onClick={() => setInspectSeg({ seg, members })}
                    className="cursor-pointer transition-colors hover:bg-gray-50"
                  >
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-semibold text-gray-900">{seg.name}</p>
                      {seg.description && (
                        <p className="truncate text-[10px] text-gray-400">{seg.description}</p>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                          SEGMENT_TONE[seg.type] ?? SEGMENT_TONE.Custom
                        }`}
                      >
                        {seg.type}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle truncate text-gray-600" title={seg.criteria}>
                      {seg.criteria || '—'}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold tabular-nums text-gray-900">{count}</span>
                        <div className="h-1.5 w-12 overflow-hidden rounded-full bg-gray-100">
                          <div
                            className="h-full rounded-full bg-black"
                            style={{ width: `${Math.max(count > 0 ? 6 : 0, Math.min(100, sharePct))}%` }}
                          />
                        </div>
                        <span className="text-[10px] tabular-nums text-gray-400">{sharePct}%</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {rs(revenue)}
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                      {aov > 0 ? rs(aov) : '—'}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                        {seg.autoAssign ? 'Auto' : 'Manual'}
                      </span>
                    </td>
                    <td
                      className="px-3 py-2.5 text-right align-middle"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(seg)}
                          title="Edit segment"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100"
                        >
                          <img src="/icons/edit.png" alt="Edit" className="h-4 w-4 object-contain" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSegmentsList((prev) => prev.filter((x) => x.id !== seg.id));
                            push(`Deleted segment "${seg.name}"`);
                          }}
                          title="Delete segment"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-50"
                        >
                          <img src="/delete.png" alt="Delete" className="h-4 w-4 object-contain" />
                        </button>
                      </div>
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
              style={{ tableLayout: 'fixed', minWidth: SEG_MIN_W }}
            >
              <ColGroup widths={SEG_COLS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td />
                  <td className="text-gray-900">{totalMembers}</td>
                  <td className="text-gray-900">{rs(totalRevenue)}</td>
                  <td />
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Segment Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editSeg ? `Edit Segment — ${editSeg.name}` : 'Create Customer Segment'}
          subtitle="Define live RFM & attribute matching rules evaluated across CRM"
          maxWidth="540px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editSeg ? 'Save Changes' : 'Create Segment'}</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Segment Name *</FieldLabel>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Weekend VIPs"
                />
              </div>
              <div>
                <FieldLabel>Type</FieldLabel>
                <Select value={type} onChange={(e) => setType(e.target.value as SegmentDefType)}>
                  {SEGMENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <FieldLabel>Description</FieldLabel>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short note on who belongs in this cohort"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-gray-800">
              <input
                type="checkbox"
                checked={autoAssign}
                onChange={(e) => setAutoAssign(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 accent-black"
              />
              Auto-assign matching customers by rules
            </label>

            {autoAssign && (
              <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-800">Matching Rules (ALL must match)</span>
                  <button
                    type="button"
                    onClick={() =>
                      setRules((prev) => [...prev, { field: 'totalOrders', operator: '>=', value: 1 }])
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-gray-900 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Rule
                  </button>
                </div>
                {rules.map((r, idx) => (
                  <div key={idx} className="grid grid-cols-[1.4fr_0.7fr_1fr_auto] items-center gap-2">
                    <Select
                      value={r.field}
                      onChange={(e) =>
                        setRules((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, field: e.target.value as SegmentRule['field'] } : x,
                          ),
                        )
                      }
                    >
                      {RULE_FIELDS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </Select>
                    <Select
                      value={r.operator}
                      onChange={(e) =>
                        setRules((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? { ...x, operator: e.target.value as SegmentRule['operator'] }
                              : x,
                          ),
                        )
                      }
                    >
                      {RULE_OPS.map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </Select>
                    <Input
                      value={String(r.value)}
                      onChange={(e) =>
                        setRules((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? {
                                  ...x,
                                  value:
                                    r.field === 'city' || r.field === 'tags'
                                      ? e.target.value
                                      : Number(e.target.value) || 0,
                                }
                              : x,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      disabled={rules.length <= 1}
                      onClick={() => setRules((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                    >
                      <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                    </button>
                  </div>
                ))}
                {draftRulePreview && (
                  <div className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-3 py-2 text-xs">
                    <span className="text-gray-500">Live Rule Match Preview</span>
                    <span className="font-semibold tabular-nums text-gray-900">
                      {draftRulePreview.count} guest{draftRulePreview.count === 1 ? '' : 's'} · {rs(draftRulePreview.revenue)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {!editSeg && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-gray-500">Quick Restaurant Presets</p>
                <div className="flex flex-wrap gap-1.5">
                  {SEGMENT_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setName(p.name);
                        setType(p.type);
                        setDescription(p.description);
                        setAutoAssign(true);
                        setRules(p.rules);
                        setFormErr(null);
                      }}
                      className="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1 text-[11px] font-medium text-gray-700 transition-colors hover:bg-gray-100"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Inspect Cohort Members Modal */}
      {inspectSeg && (
        <Modal
          open={!!inspectSeg}
          onClose={() => setInspectSeg(null)}
          title={`${inspectSeg.seg.name} — Cohort (${inspectSeg.members.length})`}
          subtitle={inspectSeg.seg.criteria || inspectSeg.seg.description}
          maxWidth="660px"
          footer={
            <>
              {inspectSeg.members.length > 0 && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    downloadCsv(
                      `cohort-${inspectSeg.seg.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                      ['Name', 'Phone', 'Email', 'Segment', 'Health', 'Orders', 'Lifetime Spend', 'Points'],
                      inspectSeg.members.map((c) => [
                        c.name,
                        c.phone,
                        c.email,
                        c.segment,
                        healthOf(c).label,
                        c.totalOrders,
                        c.totalSpent,
                        c.loyaltyPoints,
                      ]),
                    );
                    push(`Exported ${inspectSeg.members.length} guests from ${inspectSeg.seg.name}`, 'success');
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Cohort CSV
                </Button>
              )}
              <Button variant="secondary" onClick={() => setInspectSeg(null)}>
                Close
              </Button>
            </>
          }
        >
          {inspectSeg.members.length === 0 ? (
            <div className="py-8 text-center text-xs text-gray-400">
              No customers currently match this segment.
            </div>
          ) : (
            <div className="space-y-3">
              {/* Cohort Retention Health + Bulk Bonus Points */}
              {(() => {
                const counts = { Healthy: 0, Cooling: 0, 'At Risk': 0, Dormant: 0, New: 0 };
                for (const m of inspectSeg.members) {
                  const lbl = healthOf(m).label as keyof typeof counts;
                  if (lbl in counts) counts[lbl] += 1;
                }
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-600">
                      <span>Healthy <strong className="text-gray-900">{counts.Healthy}</strong></span>
                      <span>·</span>
                      <span>Cooling <strong className="text-gray-900">{counts.Cooling}</strong></span>
                      <span>·</span>
                      <span>At Risk <strong className="text-amber-700">{counts['At Risk']}</strong></span>
                      <span>·</span>
                      <span>Dormant <strong className="text-red-600">{counts.Dormant}</strong></span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="1"
                        value={cohortBonus}
                        onChange={(e) => setCohortBonus(e.target.value)}
                        className="h-7 w-16 rounded-md border border-gray-200 bg-white px-2 text-xs tabular-nums text-gray-900 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const pts = Math.round(Number(cohortBonus));
                          if (!Number.isFinite(pts) || pts <= 0) return;
                          for (const m of inspectSeg.members) {
                            updateCustomer(m.id, { loyaltyPoints: (m.loyaltyPoints || 0) + pts });
                          }
                          push(`Granted +${pts} bonus pts to ${inspectSeg.members.length} guests in ${inspectSeg.seg.name}`, 'success');
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-black px-2.5 text-[11px] font-medium text-white hover:bg-neutral-800"
                      >
                        <Sparkles className="h-3 w-3" />
                        Grant Pts
                      </button>
                    </div>
                  </div>
                );
              })()}
            <div className="max-h-72 overflow-y-auto rounded-lg border border-gray-200">
              <table role="grid" className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[11px] text-white/90 shadow-sm">
                    <th className="px-3 py-2 font-medium">Customer</th>
                    <th className="px-3 py-2 font-medium">Health</th>
                    <th className="px-3 py-2 font-medium">Orders</th>
                    <th className="px-3 py-2 text-right font-medium">Lifetime Spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {inspectSeg.members.map((c) => {
                    const h = healthOf(c);
                    return (
                      <tr
                        key={c.id}
                        onClick={() => {
                          setInspectSeg(null);
                          setProfileCustomer(c);
                        }}
                        className="cursor-pointer hover:bg-gray-50"
                      >
                        <td className="px-3 py-2 font-medium text-gray-900">
                          {c.name}
                          {c.phone && <span className="ml-2 text-[11px] text-gray-400">{c.phone}</span>}
                        </td>
                        <td className="px-3 py-2">
                          <span className={`rounded-sm px-2 py-0.5 text-[10px] font-medium ${h.cls}`}>
                            {h.label}
                          </span>
                        </td>
                        <td className="px-3 py-2 tabular-nums text-gray-600">{c.totalOrders}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                          {rs(c.totalSpent)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </div>
          )}
        </Modal>
      )}

      {profileCustomer && (
        <CustomerProfileModal
          customer={profileCustomer}
          onClose={() => setProfileCustomer(null)}
          onEdit={() => setProfileCustomer(null)}
        />
      )}
    </div>
  );
}

/* ========================================================================== */
/*                             2. CUSTOMERS VIEW                              */
/* ========================================================================== */

type CustSort = 'spent' | 'orders' | 'debt' | 'points' | 'recent';

const CUST_SORT_OPTIONS: { key: CustSort; label: string }[] = [
  { key: 'spent', label: 'Sort: Lifetime Spend' },
  { key: 'orders', label: 'Sort: Most Orders' },
  { key: 'debt', label: 'Sort: Highest Credit' },
  { key: 'points', label: 'Sort: Loyalty Points' },
  { key: 'recent', label: 'Sort: Most Recent' },
];

const CUST_COLS = [215, 115, 95, 85, 72, 115, 130, 88, 96];
const CUST_MIN_W = CUST_COLS.reduce((a, b) => a + b, 0);

function CustomersView() {
  const customers = useCustomers();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [segFilter, setSegFilter] = useState<'all' | SegmentType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | CustomerStatus>('all');
  const [healthFilter, setHealthFilter] = useState<'all' | 'Healthy' | 'Cooling' | 'At Risk' | 'Dormant' | 'New'>('all');
  const [creditFilter, setCreditFilter] = useState<'all' | 'debt' | 'prepaid' | 'occasions'>('all');
  const [sortBy, setSortBy] = useState<CustSort>('spent');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);

  // 360° Profile Inspector
  const [inspectId, setInspectId] = useState<number | null>(null);
  const inspectCustomer = useMemo(
    () => (inspectId !== null ? customers.find((c) => c.id === inspectId) ?? null : null),
    [customers, inspectId],
  );

  // Add / Edit Customer modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [dob, setDob] = useState('');
  const [anniversary, setAnniversary] = useState('');
  const [segment, setSegment] = useState<SegmentType>('Regular');
  const [status, setStatus] = useState<CustomerStatus>('Active');
  const [creditLimit, setCreditLimit] = useState('0');
  const [allergies, setAllergies] = useState('');
  const [dietary, setDietary] = useState('');
  const [tags, setTags] = useState('');
  const [notes, setNotes] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const openNew = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setEmail('');
    setCity('');
    setAddress('');
    setDob('');
    setAnniversary('');
    setSegment('Regular');
    setStatus('Active');
    setCreditLimit('0');
    setAllergies('');
    setDietary('');
    setTags('');
    setNotes('');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    setInspectId(null);
    setEditing(c);
    setName(c.name);
    setPhone(c.phone);
    setEmail(c.email);
    setCity(c.city);
    setAddress(c.address);
    setDob(c.dateOfBirth ?? '');
    setAnniversary(c.anniversary ?? '');
    setSegment(c.segment);
    setStatus(c.status);
    setCreditLimit(String(c.creditLimit || 0));
    setAllergies(c.allergies.join(', '));
    setDietary(c.dietaryPreferences.join(', '));
    setTags(c.tags.join(', '));
    setNotes(c.notes);
    setFormErr(null);
    setModalOpen(true);
  };

  useEffect(() => {
    const onAdd = () => openNew();
    window.addEventListener('crm:add-customer', onAdd as EventListener);
    return () => window.removeEventListener('crm:add-customer', onAdd as EventListener);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = customers.filter((c) => {
      if (segFilter !== 'all' && c.segment !== segFilter) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (healthFilter !== 'all' && healthOf(c).label !== healthFilter) return false;
      if (creditFilter === 'debt' && c.creditBalance >= 0) return false;
      if (creditFilter === 'prepaid' && c.creditBalance <= 0) return false;
      if (creditFilter === 'occasions') {
        const b = daysUntilAnnualDate(c.dateOfBirth);
        const a = daysUntilAnnualDate(c.anniversary);
        const upcoming = (b !== null && b <= 14) || (a !== null && a <= 14);
        if (!upcoming) return false;
      }
      if (!q) return true;
      return [
        c.name,
        c.phone,
        c.email,
        c.city,
        c.segment,
        ...c.tags,
        ...c.allergies,
        ...c.dietaryPreferences,
      ].some((v) => (v || '').toLowerCase().includes(q));
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'orders') return b.totalOrders - a.totalOrders;
      if (sortBy === 'debt') {
        const ad = a.creditBalance < 0 ? Math.abs(a.creditBalance) : 0;
        const bd = b.creditBalance < 0 ? Math.abs(b.creditBalance) : 0;
        return bd - ad;
      }
      if (sortBy === 'points') return b.loyaltyPoints - a.loyaltyPoints;
      if (sortBy === 'recent') return (b.lastOrderDate ?? '').localeCompare(a.lastOrderDate ?? '');
      return b.totalSpent - a.totalSpent;
    });
  }, [customers, segFilter, statusFilter, healthFilter, creditFilter, sortBy, search]);

  useEffect(() => {
    return registerExportProvider('customers', () => ({
      filename: 'crm-customers',
      headers: ['Name', 'Phone', 'Email', 'City', 'Segment', 'Health', 'Orders', 'Lifetime Spend', 'Credit Balance', 'Credit Limit', 'Loyalty Points', 'Status'],
      rows: filtered.map((c) => [
        c.name,
        c.phone,
        c.email,
        c.city,
        c.segment,
        healthOf(c).label,
        c.totalOrders,
        c.totalSpent,
        c.creditBalance,
        c.creditLimit,
        c.loyaltyPoints,
        c.status,
      ]),
    }));
  }, [filtered]);

  const totals = useMemo(() => {
    const atRisk = customers.filter((c) => {
      const d = daysSince(c.lastOrderDate);
      return d !== null && d > 60;
    }).length;
    return {
      active: customers.filter((c) => c.status === 'Active').length,
      atRisk,
      spent: filtered.reduce((s, c) => s + (c.totalSpent || 0), 0),
      orders: filtered.reduce((s, c) => s + (c.totalOrders || 0), 0),
      debt: customers.reduce((s, c) => s + (c.creditBalance < 0 ? Math.abs(c.creditBalance) : 0), 0),
    };
  }, [customers, filtered]);

  const handleSave = () => {
    const norm = normalizePhone(phone);
    if (!name.trim()) {
      setFormErr('Customer name is required.');
      return;
    }
    if (!norm) {
      setFormErr('Enter a valid phone number.');
      return;
    }
    const patch = {
      name: name.trim(),
      phone: norm,
      email: email.trim(),
      city: city.trim(),
      address: address.trim(),
      dateOfBirth: dob || null,
      anniversary: anniversary || null,
      segment,
      status,
      creditLimit: Math.max(0, Number(creditLimit) || 0),
      allergies: parseTags(allergies),
      dietaryPreferences: parseTags(dietary),
      tags: parseTags(tags),
      notes: notes.trim(),
    };
    if (editing) {
      updateCustomer(editing.id, patch);
      push(`Updated customer "${patch.name}"`);
    } else {
      upsertCustomer(patch);
      push(`Saved customer "${patch.name}"`);
    }
    setModalOpen(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Customers"
          value={String(customers.length)}
          delta=""
          positive
          hint={`${totals.active} active · Click any row for 360° profile`}
          icon={Users}
        />
        <StatCard
          label="Lifetime Spend"
          value={rs(totals.spent)}
          delta=""
          positive
          hint={`${totals.orders} orders in view`}
          icon={Wallet}
        />
        <StatCard
          label="Outstanding Credit"
          value={rs(totals.debt)}
          delta=""
          positive={totals.debt === 0}
          hint="Unpaid customer credit balances"
          icon={HandCoins}
        />
        <StatCard
          label="Churn Watch"
          value={String(totals.atRisk)}
          delta=""
          positive={totals.atRisk === 0}
          hint="Customers inactive 60+ days"
          icon={AlertTriangle}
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
            placeholder="Search name, phone, city, tags, allergies..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {(() => {
          const activeCount =
            (segFilter !== 'all' ? 1 : 0) +
            (statusFilter !== 'all' ? 1 : 0) +
            (healthFilter !== 'all' ? 1 : 0) +
            (creditFilter !== 'all' ? 1 : 0) +
            (sortBy !== 'spent' ? 1 : 0);
          return (
            <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    activeCount > 0
                      ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                      : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Filters</span>
                  {activeCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-semibold">
                      {activeCount}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={6}
                className="z-[120] w-80 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-900">Filter &amp; Sort Guests</span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSegFilter('all');
                        setStatusFilter('all');
                        setHealthFilter('all');
                        setCreditFilter('all');
                        setSortBy('spent');
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Segment</label>
                      <select
                        value={segFilter}
                        onChange={(e) => setSegFilter(e.target.value as 'all' | SegmentType)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Segments</option>
                        {SEGMENT_TYPES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Status</label>
                      <select
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value as 'all' | CustomerStatus)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Statuses</option>
                        {CUSTOMER_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Retention Health</label>
                      <select
                        value={healthFilter}
                        onChange={(e) => setHealthFilter(e.target.value as typeof healthFilter)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Health</option>
                        <option value="Healthy">Healthy</option>
                        <option value="Cooling">Cooling</option>
                        <option value="At Risk">At Risk</option>
                        <option value="Dormant">Dormant</option>
                        <option value="New">New</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">Focus / Occasions</label>
                      <select
                        value={creditFilter}
                        onChange={(e) => setCreditFilter(e.target.value as typeof creditFilter)}
                        className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                      >
                        <option value="all">All Guests</option>
                        <option value="occasions">Upcoming Birthdays (14d)</option>
                        <option value="debt">With Credit Debt</option>
                        <option value="prepaid">Prepaid Wallet</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Sort By</label>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as CustSort)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {CUST_SORT_OPTIONS.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          );
        })()}
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: CUST_MIN_W }}
          >
            <ColGroup widths={CUST_COLS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Customer</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Phone</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Segment</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Health</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Orders</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Total Spent</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Credit / Limit</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={CUST_COLS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No customers found" />
                  </td>
                </tr>
              ) : (
                filtered.map((c) => {
                  const health = healthOf(c);
                  const debt = c.creditBalance < 0 ? Math.abs(c.creditBalance) : 0;
                  const util =
                    c.creditLimit > 0 ? Math.min(100, Math.round((debt / c.creditLimit) * 100)) : 0;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => setInspectId(c.id)}
                      className="cursor-pointer transition-colors hover:bg-gray-50"
                    >
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate font-semibold text-gray-900">{c.name}</p>
                          {c.allergies.length > 0 && (
                            <span
                              title={`Allergies: ${c.allergies.join(', ')}`}
                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500"
                            />
                          )}
                        </div>
                        <p className="truncate text-[10px] text-gray-400">
                          {c.tags.length > 0
                            ? c.tags.slice(0, 2).join(' · ')
                            : c.city || `Last visit: ${fmtDate(c.lastOrderDate)}`}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 align-middle font-mono text-[11px] text-gray-700">
                        {c.phone || '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                            SEGMENT_TONE[c.segment] ?? SEGMENT_TONE.Custom
                          }`}
                        >
                          {c.segment}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${health.cls}`}
                        >
                          {health.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {c.totalOrders}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {rs(c.totalSpent)}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <p
                          className={`font-semibold tabular-nums ${
                            debt > 0
                              ? 'text-red-600'
                              : c.creditBalance > 0
                              ? 'text-emerald-700'
                              : 'text-gray-400'
                          }`}
                        >
                          {debt > 0
                            ? `-${rs(debt)}`
                            : c.creditBalance > 0
                            ? `+${rs(c.creditBalance)}`
                            : '—'}
                        </p>
                        {c.creditLimit > 0 && debt > 0 && (
                          <div className="mt-1 h-1 w-20 overflow-hidden rounded-full bg-gray-100">
                            <div
                              className={`h-full rounded-full ${util >= 85 ? 'bg-red-600' : 'bg-amber-500'}`}
                              style={{ width: `${util}%` }}
                            />
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[c.status]}`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td
                        className="px-3 py-2.5 text-right align-middle"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            title="Edit customer"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100"
                          >
                            <img src="/icons/edit.png" alt="Edit" className="h-4 w-4 object-contain" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            title="Delete customer"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-50"
                          >
                            <img src="/delete.png" alt="Delete" className="h-4 w-4 object-contain" />
                          </button>
                        </div>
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
              style={{ tableLayout: 'fixed', minWidth: CUST_MIN_W }}
            >
              <ColGroup widths={CUST_COLS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td />
                  <td />
                  <td className="text-gray-900">{totals.orders}</td>
                  <td className="text-gray-900">{rs(totals.spent)}</td>
                  <td className="text-red-600">{totals.debt > 0 ? `-${rs(totals.debt)}` : '—'}</td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* 360° Customer Profile Modal */}
      {inspectCustomer && (
        <CustomerProfileModal
          customer={inspectCustomer}
          onClose={() => setInspectId(null)}
          onEdit={(c) => openEdit(c)}
        />
      )}

      {/* Add / Edit Customer Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editing ? `Edit Customer — ${editing.name}` : 'Add Customer'}
          subtitle="Full CRM profile synced across Till, Credit Ledger, Loyalty & WhatsApp"
          maxWidth="580px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editing ? 'Save Changes' : 'Add Customer'}</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Full Name *</FieldLabel>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ali Khan" />
              </div>
              <div>
                <FieldLabel>Phone *</FieldLabel>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0300-1234567" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Email</FieldLabel>
                <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ali@example.com" />
              </div>
              <div>
                <FieldLabel>City</FieldLabel>
                <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Lahore" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Segment</FieldLabel>
                <Select value={segment} onChange={(e) => setSegment(e.target.value as SegmentType)}>
                  {SEGMENT_TYPES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Status</FieldLabel>
                <Select value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)}>
                  {CUSTOMER_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Credit Limit (Rs)</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel>Address</FieldLabel>
                <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street / area" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Date of Birth</FieldLabel>
                <DateField value={dob} onChange={setDob} />
              </div>
              <div>
                <FieldLabel>Anniversary</FieldLabel>
                <DateField value={anniversary} onChange={setAnniversary} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Allergies</FieldLabel>
                <Input
                  value={allergies}
                  onChange={(e) => setAllergies(e.target.value)}
                  placeholder="Nuts, Dairy"
                />
              </div>
              <div>
                <FieldLabel>Dietary</FieldLabel>
                <Input
                  value={dietary}
                  onChange={(e) => setDietary(e.target.value)}
                  placeholder="Halal, Spicy"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Tags</FieldLabel>
                <Input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="Corporate, Regular"
                />
              </div>
              <div>
                <FieldLabel>Notes</FieldLabel>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Seating preferences, VIP notes..."
                />
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Confirm Delete Customer Modal */}
      {deleteTarget && (
        <Modal
          open
          onClose={() => setDeleteTarget(null)}
          title="Delete Customer"
          subtitle={`${deleteTarget.name} · ${deleteTarget.phone || 'No phone'}`}
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  deleteCustomer(deleteTarget.id);
                  push(`Deleted customer "${deleteTarget.name}"`);
                  setDeleteTarget(null);
                }}
              >
                Delete Customer
              </Button>
            </>
          }
        >
          <p className="text-xs text-gray-600">
            Delete <strong className="text-gray-900">{deleteTarget.name}</strong> and their associated CRM credit, feedback, and complaint records? This cannot be undone.
          </p>
        </Modal>
      )}
    </div>
  );
}

/* ========================================================================== */
/*                           3. CREDIT LEDGER VIEW                            */
/* ========================================================================== */

const ACC_COLS = [215, 115, 115, 110, 145, 110, 130];
const ACC_MIN_W = ACC_COLS.reduce((a, b) => a + b, 0);

const LEDGER_COLS = [110, 195, 145, 255, 120, 120, 115];
const LEDGER_MIN_W = LEDGER_COLS.reduce((a, b) => a + b, 0);

function CreditLedgerView() {
  const customers = useCustomers();
  const txns = useCreditTransactions();
  const orders = usePosOrders();
  const { push } = useToast();

  const [view, setView] = useState<'accounts' | 'transactions'>('accounts');
  const [viewOpen, setViewOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [accFilter, setAccFilter] = useState<'all' | 'debtors' | 'overlimit' | 'overdue30' | 'prepaid'>('all');
  const [accFilterOpen, setAccFilterOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | CreditType>('all');
  const [typeOpen, setTypeOpen] = useState(false);

  // Add Manual Transaction modal
  const [modalOpen, setModalOpen] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [txType, setTxType] = useState<CreditType>('Payment Received');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  // FIFO Settle Bill modal
  const [settleCustomer, setSettleCustomer] = useState<Customer | null>(null);
  const [fifoAmt, setFifoAmt] = useState('');
  const [fifoNote, setFifoNote] = useState('');

  const custById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const unpaidByPhone = useMemo(() => {
    const map = new Map<string, { count: number; owed: number; oldestDays: number }>();
    for (const o of orders) {
      const p = orderPhoneOf(o);
      if (!p) continue;
      const rows = creditInvoiceRows([o]);
      for (const r of rows) {
        if (r.balance <= 0) continue;
        const age = Math.max(0, Math.floor((Date.now() - o.createdAt) / 86_400_000));
        const cur = map.get(p) ?? { count: 0, owed: 0, oldestDays: 0 };
        cur.count += 1;
        cur.owed += r.balance;
        if (age > cur.oldestDays) cur.oldestDays = age;
        map.set(p, cur);
      }
    }
    return map;
  }, [orders]);

  useEffect(() => {
    const onAdd = () => {
      setCustomerId(customers[0] ? String(customers[0].id) : '');
      setTxType('Payment Received');
      setAmount('');
      setDescription('');
      setFormErr(null);
      setModalOpen(true);
    };
    window.addEventListener('crm:add-transaction', onAdd as EventListener);
    return () => window.removeEventListener('crm:add-transaction', onAdd as EventListener);
  }, [customers]);

  const accountRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter((c) => c.creditBalance !== 0 || c.creditLimit > 0)
      .filter((c) => {
        const debt = c.creditBalance < 0 ? Math.abs(c.creditBalance) : 0;
        const unpaid = unpaidByPhone.get(normalizePhone(c.phone));
        if (accFilter === 'debtors' && debt <= 0) return false;
        if (accFilter === 'overlimit' && !(c.creditLimit > 0 && debt > c.creditLimit)) return false;
        if (accFilter === 'overdue30' && !(debt > 0 && (unpaid?.oldestDays ?? 0) >= 30)) return false;
        if (accFilter === 'prepaid' && c.creditBalance <= 0) return false;
        return !q || [c.name, c.phone, c.segment].some((v) => v.toLowerCase().includes(q));
      })
      .sort((a, b) => a.creditBalance - b.creditBalance);
  }, [customers, accFilter, unpaidByPhone, search]);

  const fifoPreview = useMemo(() => {
    if (!settleCustomer) return null;
    const amt = Number(fifoAmt);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    const phone = normalizePhone(settleCustomer.phone);
    if (!phone) return null;
    return allocatePaymentToFifo(orders, phone, amt);
  }, [settleCustomer, fifoAmt, orders]);

  const filteredTxns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...txns]
      .sort((a, b) => b.id - a.id)
      .filter((t) => {
        if (typeFilter !== 'all' && t.type !== typeFilter) return false;
        if (!q) return true;
        const c = custById.get(t.customerId);
        return [c?.name ?? '', c?.phone ?? '', t.type, t.description, t.staffName, t.date].some((v) =>
          (v || '').toLowerCase().includes(q),
        );
      });
  }, [txns, typeFilter, search, custById]);

  const kpis = useMemo(() => {
    const totalDebt = customers.reduce((s, c) => s + (c.creditBalance < 0 ? Math.abs(c.creditBalance) : 0), 0);
    const totalPrepaid = customers.reduce((s, c) => s + (c.creditBalance > 0 ? c.creditBalance : 0), 0);
    const debtors = customers.filter((c) => c.creditBalance < 0).length;
    const txAmount = filteredTxns.reduce((s, t) => s + Math.abs(t.amount), 0);
    return { totalDebt, totalPrepaid, debtors, txAmount };
  }, [customers, filteredTxns]);

  useEffect(() => {
    return registerExportProvider('credit-ledger', () => {
      if (view === 'accounts') {
        return {
          filename: 'crm-credit-accounts',
          headers: ['Customer', 'Phone', 'Balance', 'Credit Limit', 'Unpaid Bills', 'Oldest Bill (Days)', 'Last Order'],
          rows: accountRows.map((c) => {
            const u = unpaidByPhone.get(normalizePhone(c.phone));
            return [
              c.name,
              c.phone,
              c.creditBalance,
              c.creditLimit,
              u ? `${u.count} (${u.owed})` : 0,
              u?.oldestDays ?? 0,
              c.lastOrderDate ?? '',
            ];
          }),
        };
      }
      return {
        filename: 'crm-credit-transactions',
        headers: ['Date', 'Customer', 'Type', 'Description', 'Amount', 'Balance After', 'Recorded By'],
        rows: filteredTxns.map((t) => [
          t.date,
          custById.get(t.customerId)?.name ?? `Customer #${t.customerId}`,
          t.type,
          formatCreditDescription(t),
          t.type === 'Credit Used' ? -Math.abs(t.amount) : Math.abs(t.amount),
          t.balanceAfter,
          t.staffName,
        ]),
      };
    });
  }, [view, accountRows, filteredTxns, unpaidByPhone, custById]);

  const handleSaveManual = () => {
    const cid = Number(customerId);
    const amt = Number(amount);
    if (!cid) {
      setFormErr('Select a customer.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormErr('Enter a positive amount.');
      return;
    }
    if (txType === 'Payment Received') {
      const res = settleCustomerBill({
        customerId: cid,
        orders,
        amount: amt,
        staffName: actorName(),
        description: description.trim() || 'Payment Received',
      });
      if (res.result.updatedOrders !== orders) setPosOrders(res.result.updatedOrders);
      push(`Settled ${rs(amt)} (FIFO allocated)`);
      setModalOpen(false);
      return;
    }
    const created = addCreditTransaction({
      customerId: cid,
      type: txType,
      amount: amt,
      description: description.trim() || `${txType} via CRM`,
      staffName: actorName(),
    });
    if (!created) {
      setFormErr('Transaction refused — customer may be blacklisted or over credit limit.');
      return;
    }
    push(`Recorded ${txType} (${rs(amt)})`);
    setModalOpen(false);
  };

  const handleConfirmFifo = () => {
    if (!settleCustomer) return;
    const amt = Number(fifoAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      push('Enter a valid positive amount.');
      return;
    }
    const res = settleCustomerBill({
      customerId: settleCustomer.id,
      orders,
      amount: amt,
      staffName: actorName(),
      description: fifoNote.trim() || 'FIFO Credit Settlement',
    });
    if (res.result.updatedOrders !== orders) setPosOrders(res.result.updatedOrders);
    push(`Settled ${rs(amt)} for ${settleCustomer.name}`);
    setSettleCustomer(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Credit Owed"
          value={rs(kpis.totalDebt)}
          delta=""
          positive={kpis.totalDebt === 0}
          hint={`${kpis.debtors} customer${kpis.debtors === 1 ? '' : 's'} with unpaid balance`}
          icon={HandCoins}
        />
        <StatCard
          label="Prepaid Credit"
          value={rs(kpis.totalPrepaid)}
          delta=""
          positive
          hint="Gift cards & advance wallet credit"
          icon={CreditCard}
        />
        <StatCard
          label="Ledger Entries"
          value={String(txns.length)}
          delta=""
          positive
          hint={`${filteredTxns.length} matching filter`}
          icon={Wallet}
        />
        <StatCard
          label="Filtered Volume"
          value={rs(kpis.txAmount)}
          delta=""
          positive
          hint="Gross ledger movement in view"
          icon={ReceiptText}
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
            placeholder={
              view === 'accounts'
                ? 'Search customer name or phone...'
                : 'Search customer, description, staff, or date...'
            }
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{view === 'accounts' ? 'Customer Accounts' : 'Transaction Ledger'}</span>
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
                ['accounts', 'Customer Accounts'],
                ['transactions', 'Transaction Ledger'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setView(k);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  view === k ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        {view === 'accounts' && (
          <Popover open={accFilterOpen} onOpenChange={setAccFilterOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                  accFilter !== 'all'
                    ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                    : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>
                  {accFilter === 'all'
                    ? 'Filters'
                    : accFilter === 'debtors'
                      ? 'Debtors Only'
                      : accFilter === 'overlimit'
                        ? 'Over Limit'
                        : accFilter === 'overdue30'
                          ? '30d+ Overdue'
                          : 'Prepaid'}
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={6}
              className="inv-no-scrollbar z-[120] w-auto min-w-[160px] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
            >
              {(
                [
                  { key: 'all', label: 'All Accounts' },
                  { key: 'debtors', label: 'Debtors Only' },
                  { key: 'overlimit', label: 'Over Credit Limit' },
                  { key: 'overdue30', label: '30d+ Overdue' },
                  { key: 'prepaid', label: 'Prepaid Wallet' },
                ] as const
              ).map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => {
                    setAccFilter(o.key);
                    setAccFilterOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                    accFilter === o.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}

        {view === 'transactions' && (
          <Popover open={typeOpen} onOpenChange={setTypeOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
              >
                <span>{typeFilter === 'all' ? 'All Types' : typeFilter}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-gray-400 transition-transform ${typeOpen ? 'rotate-180' : ''}`}
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={6}
              className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
            >
              {(['all', ...CREDIT_TYPES] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTypeFilter(t);
                    setTypeOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                    typeFilter === t ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {t === 'all' ? 'All Types' : t}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        {view === 'accounts' ? (
          <>
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table
                data-erp-table="true"
                className={`w-full border-collapse text-[12px]${accountRows.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: ACC_MIN_W }}
              >
                <ColGroup widths={ACC_COLS} />
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Customer</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Balance</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Credit Limit</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Utilization</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Unpaid Bills</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Last Order</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {accountRows.length === 0 ? (
                    <tr>
                      <td colSpan={ACC_COLS.length} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No active credit or prepaid accounts" />
                      </td>
                    </tr>
                  ) : (
                    accountRows.map((c) => {
                      const debt = c.creditBalance < 0 ? Math.abs(c.creditBalance) : 0;
                      const util =
                        c.creditLimit > 0 ? Math.min(100, Math.round((debt / c.creditLimit) * 100)) : 0;
                      const unpaid = unpaidByPhone.get(normalizePhone(c.phone));
                      return (
                        <tr key={c.id} className="transition-colors hover:bg-gray-50">
                          <td className="px-3 py-2.5 align-middle">
                            <p className="truncate font-semibold text-gray-900">{c.name}</p>
                            <p className="text-[10px] text-gray-400">{c.phone}</p>
                          </td>
                          <td
                            className={`px-3 py-2.5 align-middle font-semibold tabular-nums ${
                              debt > 0 ? 'text-red-600' : 'text-emerald-700'
                            }`}
                          >
                            {debt > 0 ? `-${rs(debt)}` : `+${rs(c.creditBalance)}`}
                          </td>
                          <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                            {c.creditLimit > 0 ? rs(c.creditLimit) : '—'}
                          </td>
                          <td className="px-3 py-2.5 align-middle">
                            {c.creditLimit > 0 && debt > 0 ? (
                              <div className="flex items-center gap-2">
                                <div className="h-1.5 w-14 overflow-hidden rounded-full bg-gray-100">
                                  <div
                                    className={`h-full rounded-full ${util >= 85 ? 'bg-red-600' : 'bg-black'}`}
                                    style={{ width: `${util}%` }}
                                  />
                                </div>
                                <span className="text-[11px] tabular-nums text-gray-500">{util}%</span>
                              </div>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                            {unpaid ? (
                              <div>
                                <span>
                                  {unpaid.count} ({rs(unpaid.owed)})
                                </span>
                                <p className={`text-[10px] leading-tight ${unpaid.oldestDays >= 30 ? 'text-red-600' : 'text-gray-400'}`}>
                                  {unpaid.oldestDays >= 60
                                    ? '60d+ overdue'
                                    : unpaid.oldestDays >= 31
                                      ? '31–60d'
                                      : unpaid.oldestDays >= 16
                                        ? '16–30d'
                                        : '0–15d'}
                                </p>
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-middle text-gray-500">
                            {fmtDate(c.lastOrderDate)}
                          </td>
                          <td className="px-3 py-2.5 text-right align-middle">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {debt > 0 && c.phone && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const msg = `Hello ${c.name}, friendly reminder regarding your outstanding balance of ${rs(debt)}${unpaid ? ` across ${unpaid.count} unpaid invoice${unpaid.count === 1 ? '' : 's'}` : ''}. Thank you!`;
                                    const url = clickToChatLink(c.phone, msg);
                                    if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                  }}
                                  title="Send WhatsApp payment reminder"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                                >
                                  <Send className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSettleCustomer(c);
                                  setFifoAmt(debt > 0 ? String(debt) : '');
                                  setFifoNote('');
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-black px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-neutral-800"
                              >
                                Settle
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {accountRows.length > 0 && (
              <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
                <table
                  data-erp-table="true"
                  className="w-full border-collapse text-[12px]"
                  style={{ tableLayout: 'fixed', minWidth: ACC_MIN_W }}
                >
                  <ColGroup widths={ACC_COLS} />
                  <tfoot className="font-semibold">
                    <tr className="tabular-nums">
                      <td className="text-gray-900">Total ({accountRows.length})</td>
                      <td className="text-red-600">-{rs(kpis.totalDebt)}</td>
                      <td />
                      <td />
                      <td />
                      <td />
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
                className={`w-full border-collapse text-[12px]${filteredTxns.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: LEDGER_MIN_W }}
              >
                <ColGroup widths={LEDGER_COLS} />
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Date</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Customer</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Type</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Description</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Amount</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Balance After</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Recorded By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredTxns.length === 0 ? (
                    <tr>
                      <td colSpan={LEDGER_COLS.length} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No credit transactions recorded" />
                      </td>
                    </tr>
                  ) : (
                    filteredTxns.map((t: CreditTransaction) => {
                      const c = custById.get(t.customerId);
                      return (
                        <tr key={t.id} className="transition-colors hover:bg-gray-50">
                          <td className="px-3 py-2.5 align-middle text-gray-700">{fmtDate(t.date)}</td>
                          <td className="px-3 py-2.5 align-middle">
                            <p className="truncate font-semibold text-gray-900">
                              {c?.name ?? `Customer #${t.customerId}`}
                            </p>
                            {c?.phone && <p className="text-[10px] text-gray-400">{c.phone}</p>}
                          </td>
                          <td className="px-3 py-2.5 align-middle">
                            <span
                              className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${CREDIT_TONE[t.type]}`}
                            >
                              {t.type}
                            </span>
                          </td>
                          <td
                            className="px-3 py-2.5 align-middle truncate text-gray-600"
                            title={formatCreditDescription(t)}
                          >
                            {formatCreditDescription(t)}
                          </td>
                          <td
                            className={`px-3 py-2.5 align-middle font-semibold tabular-nums ${
                              t.type === 'Credit Used' ? 'text-red-600' : 'text-emerald-700'
                            }`}
                          >
                            {t.type === 'Credit Used' ? '-' : '+'}
                            {rs(Math.abs(t.amount))}
                          </td>
                          <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                            {t.balanceAfter < 0
                              ? `-${rs(Math.abs(t.balanceAfter))}`
                              : rs(t.balanceAfter)}
                          </td>
                          <td className="px-3 py-2.5 text-right align-middle text-gray-500">
                            {t.staffName || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {filteredTxns.length > 0 && (
              <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
                <table
                  data-erp-table="true"
                  className="w-full border-collapse text-[12px]"
                  style={{ tableLayout: 'fixed', minWidth: LEDGER_MIN_W }}
                >
                  <ColGroup widths={LEDGER_COLS} />
                  <tfoot className="font-semibold">
                    <tr className="tabular-nums">
                      <td className="text-gray-900">Total ({filteredTxns.length})</td>
                      <td />
                      <td />
                      <td />
                      <td className="text-gray-900">{rs(kpis.txAmount)}</td>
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

      {/* FIFO Settlement Modal */}
      {settleCustomer && (
        <Modal
          open={!!settleCustomer}
          onClose={() => setSettleCustomer(null)}
          title={`Settle Credit (FIFO) — ${settleCustomer.name}`}
          subtitle="Allocates payment oldest-invoice-first across unpaid POS bills"
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setSettleCustomer(null)}>
                Cancel
              </Button>
              <Button onClick={handleConfirmFifo}>Confirm Settlement</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            <div>
              <FieldLabel>Amount Received (Rs) *</FieldLabel>
              <Input
                type="number"
                min="1"
                value={fifoAmt}
                onChange={(e) => setFifoAmt(e.target.value)}
                placeholder="0"
              />
            </div>
            <div>
              <FieldLabel>Reference / Note</FieldLabel>
              <Input
                value={fifoNote}
                onChange={(e) => setFifoNote(e.target.value)}
                placeholder="Cash / bank transfer reference..."
              />
            </div>
            {fifoPreview && (fifoPreview.allocations.length > 0 || fifoPreview.excess > 0) && (
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 text-xs space-y-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  Live FIFO Allocation Preview
                </p>
                {fifoPreview.allocations.map((a) => (
                  <div key={a.orderNumber} className="flex items-center justify-between">
                    <span className="font-mono text-gray-700">{invoiceLabel(a.orderNumber)}</span>
                    <span className="tabular-nums text-gray-900">
                      {rs(a.amountApplied)} → <strong>{a.resultingStatus}</strong>
                    </span>
                  </div>
                ))}
                {fifoPreview.excess > 0 && (
                  <div className="flex items-center justify-between border-t border-gray-200 pt-1.5 text-emerald-700">
                    <span>Overage → Prepaid Wallet</span>
                    <strong className="tabular-nums">+{rs(fifoPreview.excess)}</strong>
                  </div>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Add Transaction Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title="Record Credit Transaction"
          subtitle="Payments automatically settle unpaid invoices oldest-first (FIFO)"
          maxWidth="460px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSaveManual}>Save Transaction</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div>
              <FieldLabel>Customer *</FieldLabel>
              <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Select customer…</option>
                {customers.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} ({c.phone}) — Bal: {c.creditBalance < 0 ? '-' : ''}
                    {rs(Math.abs(c.creditBalance))}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Transaction Type</FieldLabel>
                <Select value={txType} onChange={(e) => setTxType(e.target.value as CreditType)}>
                  {CREDIT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Amount (Rs) *</FieldLabel>
                <Input
                  type="number"
                  min="1"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <FieldLabel>Description</FieldLabel>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Cash settled at counter, advance deposit, etc."
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ========================================================================== */
/*                               ROOT EXPORT                                  */
/* ========================================================================== */

export default function CRMModule({
  initialTab = 'customers',
}: {
  initialTab?: string;
  range?: RangeId;
}) {
  if (initialTab === 'segments') return <SegmentsView />;
  if (initialTab === 'credit-ledger') return <CreditLedgerView />;
  return <CustomersView />;
}
