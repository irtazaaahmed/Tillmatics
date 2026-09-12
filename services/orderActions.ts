import { CompletedOrder } from '@/types/cashier';
import { normalizePhone } from '@/lib/crm-store';

export interface OrderActionResult {
  success: boolean;
  message: string;
  updatedOrder?: CompletedOrder;
}

/**
 * Reverse an order - only allowed if status is UNPAID, PARTIAL, or PAID
 * For PARTIAL orders: can do partial or full reversal
 * Records reversedAt and reversedBy for audit trail
 */
export function reverseOrder(
  order: CompletedOrder,
  cashierId: string,
  reversalType: 'PARTIAL' | 'FULL' = 'FULL',
  partialAmount?: number
): OrderActionResult {
  // VALIDATION: Check if order can be reversed. CANCELLED is included: a ticket
  // cancelled from the over-time alert is parked in Order History until the
  // cashier settles it one way or the other (Reverse or Refund).
  if (
    order.status !== 'UNPAID' &&
    order.status !== 'PARTIAL' &&
    order.status !== 'PAID' &&
    order.status !== 'CANCELLED'
  ) {
    return {
      success: false,
      message: `Cannot reverse ${order.status} order. Only UNPAID, PARTIAL, PAID, and CANCELLED orders can be reversed.`,
    };
  }

  // Ensure credit is set (default to 0 if not provided)
  const creditBalance = order.credit ?? 0;
  const amountReceived = order.amountReceived ?? (order.cash ?? 0) + (order.online ?? 0) + (order.card ?? 0);

  // Calculate reversed amount based on reversal type
  let reversalAmount = 0;
  let newStatus = order.status;
  
  if (reversalType === 'FULL') {
    // Full reversal: reverse all paid amount
    // A cancelled ticket may have collected nothing (UNPAID) or something
    // (PARTIAL/PAID before it was cancelled), so reverse whatever was received.
    reversalAmount =
      order.status === 'PARTIAL' || order.status === 'PAID' || order.status === 'CANCELLED'
        ? amountReceived
        : 0;
    newStatus = 'REVERSED';
  } else if (reversalType === 'PARTIAL' && partialAmount !== undefined) {
    // Partial reversal: reverse specified amount only
    reversalAmount = Math.min(partialAmount, amountReceived);
    // Keep status as PARTIAL for partial reversals
    newStatus = order.status;
  }

  // Create updated order with audit trail
  const updatedOrder: CompletedOrder = {
    ...order,
    status: newStatus,
    reversalAmount: reversalAmount,
    reversalStatus: reversalType,
    reversedAt: new Date(),
    reversedBy: cashierId,
    // For FULL reversal: clear credit balance
    // For PARTIAL reversal: keep credit balance unchanged (as per spec)
    credit: reversalType === 'FULL' ? 0 : creditBalance,
  };

  return {
    success: true,
    message: `Order #${order.orderNumber} ${reversalType.toLowerCase()} reversed successfully (Rs ${reversalAmount.toFixed(2)})`,
    updatedOrder,
  };
}

/**
 * Refund an order - allowed for PAID and PARTIAL orders (if no reversal exists)
 * For PARTIAL orders: can do partial or full refund
 * Records refundedAt, refundedBy, and refundAmount for audit trail
 */
export function refundOrder(
  order: CompletedOrder,
  cashierId: string,
  refundType: 'PARTIAL' | 'FULL' = 'FULL',
  partialAmount?: number
): OrderActionResult {
  // VALIDATION: Check if order can be refunded
  if (order.status !== 'PAID' && order.status !== 'PARTIAL' && order.status !== 'CANCELLED') {
    return {
      success: false,
      message: `Cannot refund ${order.status} order. Only PAID, PARTIAL, and CANCELLED orders can be refunded.`,
    };
  }

  // VALIDATION: Cannot refund if already reversed
  if (order.reversalStatus && order.reversalStatus !== 'NONE') {
    return {
      success: false,
      message: `Cannot refund order. This order has been reversed.`,
    };
  }

  // Ensure credit is set (default to 0 if not provided)
  const creditBalance = order.credit ?? 0;
  const amountReceived = order.amountReceived ?? (order.cash ?? 0) + (order.online ?? 0) + (order.card ?? 0);

  // Calculate refund amount based on refund type
  let refundAmount = 0;
  let newStatus = order.status;
  
  if (refundType === 'FULL') {
    // Full refund: refund all paid amount
    refundAmount =
      order.status === 'PARTIAL' || order.status === 'PAID' || order.status === 'CANCELLED'
        ? amountReceived
        : 0;
    newStatus = 'REFUNDED';
  } else if (refundType === 'PARTIAL' && partialAmount !== undefined) {
    // Partial refund: refund specified amount only
    refundAmount = Math.min(partialAmount, amountReceived);
    // Keep status as PARTIAL for partial refunds
    newStatus = order.status;
  }

  // Create updated order with audit trail
  const updatedOrder: CompletedOrder = {
    ...order,
    status: newStatus,
    refundAmount: refundAmount,
    refundStatus: refundType,
    refundedAt: new Date(),
    refundedBy: cashierId,
    // For FULL refund: clear credit balance
    // For PARTIAL refund: keep credit balance unchanged (as per spec)
    credit: refundType === 'FULL' ? 0 : creditBalance,
  };

  return {
    success: true,
    message: `Order #${order.orderNumber} ${refundType.toLowerCase()} refunded successfully (Rs ${refundAmount.toFixed(2)})`,
    updatedOrder,
  };
}

