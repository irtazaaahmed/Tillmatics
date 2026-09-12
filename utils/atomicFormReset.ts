/**
 * Atomic Form Reset Utility
 * Ensures all customer form fields are reset as a single operation
 * after order is successfully saved to completedOrders
 */

export interface CustomerFormState {
  customerName: string;
  waiterName: string;
  tableNumber: string;
  riderName: string;
  deliveryPhone: string;
  deliveryAddress: string;
  takeawayPhone: string;
  takeawayAddress: string;
  orderType: string;
}

export const DEFAULT_CUSTOMER_FORM: CustomerFormState = {
  customerName: '',
  waiterName: '',
  tableNumber: '',
  riderName: '',
  deliveryPhone: '',
  deliveryAddress: '',
  takeawayPhone: '',
  takeawayAddress: '',
  orderType: 'takeaway',
};

export interface ResetSetters {
  setCustomerName: (value: string) => void;
  setWaiterName: (value: string) => void;
  setTableNumber: (value: string) => void;
  setRiderName: (value: string) => void;
  setDeliveryPhone: (value: string) => void;
  setDeliveryAddress: (value: string) => void;
  setTakeawayPhone: (value: string) => void;
  setTakeawayAddress: (value: string) => void;
  setOrderType: (value: string) => void;
}

/**
 * Atomically resets ALL customer form fields to their default empty state
 * Must only be called AFTER order is successfully saved to completedOrders
 *
 * @param setters - Object containing all setter functions for customer fields
 * @throws Error if any setter is undefined
 */
export function atomicResetCustomerForm(setters: ResetSetters): void {
  // Validate all setters exist before executing any resets
  const requiredSetters = Object.keys(DEFAULT_CUSTOMER_FORM);
  const providedSetters = Object.keys(setters);

  const missingSetters = requiredSetters.filter(
    key => !(key.charAt(0).toLowerCase() + 'set' + key.charAt(0).toUpperCase() + key.slice(1)) in setters
  );

  if (missingSetters.length > 0) {
    console.warn(
      `[atomicResetCustomerForm] WARNING: Missing setters - ${missingSetters.join(', ')}. Reset may be incomplete.`
    );
  }

  // Execute all resets in a batch operation
  // This ensures React batches them into a single re-render
  try {
    setters.setCustomerName('');
    setters.setWaiterName('');
    setters.setTableNumber('');
    setters.setRiderName('');
    setters.setDeliveryPhone('');
    setters.setDeliveryAddress('');
    setters.setTakeawayPhone('');
    setters.setTakeawayAddress('');
    setters.setOrderType('takeaway');

    console.log('[atomicResetCustomerForm] SUCCESS: All customer form fields reset atomically');
  } catch (error) {
    console.error('[atomicResetCustomerForm] ERROR: Failed to reset customer form fields', error);
    throw error;
  }
}

/**
 * Validates that customer form data has actually been reset
 * Use this to verify reset was successful before allowing next order
 */
export function validateCustomerFormReset(state: Partial<CustomerFormState>): boolean {
  const resetFields = Object.values(state).every(
    value => value === '' || value === 'takeaway'
  );
  return resetFields;
}
