'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import { ShoppingBag, CheckCircle2, Clock, Wallet, X } from 'lucide-react';
import { currency, StatCard } from '@/components/reports/report-ui';
import { getCurrency, usePosOrdersState, type PosOrder } from '@/lib/pos-store';
import {
  reverseOrder,
  refundOrder,
  canReverseOrder,
  canRefundOrder,
} from '@/services/orderActions';
import { reverseSaleDeduction, recordRefundWastage } from '@/lib/inventory-store';
import { reverseCustomerOrder, findCustomerByPhone, getCreditTransactions, normalizePhone, addCreditTransaction, settleCustomerBill, upsertCustomer, type Customer as CrmCustomer } from '@/lib/crm-store';
import { ReceiptUpdateService } from '@/services/receiptUpdateService';
import type { CompletedOrder } from '@/types/cashier';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  ORDER_TYPE_LABEL,
  orderLabel,
  dateLabel,
  timeLabel,
  SearchInput,
} from '@/components/operations/operations-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { actorName } from '@/lib/session-store';

/**
 * Order History — Operations screen.
 *
 * Rebuilt from scratch to mirror the cashier screen's Order History drawer, but
 * rendered as a table for the admin. It reads the SAME shared completed-orders
 * store the cashier writes to (`usePosOrders`), so every finalized sale, credit
 * ticket, reversal and refund shows up here the instant the cashier flow writes
 * it — this screen is read-only and never mutates that state.
 *
 * The classification, status colors, payment labels and "left to pay" figure
 * are lifted directly from the cashier's own history logic so a row here reads
 * exactly the way the cashier that rang it does.
 */

/* --------------------------- Cashier status logic ------------------------- */
//
// The cashier writes a widened status onto completed orders at runtime
// (PAID · UNPAID · PARTIAL · REVERSED · REFUNDED · CANCELLED), even though the
// base PosOrder type only enumerates the first four. We read it verbatim.

type HistStatus = 'PAID' | 'UNPAID' | 'PARTIAL' | 'REVERSED' | 'REFUNDED' | 'CANCELLED';

const statusOf = (o: PosOrder): HistStatus => (o.status as HistStatus) ?? 'UNPAID';

/**
 * A ticket renders as CREDITED only when credit was formally taken on it — the
 * Credit button or a ledger payment set `credit`/`paidCredit`, or the payment
 * method is credit. Money merely owed (Pay Now with no amount → credit = 0) is
 * a plain UNPAID bill, NOT credited — it stays out of the ledger until someone
 * presses Credit.
 */
const isCreditedOrder = (o: PosOrder): boolean => {
  const s = statusOf(o);
  return (s === 'UNPAID' || s === 'PARTIAL') && (
    (o.credit ?? 0) > 0 ||
    ((o.paidCredit as number) ?? 0) > 0 ||
    (o.paymentMethod as string) === 'credit'
  );
};

/** Soft tonal badge palette — background + text + status-dot color. */
const STATUS_PILL: Record<HistStatus, string> = {
  PAID: 'bg-emerald-600 text-white ring-1 ring-emerald-600',
  REFUNDED: 'bg-red-600 text-white ring-1 ring-red-600',
  REVERSED: 'bg-orange-600 text-white ring-1 ring-orange-600',
  PARTIAL: 'bg-amber-500 text-white ring-1 ring-amber-500',
  UNPAID: 'bg-amber-500 text-white ring-1 ring-amber-500',
  // A cancelled ticket reads as a plain red badge — nothing else about the row
  // changes; the cashier still decides Reverse or Refund from the actions cell.
  CANCELLED: 'bg-red-600 text-white ring-1 ring-red-600',
};

/** Matching dot color for each status. */
/** Order-type pill tones, mirroring the app-wide type accents. */
const TYPE_PILL: Record<PosOrder['orderType'], string> = {
  'dine-in': 'bg-blue-600 text-white ring-1 ring-blue-600',
  takeaway: 'bg-gray-700 text-white ring-1 ring-gray-700',
  delivery: 'bg-teal-600 text-white ring-1 ring-teal-600',
};

/** Payment method label, hidden for reversed / refunded rows (as on the cashier). */
const PAYMENT_TEXT: Record<PosOrder['paymentMethod'], string> = {
  cash: 'Cash',
  card: 'Card',
  online: 'Online',
  split: 'Split',
};

/** Order-type pill text, matching the cashier's DINE-IN / TAKEAWAY / DELIVERY. */
const typeText = (o: PosOrder) =>
  o.orderType === 'dine-in' ? 'Dine-In' : o.orderType === 'takeaway' ? 'Takeaway' : 'Delivery';

/**
 * Remaining balance on an open ticket — the cashier keeps `order.credit` in the
 * shared store as payments come in, so this reflects the live amount owed.
 */
function leftToPay(o: PosOrder): number {
  // Credit orders: return credit field (may be partial or full)
  // Non-credit orders: calculate from total minus payments
  if (o.credit != null && o.credit > 0) {
    return o.credit;
  }
  return Math.max(0, (o.total ?? 0) - (((o.cash as number) ?? 0) + ((o.card as number) ?? 0) + ((o.online as number) ?? 0)));
}

/* --------------------------------- Filters -------------------------------- */

type TypeFilter = 'ALL' | 'dine-in' | 'takeaway' | 'delivery';
type StatusFilter = 'ALL' | HistStatus | 'CREDITED';

const TYPE_OPTIONS = [
  { value: 'dine-in', label: 'Dine-In' },
  { value: 'takeaway', label: 'Takeaway' },
  { value: 'delivery', label: 'Delivery' },
];

