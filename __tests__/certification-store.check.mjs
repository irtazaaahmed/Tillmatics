// Runnable check for the staff certification register's banding, store-boundary
// guards, renewal chains and the trained-hands computation.
//   node --experimental-strip-types __tests__/certification-store.check.mjs
// `certState` decides when a manager sees "this person may not work tonight",
// and it must agree with the licence register to the day — a drifted boundary
// does not throw, it quietly reclassifies real papers, so the edges are asserted
// as data against docState itself.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  certState,
  daysRemaining,
  validateCert,
  addCert,
  updateCert,
  renewCert,
  setCertStatus,
  renewalChain,
  getCertifications,
  holdsCurrent,
  isTrainedFor,
  pointsWithoutTrainedHands,
  readingsLoggedWhileUntrained,
} = await import('../lib/certification-store.ts');
const { docState } = await import('../lib/licence-store.ts');

// Local midnights, so the expectations hold in every timezone the build runs in.
const TODAY = new Date(2026, 10, 15);
const iso = (offsetDays) => {
  const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayAt = (offsetDays) => new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + offsetDays).getTime();

const rec = (patch = {}) => ({
  staffId: 's-admin', // one of the three default roster accounts — never a made-up person
  kind: 'food-hygiene',
  issuer: 'Punjab Food Authority',
  referenceNo: null,
  issuedOn: null,
  expiresOn: null,
  cost: null,
  renewalLeadDays: 30,
  status: 'active',
  notes: null,
  ...patch,
});

// 1. The register starts empty. Nothing is seeded, no invented certificates.
assert.deepEqual(getCertifications(), [], 'nothing is seeded into the certification register');

// 2. Bands agree with the licence register TO THE DAY, including the shared
//    edges: yesterday expired, today due (not fine), 7 the due ceiling, 30 the
//    soon ceiling. Same vocabulary, because the same constants are imported.
for (const offset of [-400, -1, 0, 7, 8, 30, 31, 365]) {
  const expiresOn = iso(offset);
  const cert = { status: 'active', expiresOn };
  const licence = { status: 'active', expiresOn };
  assert.equal(certState(cert, TODAY), docState(licence, TODAY), `${expiresOn} bands identically in both registers`);
}
assert.equal(certState({ status: 'active', expiresOn: iso(-1) }, TODAY), 'expired');
assert.equal(certState({ status: 'active', expiresOn: iso(3) }, TODAY), 'due');
assert.equal(certState({ status: 'active', expiresOn: iso(20) }, TODAY), 'soon');
assert.equal(certState(rec(), TODAY), 'no-expiry', 'an undated kind is its own band, never valid-by-default');
assert.equal(certState({ status: 'withdrawn', expiresOn: iso(-10) }, TODAY), 'withdrawn');
assert.equal(certState({ status: 'superseded', expiresOn: iso(-10) }, TODAY), 'superseded');

// daysRemaining: negative when past, zero today, null when undated.
assert.equal(daysRemaining({ expiresOn: iso(-3) }, TODAY), -3);
assert.equal(daysRemaining({ expiresOn: iso(0) }, TODAY), 0);
assert.equal(daysRemaining({ expiresOn: iso(21) }, TODAY), 21);
assert.equal(daysRemaining({ expiresOn: null }, TODAY), null, 'no expiry date means no day count, not zero');

