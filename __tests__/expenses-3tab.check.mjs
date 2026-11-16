// Runnable check for the Expenses money model. Node only, no test framework:
//   node --experimental-strip-types __tests__/expenses-3tab.check.mjs
//
// The 6-tab screen became 3 tabs and the arithmetic moved out of the component into
// lib/expense-model.ts. Two ways this could print a wrong rupee and not show it: the
// chart re-folds the same days into buckets and drifts from the table, or a cost line
// reaches the wrong P&L term. Both are arithmetic, so both are asserted here.

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const m = await import('../lib/expense-model.ts');

let ran = 0;
const test = (name, fn) => {
  fn();
  ran += 1;
  console.log(`ok - ${name}`);
};

const line = (over = {}) => ({
  id: 'x',
  date: '2026-11-03',
  description: 'd',
  category: 'Rent',
  source: 'Expenses',
  amount: 100,
  settle: 'Paid',
  inProfit: true,
  tillCash: false,
  ref: 'r',
  ...over,
});

const day = (iso, over = {}) => m.closeDay({ ...m.blankDay(iso), gross: 0, ...over });

/* --------------------------------- the tabs --------------------------------- */

test('the three tab keys are the sidebar ids and each one has a caption', () => {
  assert.deepEqual(m.TAB_KEYS, ['overview', 'ledger', 'audit']);
  for (const k of m.TAB_KEYS) assert.ok(m.BLURB[k]?.length > 20, `BLURB.${k} missing`);
  assert.equal(Object.keys(m.BLURB).length, 3, 'a caption for a tab that no longer exists');
  assert.equal(m.isTabKey('audit'), true);
  // The retired ids must fall back to Overview rather than render an empty panel.
  for (const dead of ['summary', 'analytics', 'daily', 'cash', 'activity']) assert.equal(m.isTabKey(dead), false, dead);
});

test('every table colgroup still matches the number of columns it renders', () => {
  assert.deepEqual(
    { summary: m.TABLE_COLS.summary.length, daily: m.TABLE_COLS.daily.length, ledger: m.TABLE_COLS.ledger.length, activity: m.TABLE_COLS.activity.length },
    { summary: 3, daily: 10, ledger: 8, activity: 5 },
  );
  for (const k of Object.keys(m.TABLE_COLS)) assert.ok(m.tableMinWidth(k) > 200, k);
});

/* -------------------------------- the ladder -------------------------------- */

test('closeDay runs Net sales − COGS − loss − payroll − other − tax exactly', () => {
  const r = day('2026-11-01', { gross: 100_000, discounts: 5_000, refunds: 1_000, cogs: 30_000, loss: 2_000, payroll: 12_000, other: 8_000, tax: 3_000 });
  assert.equal(r.netSales, 94_000);
  assert.equal(r.grossProfit, 62_000);
  assert.equal(r.totalOpex, 20_000);
  assert.equal(r.netOperating, 42_000);
  assert.equal(r.net, 39_000);
});

test('the printed ladder is the same six terms and lands on the net', () => {
  const r = day('2026-11-01', { gross: 50_000, cogs: 12_000, loss: 500, payroll: 7_000, other: 2_500, tax: 1_000 });
  const ladder = m.profitLadder(r);
  assert.deepEqual(ladder.map((l) => l.sign), ['+', '−', '−', '−', '−', '−']);
  assert.deepEqual(ladder.map((l) => l.label), ['Net sales', 'COGS', 'Inventory loss', 'Payroll', 'Other expenses', 'Tax']);
  const walked = ladder[0].value - ladder.slice(1).reduce((s, l) => s + l.value, 0);
  assert.equal(m.round(walked), r.net);
  assert.equal(m.marginOf(r), 54);
});

/* ------------------------------- line routing ------------------------------- */

test('applyLine stamps each cost on its own P&L term', () => {
  const acc = m.blankDay('2026-11-02');
  m.applyLine(acc, line({ category: 'Cost of goods sold', amount: 40 }));
  m.applyLine(acc, line({ category: 'Inventory loss', amount: 6 }));
  m.applyLine(acc, line({ source: 'Payroll', category: 'Salaries and Wages', amount: 90 }));
  m.applyLine(acc, line({ source: 'Expenses', category: 'Rent', amount: 10 }));
  assert.equal(acc.cogs, 40);
  assert.equal(acc.loss, 6);
  assert.equal(acc.payroll, 90);
  assert.equal(acc.other, 10);
});

