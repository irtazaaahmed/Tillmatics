import { CompletedOrder, OrderItem } from '@/types/cashier';
import { generateOrderNumber, calculateTotal } from '@/utils/calculations';

/**
 * Service layer for order operations
 * Handles all business logic related to orders
 */

export class OrderService {
  /**
   * Create a new completed order
   */
  static createCompletedOrder(data: {
    counter: number;
    token: number;
    items: OrderItem[];
    orderType: 'takeaway' | 'delivery' | 'dine-in';
    paymentMethod: 'cash' | 'card' | 'online' | 'split';
    subtotal: number;
    discount: number;
    discountPercentage: number;
    deliveryFee?: number;
    cash?: number;
    card?: number;
    online?: number;
    credit?: number;
    change?: number;
    customerName?: string;
    customerPhone?: string;
    riderName?: string;
    deliveryPhone?: string;
    deliveryAddress?: string;
    takeawayPhone?: string;
    takeawayAddress?: string;
    tableNumber?: string;
    waiterName?: string;
  }): CompletedOrder {
    const total = calculateTotal(
      data.subtotal,
      data.discount,
      data.deliveryFee || 0
    );

    return {
      id: `order-${Date.now()}-${Math.random()}`,
      orderNumber: generateOrderNumber(data.counter),
      token: data.token,
      items: data.items,
      orderType: data.orderType,
      paymentMethod: data.paymentMethod,
      paymentStatus: (data.cash || data.card || data.online) ? 'PAID' : 'UNPAID',
      subtotal: data.subtotal,
      discount: data.discount,
      discountPercentage: data.discountPercentage,
      total,
      cash: data.cash,
      card: data.card,
      online: data.online,
      credit: data.credit,
      change: data.change,
      deliveryFee: data.deliveryFee,
      isReversed: false,
      isDeleted: false,
      timestamp: new Date(),
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      riderName: data.riderName,
      deliveryPhone: data.deliveryPhone,
      deliveryAddress: data.deliveryAddress,
      takeawayPhone: data.takeawayPhone,
      takeawayAddress: data.takeawayAddress,
      tableNumber: data.tableNumber,
      waiterName: data.waiterName,
    };
  }

  /**
   * Reverse an order
   */
  static reverseOrder(order: CompletedOrder): CompletedOrder {
    return {
      ...order,
      isReversed: true,
      paymentStatus: 'REVERSED',
    };
  }

  /**
   * Refund an order
   */
  static refundOrder(order: CompletedOrder): CompletedOrder {
    return {
      ...order,
      isDeleted: true,
      paymentStatus: 'UNPAID', // Reset for potential reuse
    };
  }

  /**
   * Add partial payment to unpaid order
   */
  static addPartialPayment(
    order: CompletedOrder,
    amount: number,
    method: 'cash' | 'card' | 'online'
  ): CompletedOrder {
    if (order.paymentStatus === 'PAID') {
      return order; // Already paid
    }

    const updatedOrder = { ...order };

    if (method === 'cash') updatedOrder.cash = (updatedOrder.cash || 0) + amount;
    if (method === 'card') updatedOrder.card = (updatedOrder.card || 0) + amount;
    if (method === 'online') updatedOrder.online = (updatedOrder.online || 0) + amount;

    const totalPaid = (updatedOrder.cash || 0) + (updatedOrder.card || 0) + (updatedOrder.online || 0);

    if (totalPaid >= order.total) {
      updatedOrder.paymentStatus = 'PAID';
      updatedOrder.change = totalPaid - order.total;
    }

    return updatedOrder;
  }

  /**
   * Validate order before saving
   */
  static validateOrder(order: CompletedOrder): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!order.items || order.items.length === 0) {
      errors.push('Order must have at least one item');
    }

    if (order.total <= 0) {
      errors.push('Order total must be greater than 0');
    }

    if (order.orderType === 'delivery' && !order.deliveryAddress) {
      errors.push('Delivery address is required for delivery orders');
    }

    if (order.orderType === 'dine-in' && !order.tableNumber) {
      errors.push('Table number is required for dine-in orders');
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  /**
   * Sort orders by date (newest first)
   */
  static sortOrders(orders: CompletedOrder[]): CompletedOrder[] {
    return [...orders].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }
}