// 3. Guards at the store boundary, each refused with a reason.
assert.deepEqual(validateCert(rec({ expiresOn: iso(400) })), [], 'a minimal honest certificate is valid');
assert.ok(validateCert(rec({ expiresOn: iso(400), staffId: '' })).some((e) => /person/i.test(e)), 'a certificate needs its person');
assert.ok(validateCert(rec({ expiresOn: iso(400), kind: 'scuba-diving' })).some((e) => /kind/i.test(e)), 'unknown kind is refused');
assert.ok(validateCert(rec({ expiresOn: iso(400), issuer: '  ' })).some((e) => /issuing body/i.test(e)), 'the issuing body is required');
for (const kind of ['food-hygiene', 'first-aid', 'fire-marshal', 'food-handler-card']) {
  assert.ok(validateCert(rec({ kind })).some((e) => /expiry/i.test(e)), `${kind} is dated and cannot be stored without its expiry`);
}
for (const kind of ['allergen', 'haccp']) {
  assert.ok(validateCert(rec({ kind, expiresOn: iso(900) })).some((e) => /do not expire/i.test(e)), `${kind} never expires — an invented 2099 date is refused`);
  assert.deepEqual(validateCert(rec({ kind, expiresOn: null, renewalLeadDays: 0 })), [], `${kind} without an expiry is the honest record`);
}
assert.ok(validateCert(rec({ issuedOn: iso(0), expiresOn: iso(0) })).some((e) => /after the issue/i.test(e)), 'expiry equal to issue is refused');
assert.ok(validateCert(rec({ issuedOn: iso(5), expiresOn: iso(4) })).some((e) => /after the issue/i.test(e)), 'expiry before issue is refused');
assert.ok(validateCert(rec({ expiresOn: 'not-a-date' })).some((e) => /real date/i.test(e)), 'a malformed expiry never reaches storage');
assert.ok(validateCert(rec({ expiresOn: iso(400), cost: -1 })).some((e) => /cost/i.test(e)), 'negative cost is refused');
assert.deepEqual(validateCert(rec({ expiresOn: iso(400), cost: null })), [], 'unknown cost stays honest as null');
assert.ok(validateCert(rec({ expiresOn: iso(400), renewalLeadDays: -1 })).some((e) => /lead time/i.test(e)), 'negative lead time is refused');
assert.ok(validateCert(rec({ expiresOn: iso(400), renewalLeadDays: 366 })).some((e) => /lead time/i.test(e)), 'a year-plus lead time is a typo');
assert.deepEqual(validateCert(rec({ expiresOn: iso(400), renewalLeadDays: 365 })), [], '365 is inside the range');

// 4. The same guards at the write boundary; refusals leave no row.
assert.equal(addCert(rec({ staffId: 's-nobody' })).ok, false, 'a certificate for a person not on the roster is refused');
assert.equal(addCert(rec({ kind: 'diving-cert' })).ok, false, 'unknown kind refused at addCert');
assert.equal(addCert(rec()).ok, false, 'dated kind without an expiry refused at addCert');
assert.equal(getCertifications().length, 0, 'refused writes leave no row');

// 5. Renewal keeps history: a new record on the same chain, the old one visible
//    as superseded, and no back-dating.
const lapsed = addCert(rec({ expiresOn: iso(-5), issuedOn: iso(-370) }));
assert.equal(lapsed.ok, true, 'a genuinely lapsed paper can be recorded (recording the truth is not back-dating)');
assert.equal(certState(getCertifications().find((c) => c.id === lapsed.id), TODAY), 'expired');
const renewed = renewCert(lapsed.id, { issuedOn: iso(-4), expiresOn: iso(700), cost: 5000 });
assert.equal(renewed.ok, true, 'renewing an expired paper is allowed — that is the catch-up case');
const before = getCertifications().find((c) => c.id === lapsed.id);
const after = getCertifications().find((c) => c.id === renewed.id);
assert.equal(before.status, 'superseded', 'the prior paper stays on file, marked superseded, not deleted');
assert.equal(certState(before, TODAY), 'superseded', 'a superseded record leaves the board but not the register');
assert.equal(certState(after, TODAY), 'valid', 'the renewal opens a new validity window');
assert.equal(after.chainId, before.chainId, 'both records share one chain');
assert.equal(after.supersedesId, before.id, 'the new record names what it replaced');
assert.deepEqual(renewalChain(getCertifications(), after.chainId).map((c) => c.id), [after.id, before.id], 'the chain reads newest first');
assert.equal(after.cost, 5000, 'the price paid for the renewal is written down');
assert.equal(renewCert(after.id, { issuedOn: null, expiresOn: iso(700), cost: null }).ok, false, 'renewing to the SAME expiry is refused — no silent same-date churn');
assert.equal(renewCert(after.id, { issuedOn: null, expiresOn: iso(699), cost: null }).ok, false, 'back-dating a renewal is refused');
assert.equal(renewCert(before.id, { issuedOn: null, expiresOn: iso(900), cost: null }).ok, false, 'a superseded record cannot be renewed again');
const awareness = addCert(rec({ kind: 'allergen', expiresOn: null, renewalLeadDays: 0, staffId: 's-manager' }));
assert.equal(awareness.ok, true, 'a never-expiring kind stores honestly undated');
assert.equal(renewCert(awareness.id, { issuedOn: null, expiresOn: iso(900), cost: null }).ok, false, 'there is nothing to renew on a paper that never expires');
assert.equal(updateCert(before.id, { issuer: 'Rewritten history' }).ok, false, 'superseded records are immutable history');
// Withdrawal survives as its own status and comes back.
assert.equal(setCertStatus(awareness.id, 'withdrawn').ok, true);
assert.equal(certState(getCertifications().find((c) => c.id === awareness.id), TODAY), 'withdrawn');
assert.equal(setCertStatus(awareness.id, 'active').ok, true, 'a withdrawn paper can be restored');
assert.equal(setCertStatus(before.id, 'active').ok, false, 'a superseded paper cannot be resurrected');

