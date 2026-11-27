/**
 * The Overview's own arithmetic, kept out of the components so it can be run as a check:
 *
 *   node --experimental-strip-types __tests__/overview-metrics.check.mjs
 *
 * Nothing here reads a store, `window` or `localStorage` — the caller hands in orders,
 * expenses and the period's days, exactly like `lib/finance-rollup.ts`. That is what lets a
 * rupee on the dashboard be proved rather than asserted by a screenshot.
 *
 * Two absences are load-bearing and must stay absent, because no record backs them:
 * covers (an order carries no party size — only a reservation does) and delivery zones
 * (a delivery order carries no address string to match a zone against).
 */

import { businessDateOf, type PosOrder } from '@/lib/pos-store';
import { grossOf } from '@/lib/finance-rollup';

/** Display names are folded the way the till records them, never fuzzy-matched. */
export const normName = (raw: string | null | undefined): string => (raw ?? '').trim().toLowerCase();

/** The category a line falls back to when the ticket carries none. Named, not hidden. */
export const UNCATEGORISED = 'Uncategorised';

type Line = {
  name?: string;
  productName?: string;
  variant?: string;
  category?: string;
  price?: number;
  quantity?: number;
  total?: number;
};

const lineRevenue = (l: Line) => l.total ?? (l.price || 0) * (l.quantity || 0);
const lineUnits = (l: Line) => l.quantity || 0;
const dishKey = (l: Line) => normName(l.productName ?? l.name) || normName(l.name);

/** A ticket counts toward the window on the till's own business date, and a cancelled
 *  ticket never sells anything — the same two rules every other tile on this board obeys. */
function windowedOrders(orders: PosOrder[], days: Set<string>): PosOrder[] {
  return orders.filter((o) => o.status !== 'CANCELLED' && days.has(businessDateOf(o.createdAt)));
}

export interface DishRow {
  /** Folded key: `productName ?? name`, lowercased. Variants roll up into it. */
  key: string;
  name: string;
  /** Distinct raw variant strings seen on the key, empty when the till sent none. */
  variants: string[];
  category: string;
  /** How many tickets ordered it — not how many plates. A table of four ordering one
   *  kebab is one ticket, which is the number an owner reads as demand. */
  tickets: number;
  units: number;
  revenue: number;
}

/**
 * Ranked by tickets, then revenue. Grouping on `productName ?? name` with the variant folded
 * means "Chicken Tikka (Large)" and "Chicken Tikka (Regular)" report as one dish, and the
 * variants it came in are listed rather than dropped.
 */
export function topDishes(orders: PosOrder[], days: Set<string>, limit = 5): DishRow[] {
  const byKey = new Map<string, DishRow & { variantSet: Set<string>; ticketKeys: Set<string> }>();
  windowedOrders(orders, days).forEach((order, index) => {
    // PosOrder.id is optional, so an in-flight ticket still needs a stable identity.
    const ticketId = order.id ?? `row-${index}`;
    for (const l of order.items ?? []) {
      const key = dishKey(l);
      if (!key) continue;
      let row = byKey.get(key);
      if (!row) {
        row = {
          key,
          name: (l.productName ?? l.name ?? '').trim() || key,
          variants: [],
          category: l.category?.trim() || UNCATEGORISED,
          tickets: 0,
          units: 0,
          revenue: 0,
          variantSet: new Set<string>(),
          ticketKeys: new Set<string>(),
        };
        byKey.set(key, row);
      }
      if (l.variant?.trim()) row.variantSet.add(l.variant.trim());
      if (!row.ticketKeys.has(ticketId)) {
        row.ticketKeys.add(ticketId);
        row.tickets += 1;
      }
      row.units += lineUnits(l);
      row.revenue += lineRevenue(l);
    }
  });
  return [...byKey.values()]
    .map((row) => ({
      key: row.key,
      name: row.name,
      variants: [...row.variantSet].sort(),
      category: row.category,
      tickets: row.tickets,
      units: row.units,
      revenue: row.revenue,
    }))
    .sort((a, b) => b.tickets - a.tickets || b.revenue - a.revenue || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, limit));
}

export interface CategoryRow {
  name: string;
  revenue: number;
  tickets: number;
  /** Percent of the window's line revenue, 0-100. */
  share: number;
}

/** Line revenue by the category stamped on the ticket line. Lines with no category land in
 *  `Uncategorised` rather than being spread across the named ones. */
