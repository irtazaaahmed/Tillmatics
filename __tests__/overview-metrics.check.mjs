// Runnable check for the Overview's derivations. Node only, no test framework:
//   node --experimental-strip-types __tests__/overview-metrics.check.mjs
//
// The board prints money and demand to an owner, so the class of bug this guards is a
// number that reads as measured but is an artefact of the grouping: a dish counted per
// line instead of per ticket, a cancelled ticket selling food, a guest with no phone
// folded into "new", a ratio built from one measured and one estimated half.

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  normName,
  foldPhone,
  UNCATEGORISED,
  topDishes,
  categorySales,
  salesByHour,
  peakHour,
  customerMix,
  expenseByCategory,
  deliveryOverview,
  marginRatios,
} = await import('../lib/overview-metrics.ts');
const { bucketForLine, foodCostSplit } = await import('../lib/report-queries.ts');
const { businessDateOf } = await import('../lib/pos-store.ts');

let ran = 0;
const test = (name, fn) => {
  fn();
  ran += 1;
  console.log(`ok - ${name}`);
};

/* Local midday on a date that cannot roll into the previous business day. */
const at = (iso, hour = 12) => new Date(`${iso}T00:00:00`).getTime() + hour * 3_600_000;
const DAYS = ['2026-11-10', '2026-11-11'];
const daySet = new Set(DAYS);
const outside = new Set(['2026-11-12']);

let seq = 0;
const line = (over) => ({ id: `l${(seq += 1)}`, name: 'x', price: 0, quantity: 1, ...over });
const order = (over) => ({ id: `t${(seq += 1)}`, createdAt: at(DAYS[0]), status: 'PAID', orderType: 'dine-in', items: [], ...over });

/* ---------------------------------------------------------------- naming ---- */

test('normName folds case and padding, and survives nothing', () => {
  assert.equal(normName('  Zinger BURGER '), 'zinger burger');
  assert.equal(normName(undefined), '');
  assert.equal(normName(null), '');
});

test('foldPhone keeps the last ten digits and drops punctuation', () => {
  assert.equal(foldPhone('+92 300 1234567'), '3001234567');
  assert.equal(foldPhone(''), '');
  assert.equal(foldPhone(undefined), '');
});

/* ------------------------------------------------------------- dishes ------- */

test('variants of one dish fold into a single row that lists them', () => {
  const rows = topDishes(
    [
      order({
        items: [
          line({ name: 'Chicken Tikka', variant: 'Large', price: 900, quantity: 1, total: 900 }),
          line({ name: 'Chicken Tikka', variant: 'Regular', price: 600, quantity: 2, total: 1200 }),
        ],
      }),
    ],
    daySet,
  );
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].variants, ['Large', 'Regular']);
  assert.equal(rows[0].tickets, 1, 'one ticket, not two lines');
  assert.equal(rows[0].units, 3);
  assert.equal(rows[0].revenue, 2100);
});

test('a dish is counted once per ticket however many lines carry it', () => {
  const rows = topDishes(
    [
      order({ items: [line({ name: 'Kabab Roll', price: 350, quantity: 1, total: 350 }), line({ name: 'Kabab Roll', price: 350, quantity: 2, total: 700 })] }),
      order({ items: [line({ name: 'Kabab Roll', price: 350, quantity: 1, total: 350 })] }),
    ],
    daySet,
  );
  assert.deepEqual([rows[0].tickets, rows[0].units, rows[0].revenue], [2, 4, 1400]);
});

test('tickets sharing an id are one ticket, which is what the count claims', () => {
  const rows = topDishes(
    [
      { ...order({ id: 'same' }), items: [line({ name: 'Kabab Roll', price: 350, quantity: 1, total: 350 })] },
      { ...order({ id: 'same' }), items: [line({ name: 'Kabab Roll', price: 350, quantity: 3, total: 1050 })] },
    ],
    daySet,
  );
  assert.deepEqual([rows[0].tickets, rows[0].units, rows[0].revenue], [1, 4, 1400]);
});

