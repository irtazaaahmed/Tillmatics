/**
 * The arithmetic behind the admin report tabs, kept out of the JSX so it can be
 * run as a check:
 *
 *   node --experimental-strip-types __tests__/report-queries.check.mjs
 *
 * Nothing here reads a store — the caller hands in live records and the day
 * window. Every function computes from fields the app actually stores; anything
 * the stores cannot answer has no function here (and no figure on screen).
 *
 * Only type-only imports of the stores, plus the pure helpers `tax-rollup` and
 * `batch-expiry`, so a check can load this module without booting a store.
 */

import type { PosOrder } from '@/lib/pos-store';
import { EXPIRY_BUCKETS, expiryBucket, type ExpiryBucket } from '@/lib/batch-expiry';
import { taxableBaseOf } from '@/lib/tax-rollup';

/** An order reduced to the fields the tax screen reads. PosOrder satisfies it. */
export interface StampedOrder {
  subtotal: number;
  discount?: { type: 'percentage' | 'fixed'; value: number; amount: number };
  tax?: { name: string; rate: number; amount: number };
  createdAt: number;
  status?: string;
  orderType: string;
}

/**
 * One row per (tax rate, order type) across the window's orders, off the tax the
 * till actually stamped — never re-derived from today's configured rate. The
 * cancellation rule is deliberately identical to `taxRowsByDay` in
 * `lib/tax-rollup` (a second owner of the same rule lives there because that
 * module is frozen): an unwound sale carries no tax to file.
 */
export interface TaxRateRow {
  rateLabel: string;
  category: string;
  orders: number;
  taxable: number;
  tax: number;
}

export function taxRateRows(orders: StampedOrder[]): TaxRateRow[] {
  const map = new Map<string, TaxRateRow>();
  for (const o of orders) {
    if (o.status === 'CANCELLED' || o.status === 'REVERSED') continue;
    const stamped = o.tax;
    const rateLabel = stamped
      ? stamped.rate > 0
        ? `${stamped.rate}% ${stamped.name}`
        : `0% ${stamped.name} (exempt)`
      : 'Not stamped';
    const key = `${rateLabel}|${o.orderType}`;
    const row = map.get(key) ?? { rateLabel, category: o.orderType, orders: 0, taxable: 0, tax: 0 };
    row.orders += 1;
    row.taxable += taxableBaseOf(o);
    row.tax += stamped?.amount ?? 0;
    map.set(key, row);
  }
  return Array.from(map.values())
    .sort((a, b) => b.tax - a.tax || b.taxable - a.taxable)
    .map((r) => ({
      ...r,
      taxable: Math.round((r.taxable + Number.EPSILON) * 100) / 100,
      tax: Math.round((r.tax + Number.EPSILON) * 100) / 100,
    }));
}

/**
 * Attribute settled orders to roster staff by the name the till stamped at
 * checkout (`PosOrder.cashier`, written as `firstName lastName` from the
 * signed-in session). Orders punched before stamping existed, or by a name no
 * longer on the roster, fall into `unattributed` — they stay on screen as their
 * own row instead of being smeared across the staff who did not ring them.
 */
export interface OperatorRow {
  staffId: string;
  name: string;
  role: string;
  tickets: number;
  value: number; // Σ order total, same basis as the finance rollup's net
}

export function attributedByOperator(
  orders: Pick<PosOrder, 'cashier' | 'total'>[],
  staff: { id: string; firstName: string; lastName: string; role: string }[],
): { rows: OperatorRow[]; unattributed: { tickets: number; value: number } } {
  const byName = new Map(staff.map((m) => [`${m.firstName} ${m.lastName}`, m]));
  const rows = new Map<string, OperatorRow>();
  let unattributed = { tickets: 0, value: 0 };
  for (const o of orders) {
    const member = o.cashier ? byName.get(o.cashier) : undefined;
    if (!member) {
      unattributed = { tickets: unattributed.tickets + 1, value: unattributed.value + (o.total || 0) };
      continue;
    }
    const row = rows.get(member.id) ?? {
      staffId: member.id,
      name: `${member.firstName} ${member.lastName}`,
      role: member.role,
      tickets: 0,
      value: 0,
    };
    row.tickets += 1;
    row.value += o.total || 0;
    rows.set(member.id, row);
  }
  return {
    rows: Array.from(rows.values()).sort((a, b) => b.value - a.value),
    unattributed,
  };
}

/** A lot reduced to what the valuation reads; ItemBatch satisfies it. */
export interface LotLike {
  qtyRemaining: number;
  unitCost: number;
  expiryDate: string | null;
}

/**
 * Stock on hand valued at cost, split by shelf-life band — the same basis the
 * Batches screen prints (`qtyRemaining × landed unit cost` per open lot,
 * `expiryBucket` per lot), so the two tabs cannot disagree on a rupee.
 */
