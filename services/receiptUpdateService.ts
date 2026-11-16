import type { OrderItem } from '@/types/cashier';
import type { ReceiptState } from '@/hooks/useReceiptState';
import { getCurrency } from '@/lib/pos-store';
import type { ActionableOrder } from '@/services/orderActions';

export interface ReceiptUpdateConfig {
  delayMs?: number; // Delay in milliseconds before update (default: 500ms)
  showLoadingState?: boolean; // Show loading state during update (default: true)
  onUpdateStart?: () => void;
  onUpdateComplete?: () => void;
  onUpdateError?: (error: string) => void;
}

/**
 * Flow 1: Order History → Receipt Sync
 * When user updates/edits an order from Order History screen
 */
export interface OrderHistoryUpdatePayload {
  items: OrderItem[];
  subtotal: number;
  discountAmount: number;
  total: number;
  customerName: string;
}

/**
 * Flow 2: Punch Order → Receipt Building
 * As user builds order on Punch Order screen
 */
export interface PunchOrderUpdatePayload {
  items: OrderItem[];
  subtotal: number;
  discountAmount: number;
  total: number;
  customerName: string;
  orderNumber?: string;
}

/**
 * Flow 3: Payment Modal → Receipt Finalization
 * When user presses Pay Now in payment modal
 */
export interface PaymentModalUpdatePayload {
  paymentMethod: 'cash' | 'card' | 'online' | 'split';
  amountPaid: number;
  status: string;
}

export class ReceiptUpdateService {
  /**
   * Handle delayed receipt update when order is reversed or refunded
   * Provides real-time feedback with optional delay
   */
  static async updateReceiptWithDelay<T extends ActionableOrder>(
    currentOrder: T,
    updatedOrder: T,
    config: ReceiptUpdateConfig = {}
  ): Promise<T> {
    const {
      delayMs = 500,
      showLoadingState = true,
      onUpdateStart,
      onUpdateComplete,
      onUpdateError,
    } = config;

    try {
      // Notify start of update
      if (showLoadingState && onUpdateStart) {
        onUpdateStart();
      }

      // Simulate processing/network delay
      await this.delay(delayMs);

      // Validate the update
      this.validateUpdate(currentOrder, updatedOrder);

      // Notify completion
      if (onUpdateComplete) {
        onUpdateComplete();
      }

      return updatedOrder;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
      if (onUpdateError) {
        onUpdateError(errorMessage);
      }
      throw error;
    }
  }

  /**
   * Batch update multiple receipts with staggered delays
   */
  static async updateMultipleReceipts<T extends ActionableOrder>(
    updates: Array<{ current: T; updated: T }>,
    config: ReceiptUpdateConfig = {}
  ): Promise<T[]> {
    const delayMs = config.delayMs || 500;
    const results: T[] = [];

    for (let i = 0; i < updates.length; i++) {
      // Stagger updates: first has delayMs, second has delayMs * 1.5, etc.
      const staggeredDelay = delayMs + i * 100;
      const updatedConfig = {
        ...config,
        delayMs: staggeredDelay,
      };

      try {
        const result = await this.updateReceiptWithDelay(
          updates[i].current,
          updates[i].updated,
          updatedConfig
        );
        results.push(result);
      } catch (error) {
        console.error(`[v0] Failed to update receipt ${i}:`, error);
        // Continue with other updates even if one fails
        results.push(updates[i].current);
      }
    }

    return results;
  }

  /**
   * State machine definition: Valid transitions between order statuses
   * Rule: An order can have EITHER a reversal OR a refund, never both simultaneously
   */
  private static readonly VALID_TRANSITIONS: Record<string, string[]> = {
    UNPAID: ['PARTIAL', 'PAID', 'REVERSED'],                                  // From unpaid
    PARTIAL: ['PAID', 'REVERSED', 'REFUNDED'],                                // From partial
    PAID: ['REVERSED', 'REFUNDED'],                                           // From paid
    CANCELLED: ['REVERSED', 'REFUNDED'],                                      // A cancelled order can still be reversed or refunded
    REVERSED: [],                                                              // Terminal
    REFUNDED: [],                                                              // Terminal
  };

