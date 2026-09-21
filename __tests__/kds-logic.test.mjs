/**
 * Self-check for the Kitchen Display rules. Run: `node __tests__/kds-logic.test.mjs`
 *
 * Plain asserts, no runner. It exists because the rules below are the ones where a
 * silent regression costs a restaurant a lost order rather than a broken layout —
 * particularly which station a ticket lands on, and what "the whole ticket is
 * ready" means when two stations are each cooking part of it.
 *
 * Importable directly because `lib/kds-logic.ts` has no React and no runtime
 * dependency on the order store.
 */
import assert from 'node:assert/strict';
import {
  boardGroups,
  isUnrouted,
  nextStage,
  orderShowsOnStation,
  overallStatus,
  portionStatus,
  prevStage,
  sortTickets,
  stationItems,
  stationStatus,
  stationZones,
  urgencyOf,
  zonesOnOrder,
} from '../lib/kds-logic.ts';

const MIN = 60_000;
const NOW = 1_700_000_000_000;
const sla = (t) => ({ 'dine-in': 20, takeaway: 20, delivery: 30 })[t] ?? 20;

const tables = [
  { id: 'TBL-1', name: 'Table 1', seats: 4, area: 'Main Hall', isActive: true, sortOrder: 1 },
  { id: 'TBL-2', name: 'Table 2', seats: 4, area: 'Family Area', isActive: true, sortOrder: 2 },
];

/** 'regular pizza' -> Menu 0, 'appetizer' -> Menu 1, anything else -> unzoned. */
const zoneOf = (c) =>
  ({ 'regular pizza': 'menu0', appetizer: 'menu1' })[c?.toLowerCase?.() ?? ''] ?? 'unzoned';

const order = (patch = {}) => ({
  orderNumber: 1,
  createdAt: NOW - 2 * MIN,
  orderType: 'takeaway',
  status: 'UNPAID',
  kitchenStatus: 'new',
  items: [{ id: 'i1', name: 'Cheese Lover', category: 'regular pizza', quantity: 1 }],
  ...patch,
});

const view = (patch = {}) => ({
  hiddenStatuses: [],
  groupBy: 'status',
  sortKey: 'created',
  sortDir: 'asc',
  ...patch,
});

const PREP = { id: 'ST-PREP', name: 'Prep Line', zones: [], floors: [], system: true };
const GRILL = { id: 'ST-GRILL', name: 'Grill', zones: ['menu0'], floors: [] };
const COLD = { id: 'ST-COLD', name: 'Cold Kitchen', zones: ['menu1'], floors: [] };
const GRILL_HALL = { id: 'ST-GRILL2', name: 'Grill Hall', zones: ['menu0'], floors: ['Main Hall'] };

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

/* ------------------------------- Sequences -------------------------------- */

check('the action is always the next stage, and a recall is one step back', () => {
  assert.equal(nextStage('new'), 'kitchen');
  assert.equal(nextStage('ready'), 'served');
  assert.equal(nextStage('closed'), null);
  assert.equal(prevStage('kitchen'), 'new');
  assert.equal(prevStage('new'), null);
});

/* -------------------------------- Portions -------------------------------- */

check('a ticket with no portions yet reads its single shared stage', () => {
  assert.equal(portionStatus(order({ kitchenStatus: 'preparing' }), 'menu0'), 'preparing');
  assert.equal(portionStatus(order({ kitchenStatus: undefined }), 'menu0'), 'new');
});

check('a ticket is only as done as its slowest zone', () => {
  const split = order({
    items: [
      { id: 'i1', name: 'Cheese Lover', category: 'regular pizza', quantity: 1 },
      { id: 'i2', name: 'Soup', category: 'appetizer', quantity: 1 },
    ],
    kitchenPortions: { menu0: 'ready', menu1: 'preparing' },
  });
  // The grill finishing must not mark the whole ticket ready.
  assert.equal(overallStatus(split, zoneOf), 'preparing');
  assert.equal(
    overallStatus({ ...split, kitchenPortions: { menu0: 'ready', menu1: 'ready' } }, zoneOf),
    'ready',
  );
});

check('a station sees only its own slice of a shared ticket', () => {
  const split = order({
    items: [
      { id: 'i1', name: 'Cheese Lover', category: 'regular pizza', quantity: 1 },
      { id: 'i2', name: 'Soup', category: 'appetizer', quantity: 1 },
    ],
    kitchenPortions: { menu0: 'ready', menu1: 'new' },
  });
  assert.deepEqual(stationZones(split, GRILL, zoneOf), ['menu0']);
  assert.equal(stationStatus(split, GRILL, zoneOf), 'ready');
  assert.equal(stationStatus(split, COLD, zoneOf), 'new');
  // The catch-all owns both, so it sits at the slower of the two.
  assert.equal(stationStatus(split, PREP, zoneOf), 'new');
});

