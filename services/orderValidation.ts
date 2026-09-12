import { OrderItem } from '@/types/cashier';

export interface ValidationError {
  field: string;
  message: string;
}

export interface OrderValidationResult {
  isValid: boolean;
  errors: ValidationError[];
}

/**
 * Validates an order before punching/saving to completedOrders
 * Returns validation result with specific error messages for each failed rule
 */
export function validateOrderBeforePunch(
  orderItems: OrderItem[],
  orderType: string | null,
  customerName: string,
  tableNumber: string,
  riderName: string,
  deliveryAddress: string,
  takeawayPhone: string,
  deliveryPhone: string
): OrderValidationResult {
  const errors: ValidationError[] = [];

  // Rule 1: Check if order has items
  if (!orderItems || orderItems.length === 0) {
    errors.push({
      field: 'items',
      message: 'Order must contain at least one item',
    });
  }

  // Rule 2: Check if orderType is explicitly set (no silent defaults)
  if (!orderType || orderType === '' || orderType === null) {
    errors.push({
      field: 'orderType',
      message: 'Please select an order type (Dine-in, Takeaway, or Delivery)',
    });
  }

  // Rule 3: Delivery order validation - require address and rider name
  if (orderType === 'delivery') {
    if (!riderName || riderName.trim() === '') {
      errors.push({
        field: 'riderName',
        message: 'Delivery orders require a rider name',
      });
    }

    if (!deliveryAddress || deliveryAddress.trim() === '') {
      errors.push({
        field: 'deliveryAddress',
        message: 'Delivery orders require a delivery address',
      });
    }

    if (!deliveryPhone || deliveryPhone.trim() === '') {
      errors.push({
        field: 'deliveryPhone',
        message: 'Delivery orders require a delivery phone number',
      });
    }
  }

  // Rule 4: Dine-in order validation - require table number
  if (orderType === 'dine-in') {
    if (!tableNumber || tableNumber.trim() === '') {
      errors.push({
        field: 'tableNumber',
        message: 'Dine-in orders require a table number',
      });
    }
  }

  // Rule 5: Takeaway order validation - no phone requirement

  return {
    isValid: errors.length === 0,
    errors,
  };
}

/**
 * Formats validation errors for display to cashier
 * Returns a readable error message string
 */
export function formatValidationErrors(errors: ValidationError[]): string {
  if (errors.length === 0) return '';

  const errorMessages = errors.map((err) => `• ${err.message}`).join('\n');
  return `Cannot save order:\n\n${errorMessages}`;
}
