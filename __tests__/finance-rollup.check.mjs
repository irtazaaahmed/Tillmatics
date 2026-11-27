// Runnable check for the Financials rollup. Node only, no test framework:
//   node --experimental-strip-types __tests__/finance-rollup.check.mjs
//
// Guards the two ways this screen could print a wrong rupee: counting a finalized
// payroll run twice (once inside expenses, once beside it), and attributing tender
// that was never collected. Same class of bug the payroll-run check was written for.

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  windowDays,
  rollupByDay,
  sumRows,
  collectedOf,
  grossOf,
  givenBackOf,
  salesByDay,
  sumSalesRows,
  paymentSplit,
  orderTypeSplit,
  periodChange,
  discountByRule,
  reductionsByStaff,
  reversalDayOf,
  refundSummary,
} = await import('../lib/finance-rollup.ts');
const { businessDateOf } = await import('../lib/pos-store.ts');

let ran = 0;
const test = (name, fn) => {
  fn();
  ran += 1;
  console.log(`ok - ${name}`);
};

const PAYROLL_PREFIX = 'Payroll run — ';

const order = (over) => ({
  orderNumber: 1,
  tokenNumber: 1,
  orderType: 'dine-in',
  paymentMethod: 'cash',
  status: 'PAID',
  items: [],
  subtotal: 0,
  total: 0,
  cash: 0,
  card: 0,
  online: 0,
  credit: 0,
  change: 0,
  timestamp: '',
  createdAt: Date.now(),
  ...over,
});

/* ------------------------------ window days ------------------------------ */

test('a 7-day window is 7 distinct days ending on the business today', () => {
  const days = windowDays(6, 0, '2026-09-30');
  assert.equal(days.length, 7);
  assert.equal(days[0], '2026-09-24');
  assert.equal(days[6], '2026-09-30');
  assert.equal(new Set(days).size, 7);
});

test('a single-day window is just that day', () => {
  assert.deepEqual(windowDays(0, 0, '2026-09-30'), ['2026-09-30']);
});

test('yesterday is its own one-day window, not today', () => {
  assert.deepEqual(windowDays(1, 1, '2026-09-30'), ['2026-09-29']);
});

/* -------------------------------- tender ---------------------------------- */

test('collected counts cash, card and online — never change or credit', () => {
  const o = order({ cash: 100, card: 50, online: 25, credit: 30, change: 20, total: 205 });
  assert.equal(collectedOf(o), 175);
});

test('gross falls back to net when a ticket carries no subtotal', () => {
  assert.equal(grossOf(order({ subtotal: 0, total: 500 })), 500);
  assert.equal(grossOf(order({ subtotal: 600, total: 540 })), 600);
});

test('give-backs combine refunds and reversals', () => {
  assert.equal(givenBackOf(order({ refundAmount: 40, reversalAmount: 60 })), 100);
});

/* -------------------------------- rollup ---------------------------------- */

test('a payroll expense is a slice of money out, not an extra subtraction', () => {
  const days = windowDays(2, 0, '2026-09-30');
  const day = days[2];
  const orders = [
    order({ createdAt: Date.parse(`${day}T12:00:00Z`), cash: 1000, total: 1000, subtotal: 1200, discount: { type: 'fixed', value: 200, amount: 200 } }),
  ];
  const expenses = [
    { date: day, amount: 700, description: `${PAYROLL_PREFIX}Sep 2026` },
    { date: day, amount: 300, description: 'Rent' },
  ];
  const [row] = rollupByDay([day], orders, expenses, PAYROLL_PREFIX);
  assert.equal(row.collected, 1000);
  assert.equal(row.expenses, 1000);
  assert.equal(row.payroll, 700);
  // 1000 - 1000, NOT 1000 - 1000 - 700.
  assert.equal(row.net, 0);
  assert.equal(row.gross, 1200);
  assert.equal(row.discounts, 200);
});

test('tickets and expenses outside the window are ignored', () => {
  const days = windowDays(1, 0, '2026-09-30');
  const inside = Date.parse(`${days[1]}T09:00:00Z`);
  const outside = Date.parse('2026-09-01T09:00:00Z');
  assert.ok(businessDateOf(outside) !== days[1], 'fixture must sit outside the window');
  const rows = rollupByDay(
    days,
    [order({ createdAt: inside, cash: 500, total: 500 }), order({ createdAt: outside, cash: 900, total: 900 })],
    [{ date: '2026-09-01', amount: 400, description: 'Old rent' }],
    PAYROLL_PREFIX,
  );
  assert.equal(rows.reduce((s, r) => s + r.tickets, 0), 1);
  assert.equal(rows.reduce((s, r) => s + r.collected, 0), 500);
  assert.equal(rows.reduce((s, r) => s + r.expenses, 0), 0);
});