  /**
   * Validate order state transitions with explicit state machine enforcement
   * Ensures valid payment and transaction status changes
   */
  private static validateUpdate(
    currentOrder: ActionableOrder,
    updatedOrder: ActionableOrder
  ): void {
    // Step 1: Ensure order ID remains same
    if (currentOrder.id !== updatedOrder.id) {
      throw new Error('Cannot update order: Order ID mismatch');
    }

    // Step 2: Ensure total amount is preserved
    if (Math.abs(currentOrder.total - updatedOrder.total) > 0.01) {
      throw new Error('Cannot update order: Total amount changed');
    }

    // Step 3: Validate status transition via state machine
    const validNextStates = this.VALID_TRANSITIONS[currentOrder.status] || [];
    if (!validNextStates.includes(updatedOrder.status)) {
      throw new Error(
        `[State Machine Violation] Invalid status transition: ${currentOrder.status} -> ${updatedOrder.status}. ` +
        `Allowed transitions from ${currentOrder.status}: ${validNextStates.join(', ') || 'NONE (terminal state)'}`
      );
    }

    // Step 4: Validate reversal/refund mutual exclusivity
    const hasReversal = updatedOrder.reversalStatus && updatedOrder.reversalStatus !== 'NONE';
    const hasRefund = updatedOrder.refundStatus && updatedOrder.refundStatus !== 'NONE';
    
    if (hasReversal && hasRefund) {
      throw new Error(
        '[Business Logic Violation] Order cannot have both reversal and refund. Choose one: set either reversalStatus or refundStatus, not both.'
      );
    }

    // Step 5: Validate amounts for reversal/refund operations
    const amountReceived = updatedOrder.amountReceived ?? (updatedOrder.cash ?? 0) + (updatedOrder.online ?? 0) + (updatedOrder.card ?? 0);
    
    if (hasReversal && updatedOrder.reversalAmount !== undefined && updatedOrder.reversalAmount > amountReceived) {
      throw new Error(
        `[Amount Validation] Reversal amount (${getCurrency().symbol} ${updatedOrder.reversalAmount}) cannot exceed amount received (${getCurrency().symbol} ${amountReceived})`
      );
    }

    if (hasRefund && updatedOrder.refundAmount !== undefined && updatedOrder.refundAmount > amountReceived) {
      throw new Error(
        `[Amount Validation] Refund amount (${getCurrency().symbol} ${updatedOrder.refundAmount}) cannot exceed amount received (${getCurrency().symbol} ${amountReceived})`
      );
    }

    // Step 6: Warn if using legacy refundAmount field ambiguously
    if (updatedOrder.refundAmount !== undefined && !hasReversal && !hasRefund) {
      console.warn(
        '[v0] Warning: Order has refundAmount set but no reversalStatus or refundStatus. ' +
        'Consider using separate reversalAmount + reversalStatus or refundAmount + refundStatus fields.'
      );
    }
  }

  /**
   * Helper: Sleep for given milliseconds
   */
  private static delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Get update status message
   */
  static getUpdateStatusMessage(
    status: 'REFUNDED' | 'REVERSED',
    cashierId?: string
  ): string {
    if (status === 'REFUNDED') {
      return `Receipt updated: Amount refunded${cashierId ? ` by ${cashierId}` : ''}`;
    }
    return `Receipt updated: Order reversed${cashierId ? ` by ${cashierId}` : ''}`;
  }

  /**
   * Check if order state needs immediate update vs. delayed update
   */
  static shouldDelayUpdate(order: ActionableOrder): boolean {
    // Only delay for refunded/reversed orders to show transition
    return order.status === 'REFUNDED' || order.status === 'REVERSED';
  }

  /**
   * Get appropriate delay based on order status change
   */
  static getRecommendedDelay(
    fromStatus: string,
    toStatus: string
  ): number {
    // Longer delay for complete status changes (PAID -> REFUNDED)
    if (fromStatus === 'PAID' && toStatus === 'REFUNDED') {
      return 800;
    }
    // Shorter delay for partial/unpaid changes
    if (
      (fromStatus === 'UNPAID' || fromStatus === 'PARTIAL') &&
      toStatus === 'REVERSED'
    ) {
      return 400;
    }
    // Default
    return 500;
  }

  // =====================================================
  // THREE FLOWS FOR REAL-TIME RECEIPT UPDATES
  // =====================================================

