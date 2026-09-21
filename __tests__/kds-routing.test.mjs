/**
 * Self-check for the Kitchen Display routing rule. Run: `node __tests__/kds-routing.test.mjs`
 *
 * Deliberately plain asserts, no runner: this exists so the one rule the kitchen
 * depends on — which ticket lands on which screen, in what order — fails loudly
 * if `lib/kds-logic.ts` is edited into the wrong shape. It imports the module
 * directly, which is only possible because that module has no React and no
 * runtime dependency on the order store.
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_KDS_CONFIG,
  areaOfOrder,
  kdsKitchenStatus,
  laneOrders,
  matchedItemIds,
  orderShowsOnScreen,
  remainingMs,
  resolveCategorySlugs,
} from '../lib/kds-logic.ts';

const slaMinutes = (t) => ({ 'dine-in': 20, takeaway: 20, delivery: 30 })[t] ?? 20;
const NOW = 1_700_000_000_000;
const MIN = 60_000;

const tables = [
  { id: 'TBL-1', name: 'Table 1', seats: 4, area: 'Main Hall', isActive: true, sortOrder: 1 },
  { id: 'TBL-2', name: 'Table 2', seats: 4, area: 'Family Area', isActive: true, sortOrder: 2 },
];
const categories = [
  { id: 'CAT-1', name: 'Grill' },
  { id: 'CAT-2', name: 'Cold Kitchen' },
];
const cfg = (patch = {}) => ({ ...DEFAULT_KDS_CONFIG, ...patch });
const order = (patch = {}) => ({
  orderNumber: 1,
  tokenNumber: 1,
  createdAt: NOW - 5 * MIN,
  orderType: 'dine-in',
  status: 'UNPAID',
  kitchenStatus: 'new',
  items: [{ id: 'i1', name: 'Skewers', category: 'grill', quantity: 1 }],
  ...patch,
});

let passed = 0;
const check = (name, fn) => {
  try {
    fn();
    passed += 1;
  } catch (e) {
    console.error(`FAIL  ${name}\n      ${e.message}`);
    process.exitCode = 1;
  }
};

/* ------------------------------ Stage display ------------------------------ */

check('a ticket nobody touched sits in New, not scattered by order number', () => {
  assert.equal(kdsKitchenStatus(order({ kitchenStatus: undefined })), 'new');
  assert.equal(kdsKitchenStatus(order({ kitchenStatus: 'preparing' })), 'preparing');
});

check('cancelled tickets never reach the kitchen', () => {
  assert.equal(orderShowsOnScreen(order({ status: 'CANCELLED' }), cfg(), { tables, slugs: new Set() }), false);
});

check('stages outside the kitchen lifecycle drop off the board', () => {
  for (const stage of ['served', 'closed']) {
    assert.equal(orderShowsOnScreen(order({ kitchenStatus: stage }), cfg(), { tables, slugs: new Set() }), false);
  }
});

check('a hidden stage hides its tickets even when they are on the board', () => {
  const hidden = cfg({ hiddenStatuses: [...DEFAULT_KDS_CONFIG.hiddenStatuses, 'new'] });
  assert.equal(orderShowsOnScreen(order(), hidden, { tables, slugs: new Set() }), false);
});

/* --------------------------------- Floors ---------------------------------- */

check('area resolves through the table display name', () => {
  assert.equal(areaOfOrder(order({ tableNumber: 'Table 2' }), tables), 'Family Area');
  assert.equal(areaOfOrder(order({ tableNumber: 'Table 9' }), tables), null);
});

check('takeaway and delivery have no floor, so no-floor screens still show them', () => {
  const grillOnly = cfg({ areas: ['Main Hall'] });
  for (const type of ['takeaway', 'delivery']) {
    assert.equal(orderShowsOnScreen(order({ orderType: type }), grillOnly, { tables, slugs: new Set() }), true, type);
  }
});

check('a seated ticket only shows on a screen covering its area', () => {
  const main = cfg({ areas: ['Main Hall'] });
  const family = cfg({ areas: ['Family Area'] });
  const seated = order({ tableNumber: 'Table 1' });
  assert.equal(orderShowsOnScreen(seated, main, { tables, slugs: new Set() }), true);
  assert.equal(orderShowsOnScreen(seated, family, { tables, slugs: new Set() }), false);
  // Unassigned tables are not a floor the screen can filter on, so they pass.
  assert.equal(orderShowsOnScreen(order({ tableNumber: 'Unknown' }), family, { tables, slugs: new Set() }), true);
});

