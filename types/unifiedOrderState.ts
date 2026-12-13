import type { TillOrderItem } from './cashier';

/**
 * Unified Order State Object
 * Consolidates all order-related fields into a single state object
 * Ensures atomic updates - all fields update together, never partially
 */
export interface UnifiedOrderState {
  // Basic order info
  orderType: 'dine-in' | 'takeaway' | 'delivery' | null;
  orderItems: TillOrderItem[];
  
  // Customer info
  customerName: string;
  waiterName: string;
  tableNumber: string;
  riderName: string;
  /**
   * The booking this ticket came from, stamped by the till's Open hand-off and
   * nothing else. Paying a ticket that carries one closes that booking, which
   * frees its table before the end of the booked window.
   */
  reservationId: number | null;
  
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
  /** Service-charge percent on this ticket (0 = none; the till toggle cycles 0/5/10). */
  servicePct: number;
  /** Courses already fired to the kitchen before payment. */
  firedCourses: number[];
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
  reservationId: null,
  dineInPhone: '',
  takeawayPhone: '',
  deliveryPhone: '',
  deliveryAddress: '',
  deliveryFee: '',
  takeawayAddress: '',
  discount: null,
  deliveryFeeParsed: 0,
  servicePct: 0,
  firedCourses: [],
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

/**
 * The in-progress ticket, kept across unmounts.
 *
 * `AdminPanel` swaps to the till by returning `<CashierScreen/>` early, so the
 * two screens are never mounted together: going back to the dashboard to add a
 * recipe, check stock or take a call unmounts the till and destroys whatever was
 * punched. This key is what makes that round trip cost nothing.
 *
 * Deliberately NOT cleared by a reload — it is the current ticket, not a
 * session cache. Sign-out clears it (so the next operator at the terminal does
 * not inherit someone's guest phone number), and so does settling, holding or
 * voiding the ticket.
 */
const TILL_DRAFT_KEY = 'pos:till-draft';

/** A ticket is worth keeping only while it actually has something on it. */
export function isDraftWorthy(s: UnifiedOrderState): boolean {
  return (
    s.orderItems.length > 0 ||
    s.customerName !== '' ||
    s.waiterName !== '' ||
    s.tableNumber !== '' ||
    s.riderName !== '' ||
    s.dineInPhone !== '' ||
    s.takeawayPhone !== '' ||
    s.deliveryPhone !== '' ||
    s.deliveryAddress !== '' ||
    s.deliveryFee !== '' ||
    s.takeawayAddress !== '' ||
    s.discount !== null ||
    s.deliveryFeeParsed !== 0
  );
}

export function readTillDraft(): UnifiedOrderState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TILL_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.orderItems)) return null;
    // Merged over the defaults so a draft saved before a field existed still
    // hydrates with every key present.
    return { ...DEFAULT_UNIFIED_ORDER_STATE, ...parsed };
  } catch {
    return null;
  }
}

export function writeTillDraft(state: UnifiedOrderState): void {
  if (typeof window === 'undefined') return;
  try {
    if (!isDraftWorthy(state)) {
      window.localStorage.removeItem(TILL_DRAFT_KEY);
      return;
    }
    window.localStorage.setItem(TILL_DRAFT_KEY, JSON.stringify(state));
  } catch {
    /* quota or private mode — the till keeps working from memory */
  }
}

export function clearTillDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(TILL_DRAFT_KEY);
  } catch {
    /* ignore */
  }
}
