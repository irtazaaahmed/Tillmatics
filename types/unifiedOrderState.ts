import { OrderItem } from './cashier';

/**
 * Unified Order State Object
 * Consolidates all order-related fields into a single state object
 * Ensures atomic updates - all fields update together, never partially
 */
export interface UnifiedOrderState {
  // Basic order info
  orderType: 'dine-in' | 'takeaway' | 'delivery' | null;
  orderItems: OrderItem[];
  
  // Customer info
  customerName: string;
  waiterName: string;
  tableNumber: string;
  riderName: string;
  
  // Contact info
  dineInPhone: string;
  takeawayPhone: string;
  deliveryPhone: string;
  
  // Delivery info
  deliveryAddress: string;
  deliveryFee: string;
  
  // Takeaway info
  takeawayAddress: string;
  
  // Pricing
  // `id`/`name` are populated when the discount came from a managed rule in the
  // shared `discounts` table (via the checkout picker), so the finalized order
  // can be linked back to that rule; a manually keyed discount leaves them unset.
  discount: { type: 'percentage' | 'fixed'; value: number; id?: string; name?: string } | null;
  deliveryFeeParsed: number;
}

/**
 * Initial/default state for a new order
 * All fields start empty/null, ready for user input
 */
export const DEFAULT_UNIFIED_ORDER_STATE: UnifiedOrderState = {
  orderType: null,
  orderItems: [],
  customerName: '',
  waiterName: '',
  tableNumber: '',
  riderName: '',
  dineInPhone: '',
  takeawayPhone: '',
  deliveryPhone: '',
  deliveryAddress: '',
  deliveryFee: '',
  takeawayAddress: '',
  discount: null,
  deliveryFeeParsed: 0,
};

/**
 * Creates a complete reset of the order state
 * Use this after order punch to ensure fresh start
 */
export function createResetOrderState(): UnifiedOrderState {
  return { ...DEFAULT_UNIFIED_ORDER_STATE };
}

/**
 * Partial update helper - merge updates with existing state
 * Ensures type safety and prevents accidental field loss
 */
export function updateOrderState(
  currentState: UnifiedOrderState,
  updates: Partial<UnifiedOrderState>
): UnifiedOrderState {
  return {
    ...currentState,
    ...updates,
  };
}