const STATUS_OPTIONS = [
  { value: 'PAID', label: 'Paid' },
  { value: 'PARTIAL', label: 'Partial' },
  { value: 'UNPAID', label: 'Unpaid' },
  { value: 'CREDITED', label: 'Credited' },
  { value: 'REVERSED', label: 'Reversed' },
  { value: 'REFUNDED', label: 'Refunded' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

/* ---------------------------------- Screen -------------------------------- */

/** Stable identity for a completed order across the sorted/filtered rows. */
const keyOf = (o: PosOrder) => `${o.orderNumber}-${o.createdAt}`;

export default function OrderHistory({ range }: { range?: RangeId }) {
  // Live, shared source of truth — the exact collection the cashier writes to.
  // We take the writable tuple so an admin can settle an open ticket here and
  // have it flow straight back to the cashier's own history (two-way).
  const [orders, setOrders] = usePosOrdersState();

  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);

  // Payment modal state — mirrors the cashier's "Pay Now" history modal exactly.
  const [payOrder, setPayOrder] = useState<PosOrder | null>(null);
  const [payKey, setPayKey] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<'split' | 'cash' | 'online' | 'card'>('cash');
  const [payAmount, setPayAmount] = useState('');
  const [splitCash, setSplitCash] = useState('');
  const [splitOnline, setSplitOnline] = useState('');

  // Customer Credit History Drawer state (UI only — no credited-order logic).
  const [creditCustomer, setCreditCustomer] = useState<CrmCustomer | null>(null);
  const [creditDrawerOrder, setCreditDrawerOrder] = useState<PosOrder | null>(null);
  const [showCreditDrawer, setShowCreditDrawer] = useState(false);
  const [billPayAmount, setBillPayAmount] = useState('');

  // Settle the drawer customer's WHOLE outstanding bill: FIFO oldest-first
  // (oldest orders flip to PAID, the newest can stay PARTIAL, excess becomes
  // prepaid credit) with the ledger rows written by the shared helper — the
  // exact same path the CRM Credit Ledger's bulk payment uses, so orders and
  // ledger always agree no matter where the payment was taken.
  const payDrawerBill = (phone: string, totalOwed: number) => {
    const amount = parseFloat(billPayAmount) || totalOwed;
    setBillPayAmount('');
    if (!(amount > 0)) return;
    const cust = findCustomerByPhone(phone) || upsertCustomer({ phone });
    const { result } = settleCustomerBill({
      customerId: cust.id,
      orders,
      amount,
      staffName: actorName(),
      description: 'Bill payment (Order History drawer)',
    });
    if (result.allocations.length > 0) {
      setOrders(result.updatedOrders);
    }
  };

  // Amount still owed on the ticket being settled.
  const pending = payOrder ? leftToPay(payOrder) : 0;

  const openPayModal = (o: PosOrder) => {
    setPayOrder(o);
    setPayKey(keyOf(o));
    setPayMethod('cash');
    setPayAmount('');
    setSplitCash('');
    setSplitOnline('');
  };

  const closePayModal = () => {
    setPayOrder(null);
    setPayKey(null);
    setPayAmount('');
    setSplitCash('');
    setSplitOnline('');
  };

  // Apply a payment, using the SAME settlement math the cashier's Pay Now modal
  // runs, then write the updated order back into the shared store. Because both
  // screens read that store, the cashier history updates the instant we do.
  const settlePayment = () => {
    if (!payOrder || !payKey) return;
    let paymentAmount = 0;
    const tender: { cash?: number; card?: number; online?: number } = {};

    if (payMethod === 'split') {
      const cashAmount = parseFloat(splitCash) || 0;
      const onlineAmount = parseFloat(splitOnline) || 0;
      paymentAmount = cashAmount + onlineAmount;
      tender.cash = cashAmount;
      tender.online = onlineAmount;
    } else {
      paymentAmount = parseFloat(payAmount) || pending;
      if (payMethod === 'cash') tender.cash = paymentAmount;
      else if (payMethod === 'card') tender.card = paymentAmount;
      else if (payMethod === 'online') tender.online = paymentAmount;
    }

    // Plain settlement - a payment settles THIS order only (credit wiring
    // removed). Full coverage flips it to PAID; a short payment leaves it
    // PARTIAL with the remainder still owed on the ticket.
    if (paymentAmount <= 0) {
      closePayModal();
      return;
    }
    const target = orders.find((o) => keyOf(o) === payKey);
    const pendingOf = target ? Math.max(0, leftToPay(target)) : 0;
    const applied = Math.min(pendingOf, paymentAmount);
    const wasUnpaidNoCredit = target && target.status === 'UNPAID' && (target.credit == null || target.credit === 0);
    const phone = target ? ((target as any).customerPhone || (target as any).dineInPhone || (target as any).deliveryPhone || (target as any).takeawayPhone || (target as any).phone || (target as any).customer?.phone) : null;

    // DYNAMIC CREDIT CONVERSION: if the order is UNPAID with no credit yet
    // (created via Pay Now without amount) and has a customer phone, convert
    // it to a credit order before settlement so it shows CREDITED badge and
    // receipt displays credit lines. Write "Credit Used" to ledger FIRST and
    // only flip the order if the write actually landed — a rejected write
    // (credit limit / blacklisted) must never create order debt with no
    // balance behind it.
    let converted = false;
    if (wasUnpaidNoCredit && phone && pendingOf > 0) {
      const cust = findCustomerByPhone(phone) || upsertCustomer({ phone });
      if (cust) {
        converted = !!addCreditTransaction({
          customerId: cust.id,
          type: 'Credit Used',
          amount: pendingOf,
          description: `Order #${target.orderNumber} converted to credit in Order History`,
          orderId: target.orderNumber,
          staffName: actorName(),
        });
        if (!converted) {
          alert(`Credit conversion rejected for Order #${target.orderNumber} — check the customer's credit status. The ticket stays ${target.status}.`);
        }
      }
    }

    setOrders((prev) =>
      prev.map((o) => {
        if (keyOf(o) !== payKey) return o;
        const remaining = Math.max(0, pendingOf - applied);
        // If converting UNPAID→CREDITED, set credit and originalCredit before payment
        const needsConversion = converted;
        const settled = {
          ...o,
          status: remaining <= 0 ? ('PAID' as const) : ('PARTIAL' as const),
          cash: (o.cash ?? 0) + (tender.cash ?? 0),
          card: (o.card ?? 0) + (tender.card ?? 0),
          online: (o.online ?? 0) + (tender.online ?? 0),
          credit: needsConversion ? remaining : (o.credit != null ? remaining : undefined),
          originalCredit: needsConversion ? pendingOf : (o as any).originalCredit,
          paidCredit: ((o.paidCredit as number) ?? 0) + (needsConversion || o.credit != null ? applied : 0),
        };
        return settled as PosOrder;
      }),
    );

    // If the ticket carried credit (or was just converted), sync payment to ledger
    const hadOrGotCredit = (target && target.credit != null && target.credit > 0) || converted;
    if (target && hadOrGotCredit && applied > 0 && phone) {
      const cust = findCustomerByPhone(phone) || upsertCustomer({ phone });
      if (cust) {
        const payTxn = addCreditTransaction({
          customerId: cust.id,
          type: 'Payment Received',
          amount: applied,
          description: `Order #${target.orderNumber} credit settled in Order History`,
          orderId: target.orderNumber,
          staffName: actorName(),
        });
        if (!payTxn) {
          alert(`Payment ledger write rejected for Order #${target.orderNumber} — the ticket is settled but the CRM ledger row was NOT recorded. Check the customer's status.`);
        }
      }
    }

    closePayModal();
  };


  // Reverse an order — identical to the cashier's Reverse action, including the
  // side-effects the cashier runs so both paths stay in sync. Runs the shared
  // `reverseOrder` service (FULL reversal), returns the consumed stock to its
  // original FIFO batches (`reverseSaleDeduction`), updates the stored receipt,
  // then writes the record back to the shared store so the cashier history
  // reflects it too.
  const handleReverse = async (o: PosOrder) => {
    const order = o as unknown as CompletedOrder;
    const result = reverseOrder(order, actorName());
    if (!result.success || !result.updatedOrder) {
      alert(result.message);
      return;
    }

    // REVERSAL RETURNS STOCK: put the exact consumed ingredient quantities back
    // into their original FIFO batches (refunds deliberately do NOT do this —
    // refunded food is assumed already made). Same call the cashier makes.
    // Guarded: a cancelled ticket may have no recorded sale deduction to undo,
    // and that must not stop the order from being reversed.
    if (order.id != null) {
      try {
        reverseSaleDeduction(order.id, actorName());
      } catch (error) {
        console.error('[v0] Stock return skipped on reverse:', error);
      }
    }

    // Revert customer spend in CRM
    const custPhone = (order as any).customerPhone || (order as any).dineInPhone || (order as any).deliveryPhone || (order as any).takeawayPhone;
    if (custPhone) {
      try {
        reverseCustomerOrder({
          orderNumber: Number(order.orderNumber),
          phone: custPhone,
          total: order.total || 0,
          staffName: actorName(),
        });
      } catch (error) {
        console.error('[crm] Customer reversal skipped on reverse:', error);
      }
    }

    // COMMIT FIRST. The status write is the source of truth and must not depend
    // on the receipt patch below succeeding — a ticket cancelled from the live
    // order / over-time drawer has no stored receipt, and awaiting that patch
    // first meant a throw could strand the row as CANCELLED forever.
    const updated = result.updatedOrder as unknown as PosOrder;
    const key = keyOf(o);
    setOrders((prev) => prev.map((x) => (keyOf(x) === key ? updated : x)));

    // Best-effort receipt sync, matching the cashier.
    try {
      const delay = ReceiptUpdateService.getRecommendedDelay(order.status, result.updatedOrder.status);
      await ReceiptUpdateService.updateReceiptWithDelay(order, result.updatedOrder, { delayMs: delay });
    } catch (error) {
      console.error('[v0] Receipt sync failed after reverse (order still reversed):', error);
    }
  };

  // Refund an order — identical to the cashier's Refund action, including the
  // side-effects. Runs the shared `refundOrder` service (FULL refund → status
  // REFUNDED, credit 0), records the refunded portion as wastage against the
  // order's consumed stock (`recordRefundWastage`, proportional to the amount
  // refunded), updates the stored receipt, then writes the record back to the
  // shared store so both histories agree.
  const handleRefund = async (o: PosOrder) => {
    const order = o as unknown as CompletedOrder;
    const result = refundOrder(order, actorName());
    if (!result.success || !result.updatedOrder) {
      alert(result.message);
      return;
    }

    // REFUND RECORDS WASTAGE: refunded food is assumed already made, so the
    // consumed stock is written off proportionally to the amount refunded —
    // the same ratio math the cashier uses.
    if (order.id != null) {
      const paidAmount =
        order.amountReceived ?? ((order.cash ?? 0) + (order.online ?? 0) + (order.card ?? 0));
      const refundRatio = paidAmount > 0 ? (result.updatedOrder.refundAmount ?? 0) / paidAmount : 1;
      const refundedAt = result.updatedOrder.refundedAt;
      // Guarded for the same reason as the reversal path: a cancelled ticket may
      // have no consumed stock on record, which must not block the refund.
      try {
        recordRefundWastage(
          order.id,
          `${order.id}-${refundedAt instanceof Date ? refundedAt.getTime() : Date.now()}`,
          refundRatio,
          actorName(),
        );
      } catch (error) {
        console.error('[v0] Wastage record skipped on refund:', error);
      }
    }

    // COMMIT FIRST — same reasoning as handleReverse above: a cancelled ticket
    // has no receipt to patch, and that must never abort the refund.
    const updated = result.updatedOrder as unknown as PosOrder;
    const key = keyOf(o);
    setOrders((prev) => prev.map((x) => (keyOf(x) === key ? updated : x)));

    // Best-effort receipt sync, matching the cashier.
    try {
      const delay = ReceiptUpdateService.getRecommendedDelay(order.status, result.updatedOrder.status);
      await ReceiptUpdateService.updateReceiptWithDelay(order, result.updatedOrder, { delayMs: delay });
    } catch (error) {
      console.error('[v0] Receipt sync failed after refund (order still refunded):', error);
    }
  };

  // The header's day window, applied once here so the KPI strip and the table
  // below it always describe the same set of tickets. Falls back to the
  // human-readable timestamp for a row whose epoch is missing, the same way
  // lib/pos-analytics.ts reads an order's time.
  const scoped = useMemo(() => {
    const period = getListWindow(range);
    if (!period) return orders;
    return orders.filter((o) => {
      const t = o.createdAt || Date.parse(o.timestamp) || 0;
      return t >= period.start && t <= period.end;
    });
  }, [orders, range]);

  const rows = useMemo(() => {
    return [...scoped]
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .filter((o) => {
        if (typeFilter !== 'ALL' && o.orderType !== typeFilter) return false;
        if (statusFilter !== 'ALL') {
          if (statusFilter === 'CREDITED') {
            if (!isCreditedOrder(o)) return false;
          } else if (statusOf(o) !== statusFilter) {
            return false;
          }
        }
        if (search) {
          const q = search.replace(/\D/g, '');
          const num = String(o.orderNumber ?? '').padStart(5, '0');
          if (q && !num.includes(q)) return false;
        }
        return true;
      });
  }, [scoped, typeFilter, statusFilter, search]);

  // The banner's Export writes the rows the Period window and the type / status /
  // search filters leave on screen — the same set the KPI strip above counts. Money
  // is raw, and the screen's `—` placeholders become empty cells.
  useEffect(
    () =>
      registerExportProvider('order-history', () => ({
        filename: 'order-history',
        headers: ['Order', 'Date', 'Time', 'Type', 'Items', 'Payment', 'Total', 'Outstanding', 'Status'],
        rows: rows.map((o) => {
          const status = statusOf(o);
          const showPayment = status !== 'REVERSED' && status !== 'REFUNDED';
          const owed = status === 'UNPAID' || status === 'PARTIAL' ? leftToPay(o) : 0;
          const d = new Date(o.createdAt);
          const pad = (n: number) => String(n).padStart(2, '0');
          return [
            orderLabel(o.orderNumber),
            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
            `${pad(d.getHours())}:${pad(d.getMinutes())}`,
            typeText(o),
            (o.items || []).length,
            showPayment ? PAYMENT_TEXT[o.paymentMethod] ?? o.paymentMethod : '',
            o.total ?? 0,
            owed,
            isCreditedOrder(o) && status === 'UNPAID'
              ? 'Credited'
              : `${status.charAt(0)}${status.slice(1).toLowerCase()}`,
          ];
        }),
      })),
    [rows],
  );

  // KPI figures — derived from the same shared orders store the table reads, so
  // the summary above always matches the rows below. Sales/outstanding exclude
  // reversed and refunded tickets, mirroring how the cashier reports them.
  const stats = useMemo(() => {
    const total = scoped.length;
    let paid = 0;
    let outstanding = 0;
    let owed = 0;
    let sales = 0;
    for (const o of scoped) {
      const s = statusOf(o);
      if (s === 'PAID') paid += 1;
      if (s === 'UNPAID' || s === 'PARTIAL') {
        outstanding += 1;
        owed += leftToPay(o);
      }
      if (s !== 'REVERSED' && s !== 'REFUNDED' && s !== 'CANCELLED') {
        sales += o.total ?? 0;
      }
    }
    return { total, paid, outstanding, owed, sales };
  }, [scoped]);

  const kpis = [
    { label: 'Total Orders', value: String(stats.total), delta: '', positive: true, hint: 'All recorded tickets', icon: ShoppingBag },
    { label: 'Paid', value: String(stats.paid), delta: '', positive: true, hint: 'Fully settled orders', icon: CheckCircle2 },
    { label: 'Outstanding', value: String(stats.outstanding), delta: '', positive: false, hint: `${currency(stats.owed)} left to collect`, icon: Clock },
    { label: 'Total Sales', value: currency(stats.sales), delta: '', positive: true, hint: 'Excludes reversed & refunded', icon: Wallet },
  ];

  return (
    <div className="flex h-full flex-col gap-4">
      {/* KPIs */}
      {/* Fluid auto-fit track: cards reflow at every width (1 → 2 → 3 → 4 up)
          instead of jumping only at the lg breakpoint. */}
      <div className="grid w-full grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search order #…"
          className="min-w-[220px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 outline-none placeholder:text-gray-400 transition-colors focus:border-gray-400"
        />
        <div className="w-40">
          <FloatingSelect
            placeholder="All Type"
            clearLabel="All Type"
            value={typeFilter === 'ALL' ? '' : typeFilter}
            onChange={(v) => setTypeFilter((v || 'ALL') as TypeFilter)}
            options={TYPE_OPTIONS}
            hideCheck
            hideSelectedHighlight
            filterTrigger
          />
        </div>
        <div className="w-40">
          <FloatingSelect
            placeholder="All Status"
            clearLabel="All Status"
          value={statusFilter === 'ALL' ? '' : statusFilter}
          onChange={(v) => setStatusFilter((v || 'ALL') as StatusFilter)}
          options={STATUS_OPTIONS}
          hideCheck
          hideSelectedHighlight
          filterTrigger
        />
        </div>
      </div>

      {/*
        The table stays mounted whether or not there are rows, exactly as the Live
        Orders board does it: when nothing is there, the message renders as a
        spanning row inside the scrollable body — centred vertically in the table —
        instead of replacing the whole table with a standalone empty card.
      */}
      <>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 shadow-sm">
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table className={`w-full min-w-[760px] border-collapse text-[12px]${rows.length === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-white/90 shadow-sm">
                  <th className="px-3 py-3 text-[12px] font-normal">Order #</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Date</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Time</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Type</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Items</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Payment</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Total</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Status</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-0 align-middle">
                      <LiveEmptyState
                        filtered={orders.length > 0}
                        glyphSrc="/history.png"
                        title="No Order History Yet"
                        filteredTitle="No matching orders"
                        body="Your completed orders and transactions will appear here as the cashier finalizes them."
                        filteredBody="No orders match the current filters."
                        bodyClassName="max-w-2xl"
                      />
                    </td>
                  </tr>
                )}
                {rows.map((o) => {
                  const key = `${o.orderNumber}-${o.createdAt}`;
                  const status = statusOf(o);
                  const open = openKey === key;
                  const items = o.items || [];
                  const showPayment = status !== 'REVERSED' && status !== 'REFUNDED';
                  const owed = status === 'UNPAID' || status === 'PARTIAL' ? leftToPay(o) : 0;

                  return (
                    <Fragment key={key}>
                      <tr
                        onClick={() => setOpenKey(open ? null : key)}
                        className={`group cursor-pointer text-center transition-colors [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 ${
                          open ? 'bg-gray-50' : 'bg-white hover:bg-gray-50/70'
                        }`}
                      >
                        <td className="px-3 py-3">
                          <span className="inline-flex items-center rounded-md px-2 py-1 text-[12px] font-normal tabular-nums text-gray-800">
                            {orderLabel(o.orderNumber)}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-[12px] text-gray-600">{dateLabel(o.createdAt)}</td>
                        <td className="px-3 py-3 text-[12px] text-gray-600">{timeLabel(o.createdAt)}</td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-flex w-24 items-center justify-center rounded-md px-2.5 py-1 text-[12px] font-normal ${TYPE_PILL[o.orderType]}`}
                          >
                            {typeText(o)}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-center">
                          <span className="inline-flex min-w-6 items-center justify-center text-[12px] font-normal tabular-nums text-gray-600">
                            {String(items.length).padStart(2, '0')}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-[12px] text-gray-700">
                          {showPayment ? PAYMENT_TEXT[o.paymentMethod] : '—'}
                        </td>
                        <td className="px-3 py-3 text-center text-[12px] font-normal tabular-nums text-gray-900">
                          {currency(o.total ?? 0)}
                          {owed > 0 && (
                            <p className="text-[10px] font-bold text-orange-600">
                              Left: {getCurrency().symbol} {owed.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          {(() => {
                            const isCredited = isCreditedOrder(o);
                            const pillClass = isCredited && status === 'UNPAID'
                              ? 'bg-blue-600 text-white ring-1 ring-blue-600'
                              : STATUS_PILL[status];
                            const pillLabel = isCredited && status === 'UNPAID'
                              ? 'Credited'
                              : status.charAt(0) + status.slice(1).toLowerCase();
                            return (
                              <span
                                className={`inline-flex w-24 items-center justify-center rounded-md px-2.5 py-1 text-[12px] font-normal ${pillClass}`}
                              >
                                {pillLabel}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center justify-center gap-2">
                            {/* Same action set / same button design as the cashier
                                order history — hidden once reversed or refunded. */}
                            {status !== 'REVERSED' && status !== 'REFUNDED' ? (
                              <TooltipProvider>
                                <div className="flex gap-1 items-center">

                                  {/* Pay Button — same green pill as the cashier */}
                                  {(status === 'UNPAID' || status === 'PARTIAL') && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openPayModal(o);
                                      }}
                                      className="rounded-lg bg-green-600 px-2 py-1.5 text-[10px] font-semibold uppercase text-white transition-colors hover:bg-green-700"
                                    >
                                      Pay Now
                                    </button>
                                  )}

                                  {/* Reverse Button — same icon + tooltip as the cashier */}
                                  {canReverseOrder(o as unknown as CompletedOrder) && (
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleReverse(o);
                                          }}
                                          className="cursor-pointer rounded-lg border border-gray-300 px-1.5 py-1.5 text-orange-600 transition-all duration-150 hover:bg-orange-50"
                                        >
                                          <img
                                            src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/reverse-blrLGrCSLfi9kHQ8MLmPG8Mt7iqjXE.png"
                                            alt="Reverse"
                                            className="h-4 w-4 brightness-0 saturate-200"
                                            style={{
                                              filter:
                                                'invert(42%) sepia(89%) saturate(1474%) hue-rotate(2deg) brightness(104%) contrast(104%)',
                                            }}
                                          />
                                        </button>
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        <p>Reverse Order</p>
                                      </TooltipContent>
                                    </Tooltip>
                                  )}

                                  {/* Refund Button — same icon + tooltip as the cashier */}
                                  {canRefundOrder(o as unknown as CompletedOrder) && (
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleRefund(o);
                                          }}
                                          className="cursor-pointer rounded-lg border border-gray-300 px-1.5 py-1.5 text-red-600 transition-all duration-150 hover:bg-red-50"
                                        >
                                          <img
                                            src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png"
                                            alt="Refund"
                                            className="h-4 w-4"
                                          />
                                        </button>
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        <p>Refund Order ({getCurrency().symbol} {o.total.toFixed(2)})</p>
                                      </TooltipContent>
                                    </Tooltip>
                                  )}
                                </div>
                              </TooltipProvider>
                            ) : (
                              <span className="text-gray-300">—</span>
                            )}
                          </div>
                        </td>
                      </tr>

                      {open && (
                        <tr className="bg-gray-50">
                          <td colSpan={9} className="border-l-2 border-gray-900 px-3 pb-4 pt-2">
                            <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                              Order Items
                            </p>
                            {items.length === 0 ? (
                              <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-sm text-gray-500">
                                No items on this order.
                              </p>
                            ) : (
                              <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
                                {items.map((it) => (
                                  <li key={it.id} className="flex items-start gap-3 px-3 py-2.5 transition-colors hover:bg-gray-50">
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium text-gray-900">
                                <span className="mr-1.5 font-bold tabular-nums text-red-600">
                                  ({String(it.quantity).padStart(2, '0')})
                                </span>
                                {it.name}
                              </span>
                                      {it.notes && (
                                        <span className="mt-0.5 block text-xs text-gray-500">{it.notes}</span>
                                      )}
                                    </span>
                                    <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">
                                      {currency((it.total ?? it.price * it.quantity) || 0)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
      </>

      {/* Payment Modal — same UI/flow as the cashier's Pay Now history modal. */}
      {payOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={closePayModal}
        >
          <div
            className="h-auto w-full max-w-md overflow-y-auto rounded-lg bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between rounded-t-lg bg-black px-4 py-[15px] text-white">
              <h2 className="ml-1 text-[14px] font-bold text-white">
                Payment · {orderLabel(payOrder.orderNumber)}
              </h2>
              <button
                onClick={closePayModal}
                className="text-lg text-white transition-colors hover:text-gray-300"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            {/* Content */}
            <div className="min-h-96 space-y-3 px-6 pb-1 pt-5">
              {/* Pending amount */}
              <div className="-mt-2 mb-4 rounded-lg bg-white px-5 py-2 text-center text-black">
                <p className="mb-1 text-[11px] font-semibold tracking-widest text-gray-600">
                  PENDING AMOUNT
                </p>
                <p className="text-xl font-bold">{getCurrency().symbol} {pending.toFixed(2)}</p>
              </div>


              {/* Method tabs */}
              <div className="flex gap-2 rounded-lg border-2 border-gray-200 p-1">
                {(['split', 'cash', 'online', 'card'] as const).map((method) => (
                  <button
                    key={method}
                    onClick={() => setPayMethod(method)}
                    className={`flex-1 rounded-lg px-3 py-2.5 text-xs font-semibold transition-all duration-200 ${
                      payMethod === method
                        ? 'bg-black text-white'
                        : 'bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {method === 'cash'
                      ? 'Cash'
                      : method === 'card'
                        ? 'Card'
                        : method === 'split'
                          ? 'Split'
                          : 'Online'}
                  </button>
                ))}
              </div>

              {/* Single-tender inputs (cash / card / online) */}
              {payMethod !== 'split' && (
                <div className="space-y-3">
                  <div>
                    <p className="mb-2 text-[11px] font-semibold tracking-wide text-gray-700">
                      QUICK AMOUNTS
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {[pending.toFixed(2), '500', '1000'].map((amt) => (
                        <button
                          key={amt}
                          onClick={() => setPayAmount(amt)}
                          className="rounded-lg border-2 border-gray-200 px-3.5 py-2.5 text-xs font-semibold transition-all duration-150 hover:border-gray-400 hover:bg-gray-50 hover:shadow-md"
                        >
                          {getCurrency().symbol} {Number(amt).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="mb-2 flex items-center justify-between text-[11px] font-semibold tracking-wide text-gray-700">
                      <span>AMOUNT TO PAY</span>
                      {payAmount && (
                        <span
                          className={
                            parseFloat(payAmount) > pending
                              ? 'text-green-600'
                              : parseFloat(payAmount) < pending
                                ? 'text-red-600'
                                : 'text-gray-600'
                          }
                        >
                          {parseFloat(payAmount) > pending
                            ? `(Excess: ${getCurrency().symbol} ${(parseFloat(payAmount) - pending).toFixed(2)})`
                            : parseFloat(payAmount) < pending
                              ? `(Remaining: ${getCurrency().symbol} ${(pending - parseFloat(payAmount)).toFixed(2)})`
                              : ''}
                        </span>
                      )}
                    </p>
                    <input
                      type="number"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      placeholder={`Max: ${pending.toFixed(2)}`}
                      className="w-full rounded-lg border-2 border-gray-200 px-3.5 py-2.5 text-xs transition-all focus:border-black focus:outline-none focus:ring-4 focus:ring-gray-200"
                    />
                  </div>
                </div>
              )}

              {/* Split inputs (cash + online) */}
              {payMethod === 'split' && (
                <div className="space-y-2">
                  <div className="flex gap-3">
                    <div className="flex-1">
                      <p className="mb-2 text-[11px] font-semibold tracking-wide text-gray-700">
                        CASH
                      </p>
                      <input
                        type="number"
                        value={splitCash}
                        onChange={(e) => setSplitCash(e.target.value)}
                        placeholder="Enter cash amount"
                        className="w-full rounded-lg border-2 border-gray-200 px-3.5 py-2.5 text-xs transition-all focus:border-black focus:outline-none focus:ring-4 focus:ring-gray-200"
                      />
                    </div>
                    <div className="flex-1">
                      <p className="mb-2 text-[11px] font-semibold tracking-wide text-gray-700">
                        ONLINE
                      </p>
                      <input
                        type="number"
                        value={splitOnline}
                        onChange={(e) => setSplitOnline(e.target.value)}
                        placeholder="Enter online amount"
                        className="w-full rounded-lg border-2 border-gray-200 px-3.5 py-2.5 text-xs transition-all focus:border-black focus:outline-none focus:ring-4 focus:ring-gray-200"
                      />
                    </div>
                  </div>
                  {(() => {
                    const cash = parseFloat(splitCash) || 0;
                    const online = parseFloat(splitOnline) || 0;
                    const paid = cash + online;
                    const remaining = pending - paid;
                    return (
                      <div
                        className={`rounded-lg border-2 p-[11px] ${
                          remaining > 0
                            ? 'border-orange-200 bg-orange-50'
                            : 'border-green-200 bg-green-50'
                        }`}
                      >
                        <div className="mb-[7px] flex justify-between text-[11px] text-gray-700">
                          <span className="font-medium">Total Paid</span>
                          <span className="font-semibold">{getCurrency().symbol} {paid.toFixed(2)}</span>
                        </div>
                        <div
                          className={`flex justify-between text-[11px] font-bold ${
                            remaining > 0 ? 'text-orange-700' : 'text-green-700'
                          }`}
                        >
                          <span>{remaining > 0 ? 'Pending' : 'Excess'}</span>
                          <span>{getCurrency().symbol} {Math.abs(remaining).toFixed(2)}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Actions */}
              <div className="flex gap-2 pb-4 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    // Credit = tag the whole outstanding amount as credited (same
                    // completion path as Pay Now, but no money tendered): the order
                    // keeps UNPAID status yet carries credit, so the history table
                    // shows CREDITED, the Credit History drawer lists it, and a
                    // "Credit Used" row lands in the CRM ledger. Any amount typed
                    // into the modal is ignored — Credit always credits the full
                    // remaining, matching the cashier's checkout payment modal.
                    if (!payOrder || !payKey) return;
                    const target = orders.find((o) => keyOf(o) === payKey) ?? payOrder;
                    const pendingOf = Math.max(0, leftToPay(target));
                    if (pendingOf <= 0) {
                      closePayModal();
                      return;
                    }
                    const phone =
                      (target as any).customerPhone ||
                      (target as any).dineInPhone ||
                      (target as any).deliveryPhone ||
                      (target as any).takeawayPhone ||
                      (target as any).phone ||
                      (target as any).customer?.phone ||
                      null;
                    if (!phone) {
                      alert('Customer phone is required for a credit sale — the Credit Ledger tracks dues per customer.');
                      return;
                    }
                    const wasUnpaidNoCredit = target.status === 'UNPAID' && (target.credit == null || target.credit === 0);
                    const cust = findCustomerByPhone(phone) || upsertCustomer({ phone });
                    // Ledger row FIRST — only tag the ticket credited if the
                    // balance actually moved (same contract as the cashier's
                    // Credit button and the settlePayment path above).
                    const creditTxn = cust
                      ? addCreditTransaction({
                          customerId: cust.id,
                          type: 'Credit Used',
                          amount: pendingOf,
                          description: wasUnpaidNoCredit
                            ? `Order #${target.orderNumber} converted to credit in Order History`
                            : `Order #${target.orderNumber} credited in Order History`,
                          orderId: target.orderNumber,
                          staffName: actorName(),
                        })
                      : undefined;
                    if (!creditTxn) {
                      alert(`Credit rejected for Order #${target.orderNumber} — check the customer's credit status. The ticket stays as is.`);
                      closePayModal();
                      return;
                    }
                    setOrders((prev) =>
                      prev.map((o) =>
                        keyOf(o) === payKey
                          ? {
                              ...o,
                              credit: pendingOf,
                              originalCredit: (o as any).originalCredit ?? pendingOf,
                            }
                          : o,
                      ),
                    );
                    closePayModal();
                  }}
                  className="flex-1 py-2.5 px-3 border-2 border-gray-200 hover:border-black rounded-lg font-semibold text-xs transition-all duration-150 text-black hover:bg-gray-50"
                >
                  Credit
                </button>
                <button
                  onClick={settlePayment}
                  className="flex-1 rounded-lg bg-black px-3 py-2.5 text-xs font-semibold text-white transition-all duration-150 hover:bg-gray-900"
                >
                  Pay Now
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Customer Credit History Drawer */}
      {showCreditDrawer && creditDrawerOrder && (() => {
        const orderPhone = (creditDrawerOrder as any).customerPhone || creditDrawerOrder.dineInPhone || (creditDrawerOrder as any).deliveryPhone || (creditDrawerOrder as any).takeawayPhone || '';
        const liveCust = orderPhone ? findCustomerByPhone(orderPhone) : undefined;
        const targetCust = liveCust || creditCustomer || {
          id: 0,
          name: `Customer (...${orderPhone.slice(-4)})`,
          email: '',
          phone: orderPhone,
          avatar: 'CP',
          dateOfBirth: null,
          anniversary: null,
          address: '',
          city: '',
          zipCode: '',
          segment: 'New' as const,
          totalOrders: 0,
          totalSpent: 0,
          averageOrderValue: 0,
          lastOrderDate: null,
          lastVisitDate: null,
          favoriteItems: [],
          dietaryPreferences: [],
          allergies: [],
          creditBalance: -(creditDrawerOrder.credit || leftToPay(creditDrawerOrder)),
          creditLimit: 200,
          loyaltyPoints: 0,
          referralCount: 0,
          notes: '',
          tags: [],
          createdAt: new Date().toISOString().split('T')[0],
          status: 'Active' as const,
        };
        const custNorm = normalizePhone(targetCust.phone);
        const custOrders = orders
          .filter((o) => {
            const p1 = normalizePhone((o as any).dineInPhone || '');
            const p2 = normalizePhone((o as any).deliveryPhone || '');
            const p3 = normalizePhone((o as any).takeawayPhone || '');
            const p4 = normalizePhone((o as any).customerPhone || '');
            return [p1, p2, p3, p4].some((p) => p && (p === custNorm || p.endsWith(custNorm) || custNorm.endsWith(p)));
          })
          .slice(0, 50);
        const custTxns = getCreditTransactions()
          .filter(
            (t) =>
              (targetCust.id > 0 && t.customerId === targetCust.id) ||
              (custNorm && normalizePhone(t.description || '').includes(custNorm)),
          )
          .slice(0, 50);

        return (
          <>
            <div
              className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px]"
              onClick={() => {
                setShowCreditDrawer(false);
                setCreditDrawerOrder(null);
                setCreditCustomer(null);
              }}
            />
            <div
              className="fixed inset-0 z-50 flex justify-end"
              onClick={() => {
                setShowCreditDrawer(false);
                setCreditDrawerOrder(null);
                setCreditCustomer(null);
              }}
            >
              <div
                className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl transition-all"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header */}
                <div className="flex shrink-0 items-center justify-between bg-black px-5 py-4 text-white">
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-xs font-bold">
                      {targetCust.avatar || 'CP'}
                    </div>
                    <div>
                      <h2 className="text-sm font-bold leading-tight">
                        Customer (...{targetCust.phone.slice(-4)})
                      </h2>
                      <p className="text-[11px] text-white/70">Phone: {targetCust.phone || 'Unknown'}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setShowCreditDrawer(false);
                      setCreditDrawerOrder(null);
                      setCreditCustomer(null);
                    }}
                    className="text-lg text-white/70 transition-colors hover:text-white"
                  >
                    ✕
                  </button>
                </div>

                {/* Stats Header Card */}
                <div
                  className={`shrink-0 border-b px-5 py-3 ${
                    targetCust.creditBalance < 0
                      ? 'bg-red-50'
                      : targetCust.creditBalance > 0
                      ? 'bg-emerald-50'
                      : 'bg-gray-50'
                  }`}
                >
                  <div className="mb-2 flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 text-[9px] font-bold uppercase ${
                        targetCust.segment === 'VIP'
                          ? 'bg-purple-100 text-purple-700'
                          : targetCust.segment === 'Regular'
                          ? 'bg-blue-100 text-blue-700'
                          : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {targetCust.segment}
                    </span>
                    {targetCust.address && (
                      <span className="truncate text-[10px] text-gray-500">{targetCust.address}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg border border-gray-100 bg-white px-2 py-1.5 text-center">
                      <p className="text-[9px] uppercase tracking-wide text-gray-400">Orders</p>
                      <p className="text-sm font-bold text-gray-900">{targetCust.totalOrders}</p>
                    </div>
                    <div className="rounded-lg border border-gray-100 bg-white px-2 py-1.5 text-center">
                      <p className="text-[9px] uppercase tracking-wide text-gray-400">Total Spent</p>
                      <p className="text-sm font-bold text-gray-900">
                        {getCurrency().symbol} {Math.floor(targetCust.totalSpent)}
                      </p>
                    </div>
                    <div
                      className={`rounded-lg border px-2 py-1.5 text-center ${
                        targetCust.creditBalance < 0
                          ? 'border-red-200 bg-red-100'
                          : targetCust.creditBalance > 0
                          ? 'border-emerald-200 bg-emerald-100'
                          : 'border-gray-100 bg-white'
                      }`}
                    >
                      <p className="text-[9px] uppercase tracking-wide text-gray-500">Balance</p>
                      <p
                        className={`text-sm font-bold ${
                          targetCust.creditBalance < 0
                            ? 'text-red-600'
                            : targetCust.creditBalance > 0
                            ? 'text-emerald-600'
                            : 'text-gray-500'
                        }`}
                      >
                        {targetCust.creditBalance < 0 ? '−' : '+'} Rs{' '}
                        {Math.abs(targetCust.creditBalance).toFixed(0)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Pay Bill — settles the customer's whole outstanding balance
                    FIFO (oldest orders clear first) and updates the ledger. */}
                {(() => {
                  // Mirrors the FIFO walker's "owed" rule in lib/crm-store.ts:
                  // credit === 0 (Pay Now without amount) is a plain unpaid bill
                  // the walker skips, so it stays out of this bulk total too —
                  // settle it per-order via its own Pay Now button instead.
                  const totalOwed = custOrders.reduce((sum, o) => {
                    const s = statusOf(o);
                    if (s !== 'UNPAID' && s !== 'PARTIAL') return sum;
                    return o.credit !== 0 ? sum + leftToPay(o) : sum;
                  }, 0);
                  if (totalOwed <= 0 || !targetCust.phone) return null;
                  return (
                    <div className="shrink-0 border-b bg-gray-50 px-5 py-3">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          value={billPayAmount}
                          onChange={(e) => setBillPayAmount(e.target.value)}
                          placeholder={`Total owed: ${getCurrency().symbol} ${totalOwed.toFixed(0)}`}
                          className="flex-1 rounded-lg border-2 border-gray-200 bg-white px-3 py-2 text-xs text-gray-900 outline-none transition-all focus:border-black"
                        />
                        <button
                          onClick={() => payDrawerBill(targetCust.phone, totalOwed)}
                          className="rounded-lg bg-black px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-gray-900"
                        >
                          Pay Bill
                        </button>
                      </div>
                      <p className="mt-1.5 text-[10px] text-gray-500">
                        Oldest orders clear first; a short payment leaves the newest order partial.
                        Leave empty to pay the full {getCurrency().symbol} {totalOwed.toFixed(0)}.
                      </p>
                    </div>
                  );
                })()}

                {/* Body Content */}
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                  {/* Recent Orders */}
                  <div>
                    <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-gray-400">
                      Recent Orders ({custOrders.length})
                    </p>
                    {custOrders.length === 0 ? (
                      <p className="py-4 text-center text-xs text-gray-400">
                        No orders recorded for this customer yet.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {custOrders.map((o, idx) => {
                          const bp = `BP-${String(o.orderNumber).padStart(5, '0')}`;
                          const oCredit = o.credit ?? leftToPay(o);
                          return (
                            <div
                              key={idx}
                              className="rounded-lg border border-gray-200 bg-gray-50/70 p-3"
                            >
                              <div className="mb-1 flex items-center justify-between">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-bold text-gray-900">{bp}</span>
                                  <span className="rounded bg-gray-200 px-1.5 py-0.5 text-[9px] text-gray-600">
                                    {o.orderType}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {(() => {
                                    // A credit order prints as CREDITED here (the
                                    // ledger's own Recent Orders list), never as
                                    // the raw UNPAID/PARTIAL ticket status —
                                    // mirroring the history table's badge rule.
                                    const st = statusOf(o);
                                    const isCredited =
                                      st === 'UNPAID' &&
                                      ((o.credit ?? 0) > 0 ||
                                        ((o.paidCredit as number) ?? 0) > 0 ||
                                        (o.paymentMethod as string) === 'credit');
                                    return (
                                      <span
                                        className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                          isCredited
                                            ? 'bg-blue-600 text-white'
                                            : STATUS_PILL[st]
                                        }`}
                                      >
                                        {isCredited ? 'CREDITED' : o.status}
                                      </span>
                                    );
                                  })()}
                                  <span className="text-xs font-bold text-gray-900">
                                    {getCurrency().symbol} {Math.floor(o.total || 0)}
                                  </span>
                                </div>
                              </div>
                              {o.items && o.items.length > 0 && (
                                <p className="truncate text-[10px] text-gray-500">
                                  {o.items.slice(0, 3).map((it: any) => `${it.quantity}× ${it.name}`).join(', ')}
                                  {o.items.length > 3 ? ` +${o.items.length - 3} more` : ''}
                                </p>
                              )}
                              {oCredit > 0 && (
                                <p className="mt-1 text-[10px] font-bold text-red-500">
                                  Udhaar (Credited): {getCurrency().symbol} {oCredit.toFixed(2)}
                                </p>
                              )}
                              <p className="mt-0.5 text-[9px] text-gray-400">
                                {o.timestamp || dateLabel(o.createdAt)}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Credit Ledger */}
                  {custTxns.length > 0 && (
                    <div>
                      <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-gray-400">
                        Credit Ledger ({custTxns.length})
                      </p>
                      <div className="space-y-1.5">
                        {custTxns.map((txn) => (
                          <div
                            key={txn.id}
                            className="flex items-start justify-between rounded-lg border border-gray-100 bg-white p-2.5 shadow-sm"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-gray-800">
                                {txn.orderId
                                  ? `Invoice #BP-${String(txn.orderId).padStart(5, '0')}`
                                  : txn.type}
                              </p>
                              <p className="truncate text-[10px] text-gray-400">
                                {txn.date} · {txn.description}
                              </p>
                            </div>
                            <div className="ml-2 shrink-0 text-right">
                              <p
                                className={`text-xs font-bold ${
                                  txn.amount < 0 ? 'text-red-600' : 'text-emerald-600'
                                }`}
                              >
                                {txn.amount < 0 ? '−' : '+'} {getCurrency().symbol} {Math.abs(txn.amount).toFixed(0)}
                              </p>
                              <p className="text-[10px] text-gray-400">
                                Bal {getCurrency().symbol} {txn.balanceAfter.toFixed(0)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        );
      })()}
    </div>
  );
}
