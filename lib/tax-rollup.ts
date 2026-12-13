// GST / tax arithmetic for the whole app, in one pure module.
//
// Deliberately import-free so `node --experimental-strip-types
// __tests__/tax-rollup.check.mjs` can run it headless — the same reason
// `lib/kds-settings.ts` takes `slaOf` as an argument instead of importing the
// store. `dateOf` is injected for the same reason: the business-day rule belongs
// to `pos-store` (it needs the owner's cutoff and timezone), and restating it
// here would give the day boundary two owners.

export interface TaxField {
  name: string;
  rate: number;
  amount: number;
}

/** An order reduced to what the tax math reads. */
export interface TaxableOrder {
  subtotal: number;
  discount?: { type: 'percentage' | 'fixed'; value: number; amount: number };
  tax?: TaxField;
  createdAt: number;
  status?: string;
}

export const TAX_NAME = 'GST';

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * The discounted item subtotal — the base GST is charged on. Delivery is NOT
 * included: the till has never added `deliveryFee` to `total`, so folding it in
 * here would change what a customer pays for a reason unrelated to tax.
 */
export function taxableBaseOf(o: Pick<TaxableOrder, 'subtotal' | 'discount'>): number {
  return Math.max(0, (o.subtotal || 0) - (o.discount?.amount || 0));
}

/**
 * The single checkout money path: net → tax → total. `cashier-screen` calls this
 * once and feeds every downstream number (tender, change, the order record, the
 * receipt preview) from its result, so the till and the tax report cannot drift.
 */
export function checkoutTotals(
  subtotal: number,
  discountAmount: number,
  ratePct: number,
  servicePct = 0,
): { net: number; tax: TaxField; service: { rate: number; amount: number }; total: number } {
  const net = Math.max(0, (subtotal || 0) - (discountAmount || 0));
  const amount = round2(net * (ratePct || 0) / 100);
  // Service charge rides on the discounted net alongside tax; default 0 keeps
  // every existing caller's total byte-identical.
  const serviceAmount = round2(net * (servicePct || 0) / 100);
  return {
    net,
    tax: { name: TAX_NAME, rate: ratePct || 0, amount },
    service: { rate: servicePct || 0, amount: serviceAmount },
    total: round2(net + amount + serviceAmount),
  };
}

/** What an order actually carried. Orders written before a rate existed = zero. */
export function taxOf(o: TaxableOrder): TaxField {
  return o.tax ?? { name: TAX_NAME, rate: 0, amount: 0 };
}

export interface TaxDayRow {
  date: string;
  orders: number;
  /** Orders on which the till charged no tax — the audit trail wants this count. */
  untaxedOrders: number;
  taxableBase: number;
  taxCollected: number;
  /** Blended effective rate, so a day of mixed-rate orders still reads correctly. */
  effectiveRatePct: number;
}

/**
 * Group stamped tax by business date, newest first. A cancelled, reversed or
 * refunded order is excluded the same way the finance rollup excludes it — tax
 * was never kept on a sale that was unwound.
 */
export function taxRowsByDay(
  orders: TaxableOrder[],
  dateOf: (o: TaxableOrder) => string,
): TaxDayRow[] {
  const byDay = new Map<string, TaxableOrder[]>();
  for (const o of orders) {
    if (o.status === 'CANCELLED' || o.status === 'REVERSED' || o.status === 'REFUNDED') continue;
    const d = dateOf(o);
    const bucket = byDay.get(d);
    if (bucket) bucket.push(o);
    else byDay.set(d, [o]);
  }

  const rows: TaxDayRow[] = [];
  for (const [date, list] of Array.from(byDay.entries())) {
    const taxableBase = list.reduce((s, o) => s + taxableBaseOf(o), 0);
    const taxCollected = list.reduce((s, o) => s + taxOf(o).amount, 0);
    rows.push({
      date,
      orders: list.length,
      untaxedOrders: list.filter((o) => taxOf(o).amount <= 0).length,
      taxableBase: round2(taxableBase),
      taxCollected: round2(taxCollected),
      effectiveRatePct: taxableBase > 0 ? round2((taxCollected / taxableBase) * 100) : 0,
    });
  }
  return rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export interface TaxTotals {
  days: number;
  orders: number;
  untaxedOrders: number;
  taxableBase: number;
  taxCollected: number;
  effectiveRatePct: number;
}

export function taxTotalsOf(rows: TaxDayRow[]): TaxTotals {
  const taxableBase = rows.reduce((s, r) => s + r.taxableBase, 0);
  const taxCollected = rows.reduce((s, r) => s + r.taxCollected, 0);
  return {
    days: rows.length,
    orders: rows.reduce((s, r) => s + r.orders, 0),
    untaxedOrders: rows.reduce((s, r) => s + r.untaxedOrders, 0),
    taxableBase: round2(taxableBase),
    taxCollected: round2(taxCollected),
    effectiveRatePct: taxableBase > 0 ? round2((taxCollected / taxableBase) * 100) : 0,
  };
}

/** Orders inside [from, to] inclusive, on the ISO business date the caller resolved. */
export function withinDates<T>(rows: T[], dateOf: (r: T) => string, from: string, to: string): T[] {
  if (!from && !to) return rows;
  return rows.filter((r) => {
    const d = dateOf(r);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });
}
