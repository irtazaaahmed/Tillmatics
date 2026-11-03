import type { CompletedOrder } from '@/types/cashier';
import { getCurrency } from '@/lib/pos-store';

/**
 * ============================================================================
 * COMPLETE PAYMENT LOGIC
 * ============================================================================
 * Single source of truth that normalizes ANY order shape (unified fields or
 * legacy cash/card/online fields) into a complete payment summary and resolves
 * exactly one display case.
 *
 * Handled dimensions:
 *
 *  A) Payment status (derived from amounts, never trusted blindly):
 *       UNPAID   — nothing received
 *       PARTIAL  — 0 < received < total   → Credit (remaining balance)
 *       PAID     — received === total     → Full Payment Received
 *       OVERPAID — received > total       → Change / Excess
 *
 *  B) Adjustments (reversal OR refund, each NONE / PARTIAL / FULL):
 *       Reversal — money taken back before settlement
 *       Refund   — money returned after settlement
 *       PARTIAL  — only part of the paid amount adjusted → Net Amount kept
 *       FULL     — entire paid amount adjusted
 *
 *  C) Tender composition:
 *       Single method (CASH / CARD / ONLINE)
 *       Split payment (multiple methods, listed individually)
 *
 * Full case matrix (13 cases):
 *   1. UNPAID
 *   2. FULLY PAID (normal)
 *   3. PARTIALLY PAID (normal, shows Credit)
 *   4. OVERPAID (normal, shows Change/Excess)
 *   5. PARTIALLY PAID + FULLY REVERSED
 *   6. PARTIALLY PAID + FULLY REFUNDED
 *   7. FULLY PAID + FULLY REVERSED
 *   8. FULLY PAID + FULLY REFUNDED
 *   9. FULLY PAID + PARTIALLY REVERSED   (shows Net Amount kept)
 *  10. FULLY PAID + PARTIALLY REFUNDED   (shows Net Amount kept)
 *  11. PARTIALLY PAID + PARTIALLY REVERSED (Net kept + Credit still owed)
 *  12. PARTIALLY PAID + PARTIALLY REFUNDED (Net kept + Credit still owed)
 *  13. SPLIT / MULTIPLE PAYMENT METHODS (any status above, methods itemized)
 * ============================================================================
 */

export type PaymentStatusDerived = 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERPAID';

export type AdjustmentKind = 'NONE' | 'REVERSAL' | 'REFUND';
export type AdjustmentExtent = 'NONE' | 'PARTIAL' | 'FULL';

export type PaymentDisplayCase =
  | 'UNPAID' // 1
  | 'UNPAID_REVERSED' // 1a: amountReceived === 0 && reversalStatus !== 'NONE' (status label only)
  | 'UNPAID_REFUNDED' // 1b: amountReceived === 0 && refundStatus !== 'NONE'  (status label only)
  | 'FULLY_PAID' // 2
  | 'PARTIALLY_PAID' // 3
  | 'OVERPAID' // 4
  | 'PARTIAL_PAID_FULL_REVERSAL' // 5
  | 'PARTIAL_PAID_FULL_REFUND' // 6
  | 'FULL_PAID_FULL_REVERSAL' // 7
  | 'FULL_PAID_FULL_REFUND' // 8
  | 'FULL_PAID_PARTIAL_REVERSAL' // 9
  | 'FULL_PAID_PARTIAL_REFUND' // 10
  | 'PARTIAL_PAID_PARTIAL_REVERSAL' // 11
  | 'PARTIAL_PAID_PARTIAL_REFUND' // 12
  | 'SPLIT_PAYMENT'; // 13 (any normal status, multiple tenders)

export interface PaymentMethodLine {
  method: string;
  amount: number;
}

export interface PaymentSummary {
  // Raw normalized amounts
  totalAmount: number;
  amountReceived: number;
  reversalAmount: number;
  refundAmount: number;

  // Derived amounts
  creditAmount: number; // max(0, total - received)      — still owed by customer
  changeAmount: number; // max(0, received - total)      — excess to return (overpaid)
  netAmountKept: number; // received - reversal - refund — what the business actually keeps

  // Derived status
  paymentStatus: PaymentStatusDerived;
  adjustmentKind: AdjustmentKind;
  adjustmentExtent: AdjustmentExtent;
  adjustmentAmount: number; // reversal or refund amount (whichever is active)

  // Tender composition
  methods: PaymentMethodLine[];
  isSplit: boolean;

  // Final resolved case
  displayCase: PaymentDisplayCase;
}

/** Small epsilon so float arithmetic (e.g. 300.00 vs 299.999999) never misclassifies */
const EPS = 0.005;

/** Normalize the received total from unified field, paymentMethods array, or legacy fields */
export function getAmountReceived(order: CompletedOrder): number {
  if (order.amountReceived != null && order.amountReceived > 0) return order.amountReceived;

  if (order.paymentMethods && order.paymentMethods.length > 0) {
    const sum = order.paymentMethods.reduce((acc, m) => acc + (m.amount > 0 ? m.amount : 0), 0);
    if (sum > 0) return sum;
  }

  return (order.cash ?? 0) + (order.card ?? 0) + (order.online ?? 0);
}

