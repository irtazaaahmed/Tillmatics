/**
 * The arithmetic behind the Financials, Sales and Discounts screens, kept out of
 * the components so it can be run as a check:
 *
 *   node --experimental-strip-types __tests__/finance-rollup.check.mjs
 *
 * Nothing here reads a store — the caller hands in the period's days, the orders and
 * the expense lines. Gross / net / discount / credit use the same expressions as
 * `lib/pos-analytics`, and cancelled tickets are dropped by the caller the same way,
 * so Financials and the dashboard cannot disagree on a rupee.
 */

import { businessDateOf, type PosOrder } from '@/lib/pos-store';

/** An expense line, reduced to what the rollup actually reads. */
export interface ExpenseLike {
  date: string;
  amount: number;
  description: string;
}

export const grossOf = (o: PosOrder) => o.subtotal || o.total || 0;
export const netOf = (o: PosOrder) => o.total || 0;
export const discountOf = (o: PosOrder) => o.discount?.amount || 0;
export const creditOf = (o: PosOrder) => o.credit || 0;
/** Tender actually taken at the till — `change` is money back, not money in, and
 *  `credit` goes to the receivable column instead. */
export const collectedOf = (o: PosOrder) => (o.cash || 0) + (o.card || 0) + (o.online || 0);
export const givenBackOf = (o: PosOrder) => (o.refundAmount || 0) + (o.reversalAmount || 0);

const DAY_MS = 86_400_000;

/** The ISO days a period covers, oldest first. `todayIso` defaults to today's
 *  BUSINESS date (not the calendar date), because `businessDateOf` moves a ticket
 *  raised past midnight onto the day that opened — and the window has to end where
 *  the tickets land. */
export function windowDays(startOffset: number, endOffset: number, todayIso = businessDateOf(Date.now())): string[] {
  const base = Date.parse(`${todayIso}T00:00:00Z`);
  const out: string[] = [];
  for (let i = startOffset; i >= endOffset; i -= 1) {
    out.push(new Date(base - i * DAY_MS).toISOString().slice(0, 10));
  }
  return out;
}

export interface FinanceDayRow {
  day: string;
  tickets: number;
  gross: number;
  discounts: number;
  collected: number;
  onAccount: number;
  expenses: number;
  payroll: number;
  net: number;
}

/** One row per day in `days`, in the same order. Days with nothing on them stay as
 *  zero rows — a finance table that skips quiet days hides the quiet days. */
export function rollupByDay(
  days: string[],
  orders: PosOrder[],
  expenses: ExpenseLike[],
  payrollPrefix: string,
): FinanceDayRow[] {
  const window = new Set(days);
  const byDay = new Map<string, PosOrder[]>();
  for (const o of orders) {
    const d = businessDateOf(o.createdAt);
    if (!window.has(d)) continue;
    const list = byDay.get(d);
    if (list) list.push(o);
    else byDay.set(d, [o]);
  }
  const expByDay = new Map<string, ExpenseLike[]>();
  for (const e of expenses) {
    if (!window.has(e.date)) continue;
    const list = expByDay.get(e.date);
    if (list) list.push(e);
    else expByDay.set(e.date, [e]);
  }

  return days.map((day) => {
    const dayOrders = byDay.get(day) ?? [];
    const dayExp = expByDay.get(day) ?? [];
    const expenseTotal = dayExp.reduce((s, e) => s + e.amount, 0);
    // A finalized run posts ONE expense line, so payroll is a slice of `expenses`
    // and never an extra subtraction — that is the whole reason this is one pass.
    const payroll = dayExp.reduce(
      (s, e) => s + (e.description.startsWith(payrollPrefix) ? e.amount : 0),
      0,
    );
    const collected = dayOrders.reduce((s, o) => s + collectedOf(o), 0);
    return {
      day,
      tickets: dayOrders.length,
      gross: dayOrders.reduce((s, o) => s + grossOf(o), 0),
      discounts: dayOrders.reduce((s, o) => s + discountOf(o), 0),
      collected,
      onAccount: dayOrders.reduce((s, o) => s + creditOf(o), 0),
      expenses: expenseTotal,
      payroll,
      net: collected - expenseTotal,
    };
  });
}

/** Column-wise total of the rows. */
export function sumRows(rows: FinanceDayRow[]): Omit<FinanceDayRow, 'day'> {
  return rows.reduce(
    (t, r) => ({
      tickets: t.tickets + r.tickets,
      gross: t.gross + r.gross,
      discounts: t.discounts + r.discounts,
      collected: t.collected + r.collected,
      onAccount: t.onAccount + r.onAccount,
      expenses: t.expenses + r.expenses,
      payroll: t.payroll + r.payroll,
      net: t.net + r.net,
    }),
    { tickets: 0, gross: 0, discounts: 0, collected: 0, onAccount: 0, expenses: 0, payroll: 0, net: 0 },
  );
}

