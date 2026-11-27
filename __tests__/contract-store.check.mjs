// Runnable check for the contracts register: end-band edges, probation maths,
// and every guard the store enforces at its boundary.
//   node --experimental-strip-types __tests__/contract-store.check.mjs
// `endBand` decides who the owner sees as "about to leave", and each refused
// write is the difference between a defensible register and a fabricated one.
// A drifted boundary does not throw — it quietly reclassifies real paperwork —
// so the edges are asserted as data, not as code paths.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  endBand,
  daysToEnd,
  probationEndsOn,
  probationState,
  isUnsigned,
  hireDateConflict,
  needsAttention,
  validateContract,
  addContract,
  updateContract,
  getContracts,
} = await import('../lib/contract-store.ts');

// Local midnights, so the expectations hold in every timezone the build runs in.
const TODAY = new Date(2026, 10, 15);
const iso = (offsetDays) => {
  const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const contract = (patch = {}) => ({
  ref: 'CTR-1',
  staffId: 's-admin', // a real default roster id — the store refuses unknown staff
  kind: 'fixed-term',
  startDate: iso(-30),
  endDate: iso(90),
  probationMonths: 0,
  noticePeriodDays: 30,
  signedOn: iso(-30),
  notes: null,
  ...patch,
});

/* -------------------------------- end bands -------------------------------- */

// The lapse day itself is due, not past: the last legal day of employment is
// the end date, so "ended" only starts the day after (off-by-one as data).
const BANDS = [
  [iso(-1), 'ended'],
  [iso(0), 'due'],
  [iso(7), 'due'],
  [iso(8), 'soon'],
  [iso(30), 'soon'],
  [iso(31), 'watch'],
  [iso(60), 'watch'], // the expiring metric's ceiling
  [iso(61), 'active'],
];
for (const [endDate, band] of BANDS) {
  assert.equal(endBand(contract({ endDate }), TODAY), band, `${endDate} belongs in ${band}`);
}
assert.equal(endBand(contract({ endDate: null }), TODAY), 'open-ended', 'no end date is its own band, never active-by-default');

// daysToEnd: negative once past, zero on the lapse day, null when undated.
assert.equal(daysToEnd(contract({ endDate: iso(-3) }), TODAY), -3, 'three days past reads negative');
assert.equal(daysToEnd(contract({ endDate: iso(0) }), TODAY), 0, 'ending today is zero days');
assert.equal(daysToEnd(contract({ endDate: iso(21) }), TODAY), 21);
assert.equal(daysToEnd(contract({ endDate: null }), TODAY), null, 'open-ended has no day count, not zero');

/* -------------------------------- probation -------------------------------- */

assert.equal(probationEndsOn(contract({ startDate: '2026-01-15', probationMonths: 3 })), '2026-04-15', 'three months is calendar-month maths');
assert.equal(probationEndsOn(contract({ startDate: '2026-01-15', probationMonths: 0 })), null, '0 means no probation, not probation ending today');

// State edges: the day before the close-out is open; the day itself is lapsed.
assert.equal(probationState(contract({ startDate: iso(-2), probationMonths: 3 }), TODAY), 'open', 'a week before the three-month mark is still probation');
assert.equal(probationState(contract({ startDate: iso(1 - 92), probationMonths: 3 }), TODAY), 'open', 'one day before probation ends is open');
assert.equal(probationState(contract({ startDate: iso(-92), probationMonths: 3 }), TODAY), 'lapsed', 'on the day probation ends it has lapsed — the decision is due now');
assert.equal(probationState(contract({ startDate: iso(-93), probationMonths: 3 }), TODAY), 'lapsed');
assert.equal(probationState(contract({ probationMonths: 0 }), TODAY), 'none');

/* --------------------------- unsigned + conflicts --------------------------- */

assert.equal(isUnsigned(contract({ signedOn: null })), true, 'no signature date is the exposure');
assert.equal(isUnsigned(contract({ signedOn: iso(0) })), false);

// A contract starting the day before the roster's hireDate conflicts; the same
// day does not, and a roster record that no longer exists is no evidence.
assert.equal(hireDateConflict(contract({ startDate: '2026-02-10' }), { hireDate: '2026-02-11' }), true);
assert.equal(hireDateConflict(contract({ startDate: '2026-02-10' }), { hireDate: '2026-02-10' }), false, 'starting on the hire date is fine');
assert.equal(hireDateConflict(contract({ startDate: '2026-02-10' }), undefined), false, 'a purged roster row is not proof of a conflict');

// needsAttention assembles every reason, and an ended contract is not also "expiring".
assert.deepEqual(
  needsAttention(contract({ signedOn: null, endDate: iso(10) }), { hireDate: iso(-30) }, TODAY),
  ['unsigned', 'expiring'],
  'unsigned and ending in ten days are both live, and a hire date matching the start adds nothing',
);
assert.deepEqual(
  needsAttention(contract({ endDate: iso(-1) }), undefined, TODAY),
  ['ended'],
);
assert.deepEqual(needsAttention(contract({ endDate: iso(400) }), { hireDate: iso(1) }, TODAY), ['date-conflict']);

/* ------------------------------ refused writes ------------------------------ */

// The register starts empty — no seeded contracts, no invented references.
assert.deepEqual(getContracts(), [], 'nothing is seeded into the register');

const errorsFor = (patch) => validateContract(contract(patch), [contract({ ref: 'CTR-EXISTING' })], ['s-admin']);

assert.deepEqual(validateContract(contract(), [contract({ ref: 'CTR-EXISTING' })], ['s-admin']), [], 'a clean contract is fit to store');
assert.ok(errorsFor({ ref: '  ' }).some((e) => /reference/i.test(e)), 'reference is required');
assert.ok(errorsFor({ ref: 'ctr-existing' }).some((e) => /already/i.test(e)), 'duplicate reference refused, case-insensitively');
assert.ok(errorsFor({ staffId: 'ghost' }).some((e) => /roster/i.test(e)), 'unknown staff id refused');
assert.ok(errorsFor({ startDate: '2026-11' }).some((e) => /start date/i.test(e)), 'a half-typed start date is refused, not coerced');
assert.ok(errorsFor({ endDate: iso(-31) }).some((e) => /after the start/i.test(e)), 'ending before it starts is refused');
assert.ok(errorsFor({ endDate: iso(-30) }).some((e) => /after the start/i.test(e)), 'ending the day it starts is refused too');
assert.equal(validateContract(contract({ endDate: iso(-29) }), [], ['s-admin']).length, 0, 'one day after the start is legal, just alarming');
assert.ok(errorsFor({ kind: 'permanent', endDate: iso(365) }).some((e) => /permanent/i.test(e)), 'a permanent contract cannot carry an end date');
assert.ok(errorsFor({ kind: 'seasonal', endDate: null }).some((e) => /seasonal/i.test(e)), 'a seasonal contract without its end date is not a record');
assert.ok(errorsFor({ kind: 'intern', endDate: null }).some((e) => /intern/i.test(e)), 'same for an intern');
assert.equal(validateContract(contract({ kind: 'permanent', endDate: null }), [], ['s-admin']).length, 0, 'permanent without an end date is exactly right');
assert.ok(errorsFor({ probationMonths: -1 }).some((e) => /probation/i.test(e)), 'negative probation is refused');
assert.ok(errorsFor({ probationMonths: 1.5 }).some((e) => /probation/i.test(e)), 'half a month is a typo');
assert.ok(errorsFor({ probationMonths: 13 }).some((e) => /probation/i.test(e)), 'a year-plus probation is a typo');
// start iso(-30) + 3 months probation ends 2027-01-16 — past an end date of iso(30),
// exactly closing on the lapse day at iso(62), inside it beyond that.
assert.ok(errorsFor({ probationMonths: 3, endDate: iso(30) }).some((e) => /past the end/i.test(e)), 'probation cannot outlive the contract');
assert.equal(validateContract(contract({ probationMonths: 3, endDate: iso(62) }), [], ['s-admin']).length, 0, 'probation closing exactly on the lapse day is allowed');
assert.ok(errorsFor({ noticePeriodDays: -1 }).some((e) => /notice/i.test(e)), 'negative notice is refused');
assert.equal(validateContract(contract({ noticePeriodDays: 0 }), [], ['s-admin']).length, 0, '0 notice is a real term');
assert.ok(errorsFor({ noticePeriodDays: 366 }).some((e) => /notice|typo/i.test(e)), 'a year-plus notice is a typo');
assert.equal(validateContract(contract({ noticePeriodDays: 365 }), [], ['s-admin']).length, 0, '365 is inside the range');
assert.ok(errorsFor({ signedOn: '15/11/2026' }).some((e) => /signature/i.test(e)), 'a paper-format signature date is refused, not re-parsed');
assert.equal(validateContract(contract({ signedOn: null }), [], ['s-admin']).length, 0, 'unsigned is stored as null, and reads as unsigned');

/* ---------------------------- the store boundary ---------------------------- */

assert.equal(addContract(contract({ ref: '  ' })).ok, false, 'addContract enforces the same rules');
assert.equal(addContract(contract({ staffId: 'ghost' })).ok, false);
assert.equal(getContracts().length, 0, 'a refused contract leaves no row');

const added = addContract(contract({ ref: 'CTR-9', signedOn: null }));
assert.equal(added.ok, true, 'an unsigned contract is a real record — it files, and reads as unsigned');
assert.equal(getContracts()[0].signedOn, null);
assert.equal(addContract(contract({ ref: 'ctr-9' })).ok, false, 'the duplicate is refused at the store, not just in validate');

// Updating keeps the ref check honest against itself: same id, same ref is fine.
assert.equal(updateContract(added.id, { ref: 'CTR-9', noticePeriodDays: 15 }).ok, true, 'a contract keeping its own reference is not a duplicate');
assert.equal(updateContract(added.id, { ref: 'CTR-9', endDate: iso(-31) }).ok, false, 'an edit into an impossible term is refused');
assert.equal(getContracts()[0].endDate, iso(90), 'the refused edit left the stored dates untouched');
assert.equal(getContracts()[0].noticePeriodDays, 15, 'the accepted edit persisted');
assert.equal(updateContract('nope', { noticePeriodDays: 1 }).ok, false, 'an unknown contract cannot be edited');

// Marking signed is the one write this screen exists to drive.
assert.equal(updateContract(added.id, { signedOn: iso(0) }).ok, true);
assert.equal(isUnsigned(getContracts()[0]), false, 'the register now says it is signed');

console.log('contract-store: all assertions passed');