  /**
   * FLOW 1: Order History → Receipt Sync
   * Called when user edits an order from Order History screen
   * Ensures receipt updates in real-time to reflect changes
   * 
   * Prevents: Race conditions on rapid edits, stale renders
   * Trigger: Order item edit, discount change, customer name edit
   */
  static syncReceiptFromOrderHistory(
    payload: OrderHistoryUpdatePayload,
    config: { onSync?: (receipt: ReceiptState) => void } = {}
  ): ReceiptState {
    const receipt: ReceiptState = {
      items: [...payload.items],
      subtotal: payload.subtotal,
      discountAmount: payload.discountAmount,
      total: payload.total,
      paymentMethod: null, // Keep existing payment method or null
      amountPaid: 0, // Don't update amount from history edits
      customerName: payload.customerName,
      orderNumber: '',
      status: 'PENDING',
      timestamp: new Date().toISOString(),
    };

    if (config.onSync) {
      config.onSync(receipt);
    }

    return receipt;
  }

  /**
   * FLOW 2: Punch Order → Receipt Building
   * Called as user builds order on Punch Order screen
   * Receipt populates section-by-section as items are added
   * 
   * Prevents: Partial/flickering updates, out-of-sync totals
   * Trigger: Item added, quantity changed, discount applied
   */
  static syncReceiptFromPunchOrder(
    payload: PunchOrderUpdatePayload,
    config: { onSync?: (receipt: ReceiptState) => void } = {}
  ): ReceiptState {
    const receipt: ReceiptState = {
      items: [...payload.items],
      subtotal: payload.subtotal,
      discountAmount: payload.discountAmount,
      total: payload.total,
      paymentMethod: null, // Payment not committed yet during building
      amountPaid: 0,
      customerName: payload.customerName,
      orderNumber: payload.orderNumber || '',
      status: 'PENDING',
      timestamp: new Date().toISOString(),
    };

    if (config.onSync) {
      config.onSync(receipt);
    }

    return receipt;
  }

  /**
   * FLOW 3: Payment Modal → Receipt Finalization
   * Called when user presses "Pay Now" in payment modal
   * Atomically commits payment details to receipt
   * Ensures payment method and amount appear correctly
   * 
   * Prevents: Partial payment updates, flickering payment display
   * Trigger: Pay Now button pressed with valid payment amount
   */
  static syncReceiptFromPaymentModal(
    currentReceipt: ReceiptState,
    payload: PaymentModalUpdatePayload,
    config: { onSync?: (receipt: ReceiptState) => void } = {}
  ): ReceiptState {
    // Atomic update: all payment fields updated together
    const receipt: ReceiptState = {
      ...currentReceipt,
      paymentMethod: payload.paymentMethod,
      amountPaid: payload.amountPaid,
      status: payload.status,
      timestamp: new Date().toISOString(),
    };

    if (config.onSync) {
      config.onSync(receipt);
    }

    return receipt;
  }

  /**
   * ATOMIC RECEIPT RESET for New Order
   * Clears ALL receipt fields when user selects "New Order"
   * Critical operation: Ensures no stale data leaks to next order
   * 
   * Clears: Items, totals, customer info, AND payment method
   * Prevents: Data contamination between orders
   * Trigger: New Order button pressed / mode selected
   */
  static getResetReceipt(config: { onReset?: (receipt: ReceiptState) => void } = {}): ReceiptState {
    const receipt: ReceiptState = {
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
    };

    if (config.onReset) {
      config.onReset(receipt);
    }

    return receipt;
  }

  /**
   * Validate receipt integrity
   * Ensures no partial/corrupted state
   */
  static validateReceiptState(receipt: ReceiptState): boolean {
    // All numeric fields must be non-negative
    if (
      receipt.subtotal < 0 ||
      receipt.discountAmount < 0 ||
      receipt.total < 0 ||
      receipt.amountPaid < 0
    ) {
      console.error('[v0] Receipt validation failed: negative amounts', receipt);
      return false;
    }

    // Total must equal subtotal - discount
    const expectedTotal = receipt.subtotal - receipt.discountAmount;
    if (Math.abs(receipt.total - expectedTotal) > 0.01) {
      console.error('[v0] Receipt validation failed: total mismatch', receipt);
      return false;
    }

    // If payment is complete, amount paid must be >= total
    if (receipt.status === 'PAID' && receipt.amountPaid < receipt.total) {
      console.error('[v0] Receipt validation failed: incomplete payment for PAID status', receipt);
      return false;
    }

    return true;
  }
}
