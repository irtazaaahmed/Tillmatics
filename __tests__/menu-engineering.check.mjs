// Runnable check for the Menu Engineering model.
//   node --experimental-strip-types __tests__/menu-engineering.check.mjs
// The quadrant cross is arithmetic nobody sees: if the median moves, or a cancelled
// ticket counts as a sale, or an unsold product drags the cross toward zero, the
// table still renders — it just labels good items as Dogs. These assertions pin the
// plate-cost precedence, the median cross, the no-sales tail, and the totals.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { medianOf, plateCostFor, computeMenuEngineering } = await import('../lib/menu-engineering.ts');

/* ------------------------------- fixtures ------------------------------- */

const product = (name, price, cost) => ({
  id: `P-${name.slice(0, 3)}`,
  name,
  category: 'Mains',
  price,
  cost,
  stock: 'In Stock',
  status: 'Active',
  description: '',
  variants: [],
  image: '',
  purchasable: false,
});

// A kg item with two open lots: FIFO must price the draw at the OLDER receipt
// (800/kg), not the newer one (1200) and not the item's stored cost (999).
// Recipe lines measure a kg item in GRAMS, so 250 g of 800/kg chicken is Rs 200.
const chickenItem = {
  id: 7,
  sku: 'CHK',
  name: 'Chicken',
  category: 'Meat',
  unit: 'kg',
  currentStock: 10,
  parLevel: 0,
  reorderPoint: 0,
  unitCost: 999,
  totalValue: 0,
  preferredSupplierId: 0,
};
const batches = [
  { id: 1, itemId: 7, batchNo: 'B-old', receivedDate: '2026-11-01', expiryDate: '2026-11-30', qtyReceived: 5, qtyRemaining: 5, unitCost: 800 },
  { id: 2, itemId: 7, batchNo: 'B-new', receivedDate: '2026-11-10', expiryDate: '2026-12-10', qtyReceived: 5, qtyRemaining: 5, unitCost: 1200 },
];
const recipes = [
  { id: 1, name: 'Karahi recipe', linkedProduct: 'Chicken Karahi', variant: '', sellingPrice: 1200, lines: [{ itemId: 7, qty: 250 }], active: true },
  // An inactive recipe must not cost anything.
  { id: 2, name: 'Old Burger recipe', linkedProduct: 'Chicken Burger', variant: '', sellingPrice: 500, lines: [{ itemId: 7, qty: 2 }], active: false },
];
const items = [chickenItem];
const products = [
  product('Chicken Karahi', 1200, 700),
  product('Chicken Burger', 320, 300),
  product('Loaded Fries', 350, 90),
  product('Mango Lassi', 400, 380),
  product('Diet Coke', 150, 120),
];

const order = (status, lines) => ({
  status,
  total: lines.reduce((s, l) => s + l.total, 0),
  items: lines,
});
const line = (name, price, qty) => ({
  id: name,
  name,
  price,
  quantity: qty,
  total: price * qty,
  category: 'Mains',
});

/* -------------------------------- median -------------------------------- */

assert.equal(medianOf([]), 0, 'no values is zero, not NaN');
assert.equal(medianOf([3, 1, 2]), 2, 'odd count takes the middle value');
assert.equal(medianOf([1, 2, 3, 4]), 2.5, 'even count averages the middle pair');

/* ------------------------------ plate cost ------------------------------ */

const karahi = plateCostFor('Chicken Karahi', '', products, recipes, items, batches);
assert.equal(karahi.source, 'recipe', 'a live recipe wins over the product cost field');
assert.equal(karahi.cost, 200, '250 g at the oldest open lot (800/kg) is 200, not the stored 999');

const burger = plateCostFor('Chicken Burger', '', products, recipes, items, batches);
assert.equal(burger.source, 'product', 'an inactive recipe falls through to the product cost');
assert.equal(burger.cost, 300, 'the product cost field answers when no recipe is active');

const ghost = plateCostFor('Not On The Menu', '', products, recipes, items, batches);
assert.deepEqual(ghost, { cost: 0, source: 'none' }, 'an unknown name is costed as none, never silently as a free plate');

/* ---------------------------- the scored report ---------------------------- */

// Designed so each sold item lands in a different quadrant:
//   Karahi 90 units @ realized 1188.89, plate 200 → margin 988.89  → STAR
//   Burger 80 units @ 320,            plate 300 → margin 20        → PLOWHORSE
//   Fries  20 units @ 350,            plate 90  → margin 260       → PUZZLE
//   Lassi  10 units @ 400,            plate 380 → margin 20        → DOG
//   Coke   sold only on a cancelled ticket                          → tail
const orders = [
  order('PAID', [line('Chicken Karahi', 1200, 80), line('Loaded Fries', 350, 20), line('Mango Lassi', 400, 10)]),
  order('UNPAID', [line('Chicken Karahi', 1100, 10), line('Chicken Burger', 320, 80)]),
  order('CANCELLED', [line('Diet Coke', 150, 999)]),
];

const report = computeMenuEngineering(orders, { products, recipes, items, batches });
const byName = Object.fromEntries(report.rows.map((r) => [r.name, r]));

const coke = byName['Diet Coke'];
assert.equal(coke.units, 0, 'a cancelled ticket is not a sale');
assert.equal(coke.sold, false, 'the unsold product lands in the tail, not among the sold');
assert.equal(coke.verdict, null, 'a tail row carries no verdict');
assert.equal(coke.price, 150, 'a tail row still shows its list price');
assert.equal(coke.costSource, 'product', 'and its cost comes from the product field');

