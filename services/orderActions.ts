import type { CompletedOrder } from '@/types/cashier';
import { getCurrency } from '@/lib/pos-store';

export interface ActionableOrder {
  id?: string;
  orderNumber: string | number;
  total: number;
  status: CompletedOrder['status'];
  amountReceived?: number;
  cash?: number;
  online?: number;
  card?: number;
  credit?: number;
  reversalAmount?: number;
  reversalStatus?: 'NONE' | 'PARTIAL' | 'FULL';
  reversedAt?: Date | number;
  reversedBy?: string;
  refundAmount?: number;
  refundStatus?: 'NONE' | 'PARTIAL' | 'FULL';
  refundedAt?: Date | number;
  refundedBy?: string;
}

export interface OrderActionResult<T extends ActionableOrder = ActionableOrder> {
  success: boolean;
  message: string;
  updatedOrder?: T;
}

/** Amount tendered toward the bill — change money excluded, never returnable. */
function cappedReturnAmount(amountReceived: number, total: number, priorReturned: number): number {
  return Math.max(0, Math.min(amountReceived, total || 0) - priorReturned);
}

function amountReceivedOf(order: ActionableOrder): number {
  return order.amountReceived ?? (order.cash ?? 0) + (order.online ?? 0) + (order.card ?? 0);
}

/** FULL refund still to pay for this order (preview for confirm dialogs). */
export function previewRefundableAmount(order: ActionableOrder): number {
  return cappedReturnAmount(amountReceivedOf(order), order.total, order.refundAmount ?? 0);
}

/** FULL reversal still to return for this order (preview for confirm dialogs). */
export function previewReversibleAmount(order: ActionableOrder): number {
  return cappedReturnAmount(amountReceivedOf(order), order.total, order.reversalAmount ?? 0);
}

/**
 * Reverse an order - only allowed if status is UNPAID, PARTIAL, or PAID
 * For PARTIAL orders: can do partial or full reversal
 * Records reversedAt and reversedBy for audit trail
 */
export function reverseOrder<T extends ActionableOrder>(
  order: T,
  cashierId: string,
  reversalType: 'PARTIAL' | 'FULL' = 'FULL',
  partialAmount?: number
): OrderActionResult<T> {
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

  // Change money is never reversible: only the amount tendered toward the
  // bill (capped at the bill total), net of anything already reversed.
  // Mirrors refund-service's cap pattern.
  const priorReversed = order.reversalAmount ?? 0;
  const cappedReturn = cappedReturnAmount(amountReceived, order.total || 0, priorReversed);

  // Calculate reversed amount based on reversal type
  let reversalAmount = 0;
  let newStatus: CompletedOrder['status'] = order.status;
  
  if (reversalType === 'FULL') {
    // Full reversal: reverse all paid amount
    // A cancelled ticket may have collected nothing (UNPAID) or something
    // (PARTIAL/PAID before it was cancelled), so reverse whatever was received.
    reversalAmount =
      order.status === 'PARTIAL' || order.status === 'PAID' || order.status === 'CANCELLED'
        ? priorReversed + cappedReturn
        : 0;
    newStatus = 'REVERSED';
  } else if (reversalType === 'PARTIAL' && partialAmount !== undefined) {
    // Partial reversal: reverse specified amount only
    reversalAmount = Math.max(0, Math.min(partialAmount, cappedReturn));
    // Keep status as PARTIAL for partial reversals
    newStatus = order.status;
  }

  // Create updated order with audit trail
  const updatedOrder = {
    ...order,
    status: newStatus,
    reversalAmount: reversalAmount,
    reversalStatus: reversalType,
    reversedAt: new Date(),
    reversedBy: cashierId,
    // For FULL reversal: clear credit balance
    // For PARTIAL reversal: keep credit balance unchanged (as per spec)
    credit: reversalType === 'FULL' ? 0 : creditBalance,
  } as T;

  return {
    success: true,
    message: `Order #${order.orderNumber} ${reversalType.toLowerCase()} reversed successfully (${getCurrency().symbol} ${reversalAmount.toFixed(2)})`,
    updatedOrder,
  };
}