test('a purchase never reaches profit — the same goods are charged as COGS once', () => {
  const acc = m.blankDay('2026-11-02');
  m.applyLine(acc, line({ category: m.PURCHASES, source: 'Procurement', amount: 5_000, settle: 'Cash out', inProfit: false }));
  m.applyLine(acc, line({ category: 'Refunds', source: 'Cashier', amount: 900, inProfit: false }));
  assert.equal(acc.cogs, 0);
  assert.equal(acc.other, 0);
  m.closeDay(acc);
  assert.equal(acc.net, 0);
});

/* -------------------------- no drift, table or chart ------------------------ */

test('bucketing then summing equals summing the days (chart cannot drift from the table)', () => {
  const days = m.daysBetween('2026-01-05', '2026-12-28');
  const rows = days.map((d, i) => day(d, { gross: 1000 + i, discounts: 10, cogs: 200 + (i % 7), loss: i % 3, payroll: 50, other: 25, tax: 5 }));
  const flat = m.sumRows(rows);
  for (const period of ['daily', 'weekly', 'monthly', 'yearly']) {
    const folded = m.sumRows(m.bucketRows(rows, period));
    for (const key of ['gross', 'discounts', 'cogs', 'loss', 'payroll', 'other', 'tax', 'net', 'netSales', 'grossProfit', 'totalOpex', 'netOperating']) {
      assert.equal(folded[key], flat[key], `${period} ${key}`);
    }
  }
});

test('bucket rows are oldest first and a label exists for every period', () => {
  const rows = m.daysBetween('2026-05-20', '2026-12-05').map((d) => day(d, { gross: 100 }));
  for (const period of ['daily', 'weekly', 'monthly', 'yearly']) {
    const buckets = m.bucketRows(rows, period);
    assert.ok(buckets.length > 0);
    const keys = buckets.map((b) => b.day);
    assert.deepEqual(keys, [...keys].sort(), `${period} out of order`);
    for (const b of buckets) assert.ok(m.bucketLabel(b.day, period).length > 0, `${period} label`);
  }
  // A Monday-start week: 2026-11-01 is a Sunday, so it belongs to the week of 10-26.
  assert.equal(m.bucketKey('2026-11-01', 'weekly'), '2026-10-26');
});

test('the period window covers whole buckets and prevStretch is adjacent, equal, disjoint', () => {
  const month = m.daysBetween('2026-11-01', '2026-11-05');
  assert.equal(m.periodSpan('daily', '2026-11-01', '2026-11-05').to, '2026-11-05');
  assert.equal(m.periodSpan('monthly', '2026-11-01', '2026-11-05').from, '2025-12-01');
  assert.equal(m.periodSpan('yearly', '2026-11-01', '2026-11-05').from.slice(0, 4), '2021');
  for (const period of ['daily', 'weekly', 'monthly', 'yearly']) {
    const { from, to } = m.periodSpan(period, '2026-11-01', '2026-11-05');
    const days = m.daysBetween(from, to);
    const prev = m.prevStretch(days);
    assert.equal(prev.length, days.length, `${period} length`);
    assert.ok(prev.every((d) => d < days[0]), `${period} overlaps the window`);
    const gap = new Date(`${days[0]}T00:00:00`).getTime() - new Date(`${prev[prev.length - 1]}T00:00:00`).getTime();
    assert.equal(gap, 86_400_000, `${period} not adjacent`);
  }
  assert.deepEqual(m.prevStretch([]), []);
});

test('empty buckets stay on the axis instead of being collapsed away', () => {
  const days = m.daysBetween('2026-10-01', '2026-10-31');
  const rows = m.emptyDays(days);
  // Only half the month has tickets; the fold still returns every day.
  assert.equal(rows.size, 31);
  const folded = [...rows.values()].map(m.closeDay);
  assert.equal(folded.length, 31);
  assert.equal(folded.filter((r) => r.netSales === 0).length, 31);
});

/* ------------------------------- the totals -------------------------------- */