/** Normalize the itemized tender list (split-aware), falling back to legacy fields */
export function getPaymentMethods(order: CompletedOrder): PaymentMethodLine[] {
  if (order.paymentMethods && order.paymentMethods.length > 0) {
    const lines = order.paymentMethods
      .filter((m) => m.amount > 0)
      .map((m) => ({ method: m.method.toUpperCase(), amount: m.amount }));
    if (lines.length > 0) return lines;
  }

  const lines: PaymentMethodLine[] = [];
  if (order.cash && order.cash > 0) lines.push({ method: 'CASH', amount: order.cash });
  if (order.card && order.card > 0) lines.push({ method: 'CARD', amount: order.card });
  if (order.online && order.online > 0) lines.push({ method: 'ONLINE', amount: order.online });
  if (lines.length > 0) return lines;

  // No money received yet — still surface the intended method for context
  if (order.paymentMethod && order.paymentMethod !== 'split') {
    return [{ method: order.paymentMethod.toUpperCase(), amount: 0 }];
  }
  return [];
}

/** Derive payment status purely from amounts (single source of truth) */
export function derivePaymentStatus(totalAmount: number, amountReceived: number): PaymentStatusDerived {
  if (amountReceived <= EPS) return 'UNPAID';
  if (amountReceived < totalAmount - EPS) return 'PARTIAL';
  if (amountReceived > totalAmount + EPS) return 'OVERPAID';
  return 'PAID';
}

/** Resolve the active adjustment (reversal takes precedence over refund) */
function deriveAdjustment(order: CompletedOrder): {
  kind: AdjustmentKind;
  extent: AdjustmentExtent;
  amount: number;
} {
  const reversalAmount = order.reversalAmount ?? 0;
  const refundAmount = order.refundAmount ?? 0;

  const reversalActive =
    (order.reversalStatus != null && order.reversalStatus !== 'NONE' && reversalAmount > 0) ||
    reversalAmount > 0;
  const refundActive =
    (order.refundStatus != null && order.refundStatus !== 'NONE' && refundAmount > 0) ||
    refundAmount > 0;

  if (reversalActive) {
    return {
      kind: 'REVERSAL',
      extent: order.reversalStatus === 'PARTIAL' ? 'PARTIAL' : 'FULL',
      amount: reversalAmount,
    };
  }
  if (refundActive) {
    return {
      kind: 'REFUND',
      extent: order.refundStatus === 'PARTIAL' ? 'PARTIAL' : 'FULL',
      amount: refundAmount,
    };
  }
  return { kind: 'NONE', extent: 'NONE', amount: 0 };
}

/**
 * Build the complete payment summary for an order.
 * This is THE function to use anywhere payment state is needed.
 */
export function getPaymentSummary(order: CompletedOrder): PaymentSummary {
  const totalAmount = order.totalAmount ?? order.total ?? 0;
  const amountReceived = getAmountReceived(order);
  const reversalAmount = order.reversalAmount ?? 0;
  const refundAmount = order.refundAmount ?? 0;

  const creditAmount = Math.max(0, totalAmount - amountReceived);
  const changeAmount = Math.max(0, amountReceived - totalAmount);

  const paymentStatus = derivePaymentStatus(totalAmount, amountReceived);
  const adjustment = deriveAdjustment(order);

  // A reversal/refund can only ever return what was actually PAID — never the
  // order total. Clamp so a partial payment refunds/reverses at most the paid
  // amount, and re-derive the extent from the clamped value.
  const adjustmentAmount = Math.min(adjustment.amount, amountReceived);
  const adjustmentExtent: AdjustmentExtent =
    adjustment.kind === 'NONE'
      ? 'NONE'
      : adjustmentAmount >= amountReceived - EPS
        ? 'FULL'
        : 'PARTIAL';

  // What the business actually keeps after the adjustment.
  const netAmountKept = Math.max(0, amountReceived - adjustmentAmount);

  const methods = getPaymentMethods(order);
  const isSplit = methods.filter((m) => m.amount > 0).length > 1;

  // ---- Resolve the single display case (priority order) ----
  let displayCase: PaymentDisplayCase;

  // Scoped cases 1a/1b: nothing was ever received, but a reversal/refund status
  // is flagged. Show the status label only (no amounts). These must resolve
  // before the plain UNPAID / adjustment branches below.
  if (amountReceived === 0 && order.reversalStatus != null && order.reversalStatus !== 'NONE') {
    displayCase = 'UNPAID_REVERSED';
  } else if (amountReceived === 0 && order.refundStatus != null && order.refundStatus !== 'NONE') {
    displayCase = 'UNPAID_REFUNDED';
  } else if (adjustment.kind !== 'NONE') {
    // Adjusted orders: reversal/refund view (cases 5–12)
    const paidPart = paymentStatus === 'PARTIAL' ? 'PARTIAL_PAID' : 'FULL_PAID';
    const extentPart = adjustmentExtent === 'PARTIAL' ? 'PARTIAL' : 'FULL';
    const kindPart = adjustment.kind === 'REVERSAL' ? 'REVERSAL' : 'REFUND';
    displayCase = `${paidPart}_${extentPart}_${kindPart}` as PaymentDisplayCase;
  } else if (isSplit) {
    displayCase = 'SPLIT_PAYMENT'; // 13
  } else {
    switch (paymentStatus) {
      case 'UNPAID':
        displayCase = 'UNPAID'; // 1
        break;
      case 'PARTIAL':
        displayCase = 'PARTIALLY_PAID'; // 3
        break;
      case 'OVERPAID':
        displayCase = 'OVERPAID'; // 4
        break;
      default:
        displayCase = 'FULLY_PAID'; // 2
    }
  }

  return {
    totalAmount,
    amountReceived,
    reversalAmount,
    refundAmount,
    creditAmount,
    changeAmount,
    netAmountKept,
    paymentStatus,
    adjustmentKind: adjustment.kind,
    adjustmentExtent,
    adjustmentAmount,
    methods,
    isSplit,
    displayCase,
  };
}

/** Format a monetary amount as "Rs X,XXX.00" (2 decimals, thousands separator) */
export function formatCurrency(amount: number): string {
  return `${getCurrency().symbol} ${Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
