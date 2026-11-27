// Runnable check for the HACCP control-point banding and the deviation trail.
//   node --experimental-strip-types __tests__/haccp-store.check.mjs
// `isDeviation` decides what the board paints red and what an EHO sees as a
// non-conformance. A drifted boundary does not throw — it quietly reclassifies
// real readings, so the band edges are asserted as data, not as code paths.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  isDeviation,
  inBandLabel,
  isOverdue,
  latestByPoint,
  withinWindow,
  logReading,
  setCorrectiveAction,
  getHaccp,
} = await import('../lib/haccp-store.ts');

const cold = { id: 'c', name: 'Chiller', location: 'K', kind: 'cold', unit: '°C', min: 0, max: 5, checkEveryHours: 4, active: true };
const freezer = { id: 'f', name: 'Freezer', location: 'K', kind: 'freezer', unit: '°C', min: null, max: -18, checkEveryHours: 12, active: true };
const hot = { id: 'h', name: 'Hot counter', location: 'K', kind: 'hot-holding', unit: '°C', min: 63, max: null, checkEveryHours: 2, active: true };

// Both bounds: the edges are inside, just outside is not.
assert.equal(isDeviation(cold, 0), false, 'the cold floor is inclusive');
assert.equal(isDeviation(cold, 5), false, 'the cold ceiling is inclusive');
assert.equal(isDeviation(cold, -0.1), true, 'a frosty chiller is a deviation');
assert.equal(isDeviation(cold, 5.1), true, 'one tenth into the danger zone is a deviation');

// One-sided bounds must not fall through to "always fine".
assert.equal(isDeviation(freezer, -18), false, 'at the freezer ceiling is compliant');
assert.equal(isDeviation(freezer, -17.9), true, 'a thawing freezer is a deviation');
assert.equal(isDeviation(freezer, -30), false, 'colder than asked for is not a deviation');
assert.equal(isDeviation(hot, 63), false, 'at the hot floor is compliant');
assert.equal(isDeviation(hot, 62.9), true, 'a cooling hot counter is a deviation');

// The band is what the operator reads on the board.
assert.equal(inBandLabel(cold), '0 to 5°C');
assert.equal(inBandLabel(freezer), '≤ -18°C');
assert.equal(inBandLabel(hot), '≥ 63°C');

// Overdue: no reading ever taken is the worst case, not a silent pass.
const NOW = Date.parse('2026-11-15T12:00:00Z');
const r = (pointId, minsAgo) => ({ id: `${pointId}-${minsAgo}`, pointId, tempC: 4, loggedAt: NOW - minsAgo * 60_000, byStaffId: 's', deviation: false, correctiveAction: null });
assert.equal(isOverdue(cold, undefined, NOW), true, 'a point never checked is overdue');
assert.equal(isOverdue(cold, r('c', 3 * 60), NOW), false, 'inside the 4h interval is on time');
assert.equal(isOverdue(cold, r('c', 5 * 60), NOW), true, 'past the 4h interval is overdue');
assert.equal(isOverdue({ ...cold, active: false }, undefined, NOW), false, 'a retired point is never overdue');

// latestByPoint relies on newest-first storage; it must not pick a stale row.
const newestFirst = [r('c', 10), r('c', 600), r('h', 20)];
const latest = latestByPoint(newestFirst);
assert.equal(latest.get('c').loggedAt, NOW - 10 * 60_000, 'the newest reading per point wins');
assert.equal(latest.size, 2, 'one entry per point, not one per reading');

assert.equal(withinWindow(newestFirst, 4, NOW).length, 2, 'a 10h-old reading leaves the 4h window');
assert.equal(withinWindow(newestFirst, 24, NOW).length, 3, 'a 24h window keeps the whole trail');

// A probe only reads -40..120°C; a fat-fingered log must not corrupt the trail.
assert.equal(logReading({ pointId: 'ccp-chiller-1', tempC: 500, byStaffId: 's' }).ok, false, 'an impossible reading is refused');
assert.equal(logReading({ pointId: 'nope', tempC: 4, byStaffId: 's' }).ok, false, 'an unknown point is refused');

// Deviation is derived by the store, never handed in by the caller.
const coldLog = logReading({ pointId: 'ccp-chiller-1', tempC: 9, byStaffId: 's' });
assert.equal(coldLog.ok, true);
assert.equal(coldLog.deviation, true, '9°C against a 0-5°C chiller is a deviation');
const head = getHaccp().readings[0];
assert.equal(head.deviation, true, 'the stored row carries the derived flag');
assert.equal(head.correctiveAction, null, 'a fresh deviation is open');

// Closing out is what turns a deviation into a documented corrective action.
assert.equal(setCorrectiveAction(head.id, ''), false, 'an empty action does not close it');
assert.equal(setCorrectiveAction(head.id, 'Discarded stock, engineer called'), true);
assert.equal(getHaccp().readings[0].correctiveAction, 'Discarded stock, engineer called', 'the action persists');

// An in-band reading is never marked as a deviation.
assert.equal(logReading({ pointId: 'ccp-chiller-1', tempC: 3, byStaffId: 's' }).deviation, false, '3°C is inside the band');

console.log('haccp-store: all assertions passed');