export function stockExposure(batches: LotLike[], today: Date = new Date()) {
  let lots = 0;
  let value = 0;
  const byBucket = new Map<ExpiryBucket, { lots: number; value: number }>(
    EXPIRY_BUCKETS.map((b) => [b, { lots: 0, value: 0 }]),
  );
  for (const b of batches) {
    if (b.qtyRemaining <= 0) continue;
    const v = b.qtyRemaining * b.unitCost;
    lots += 1;
    value += v;
    const band = byBucket.get(expiryBucket(b.expiryDate, today))!;
    band.lots += 1;
    band.value += v;
  }
  return {
    lots,
    value,
    buckets: EXPIRY_BUCKETS.map((bucket) => ({ bucket, ...byBucket.get(bucket)! })),
  };
}

/** A wastage log reduced to what the rollup reads; WastageLog satisfies it. */
export interface WastageLike {
  date: string; // ISO day
  costImpact: number;
  reason: string;
  comped: boolean;
}

/**
 * Wastage cost for a set of days. `comped` (Staff Meal/Comp) is carried apart,
 * never inside the cost total — the inventory store already excludes it from
 * true wastage, and folding it back in would disagree with the Wastage tab.
 */
export function wastageSummary(logs: WastageLike[], days: Set<string>) {
  let cost = 0;
  let comped = 0;
  let entries = 0;
  const byReason = new Map<string, number>();
  for (const l of logs) {
    if (!days.has(l.date)) continue;
    entries += 1;
    if (l.comped) {
      comped += l.costImpact;
      continue;
    }
    cost += l.costImpact;
    byReason.set(l.reason, (byReason.get(l.reason) ?? 0) + l.costImpact);
  }
  return {
    cost,
    comped,
    entries,
    reasons: Array.from(byReason, ([reason, cost]) => ({ reason, cost })).sort((a, b) => b.cost - a.cost),
  };
}

/** A ledger row reduced to what the movement chart reads; InventoryTransaction satisfies it. */
export interface TxnLike {
  timestamp: string;
  type: string;
  totalCost: number;
}

/**
 * Per-day goods received vs. consumption cost, off the inventory transaction
 * ledger (FIFO costs the store recorded, not an estimate). Only the two sides
 * the ledger actually writes are summed: `PURCHASE_RECEIPT` in,
 * `SALE_CONSUMPTION` + `RECIPE_CONSUMPTION` out. Quiet days stay as zero rows,
 * same posture as the finance rollup.
 */
export function movementRows(transactions: TxnLike[], days: string[]) {
  const window = new Set(days);
  const received = new Map<string, number>();
  const consumed = new Map<string, number>();
  for (const t of transactions) {
    const day = localDayOf(t.timestamp);
    if (!day || !window.has(day)) continue;
    if (t.type === 'PURCHASE_RECEIPT') {
      received.set(day, (received.get(day) ?? 0) + t.totalCost);
    } else if (t.type === 'SALE_CONSUMPTION' || t.type === 'RECIPE_CONSUMPTION') {
      consumed.set(day, (consumed.get(day) ?? 0) + t.totalCost);
    }
  }
  return days.map((day) => ({ day, received: received.get(day) ?? 0, consumed: consumed.get(day) ?? 0 }));
}

/** `2026-10-28` — the local day key of an ISO timestamp, or null if unparseable. */
export function localDayOf(value: string | number): string | null {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A customer reduced to what the credit rollup reads; Customer satisfies it. */
export interface CreditLike {
  creditBalance: number;
}

/**
 * Outstanding credit from the CRM balances. Sign convention lives in
 * `lib/crm-store`: a NEGATIVE balance means the customer owes. So "outstanding"
 * sums the negatives (as a positive money figure) and is reported apart from
 * prepaid credit, which is not owed to anyone.
 */
export function creditSummary(customers: CreditLike[]) {
  let outstanding = 0;
  let prepaid = 0;
  let owing = 0;
  for (const c of customers) {
    if (c.creditBalance < 0) {
      outstanding += -c.creditBalance;
      owing += 1;
    } else if (c.creditBalance > 0) {
      prepaid += c.creditBalance;
    }
  }
  return { outstanding, prepaid, owing };
}

/** A customer reduced to what the roster rollup reads. */
export interface RosterLike {
  createdAt: string; // ISO date the CRM record was created
  totalOrders: number;
}

/**
 * New guests are the ones the CRM created inside the window (real dates);
 * "returning" is the lifetime flag the store maintains (`totalOrders ≥ 2`) — it
 * cannot be windowed because orders carry no customer id, only the phone the
 * CRM matched at settle time.
 */
export function rosterCounts(customers: RosterLike[], days: Set<string>) {
  let newInWindow = 0;
  let returning = 0;
  for (const c of customers) {
    if (days.has((c.createdAt || '').slice(0, 10))) newInWindow += 1;
    if (c.totalOrders >= 2) returning += 1;
  }
  return { total: customers.length, newInWindow, returning };
}

/**
 * Percentage change of a live figure against the equally-long previous window,
 * in the shape the Financials KPIs print (`new` when there was no baseline).
 * Direction of "good" is the screen's call, not this function's.
 */
export function changeVs(cur: number, prev: number): { delta: string; pct: number | null } {
  if (!prev) return { delta: cur ? 'new' : 'flat', pct: null };
  const pct = Math.round(((cur - prev) / prev) * 100);
  return { delta: `${pct > 0 ? '+' : ''}${pct}%`, pct };
}