// Karahi: 80 @ 1200 + 10 @ 1100 = 107,000 over 90 units.
assert.equal(byName['Chicken Karahi'].units, 90, 'units add across orders');
assert.equal(byName['Chicken Karahi'].price, 1188.89, 'price is the realized average, not the list price');
assert.equal(byName['Chicken Karahi'].margin, 988.89, 'contribution is realized price minus the live plate cost');

// Cross over the four SOLD rows: units [10,20,80,90] → 50; margins [20,20,260,988.89] → 140.
assert.equal(report.medians.units, 50, 'the popularity cross is the median of sold units');
assert.equal(report.medians.margin, 140, 'the contribution cross is the median of sold margins');

assert.equal(byName['Chicken Karahi'].verdict, 'star', 'above both crosses is a Star');
assert.equal(byName['Chicken Burger'].verdict, 'plowhorse', 'popular but under the margin cross is a Plowhorse');
assert.equal(byName['Loaded Fries'].verdict, 'puzzle', 'marginal but under the popularity cross is a Puzzle');
assert.equal(byName['Mango Lassi'].verdict, 'dog', 'under both crosses is a Dog');

assert.deepEqual(report.counts, { star: 1, puzzle: 1, plowhorse: 1, dog: 1 }, 'one item per quadrant');

assert.equal(report.totals.units, 200, 'totals count sold units only');
assert.equal(report.totals.revenue, 143600, 'revenue is what the till rang up');
assert.equal(report.totals.cost, 90 * 200 + 20 * 90 + 80 * 300 + 10 * 380, 'cost is the live plate cost times units');
assert.equal(report.totals.margin, report.totals.revenue - report.totals.cost, 'margin is the residual');
assert.equal(report.totals.dogRevenue, 4000, 'the Dog quadrant reports the revenue a drop would take with it');

assert.deepEqual(
  report.rows.map((r) => r.name),
  ['Chicken Karahi', 'Chicken Burger', 'Loaded Fries', 'Mango Lassi', 'Diet Coke'],
  'sold rows sort by units, and the no-sales tail comes last',
);

/* --------------------- a seller with no cost on file --------------------- */

// A line whose product has left the catalog cannot be scored: its "margin" would be
// its entire price, so it would top the chart and drag the cross. It is listed, but
// kept off the cross and off the money totals.
const withGhost = computeMenuEngineering(
  [...orders, order('PAID', [line('Discontinued Item', 900, 40)])],
  { products, recipes, items, batches },
);
const ghostRow = withGhost.rows.find((r) => r.name === 'Discontinued Item');
assert.equal(ghostRow.costSource, 'none', 'no recipe and no product record means no cost');
assert.equal(ghostRow.verdict, null, 'an uncosted seller is not put in a quadrant');
assert.equal(withGhost.medians.units, 50, 'the cross is unchanged by an uncosted row');
assert.equal(withGhost.medians.margin, 140, 'and so is the margin cross');
assert.equal(withGhost.totals.revenue, 143600, 'its revenue stays out of the scored totals');
assert.equal(withGhost.totals.uncostedRevenue, 36000, 'but it is reported, not dropped');
assert.equal(
  withGhost.rows.map((r) => r.name).join(','),
  'Chicken Karahi,Chicken Burger,Loaded Fries,Mango Lassi,Discontinued Item,Diet Coke',
  'scored rows, then the uncosted seller, then the no-sales tail',
);

/* ------------------------- degenerate windows ------------------------- */

const empty = computeMenuEngineering([], { products, recipes, items, batches });
assert.equal(empty.rows.length, products.length, 'with no sales every active product is in the tail');
assert.ok(empty.rows.every((r) => r.verdict === null && !r.sold), 'nothing is labelled without evidence');
assert.equal(empty.medians.units, 0, 'an empty window has a zero cross, not NaN');
assert.equal(empty.totals.margin, 0, 'and no margin');

const one = computeMenuEngineering([order('PAID', [line('Chicken Karahi', 1200, 3)])], {
  products,
  recipes,
  items,
  batches,
});
assert.equal(one.rows.filter((r) => r.sold).length, 1, 'a single sold item is still scored');
assert.equal(one.rows.find((r) => r.sold).verdict, 'star', 'one item is at or above its own median on both axes');

// A tie on popularity puts BOTH rows at or above the cross, so the margin decides:
// this is why the comparison is `>=` and not `>`.
const tie = computeMenuEngineering(
  [order('PAID', [line('Chicken Karahi', 1200, 3), line('Mango Lassi', 400, 3)])],
  { products, recipes, items, batches },
);
assert.equal(tie.medians.units, 3, 'two equal rows have that value as their median');
assert.equal(tie.rows.find((r) => r.name === 'Chicken Karahi').verdict, 'star', 'the profitable half of the tie is a Star');
assert.equal(tie.rows.find((r) => r.name === 'Mango Lassi').verdict, 'plowhorse', 'the thin-margin half is a Plowhorse, not a Dog');

console.log(
  'menu-engineering: FIFO plate cost beats the product field, inactive recipes fall through, cancelled tickets are not sales, medians are sold-only, tail rows are unlabelled, quadrant mapping and totals hold — all assertions passed',
);
