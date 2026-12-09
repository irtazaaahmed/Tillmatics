'use client';

// Shared refund service.
//
// This is the SINGLE money-return path for the whole POS. The Refunds admin
// screen calls `finalizeRefund()` here; there is no second payment integration.
// The actual money-return (`processGatewayRefund`) writes straight back onto
// the linked order in the shared store, so a completed refund is immediately
// visible in Order History (its `classify()` already treats any order with a
// positive `refundAmount` as "Refunded").

import {
  setOrders,
  setRefunds,
  type PosOrder,
  type PosRefund,
  type RefundReason,
  type RefundMethod,
  type RefundStatus,
} from '@/lib/pos-store';

/* ------------------------------ Static config ----------------------------- */

export const REFUND_REASONS: { value: RefundReason; label: string }[] = [
  { value: 'wrong-item', label: 'Wrong item' },
  { value: 'complaint', label: 'Customer complaint' },
  { value: 'damaged', label: 'Damaged' },
  { value: 'other', label: 'Other' },
];

export const REFUND_REASON_LABEL: Record<RefundReason, string> = REFUND_REASONS.reduce(
  (acc, r) => {
    acc[r.value] = r.label;
    return acc;
  },
  {} as Record<RefundReason, string>,
);

export const REFUND_METHODS: { value: RefundMethod; label: string }[] = [
  { value: 'original', label: 'Original payment' },
  { value: 'cash', label: 'Cash' },
  { value: 'store-credit', label: 'Store credit' },
];

export const REFUND_METHOD_LABEL: Record<RefundMethod, string> = REFUND_METHODS.reduce(
  (acc, m) => {
    acc[m.value] = m.label;
    return acc;
  },
  {} as Record<RefundMethod, string>,
);

export const REFUND_STATUS_LABEL: Record<RefundStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  completed: 'Completed',
};

/** `REF-0007` style label from a raw refund number. */
export const refundLabel = (n: number) => `REF-${String(n).padStart(4, '0')}`;

/** The `${orderNumber}-${createdAt}` key Order History links refunds by. */
export const orderKeyOf = (o: PosOrder) => `${o.orderNumber}-${o.createdAt}`;

/* ------------------------------ Payment gateway ---------------------------- */

/**
 * The single gateway money-return call. Mirrors the cashier's in-transaction
 * refund/void: it accumulates `refundAmount` on the linked order, and for a
 * partial refund it flags the order and recomputes the remaining total. Runs
 * against the shared store so every screen (Order History included) reflects it.
 */
export function processGatewayRefund(orderKey: string, amount: number, isPartial: boolean) {
  setOrders((prev) =>
    prev.map((o) => {
      if (`${o.orderNumber}-${o.createdAt}` !== orderKey) return o;
      const priorRefund = (o.refundAmount as number) || 0;
      const totalRefunded = Math.min((o.total ?? 0), priorRefund + amount);
      const fullyRefunded = totalRefunded >= (o.total ?? 0) - 0.001;
      return {
        ...o,
        status: fullyRefunded ? 'REFUNDED' : o.status,
        refundAmount: totalRefunded,
        refundStatus: fullyRefunded ? 'FULL' : totalRefunded > 0 ? 'PARTIAL' : 'NONE',
        partiallyRefunded: !fullyRefunded && totalRefunded > 0,
        remainingTotal: Math.max(0, (o.total ?? 0) - totalRefunded),
        refundedAt: Date.now(),
        lastRefundedAt: Date.now(),
      } as PosOrder;
    }),
  );
}

/* ------------------------------ Refund workflow ---------------------------- */

let refundCounter = 0;
/** Monotonic refund number seeded off whatever is already stored. */
export function nextRefundNumber(existing: PosRefund[]): number {
  const max = existing.reduce((m, r) => Math.max(m, r.refundNumber), 1000);
  refundCounter = Math.max(refundCounter, max);
  refundCounter += 1;
  return refundCounter;
}

export interface NewRefundInput {
  order: PosOrder;
  amount: number;
  isPartial: boolean;
  lines?: PosRefund['lines'];
  reason: RefundReason;
  notes?: string;
  method: RefundMethod;
  requestedBy: string;
  refundNumber: number;
}

/** Create a new refund request in the `pending` state. */
export function createRefundRequest(input: NewRefundInput): PosRefund {
  const refund: PosRefund = {
    id: `rf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    refundNumber: input.refundNumber,
    orderKey: orderKeyOf(input.order),
    orderNumber: input.order.orderNumber,
    originalTotal: input.order.total ?? 0,
    amount: input.amount,
    isPartial: input.isPartial,
    lines: input.lines,
    reason: input.reason,
    notes: input.notes,
    method: input.method,
    status: 'pending',
    requestedBy: input.requestedBy,
    createdAt: Date.now(),
  };
  setRefunds((prev) => [refund, ...prev]);
  return refund;
}

/** Manager decision on a pending refund. */
export function decideRefund(id: string, decision: 'approved' | 'rejected', approvedBy?: string) {
  setRefunds((prev) =>
    prev.map((r) =>
      r.id === id ? { ...r, status: decision, approvedBy, decidedAt: Date.now() } : r,
    ),
  );
}

/**
 * Finalize an approved refund: run the gateway money-return and mark the refund
 * `completed`. This is the only place money actually moves.
 */
export function finalizeRefund(refund: PosRefund) {
  // 1) Money-return via the shared gateway (also links it to Order History).
  processGatewayRefund(refund.orderKey, refund.amount, refund.isPartial);

  // 2) Mark the refund completed.
  setRefunds((prev) =>
    prev.map((r) => (r.id === refund.id ? { ...r, status: 'completed', completedAt: Date.now() } : r)),
  );
}