test('a ticket at 01:40 is reported on the business day the till gave it', () => {
  const earlyHours = order({ createdAt: Date.parse('2026-09-30T01:40:00Z'), cash: 200, total: 200 });
  const day = businessDateOf(earlyHours.createdAt);
  const rows = rollupByDay([day], [earlyHours], [], PAYROLL_PREFIX);
  assert.equal(rows[0].tickets, 1);
  assert.equal(rows[0].collected, 200);
});

test('quiet days stay in the table as zero rows', () => {
  const days = windowDays(2, 0, '2026-09-30');
  const rows = rollupByDay(days, [], [], PAYROLL_PREFIX);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.tickets === 0 && r.net === 0));
});

test('the totals row foots to collected minus expenses', () => {
  const days = windowDays(2, 0, '2026-09-30');
  const orders = days.map((d, i) => order({ createdAt: Date.parse(`${d}T13:00:00Z`), cash: 100 * (i + 1), total: 100 * (i + 1) }));
  const expenses = days.map((d, i) => ({ date: d, amount: 40 * (i + 1), description: i === 0 ? `${PAYROLL_PREFIX}Aug 2026` : 'Utilities' }));
  const totals = sumRows(rollupByDay(days, orders, expenses, PAYROLL_PREFIX));
  assert.equal(totals.collected, 600);
  assert.equal(totals.expenses, 240);
  assert.equal(totals.payroll, 40);
  assert.equal(totals.net, totals.collected - totals.expenses);
});

/* ================= sales / discounts rollups (report screens) ============== */

test('a sale lands on the business day the till stamped, not the calendar day', () => {
  const early = order({ createdAt: Date.parse('2026-09-30T01:40:00Z'), cash: 200, total: 200, subtotal: 200 });
  const day = businessDateOf(early.createdAt);
  const rows = salesByDay([day], [early]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tickets, 1);
  assert.equal(rows[0].net, 200);
});

test('salesByDay drops out-of-window tickets and keeps quiet days as zero rows', () => {
  const days = ['2026-09-28', '2026-09-29', '2026-09-30'];
  const rows = salesByDay(days, [
    order({ createdAt: Date.parse('2026-09-29T12:00:00Z'), total: 900, subtotal: 900 }),
    order({ createdAt: Date.parse('2026-08-01T12:00:00Z'), total: 999, subtotal: 999 }),
  ]);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.tickets), [0, 1, 0]);
  assert.equal(sumSalesRows(rows).net, 900);
});

test('a checkout-path ticket foots gross − discounts + tax = net', () => {
  // Exactly what lib/tax-rollup.checkoutTotals writes onto the order.
  const [row] = salesByDay(['2026-09-30'], [
    order({
      createdAt: Date.parse('2026-09-30T12:00:00Z'),
      subtotal: 1200,
      discount: { type: 'fixed', value: 200, amount: 200 },
      tax: { name: 'GST', rate: 5, amount: 50 },
      total: 1050,
      cash: 1050,
      refundAmount: 40,
      reversalAmount: 60,
    }),
  ]);
  assert.equal(row.gross, 1200);
  assert.equal(row.discounts, 200);
  assert.equal(row.tax, 50);
  assert.equal(row.net, 1050);
  assert.equal(row.givenBack, 100);
  assert.equal(row.gross - row.discounts + row.tax, row.net);
});

test('an order predating the tax setting reports zero tax, not an invented rate', () => {
  const [row] = salesByDay(['2026-09-30'], [order({ createdAt: Date.parse('2026-09-30T12:00:00Z'), subtotal: 500, total: 500 })]);
  assert.equal(row.tax, 0);
});

test('average order value is net over tickets and zero on an empty window', () => {
  const days = [businessDateOf(Date.parse('2026-09-30T12:00:00Z'))];
  const t = sumSalesRows(
    salesByDay(days, [
      order({ createdAt: Date.parse(`${days[0]}T12:00:00Z`), total: 300 }),
      order({ createdAt: Date.parse(`${days[0]}T13:00:00Z`), total: 700 }),
    ]),
  );
  assert.equal(t.aov, 500);
  assert.equal(sumSalesRows(salesByDay(days, [])).aov, 0);
});

test('payment split drops tendered nothing and never counts change', () => {
  const split = paymentSplit([order({ cash: 400, card: 150, online: 0, credit: 50, change: 220, total: 600 })]);
  assert.deepEqual(split, [
    { name: 'Cash', amount: 400 },
    { name: 'Card', amount: 150 },
    { name: 'On account', amount: 50 },
  ]);
});

test('order-type split only has the three types the till stores', () => {
  const split = orderTypeSplit([
    order({ orderType: 'dine-in', total: 100 }),
    order({ orderType: 'dine-in', total: 50 }),
    order({ orderType: 'delivery', total: 80 }),
  ]);
  assert.deepEqual(split, [
    { name: 'Dine-in', tickets: 2, net: 150 },
    { name: 'Delivery', tickets: 1, net: 80 },
  ]);
  assert.deepEqual(orderTypeSplit([]), []);
});