// 6. The trained-hands computation. People and points passed in as data, so
//    the assertion is about the logic, not the fixture.
const roster = [
  { id: 's-admin', status: 'active' },
  { id: 's-manager', status: 'active' },
  { id: 's-cashier', status: 'inactive' },
];
const points = [
  { id: 'p-chiller', kind: 'cold', active: true },
  { id: 'p-grill', kind: 'cooking', active: true },
  { id: 'p-off', kind: 'cold', active: false },
];
const cert = (patch) => ({ id: patch.staffId + patch.kind, staffId: 's-admin', kind: 'food-hygiene', status: 'active', expiresOn: iso(300), issuedOn: null, ...patch });

// With no certificates at all, every ACTIVE point has no certified hands.
assert.deepEqual(pointsWithoutTrainedHands([], roster, points, TODAY).map((p) => p.id), ['p-chiller', 'p-grill'], 'an untrained roster leaves every active point exposed, inactive ones never listed');
// Current hygiene cover reaches the handling points only.
const hygieneOnly = [cert({ expiresOn: iso(300) })];
assert.deepEqual(pointsWithoutTrainedHands(hygieneOnly, roster, points, TODAY).map((p) => p.id), ['p-grill'], 'a current Food Hygiene paper covers chillers but not the grill, which needs awareness training too');
// A never-expiring allergen paper completes the chain — honest undated, not a 2099 date.
assert.deepEqual(pointsWithoutTrainedHands([...hygieneOnly, cert({ kind: 'allergen', staffId: 's-admin', expiresOn: null })], roster, points, TODAY), [], 'hygiene plus allergen awareness covers every active point');
// Expired hygiene re-opens the gap; a handler card counts as the hygiene leg.
assert.deepEqual(pointsWithoutTrainedHands([cert({ expiresOn: iso(-1) }), cert({ kind: 'allergen', staffId: 's-admin', expiresOn: null })], roster, points, TODAY).map((p) => p.id), ['p-chiller', 'p-grill'], 'one day past expiry and the person cannot lawfully log anything');
assert.equal(isTrainedFor([cert({ kind: 'food-handler-card', expiresOn: iso(30) })], 's-admin', 'cold', TODAY), true, 'a food handler card satisfies the hygiene leg');
// Inactive roster members never count as available hands, however current their papers.
assert.equal(isTrainedFor([cert({ staffId: 's-cashier' })], 's-cashier', 'cold', TODAY), true, 'the paper itself is current for its holder');
assert.deepEqual(pointsWithoutTrainedHands([...hygieneOnly.map((c) => ({ ...c, staffId: 's-cashier' }))], roster, points, TODAY).map((p) => p.id), ['p-chiller', 'p-grill'], 'off-roster hands cannot cover tonight');
// Withdrawn cover is no cover.
assert.equal(holdsCurrent([cert({ status: 'withdrawn' })], 's-admin', ['food-hygiene'], TODAY), false, 'a withdrawn certificate is not current');

// 7. Readings ARE attributed in this build (TempReading.byStaffId), so the log
//    itself is checkable against the chain — day-accurate, not today-only.
const chainCert = cert({ staffId: 's-admin', issuedOn: iso(-370), expiresOn: iso(-1) }); // lapsed yesterday
const chiller = { id: 'p-chiller', kind: 'cold', active: true };
const readings = [
  { id: 'r-covered', pointId: 'p-chiller', byStaffId: 's-admin', loggedAt: dayAt(-100) }, // inside the old window
  { id: 'r-expiry-day', pointId: 'p-chiller', byStaffId: 's-admin', loggedAt: dayAt(-1) }, // valid through its printed day
  { id: 'r-lapsed', pointId: 'p-chiller', byStaffId: 's-admin', loggedAt: dayAt(0) }, // the day after expiry
  { id: 'r-stranger', pointId: 'p-chiller', byStaffId: 's-nobody', loggedAt: dayAt(-100) }, // held nothing, ever
];
assert.deepEqual(readingsLoggedWhileUntrained([chainCert], [chiller], readings, TODAY).map((r) => r.id), ['r-lapsed', 'r-stranger'], 'the log is judged day by day: covered days stay clean, lapsed and never-certified hands are flagged');

// The store still holds exactly the rows that were accepted: lapsed + its
// renewal + the allergen paper. Every refusal above left no trace.
assert.equal(getCertifications().length, 3, 'accepted records persist, refused ones never did');

console.log('certification-store: all assertions passed');
