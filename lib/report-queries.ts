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

/* ============================================================================
 * Second-wave report rollups (Food Cost, Ledger, Waste screens).
 * Same house rules as above: pure, store-free, and every field read is one the
 * app actually writes. Asserted in `__tests__/report-queries.check.mjs`.
 * ========================================================================== */

/** One sold menu line reduced to what the food-cost coverage split reads. */
export interface FoodCostLineLike {
  revenue: number;
  units: number;
  /**
   * 'mapped'   — the sale books a stock draw (a recipe matches the line, or a
   *              same-named Purchasable stock item exists), so the inventory
   *              ledger can carry its consumption cost.
   * 'unmapped' — no draw is ever booked for a line like this; its cost is
   *              invisible to this ratio and must not be estimated into it.
   * 'deal'     — a bundle whose deduction books per component, not per line,
   *              so the line-level split cannot claim it either way.
   */
  bucket: 'mapped' | 'unmapped' | 'deal';
}

/**
 * The single owner of "does this sold line book a stock draw", lifted out of the
 * Food Cost screen so the Overview and that report cannot drift apart. It
 * replicates the resolution the till performs (`applySaleDeduction` in
 * `lib/inventory-store`): a line is mapped when a recipe matches
 * `productName ?? name` (then bare `name`) at its variant, or a same-named
 * Purchasable stock item exists. The caller injects that test — this module
 * imports no store, so recipes and stock items arrive as a predicate.
 * Deal lines deduct per component, so they are counted as neither side.
 */
export type LineBucket = 'mapped' | 'unmapped' | 'deal';

export interface BucketLineLike {
  name?: string;
  productName?: string;
  variant?: string;
  dealItems?: string[];
  dealComponents?: unknown[];
}

/** Fold a display name the way a record stores it: trimmed, lowercased. */
export const normLineName = (raw: string | null | undefined): string => (raw ?? '').trim().toLowerCase();

export function bucketForLine(
  line: BucketLineLike,
  isMapped: (key: string, variant?: string) => boolean,
): LineBucket {
  if ((line.dealComponents?.length ?? 0) > 0 || (line.dealItems?.length ?? 0) > 0) return 'deal';
  const keys = [line.productName ?? line.name ?? '', line.name ?? ''].map(normLineName).filter(Boolean);
  for (const key of keys) {
    if (isMapped(key, line.variant)) return 'mapped';
  }
  return 'unmapped';
}

export interface FoodCostSplitResult {
  mappedRevenue: number;
  unmappedRevenue: number;
  dealRevenue: number;
  totalRevenue: number;
  mappedUnits: number;
  unmappedUnits: number;
  dealUnits: number;
  mappedLines: number;
  unmappedLines: number;
  dealLines: number;
  /** FIFO draw cost the ledger booked for this window (`movementRows` consumed). */
  bookedCost: number;
  /**
   * bookedCost ÷ mappedRevenue, as a percent — the ratio ONLY over sales that
   * can book a draw. Null when there is no mapped revenue: an empty base reads
   * as null on screen, never as a 0% headline.
   */
  pct: number | null;
}

export function foodCostSplit(lines: FoodCostLineLike[], bookedCost: number): FoodCostSplitResult {
  let mappedRevenue = 0;
  let unmappedRevenue = 0;
  let dealRevenue = 0;
  let mappedUnits = 0;
  let unmappedUnits = 0;
  let dealUnits = 0;
  let mappedLines = 0;
  let unmappedLines = 0;
  let dealLines = 0;
  for (const l of lines) {
    const revenue = l.revenue || 0;
    const units = l.units || 0;
    if (l.bucket === 'mapped') {
      mappedRevenue += revenue;
      mappedUnits += units;
      mappedLines += 1;
    } else if (l.bucket === 'deal') {
      dealRevenue += revenue;
      dealUnits += units;
      dealLines += 1;
    } else {
      unmappedRevenue += revenue;
      unmappedUnits += units;
      unmappedLines += 1;
    }
  }
  const totalRevenue = mappedRevenue + unmappedRevenue + dealRevenue;
  return {
    mappedRevenue,
    unmappedRevenue,
    dealRevenue,
    totalRevenue,
    mappedUnits,
    unmappedUnits,
    dealUnits,
    mappedLines,
    unmappedLines,
    dealLines,
    bookedCost,
    pct: mappedRevenue > 0 ? (bookedCost / mappedRevenue) * 100 : null,
  };
}