test('productName wins the key so a renamed line still groups with its dish', () => {
  const rows = topDishes(
    [
      order({ items: [line({ name: 'Chicken Tikka (Large)', productName: 'Chicken Tikka', variant: 'Large', price: 900, quantity: 1, total: 900 })] }),
      order({ items: [line({ name: 'Chicken Tikka', price: 600, quantity: 1, total: 600 })] }),
    ],
    daySet,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tickets, 2);
});

test('cancelled tickets and out-of-window days sell nothing', () => {
  const rows = topDishes(
    [
      order({ status: 'CANCELLED', items: [line({ name: 'Zinger Burger', price: 700, quantity: 1, total: 700 })] }),
      order({ createdAt: at('2026-11-12'), items: [line({ name: 'Zinger Burger', price: 700, quantity: 1, total: 700 })] }),
      order({ items: [line({ name: 'Nuggets', price: 400, quantity: 1, total: 400 })] }),
    ],
    daySet,
  );
  assert.deepEqual(rows.map((r) => r.name), ['Nuggets']);
});

test('ranking is tickets first, then revenue, and the limit cuts the tail', () => {
  const orders = [
    order({ items: [line({ name: 'Fries', price: 200, quantity: 9, total: 1800 })] }),
    order({ items: [line({ name: 'Fries', price: 200, quantity: 1, total: 200 })] }),
    order({ items: [line({ name: 'Cola', price: 5000, quantity: 1, total: 5000 })] }),
  ];
  assert.deepEqual(topDishes(orders, daySet, 5).map((r) => r.name), ['Fries', 'Cola']);
  assert.equal(topDishes(orders, daySet, 1).length, 1);
});

test('empty orders produce no dish rows rather than a zero row', () => {
  assert.deepEqual(topDishes([], daySet), []);
  assert.deepEqual(topDishes([order({ items: [] })], daySet), []);
  assert.deepEqual(topDishes([order({ items: [line({ name: '   ' })] })], daySet), []);
});

/* ----------------------------------------------------------- categories ----- */

test('category sales split revenue by line and keep uncategorised visible', () => {
  const rows = categorySales(
    [
      order({ items: [line({ name: 'A', category: 'Grill', price: 100, quantity: 2, total: 200 })] }),
      order({ items: [line({ name: 'B', price: 50, quantity: 1, total: 50 })] }),
    ],
    daySet,
  );
  assert.deepEqual(rows.map((r) => r.name), ['Grill', UNCATEGORISED]);
  assert.equal(rows[0].revenue, 200);
  assert.equal(rows[1].revenue, 50);
  assert.ok(Math.abs(rows.reduce((s, r) => s + r.share, 0) - 100) < 1e-9, 'shares total 100%');
});

test('category sales drops cancelled tickets and an empty window has no rows', () => {
  assert.deepEqual(
    categorySales([order({ status: 'CANCELLED', items: [line({ name: 'A', category: 'Grill', price: 100, quantity: 1, total: 100 })] })], daySet),
    [],
  );
  assert.deepEqual(categorySales([], daySet), []);
});

/* --------------------------------------------------------------- hours ------ */

test('an hour bucket prints as a range and folds the tickets in it', () => {
  const rows = salesByHour(
    [
      order({ createdAt: at(DAYS[0], 13), subtotal: 100, items: [line({ name: 'A', price: 100, quantity: 1, total: 100 })] }),
      order({ createdAt: at(DAYS[0], 13) + 45 * 60_000, subtotal: 80, items: [line({ name: 'B', price: 80, quantity: 1, total: 80 })] }),
      order({ createdAt: at(DAYS[0], 19), subtotal: 30, items: [line({ name: 'C', price: 30, quantity: 1, total: 30 })] }),
    ],
    daySet,
  );
  assert.deepEqual(rows.map((r) => r.tickets), [2, 1]);
  assert.match(rows[0].label, /^1:00 PM – 2:00 PM$/);
  assert.equal(rows[0].revenue, 180, 'hourly sales are the ticket gross, same expression as the strip');
  assert.equal(peakHour(rows)?.hour, 13);
});

test('an hour falls back to the order total when lines carry no revenue', () => {
  const rows = salesByHour([order({ createdAt: at(DAYS[0], 9), subtotal: 0, total: 1450, items: [] })], daySet);
  assert.deepEqual([rows[0].hour, rows[0].revenue], [9, 1450]);
});

