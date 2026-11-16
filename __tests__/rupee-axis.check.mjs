// Runnable check for the capped rupee axis ceiling.
//   node --experimental-strip-types __tests__/rupee-axis.check.mjs
// The 30-day Overview window collapsed to a row of 3px dots because one ~Rs 278,000 expense day
// (a finalized payroll posts as a single line) owned an auto-scaled axis. These expectations are
// written as data straight from the two windows in the owner's screenshots, independently of the
// implementation, and drive the real module — including the promise that an even window is a
// no-op and that the ceiling never clips a Sales bar.
import assert from 'node:assert/strict';

const { niceCeil, rupeeAxisDomain } = await import('../lib/chart-axis.ts');

/* ── 1. the ladder, as data ───────────────────────────────────────────────────────── */
const LADDER = [
  [14233, 16000], // 0 / 4K / 8K / 12K / 16K
  [14200, 16000],
  [7400, 8000], // 0 / 2K / 4K / 6K / 8K
  [620, 800],
  [110, 120],
  [278000, 320000],
  [5000, 6000],
  [10000, 10000], // already on the ladder, so it stays put
  [16000, 16000],
];
for (const [v, want] of LADDER) {
  const got = niceCeil(v);
  assert.equal(got, want, `niceCeil(${v}) = ${got}, want ${want}`);
  assert.ok(Number.isInteger(got), `niceCeil(${v}) must be whole, got ${got}`);
  assert.ok(got >= v, `niceCeil(${v}) = ${got} must never sit below ${v}`);
}

/* ── 2. the two windows he photographed ───────────────────────────────────────────── */
const WEEK = [
  { revenue: 1100, expenses: 0 },
  { revenue: 3800, expenses: 14200 },
  { revenue: 3300, expenses: 7100 },
  { revenue: 0, expenses: 0 },
  { revenue: 0, expenses: 0 },
];
// 5 non-zero values, so the 90th percentile IS the tallest day: no cap, and the ceiling is the
// 16K the 7d view already drew.
assert.deepEqual(rupeeAxisDomain(WEEK), [0, 16000], 'the 7d window must not change shape');

const MONTH_COSTS = { 3: 12000, 9: 5000, 15: 278000, 20: 15000, 24: 3000, 28: 2000 };
const MONTH = Array.from({ length: 30 }, (_, i) => ({ revenue: 4700, expenses: MONTH_COSTS[i] ?? 0 }));
const [w0, monthCeil] = rupeeAxisDomain(MONTH);
assert.equal(w0, 0);
assert.equal(monthCeil, 6000, 'the 30d window lands on 0 / 1.5K / 3K / 4.5K / 6K');
assert.ok(monthCeil < 278000, `the Rs 278,000 day must be capped, not obeyed (ceiling ${monthCeil})`);
assert.ok(monthCeil >= 4700, `the ceiling must never clip a Sales day of 4,700 (ceiling ${monthCeil})`);

/* ── 3. an even run is a no-op: nothing overflows ─────────────────────────────────── */
const EVEN = Array.from({ length: 10 }, (_, i) =>
  i % 2 ? { revenue: 0, expenses: (i + 1) * 1000 } : { revenue: (i + 1) * 1000, expenses: 0 },
);
const evenMax = Math.max(...EVEN.flatMap((d) => [d.revenue, d.expenses]));
const [, evenCeil] = rupeeAxisDomain(EVEN);
assert.equal(evenCeil, 10000, 'a window with no outsized day keeps its honest max');
assert.ok(evenCeil >= evenMax, 'no bar may overflow on an even run');

/* ── 4. edges ─────────────────────────────────────────────────────────────────────── */
assert.deepEqual(rupeeAxisDomain([]), [0, 'auto'], 'no days -> recharts own default');
assert.deepEqual(rupeeAxisDomain([{ revenue: 0, expenses: 0 }]), [0, 'auto'], 'a quiet window -> the same');
assert.deepEqual(rupeeAxisDomain([{ revenue: 5000, expenses: 0 }]), [0, 6000], 'one day is its own ceiling');

// A payroll-shaped spike must still leave every Sales bar inside the plot.
const SPIKE = [...Array.from({ length: 29 }, () => ({ revenue: 9000, expenses: 0 })), { revenue: 0, expenses: 400000 }];
const [, spikeCeil] = rupeeAxisDomain(SPIKE);
assert.equal(spikeCeil, 10000);
assert.ok(spikeCeil < 400000, `the Rs 400,000 line must clip (ceiling ${spikeCeil})`);
assert.ok(spikeCeil >= 9000, 'but the Rs 9,000 Sales days must not');

/* ── 6. a one-series card (Sales Performance) caps on sales alone ─────────────────── */
// The 7-day window he photographed: 1.1K, 3.8K, 3.3K, then two quiet days.
const SALES_ONLY = [{ revenue: 1100 }, { revenue: 3800 }, { revenue: 3300 }, { revenue: 0 }, { revenue: 0 }];
const salesOnlyCeil = rupeeAxisDomain(SALES_ONLY)[1];
assert.equal(salesOnlyCeil, 4000, 'three even days cap on the ladder, not on a spike');
assert.ok(salesOnlyCeil >= 3800, 'and the axis had headroom over the tallest day — so the cut peak was the spline, not the cap');
assert.deepEqual(
  rupeeAxisDomain([{ revenue: 1000 }, { revenue: 1200 }, { revenue: 9000 }]),
  [0, 10000],
  'three even days with no expenses series at all keep their honest max',
);
assert.deepEqual(
  rupeeAxisDomain([...Array.from({ length: 9 }, () => ({ revenue: 1000 })), { revenue: 50000 }]),
  [0, 1000],
  'and a spike day caps at the typical sales day',
);

console.log('rupee axis ceiling OK — ladder, both photographed windows, even run, edges, one series');
