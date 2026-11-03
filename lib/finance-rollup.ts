/**
 * The arithmetic behind the Financials screen, kept out of the component so it can
 * be run as a check:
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