check('out-of-zone items are suppressed, not greyed', () => {
  const split = order({
    items: [
      { id: 'i1', name: 'Cheese Lover', category: 'regular pizza', quantity: 1 },
      { id: 'i2', name: 'Soup', category: 'appetizer', quantity: 1 },
    ],
  });
  assert.deepEqual(stationItems(split, GRILL, zoneOf).map((i) => i.id), ['i1']);
  assert.deepEqual(stationItems(split, COLD, zoneOf).map((i) => i.id), ['i2']);
  assert.equal(stationItems(split, PREP, zoneOf).length, 2);
});

check('an unassigned category is unzoned, never dropped', () => {
  const odd = order({ items: [{ id: 'x', name: 'Mystery', category: 'mystery', quantity: 1 }] });
  assert.deepEqual(zonesOnOrder(odd, zoneOf), ['unzoned']);
  assert.equal(orderShowsOnStation(odd, GRILL, view(), { tables, zoneOf }), false);
  assert.equal(orderShowsOnStation(odd, PREP, view(), { tables, zoneOf }), true);
});

/* -------------------------------- Routing --------------------------------- */

check('cancelled and refunded tickets never reach a board', () => {
  for (const status of ['CANCELLED', 'REFUNDED']) {
    assert.equal(orderShowsOnStation(order({ status }), PREP, view(), { tables, zoneOf }), false, status);
  }
});

check('takeaway and delivery pass a floor filter they have no floor to fail', () => {
  for (const type of ['takeaway', 'delivery']) {
    assert.equal(
      orderShowsOnStation(order({ orderType: type }), GRILL_HALL, view(), { tables, zoneOf }),
      true,
      type,
    );
  }
});

check('a seated ticket only shows where its floor is assigned', () => {
  const seated = order({ orderType: 'dine-in', tableNumber: 'Table 2' });
  assert.equal(orderShowsOnStation(seated, GRILL_HALL, view(), { tables, zoneOf }), false);
  assert.equal(orderShowsOnStation(seated, GRILL, view(), { tables, zoneOf }), true);
  // A table that no longer resolves is "no floor", so it still shows somewhere.
  assert.equal(
    orderShowsOnStation(order({ orderType: 'dine-in', tableNumber: 'Table 99' }), GRILL_HALL, view(), {
      tables,
      zoneOf,
    }),
    true,
  );
});

check('hiding a stage hides its tickets without touching them', () => {
  const hidden = view({ hiddenStatuses: ['new'] });
  assert.equal(orderShowsOnStation(order(), GRILL, hidden, { tables, zoneOf }), false);
  assert.equal(
    orderShowsOnStation(order({ kitchenStatus: 'preparing' }), GRILL, hidden, { tables, zoneOf }),
    true,
  );
});

check('a ticket no real station owns is reported as unrouted', () => {
  const orphan = order({ items: [{ id: 'z', name: 'Mystery', category: 'mystery', quantity: 1 }] });
  assert.equal(isUnrouted(orphan, [PREP, GRILL, COLD], view(), { tables, zoneOf }), true);
  assert.equal(isUnrouted(order(), [PREP, GRILL, COLD], view(), { tables, zoneOf }), false);
});

/* -------------------------------- Urgency --------------------------------- */

check('urgency is graded and freezes once the ticket is ready', () => {
  const at = (minsAgo) => order({ createdAt: NOW - minsAgo * MIN });
  assert.equal(urgencyOf(at(1), 'new', NOW, sla), 'ontime');
  assert.equal(urgencyOf(at(16), 'new', NOW, sla), 'approaching');
  assert.equal(urgencyOf(at(21), 'new', NOW, sla), 'overdue');
  assert.equal(urgencyOf(at(31), 'new', NOW, sla), 'critical');
  // A finished dish waiting for a runner must not keep reddening the wall.
  assert.equal(urgencyOf(at(90), 'ready', NOW, sla), 'ontime');
});

/* --------------------------------- Sort ----------------------------------- */

const five = () => [
  order({ orderNumber: 5, createdAt: NOW - 5 * MIN, kitchenPortions: { menu0: 'new' }, kitchenUpdatedAt: NOW - 10 * MIN }),
  order({ orderNumber: 6, createdAt: NOW - 9 * MIN, kitchenPortions: { menu0: 'new' }, kitchenUpdatedAt: NOW - 2 * MIN }),
  order({ orderNumber: 7, createdAt: NOW - 2 * MIN, kitchenPortions: { menu0: 'new' } }),
];
const nums = (list) => list.map((o) => o.orderNumber);
const sortCtx = { now: NOW, prepBudgetMinutes: sla, stageOf: () => 'new' };

