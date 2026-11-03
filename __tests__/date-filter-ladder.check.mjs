// Runnable check for the progressive day-filter ladder.
//   node --experimental-strip-types __tests__/date-filter-ladder.check.mjs
// Pins the owner's table: day 1 shows only Today; Yesterday joins at day 2; the
// first rolling bucket starts at day 3; and it locks at each checkpoint
// (7, 30, 60, 90), after which the list never grows again. The expected value is
// written straight from that prose, independently of the implementation.
import assert from 'node:assert/strict';

const { generateDateFilters, CHECKPOINTS } = await import('../lib/date-filters.ts');

const LOCKS = [7, 30, 60, 90];

/** The ladder exactly as specified, rebuilt from the written rules. */
function expectedLabels(day) {
  const out = ['Today'];
  if (day >= 2) out.push('Yesterday');

  const locked = LOCKS.filter((c) => day >= c);
  out.push(...locked.map((c) => `Last ${c} Days`));

  // A rolling bucket exists only while the day count sits strictly between the
  // last lock and the next one, and never before day 3.
  const lastLock = locked.length ? locked[locked.length - 1] : 2; // day 2 is still bucket-1 territory
  const nextLock = LOCKS.find((c) => c > lastLock);
  const rollingStarts = locked.length ? lastLock + 1 : 3;
  if (nextLock !== undefined && day >= rollingStarts && day < nextLock) {
    out.push(`Last ${day} Days`);
  }
  return out;
}

const labelsAt = (day) => generateDateFilters(CHECKPOINTS, day).map((o) => o.label);

let checked = 0;
for (let day = 1; day <= 200; day += 1) {
  const got = labelsAt(day);
  const want = expectedLabels(day);
  assert.deepEqual(got, want, `day ${day}: got [${got.join(', ')}] want [${want.join(', ')}]`);
  checked += 1;
}

// Spot-check the rows the owner wrote out by hand.
assert.deepEqual(labelsAt(1), ['Today']);
assert.deepEqual(labelsAt(2), ['Today', 'Yesterday']);
assert.deepEqual(labelsAt(3), ['Today', 'Yesterday', 'Last 3 Days']);
assert.deepEqual(labelsAt(7), ['Today', 'Yesterday', 'Last 7 Days']);
assert.deepEqual(labelsAt(8), ['Today', 'Yesterday', 'Last 7 Days', 'Last 8 Days']);
assert.deepEqual(labelsAt(30), ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days']);
assert.deepEqual(labelsAt(31), ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'Last 31 Days']);
assert.deepEqual(labelsAt(60), ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'Last 60 Days']);
assert.deepEqual(labelsAt(61), ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'Last 60 Days', 'Last 61 Days']);
assert.deepEqual(
  labelsAt(90),
  ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'Last 60 Days', 'Last 90 Days'],
);
assert.deepEqual(
  labelsAt(91),
  ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'Last 60 Days', 'Last 90 Days'],
);
assert.deepEqual(
  labelsAt(5000),
  ['Today', 'Yesterday', 'Last 7 Days', 'Last 30 Days', 'Last 60 Days', 'Last 90 Days'],
  'nothing grows after the last checkpoint',
);

// Structural invariants.
for (let day = 1; day <= 200; day += 1) {
  const opts = generateDateFilters(CHECKPOINTS, day);
  const ids = opts.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length, `day ${day}: duplicate option ids`);
  assert.equal(opts.filter((o) => o.locked === false).length <= 1, true, `day ${day}: more than one rolling bucket`);
  assert.equal(opts[0].id, 'today', `day ${day}: Today must lead`);
  // Locked buckets must never overlap: each starts the day after the previous one ended.
  const locked = opts.filter((o) => o.locked);
  for (let i = 1; i < locked.length; i += 1) {
    assert.equal(
      locked[i].endOffset,
      locked[i - 1].startOffset + 1,
      `day ${day}: locked buckets ${locked[i - 1].label} / ${locked[i].label} overlap or leave a gap`,
    );
  }
}

// Degenerate input must not produce a "Last 0 Days" or a bare Yesterday.
assert.deepEqual(labelsAt(0), ['Today']);
assert.deepEqual(labelsAt(-5), ['Today']);
assert.deepEqual(labelsAt(1.9), ['Today']);

console.log(`OK — day-filter ladder matches the spec across ${checked} days + invariants.`);
