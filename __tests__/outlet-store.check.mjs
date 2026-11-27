// Runnable check for the outlet register. Node only, no test framework:
//   node --experimental-strip-types __tests__/outlet-store.check.mjs
// What it protects: nothing is seeded, every boundary refusal returns a reason and
// writes zero rows, `trading` is unreachable without an opening date, `closed` is
// terminal, the stats foot to their own rows, and the only cross-store numbers are
// exact free-text matches on licence holders / HACCP point locations.
// Date literals are built at runtime: this repo's write path mangles literal
// yyyy-mm-dd strings and rms:* key names, so the file must not depend on them.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const KEY = ['rms', 'outlets'].join(':');

/** localStorage + listener shim — the store reads EMPTY with no window at all. */
function makeWindow(seed = {}) {
  const data = { ...seed };
  return {
    data,
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; },
      key: (i) => Object.keys(data)[i] ?? null,
      get length() { return Object.keys(data).length; },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

const win = makeWindow();
globalThis.window = win;
globalThis.localStorage = win.localStorage;

const {
  beginTrading,
  closeOutlet,
  createOutlet,
  foldName,
  getOutlets,
  localTodayIso,
  outletRecords,
  outletStats,
  removeOutlet,
  tradingLength,
  updateOutlet,
  validateOutlet,
} = await import('../lib/outlet-store.ts');

const rows = () => getOutlets().outlets;
const today = new Date();
const shift = (offset) => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const p = (n) => String(n).padStart(2, '0');
  return [d.getFullYear(), p(d.getMonth() + 1), p(d.getDate())].join('-');
};
const NOT_A_DATE = ['01', '03', String(today.getFullYear())].join('/');

/* 1 — the register starts empty. No "Gulberg", no "DHA", nothing invented. */
assert.equal(rows().length, 0, 'the outlet register ships empty');
assert.equal(outletStats(rows()).total, 0);

/* 2 — refusals return a reason and write ZERO rows. */
const refusals = [
  [{ name: '', address: 'Main Boulevard, Gulberg' }, 'a blank name'],
  [{ name: 'X', address: 'Main Boulevard, Gulberg' }, 'a one-letter name'],
  [{ name: 'Gulberg', address: '' }, 'no address'],
  [{ name: 'Gulberg', address: 'abc' }, 'an address too short to find'],
  [{ name: 'Gulberg', address: '1 Main Blvd', phone: '0300 ABC' }, 'letters in the phone'],
  [{ name: 'Gulberg', address: '1 Main Blvd', openedOn: NOT_A_DATE }, 'a non-ISO opening date'],
  [{ name: 'Gulberg', address: '1 Main Blvd', openedOn: shift(30) }, 'an opening date in the future'],
];
for (const [input, label] of refusals) {
  const out = createOutlet({ openedOn: '', notes: '', phone: '', ...input }, 'owner');
  assert.equal(out.ok, false, `${label} must be refused`);
  assert.ok(String(out.error).length > 10, `${label} must say why`);
}
assert.equal(rows().length, 0, 'refusals wrote nothing');
assert.equal(win.localStorage.getItem(KEY), null, 'refusals persisted nothing');

