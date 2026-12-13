import type { DealComponent } from '@/lib/pos-deals';

// Order-related types
export interface OrderItem {
  id: string;
  name: string;
  category?: string;
  price: number;
  quantity: number;
  total?: number;
  notes?: string;
  dealItems?: string[];
  dealComponents?: DealComponent[];
  productName?: string;
  variant?: string;
  /** Kitchen course (1 = starters, 2 = mains, 3 = dessert). Unset fires with the order. */
  course?: number;
  /** Stamped at settlement: this course had been fired before payment. */
  fired?: boolean;
}

export interface TillOrderItem extends OrderItem {
  total: number;
}

export interface CompletedOrder {
  id: string;
  orderNumber: string;
  token: number;
  items: OrderItem[];
  orderType: 'takeaway' | 'delivery' | 'dine-in';
  paymentMethod: 'cash' | 'card' | 'online' | 'split';
  // CANCELLED is a settled-but-unresolved state: the ticket was killed from the
  // over-time alert, so it leaves the live board but stays in Order History
  // waiting for the cashier to decide Reverse or Refund.
  status: 'UNPAID' | 'PARTIAL' | 'PAID' | 'REVERSED' | 'REFUNDED' | 'CANCELLED' | 'DELETED';
  subtotal: number;
  discount: number;
  discountPercentage: number;
  total: number;
  
  // New unified payment fields (replacing cash/card/online with paymentMethods array)
  amountReceived?: number;  // total amount paid by customer
  totalAmount?: number;     // order total (same as 'total', added for consistency)
  creditAmount?: number;    // remaining unpaid balance (Partial only)
  paymentMethods?: Array<{ method: 'CASH' | 'CARD' | 'ONLINE'; amount: number }>;
  
  // Legacy payment fields (kept for backward compatibility)
  cash?: number;
  card?: number;
  online?: number;
  credit?: number;
  change?: number;
  
  // Separate reversal fields
  reversalAmount?: number;
  reversalStatus?: 'NONE' | 'PARTIAL' | 'FULL';
  
  // Separate refund fields
  refundAmount?: number;
  refundStatus?: 'NONE' | 'PARTIAL' | 'FULL';
  
  // Unified payment status
  paymentStatus?: 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERPAID';
  
  // Audit trail for reversals
  reversedAt?: Date;
  reversedBy?: string;
  
  // Audit trail for refunds
  refundedAt?: Date;
  refundedBy?: string;
  
  deliveryFee?: number;
  timestamp: Date;
  customerName?: string;
  customerPhone?: string;
  riderName?: string;
  deliveryPhone?: string;
  deliveryAddress?: string;
  takeawayPhone?: string;
  takeawayAddress?: string;
  tableNumber?: string;
  waiterName?: string;
}

// Payment state
export interface PaymentState {
  method: 'cash' | 'card' | 'online' | 'split';
  cashReceived: string;
  splitCash: string;
  splitOnline: string;
  splitCard: string;
  creditBalance: number;
}

// Delivery state
export interface DeliveryState {
  fee: string;
  riderName: string;
  deliveryPhone: string;
  deliveryAddress: string;
}

// Takeaway state
export interface TakeawayState {
  phone: string;
  address: string;
}

// Dine-in state
export interface DineInState {
  tableNumber: string;
  waiterName: string;
}

// UI state
export interface UIState {
  showPaymentModal: boolean;
  showHistoryModal: boolean;
  showPaymentHistoryModal: boolean;
  selectedHistoryOrder: CompletedOrder | null;
  paymentHistoryOrder: (CompletedOrder & { index: number }) | null;
}

// Filter state
export interface FilterState {
  searchQuery: string;
  filterStatus: 'all' | 'PAID' | 'UNPAID' | 'PARTIAL' | 'REVERSED' | 'REFUNDED';
}
