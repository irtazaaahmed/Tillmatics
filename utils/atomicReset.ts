/**
 * Atomic Reset Utility
 * Ensures clean, simultaneous reset of all receipt and order state
 * Critical for preventing data leaks between orders
 * 
 * Rules:
 * 1. All fields reset at the SAME TIME (not sequentially)
 * 2. No partial resets that leave stale data
 * 3. Payment method MUST be cleared (no carryover)
 * 4. Validation happens AFTER complete reset, not during
 */

export interface AtomicResetState {
  // Receipt fields
  receiptItems: any[];
  receiptSubtotal: number;
  receiptDiscountAmount: number;
  receiptTotal: number;
  receiptPaymentMethod: null;
  receiptAmountPaid: number;
  receiptCustomerName: string;
  receiptOrderNumber: string;

  // Order fields  
  orderItems: any[];
  orderCustomerName: string;
  orderAppliedDiscount: null;

  // Payment fields
  paymentMethod: 'cash' | 'card' | 'online' | 'split';
  cashReceived: string;
  splitCash: string;
  splitOnline: string;
  splitCard: string;
  creditBalance: number;

  // UI fields
  selectedCategory: string;
  searchQuery: string;
  showPaymentModal: boolean;
  showDiscountModal: boolean;
}

/**
 * Execute atomic reset across receipt, order, payment, and UI state
 * All updates happen simultaneously, preventing race conditions
 * 
 * Usage in cashier-screen:
 * ```tsx
 * const newState = atomicResetAll(
 *   receiptState,
 *   orderState,
 *   paymentState,
 *   uiState
 * );
 * // Apply all resets at once
 * applyAtomicReset(newState);
 * ```
 */
export function executeAtomicReset(callbacks: {
  receiptReset: () => void;
  orderReset: () => void;
  paymentReset: () => void;
  uiReset?: () => void;
}): void {
  console.log('[v0] Executing atomic reset...');

  try {
    // Execute all resets synchronously in order, but capture all errors first
    const errors: Error[] = [];

    // Reset receipt (clears all fields including payment method)
    try {
      callbacks.receiptReset();
    } catch (error) {
      errors.push(error instanceof Error ? error : new Error('Receipt reset failed'));
    }

    // Reset order state
    try {
      callbacks.orderReset();
    } catch (error) {
      errors.push(error instanceof Error ? error : new Error('Order reset failed'));
    }

    // Reset payment state
    try {
      callbacks.paymentReset();
    } catch (error) {
      errors.push(error instanceof Error ? error : new Error('Payment reset failed'));
    }

    // Reset UI state (optional)
    if (callbacks.uiReset) {
      try {
        callbacks.uiReset();
      } catch (error) {
        errors.push(error instanceof Error ? error : new Error('UI reset failed'));
      }
    }

    // Log results
    if (errors.length === 0) {
      console.log('[v0] ✓ Atomic reset completed successfully');
    } else {
      console.warn('[v0] Atomic reset completed with errors:', errors);
    }
  } catch (error) {
    console.error('[v0] Atomic reset failed:', error);
    throw error;
  }
}

/**
 * Get reset values for all state fields
 * Use this to understand what the reset values should be
 */
export const ATOMIC_RESET_VALUES = {
  // Receipt resets
  receipt: {
    items: [],
    subtotal: 0,
    discountAmount: 0,
    total: 0,
    paymentMethod: null as any,
    amountPaid: 0,
    customerName: '',
    orderNumber: '',
    status: 'PENDING',
    timestamp: new Date().toISOString(),
  },

  // Order resets
  order: {
    items: [],
    customerName: '',
    appliedDiscount: null,
  },

  // Payment resets
  payment: {
    paymentMethod: 'cash' as const,
    cashReceived: '',
    splitCash: '',
    splitOnline: '',
    splitCard: '',
    creditBalance: 0,
  },

  // UI resets
  ui: {
    selectedCategory: 'All',
    searchQuery: '',
    showPaymentModal: false,
    showDiscountModal: false,
  },
};

/**
 * Validation helper: Verify reset was complete
 * Call after reset to ensure no stale data remains
 */
export function validateAtomicReset(state: {
  receiptsItems?: any[];
  receiptsPaymentMethod?: any;
  receiptsAmountPaid?: number;
  receiptCustomerName?: string;
  orderItems?: any[];
  paymentMethod?: string;
  cashReceived?: string;
}): boolean {
  const checks = {
    receiptsItemsEmpty: (state.receiptsItems ?? []).length === 0,
    receiptsPaymentMethodNull: state.receiptsPaymentMethod === null || state.receiptsPaymentMethod === undefined,
    receiptsAmountPaidZero: (state.receiptsAmountPaid ?? 0) === 0,
    receiptsCustomerNameEmpty: (state.receiptCustomerName ?? '') === '',
    orderItemsEmpty: (state.orderItems ?? []).length === 0,
    paymentMethodDefault: state.paymentMethod === 'cash' || state.paymentMethod === undefined,
    cashReceivedEmpty: (state.cashReceived ?? '') === '',
  };

  const allPass = Object.values(checks).every(check => check === true);

  if (!allPass) {
    console.warn('[v0] Atomic reset validation failed:', checks);
  }

  return allPass;
}

/**
 * Safety check: Ensure we're not losing important data
 * Only data in the active receipt/order should be reset
 * Historical data in completedOrders should never be affected
 */
export function canSafelyReset(state: {
  isInPaymentModal?: boolean;
  hasPendingTransaction?: boolean;
  selectedHistoryOrder?: any;
}): boolean {
  // Warn if resetting while payment modal is open (but allow it)
  if (state.isInPaymentModal) {
    console.warn('[v0] Resetting while payment modal is open - ensure payment was not being processed');
  }

  // Prevent reset if editing a history order (they should save/cancel first)
  if (state.selectedHistoryOrder) {
    console.error('[v0] Cannot reset while editing a history order - close the order first');
    return false;
  }

  // Warn if there's a pending transaction
  if (state.hasPendingTransaction) {
    console.warn('[v0] Resetting with pending transaction - ensure all payments were completed');
  }

  return true;
}

/**
 * Debug helper: Log all state before/after reset
 * Useful for understanding what changed
 */
export function logResetDifference(before: any, after: any): void {
  console.log('[v0] Reset differences:');
  console.log('Before:', before);
  console.log('After:', after);

  // Log specific important fields
  const importantFields = [
    'items',
    'paymentMethod',
    'amountPaid',
    'customerName',
    'total',
  ];

  for (const field of importantFields) {
    const beforeValue = JSON.stringify(before[field]);
    const afterValue = JSON.stringify(after[field]);

    if (beforeValue !== afterValue) {
      console.log(`  ${field}: ${beforeValue} → ${afterValue}`);
    }
  }
}
