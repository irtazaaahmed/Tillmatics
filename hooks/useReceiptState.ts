import { useState, useCallback } from 'react';
import { CompletedOrder, OrderItem } from '@/types/cashier';

export interface ReceiptState {
  items: OrderItem[];
  subtotal: number;
  discountAmount: number;
  total: number;
  paymentMethod: 'cash' | 'card' | 'online' | 'split' | null;
  amountPaid: number;
  customerName: string;
  orderNumber: string;
  status: string;
  timestamp: string;
}

/**
 * useReceiptState Hook
 * Manages receipt-specific state separately from order state, ensuring clean isolation
 * and preventing data leaks between orders. This hook is the single source of truth
 * for what appears on the receipt display.
 * 
 * Features:
 * - Atomic reset for new orders (all fields cleared at once)
 * - Real-time sync from order edits (Order History flow)
 * - Real-time sync from order building (Punch Order flow)
 * - Real-time sync from payment completion (Payment modal flow)
 * - No partial updates that could cause flickering or stale data
 */
export const useReceiptState = () => {
  const [receiptState, setReceiptState] = useState<ReceiptState>({
    items: [],
    subtotal: 0,
    discountAmount: 0,
    total: 0,
    paymentMethod: null,
    amountPaid: 0,
    customerName: '',
    orderNumber: '',
    status: 'PENDING',
    timestamp: new Date().toISOString(),
  });

  /**
   * Update receipt from order state
   * Called when order items, discounts, or customer info changes
   * Ensures receipt stays in sync with current order being built/edited
   */
  const updateReceiptFromOrder = useCallback((
    items: OrderItem[],
    subtotal: number,
    discountAmount: number,
    total: number,
    customerName: string,
    orderNumber?: string
  ) => {
    setReceiptState(prev => ({
      ...prev,
      items: [...items],
      subtotal,
      discountAmount,
      total,
      customerName,
      orderNumber: orderNumber || prev.orderNumber,
      timestamp: new Date().toISOString(),
    }));
  }, []);

  /**
   * Update receipt payment details
   * Called when payment is committed in the payment modal (Pay Now)
   * Atomically updates payment method and amount without affecting order details
   */
  const updateReceiptPayment = useCallback((
    paymentMethod: 'cash' | 'card' | 'online' | 'split',
    amountPaid: number,
    status: string = 'PAID'
  ) => {
    setReceiptState(prev => ({
      ...prev,
      paymentMethod,
      amountPaid,
      status,
      timestamp: new Date().toISOString(),
    }));
  }, []);

  /**
   * Atomic reset for new order
   * Clears all receipt fields at once when user selects "New Order"
   * Ensures no stale data (items, totals, payment method) carries over
   * This is the critical operation that prevents data leaks between orders
   */
  const resetReceipt = useCallback(() => {
    setReceiptState({
      items: [],
      subtotal: 0,
      discountAmount: 0,
      total: 0,
      paymentMethod: null,
      amountPaid: 0,
      customerName: '',
      orderNumber: '',
      status: 'PENDING',
      timestamp: new Date().toISOString(),
    });
  }, []);

  /**
   * Populate receipt from completed order
   * Used when viewing a completed/historical order receipt
   */
  const populateFromCompletedOrder = useCallback((order: CompletedOrder) => {
    setReceiptState({
      items: order.items,
      subtotal: order.subtotal,
      discountAmount: order.discount,
      total: order.total,
      paymentMethod: order.paymentMethod,
      amountPaid: order.amountReceived ?? (order.cash ?? 0) + (order.online ?? 0) + (order.card ?? 0),
      customerName: order.customerName || '',
      orderNumber: order.orderNumber,
      status: order.status,
      timestamp: order.timestamp.toISOString(),
    });
  }, []);

  /**
   * Get the current receipt state (immutable copy)
   */
  const getReceiptState = useCallback((): ReceiptState => {
    return { ...receiptState };
  }, [receiptState]);

  return {
    // State
    receiptState,
    
    // Actions for different flows
    updateReceiptFromOrder,      // Flow 1: Order History edits
    updateReceiptPayment,        // Flow 3: Payment modal (Pay Now)
    populateFromCompletedOrder,  // For viewing historical orders
    resetReceipt,                // Atomic reset on New Order
    
    // Utilities
    getReceiptState,
  };
};
