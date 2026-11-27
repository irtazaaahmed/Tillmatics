// Runnable check for the report query layer. Node only, no test framework:
//   node --experimental-strip-types __tests__/report-queries.check.mjs
//
// What it pins: the money rules these tabs exist to honour — cancelled sales
// carry no tax, comps are not wastage, negative CRM balances are debt, the
// expiry valuation matches the Batches screen, and unattributed orders stay in
// their own row instead of smearing across the roster.

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  taxRateRows,
  attributedByOperator,
  stockExposure,
  wastageSummary,
  movementRows,
  localDayOf,
  creditSummary,
  rosterCounts,
  changeVs,
  foodCostSplit,
  wastageByDay,
  wastageByItem,
  cashJournal,
} = await import('../lib/report-queries.ts');

const order = (over) => ({
  subtotal: 1000,
  createdAt: Date.now(),
  status: 'PAID',
  orderType: 'dine-in',
  ...over,
});

/* --------------------------- taxRateRows --------------------------- */

assert.deepEqual(
  taxRateRows([
    order({ tax: { name: 'GST', rate: 16, amount: 160 } }),
    order({ tax: { name: 'GST', rate: 16, amount: 128 } }),
  ]),
  [{ rateLabel: '16% GST', category: 'dine-in', orders: 2, taxable: 2000, tax: 288 }],
  'same rate + same order type aggregate into one row',
);

assert.deepEqual(
  taxRateRows([
    order({ subtotal: 500, tax: { name: 'GST', rate: 16, amount: 80 } }),
    order({ subtotal: 500, orderType: 'delivery', tax: { name: 'GST', rate: 16, amount: 80 } }),
  ])
    .map((r) => r.category)
    .sort(),
  ['delivery', 'dine-in'],
  'the same rate on two order types stays two rows',
);

assert.equal(
  taxRateRows([order({ status: 'CANCELLED', tax: { name: 'GST', rate: 16, amount: 160 } })]).length,
  0,
  'a cancelled sale carries no tax to file',
);

{
  const [row] = taxRateRows([order({ subtotal: 900, discount: { type: 'fixed', value: 100, amount: 100 } })]);
  assert.equal(row.taxable, 800, 'taxable base is the discounted subtotal');
  assert.equal(row.tax, 0, 'an order with no stamp is zero tax, not missing data');
  assert.equal(row.rateLabel, 'Not stamped', 'the missing stamp is labelled, not hidden');
}

{
  const [row] = taxRateRows([order({ tax: { name: 'GST', rate: 0, amount: 0 } })]);
  assert.equal(row.rateLabel, '0% GST (exempt)', 'an explicit 0% stamp is exempt, distinct from unstamped');
}

/* ------------------------ attributedByOperator ------------------------ */

{
  const staff = [
    { id: 's1', firstName: 'Ahmed', lastName: 'Raza', role: 'cashier' },
    { id: 's2', firstName: 'Sana', lastName: 'Malik', role: 'supervisor' },
  ];
  const out = attributedByOperator(
    [
      { cashier: 'Ahmed Raza', total: 500 },
      { cashier: 'Sana Malik', total: 300 },
      { cashier: 'Ghost Worker', total: 100 },
      { total: 200 },
    ],
    staff,
  );
  assert.deepEqual(out.rows.map((r) => [r.name, r.tickets, r.value]), [
    ['Ahmed Raza', 1, 500],
    ['Sana Malik', 1, 300],
  ], 'rows sort by value and match the roster by the stamped full name');
  assert.deepEqual(out.unattributed, { tickets: 2, value: 300 }, 'unknown and missing stamps stay unattributed');
}

/* ---------------------------- stockExposure ---------------------------- */