test('peak hour is null on an empty window, never midnight', () => {
  assert.deepEqual(salesByHour([], daySet), []);
  assert.equal(peakHour([]), null);
});

/* ------------------------------------------------------------- guests ------- */

test('a phone seen before the window is returning, inside it is new', () => {
  const mix = customerMix(
    [
      order({ createdAt: at('2026-11-02'), customerPhone: '03001112222', subtotal: 500, items: [] }),
      order({ createdAt: at(DAYS[0]), customerPhone: '+92 300 111 2222', subtotal: 700, items: [] }),
      order({ createdAt: at(DAYS[1]), customerPhone: '0321-9998877', subtotal: 300, items: [] }),
    ],
    daySet,
  );
  assert.deepEqual(
    [mix.returningTickets, mix.newTickets, mix.returningRevenue, mix.newRevenue],
    [1, 1, 700, 300],
  );
});

test('a ticket with no phone is counted as unidentified, not as a new guest', () => {
  const mix = customerMix([order({ customerName: 'Walk-in', subtotal: 400, items: [] })], daySet);
  assert.deepEqual([mix.unidentified, mix.newTickets, mix.returningTickets], [1, 0, 0]);
});

test('cancelled and out-of-window tickets leave the guest mix alone', () => {
  const mix = customerMix(
    [
      order({ status: 'CANCELLED', customerPhone: '03001112222', items: [] }),
      order({ createdAt: at('2026-11-12'), customerPhone: '03001112222', items: [] }),
    ],
    daySet,
  );
  assert.deepEqual([mix.newTickets, mix.returningTickets, mix.unidentified], [0, 0, 0]);
});

test('an empty history yields a zeroed mix, not undefined counts', () => {
  const mix = customerMix([], daySet);
  assert.deepEqual(mix, { newTickets: 0, returningTickets: 0, unidentified: 0, newRevenue: 0, returningRevenue: 0 });
});

/* ---------------------------------------------------------- money out ------- */

test('expenses group by category with line counts and shares', () => {
  const rows = expenseByCategory(
    [
      { date: DAYS[0], category: 'Groceries', amount: 600, description: 'veg' },
      { date: DAYS[0], category: 'Groceries', amount: 400, description: 'milk' },
      { date: DAYS[1], category: 'Utilities', amount: 200, description: 'electricity' },
      { date: DAYS[1], amount: 200, description: 'a taxi' },
      { date: '2026-11-12', category: 'Groceries', amount: 9999, description: 'outside' },
    ],
    daySet,
  );
  assert.deepEqual(rows.map((r) => r.category), ['Groceries', 'Uncategorised', 'Utilities']);
  assert.deepEqual([rows[0].amount, rows[0].lines], [1000, 2]);
  assert.ok(Math.abs(rows.reduce((s, r) => s + r.share, 0) - 100) < 1e-9);
});

test('no expenses in the window produce no rows', () => {
  assert.deepEqual(expenseByCategory([], daySet), []);
  assert.deepEqual(expenseByCategory([{ date: '2026-11-12', amount: 5, description: 'x' }], daySet), []);
});

/* ------------------------------------------------------------ delivery ------ */

test('delivery counts open against completed and sums the fees', () => {
  const d = deliveryOverview(
    [
      order({ createdAt: at(DAYS[0]), orderType: 'delivery', deliveryFee: 150, riderName: 'Bilal', completedAt: at(DAYS[0], 13) }),
      order({ createdAt: at(DAYS[0]), orderType: 'delivery', deliveryFee: 200, status: 'UNPAID' }),
      order({ createdAt: at(DAYS[1]), orderType: 'delivery', status: 'CANCELLED' }),
      order({ createdAt: at(DAYS[1]), orderType: 'dine-in' }),
    ],
    daySet,
  );
  assert.deepEqual([d.tickets, d.completed, d.open, d.cancelled, d.fees], [2, 1, 1, 1, 350]);
  assert.deepEqual([d.withRider, d.withoutRider], [1, 1]);
});