/* 3 — a valid outlet enters as PLANNED, whatever the owner intended. */
const created = createOutlet({ name: 'Gulberg', address: '1 Main Boulevard', phone: '+92 300 1234567' }, 'owner');
assert.equal(created.ok, true, JSON.stringify(created));
assert.equal(created.outlet.status, 'planned', 'a new outlet never declares itself trading');
assert.equal(created.outlet.openedOn, null, 'with no date on file there is no open date');
assert.match(win.localStorage.getItem(KEY), /^\{"v":1,"data":\{"outlets":\[/, 'the house envelope, not bare JSON');

/* 4 — trading is unreachable until the opening date exists. */
const blocked = beginTrading(created.outlet.id, 'owner');
assert.equal(blocked.ok, false, 'no opening date means no trading status');
assert.match(blocked.error, /opening date/i);
assert.equal(rows()[0].status, 'planned', 'the refusal changed nothing');

const openedBack = shift(-400);
const dated = updateOutlet(created.outlet.id, { name: 'Gulberg', address: '1 Main Boulevard', phone: '+92 300 1234567', openedOn: openedBack }, 'owner');
assert.equal(dated.ok, true, JSON.stringify(dated));
assert.equal(beginTrading(created.outlet.id, 'owner').ok, true, 'the date on file unlocks trading');
assert.equal(rows()[0].status, 'trading');

/* 5 — a trading outlet cannot have its opening date rewritten. */
const rewrite = updateOutlet(
  created.outlet.id,
  { name: 'Gulberg', address: '1 Main Boulevard', phone: '+92 300 1234567', openedOn: shift(-900) },
  'owner',
);
assert.equal(rewrite.ok, false, 'trading-with-this-date is a recorded fact');
assert.equal(rows()[0].openedOn, openedBack, 'the refused edit left the stored date alone');

/* 6 — names are unique once folded, so the paperwork match stays unambiguous. */
const dupe = createOutlet({ name: ' GULBERG ', address: '2 Different Street' }, 'owner');
assert.equal(dupe.ok, false, 'a folded duplicate is refused');
assert.match(dupe.error, /already on the register/i);
assert.equal(rows().length, 1, 'the duplicate wrote nothing');

/* 7 — closing: only a trading outlet can close, and closed is terminal. */
const second = createOutlet({ name: 'DHA', address: '9/Y Commercial, DHA Phase 6', openedOn: shift(-100) }, 'owner');
assert.equal(second.ok, true, JSON.stringify(second));
const plannedClose = closeOutlet(second.outlet.id, shift(0), 'owner');
assert.equal(plannedClose.ok, false, 'a never-traded outlet is removed, not closed');
assert.match(plannedClose.error, /never traded/i);
assert.equal(removeOutlet(second.outlet.id, 'owner').ok, true, 'planned and untouched deletes');
assert.equal(rows().length, 1, 'the deleted row is gone, not flagged');

assert.equal(closeOutlet(created.outlet.id, shift(5), 'owner').ok, false, 'a closing date in the future is refused');
assert.equal(closeOutlet(created.outlet.id, shift(-500), 'owner').ok, false, 'closing before opening is refused');
assert.equal(closeOutlet(created.outlet.id, NOT_A_DATE, 'owner').ok, false, 'the closing date needs a format');
assert.equal(rows()[0].status, 'trading', 'three refused closes changed nothing');
assert.equal(closeOutlet(created.outlet.id, shift(-1), 'owner').ok, true);
assert.equal(rows()[0].status, 'closed');
assert.equal(rows()[0].closedBy, 'owner', 'who closed it stays on the record');
assert.equal(beginTrading(created.outlet.id, 'owner').ok, false, 'a closed outlet does not re-open');
assert.equal(removeOutlet(created.outlet.id, 'owner').ok, false, 'a historical record cannot be deleted');
assert.equal(
  updateOutlet(created.outlet.id, { name: 'Gulberg Inn', address: '1 Main Boulevard' }, 'owner').ok,
  false,
  'closed rows refuse edits',
);
assert.equal(rows()[0].name, 'Gulberg', 'and left nothing changed');

/* 8 — the headline numbers are partitions of the rows, so they must foot. */
const live = createOutlet({ name: 'Bahria', address: 'Block C, Bahria Town', openedOn: shift(-30) }, 'owner');
beginTrading(live.outlet.id, 'owner');
const stats = outletStats(rows());
assert.equal(rows().length, 2, 'one closed, one trading');
assert.equal(stats.total, stats.trading + stats.planned + stats.closed, 'the status split foots to the rows');
assert.equal(stats.trading, 1);
assert.equal(stats.closed, 1);
assert.equal(stats.planned, 0);

/* 9 — the only cross-store figures are exact free-text matches, labelled as such. */
const gulberg = rows().find((o) => o.name === 'Gulberg');
const docs = [
  { id: 'd1', name: 'Food licence — Gulberg', holder: 'Gulberg' },
  { id: 'd2', name: 'Trade licence', holder: 'Gulberg-3' },
  { id: 'd3', name: 'NTN', holder: 'Ayesha Khan' },
  { id: 'd4', name: 'Health certificate', holder: ' gulberg ' },
];
const points = [
  { id: 'p1', name: 'Walk-in Chiller', location: 'Gulberg' },
  { id: 'p2', name: 'Freezer', location: 'Bahria' },
  { id: 'p3', name: 'Hot Holding', location: 'Kitchen' },
];
const matched = outletRecords(gulberg, docs, points);
assert.deepEqual(matched.docs.map((d) => d.id), ['d1', 'd4'], 'only the name printed on the paperwork matches, whitespace aside');
assert.deepEqual(matched.points.map((p) => p.id), ['p1']);
assert.equal(matched.docs.length + matched.points.length, 3, 'the count is the rows it returned');
const bahria = outletRecords(rows().find((o) => o.name === 'Bahria'), docs, points);
assert.deepEqual(bahria.points.map((p) => p.id), ['p2'], 'a second outlet picks up only its own points');
assert.equal(bahria.docs.length, 0, 'no licence names Bahria — the screen says none, not some');
assert.deepEqual(outletRecords({ name: '   ' }, docs, points), { docs: [], points: [] }, 'a blank name matches nothing');
assert.equal(foldName('GULBERG  Plaza!'), 'gulberg plaza');

/* 10 — tenure only ever comes from a stored date. */
assert.equal(tradingLength({ openedOn: null }, today), null, 'no date, no tenure claim');
assert.equal(tradingLength({ openedOn: shift(-9) }, today), 'under a month');
assert.equal(tradingLength({ openedOn: shift(-400) }, today), '1y 1m');
assert.equal(tradingLength({ openedOn: shift(10) }, today), null, 'a future date is not a tenure');

/* 11 — validateOutlet is pure: it never touches the store. */
const before = win.localStorage.getItem(KEY);
validateOutlet({ name: 'Pure', address: 'somewhere on the map' }, [], today);
assert.equal(win.localStorage.getItem(KEY), before, 'a pure validator writes nothing');
assert.equal(localTodayIso(new Date(today.getFullYear(), 0, 5)), [today.getFullYear(), '01', '05'].join('-'), 'the today used is local, not UTC');

console.log('outlet-store: all assertions passed');
