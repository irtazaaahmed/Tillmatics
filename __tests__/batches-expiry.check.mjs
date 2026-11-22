// Runnable check for the Batches screen's shelf-life banding.
//   node --experimental-strip-types __tests__/batches-expiry.check.mjs
// The KPI cards ("Due in 7 days", "Expired on hand") and the "Shelf life" filter all read
// `expiryBucket`. A drifted boundary does not throw — it silently moves lots between bands and
// the till stops seeing stock it should use up first. These are the boundary values as data.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { EXPIRY_BUCKETS, daysToExpiry, expiryBucket } = await import('../lib/batch-expiry.ts');

// Local midnights, so the expectations hold in every timezone the build runs in.
const TODAY = new Date(2026, 10, 15);
const iso = (offsetDays) => {
  const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

assert.deepEqual(
  EXPIRY_BUCKETS,
  ['Expired', 'Due ≤7 days', 'Due ≤30 days', 'Fresh', 'Undated'],
  'the filter offers every band, worst first',
);

// daysToExpiry: exact day counts, including the same day.
assert.equal(daysToExpiry(iso(0), TODAY), 0, 'today is zero days out');
assert.equal(daysToExpiry(iso(-1), TODAY), -1, 'yesterday is negative');
assert.equal(daysToExpiry(iso(30), TODAY), 30, 'a month out reads thirty days');

// expiryBucket boundaries, stated as value → band rather than re-derived from the code.
const BANDS = [
  [iso(-400), 'Expired'],
  [iso(-1), 'Expired'],
  [iso(0), 'Due ≤7 days'],
  [iso(7), 'Due ≤7 days'],
  [iso(8), 'Due ≤30 days'],
  [iso(30), 'Due ≤30 days'],
  [iso(31), 'Fresh'],
  [iso(365), 'Fresh'],
];
for (const [date, band] of BANDS) {
  assert.equal(expiryBucket(date, TODAY), band, `${date} belongs in ${band}`);
}
assert.equal(expiryBucket(null, TODAY), 'Undated', 'an undated lot is its own band, never Fresh');

// A DST fallback day (2026-11-01 US) is 25 hours long: a fixed-ms step would drift here.
const DST_START = new Date(2026, 10, 1);
assert.equal(daysToExpiry('2026-11-05', DST_START), 4, 'four calendar days across the DST fallback');
assert.equal(expiryBucket('2026-11-05', DST_START), 'Due ≤7 days', 'the band survives the short day');

console.log('batches-expiry: all assertions passed');
