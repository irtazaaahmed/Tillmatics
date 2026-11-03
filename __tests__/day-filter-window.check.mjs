// Runnable check for the day WINDOW the admin list tabs filter their real rows by.
//   node --experimental-strip-types __tests__/day-filter-window.check.mjs
//
// The header's Period ladder is made of NON-OVERLAPPING buckets: `Last 7 Days`
// covers days 7..3 ago, because days 0..2 are already `Today`, `Yesterday` and the
// rolling bucket. That is right for comparing periods and wrong for a record list —
// taken literally it hides today's rows the moment anything wider than `Today` is
// picked. These asserts pin the list-side window instead: a range option runs
// THROUGH today, a single-day option stays on its own day, and the deepest bucket
// stops bounding (a list of rows that still exist must never read as empty).
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const DAY = 86_400_000;
const now = new Date();

function makeWindow(seed = {}) {
  const data = { ...seed };
  return {
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shifted = (days) => {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  return d;
};

const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999);

// One order, 100 days back → the system sits at day 101, i.e. the ladder is at its
// final six options, so every id asserted below actually exists. The legacy-seed
// purge flag is pre-set so hydration cannot rewrite the fixture.
const oldest = shifted(-100); oldest.setHours(9, 0, 0, 0);
globalThis.window = makeWindow({
  'pos:orders': JSON.stringify([
    { id: 'order_check_1', createdAt: oldest.getTime(), timestamp: oldest.toLocaleString(), orderNumber: 1, total: 100 },
  ]),
  'pos:orders-purged-legacy-seed-v1': 'done',
});
globalThis.localStorage = globalThis.window.localStorage;

const {
  RANGES, getRangeWindow, getCumulativeWindow, isDeepestRangeId,
  getListWindow, getListDayWindow, isDayInListWindow, isDayOnOrAfterListStart,
} = await import('../lib/dashboard-filters.ts');
const { getOldestOrderAge } = await import('../lib/pos-store.ts');

/* --------------------------- the ladder under test -------------------------- */
assert.equal(getOldestOrderAge(now), 101, 'a 100-day-old order is day 101 — the ladder is at its ceiling');
assert.deepEqual(
  RANGES.map((r) => r.id),
  ['today', 'd1', '7d', '30d', '60d', '90d'],
  'the six final options, so the ids below are real',
);

/* ------------------------------ single days ------------------------------- */
const today = getCumulativeWindow('today', now);
assert.equal(today.start, startOfToday.getTime(), 'Today starts at local midnight');
assert.equal(today.end, endOfToday.getTime(), 'Today ends at the last millisecond of today');

const yest = getCumulativeWindow('d1', now);
assert.equal(yest.start, startOfToday.getTime() - DAY, 'Yesterday begins one day back');
assert.equal(yest.end, endOfToday.getTime() - DAY, 'Yesterday ENDS yesterday — it does not absorb today');

/* ------------------------ the bucket this replaces ------------------------ */
const bucket = getRangeWindow('7d', now);
assert.ok(bucket.end < startOfToday.getTime(), 'the period bucket ends before today — comparison math, not a list filter');
const week = getCumulativeWindow('7d', now);
assert.equal(week.start, startOfToday.getTime() - 7 * DAY, 'Last 7 Days reaches back 7 days');
assert.equal(week.end, endOfToday.getTime(), 'Last 7 Days runs through the end of today');
assert.ok(now.getTime() >= week.start && now.getTime() <= week.end, 'a right-now row survives "Last 7 Days"');
assert.ok(!(now.getTime() >= bucket.start && now.getTime() <= bucket.end), '…and the bucket window would have hidden it');

/* --------------------- the deepest bucket stops bounding ------------------ */
assert.ok(isDeepestRangeId('90d'), '90d is the widest option on offer');
assert.ok(!isDeepestRangeId('7d'), '7d is not the widest');
assert.equal(getListWindow('90d', now), null, 'the widest option bounds nothing — old rows stay reachable');
assert.equal(getListWindow(undefined, now), null, 'no Period passed = no filter at all');
assert.notEqual(getListWindow('7d', now), null, 'a narrower option does bound');

/* ------------------------- date-string records ---------------------------- */
const todayKey = dayKey(now);
const ago45 = dayKey(shifted(-45));
const ahead20 = dayKey(shifted(20));

assert.ok(isDayInListWindow(todayKey, 'today', now), "today's PO is in Today");
assert.ok(!isDayInListWindow(ago45, 'today', now), 'a 45-day-old PO is not in Today');
assert.ok(!isDayInListWindow(todayKey, 'd1', now), 'Today is not in Yesterday');
assert.ok(!isDayInListWindow(ago45, '30d', now), '45 days back is outside Last 30 Days');
assert.ok(isDayInListWindow(ago45, '60d', now), '…and inside Last 60 Days');
assert.ok(isDayInListWindow(ago45, '90d', now), 'the widest option keeps it');
assert.ok(isDayInListWindow(undefined, 'today', now), 'an undated row is never hidden by a day filter');
assert.ok(isDayInListWindow('not a date', 'today', now), 'an unparseable row is never hidden either');

const yestDayWindow = getListDayWindow('d1', now);
assert.equal(yestDayWindow.from, yestDayWindow.to, 'Yesterday is exactly one day wide');
assert.equal(getListDayWindow('90d', now), null, 'no day bound on the widest option');

/* ---------------------- reservations keep the future --------------------- */
assert.ok(isDayOnOrAfterListStart(ahead20, 'today', now), 'a booking three weeks out survives "Today"');
assert.ok(!isDayOnOrAfterListStart(ago45, 'today', now), 'but a 45-day-old booking does not');
assert.ok(isDayOnOrAfterListStart(ago45, '60d', now), 'and Last 60 Days reaches it');
assert.ok(isDayOnOrAfterListStart(ago45, '90d', now), 'the widest option keeps everything');

console.log('day-filter-window: 30 checks passed — list windows run through today, single days stay single, the widest bucket bounds nothing');
