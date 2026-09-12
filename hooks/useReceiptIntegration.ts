import { useCallback } from 'react';
import { useReceiptState } from './useReceiptState';
import { ReceiptUpdateService, PunchOrderUpdatePayload, PaymentModalUpdatePayload } from '@/services/receiptUpdateService';
import { OrderItem } from '@/types/cashier';

/**
 * useReceiptIntegration Hook
 * Bridges the three flows to the useReceiptState hook
 * Simplifies integration in cashier-screen by providing high-level methods
 * 
 * Usage in cashier-screen:
 * 1. Call this hook at the component level
 * 2. When items change → call syncOrderBuilding()
 * 3. When Pay Now is pressed → call syncPayment()
 * 4. When New Order is selected → call resetForNewOrder()
 */
export const useReceiptIntegration = () => {
  const receiptState = useReceiptState();

  /**
   * FLOW 2: Sync receipt as user builds order (Punch Order screen)
   * Call this whenever order items, discounts, or customer name changes
   */
  const syncOrderBuilding = useCallback((
    items: OrderItem[],
    subtotal: number,
    discountAmount: number,
    total: number,
    customerName: string,
    orderNumber?: string
  ) => {
    const payload: PunchOrderUpdatePayload = {
      items,
      subtotal,
      discountAmount,
      total,
      customerName,
      orderNumber,
    };

    // Create the updated receipt state
    const updatedReceipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);

    // Validate before updating
    if (ReceiptUpdateService.validateReceiptState(updatedReceipt)) {
      receiptState.updateReceiptFromOrder(
        items,
        subtotal,
        discountAmount,
        total,
        customerName,
        orderNumber
      );
    } else {
      console.error('[v0] Receipt validation failed during order building');
    }
  }, [receiptState]);

  /**
   * FLOW 3: Sync receipt when payment is committed (Pay Now)
   * Call this after user confirms payment in payment modal
   */
  const syncPayment = useCallback((
    paymentMethod: 'cash' | 'card' | 'online' | 'split',
    amountPaid: number
  ) => {
    const payload: PaymentModalUpdatePayload = {
      paymentMethod,
      amountPaid,
      status: 'PAID',
    };

    // Create the updated receipt state
    const updatedReceipt = ReceiptUpdateService.syncReceiptFromPaymentModal(
      receiptState.receiptState,
      payload
    );

    // Validate before updating
    if (ReceiptUpdateService.validateReceiptState(updatedReceipt)) {
      receiptState.updateReceiptPayment(paymentMethod, amountPaid, 'PAID');
    } else {
      console.error('[v0] Receipt validation failed during payment');
    }
  }, [receiptState]);

  /**
   * Atomic reset when user selects New Order
   * Clears ALL receipt fields including payment method
   * This is the critical operation for preventing data leaks
   */
  const resetForNewOrder = useCallback(() => {
    const resetReceipt = ReceiptUpdateService.getResetReceipt();
    
    if (ReceiptUpdateService.validateReceiptState(resetReceipt)) {
      receiptState.resetReceipt();
    } else {
      console.error('[v0] Receipt reset validation failed');
    }
  }, [receiptState]);

  return {
    // Current receipt state
    receiptState: receiptState.receiptState,
    
    // High-level flow methods for cashier-screen integration
    syncOrderBuilding,      // Flow 2: Punch Order screen updates
    syncPayment,            // Flow 3: Payment modal Pay Now
    resetForNewOrder,       // Atomic reset on New Order
    
    // Low-level methods if needed
    updateReceiptFromOrder: receiptState.updateReceiptFromOrder,
    updateReceiptPayment: receiptState.updateReceiptPayment,
    populateFromCompletedOrder: receiptState.populateFromCompletedOrder,
    resetReceipt: receiptState.resetReceipt,
  };
};
