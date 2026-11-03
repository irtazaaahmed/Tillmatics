// Runnable check for the Financials rollup. Node only, no test framework:
//   node --experimental-strip-types __tests__/finance-rollup.check.mjs
//
// Guards the two ways this screen could print a wrong rupee: counting a finalized
// payroll run twice (once inside expenses, once beside it), and attributing tender
// that was never collected. Same class of bug the payroll-run check was written for.

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { windowDays, rollupByDay, sumRows, collectedOf, grossOf, givenBackOf } = await import(
  '../lib/finance-rollup.ts'
);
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

console.log(`\n${ran} checks passed`);
