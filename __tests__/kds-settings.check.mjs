// Runnable check for the KDS settings store. Node only, no test framework:
//   node --experimental-strip-types __tests__/kds-settings.check.mjs
// Fails if a saved blob stops merging, or if the drawer's Sorting stops ordering.
import assert from 'node:assert/strict';
import {
  BOARD_WINDOW_MS,
  isLate,
  KDS_GROUP_LABELS,
  KDS_SETTINGS_DEFAULT,
  KDS_SORT_LABELS,
  KDS_UNASSIGNED_ID,
  kdsOrderComparator,
  lineInScope,
  lastTouchedAt,
  menuLineCount,
  parseKdsSettings,
  parseStationId,
  scopeTicket,
  seatInScope,
  stageEnteredAt,
  ticketShowsOnMenu,
  typeInScope,
  unclaimedLines,
} from '../lib/kds-settings.ts';

let ran = 0;
const test = (name, fn) => {
  fn();
  ran += 1;
  console.log(`  ok  ${name}`);
};

test('no blob, junk blob and an array blob all fall back to the defaults', () => {
  assert.deepEqual(parseKdsSettings(null), KDS_SETTINGS_DEFAULT);
  assert.deepEqual(parseKdsSettings('not json'), KDS_SETTINGS_DEFAULT);
  assert.deepEqual(parseKdsSettings('[]'), KDS_SETTINGS_DEFAULT);
  assert.deepEqual(parseKdsSettings('null'), KDS_SETTINGS_DEFAULT);
});

test('a partial blob keeps the missing keys at their defaults', () => {
  const parsed = parseKdsSettings(JSON.stringify({ hideThumbnails: true, sortBy: 'total' }));
  assert.equal(parsed.hideThumbnails, true);
  assert.equal(parsed.sortBy, 'total');
  assert.equal(parsed.separateScrolling, KDS_SETTINGS_DEFAULT.separateScrolling);
  // A stale `verticalView: true` from an old blob must not come back and stack the
  // Full Menu board — that default was the bug, and the parse is what retires it.
  const stale = parseKdsSettings(JSON.stringify({ verticalView: true, sortBy: 'total' }));
  assert.equal('verticalView' in stale, false);
});

test('every sort key the comparator handles has a drawer label', () => {
  assert.deepEqual(Object.keys(KDS_SORT_LABELS).sort(), [
    'createdAt',
    'expectedReadyAt',
    'itemCount',
    'kitchenStatusChangedAt',
    'tokenNumber',
    'total',
  ]);
});

test('Group By offers exactly the three real clusterings, flat by default', () => {
  assert.equal(KDS_SETTINGS_DEFAULT.groupBy, 'none');
  assert.deepEqual(Object.keys(KDS_GROUP_LABELS), ['none', 'order-type', 'payment-status']);
  assert.equal(parseKdsSettings(JSON.stringify({ groupBy: 'order-type' })).groupBy, 'order-type');
});

const o = (over) => ({
  createdAt: 0,
  total: 0,
  tokenNumber: 0,
  items: [],
  orderType: 'dine-in',
  ...over,
});

const orders = [
  o({ tokenNumber: 3, createdAt: 300, total: 90, items: [1, 2] }),
  o({ tokenNumber: 1, createdAt: 100, total: 50, items: [1, 2, 3, 4] }),
  o({ tokenNumber: 2, createdAt: 200, total: 70, items: [1] }),
];

const sorted = (key, dir) =>
  [...orders].sort(kdsOrderComparator(key, dir)).map((x) => x.tokenNumber);

test('createdAt is the oldest-first default and flips on desc', () => {
  assert.deepEqual(sorted('createdAt', 'asc'), [1, 2, 3]);
  assert.deepEqual(sorted('createdAt', 'desc'), [3, 2, 1]);
});

test('the other three keys sort on their own field', () => {
  assert.deepEqual(sorted('total', 'asc'), [1, 2, 3]);
  assert.deepEqual(sorted('total', 'desc'), [3, 2, 1]);
  assert.deepEqual(sorted('tokenNumber', 'desc'), [3, 2, 1]);
  assert.deepEqual(sorted('itemCount', 'asc'), [2, 3, 1]); // 1 line, then 2, then 4
  assert.deepEqual(sorted('itemCount', 'desc'), [1, 3, 2]);
});

/* ------------------------- stage clock & expected ready ------------------------ */

test('a ticket that never moved stage has been there since it was created', () => {
  assert.equal(stageEnteredAt({ createdAt: 500 }), 500);
  assert.equal(stageEnteredAt({ createdAt: 500, kitchenStatusChangedAt: 900 }), 900);
});