check('sort by punched time, oldest first, reverses cleanly', () => {
  assert.deepEqual(nums(sortTickets(five(), view({ sortKey: 'created' }), sortCtx)), [6, 5, 7]);
  assert.deepEqual(
    nums(sortTickets(five(), view({ sortKey: 'created', sortDir: 'desc' }), sortCtx)),
    [7, 5, 6],
  );
});

check('sort by last moved uses the stage stamp, not creation time', () => {
  // 5 moved 10 min ago and 6 only 2 min ago, so the `created` order must flip.
  assert.deepEqual(nums(sortTickets(five(), view({ sortKey: 'updated' }), sortCtx)), [5, 6, 7]);
});

check('sort by prep time puts the longest-cooking order first', () => {
  const mixed = [
    order({ orderNumber: 1, orderType: 'delivery', kitchenPortions: { menu0: 'new' } }),
    order({ orderNumber: 2, orderType: 'takeaway', kitchenPortions: { menu0: 'new' } }),
  ];
  assert.deepEqual(nums(sortTickets(mixed, view({ sortKey: 'prep' }), sortCtx)), [2, 1]);
});

check('overdue pins to the top of its group regardless of direction', () => {
  const late = order({ orderNumber: 8, createdAt: NOW - 40 * MIN, kitchenPortions: { menu0: 'new' } });
  const rest = five();
  assert.deepEqual(
    nums(sortTickets([...rest, late], view({ sortKey: 'created' }), sortCtx)),
    [8, 6, 5, 7],
  );
  assert.deepEqual(
    nums(sortTickets([...rest, late], view({ sortKey: 'created', sortDir: 'desc' }), sortCtx)),
    [8, 7, 5, 6],
  );
});

check('ties break on ticket number so cards never reshuffle', () => {
  const same = [
    order({ orderNumber: 12, createdAt: NOW - 4 * MIN, kitchenPortions: { menu0: 'new' } }),
    order({ orderNumber: 3, createdAt: NOW - 4 * MIN, kitchenPortions: { menu0: 'new' } }),
  ];
  assert.deepEqual(nums(sortTickets(same, view(), sortCtx)), [3, 12]);
});

/* -------------------------------- Groups ---------------------------------- */

check('grouping clusters without adding or removing a ticket', () => {
  const orders = [
    order({ orderNumber: 1, orderType: 'dine-in', tableNumber: 'Table 1' }),
    order({ orderNumber: 2, orderType: 'takeaway' }),
    order({ orderNumber: 3, orderType: 'dine-in', tableNumber: 'Table 2' }),
  ];
  const laneOf = (groups, stage) => groups.find((g) => g.stage === stage);

  const flat = boardGroups(orders, GRILL, view({ groupBy: 'status' }), {
    now: NOW,
    tables,
    zoneOf,
    prepBudgetMinutes: sla,
  });
  assert.equal(laneOf(flat, 'new').clusters.length, 1);

  const grouped = boardGroups(orders, GRILL, view({ groupBy: 'orderType' }), {
    now: NOW,
    tables,
    zoneOf,
    prepBudgetMinutes: sla,
  });
  const newLane = laneOf(grouped, 'new');
  const total = newLane.clusters.reduce((n, c) => n + c.orders.length, 0);
  assert.equal(total, 3, 'grouping must partition, never drop');
  assert.deepEqual(
    newLane.clusters.map((c) => c.label),
    ['dine-in', 'takeaway'],
  );
});

check('a ticket appears only in the lane its own portion is at', () => {
  const split = order({
    items: [
      { id: 'i1', name: 'Cheese Lover', category: 'regular pizza', quantity: 1 },
      { id: 'i2', name: 'Soup', category: 'appetizer', quantity: 1 },
    ],
    kitchenPortions: { menu0: 'ready', menu1: 'new' },
  });
  const groups = boardGroups([split], GRILL, view(), {
    now: NOW,
    tables,
    zoneOf,
    prepBudgetMinutes: sla,
  });
  const inReady = groups.find((g) => g.stage === 'ready').clusters[0].orders;
  const inNew = groups.find((g) => g.stage === 'new').clusters[0].orders;
  // The grill has finished its slice, so the ticket is off the grill's "new" pile
  // while the cold kitchen still has it there.
  assert.equal(inReady.length, 1);
  assert.equal(inNew.length, 0);
  const coldGroups = boardGroups([split], COLD, view(), {
    now: NOW,
    tables,
    zoneOf,
    prepBudgetMinutes: sla,
  });
  assert.equal(coldGroups.find((g) => g.stage === 'new').clusters[0].orders.length, 1);
});

console.log(`${passed} KDS rule checks passed${process.exitCode ? ' (with failures above)' : ''}.`);