/**
 * Refund an order - allowed for PAID and PARTIAL orders (if no reversal exists)
 * For PARTIAL orders: can do partial or full refund
 * Records refundedAt, refundedBy, and refundAmount for audit trail
 */
export function refundOrder<T extends ActionableOrder>(
  order: T,
  cashierId: string,
  refundType: 'PARTIAL' | 'FULL' = 'FULL',
  partialAmount?: number
): OrderActionResult<T> {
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

  // Change money is never refundable: only the amount tendered toward the
  // bill (capped at the bill total), net of anything already refunded.
  // Mirrors refund-service's cap pattern.
  const priorRefunded = order.refundAmount ?? 0;
  const cappedReturn = cappedReturnAmount(amountReceived, order.total || 0, priorRefunded);

  // Calculate refund amount based on refund type
  let refundAmount = 0;
  let newStatus: CompletedOrder['status'] = order.status;
  
  if (refundType === 'FULL') {
    // Full refund: refund all paid amount
    refundAmount =
      order.status === 'PARTIAL' || order.status === 'PAID' || order.status === 'CANCELLED'
        ? priorRefunded + cappedReturn
        : 0;
    newStatus = 'REFUNDED';
  } else if (refundType === 'PARTIAL' && partialAmount !== undefined) {
    // Partial refund: refund specified amount only
    refundAmount = Math.max(0, Math.min(partialAmount, cappedReturn));
    // Keep status as PARTIAL for partial refunds
    newStatus = order.status;
  }

  // Create updated order with audit trail
  const updatedOrder = {
    ...order,
    status: newStatus,
    refundAmount: refundAmount,
    refundStatus: refundType,
    refundedAt: new Date(),
    refundedBy: cashierId,
    // For FULL refund: clear credit balance
    // For PARTIAL refund: keep credit balance unchanged (as per spec)
    credit: refundType === 'FULL' ? 0 : creditBalance,
  } as T;

  return {
    success: true,
    message: `Order #${order.orderNumber} ${refundType.toLowerCase()} refunded successfully (${getCurrency().symbol} ${refundAmount.toFixed(2)})`,
    updatedOrder,
  };
}

/**
 * Check if an order can be reversed
 * Allows UNPAID, PARTIAL, and PAID orders
 */
export function canReverseOrder(order: ActionableOrder): boolean {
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
export function canRefundOrder(order: ActionableOrder): boolean {
  return order.status === 'PAID' || order.status === 'PARTIAL' || order.status === 'CANCELLED';
}

/**
 * Get reversal reason from audit trail
 */
export function getReversalInfo(order: ActionableOrder): string {
  if (!order.reversedAt || !order.reversedBy) {
    return 'Not reversed';
  }
  return `Reversed by ${order.reversedBy} on ${new Date(order.reversedAt).toLocaleString()}`;
}

/**
 * Get refund reason from audit trail
 */
export function getRefundInfo(order: ActionableOrder): string {
  if (!order.refundedAt || !order.refundedBy) {
    return 'Not refunded';
  }
  return `Refunded ${getCurrency().symbol} ${order.refundAmount?.toFixed(2) || '0.00'} by ${order.refundedBy} on ${new Date(order.refundedAt).toLocaleString()}`;
}

/* ------------------------- Bulk credit settlement ------------------------ */

/**
 * Credit settlement wiring removed — a payment is no longer distributed across
 * a customer's outstanding credited orders. The signature stays in place so
 * every caller keeps compiling and the customer pages render untouched;
 * incoming order lists are returned unchanged (no credit is settled or written).
 */
export function allocateCreditPayment<T extends { credit?: number; cash?: number; card?: number; online?: number; paidCredit?: number; originalCredit?: number; status?: string; createdAt?: number }>(
  allOrders: T[],
  _isTarget: (o: T, index: number) => boolean,
  _phoneOf: (o: T) => string | undefined,
  _paymentAmount: number,
  _tender: { cash?: number; card?: number; online?: number } = {},
): T[] {
  return allOrders;
}