test('the stage clock sorts on the move, not on the punch', () => {
  const moved = [
    o({ tokenNumber: 1, createdAt: 100, kitchenStatusChangedAt: 900 }),
    o({ tokenNumber: 2, createdAt: 200, kitchenStatusChangedAt: 300 }),
    o({ tokenNumber: 3, createdAt: 400 }), // never moved → ranks at its own creation
  ];
  const byStage = [...moved].sort(kdsOrderComparator('kitchenStatusChangedAt', 'asc'));
  assert.deepEqual(byStage.map((x) => x.tokenNumber), [2, 3, 1]);
  // The same list by creation time is a different order, so the key is doing real work.
  assert.deepEqual(
    [...moved].sort(kdsOrderComparator('createdAt', 'asc')).map((x) => x.tokenNumber),
    [1, 2, 3],
  );
});

test('expected ready is creation plus that order type’s own SLA', () => {
  const MIN = 60_000;
  const slaOf = (t) => (t === 'delivery' ? 30 * MIN : 20 * MIN);
  const mix = [
    o({ tokenNumber: 1, createdAt: 0, orderType: 'delivery' }), // due at 30m
    o({ tokenNumber: 2, createdAt: 5 * MIN, orderType: 'dine-in' }), // due at 25m
  ];
  // The delivery was punched first but is due last — the two keys must disagree.
  assert.deepEqual(
    [...mix].sort(kdsOrderComparator('createdAt', 'asc')).map((x) => x.tokenNumber),
    [1, 2],
  );
  assert.deepEqual(
    [...mix].sort(kdsOrderComparator('expectedReadyAt', 'asc', slaOf)).map((x) => x.tokenNumber),
    [2, 1],
  );
  // Without a supplied SLA the key degrades to creation time rather than NaN-ing.
  assert.deepEqual(
    [...mix].sort(kdsOrderComparator('expectedReadyAt', 'asc')).map((x) => x.tokenNumber),
    [1, 2],
  );
});

/* ------------------------------ partial menus ----------------------------- */

const grill = { id: 'm1', name: 'Grill', categories: ['regular pizza', 'special pizza'], tables: [], areas: [] };
const fry = { id: 'm2', name: 'Fry', categories: ['burger', 'fries'], tables: [], areas: [] };

test('a line is in scope on its category, and an uncategorised line is in every menu', () => {
  assert.equal(lineInScope({ category: 'burger' }, fry), true);
  assert.equal(lineInScope({ category: 'burger' }, grill), false);
  assert.equal(lineInScope({ category: 'deals' }, fry), false);
  assert.equal(lineInScope({}, fry), true);
  assert.equal(lineInScope({ category: '' }, fry), true);
  assert.equal(lineInScope({ category: 'anything' }, null), true); // Full Menu
});

test('scopeTicket keeps ticket order and empties when the menu owns no line', () => {
  const ticket = {
    lines: [{ category: 'burger' }, { category: 'platter' }, { category: 'fries' }, {}],
  };
  assert.deepEqual(scopeTicket(ticket, fry), [0, 2, 3]);
  assert.deepEqual(scopeTicket(ticket, grill), [3]);
  assert.deepEqual(scopeTicket(ticket, null), [0, 1, 2, 3]);
});

test('unclaimedLines only counts while at least one menu exists', () => {
  const board = [{ lines: [{ category: 'burger' }, { category: 'shawarma' }, {}] }];
  assert.deepEqual(unclaimedLines(board, []), { count: 0, categories: [] });
  assert.deepEqual(unclaimedLines(board, [fry]), { count: 1, categories: ['shawarma'] });
  assert.deepEqual(unclaimedLines(board, [fry, grill]), { count: 1, categories: ['shawarma'] });
  assert.deepEqual(unclaimedLines(board, [fry, { id: 'x', name: 'Wrap', categories: ['shawarma'] }]), {
    count: 0,
    categories: [],
  });
});

test('a corrupted menus value falls back to no menus rather than crashing the board', () => {
  assert.deepEqual(parseKdsSettings(JSON.stringify({ menus: 'not-an-array' })).menus, []);
  assert.equal(parseKdsSettings(JSON.stringify({ menus: [grill] })).menus.length, 1);
});

/* ------------------------- floors / tables scope -------------------------- */