{
  const today = new Date('2026-11-10T12:00:00');
  const out = stockExposure(
    [
      { qtyRemaining: 10, unitCost: 50, expiryDate: '2026-11-01' }, // Expired
      { qtyRemaining: 4, unitCost: 100, expiryDate: '2026-11-15' }, // Due ≤7 days
      { qtyRemaining: 0, unitCost: 999, expiryDate: null }, // closed lot — never counted
      { qtyRemaining: 2, unitCost: 700, expiryDate: null }, // Undated
    ],
    today,
  );
  assert.equal(out.lots, 3, 'only open lots count');
  assert.equal(out.value, 10 * 50 + 4 * 100 + 2 * 700, 'value = Σ qtyRemaining × unitCost');
  const expired = out.buckets.find((b) => b.bucket === 'Expired');
  const soon = out.buckets.find((b) => b.bucket === 'Due ≤7 days');
  const undated = out.buckets.find((b) => b.bucket === 'Undated');
  assert.deepEqual([expired.lots, expired.value], [1, 500], 'expired band');
  assert.deepEqual([soon.lots, soon.value], [1, 400], 'due-soon band');
  assert.deepEqual([undated.lots, undated.value], [1, 1400], 'undated band');
  assert.equal(out.buckets.length, 5, 'every EXPIRY_BUCKETS band is printed, quiet or not');
}

/* ---------------------------- wastageSummary ---------------------------- */

{
  const days = new Set(['2026-11-09', '2026-11-10']);
  const out = wastageSummary(
    [
      { date: '2026-11-09', costImpact: 200, reason: 'Expired', comped: false },
      { date: '2026-11-10', costImpact: 50, reason: 'Expired', comped: false },
      { date: '2026-11-10', costImpact: 80, reason: 'Staff Meal/Comp', comped: true },
      { date: '2026-11-01', costImpact: 999, reason: 'Theft/Loss', comped: false },
    ],
    days,
  );
  assert.equal(out.cost, 250, 'only in-window, non-comp wastage is cost');
  assert.equal(out.comped, 80, 'comps are carried apart');
  assert.equal(out.entries, 3, 'comps still count as entries');
  assert.deepEqual(out.reasons, [{ reason: 'Expired', cost: 250 }], 'by-reason excludes comps and out-of-window days');
}

/* ------------------------------ movementRows ------------------------------ */

{
  const out = movementRows(
    [
      { timestamp: '2026-11-09T08:00:00', type: 'PURCHASE_RECEIPT', totalCost: 6000 },
      { timestamp: '2026-11-09T12:00:00', type: 'SALE_CONSUMPTION', totalCost: 1500 },
      { timestamp: '2026-11-09T12:30:00', type: 'RECIPE_CONSUMPTION', totalCost: 500 },
      { timestamp: '2026-11-10T09:00:00', type: 'WASTAGE', totalCost: 300 },
      { timestamp: 'not a date', type: 'PURCHASE_RECEIPT', totalCost: 77 },
    ],
    ['2026-11-09', '2026-11-10'],
  );
  assert.deepEqual(out, [
    { day: '2026-11-09', received: 6000, consumed: 2000 },
    { day: '2026-11-10', received: 0, consumed: 0 },
  ], 'quiet days are zero rows; wastage and unparseable stamps never move the goods-received line');
}

assert.equal(localDayOf('2026-11-09T23:30:00'), '2026-11-09', 'local day key, not UTC');

/* ------------------------------ creditSummary ------------------------------ */

assert.deepEqual(
  creditSummary([
    { creditBalance: -4500 }, // owes
    { creditBalance: -500 }, // owes
    { creditBalance: 1200 }, // prepaid
    { creditBalance: 0 },
  ]),
  { outstanding: 5000, prepaid: 1200, owing: 2 },
  'negative balances are debt (crm-store sign convention), positive are prepaid',
);

/* ------------------------------ rosterCounts ------------------------------ */

{
  const days = new Set(['2026-11-10']);
  const out = rosterCounts(
    [
      { createdAt: '2026-11-10', totalOrders: 1 }, // new today, single visit
      { createdAt: '2026-11-10T14:00:00', totalOrders: 3 }, // created today, returning already
      { createdAt: '2025-06-01', totalOrders: 8 },
      { createdAt: '2025-06-01', totalOrders: 1 },
    ],
    days,
  );
  assert.deepEqual(out, { total: 4, newInWindow: 2, returning: 2 }, 'new is windowed, returning is the lifetime flag');
}

/* -------------------------------- changeVs -------------------------------- */

