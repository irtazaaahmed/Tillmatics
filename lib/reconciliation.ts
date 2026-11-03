// Self-reconciliation for Finance → Reconciliation.
//
// There is no bank feed and no cash-drawer count in this app, so an outside
// statement cannot be reconciled against. What CAN be checked honestly is whether
// the system agrees with itself: the money the orders carry versus what the finance
// rollup reports, each refund against the order it came from, and each supplier's
// billed/paid/outstanding triangle. A non-zero variance here is a real bug in one
// of the two paths, which is exactly what this tab is for.
//
// Type-only imports, so `node --experimental-strip-types` can run the check without
// booting the stores.

import type { PosOrder, PosRefund } from '@/lib/pos-store';

export interface TenderRow {
  day: string;
  tickets: number;
  /** cash + card + online, summed straight off the order records for that day. */
  tenderSum: number;
  /** what `rollupByDay` reported for the same day. */
  rollupCollected: number;
  /** tenderSum − rollupCollected. Anything but 0 means the two paths disagree. */
  variance: number;
}

/**
 * `rawCollected` is the caller's own sum of the tenders on the orders it picked for
 * the day; `rollupCollected` is what the finance rollup says. They are computed by
 * different code over the same records, so a variance is a drift signal, not noise.
 */
export function reconcileTender(
  days: { day: string; orders: PosOrder[]; rollupCollected: number }[],
): TenderRow[] {
  return days.map(({ day, orders, rollupCollected }) => {
    const tenderSum = orders.reduce(
      (s, o) => s + (o.cash || 0) + (o.card || 0) + (o.online || 0),
      0,
    );
    return {
      day,
      tickets: orders.length,
      tenderSum: round2(tenderSum),
      rollupCollected: round2(rollupCollected),
      variance: round2(tenderSum - rollupCollected),
    };
  });
}

export interface RefundRow {
  refundNumber: number;
  orderNumber: number;
  method: string;
  status: string;
  requestedBy: string;
  amount: number;
  originalTotal: number;
  /** What the order itself records as given back (refund + reversal). */
  recordedOnOrder: number;
  /** Human-readable reason the row is broken, or null when it reconciles. */
  problem: string | null;
}

/**
 * Every refund must trace to an order and must not exceed what that order was worth.
 * The third check compares the order's own `refundAmount` / `reversalAmount` against
 * the **total of its completed refunds** — a refund written to the list without the
 * order being told leaves the two disagreeing forever, and one row cannot be judged
 * against an aggregate, so the aggregate is what is compared.
 *
 * Only `completed` status counts toward the order: `pending` and `rejected` have
 * never moved money, and `approved` is authorised but not yet paid out.
 */
export function reconcileRefunds(refunds: PosRefund[], orders: PosOrder[]): RefundRow[] {
  const completedByOrder = new Map<number, number>();
  for (const r of refunds) {
    if (r.status !== 'completed') continue;
    completedByOrder.set(
      r.orderNumber,
      round2((completedByOrder.get(r.orderNumber) ?? 0) + (r.amount || 0)),
    );
  }

  return refunds.map((r) => {
    const order = orders.find((o) => o.orderNumber === r.orderNumber);
    const recorded = order
      ? round2((order.refundAmount || 0) + (order.reversalAmount || 0))
      : 0;
    const amount = round2(r.amount || 0);
    const completedTotal = completedByOrder.get(r.orderNumber) ?? 0;

    let problem: string | null = null;
    if (!order) problem = 'No order with this number';
    else if (amount > round2(order.total || 0) + 0.01) problem = 'Refund is larger than the order total';
    else if (r.status === 'completed' && recorded + 0.01 < completedTotal) {
      problem = 'The order does not carry all of its completed refunds';
    }

    return {
      refundNumber: r.refundNumber,
      orderNumber: r.orderNumber,
      method: r.method,
      status: r.status,
      requestedBy: r.requestedBy,
      amount,
      originalTotal: round2(r.originalTotal || order?.total || 0),
      recordedOnOrder: recorded,
      problem,
    };
  });
}

export interface PayableRow {
  supplierId: number;
  name: string;
  billed: number;
  paid: number;
  outstanding: number;
  /** billed − paid − outstanding. 0 means the triangle closes. */
  variance: number;
}

/**
 * Takes the balances the caller already computed per supplier, so this module never
 * imports the inventory store. A non-zero variance means `computeSupplierBalance`
 * and the numbers on screen disagree for that supplier.
 */
export function reconcilePayables(
  balances: { supplierId: number; name: string; billed: number; paid: number; outstanding: number }[],
): PayableRow[] {
  return balances.map((b) => ({
    ...b,
    billed: round2(b.billed),
    paid: round2(b.paid),
    outstanding: round2(b.outstanding),
    variance: round2(b.billed - b.paid - b.outstanding),
  }));
}

export interface ReconciliationSummary {
  tenderRows: number;
  /** Days whose tender sum and rollup figure differ by more than a paisa. */
  tenderBreaks: number;
  refunds: number;
  refundBreaks: number;
  suppliers: number;
  payableBreaks: number;
  /** True only when every check closed — the tab's headline answer. */
  clean: boolean;
}

export function summarize(
  tender: TenderRow[],
  refunds: RefundRow[],
  payables: PayableRow[],
): ReconciliationSummary {
  const tenderBreaks = tender.filter((r) => Math.abs(r.variance) > 0.01).length;
  const refundBreaks = refunds.filter((r) => r.problem !== null).length;
  const payableBreaks = payables.filter((r) => Math.abs(r.variance) > 0.01).length;
  return {
    tenderRows: tender.length,
    tenderBreaks,
    refunds: refunds.length,
    refundBreaks,
    suppliers: payables.length,
    payableBreaks,
    clean: tenderBreaks === 0 && refundBreaks === 0 && payableBreaks === 0,
  };
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