/**
 * Wastage cost per day for the trend chart. Comps are carried apart exactly as
 * `wastageSummary` carries them (`comped` is Staff Meal/Comp, never wastage
 * cost), and quiet days stay in as zero rows — same posture as `movementRows`,
 * so a chart cannot hide the days nothing was written off.
 */
export function wastageByDay(
  logs: WastageLike[],
  days: string[],
): { day: string; cost: number; comped: number; entries: number }[] {
  const window = new Set(days);
  const cost = new Map<string, number>();
  const comped = new Map<string, number>();
  const entries = new Map<string, number>();
  for (const l of logs) {
    if (!window.has(l.date)) continue;
    entries.set(l.date, (entries.get(l.date) ?? 0) + 1);
    if (l.comped) {
      comped.set(l.date, (comped.get(l.date) ?? 0) + l.costImpact);
    } else {
      cost.set(l.date, (cost.get(l.date) ?? 0) + l.costImpact);
    }
  }
  return days.map((day) => ({
    day,
    cost: cost.get(day) ?? 0,
    comped: comped.get(day) ?? 0,
    entries: entries.get(day) ?? 0,
  }));
}

/** A wastage log reduced to what the by-item table reads; WastageLog satisfies it. */
export interface WastageItemLike {
  date: string;
  itemName: string;
  unit: string;
  qtyWasted: number;
  costImpact: number;
  comped: boolean;
}

export interface WastageItemRow {
  itemName: string;
  unit: string;
  qty: number;
  entries: number;
  cost: number;
  comped: number;
}

/** Windowed wastage grouped by the item the log named. `cost` excludes comps,
 *  which are totalled apart on the same row so the two never mix. */
export function wastageByItem(logs: WastageItemLike[], days: Set<string>): WastageItemRow[] {
  const byItem = new Map<string, WastageItemRow>();
  for (const l of logs) {
    if (!days.has(l.date)) continue;
    const row = byItem.get(l.itemName) ?? {
      itemName: l.itemName,
      unit: l.unit,
      qty: 0,
      entries: 0,
      cost: 0,
      comped: 0,
    };
    row.qty += l.qtyWasted;
    row.entries += 1;
    if (l.comped) row.comped += l.costImpact;
    else row.cost += l.costImpact;
    byItem.set(l.itemName, row);
  }
  return Array.from(byItem.values())
    .map((r) => ({ ...r, qty: Math.round(r.qty * 1000) / 1000 }))
    .sort((a, b) => b.cost - a.cost || b.comped - a.comped || a.itemName.localeCompare(b.itemName));
}

/* ------------------------------ Ledger journal ------------------------------ */

/** One day's takings, bucketed by the caller on the till's business day. */
export interface JournalSaleRow {
  day: string;
  tickets: number;
  collected: number;
  onAccount: number;
}

/** An expense line as the journal reads it; Expense satisfies it. */
export interface JournalExpenseLike {
  id: number | string;
  date: string;
  description: string;
  category?: string;
  amount: number;
  status: string;
}

/** A supplier payment; SupplierPayment satisfies it. */
export interface JournalPaymentLike {
  id: number | string;
  date: string;
  amount: number;
  reference?: string;
}

/** A customer payment received against account bills; CreditTransaction does. */
export interface JournalReceiptLike {
  id: number | string;
  date: string;
  amount: number;
  description: string;
}

/** A refund record the caller has already narrowed to the ones that moved
 *  money (e.g. status 'completed', method 'cash'/'original'); PosRefund does. */
export interface JournalRefundLike {
  id: number | string;
  date: string;
  amount: number;
  method: string;
  label?: string;
}

export type JournalKind = 'collection' | 'receipt' | 'refund' | 'expense' | 'payroll' | 'vendor' | 'bill' | 'billed';

export interface JournalRow {
  key: string;
  day: string;
  kind: JournalKind;
  entry: string;
  /** Money that actually entered the till/bank/accounts this day. */
  cashIn: number;
  /** Money that actually left. Unpaid bills are memo rows — `cashOut` stays 0. */
  cashOut: number;
  /** Value that moved on paper only: billed-on-account takings, unpaid bills. */
  memo: number;
}

const JOURNAL_ORDER: Record<JournalKind, number> = {
  collection: 0,
  receipt: 1,
  refund: 2,
  expense: 3,
  payroll: 4,
  vendor: 5,
  bill: 6,
  billed: 7,
};