assert.deepEqual(changeVs(120, 100), { delta: '+20%', pct: 20 });
assert.deepEqual(changeVs(80, 100), { delta: '-20%', pct: -20 });
assert.deepEqual(changeVs(50, 0), { delta: 'new', pct: null }, 'no baseline says new, never a fake percentage');
assert.deepEqual(changeVs(0, 0), { delta: 'flat', pct: null });

/* ------------------------------ foodCostSplit ------------------------------ */

{
  const out = foodCostSplit(
    [
      { revenue: 5000, units: 10, bucket: 'mapped' },
      { revenue: 2000, units: 4, bucket: 'unmapped' },
      { revenue: 1500, units: 3, bucket: 'deal' },
      { revenue: 1000, units: 2, bucket: 'mapped' },
    ],
    1800,
  );
  assert.equal(out.mappedRevenue, 6000);
  assert.equal(out.unmappedRevenue, 2000);
  assert.equal(out.dealRevenue, 1500);
  assert.equal(
    out.mappedRevenue + out.unmappedRevenue + out.dealRevenue,
    out.totalRevenue,
    'the coverage split foots to total item revenue',
  );
  assert.deepEqual([out.mappedUnits, out.unmappedUnits, out.dealUnits], [12, 4, 3]);
  assert.deepEqual([out.mappedLines, out.unmappedLines, out.dealLines], [2, 1, 1]);
  assert.equal(out.pct, 30, 'ratio is booked draw over MAPPED revenue only');
}

{
  // Unmapped-only window: there is a real revenue figure but no supportable
  // ratio — pct must be null, never 0% dressed as "nothing wasted".
  const out = foodCostSplit([{ revenue: 800, units: 2, bucket: 'unmapped' }], 0);
  assert.equal(out.pct, null);
  assert.equal(out.mappedRevenue, 0);
  assert.equal(out.unmappedRevenue, 800);
  // Empty sales list: everything empty, ratio null.
  const empty = foodCostSplit([], 0);
  assert.equal(empty.totalRevenue, 0);
  assert.equal(empty.pct, null, 'an empty window yields no ratio, not a zero one');
}

/* ------------------------------ wastageByDay ------------------------------ */

{
  const days = ['2026-11-09', '2026-11-10', '2026-11-11'];
  const out = wastageByDay(
    [
      { date: '2026-11-09', costImpact: 300, reason: 'Expired', comped: false },
      { date: '2026-11-09', costImpact: 120, reason: 'Staff Meal', comped: true },
      { date: '2026-11-11', costImpact: 45, reason: 'Spoilage', comped: false },
      { date: '2026-10-30', costImpact: 9999, reason: 'Outside window', comped: false },
    ],
    days,
  );
  assert.equal(out.length, 3, 'quiet days stay in as zero rows, the chart needs the axis');
  assert.deepEqual(out[1], { day: '2026-11-10', cost: 0, comped: 0, entries: 0 });
  assert.deepEqual(out[0], { day: '2026-11-09', cost: 300, comped: 120, entries: 2 }, 'comps never enter cost');
  assert.equal(out.reduce((s, r) => s + r.cost, 0), 345, 'per-day costs foot to in-window wastage');
  assert.equal(out.reduce((s, r) => s + r.comped, 0), 120);
  // Empty window: no rows at all — not a row of zeros claiming a finding.
  assert.deepEqual(wastageByDay([{ date: '2026-11-09', costImpact: 1, reason: 'x', comped: false }], []), []);
}

/* ------------------------------ wastageByItem ------------------------------ */

{
  const out = wastageByItem(
    [
      { date: '2026-11-10', itemName: 'Tomatoes', unit: 'kg', qtyWasted: 1.5, costImpact: 600, comped: false },
      { date: '2026-11-11', itemName: 'Tomatoes', unit: 'kg', qtyWasted: 0.25, costImpact: 100, comped: false },
      { date: '2026-11-11', itemName: 'Burger', unit: 'pc', qtyWasted: 1, costImpact: 350, comped: true },
      { date: '2026-01-01', itemName: 'Outside', unit: 'kg', qtyWasted: 9, costImpact: 9000, comped: false },
    ],
    new Set(['2026-11-10', '2026-11-11']),
  );
  assert.deepEqual(out, [
    { itemName: 'Tomatoes', unit: 'kg', qty: 1.75, entries: 2, cost: 700, comped: 0 },
    { itemName: 'Burger', unit: 'pc', qty: 1, entries: 1, cost: 0, comped: 350 },
  ], 'windowed, grouped, comps separate, cost-descending');
  const total = out.reduce((s, r) => s + r.cost, 0);
  assert.equal(total, 700, 'by-item costs foot to the window total');
  assert.deepEqual(wastageByItem([], new Set()), [], 'no logs, no rows');
}