/* ============================================================================
 * Sales / Discounts report rollups.
 *
 * These live here beside `rollupByDay` rather than in a new module because they
 * are the same bucketing over the same order fields: `salesByDay` is what the
 * Sales screen prints where `rollupByDay` is what Financials prints, and both
 * read gross / discount / give-back through the one set of expressions above,
 * so the two screens can never disagree on a rupee. Nothing below reads a
 * store — the caller hands in the window's days, orders and refund records.
 * ========================================================================== */

import { taxOf } from '@/lib/tax-rollup';
import type { PosRefund, RefundReason } from '@/lib/pos-store';

export interface SalesDayRow {
  day: string;
  tickets: number;
  gross: number;
  discounts: number;
  tax: number;
  net: number;
  /** Money that went back out of these tickets (refunds + reversals). */
  givenBack: number;
}

/**
 * One row per day in `days`, oldest first, counting a ticket on the business
 * day the till gave it (`businessDateOf`), exactly like `rollupByDay`. Cancelled
 * tickets are dropped by the caller — same convention, same definition of a
 * sale. Orders written before the owner set a tax rate carry no `tax` field;
 * `taxOf` reads that as zero tax charged — which is the truth, not a gap.
 */
export function salesByDay(days: string[], orders: PosOrder[]): SalesDayRow[] {
  const window = new Set(days);
  const byDay = new Map<string, PosOrder[]>();
  for (const o of orders) {
    const d = businessDateOf(o.createdAt);
    if (!window.has(d)) continue;
    const list = byDay.get(d);
    if (list) list.push(o);
    else byDay.set(d, [o]);
  }
  return days.map((day) => {
    const list = byDay.get(day) ?? [];
    return {
      day,
      tickets: list.length,
      gross: list.reduce((s, o) => s + grossOf(o), 0),
      discounts: list.reduce((s, o) => s + discountOf(o), 0),
      tax: list.reduce((s, o) => s + taxOf(o).amount, 0),
      net: list.reduce((s, o) => s + (o.total || 0), 0),
      givenBack: list.reduce((s, o) => s + givenBackOf(o), 0),
    };
  });
}

export type SalesTotals = Omit<SalesDayRow, 'day'> & { aov: number };

/** Column-wise total of the sales day rows, plus average order value. */
export function sumSalesRows(rows: SalesDayRow[]): SalesTotals {
  const t = rows.reduce(
    (a, r) => ({
      tickets: a.tickets + r.tickets,
      gross: a.gross + r.gross,
      discounts: a.discounts + r.discounts,
      tax: a.tax + r.tax,
      net: a.net + r.net,
      givenBack: a.givenBack + r.givenBack,
    }),
    { tickets: 0, gross: 0, discounts: 0, tax: 0, net: 0, givenBack: 0 },
  );
  return { ...t, aov: t.tickets ? t.net / t.tickets : 0 };
}

/** Money collected per tender, zero rows dropped — a till that never took a
 *  card shows no slice for it. `change` is never tender. */
export function paymentSplit(orders: PosOrder[]): { name: string; amount: number }[] {
  const sum = (pick: (o: PosOrder) => number) => orders.reduce((s, o) => s + (pick(o) || 0), 0);
  return [
    { name: 'Cash', amount: sum((o) => o.cash) },
    { name: 'Card', amount: sum((o) => o.card) },
    { name: 'Online', amount: sum((o) => o.online) },
    { name: 'On account', amount: sum((o) => o.credit) },
  ].filter((r) => r.amount > 0);
}

/** Tickets and net sales per channel. The till stores exactly three order
 *  types, so there is no fourth "online" slice to print. */
export function orderTypeSplit(orders: PosOrder[]): { name: string; tickets: number; net: number }[] {
  const types: { key: PosOrder['orderType']; name: string }[] = [
    { key: 'dine-in', name: 'Dine-in' },
    { key: 'takeaway', name: 'Takeaway' },
    { key: 'delivery', name: 'Delivery' },
  ];
  return types
    .map(({ key, name }) => {
      const list = orders.filter((o) => o.orderType === key);
      return { name, tickets: list.length, net: list.reduce((s, o) => s + (o.total || 0), 0) };
    })
    .filter((r) => r.tickets > 0);
}

/** Percent change of `cur` over `prev`; an empty comparison period is reported
 *  as such instead of a fake percentage. */