const AREA = { 'Table 1': 'Main Hall', 'Table 9': 'Family Area' };
const areaOf = (t) => AREA[t] ?? '';
const hall = { id: 'm3', name: 'Hall', categories: ['burger'], tables: [], areas: ['Main Hall'] };
const seated = { id: 'm4', name: 'T9', categories: ['burger'], tables: ['Table 9'], areas: [] };

test('only dine-in tickets are seat-filtered, and an empty selection is every seat', () => {
  assert.equal(seatInScope({ orderType: 'dine-in', tableNumber: 'Table 1' }, null, areaOf), true);
  assert.equal(seatInScope({ orderType: 'dine-in', tableNumber: 'Table 1' }, fry, areaOf), true);
  assert.equal(seatInScope({ orderType: 'takeaway' }, hall, areaOf), true, 'pickups must not vanish');
  assert.equal(seatInScope({ orderType: 'delivery', address: 'x' }, hall, areaOf), true);
  assert.equal(seatInScope({ orderType: 'dine-in' }, hall, areaOf), true, 'unattributable seat shows');
});

test('a table menu matches its table, an area menu matches the whole section', () => {
  assert.equal(seatInScope({ orderType: 'dine-in', tableNumber: 'Table 9' }, seated, areaOf), true);
  assert.equal(seatInScope({ orderType: 'dine-in', tableNumber: 'Table 1' }, seated, areaOf), false);
  assert.equal(seatInScope({ orderType: 'dine-in', tableNumber: 'Table 1' }, hall, areaOf), true);
  assert.equal(seatInScope({ orderType: 'dine-in', tableNumber: 'Table 9' }, hall, areaOf), false);
});

test('a ticket needs both the seat and a line the menu owns', () => {
  const inHall = { orderType: 'dine-in', tableNumber: 'Table 1', lines: [{ category: 'burger' }] };
  assert.equal(ticketShowsOnMenu(inHall, hall, areaOf), true);
  assert.equal(ticketShowsOnMenu({ ...inHall, tableNumber: 'Table 9' }, hall, areaOf), false, 'wrong seat');
  assert.equal(
    ticketShowsOnMenu({ orderType: 'dine-in', tableNumber: 'Table 1', lines: [{ category: 'fries' }] }, hall, areaOf),
    false,
    'right seat, no owned line',
  );
});

test('menuLineCount adds up only the lines a menu owns', () => {
  const board = [
    { lines: [{ category: 'burger' }, { category: 'fries' }] },
    { lines: [{ category: 'shawarma' }] },
    { lines: [] },
  ];
  assert.equal(menuLineCount(board, fry), 2);
  assert.equal(menuLineCount(board, grill), 0);
  assert.equal(menuLineCount(board, null), 3, 'Full Menu counts every line');
});

/* --------------------------------- late ---------------------------------- */

const MIN = 60_000;

test('the late rule is off at zero and reads the threshold in minutes', () => {
  assert.equal(isLate(0, 24 * 60 * MIN, 0), false);
  assert.equal(isLate(0, 14 * MIN + 59_000, 15), false);
  assert.equal(isLate(0, 16 * MIN, 15), true);
  assert.equal(isLate(0, 10 * MIN, 45), false);
});

/* ------------------------------ blob hygiene ----------------------------- */

test('a menu saved before tables/areas existed is normalised and stays usable', () => {
  const legacy = parseKdsSettings(JSON.stringify({ menus: [{ id: 'm9', name: 'Old', categories: ['burger'] }] }));
  assert.deepEqual(legacy.menus[0].tables, []);
  assert.deepEqual(legacy.menus[0].areas, []);
  assert.equal(seatInScope({ orderType: 'dine-in', tableNumber: 'Table 1' }, legacy.menus[0], areaOf), true);
});

test('a key the app no longer has cannot linger in the blob', () => {
  const parsed = parseKdsSettings(JSON.stringify({ priority: true, sortBy: 'total' }));
  assert.equal('priority' in parsed, false);
  assert.equal(parsed.sortBy, 'total');
  assert.equal(parsed.lateMinutes, 0, 'a missing number falls back rather than staying undefined');
  assert.equal(parseKdsSettings(JSON.stringify({ lateMinutes: -5 })).lateMinutes, 0);
  assert.equal(parseKdsSettings(JSON.stringify({ lateMinutes: 'lots' })).lateMinutes, 0);
});

test('the retired view/activeMenuId pair cannot resurrect themselves from an old blob', () => {
  const parsed = parseKdsSettings(
    JSON.stringify({ view: 'split', activeMenuId: 'm1', menus: [grill] }),
  );
  assert.equal('view' in parsed, false);
  assert.equal('activeMenuId' in parsed, false);
  // A station that was split falls back to the Full Menu, which shows everything, so
  // nothing goes uncooked; the menus themselves survive to be re-picked.
  assert.equal(parsed.menuType, 'full');
  assert.equal(parsed.menus.length, 1);
});

