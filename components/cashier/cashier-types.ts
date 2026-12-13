import type { DealComponent } from '@/lib/pos-deals';

export const selectStyle = `
  select {
    border-radius: 0.375rem;
  }
  select option {
    background-color: #000;
    color: #fff;
    padding: 8px;
    margin: 4px 0;
  }
  select option:hover {
    background-color: #1f2937;
  }
  select option:checked {
    background-color: #3b82f6;
    color: #fff;
  }
`;

export interface OrderItem {
  id: string;
  name: string;
  category?: string;
  quantity: number;
  price: number;
  total: number;
  notes?: string;
  dealItems?: string[];
  /** Structured products inside a deal for inventory recipe resolution. */
  dealComponents?: DealComponent[];
  /** Base product name (without the variant suffix), used to resolve the recipe. */
  productName?: string;
  /** Variant/size sold (e.g. "Large"); '' for size-less products. Drives per-variant deduction. */
  variant?: string;
  /** Kitchen course (1 = starters, 2 = mains, 3 = dessert). Unset fires with the order. */
  course?: number;
  /** Stamped at settlement: this course had been fired before payment. */
  fired?: boolean;
}

export interface Variant {
  label: string;
  price: number;
}

export interface Product {
  id: number;
  name: string;
  category: string;
  price: number;
  description?: string;
  variants?: Variant[];
  /** Admin-uploaded product art; when present it overrides the id-based image path. */
  image?: string;
}

export interface CashierScreenProps {
  onLogout: () => void;
  /** When provided (i.e. POS was launched from the admin panel), a "Dashboard" button
   *  is shown in the header that returns to the admin dashboard. Omitted for a direct
   *  cashier login, in which case no Dashboard button is rendered. */
  onBackToDashboard?: () => void;
}

declare global {
  interface Window {
    __posPendingPaymentOrder?: unknown;
    __posResumeOrder?: unknown;
  }
}

/**
 * Amount still owed on a ticket. `credit` is authoritative once a ticket has been
 * through settlement — a credit-ledger payment leaves cash/card/online at 0, so
 * subtracting tenders alone would report the whole bill as still due. Mirrors
 * `leftToPay` in operations/order-history.tsx.
 *
 * NOTE: `credit: 0` is a real value (Pay Now with no amount), not "no credit
 * field" — fall through to total-minus-tenders so a plain unpaid bill shows its
 * true due. Mirrors `leftToPay` in operations/order-history.tsx.
 */
export function owedOnOrder(o: { total?: number; credit?: number; cash?: number; card?: number; online?: number }): number {
  if (o.credit != null && o.credit > 0) return o.credit;
  return Math.max(0, (o.total ?? 0) - ((o.cash ?? 0) + (o.card ?? 0) + (o.online ?? 0)));
}

/** Smart quick-tender amounts: exact total + next 3 higher round notes. */
export function quickTenderAmounts(total: number): number[] {
  const exact = Math.max(0, Math.round(total * 100) / 100);
  const ladder = [500, 1000, 2000, 5000, 10000];
  const picks: number[] = [exact];
  for (const note of ladder) {
    if (note > exact && picks.length < 4) picks.push(note);
  }
  const nextStep = exact >= 5000 ? 1000 : 500;
  let candidate = Math.ceil((exact + 1) / nextStep) * nextStep;
  while (picks.length < 4) {
    if (!picks.includes(candidate)) picks.push(candidate);
    candidate += nextStep;
  }
  return picks;
}