export function categorySales(orders: PosOrder[], days: Set<string>): CategoryRow[] {
  const byCat = new Map<string, { revenue: number; tickets: Set<string> }>();
  let total = 0;
  windowedOrders(orders, days).forEach((order, index) => {
    const ticketId = order.id ?? `row-${index}`;
    for (const l of order.items ?? []) {
      if (!dishKey(l)) continue;
      const name = l.category?.trim() || UNCATEGORISED;
      const slot = byCat.get(name) ?? { revenue: 0, tickets: new Set<string>() };
      slot.revenue += lineRevenue(l);
      slot.tickets.add(ticketId);
      byCat.set(name, slot);
      total += lineRevenue(l);
    }
  });
  return [...byCat.entries()]
    .map(([name, v]) => ({
      name,
      revenue: v.revenue,
      tickets: v.tickets.size,
      share: total ? (v.revenue / total) * 100 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));
}

export interface HourRow {
  /** 0-23, the till's own local hour. */
  hour: number;
  /** e.g. `1:00 PM – 2:00 PM`. */
  label: string;
  tickets: number;
  revenue: number;
}

const hourLabel = (hour: number) => {
  const at = (h: number) =>
    new Date(2000, 0, 1, h % 24).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${at(hour)} – ${at(hour + 1)}`;
};

/** Ticket counts and revenue per clock hour, only for hours that actually traded. */
export function salesByHour(orders: PosOrder[], days: Set<string>): HourRow[] {
  const byHour = new Map<number, HourRow>();
  for (const order of windowedOrders(orders, days)) {
    const hour = new Date(order.createdAt).getHours();
    const row = byHour.get(hour) ?? { hour, label: hourLabel(hour), tickets: 0, revenue: 0 };
    row.tickets += 1;
    row.revenue += grossOf(order);
    byHour.set(hour, row);
  }
  return [...byHour.values()].sort((a, b) => a.hour - b.hour);
}

/** The busiest hour, or null when the window is empty — never hour 0 by default. */
export function peakHour(rows: HourRow[]): HourRow | null {
  let best: HourRow | null = null;
  for (const r of rows) if (!best || r.tickets > best.tickets) best = r;
  return best;
}

/** Digits only, last ten. Deliberately local: the board needs one identity per guest across
 *  the orders on this device, not the CRM's full normalisation. */
export const foldPhone = (raw: string | null | undefined): string => (raw ?? '').replace(/\D/g, '').slice(-10);

export interface CustomerMix {
  /** Tickets in the window from a phone first seen inside the window. */
  newTickets: number;
  /** Tickets in the window from a phone seen on this device before the window. */
  returningTickets: number;
  /** In-window tickets carrying no phone at all — counted, never folded into either side. */
  unidentified: number;
  newRevenue: number;
  returningRevenue: number;
}

/**
 * New vs returning, from order history only. "Seen before" means before the first day of the
 * window in the `orders` array the caller passed — which is what is on this device. A till
 * that has only just started recording will read every guest as new, and the tile says so.
 */
export function customerMix(orders: PosOrder[], days: Set<string>): CustomerMix {
  const firstSeen = new Map<string, string>();
  for (const o of orders) {
    const phone = foldPhone(o.customerPhone);
    if (!phone) continue;
    const day = businessDateOf(o.createdAt);
    const seen = firstSeen.get(phone);
    if (!seen || day < seen) firstSeen.set(phone, day);
  }
  const inWindow = windowedOrders(orders, days);
  const windowStart = inWindow.reduce((min, o) => {
    const d = businessDateOf(o.createdAt);
    return !min || d < min ? d : min;
  }, '');
  let newTickets = 0;
  let returningTickets = 0;
  let unidentified = 0;
  let newRevenue = 0;
  let returningRevenue = 0;
  for (const o of inWindow) {
    const phone = foldPhone(o.customerPhone);
    const gross = grossOf(o);
    if (!phone) {
      unidentified += 1;
      continue;
    }
    if (windowStart && (firstSeen.get(phone) ?? windowStart) < windowStart) {
      returningTickets += 1;
      returningRevenue += gross;
    } else {
      newTickets += 1;
      newRevenue += gross;
    }
  }
  return { newTickets, returningTickets, unidentified, newRevenue, returningRevenue };
}

/** The slice of an expense line this rollup reads. `Expense` in
 *  `lib/inventory-store.ts` satisfies it; the lib does not import the store. */
export interface ExpenseCategoryLike {
  date: string;
  amount: number;
  category?: string;
}

export interface ExpenseRow {
  category: string;
  amount: number;
  lines: number;
  /** Percent of the window's money out, 0-100. */
  share: number;
}

/** Money out by expense category — the shape a P&L reader looks for second after sales.
 *  Payroll keeps its own category because `rollupByDay` treats it as a slice of expenses. */
export function expenseByCategory(expenses: ExpenseCategoryLike[], days: Set<string>): ExpenseRow[] {
  const byCat = new Map<string, { amount: number; lines: number }>();
  let total = 0;
  for (const e of expenses) {
    if (!days.has(e.date)) continue;
    const name = e.category?.trim() || 'Uncategorised';
    const slot = byCat.get(name) ?? { amount: 0, lines: 0 };
    slot.amount += e.amount || 0;
    slot.lines += 1;
    byCat.set(name, slot);
    total += e.amount || 0;
  }
  return [...byCat.entries()]
    .map(([category, v]) => ({
      category,
      amount: v.amount,
      lines: v.lines,
      share: total ? (v.amount / total) * 100 : 0,
    }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));
}

export interface DeliverySummary {
  tickets: number;
  /** Still awaiting a completion stamp, so still live. */
  open: number;
  completed: number;
  /** Delivery tickets killed in the window. `windowedOrders` drops them from the money side. */
  cancelled: number;
  fees: number;
  /** Completed deliveries naming a rider — attribution the ticket actually carries. */
  withRider: number;
  withoutRider: number;
}

/** Delivery from the tickets themselves. No positions, no distances, no ETAs: an order is a
 *  record of what happened at the till, not a telemetry feed. */
export function deliveryOverview(orders: PosOrder[], days: Set<string>): DeliverySummary {
  const out: DeliverySummary = { tickets: 0, open: 0, completed: 0, cancelled: 0, fees: 0, withRider: 0, withoutRider: 0 };
  for (const o of orders) {
    if (o.orderType !== 'delivery' || !days.has(businessDateOf(o.createdAt))) continue;
    if (o.status === 'CANCELLED') {
      out.cancelled += 1;
      continue;
    }
    out.tickets += 1;
    out.fees += o.deliveryFee || 0;
    const done = Boolean(o.completedAt);
    if (done) out.completed += 1;
    else out.open += 1;
    if (o.riderName?.trim()) out.withRider += 1;
    else out.withoutRider += 1;
  }
  return out;
}

export interface MarginInput {
  /** Window gross sales — the denominator every restaurant ratio uses. */
  gross: number;
  /** Payroll expense posted inside the window, from `FinanceDayRow.payroll`. */
  payroll: number;
  /** Whether a finalized payroll run actually posted. Zero without a run is unknown, not free labour. */
  payrollPosted: boolean;
  /** `foodCostSplit(...).pct` — already null when no sold line books a stock draw. */
  foodCostPct: number | null;
}

export interface Margins {
  labourPct: number | null;
  /** Prime cost: food + labour as a percent of sales. Null unless both halves are measured. */
  primeCostPct: number | null;
  /** 100 − prime cost, same null rule. */
  grossMarginPct: number | null;
  /** Why a null is a null, for the caption. */
  reasons: string[];
}

/**
 * The two ratios a restaurant owner is run on, and the one number that combines them.
 *
 * A missing half is never papered over: labour needs a posted payroll run (`payrollPosted`),
 * food needs at least one sold line that books a stock draw (`foodCostPct !== null`). Prime
 * cost then stays null until both exist, because a half-estimated ratio on a finance board
 * reads as measured.
 */
export function marginRatios(input: MarginInput): Margins {
  const reasons: string[] = [];
  const labourPct = input.gross > 0 && input.payrollPosted ? (input.payroll / input.gross) * 100 : null;
  if (!input.payrollPosted) reasons.push('no payroll run posted in this period');
  if (input.gross <= 0) reasons.push('no sales to measure against');
  if (input.foodCostPct === null) reasons.push('no sold line books a stock draw yet');
  const primeCostPct = labourPct !== null && input.foodCostPct !== null ? labourPct + input.foodCostPct : null;
  return {
    labourPct,
    primeCostPct,
    grossMarginPct: primeCostPct === null ? null : 100 - primeCostPct,
    reasons,
  };
}
