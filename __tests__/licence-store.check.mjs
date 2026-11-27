// Runnable check for the licences register's expiry banding and validation.
//   node --experimental-strip-types __tests__/licence-store.check.mjs
// `docState` decides what the till owner sees as "expired" on a licence that is
// a closure risk. A drifted boundary does not throw — it quietly reclassifies
// real papers, so the day edges are asserted as data, not as code paths.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  docState,
  daysRemaining,
  validateDoc,
  renewalWindowStart,
  addDoc,
  renewDoc,
  getLicences,
} = await import('../lib/licence-store.ts');

// Local midnights, so the expectations hold in every timezone the build runs in.
const TODAY = new Date(2026, 10, 15);
const iso = (offsetDays) => {
  const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const doc = (patch = {}) => ({
  name: 'Food licence',
  kind: 'food-license',
  authority: 'Food authority',
  referenceNo: null,
  holder: 'Main outlet',
  issuedOn: null,
  expiresOn: null,
  renewalCost: null,
  renewalLeadDays: 30,
  status: 'active',
  notes: null,
  ...patch,
});

// docState boundaries, stated as value → band rather than re-derived from the code.
// Yesterday is expired, today is DUE (not fine), 7 is the due ceiling, 30 the soon ceiling.
const BANDS = [
  [iso(-400), 'expired'],
  [iso(-1), 'expired'],
  [iso(0), 'due'],
  [iso(7), 'due'],
  [iso(8), 'soon'],
  [iso(30), 'soon'],
  [iso(31), 'valid'],
  [iso(365), 'valid'],
];
for (const [expiresOn, band] of BANDS) {
  assert.equal(docState(doc({ expiresOn }), TODAY), band, `${expiresOn} belongs in ${band}`);
}
assert.equal(docState(doc(), TODAY), 'no-expiry', 'an undated document is its own band, never valid-by-default');
assert.equal(
  docState(doc({ expiresOn: iso(-10), status: 'withdrawn' }), TODAY),
  'withdrawn',
  'a withdrawn paper leaves the board even if its date lapsed',
);

// daysRemaining: negative when past, zero today, null when undated.
assert.equal(daysRemaining(doc({ expiresOn: iso(-3) }), TODAY), -3, 'three days overdue reads negative');
assert.equal(daysRemaining(doc({ expiresOn: iso(0) }), TODAY), 0, 'expiring today is zero days');
assert.equal(daysRemaining(doc({ expiresOn: iso(21) }), TODAY), 21, 'three weeks out reads twenty-one');
assert.equal(daysRemaining(doc(), TODAY), null, 'no expiry date means no day count, not zero');

// renewalWindowStart: expiry minus the lead time, on a local calendar.
assert.equal(renewalWindowStart(doc({ expiresOn: iso(30), renewalLeadDays: 14 }), TODAY), iso(16));
assert.equal(renewalWindowStart(doc({ expiresOn: iso(5), renewalLeadDays: 0 }), TODAY), iso(5), 'zero lead starts at the expiry');
assert.equal(renewalWindowStart(doc(), TODAY), null, 'an undated document has no renewal window');

// validateDoc: each rule as data. A clean document must produce zero complaints.
assert.deepEqual(validateDoc(doc()), [], 'a minimal honest document is valid');
assert.ok(validateDoc(doc({ name: '  ' })).some((e) => /name/i.test(e)), 'name is required');
assert.ok(validateDoc(doc({ authority: '' })).some((e) => /authority/i.test(e)), 'authority is required');
assert.ok(
  validateDoc(doc({ issuedOn: iso(0), expiresOn: iso(-1) })).some((e) => /before/i.test(e)),
  'expiry cannot precede issue — even by one day',
);
assert.equal(validateDoc(doc({ issuedOn: iso(0), expiresOn: iso(0) })).length, 0, 'issued and expiring the same day is legal, just alarming');
assert.ok(validateDoc(doc({ renewalLeadDays: -1 })).some((e) => /lead time/i.test(e)), 'negative lead time is refused');
assert.ok(validateDoc(doc({ renewalLeadDays: 366 })).some((e) => /lead time/i.test(e)), 'a year-plus lead time is a typo');
assert.equal(validateDoc(doc({ renewalLeadDays: 365 })).length, 0, '365 is inside the range');
assert.ok(validateDoc(doc({ renewalCost: -1 })).some((e) => /cost/i.test(e)), 'renewal cost cannot be negative');
assert.equal(validateDoc(doc({ renewalCost: null })).length, 0, 'unknown cost stays honest as null');
assert.ok(
  validateDoc(doc({ kind: 'fbr-ntn' })).some((e) => /reference/i.test(e)),
  'an FBR NTN without its reference number is not a record',
);
assert.equal(validateDoc(doc({ kind: 'fbr-ntn', referenceNo: '4123456-7' })).length, 0, 'NTN with a reference is fine');

// The register starts empty — no seeded licences, no invented reference numbers.
assert.deepEqual(getLicences(), [], 'nothing is seeded into the register');

// An invalid document is refused and never reaches storage.
assert.equal(addDoc(doc({ authority: '' })).ok, false, 'addDoc enforces the same rules');
assert.equal(getLicences().length, 0, 'a refused document leaves no row');

// renewDoc: an expired licence comes back valid, the cost is written down,
// and the status returns to active.
const added = addDoc(doc({ name: 'Expired trade licence', expiresOn: iso(-5) }));
assert.equal(added.ok, true);
const id = added.id;
assert.equal(docState(getLicences().find((d) => d.id === id), TODAY), 'expired');
assert.equal(renewDoc(id, iso(300), 12000), true);
const after = getLicences().find((d) => d.id === id);
assert.equal(docState(after, new Date(2026, 10, 15)), 'valid', 'renewal moves the band from expired to valid');
assert.equal(after.status, 'active', 'renewal clears pending/withdrawn status');
assert.equal(after.expiresOn, iso(300), 'the new printed date is stored');
assert.equal(after.renewalCost, 12000, 'the price paid is written down');
assert.equal(renewDoc('nope', iso(300), null), false, 'an unknown document cannot be renewed');
assert.equal(renewDoc(id, 'not-a-date', null), false, 'a malformed new expiry is refused');

console.log('licence-store: all assertions passed');