test('the donut and the counted total read the same lines', () => {
  const inRange = new Set(m.daysBetween('2026-11-01', '2026-11-30'));
  const lines = [
    line({ date: '2026-11-02', category: 'Cost of goods sold', source: 'Inventory', amount: 400 }),
    line({ date: '2026-11-03', category: 'Inventory loss', source: 'Wastage', amount: 60 }),
    line({ date: '2026-11-04', category: 'Salaries and Wages', source: 'Payroll', amount: 900 }),
    line({ date: '2026-11-05', category: 'Rent', amount: 300 }),
    line({ date: '2026-11-06', category: 'Electricity Bills', amount: 70 }),
    line({ date: '2026-11-07', category: 'Maintenance and Repairs', amount: 20 }),
    line({ date: '2026-11-08', category: 'Other Expenses', amount: 5 }),
    line({ date: '2026-11-09', category: m.PURCHASES, source: 'Procurement', amount: 9_999, inProfit: false }),
    line({ date: '2026-10-31', category: 'Rent', amount: 1 }, ), // outside the window
  ];
  const rows = m.donutRows(lines, inRange);
  const donutTotal = rows.reduce((s, r) => s + r.value, 0);
  const counted = m.sumLines(lines, inRange, (l) => l.inProfit);
  assert.equal(donutTotal, counted);
  assert.equal(donutTotal, 400 + 60 + 900 + 300 + 70 + 20 + 5);
  assert.ok(rows.every((r) => r.value > 0), 'an empty slice got drawn');
});

test('sumLines honours both the day set and the predicate (cash out, payable)', () => {
  const inRange = new Set(['2026-11-01', '2026-11-02']);
  const lines = [
    line({ date: '2026-11-01', amount: 50, tillCash: true }),
    line({ date: '2026-11-02', amount: 25, tillCash: true }),
    line({ date: '2026-11-02', amount: 80, tillCash: false, paymentMethod: 'Card' }),
    line({ date: '2026-12-01', amount: 1_000, tillCash: true }),
  ];
  assert.equal(m.sumLines(lines, inRange, (l) => l.tillCash), 75);
  assert.equal(m.sumLines(lines, inRange, () => true), 155);
  assert.equal(m.sumLines(lines, new Set(), (l) => l.tillCash), 0);
});

test('pctChange carries its own sign and stays quiet with no base', () => {
  assert.equal(m.pctChange(120, 100), '+20%');
  assert.equal(m.pctChange(80, 100), '-20%');
  assert.equal(m.pctChange(100, 100), '+0%');
  assert.equal(m.pctChange(100, 0), '');
  // An expense that grew is still a minus against a shrinking base.
  assert.equal(m.pctChange(-50, -100), '+50%');
});

test('the day walk is one key per calendar day, endpoints included, across a DST fallback', () => {
  // US summer time ended on 2026-11-01, a 25-hour day: a fixed 86,400,000 ms step lands on
  // 23:00, repeats that date and drops the window's last day — and the last day is today.
  assert.deepEqual(m.daysBetween('2026-11-01', '2026-11-05'), ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']);
  const month = m.daysBetween('2026-11-01', '2026-11-30');
  assert.equal(month.length, 30);
  assert.equal(month[0], '2026-11-01');
  assert.equal(month.at(-1), '2026-11-30', 'the last day of the month went missing');
  assert.equal(new Set(month).size, 30, 'a day counted twice');
  assert.deepEqual(m.daysBetween('2026-11-05', '2026-11-05'), ['2026-11-05']);
  assert.deepEqual(m.daysBetween('2026-11-05', '2026-11-04'), []);
});

test("a cost dated the window's last day reaches the totals and the charts", () => {
  const days = m.daysBetween('2026-11-01', '2026-11-05');
  const rows = [...m.emptyDays(days).values()];
  const lines = [line({ date: '2026-11-05', category: 'Electricity Bills', amount: 7777 }), line({ date: '2026-11-01', category: 'Rent', amount: 1000 })];
  for (const l of lines) m.applyLine(rows.find((r) => r.day === l.date), l);
  const totals = m.sumRows(rows.map(m.closeDay));
  assert.equal(totals.other, 8777);
  assert.equal(m.sumLines(lines, new Set(days), () => true), 8777);
  assert.equal(m.bucketRows(rows.map(m.closeDay), 'monthly')[0].other, 8777);
});

console.log(`\n${ran} checks passed`);