/**
 * Check if an order can be reversed
 * Allows UNPAID, PARTIAL, and PAID orders
 */
export function canReverseOrder(order: CompletedOrder): boolean {
  return (
    order.status === 'UNPAID' ||
    order.status === 'PARTIAL' ||
    order.status === 'PAID' ||
    order.status === 'CANCELLED'
  );
}

/**
 * Check if an order can be refunded
 * Allows both PAID and PARTIAL orders
 */
export function canRefundOrder(order: CompletedOrder): boolean {
  return order.status === 'PAID' || order.status === 'PARTIAL' || order.status === 'CANCELLED';
}

/**
 * Get reversal reason from audit trail
 */
export function getReversalInfo(order: CompletedOrder): string {
  if (!order.reversedAt || !order.reversedBy) {
    return 'Not reversed';
  }
  return `Reversed by ${order.reversedBy} on ${new Date(order.reversedAt).toLocaleString()}`;
}

/**
 * Get refund reason from audit trail
 */
export function getRefundInfo(order: CompletedOrder): string {
  if (!order.refundedAt || !order.refundedBy) {
    return 'Not refunded';
  }
  return `Refunded Rs ${order.refundAmount?.toFixed(2) || '0.00'} by ${order.refundedBy} on ${new Date(order.refundedAt).toLocaleString()}`;
}

/* ------------------------- Bulk credit settlement ------------------------ */

/**
 * Distribute a credit payment across a customer's outstanding credited orders,
 * oldest first (FIFO). The opened order is settled first; any remainder then
 * pays the customer's OTHER credited orders. An order only flips to PAID once
 * its OWN remaining credit reaches 0 — a bulk payment can therefore never
 * auto-pay an order that isn't fully covered (the old per-order math zeroed the
 * opened order's credit and marked it PAID no matter how much was still owed
 * elsewhere). Returns the FULL order list with touched orders replaced;
 * untouched entries keep their original references.
 */
export function allocateCreditPayment<T extends { credit?: number; cash?: number; card?: number; online?: number; paidCredit?: number; originalCredit?: number; status?: string; createdAt?: number }>(
  allOrders: T[],
  isTarget: (o: T, index: number) => boolean,
  phoneOf: (o: T) => string | undefined,
  paymentAmount: number,
  tender: { cash?: number; card?: number; online?: number } = {},
): T[] {
  const targetIdx = allOrders.findIndex(isTarget);
  if (targetIdx < 0 || paymentAmount <= 0) return allOrders;
  const target = allOrders[targetIdx];
  const pendingOf = (o: T) => Math.max(0, o.credit ?? 0);

  // 1. The opened order takes its own pending first.
  const appliedToTarget = Math.min(pendingOf(target), paymentAmount);
  let remaining = paymentAmount - appliedToTarget;

  const next = [...allOrders];
  next[targetIdx] = {
    ...target,
    credit: pendingOf(target) - appliedToTarget,
    paidCredit: (target.paidCredit ?? 0) + appliedToTarget,
    originalCredit: target.originalCredit ?? pendingOf(target),
    status: pendingOf(target) - appliedToTarget === 0 ? 'PAID' : 'PARTIAL',
    cash: (target.cash ?? 0) + (tender.cash ?? 0),
    card: (target.card ?? 0) + (tender.card ?? 0),
    online: (target.online ?? 0) + (tender.online ?? 0),
  } as T;

  // 2. Remainder pays the customer's other credited orders, oldest first.
  if (remaining > 0) {
    const targetPhone = normalizePhone(phoneOf(target) || '');
    const others = next
      .map((o, i) => ({ o, i }))
      .filter(
        ({ o, i }) =>
          i !== targetIdx &&
          targetPhone !== '' &&
          normalizePhone(phoneOf(o) || '') === targetPhone &&
          pendingOf(o) > 0 &&
          o.status !== 'CANCELLED' &&
          o.status !== 'REVERSED' &&
          o.status !== 'REFUNDED',
      )
      .sort((a, b) => (a.o.createdAt ?? 0) - (b.o.createdAt ?? 0));
    for (const { o, i } of others) {
      if (remaining <= 0) break;
      const pending = pendingOf(o);
      const applied = Math.min(pending, remaining);
      remaining -= applied;
      next[i] = {
        ...o,
        credit: pending - applied,
        paidCredit: (o.paidCredit ?? 0) + applied,
        status: pending - applied === 0 ? 'PAID' : 'PARTIAL',
      } as T;
    }
  }

  return next;
}