test('a quiet window reports nothing delivered rather than zeros pretending to be a day', () => {
  assert.deepEqual(deliveryOverview([], daySet), { tickets: 0, open: 0, completed: 0, cancelled: 0, fees: 0, withRider: 0, withoutRider: 0 });
});

/* ------------------------------------------------------------- margins ------ */

test('labour needs a posted payroll run before it becomes a percentage', () => {
  const unposted = marginRatios({ gross: 20_000, payroll: 0, payrollPosted: false, foodCostPct: 32 });
  assert.equal(unposted.labourPct, null);
  assert.equal(unposted.primeCostPct, null, 'a forecast is never folded into a measured ratio');
  assert.ok(unposted.reasons.some((r) => r.includes('payroll run')));

  const posted = marginRatios({ gross: 20_000, payroll: 4000, payrollPosted: true, foodCostPct: 32 });
  assert.equal(posted.labourPct, 20);
  assert.equal(posted.primeCostPct, 52);
  assert.equal(posted.grossMarginPct, 48);
  assert.deepEqual(posted.reasons, []);
});

test('sales are required before any ratio is printed', () => {
  const m = marginRatios({ gross: 0, payroll: 0, payrollPosted: true, foodCostPct: null });
  assert.equal(m.labourPct, null);
  assert.equal(m.grossMarginPct, null);
  assert.ok(m.reasons.some((r) => r.includes('no sales')));
});

test('food cost stays null when no sold line books a draw, so margins stay null', () => {
  const split = foodCostSplit(
    [
      { revenue: 1000, units: 2, bucket: 'unmapped' },
      { revenue: 500, units: 1, bucket: 'deal' },
    ],
    0,
  );
  assert.equal(split.pct, null, 'no mapped revenue, no percentage');
  const m = marginRatios({ gross: 1500, payroll: 300, payrollPosted: true, foodCostPct: split.pct });
  assert.equal(m.labourPct, 20);
  assert.equal(m.primeCostPct, null);
  assert.equal(m.grossMarginPct, null);
  assert.ok(m.reasons.some((r) => r.includes('stock draw')));
});

test('mapped revenue does produce a food percentage for the band', () => {
  const split = foodCostSplit([{ revenue: 2000, units: 4, bucket: 'mapped' }], 600);
  assert.equal(split.pct, 30);
  const m = marginRatios({ gross: 2000, payroll: 200, payrollPosted: true, foodCostPct: split.pct });
  assert.equal(m.primeCostPct, 40);
  assert.equal(m.grossMarginPct, 60);
});

/* ------------------------------------------------- the shared bucket rule --- */

test('a deal line is counted as neither mapped nor unmapped', () => {
  const always = () => true;
  assert.equal(bucketForLine({ name: 'Family Deal', dealComponents: [{ a: 1 }] }, always), 'deal');
  assert.equal(bucketForLine({ name: 'Family Deal', dealItems: ['Burger'] }, always), 'deal');
});

test('the matcher sees productName first, then bare name, with the variant', () => {
  const seen = [];
  const matcher = (key, variant) => {
    seen.push([key, variant]);
    return key === 'chicken tikka';
  };
  assert.equal(bucketForLine({ name: 'Chicken Tikka (Large)', productName: 'Chicken Tikka', variant: 'Large' }, matcher), 'mapped');
  assert.equal(bucketForLine({ name: 'Fresh Juice', productName: 'Juice', variant: '1L' }, (k) => k === 'fresh juice'), 'mapped');
  assert.equal(bucketForLine({ name: 'Unmapped Item' }, () => false), 'unmapped');
  assert.deepEqual(seen, [['chicken tikka', 'Large']]);
});

/* --------------------------------------------- business-date attribution ---- */

test('a ticket punched after midnight belongs to the day the till opened', () => {
  const late = order({ createdAt: at('2026-11-11', 1) , items: [line({ name: 'Night Burger', price: 500, quantity: 1, total: 500 })] });
  const owns = businessDateOf(late.createdAt);
  const rows = topDishes([late], new Set([owns]));
  assert.equal(rows.length, 1, 'the window the screen builds must contain the ticket the screen prints');
  assert.equal(rows[0].tickets, 1);
});

console.log(`\n${ran} checks passed`);
