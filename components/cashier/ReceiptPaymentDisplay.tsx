import React from 'react';
import { CompletedOrder } from '@/types/cashier';
import { getPaymentSummary, formatCurrency, PaymentSummary } from '@/lib/payment-logic';
import { findCustomerByPhone } from '@/lib/crm-store';
import { getCurrency } from '@/lib/pos-store';

interface ReceiptPaymentDisplayProps {
  order: (CompletedOrder & {
    originalCredit?: number;
    paidCredit?: number;
    dineInPhone?: string;
  }) | null;
}

/**
 * ============================================================================
 * PAYMENT METHOD SECTION — renders every payment state an order can be in.
 * All logic lives in lib/payment-logic.ts (getPaymentSummary); this component
 * is purely presentational. Covers the full 13-case matrix:
 *
 *  Normal:
 *    1. UNPAID          → Amount Due
 *    2. FULLY PAID      → Method + Amount Received + Full Payment Received
 *    3. PARTIALLY PAID  → Method + Amount Received + Credit
 *    4. OVERPAID        → Method + Amount Received + Full Payment + Change/Excess
 *  Adjusted (reversal / refund, FULL or PARTIAL):
 *    5/7.  FULL reversal      → Paid Amount + Reversed Amount
 *    6/8.  FULL refund        → Paid Amount + Refunded Amount
 *    9/10. PARTIAL adj.       → Paid + Adjusted + Net Amount Kept
 *   11/12. PARTIAL adj. on partial payment → + Credit still owed
 *   13. SPLIT payment    → each tender itemized, then status rows
 * ============================================================================
 */