export function periodChange(cur: number, prev: number): { delta: string; positive: boolean } {
  if (!prev) return { delta: cur ? 'new' : 'flat', positive: cur >= prev };
  const pct = Math.round(((cur - prev) / prev) * 100);
  return { delta: `${pct > 0 ? '+' : ''}${pct}%`, positive: pct >= 0 };
}

export interface RuleUsageRow {
  /** '' = discount typed in at the till with no rule behind it. */
  ruleId: string;
  tickets: number;
  amount: number;
}

/**
 * Discounted tickets grouped by the rule id stamped at checkout. The app
 * records an amount and a rule link — never a free-text reason — so this
 * groups by what exists; naming the rows (and labelling the no-rule bucket)
 * is the screen's job.
 */
export function discountByRule(orders: PosOrder[]): RuleUsageRow[] {
  const byId = new Map<string, RuleUsageRow>();
  for (const o of orders) {
    const amount = discountOf(o);
    if (amount <= 0) continue;
    const ruleId = o.discountId || '';
    const row = byId.get(ruleId);
    if (row) {
      row.tickets += 1;
      row.amount += amount;
    } else {
      byId.set(ruleId, { ruleId, tickets: 1, amount });
    }
  }
  return [...byId.values()].sort((a, b) => b.amount - a.amount);
}

export interface StaffReductionRow {
  /** '' when the record carries no staff name (from before stamping existed). */
  staff: string;
  discTickets: number;
  discAmount: number;
  revTickets: number;
  revAmount: number;
}

/**
 * Who took money off, per action: `cashier` on a discounted ticket (the name
 * stamped when it was punched) and `reversedBy` on a reversed one. The two
 * lists arrive already windowed by their own event dates, because a discount
 * belongs to the sale day and a reversal to the day the reversal ran.
 */
export function reductionsByStaff(discounted: PosOrder[], reversed: PosOrder[]): StaffReductionRow[] {
  const byStaff = new Map<string, StaffReductionRow>();
  const row = (name: string): StaffReductionRow => {
    let r = byStaff.get(name);
    if (!r) {
      r = { staff: name, discTickets: 0, discAmount: 0, revTickets: 0, revAmount: 0 };
      byStaff.set(name, r);
    }
    return r;
  };
  for (const o of discounted) {
    const amount = discountOf(o);
    if (amount <= 0) continue;
    const r = row(o.cashier || '');
    r.discTickets += 1;
    r.discAmount += amount;
  }
  for (const o of reversed) {
    const amount = o.reversalAmount || 0;
    if (amount <= 0) continue;
    const r = row(o.reversedBy || '');
    r.revTickets += 1;
    r.revAmount += amount;
  }
  return [...byStaff.values()].sort(
    (a, b) => b.discAmount + b.revAmount - (a.discAmount + a.revAmount),
  );
}

/** The business day a reversal ran on. `reversedAt` is written as a Date, but
 *  it survives the localStorage round-trip as an ISO string, and some records
 *  hold epoch numbers; with no usable stamp the reversal is attributed to the
 *  ticket's own day rather than dropped. */
export function reversalDayOf(o: PosOrder): string {
  const v: unknown = o.reversedAt;
  const t =
    v instanceof Date ? v.getTime() : typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN;
  return businessDateOf(Number.isFinite(t) && t > 0 ? t : o.createdAt);
}

export interface RefundStats {
  completedCount: number;
  completedAmount: number;
  /** Pending or approved-but-not-finalized: requested, money not yet out. */
  openCount: number;
  openAmount: number;
  rejectedCount: number;
  /** Completed refunds only, by the reason the Refunds screen captured. */
  byReason: { reason: RefundReason; count: number; amount: number }[];
}

/**
 * The refund ledger (`pos:refunds`) reduced to the claims it can support.
 * Only `completed` refunds moved money, so only they count as amounts;
 * rejected ones are counted, never added.
 */
export function refundSummary(refunds: PosRefund[]): RefundStats {
  const completed = refunds.filter((r) => r.status === 'completed');
  const open = refunds.filter((r) => r.status === 'pending' || r.status === 'approved');
  const byReason = new Map<RefundReason, { count: number; amount: number }>();
  for (const r of completed) {
    const cur = byReason.get(r.reason) ?? { count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += r.amount || 0;
    byReason.set(r.reason, cur);
  }
  return {
    completedCount: completed.length,
    completedAmount: completed.reduce((s, r) => s + (r.amount || 0), 0),
    openCount: open.length,
    openAmount: open.reduce((s, r) => s + (r.amount || 0), 0),
    rejectedCount: refunds.filter((r) => r.status === 'rejected').length,
    byReason: [...byReason.entries()]
      .map(([reason, v]) => ({ reason, ...v }))
      .sort((a, b) => b.amount - a.amount),
  };
}
