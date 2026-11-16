// Runnable check for the Data Storage dial's figures.
//   node --experimental-strip-types __tests__/storage-allowance.check.mjs
// The ceiling is the owner's declared 10 GB allowance and the red centre figure is what is LEFT
// of it. Two things are easy to get wrong there: 9.9975 GB rounds to `10.00 GB`, which is the
// total, so a remainder printed that way looks like a number that never moves — the GB rung
// floors instead. And the exact percentage (0.02% on a 2.5 MB dataset) lights zero of the ring's
// thirty capsules, so the widget reads as broken rather than as nearly empty. Expectations below
// are data, and the capsule counts come out of the real `isDialFilled`.
import assert from 'node:assert/strict';

const { allowanceLeft, allowancePercent, CLOUD_ALLOWANCE_BYTES, CLOUD_ALLOWANCE_LABEL, dialFillPercent, formatBytes } =
  await import('../lib/storage-figures.ts');
const { DIAL, isDialFilled } = await import('../lib/gauge-geometry.ts');

const MB = 1024 * 1024;
const GB = 1024 * MB;
const lit = (value) => Array.from({ length: DIAL.segments }, (_, i) => i).filter((i) => isDialFilled(i, value)).length;

/* ── 1. the label and the rungs ───────────────────────────────────────────────────── */
assert.equal(CLOUD_ALLOWANCE_BYTES, 10 * GB, 'the declared allowance');
assert.equal(DIAL.segments, 30, 'the ring is thirty capsules — the clamp below is priced in 30s');
assert.equal(CLOUD_ALLOWANCE_LABEL, '10 GB', 'the caption token, short enough not to wrap the line');

const RUNGS = [
  [0, '0 B'],
  [1024, '1 KB'],
  [2.52 * MB, '2.52 MB'],
  [5 * MB, '5.00 MB'], // the old localStorage ceiling, unchanged in its own rung
  [999 * MB, '999.00 MB'], // just under the changeover
  [GB, '1.00 GB'],
  [10 * GB, '10.00 GB'],
  [10 * GB - 2.52 * MB, '9.99 GB'], // the remainder: floored, so it is NOT the total
];
for (const [n, want] of RUNGS) assert.equal(formatBytes(n), want, `formatBytes(${n}) want ${want}`);

/* ── 2. the card as it renders today: 2.52 MB of 10 GB ────────────────────────────── */
const used = Math.round(2.52 * MB);
assert.equal(allowancePercent(used).toFixed(2), '0.02', 'the printed percentage is the exact one');
const centre = formatBytes(allowanceLeft(used));
assert.equal(centre, '9.99 GB', 'the red figure is what is left');
assert.notEqual(centre, formatBytes(CLOUD_ALLOWANCE_BYTES), 'and it must not print identical to the total');
assert.equal(dialFillPercent(used, DIAL.segments), 100 / 30, 'clamped to one capsule worth');
assert.equal(lit(dialFillPercent(used, DIAL.segments)), 1, 'exactly one capsule lights — nearly empty, not broken');

/* ── 3. zero and null stay empty ──────────────────────────────────────────────────── */
assert.equal(dialFillPercent(0, DIAL.segments), 0, 'an empty origin lights nothing');
assert.equal(lit(dialFillPercent(0, DIAL.segments)), 0);
assert.equal(dialFillPercent(null, DIAL.segments), 0, 'before the first read');
assert.equal(allowanceLeft(null), 10 * GB, 'nothing spent yet');

/* ── 4. a real mid-range dataset is the exact figure, not the clamp ───────────────── */
assert.equal(allowancePercent(GB).toFixed(2), '10.00', '1 GB of 10 GB');
assert.equal(dialFillPercent(GB, DIAL.segments), allowancePercent(GB), 'the clamp never raises a real figure');
assert.equal(lit(dialFillPercent(GB, DIAL.segments)), 3, 'a tenth of the allowance lights a tenth of the ring');
assert.equal(formatBytes(allowanceLeft(GB)), '9.00 GB');

/* ── 5. overspent: full ring, never a negative remainder ──────────────────────────── */
assert.equal(allowanceLeft(20 * GB), 0, '20 GB of a 10 GB allowance is overspent, not negative');
assert.equal(dialFillPercent(20 * GB, DIAL.segments), 100, 'and the ring tops out at 100');
assert.equal(lit(100), 30, 'every capsule lit');

console.log('storage allowance OK — rungs, the 2.52 MB card, empty, mid-range, overspent');
