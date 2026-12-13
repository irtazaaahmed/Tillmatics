// Runnable check for the Overview/Analytics dashboard window + filled days.
//   node --experimental-strip-types __tests__/dashboard-window.check.mjs
//
// Pins the reported bug: picking "Last 7 Days" showed only the days that had
// orders, inside the ladder's non-overlapping bucket (offsets 7..3). The
// dashboard window is a true N days ending today, and every day of it is a
// chart bucket — quiet days draw as zero, they do not vanish. Single-day
// options are untouched.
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

// One order 100 days back (at noon, clear of the 3 AM business-day cut-off)
// puts the ladder at its final options, so the locked '7d' id exists. The
// legacy-seed purge flag stops hydration rewriting the fixture.
const at = (daysAgo) => {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.getTime();
};
globalThis.window = makeWindow({
  'pos:orders': JSON.stringify([
    { id: 'order_check_1', createdAt: at(100), timestamp: new Date(at(100)).toISOString(), orderNumber: 1, total: 100 },
  ]),
  'pos:orders-purged-legacy-seed-v1': 'done',
});
globalThis.localStorage = globalThis.window.localStorage;

const { getDashboardWindow, getRangeWindow } = await import('../lib/dashboard-filters.ts');
const { computeAnalytics, computeOverview, ordersInRange } = await import('../lib/pos-analytics.ts');

const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999);
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const labelOf = (daysAgo) => {
  const d = new Date(at(daysAgo));
  return `${WEEKDAY[d.getDay()]} ${d.getDate()}`;
};
const order = (daysAgo, total, subtotal = total) => ({
  id: `o${daysAgo}`,
  createdAt: at(daysAgo),
  timestamp: new Date(at(daysAgo)).toISOString(),
  orderNumber: 1,
  status: 'PAID',
  orderType: 'dine-in',
  items: [],
  subtotal,
  total,
  cash: total,
  online: 0,
  card: 0,
  credit: 0,
  discount: { amount: 0 },
});

// Orders today + 3 days ago are inside Last 7 Days; 7-days-ago is the
// previous-period baseline (same AOV), never part of the current chart.
const orders = [order(0, 100, 110), order(3, 300, 330), order(7, 200)];

/* ------------------------------ the window ------------------------------ */
const week = getDashboardWindow('7d', now);
assert.equal(week.start, startOfToday.getTime() - 6 * DAY, 'Last 7 Days starts 6 days back — 7 calendar days incl. today');
assert.equal(week.end, endOfToday.getTime(), '…and runs through the end of today');
assert.deepEqual(getDashboardWindow('today', now), getRangeWindow('today', now), 'Today keeps its exact single day');
assert.deepEqual(getDashboardWindow('d1', now), getRangeWindow('d1', now), 'Yesterday likewise');

const inWeek = ordersInRange(orders, '7d').map((o) => o.id);
assert.deepEqual(inWeek.sort(), ['o0', 'o3'], 'today and 3-days-ago in range; the 7-days-ago baseline order is out');

/* --------------------------- every day is drawn -------------------------- */
const data = computeAnalytics(orders, '7d');
assert.equal(data.grossVsNet.length, 7, 'Gross vs Net draws all 7 days, quiet ones included');
assert.equal(data.grossVsNet[0].day, labelOf(6), 'first bar is 6 days ago');
assert.equal(data.grossVsNet[6].day, labelOf(0), 'last bar is today');
assert.deepEqual(
  data.grossVsNet.map((d) => d.net),
  [0, 0, 0, 300, 0, 0, 100],
  'empty days are zero rows in place, not skipped',
);
assert.equal(data.grossVsNet[6].gross, 110, 'today carries its gross');
assert.equal(data.channelMix.length, 7, 'channel mix fills the same days');
assert.equal(data.orderVolume.length, 7, 'order volume fills the same days');
assert.equal(data.leakage.length, 7, 'leakage fills the same days');
assert.equal(data.marginTrend.length, 7, 'margin trend fills the same days');
assert.equal(computeOverview(orders, '7d').revenueTrend.length, 7, 'Overview revenue trend fills the same days');

/* --------------------- previous period still baselines -------------------- */
assert.equal(data.kpis.aov.delta.label, '0.0%', 'the 7-days-ago order is the delta baseline (equal AOV, no change)');

/* ------------------------------ single days ------------------------------ */
assert.equal(computeAnalytics(orders, 'today').grossVsNet.length, 1, 'Today still draws its one day');

console.log('dashboard-window: 16 checks passed — Last 7 Days is 7 filled days ending today, single days unchanged');