/* -------------------------------- cashJournal -------------------------------- */

{
  const out = cashJournal({
    sales: [
      { day: '2026-11-11', tickets: 12, collected: 8000, onAccount: 1500 },
      { day: '2026-11-10', tickets: 4, collected: 0, onAccount: 0 }, // no money, no row
    ],
    expenses: [
      { id: 1, date: '2026-11-11', description: 'Vegetables purchase', category: 'Inventory', amount: 2000, status: 'Paid' },
      { id: 2, date: '2026-11-10', description: 'Rent — Nov', category: 'Rent', amount: 5000, status: 'Pending' },
      { id: 3, date: '2026-11-09', description: 'Payroll run — Oct 2026', category: 'Payroll', amount: 30000, status: 'Paid' },
    ],
    vendorPayments: [{ id: 7, date: '2026-11-10', amount: 1200, reference: 'SUP-7' }],
    creditReceipts: [{ id: 9, date: '2026-11-11', amount: 900, description: 'Table 4 cleared' }],
    refunds: [{ id: 'r1', date: '2026-11-11', amount: 500, method: 'cash', label: 'REF-12' }],
    payrollPrefix: 'Payroll run — ',
    pettyIds: new Set([1]),
  });
  const kinds = out.rows.map((r) => r.kind);
  assert.equal(out.rows.length, 8, 'one row per recorded event; the zero-money day contributes none');
  assert.ok(kinds.includes('payroll'), 'the payroll prefix gets its own kind');
  assert.ok(kinds.includes('refund'), 'a completed money-moving refund is its own row');
  const payrollRow = out.rows.find((r) => r.kind === 'payroll');
  assert.equal(payrollRow.cashOut, 30000);
  const billRow = out.rows.find((r) => r.kind === 'bill');
  assert.equal(billRow.cashOut, 0, 'an unpaid bill moves paper, never cash');
  assert.equal(billRow.memo, 5000);
  const billedRow = out.rows.find((r) => r.kind === 'billed');
  assert.equal(billedRow.memo, 1500);
  assert.ok(out.rows[0].day === '2026-11-11', 'newest day first');
  const pettyRow = out.rows.find((r) => r.kind === 'expense');
  assert.ok(pettyRow.entry.includes('petty float'), 'a petty-posted expense says so');
  assert.equal(out.totals.cashIn, 8000 + 900, 'collections + credit receipts');
  assert.equal(out.totals.cashOut, 2000 + 30000 + 1200 + 500, 'paid expenses + payroll + vendor payments + refunds');
  assert.equal(out.totals.net, out.totals.cashIn - out.totals.cashOut);
  assert.equal(out.totals.billedOnAccount, 1500);
  assert.equal(out.totals.unpaidBills, 5000);
  assert.equal(
    out.rows.reduce((s, r) => s + r.cashIn, 0),
    out.totals.cashIn,
    'totals foot to their own rows',
  );
  assert.equal(out.rows.reduce((s, r) => s + r.cashOut, 0), out.totals.cashOut);

  // Empty window: an empty journal, not rows of zeros.
  const none = cashJournal({
    sales: [{ day: '2026-11-12', tickets: 0, collected: 0, onAccount: 0 }],
    expenses: [],
    vendorPayments: [],
    creditReceipts: [],
    payrollPrefix: 'Payroll run — ',
  });
  assert.deepEqual(none.rows, [], 'no records, no rows');
  assert.equal(none.totals.cashIn, 0);
  assert.equal(none.totals.net, 0);
}

console.log('report-queries: tax rows, operator attribution, batch valuation, wastage, movement, credit, deltas, food-cost coverage split, per-day and per-item waste, and the cash journal all computed from stored fields only — all assertions passed');