/* ---------------------------------- Menu ----------------------------------- */

check('categories resolve to the slugs order lines actually carry', () => {
  const slugs = resolveCategorySlugs(['CAT-1'], categories);
  assert.equal(slugs.has('grill'), true);
  assert.equal(resolveCategorySlugs(['CAT-9'], categories).size, 0);
});

check('an order shows if at least one item is in the assigned menu', () => {
  const slugs = resolveCategorySlugs(['CAT-1'], categories);
  const mixed = order({
    items: [
      { id: 'i1', name: 'Skewers', category: 'grill', quantity: 1 },
      { id: 'i2', name: 'Salad', category: 'cold kitchen', quantity: 1 },
    ],
  });
  assert.equal(orderShowsOnScreen(mixed, cfg({ categoryIds: ['CAT-1'] }), { tables, slugs }), true);
  assert.equal(
    orderShowsOnScreen(order({ items: [{ id: 'i2', name: 'Salad', category: 'cold kitchen', quantity: 1 }] }), cfg({ categoryIds: ['CAT-1'] }), { tables, slugs }),
    false,
  );
  // Only the responsible items are highlighted, the rest stay for context.
  assert.deepEqual([...matchedItemIds(mixed, slugs)], ['i1']);
  // An item with no category can never match a partial menu.
  assert.equal(matchedItemIds(order({ items: [{ id: 'i3', name: 'Mystery' }] }), slugs).size, 0);
});

/* ---------------------------------- Sort ----------------------------------- */

const five = [
  order({ orderNumber: 5, createdAt: NOW - 5 * MIN, kitchenStatus: 'new', kitchenUpdatedAt: NOW - 10 * MIN }),
  order({ orderNumber: 6, createdAt: NOW - 9 * MIN, kitchenStatus: 'new', kitchenUpdatedAt: NOW - 2 * MIN }),
  order({ orderNumber: 7, createdAt: NOW - 2 * MIN, kitchenStatus: 'new' }),
];
const ctx = { now: NOW, tables, slugs: new Set(), slaMinutes };
const nums = (list) => list.map((o) => o.orderNumber);

check('sort by punched time, oldest first, newest on the other end', () => {
  assert.deepEqual(nums(laneOrders(five, 'new', cfg(), ctx)), [6, 5, 7]);
  assert.deepEqual(nums(laneOrders(five, 'new', cfg({ sortDir: 'desc' }), ctx)), [7, 5, 6]);
});

check('sort by last moved uses the stage stamp, not creation time', () => {
  // 5 was moved 10 min ago and 6 only 2 min ago, so the untouched-first order of
  // the `created` test above must flip here. 7 never moved and falls back to its
  // creation time, tying with 6 and losing on the order-number tiebreak.
  assert.deepEqual(nums(laneOrders(five, 'new', cfg({ sortKey: 'updated' }), ctx)), [5, 6, 7]);
});

check('sort by time left puts the closest deadline first', () => {
  const withDelivery = [...five, order({ orderNumber: 8, createdAt: NOW - 12 * MIN, orderType: 'delivery' })];
  // dine-in 5/9/2 min old => 16/11/18 left; delivery 12 min old => 18 left.
  assert.deepEqual(nums(laneOrders(withDelivery, 'new', cfg({ sortKey: 'sla' }), ctx)), [6, 5, 7, 8]);
  assert.equal(remainingMs(five[0], NOW, slaMinutes), 15 * MIN);
});

check('grouping by order type clusters dine-in before takeaway before delivery', () => {
  const mixedOrders = [
    order({ orderNumber: 1, orderType: 'delivery', createdAt: NOW - 1 * MIN }),
    order({ orderNumber: 2, orderType: 'dine-in', createdAt: NOW - 3 * MIN }),
    order({ orderNumber: 3, orderType: 'takeaway', createdAt: NOW - 2 * MIN }),
    order({ orderNumber: 4, orderType: 'dine-in', createdAt: NOW - 4 * MIN }),
  ];
  assert.deepEqual(
    nums(laneOrders(mixedOrders, 'new', cfg({ groupBy: 'orderType' }), ctx)),
    [4, 2, 3, 1],
  );
});

check('a ticket only ever appears in its own lane', () => {
  assert.deepEqual(nums(laneOrders(five, 'preparing', cfg(), ctx)), []);
});

console.log(`${passed} KDS routing checks passed${process.exitCode ? ' (with failures above)' : ''}.`);