test('an empty comparison period reads as new/flat, never as a percentage', () => {
  assert.deepEqual(periodChange(100, 0), { delta: 'new', positive: true });
  assert.deepEqual(periodChange(0, 0), { delta: 'flat', positive: true });
  assert.deepEqual(periodChange(120, 100), { delta: '+20%', positive: true });
  assert.deepEqual(periodChange(80, 100), { delta: '-20%', positive: false });
});

test('discounts group by rule id, with till-typed ones under the empty id', () => {
  const rows = discountByRule([
    order({ discount: { type: 'percentage', value: 10, amount: 100 }, discountId: 'd-1' }),
    order({ discount: { type: 'percentage', value: 10, amount: 60 }, discountId: 'd-1' }),
    order({ discount: { type: 'fixed', value: 250, amount: 250 } }),
    order({ discount: { type: 'fixed', value: 99, amount: 0 } }), // applied zero — no row
    order({}),
  ]);
  assert.deepEqual(rows, [
    { ruleId: '', tickets: 1, amount: 250 },
    { ruleId: 'd-1', tickets: 2, amount: 160 },
  ]);
});

test('reversal day survives a Date, an epoch and an ISO string alike', () => {
  const days = [
    reversalDayOf(order({ reversedAt: new Date(Date.parse('2026-10-04T12:00:00Z')) })),
    reversalDayOf(order({ reversedAt: '2026-10-04T12:00:00.000Z' })),
    reversalDayOf(order({ reversedAt: Date.parse('2026-10-04T12:00:00Z') })),
  ];
  assert.deepEqual(days, Array(3).fill(days[0]), 'all three stamps resolve to one day');
  assert.equal(businessDateOf(Date.parse('2026-10-04T12:00:00Z')), days[0]);
});

test('a reversal with no usable stamp falls back to the ticket day', () => {
  const createdAt = Date.parse('2026-10-02T12:00:00Z');
  assert.equal(reversalDayOf(order({ createdAt, reversedAt: null })), businessDateOf(createdAt));
  assert.equal(reversalDayOf(order({ createdAt })), businessDateOf(createdAt));
});

test('staff rollup joins discounts (by cashier) and reversals (by reverser)', () => {
  const discounted = [
    order({ cashier: 'A. Khan', discount: { type: 'fixed', value: 100, amount: 100 } }),
    order({ discount: { type: 'fixed', value: 40, amount: 40 } }), // no cashier stamped
  ];
  const reversed = [order({ reversedBy: 'B. Ali', reversalAmount: 500 }), order({ reversalAmount: 300 })];
  const by = Object.fromEntries(reductionsByStaff(discounted, reversed).map((r) => [r.staff || '—', r]));
  assert.equal(by['A. Khan'].discTickets, 1);
  assert.equal(by['A. Khan'].discAmount, 100);
  assert.equal(by['B. Ali'].revTickets, 1);
  assert.equal(by['B. Ali'].revAmount, 500);
  assert.equal(by['—'].discAmount, 40, 'unstamped discount still reported, under the blank name');
  assert.equal(by['—'].revAmount, 300, 'the two blanks are one row');
});

const refund = (over) => ({
  id: `rf-${Math.random()}`,
  refundNumber: 1001,
  orderKey: '1-1',
  orderNumber: 1,
  originalTotal: 1000,
  amount: 500,
  isPartial: true,
  reason: 'wrong-item',
  method: 'cash',
  status: 'completed',
  requestedBy: 'A. Khan',
  createdAt: Date.now(),
  ...over,
});

test('refund money only counts when the workflow completed', () => {
  const stats = refundSummary([
    refund({ status: 'completed', amount: 500, reason: 'wrong-item' }),
    refund({ status: 'completed', amount: 300, reason: 'complaint' }),
    refund({ status: 'completed', amount: 120, reason: 'wrong-item' }),
    refund({ status: 'approved', amount: 90 }),
    refund({ status: 'pending', amount: 60 }),
    refund({ status: 'rejected', amount: 999 }),
  ]);
  assert.equal(stats.completedCount, 3);
  assert.equal(stats.completedAmount, 920);
  assert.equal(stats.openCount, 2, 'approved-but-unfinalized is open, not money out');
  assert.equal(stats.openAmount, 150);
  assert.equal(stats.rejectedCount, 1, 'a rejected refund is counted, never added');
  assert.deepEqual(stats.byReason, [
    { reason: 'wrong-item', count: 2, amount: 620 },
    { reason: 'complaint', count: 1, amount: 300 },
  ]);
});

console.log(`\nreport-queries: all assertions passed (${ran} checks, finance rollup included)`);
