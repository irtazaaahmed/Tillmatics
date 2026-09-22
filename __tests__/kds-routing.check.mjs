// Runnable check for KDS column routing.
//   node __tests__/kds-routing.check.mjs
// Plain asserts, no framework. Node strips the types from the imported .ts file.

import assert from 'node:assert/strict';
import {
  DEFAULT_COLUMNS,
  columnOf,
  nextColumn,
  bumpTarget,
  visibleCategories,
  claimedElsewhere,
} from '../lib/kds-routing.ts';

const label = (c) => c?.label;

// Every lifecycle stage has a home in the default layout, and exactly one.
for (const stage of ['new', 'kitchen', 'preparing', 'ready', 'served', 'closed']) {
  const matches = DEFAULT_COLUMNS.filter((c) => c.statuses.includes(stage));
  assert.equal(matches.length, 1, `${stage} lands in exactly one column`);
}
assert.equal(label(columnOf(DEFAULT_COLUMNS, 'new')), 'New Order');
assert.equal(label(columnOf(DEFAULT_COLUMNS, 'preparing')), 'Cooking');
assert.equal(label(columnOf(DEFAULT_COLUMNS, 'served')), 'Completed');

// Bumping walks the columns and stops at the last one.
assert.equal(label(nextColumn(DEFAULT_COLUMNS, 'new')), 'Cooking');
assert.equal(label(nextColumn(DEFAULT_COLUMNS, 'kitchen')), 'Ready for Pickup');
assert.equal(label(nextColumn(DEFAULT_COLUMNS, 'ready')), 'Completed');
assert.equal(nextColumn(DEFAULT_COLUMNS, 'served'), undefined, 'Completed is terminal');
assert.equal(bumpTarget(DEFAULT_COLUMNS, 'new'), 'kitchen', 'a bump takes the next column\'s first stage');

// A station that collapsed the pipeline into three renamed columns still routes.
const grill = [
  { id: 'a', label: 'Fire', statuses: ['new', 'kitchen'] },
  { id: 'b', label: 'On the pass', statuses: ['preparing', 'ready'] },
  { id: 'c', label: 'Gone', statuses: ['served', 'closed'] },
];
assert.equal(label(columnOf(grill, 'kitchen')), 'Fire');
assert.equal(label(columnOf(grill, 'ready')), 'On the pass');
assert.equal(label(nextColumn(grill, 'new')), 'On the pass', 'bumping a collapsed column skips to the next');
assert.equal(label(nextColumn(grill, 'preparing')), 'Gone');

// A stage the owner deleted from the layout restarts rather than disappearing.
const stripped = [{ id: 'only', label: 'Everything', statuses: ['new'] }];
assert.equal(columnOf(stripped, 'ready'), undefined);
assert.equal(label(nextColumn(stripped, 'ready')), 'Everything');
assert.equal(nextColumn([], 'new'), undefined, 'no columns at all yields no target');

// ---- one category, one board -------------------------------------------------
const UNIVERSE = ['Starters', 'Grill', 'Fry', 'Dessert'];
const joint = { id: 'joint', categories: [], expo: true };
const m0 = { id: 'm0', categories: [] };
const m1 = { id: 'm1', categories: ['Grill'] };
const m2 = { id: 'm2', categories: [], menus: [{ categories: ['Dessert'] }] };
const all = [joint, m0, m1, m2];

assert.deepEqual(claimedElsewhere('m0', all), new Set(['Grill', 'Dessert']), 'm0 sees what others took');
assert.deepEqual(visibleCategories(m0, all, UNIVERSE), ['Starters', 'Fry'], 'unclaimed leftovers only');
assert.deepEqual(visibleCategories(m1, all, UNIVERSE), ['Grill'], 'a claimed category stays put');
// A board's own menu claims never hide anything from itself — only the OTHER
// boards lose the category. In full-menu mode m2 still sees Dessert; in partial
// mode the pane draws straight from menu.categories.
assert.deepEqual(visibleCategories(m2, all, UNIVERSE), ['Starters', 'Fry', 'Dessert'], 'own claims stay visible');
assert.deepEqual([...claimedElsewhere('m0', all)].sort(), ['Dessert', 'Grill'], 'both claims seen from m0');
assert.deepEqual(visibleCategories(joint, all, UNIVERSE), UNIVERSE, 'the joint view sees everything');

// Releasing a claim hands it straight back to the leftover board.
const released = all.map((s) => (s.id === 'm1' ? { ...s, categories: [] } : s));
assert.ok(visibleCategories(released[1], released, UNIVERSE).includes('Starters'), 'm1 falls back to leftovers');
assert.ok(visibleCategories(released[1], released, UNIVERSE).includes('Grill'), 'Grill is unclaimed again');
assert.ok(visibleCategories(m0, released, UNIVERSE).includes('Grill'), 'and flows back to the leftover board');

console.log('kds-routing: all checks passed');
