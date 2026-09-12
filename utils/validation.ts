// Validate phone number (Pakistani format)
export const isValidPhone = (phone: string): boolean => {
  const phoneRegex = /^(\+92|0)?[0-9]{10}$/;
  return phoneRegex.test(phone.replace(/\s/g, ''));
};

// Validate order has items
export const hasOrderItems = (items: any[]): boolean => {
  return Array.isArray(items) && items.length > 0;
};

// Validate item quantity
export const isValidQuantity = (quantity: number): boolean => {
  return quantity > 0 && Number.isInteger(quantity);
};

// Validate price
export const isValidPrice = (price: number): boolean => {
  return price >= 0 && isFinite(price);
};

// Validate order total
export const isValidOrderTotal = (total: number): boolean => {
  return total >= 0 && isFinite(total);
};

// Validate customer name (optional but if provided, should have at least 2 chars)
export const isValidCustomerName = (name: string | undefined): boolean => {
  if (!name) return true; // Optional
  return name.trim().length >= 2;
};

// Validate delivery address
export const isValidDeliveryAddress = (address: string): boolean => {
  return address.trim().length >= 5;
};

// Validate table number
export const isValidTableNumber = (tableNum: string): boolean => {
  return tableNum.trim().length > 0 && /^[A-Za-z0-9]+$/.test(tableNum);
};

// Validate discount
export const isValidDiscount = (discount: number, subtotal: number, type: 'percentage' | 'fixed'): boolean => {
  if (type === 'percentage') {
    return discount >= 0 && discount <= 100;
  }
  return discount >= 0 && discount <= subtotal;
};

// Validate payment amount
export const isValidPaymentAmount = (amount: number, total: number): boolean => {
  return amount > 0 && amount >= total;
};

// Validate order before completion
export const validateOrderCompletion = (data: {
  items: any[];
  orderType: string;
  paymentMethod: string;
  customerName?: string;
  deliveryAddress?: string;
  tableNumber?: string;
  total: number;
}): { valid: boolean; errors: string[] } => {
  const errors: string[] = [];

  if (!hasOrderItems(data.items)) {
    errors.push('Order must have at least one item');
  }

  if (!isValidOrderTotal(data.total)) {
    errors.push('Order total is invalid');
  }

  if (!isValidCustomerName(data.customerName)) {
    errors.push('Customer name must be at least 2 characters');
  }

  if (data.orderType === 'delivery' && !isValidDeliveryAddress(data.deliveryAddress || '')) {
    errors.push('Delivery address must be at least 5 characters');
  }

  if (data.orderType === 'dine-in' && !isValidTableNumber(data.tableNumber || '')) {
    errors.push('Table number is required for dine-in orders');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
};
