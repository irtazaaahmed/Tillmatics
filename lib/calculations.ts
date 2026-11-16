import { OrderItem, CompletedOrder } from '@/types/cashier';

// Calculate subtotal from items
export const calculateSubtotal = (items: OrderItem[]): number => {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
};

// Calculate discount amount
export const calculateDiscount = (
  subtotal: number,
  discount: { type: 'percentage' | 'fixed'; value: number } | null
): number => {
  if (!discount) return 0;
  return discount.type === 'percentage'
    ? (subtotal * discount.value) / 100
    : discount.value;
};

// Calculate total
export const calculateTotal = (subtotal: number, discountAmount: number, deliveryFee: number = 0): number => {
  return Math.max(0, subtotal - discountAmount + deliveryFee);
};

// Calculate change
export const calculateChange = (cashReceived: number, orderTotal: number): number => {
  return Math.max(0, cashReceived - orderTotal);
};

// Validate payment is complete
export const isPaymentComplete = (
  paymentMethod: string,
  orderTotal: number,
  cashReceived?: number,
  splitTotal?: number
): boolean => {
  if (paymentMethod === 'cash') {
    return (cashReceived || 0) >= orderTotal;
  }
  if (paymentMethod === 'split') {
    return (splitTotal || 0) >= orderTotal;
  }
  // Card and online are assumed complete
  return true;
};

// Format currency
export const formatCurrency = (amount: number, symbol: string = 'Rs'): string => {
  return `${symbol} ${amount.toFixed(2)}`;
};

// Generate order number
export const generateOrderNumber = (counter: number): string => {
  return `ORD-${String(counter).padStart(5, '0')}`;
};

// Group orders by date
export const groupOrdersByDate = (orders: CompletedOrder[]): Record<string, CompletedOrder[]> => {
  return orders.reduce((groups, order) => {
    const date = new Date(order.timestamp).toLocaleDateString();
    if (!groups[date]) {
      groups[date] = [];
    }
    groups[date].push(order);
    return groups;
  }, {} as Record<string, CompletedOrder[]>);
};

// Calculate daily summary
export const calculateDailySummary = (orders: CompletedOrder[]) => {
  const paidOrders = orders.filter(o => o.paymentStatus === 'PAID');
  const unpaidOrders = orders.filter(o => o.paymentStatus === 'UNPAID');
  const reversedOrders = orders.filter(o => o.status === 'REVERSED');

  return {
    totalOrders: orders.length,
    totalAmount: paidOrders.reduce((sum, o) => sum + o.total, 0),
    paidCount: paidOrders.length,
    unpaidCount: unpaidOrders.length,
    reversedCount: reversedOrders.length,
    averageOrderValue: paidOrders.length > 0 
      ? paidOrders.reduce((sum, o) => sum + o.total, 0) / paidOrders.length 
      : 0,
  };
};
