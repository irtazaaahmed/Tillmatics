// Runnable check for the reconciliation math. Node only, no test framework:
//   node --experimental-strip-types __tests__/reconciliation.check.mjs
// Each check exists to catch a specific drift: a rollup that counts a different set
// of orders than the tender sum does, a refund that never reached its order, and a
// supplier payable triangle that no longer closes.
import assert from 'node:assert/strict';

const { reconcileTender, reconcileRefunds, reconcilePayables, summarize } =
  await import('../lib/reconciliation.ts');

const order = (over) => ({
  orderNumber: 1,
  createdAt: 1,
  total: 1000,
  subtotal: 1000,
  cash: 0,
  card: 0,
  online: 0,
  ...over,
});

/* ------------------------------ tender vs rollup ---------------------------- */

const paid = [order({ cash: 400 }), order({ card: 250, online: 100 })];
const ok = reconcileTender([{ day: '2026-10-22', orders: paid, rollupCollected: 750 }]);
assert.equal(ok[0].tenderSum, 750, 'cash + card + online');
assert.equal(ok[0].variance, 0, 'two paths over the same orders must agree');
assert.equal(ok[0].tickets, 2);

// Credit is money on account, not collected — it must not appear in the tender sum.
const onAccount = reconcileTender([
  { day: 'd', orders: [order({ cash: 100, credit: 900 })], rollupCollected: 100 },
]);
assert.equal(onAccount[0].tenderSum, 100, 'credit is excluded from collected tender');
assert.equal(onAccount[0].variance, 0);

// The rollup dropped one order (e.g. filtered a cancellation the raw pass kept).
const drift = reconcileTender([{ day: 'd', orders: paid, rollupCollected: 350 }]);
assert.equal(drift[0].variance, 400, 'a disagreement shows as a variance, not as silence');

/* --------------------------------- refunds --------------------------------- */

// One order per rule, so a row's verdict proves exactly one check.
const orders = [
  order({ orderNumber: 42, total: 1000, refundAmount: 400 }), // carries its refund
  order({ orderNumber: 43, total: 1000 }),                    // paid out, order never told
  order({ orderNumber: 44, total: 300 }),                     // refund bigger than the bill
];
const rows = reconcileRefunds(
  [
    { refundNumber: 1, orderNumber: 42, amount: 400, originalTotal: 1000, method: 'cash', status: 'completed', requestedBy: 'Ali' },
    { refundNumber: 2, orderNumber: 99, amount: 50, originalTotal: 0, method: 'cash', status: 'pending', requestedBy: 'Ali' },
    { refundNumber: 3, orderNumber: 44, amount: 500, originalTotal: 300, method: 'original', status: 'completed', requestedBy: 'Sara' },
    { refundNumber: 4, orderNumber: 43, amount: 200, originalTotal: 1000, method: 'cash', status: 'completed', requestedBy: 'Bilal' },
    { refundNumber: 5, orderNumber: 43, amount: 900, originalTotal: 1000, method: 'cash', status: 'rejected', requestedBy: 'Bilal' },
  ],
  orders,
);

assert.equal(rows[0].problem, null, 'a completed refund the order carries reconciles');
assert.equal(rows[1].problem, 'No order with this number', 'an orphan refund is named');
assert.equal(rows[2].problem, 'Refund is larger than the order total', 'more than the bill was paid is caught');
assert.equal(
  rows[3].problem,
  'The order does not carry all of its completed refunds',
  'a refund paid out but never written back to the order is caught',
);
assert.equal(rows[3].recordedOnOrder, 0, 'the order side is reported so the gap is visible');
assert.equal(
  rows[4].problem,
  null,
  'a rejected refund never moved money, so it is not a break — and it must not drag its order into one',
);

/* -------------------------------- payables --------------------------------- */

const payables = reconcilePayables([
  { supplierId: 1, name: 'Closes', billed: 5000, paid: 2000, outstanding: 3000 },
  { supplierId: 2, name: 'Broken', billed: 5000, paid: 1000, outstanding: 3000 },
]);
assert.equal(payables[0].variance, 0);
assert.equal(payables[1].variance, 1000, 'billed − paid − outstanding exposes the hole');

/* --------------------------------- summary --------------------------------- */

const cleanSummary = summarize(ok, [rows[0]], [payables[0]]);
assert.equal(cleanSummary.clean, true, 'all three checks closing is the clean state');
assert.equal(cleanSummary.refundBreaks, 0);

const dirty = summarize(drift, rows.slice(1), payables);
assert.equal(dirty.clean, false);
assert.equal(dirty.tenderBreaks, 1);
assert.equal(dirty.refundBreaks, 3);
assert.equal(dirty.payableBreaks, 1);

console.log('reconciliation: all checks passed');