export const ReceiptPaymentDisplay: React.FC<ReceiptPaymentDisplayProps> = ({ order }) => {
  if (!order) return null;

  const summary = getPaymentSummary(order);

  const renderSection = (content: React.ReactNode) => (
    <div className="py-0.5 px-2 mx-2 space-y-1">{content}</div>
  );

  const rowItem = (label: string, value: string, className: string = '') => (
    <div className={`flex justify-between text-[11px] font-semibold ${className}`}>
      <span className="text-[11px] font-semibold">{label}</span>
      <span className="text-[11px] font-semibold">{value}</span>
    </div>
  );

  /** Single "Payment Method: CASH" row, or itemized rows for split tenders */
  const methodRows = (s: PaymentSummary) => {
    const active = s.methods.filter((m) => m.amount > 0);
    if (active.length > 1) {
      return active.map((m, i) => (
        <div key={`${m.method}-${i}`} className="flex justify-between text-[11px] font-semibold">
          <span className="text-[11px] font-semibold">{`Payment Method ${i + 1}`}</span>
          <span className="text-[11px] font-semibold">{`${m.method} — ${formatCurrency(m.amount)}`}</span>
        </div>
      ));
    }
    const label = active.length === 1 ? active[0].method : s.methods[0]?.method ?? 'CASH';
    return rowItem('Payment Method', label);
  };

  /** Shared rows for reversal / refund cases (5–12) */
  const adjustmentRows = (s: PaymentSummary) => {
    const label = s.adjustmentKind === 'REVERSAL' ? 'Reversed Amount' : 'Refunded Amount';
    const extentTag = s.adjustmentExtent === 'PARTIAL' ? ' (Partial)' : ' (Full)';
    return (
      <>
        {rowItem('Paid Amount', formatCurrency(s.amountReceived))}
        {rowItem(
          `${label}${extentTag}`,
          formatCurrency(s.adjustmentAmount),
          'text-red-600'
        )}
        {/* Partial adjustment → business keeps the difference */}
        {s.adjustmentExtent === 'PARTIAL' &&
          rowItem('Net Amount Kept', formatCurrency(s.netAmountKept), 'text-green-600')}
        {/* NOTE: Credit is intentionally NOT shown after a reversal/refund — the
            adjustment settles the transaction, so no balance is collected. */}
      </>
    );
  };

  // Check if this order has an active credit (udhaar) component or was settled from credit
  const rawCredit = Number(order.credit ?? order.creditAmount ?? (summary.paymentStatus === 'PARTIAL' ? summary.creditAmount : 0));
  const originalCredit = Number(order.originalCredit ?? 0);
  const paidCredit = Number(order.paidCredit ?? 0);

  const orderPhone =
    order.customerPhone ||
    order.dineInPhone ||
    order.deliveryPhone ||
    order.takeawayPhone;
  const cust = orderPhone ? findCustomerByPhone(orderPhone) : undefined;

  const isCreditOrder = (rawCredit > 0 || originalCredit > 0 || paidCredit > 0) && summary.adjustmentKind === 'NONE';

  if (isCreditOrder) {
    const isFullCredit = summary.amountReceived <= 0;
    const isSettled = rawCredit === 0 && (originalCredit > 0 || paidCredit > 0);

    return renderSection(
      <>
        {isFullCredit ? (
          rowItem('Payment Method', 'CREDITED', 'text-orange-600')
        ) : (
          methodRows(summary)
        )}
        {rowItem(
          summary.isSplit ? 'Total Received' : 'Amount Received',
          formatCurrency(summary.amountReceived)
        )}
        {isSettled ? (
          rowItem('Order Credit', `${getCurrency().symbol} 0.00 (Fully Settled)`, 'text-emerald-600')
        ) : (
          rowItem(
            summary.amountReceived > 0 ? 'Credited Remaining' : 'Credited Amount',
            formatCurrency(rawCredit),
            'text-red-600'
          )
        )}
        {cust && (
          <div className="flex justify-between text-[11px] font-semibold">
            <span className="text-gray-500">Customer Credit Left</span>
            <span className={cust.creditBalance < 0 ? 'text-red-600 font-bold' : 'text-emerald-600 font-bold'}>
              {cust.creditBalance < 0 ? `− ${getCurrency().symbol} ${Math.abs(cust.creditBalance).toFixed(2)}` : `${getCurrency().symbol} 0.00 (All Clear)`}
            </span>
          </div>
        )}
      </>
    );
  }

  switch (summary.displayCase) {
    // ===== CASE 1a: UNPAID + REVERSED (status label only, no amounts) =====
    case 'UNPAID_REVERSED':
      return renderSection(rowItem('Status', 'Reversed'));

    // ===== CASE 1b: UNPAID + REFUNDED (status label only, no amounts) =====
    case 'UNPAID_REFUNDED':
      return renderSection(rowItem('Status', 'Refunded'));

    // ===== CASE 1: UNPAID =====
    case 'UNPAID':
      return renderSection(
        <>
          {rowItem('Payment Status', 'UNPAID', 'text-red-600')}
          {rowItem('Amount Due', formatCurrency(summary.totalAmount), 'text-orange-600')}
        </>
      );

    // ===== CASE 2: FULLY PAID (normal) =====
    case 'FULLY_PAID':
      return renderSection(
        <>
          {methodRows(summary)}
          {rowItem('Amount Received', formatCurrency(summary.amountReceived))}
          {/* "Full Payment Received" row intentionally hidden from display; logic preserved in getPaymentSummary */}
        </>
      );

    // ===== CASE 3: PARTIALLY PAID (normal, shows Credit) =====
    case 'PARTIALLY_PAID':
      return renderSection(
        <>
          {methodRows(summary)}
          {rowItem('Amount Received', formatCurrency(summary.amountReceived))}
          {rowItem('Credit', formatCurrency(summary.creditAmount), 'text-orange-600')}
        </>
      );

    // ===== CASE 4: OVERPAID (normal, shows Change/Excess) =====
    case 'OVERPAID':
      return renderSection(
        <>
          {methodRows(summary)}
          {rowItem('Amount Received', formatCurrency(summary.amountReceived))}
          {/* "Payment Received" row intentionally hidden from display; logic preserved in getPaymentSummary */}
          {rowItem('Change', formatCurrency(summary.changeAmount), 'text-green-600')}
        </>
      );

    // ===== CASES 5–12: REVERSED / REFUNDED (full or partial, paid or partial) =====
    case 'PARTIAL_PAID_FULL_REVERSAL':
    case 'PARTIAL_PAID_FULL_REFUND':
    case 'FULL_PAID_FULL_REVERSAL':
    case 'FULL_PAID_FULL_REFUND':
    case 'FULL_PAID_PARTIAL_REVERSAL':
    case 'FULL_PAID_PARTIAL_REFUND':
    case 'PARTIAL_PAID_PARTIAL_REVERSAL':
    case 'PARTIAL_PAID_PARTIAL_REFUND':
      return renderSection(adjustmentRows(summary));

    // ===== CASE 13: SPLIT / MULTIPLE PAYMENT METHODS =====
    case 'SPLIT_PAYMENT':
      return renderSection(
        <>
          {methodRows(summary)}
          {rowItem('Amount Received', formatCurrency(summary.amountReceived))}
          {summary.paymentStatus === 'PARTIAL' &&
            rowItem('Credit', formatCurrency(summary.creditAmount), 'text-orange-600')}
          {/* "Payment Received" row (PAID status) intentionally hidden from display; logic preserved in getPaymentSummary */}
          {summary.paymentStatus === 'OVERPAID' && (
            <>
              {/* "Payment Received" row intentionally hidden from display; logic preserved in getPaymentSummary */}
              {rowItem('Change', formatCurrency(summary.changeAmount), 'text-green-600')}
            </>
          )}
        </>
      );

    // ===== Fallback (should never happen — all states are covered) =====
    default:
      return renderSection(rowItem('Status', order.status || 'UNKNOWN'));
  }
};
