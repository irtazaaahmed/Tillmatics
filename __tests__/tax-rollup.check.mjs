// Runnable check for the tax math. Node only, no test framework:
//   node --experimental-strip-types __tests__/tax-rollup.check.mjs
// This guards the till's money path, so it is strict about three things: a 0% rate
// must change nothing at all, tax must be charged on the DISCOUNTED base (not the
// gross), and the day rollup must not count a sale that was cancelled, reversed,
// or refunded (tax must never be collected on money returned to the customer).
import assert from 'node:assert/strict';

const {
  checkoutTotals,
  taxableBaseOf,
  taxOf,
  taxRowsByDay,
  taxTotalsOf,
  withinDates,
  round2,
} = await import('../lib/tax-rollup.ts');

/* --------------------------- the 0% default is inert ----------------------- */

assert.deepEqual(checkoutTotals(2000, 0, 0), {
  net: 2000,
  tax: { name: 'GST', rate: 0, amount: 0 },
  service: { rate: 0, amount: 0 },
  total: 2000,
});
// Service charge rides the same discounted net and defaults to inert.
assert.deepEqual(checkoutTotals(2000, 200, 5, 10).service, { rate: 10, amount: 180 }, '10% of the discounted 1800');
assert.equal(checkoutTotals(2000, 200, 5, 10).total, 2070, 'net 1800 + tax 90 + service 180');
assert.equal(checkoutTotals(1747, 174.7, 0).total, 1572.3, 'a 0% total is still subtotal minus discount');

/* ----------------------------- rate arithmetic ----------------------------- */

assert.equal(checkoutTotals(2000, 0, 5).tax.amount, 100);
assert.equal(checkoutTotals(2000, 0, 5).total, 2100);

// Tax comes after the discount, on the discounted base.
const discounted = checkoutTotals(2000, 200, 5);
assert.equal(discounted.net, 1800);
assert.equal(discounted.tax.amount, 90, '5% of 1800, not of 2000');
assert.equal(discounted.total, 1890);

// Paise are kept to two decimals, the way the store keeps money.
assert.equal(round2(167.335), 167.34);
assert.equal(checkoutTotals(167.33, 0, 5).tax.amount, 8.37);

// A discount larger than the subtotal cannot produce negative tax or a negative bill.
const over = checkoutTotals(500, 900, 17);
assert.equal(over.net, 0);
assert.equal(over.tax.amount, 0);
assert.equal(over.total, 0);

assert.equal(taxableBaseOf({ subtotal: 1000, discount: { type: 'fixed', value: 150, amount: 150 } }), 850);
assert.equal(taxableBaseOf({ subtotal: 1000 }), 1000);
assert.deepEqual(taxOf({ subtotal: 100, createdAt: 1 }), { name: 'GST', rate: 0, amount: 0 }, 'an order with no tax field reads as zero');

/* ------------------------------ the day rollup ----------------------------- */

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const order = (n, subtotal, amount, status, when = Date.UTC(2026, 9, 5)) => ({
  subtotal,
  createdAt: when,
  status,
  tax: { name: 'GST', rate: 5, amount },
});
const rows = taxRowsByDay(
  [
    order(1, 1000, 50, 'PAID'),
    order(2, 600, 30, 'PAID'),
    order(3, 400, 0, 'PAID'), // taxed at 0%
    order(4, 999, 49.95, 'CANCELLED'), // must not count
    order(5, 888, 44.4, 'REVERSED', Date.UTC(2026, 9, 4)), // must not count
    order(7, 777, 38.85, 'REFUNDED'), // must not count — GST on refunded money is not collected
    order(6, 200, 10, 'PAID', Date.UTC(2026, 9, 4)),
  ],
  (o) => day(o.createdAt),
);

assert.equal(rows.length, 2, 'one row per business date');
assert.equal(rows[0].date, '2026-10-05', 'newest day first');
assert.equal(rows[0].orders, 3, 'cancelled, reversed and refunded sales are excluded');
assert.equal(rows[0].taxableBase, 2000);
assert.equal(rows[0].taxCollected, 80);
assert.equal(rows[0].untaxedOrders, 1, 'the 0% sale is counted as untaxed, not hidden');
assert.equal(rows[0].effectiveRatePct, 4, '80 of 2000 is a blended 4%');
assert.equal(rows[1].orders, 1);
assert.equal(rows[1].taxCollected, 10);

const totals = taxTotalsOf(rows);
assert.equal(totals.orders, 4);
assert.equal(totals.taxCollected, 90);
assert.equal(totals.taxableBase, 2200);
assert.equal(totals.days, 2);
assert.equal(totals.untaxedOrders, 1);

/* --------------------------------- the range -------------------------------- */

assert.equal(withinDates(rows, (r) => r.date, '', '').length, 2, 'an open range keeps everything');
assert.equal(withinDates(rows, (r) => r.date, '2026-10-05', '2026-10-05').length, 1);
assert.equal(withinDates(rows, (r) => r.date, '2026-10-05', '').length, 1, 'from-only is inclusive');
assert.equal(withinDates(rows, (r) => r.date, '', '2026-10-04').length, 1, 'to-only is inclusive');

console.log('tax-rollup: all checks passed');