test('the default is one board of every category', () => {
  assert.equal(KDS_SETTINGS_DEFAULT.menuType, 'full');
  assert.deepEqual(KDS_SETTINGS_DEFAULT.menus, []);
});

/* ------------------------------ order types ------------------------------- */

test('an empty type selection is All, and ticking narrows to those types only', () => {
  assert.equal(typeInScope('dine-in', []), true);
  assert.equal(typeInScope('delivery', []), true);
  assert.equal(typeInScope('dine-in', ['dine-in']), true);
  assert.equal(typeInScope('takeaway', ['dine-in']), false);
  assert.equal(typeInScope('takeaway', ['dine-in', 'takeaway']), true);
});

test('typeFilters keeps only the three real types, so a stale "all" cannot blank the board', () => {
  assert.deepEqual(
    parseKdsSettings(JSON.stringify({ typeFilters: ['dine-in', 'takeaway'] })).typeFilters,
    ['dine-in', 'takeaway'],
  );
  assert.deepEqual(
    parseKdsSettings(JSON.stringify({ typeFilters: ['all', 'delivery', 'bogus', 7] })).typeFilters,
    ['delivery'],
  );
  assert.deepEqual(parseKdsSettings(JSON.stringify({ typeFilters: 'dine-in' })).typeFilters, []);
  assert.equal('typeFilter' in parseKdsSettings(JSON.stringify({ typeFilter: 'dine-in' })), false);
});

test('the board window drops a ticket nobody closed but keeps one that just moved', () => {
  const NOW = 1_790_000_000_000;
  const HR = 3_600_000;
  const cutoff = NOW - BOARD_WINDOW_MS;

  // The shape of the two cards that would not leave: punched three weeks ago, then
  // auto-served by the over-time watcher 20 minutes later.
  const staleServed = {
    createdAt: NOW - 21 * 24 * HR,
    kitchenStatusChangedAt: NOW - 21 * 24 * HR + 20 * 60_000,
    completedAt: NOW - 21 * 24 * HR + 20 * 60_000,
  };
  assert.equal(lastTouchedAt(staleServed) > cutoff, false, 'a 3-week-old ticket is off the board');

  assert.equal(lastTouchedAt({ createdAt: NOW - 2 * HR }) > cutoff, true, 'this morning is on it');

  // The case a "created today" rule would get wrong: parked for a week, then advanced
  // two minutes ago. Movement, not birth, is what keeps a ticket live.
  const revived = { createdAt: NOW - 7 * 24 * HR, kitchenStatusChangedAt: NOW - 2 * 60_000 };
  assert.equal(lastTouchedAt(revived) > cutoff, true, 'a ticket that just moved stays on the board');

  const servedLate = {
    createdAt: NOW - 24 * HR,
    kitchenStatusChangedAt: NOW - 24 * HR,
    completedAt: NOW - 30 * 60_000,
  };
  assert.equal(lastTouchedAt(servedLate) > cutoff, true, 'a completion counts as movement');

  // Boundary: the cutoff itself is out, one millisecond inside is in.
  assert.equal(lastTouchedAt({ createdAt: cutoff }) > cutoff, false);
  assert.equal(lastTouchedAt({ createdAt: cutoff + 1 }) > cutoff, true);
});

test('a screen pin resolves against the live menus and never blanks the board', () => {
  const menus = [{ id: 'm1', name: 'Grill', categories: ['burger'], tables: [], areas: [] }];
  assert.equal(parseStationId(null, menus), null, 'nothing stored is every station');
  assert.equal(parseStationId(JSON.stringify('m1'), menus), 'm1', 'a live station pins');
  assert.equal(
    parseStationId(JSON.stringify(KDS_UNASSIGNED_ID), menus),
    KDS_UNASSIGNED_ID,
    'the leftover pane can be pinned too',
  );
  // The two failure modes that would silence a kitchen both read back as "all".
  assert.equal(parseStationId(JSON.stringify('gone'), menus), null, 'a deleted station falls back to all');
  assert.equal(parseStationId('not json', menus), null, 'a corrupt blob cannot blank a kitchen');
  assert.equal(parseStationId(JSON.stringify(['m1']), menus), null, 'an array is not a pin');
});

console.log(`\n${ran} KDS settings checks passed`);
