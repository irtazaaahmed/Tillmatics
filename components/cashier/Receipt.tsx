import React, { memo, useState, useEffect } from 'react';
import { CompletedOrder } from '@/types/cashier';
import { ReceiptPaymentDisplay } from '@/components/cashier/ReceiptPaymentDisplay';
import { ReceiptUpdateService, ReceiptUpdateConfig } from '@/services/receiptUpdateService';
import { getCurrency } from '@/lib/pos-store';

interface ReceiptProps {
  order: CompletedOrder;
  onClose: () => void;
  updateDelay?: number;
}

export const Receipt = memo(({ order, onClose, updateDelay = 500 }: ReceiptProps) => {
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string>('');
  const [displayOrder, setDisplayOrder] = useState<CompletedOrder>(order);

  // Handle receipt update when order status changes (refund/reverse)
  useEffect(() => {
    if (ReceiptUpdateService.shouldDelayUpdate(order)) {
      const config: ReceiptUpdateConfig = {
        delayMs: updateDelay,
        showLoadingState: true,
        onUpdateStart: () => {
          setIsUpdating(true);
          setUpdateMessage('Updating receipt...');
        },
        onUpdateComplete: () => {
          setIsUpdating(false);
          setUpdateMessage(
            ReceiptUpdateService.getUpdateStatusMessage(
              order.status as 'REFUNDED' | 'REVERSED',
              order.refundedBy || order.reversedBy
            )
          );
          setDisplayOrder(order);
          // Auto-clear message after 3 seconds
          setTimeout(() => setUpdateMessage(''), 3000);
        },
        onUpdateError: (error) => {
          setIsUpdating(false);
          setUpdateMessage(`Error: ${error}`);
        },
      };

      // Execute delayed update
      ReceiptUpdateService.updateReceiptWithDelay(displayOrder, order, config).catch(
        (error) => console.error('[v0] Receipt update failed:', error)
      );
    } else {
      // For immediate updates, just update without delay
      setDisplayOrder(order);
    }
  }, [order, displayOrder, updateDelay]);

  const isRefunded = displayOrder.status === 'REFUNDED';
  const isReversed = displayOrder.status === 'REVERSED';
  const isDeleted = displayOrder.status === 'DELETED';
  const isPaid = displayOrder.status === 'PAID';

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-lg max-w-md w-full max-h-[90vh] overflow-y-auto shadow-xl">
        {/* Header */}
        <div className={`p-4 flex justify-between items-center sticky top-0 transition-colors ${
          isUpdating ? 'bg-blue-600' : 'bg-black'
        } text-white`}>
          <h2 className="font-bold text-lg">Receipt</h2>
          <button
            onClick={onClose}
            className="text-2xl leading-none hover:opacity-70 transition-opacity"
          >
            ×
          </button>
        </div>

        {/* Update Status Message */}
        {updateMessage && (
          <div className={`px-4 py-2 text-sm font-medium transition-all ${
            isUpdating
              ? 'bg-blue-100 text-blue-700 border-b border-blue-300'
              : 'bg-green-100 text-green-700 border-b border-green-300'
          }`}>
            {updateMessage}
            {isUpdating && (
              <span className="ml-2 inline-block animate-pulse">⋯</span>
            )}
          </div>
        )}

        {/* Receipt Content */}
        <div className="p-4 space-y-4">
          {/* Order Info */}
          <div className="space-y-1 text-sm border-b pb-3">
            <div className="flex justify-between">
              <span className="text-gray-600">Order #</span>
              <span className="font-semibold">{displayOrder.orderNumber}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Order Type</span>
              <span className="font-semibold uppercase">{displayOrder.orderType}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Status</span>
              <span className={`font-semibold transition-colors ${
                isRefunded ? 'text-red-600' : isReversed ? 'text-orange-600' : isDeleted ? 'text-red-600' : isPaid ? 'text-green-600' : 'text-yellow-600'
              }`}>
                {displayOrder.status}
              </span>
            </div>
          </div>

          {/* Order Items */}
          <div className="space-y-2">
            <h3 className="font-bold text-sm">Items</h3>
            {displayOrder.items.map(item => (
              <div key={item.id} className="text-sm">
                <div className="flex justify-between">
                  <span>{item.dealItems && item.dealItems.length > 0 ? item.name : `${item.name} × ${item.quantity}`}</span>
                  <span>{getCurrency().symbol} {(item.price * item.quantity).toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Subtotal & Discount */}
          <div className="space-y-1 text-sm border-t pt-3">
            <div className="flex justify-between">
              <span className="text-gray-600">Subtotal</span>
              <span>{getCurrency().symbol} {(displayOrder.subtotal).toFixed(2)}</span>
            </div>
            {displayOrder.discountPercentage > 0 && (
              <div className="flex justify-between text-green-600">
                <span>Discount ({displayOrder.discountPercentage}%)</span>
                <span>-{getCurrency().symbol} {displayOrder.discount.toFixed(2)}</span>
              </div>
            )}
            {displayOrder.deliveryFee && displayOrder.deliveryFee > 0 && (
              <div className="flex justify-between">
                <span className="text-gray-600">Delivery Fee</span>
                <span>{getCurrency().symbol} {displayOrder.deliveryFee.toFixed(2)}</span>
              </div>
            )}
          </div>

          {/* Total */}
          <div className={`text-base font-bold border-t pt-3 flex justify-between p-3 rounded transition-all ${
            isUpdating ? 'bg-blue-50' : 'bg-gray-50'
          }`}>
            <span>Total</span>
            <span className={`transition-colors ${
              isRefunded ? 'text-red-600' : isReversed ? 'text-orange-600' : 'text-blue-600'
            }`}>{getCurrency().symbol} {displayOrder.total.toFixed(2)}</span>
          </div>

          {/* Payment / Billing details — single source of truth.
              ReceiptPaymentDisplay derives the full billing state from
              lib/payment-logic (amount received vs. total → change when
              overpaid, credit when underpaid, split tenders, reversals /
              refunds), so the popup always shows how much the user paid and
              how it settles against the total. */}
          <div className="p-3 bg-blue-50 rounded border border-blue-200">
            <div className="font-semibold text-xs mb-1">Payment Details</div>
            <ReceiptPaymentDisplay order={displayOrder} />
          </div>

          {/* Location Details */}
          {displayOrder.orderType === 'delivery' && (
            <div className="text-xs space-y-1 p-3 bg-gray-50 rounded border border-gray-200">
              <p className="font-semibold mb-2">Delivery Details</p>
              {displayOrder.riderName && <p>Rider: {displayOrder.riderName}</p>}
              {displayOrder.deliveryPhone && <p>Phone: {displayOrder.deliveryPhone}</p>}
              {displayOrder.deliveryAddress && <p>Address: {displayOrder.deliveryAddress}</p>}
            </div>
          )}

          {displayOrder.orderType === 'dine-in' && (
            <div className="text-xs space-y-1 p-3 bg-gray-50 rounded border border-gray-200">
              <p className="font-semibold mb-2">Dine-in Details</p>
              {displayOrder.customerName && <p>Customer: {displayOrder.customerName}</p>}
              {displayOrder.waiterName && <p>Waiter: {displayOrder.waiterName}</p>}
            </div>
          )}

          {/* Close Button */}
          <button
            onClick={onClose}
            className="w-full py-2 bg-gray-200 text-gray-700 rounded hover:bg-gray-300 transition-colors font-semibold"
          >
            Close Receipt
          </button>
        </div>
      </div>
    </div>
  );
});

Receipt.displayName = 'Receipt';