/**
 * The cash journal behind the Ledger screen: one row per event the stores
 * actually recorded — a day's collections, a customer payment against account
 * bills, a money-moving refund, an expense line, a supplier payment — with
 * billed-on-account and unpaid bills carried as MEMO rows so the cash totals
 * only ever move on money that moved. There is deliberately no running
 * balance: the app stores no opening cash position, so a balance column would
 * start from an invented number.
 */
export function cashJournal(input: {
  sales: JournalSaleRow[];
  expenses: JournalExpenseLike[];
  vendorPayments: JournalPaymentLike[];
  creditReceipts: JournalReceiptLike[];
  refunds?: JournalRefundLike[];
  payrollPrefix: string;
  /** Expense ids a petty-float payout posted, so the row can say so. */
  pettyIds?: Set<number | string>;
}): { rows: JournalRow[]; totals: { cashIn: number; cashOut: number; net: number; billedOnAccount: number; unpaidBills: number } } {
  const rows: JournalRow[] = [];
  for (const s of input.sales) {
    if (s.collected > 0) {
      rows.push({
        key: `coll-${s.day}`,
        day: s.day,
        kind: 'collection',
        entry: `Collections — ${s.tickets} ticket${s.tickets === 1 ? '' : 's'}`,
        cashIn: s.collected,
        cashOut: 0,
        memo: 0,
      });
    }
    if (s.onAccount > 0) {
      rows.push({
        key: `acct-${s.day}`,
        day: s.day,
        kind: 'billed',
        entry: `Billed on account — ${s.tickets} ticket${s.tickets === 1 ? '' : 's'}`,
        cashIn: 0,
        cashOut: 0,
        memo: s.onAccount,
      });
    }
  }
  for (const t of input.creditReceipts) {
    rows.push({
      key: `rcpt-${t.id}`,
      day: t.date,
      kind: 'receipt',
      entry: `Credit received — ${t.description || 'account payment'}`,
      cashIn: Math.abs(t.amount),
      cashOut: 0,
      memo: 0,
    });
  }
  for (const e of input.expenses) {
    const payroll = e.description.startsWith(input.payrollPrefix);
    const petty = input.pettyIds?.has(e.id) ? ' · petty float' : '';
    if (e.status === 'Paid') {
      rows.push({
        key: `${payroll ? 'payr' : 'expn'}-${e.id}`,
        day: e.date,
        kind: payroll ? 'payroll' : 'expense',
        entry: `${payroll ? 'Payroll run posted' : e.description || e.category || 'Expense'}${petty}`,
        cashIn: 0,
        cashOut: e.amount,
        memo: 0,
      });
    } else {
      rows.push({
        key: `bill-${e.id}`,
        day: e.date,
        kind: 'bill',
        entry: `Unpaid bill — ${e.description || e.category || 'Expense'}`,
        cashIn: 0,
        cashOut: 0,
        memo: e.amount,
      });
    }
  }
  for (const r of input.refunds ?? []) {
    rows.push({
      key: `refd-${r.id}`,
      day: r.date,
      kind: 'refund',
      entry: `Refund ${r.label ?? r.id} — back to ${r.method === 'cash' ? 'the drawer' : `the ${r.method} tender`}`,
      cashIn: 0,
      cashOut: r.amount,
      memo: 0,
    });
  }
  for (const p of input.vendorPayments) {
    rows.push({
      key: `vnd-${p.id}`,
      day: p.date,
      kind: 'vendor',
      entry: `Vendor payment — ${p.reference || `PAY-${p.id}`}`,
      cashIn: 0,
      cashOut: p.amount,
      memo: 0,
    });
  }
  rows.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : JOURNAL_ORDER[a.kind] - JOURNAL_ORDER[b.kind] || a.key.localeCompare(b.key)));

  const totals = rows.reduce(
    (t, r) => ({
      cashIn: t.cashIn + r.cashIn,
      cashOut: t.cashOut + r.cashOut,
      net: t.net + r.cashIn - r.cashOut,
      billedOnAccount: t.billedOnAccount + (r.kind === 'billed' ? r.memo : 0),
      unpaidBills: t.unpaidBills + (r.kind === 'bill' ? r.memo : 0),
    }),
    { cashIn: 0, cashOut: 0, net: 0, billedOnAccount: 0, unpaidBills: 0 },
  );
  return { rows, totals };
}
