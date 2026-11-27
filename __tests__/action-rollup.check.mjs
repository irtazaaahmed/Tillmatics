// Runnable check for the actions rollup — the derivation behind Admin → Actions.
//   node --experimental-strip-types __tests__/action-rollup.check.mjs
// Three failure modes matter here and each is asserted as data:
//  1. Seeding — a rollup that reports work nobody has does is fabricated. Empty
//     sources must return no rows at all.
//  2. Drift — a band edge that disagrees with the register's own screen. Every
//     count is cross-checked against the SAME exported helper that screen calls
//     (docState, certState, pendingTotals, countOverdueReviews, isOpenRecall,
//     isOverdue, readingsLoggedWhileUntrained, pointsWithoutTrainedHands), and
//     the day edges are asserted against DUE_WITHIN_DAYS / SOON_WITHIN_DAYS.
//  3. Hiding — the period filter may trim dated events but must never trim a
//     current-state to-do (an expired licence is today's problem in any range).
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { deriveActions } = await import('../lib/action-rollup.ts');
const { isOverdue, latestByPoint } = await import('../lib/haccp-store.ts');
const { DUE_WITHIN_DAYS, SOON_WITHIN_DAYS, docState } = await import('../lib/licence-store.ts');
const { certState, readingsLoggedWhileUntrained, pointsWithoutTrainedHands } = await import('../lib/certification-store.ts');
const { isOpenRecall } = await import('../lib/recall-store.ts');
const { pendingTotals, outstandingApprovedPaisa, fromPaisa } = await import('../lib/expense-claim-store.ts');
const { countOverdueReviews } = await import('../lib/review-store.ts');

// Frozen clock: local 15 Nov 2026, noon — bands are local-midnight maths, and
// the minute-offset readings below must stay inside the SAME local day.
const TODAY = new Date(2026, 10, 15);
const NOW = TODAY.getTime() + 12 * 60 * 60_000;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOffset = (n) => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() + n);
  return iso(d);
};

// ---- 1. Nothing seeded: empty stores produce an empty list --------------------
const EMPTY = {
  points: [], readings: [], certs: [], staff: [], licences: [], recalls: [],
  claims: [], reviews: [], stock: [], supplierAlerts: [], tillAlerts: [],
};
assert.deepEqual(deriveActions(EMPTY, { now: NOW, today: TODAY }), [], 'no records, no rows — the rollup cannot invent work');

// ---- Fixtures ------------------------------------------------------------------
const point = (id, kind = 'cold', active = true) => ({
  id, name: `CCP ${id}`, location: 'K', kind, unit: '°C', min: 0, max: 5, checkEveryHours: 4, active,
});
const reading = (id, pointId, minsAgo, extra = {}) => ({
  id, pointId, tempC: 4, loggedAt: NOW - minsAgo * 60_000, byStaffId: 's1', deviation: false, correctiveAction: null, ...extra,
});
const doc = (id, status, expiresOn) => ({
  id, name: `Licence ${id}`, kind: 'trade', authority: 'A', referenceNo: null, holder: 'Outlet',
  issuedOn: '2020-01-01', expiresOn, renewalCost: null, renewalLeadDays: 30, status, notes: null,
});
const cert = (id, staffId, kind, status, expiresOn, issuedOn = dayOffset(-400)) => ({
  id, staffId, kind, issuer: 'I', referenceNo: null, issuedOn, expiresOn, cost: null,
  renewalLeadDays: 30, notes: null, status, chainId: id, supersedesId: null,
});
const claim = (id, status, paisa) => ({ id, staffId: 's1', category: 'travel', detail: 'd', paisa, status, filedAt: '2026-11-01' });

const points = [point('p1'), point('p2'), point('p3'), point('p4', 'cooking', false)];
const readings = [
  reading('r1', 'p1', 60), // fresh on p1 -> p1 on time
  reading('r2', 'p3', 60, { deviation: true, correctiveAction: null }), // deviation, open
  reading('r3', 'p3', 30, { deviation: true, correctiveAction: 'Fixed' }), // deviation, closed
  // p2 never checked -> overdue.
];
const staff = [{ id: 's1', role: 'Chef', status: 'active' }];
// s1's hygiene paper lapsed BEFORE the log day -> r2 was logged untrained.
const certs = [
  cert('c1', 's1', 'food-hygiene', 'active', dayOffset(-1)),
  cert('c2', 's1', 'food-hygiene', 'active', dayOffset(-400)), // superseded link, out of the way
  cert('c3', 's1', 'allergen', 'withdrawn', dayOffset(200)),
];
certs[1].status = 'superseded';
const licences = [
  doc('l-expired', 'active', dayOffset(-1)),
  doc('l-due-edge', 'active', dayOffset(DUE_WITHIN_DAYS)), // exactly due
  doc('l-soon-edge', 'active', dayOffset(DUE_WITHIN_DAYS + 1)), // one past due
  doc('l-soon-outer', 'active', dayOffset(SOON_WITHIN_DAYS)), // exactly soon
  doc('l-valid', 'active', dayOffset(SOON_WITHIN_DAYS + 1)), // out of both bands
  doc('l-withdrawn', 'withdrawn', dayOffset(-50)), // expired date, but withdrawn
];
const recalls = [
  { id: 'rc1', caseNo: 'R-1', status: 'open', severity: 'Class I', valueAtRisk: 5000 },
  { id: 'rc2', caseNo: 'R-2', status: 'investigating', severity: 'Class III', valueAtRisk: 1200 },
  { id: 'rc3', caseNo: 'R-3', status: 'closed', severity: 'Class I', valueAtRisk: 99999 },
];
const claims = [
  claim('e1', 'submitted', 100000),
  claim('e2', 'submitted', 250000),
  claim('e3', 'approved', 50000),
  claim('e4', 'paid', 10),
  claim('e5', 'rejected', 10),
];
const reviews = []; // nobody reviewed -> every active roster member is 'never'
const stock = [
  { name: 'Milk', status: 'Out of Stock' },
  { name: 'Buns', status: 'Low Stock' },
  { name: 'Flour', status: 'Low Stock' },
  { name: 'Sugar', status: 'In Stock' },
];
const supplierAlerts = [
  { kind: 'overdue', name: 'Dairy Co', amount: 4500 },
  { kind: 'over-limit', name: 'Bread Ltd', amount: 2000 },
  { kind: 'near-limit', name: 'Meats Inc', amount: 900 },
  { kind: 'near-limit', name: 'Veg Farm', amount: 100 },
];
const tillAlerts = [
  { ts: NOW - 10 * 60_000, urgent: true }, // unread critical, inside any window
  { ts: NOW - 40 * 24 * 60 * 60_000, urgent: true }, // urgent but far outside windows
  { ts: NOW - 60_000, urgent: false }, // read/low — never counted
];

const sources = { points, readings, certs, staff, licences, recalls, claims, reviews, stock, supplierAlerts, tillAlerts };

const row = (rows, id) => rows.find((r) => r.id === id);
const full = deriveActions(sources, { now: NOW, today: TODAY });

// ---- 2. Every count equals the source rows, via the screens' own helpers --------
const activePts = points.filter((p) => p.active);
const latest = latestByPoint(readings);
assert.equal(
  row(full, 'haccp-checks').count,
  activePts.filter((p) => isOverdue(p, latest.get(p.id), NOW)).length,
  'checks due = the HACCP board isOverdue rows',
);
assert.equal(row(full, 'haccp-checks').count, 1, 'p2 was never checked; p1/p3 are inside their 4h interval; retired p4 is excluded');
assert.equal(row(full, 'haccp-deviations').count, readings.filter((r) => r.deviation && !r.correctiveAction).length, 'open deviations = readings with action pending');
assert.equal(row(full, 'haccp-deviations').count, 1, 'a closed deviation leaves the list');

assert.equal(
  row(full, 'haccp-untrained-readings').count,
  readingsLoggedWhileUntrained(certs, points, readings, TODAY).length,
  'untrained readings = the certification screen\'s own cross-check',
);
assert.equal(
  row(full, 'cert-trained-hands').count,
  pointsWithoutTrainedHands(certs, staff, points, TODAY).length,
  'unheld points = the certification screen\'s own roster check',
);
assert.equal(row(full, 'cert-trained-hands').count, 3, 'all three ACTIVE points: s1 is the only roster hand and no hygiene paper covers today; retired p4 excluded');

// Licence bands, asserted against docState AND the exported constants.
assert.equal(row(full, 'licence-expired').count, licences.filter((d) => docState(d, TODAY) === 'expired').length);
assert.equal(row(full, 'licence-expired').count, 1, 'withdrawn paper with a past date is not an action');
assert.equal(row(full, 'licence-due').count, 1, 'DUE_WITHIN_DAYS days out is due, exactly on the edge');
assert.equal(row(full, 'licence-soon').count, 2, 'DUE+1 and SOON days out are both soon; SOON+1 is valid (no row)');
assert.equal(docState(licences[1], TODAY), 'due', 'band edge matches the constant the register screens with');
assert.equal(docState(licences[4], TODAY), 'valid');
assert.equal(docState(licences[5], TODAY), 'withdrawn');

assert.equal(row(full, 'cert-expired').count, certs.filter((c) => certState(c, TODAY) === 'expired').length);
assert.equal(row(full, 'cert-expired').count, 1, 'only the lapsed active paper; superseded and withdrawn stay off the board');

// Recalls: money and count from the open cases only.
const openRc = recalls.filter(isOpenRecall);
assert.equal(row(full, 'recall-open').count, openRc.length, 'open recalls = non-closed cases');
assert.equal(row(full, 'recall-open').amount, openRc.reduce((n, c) => n + c.valueAtRisk, 0), 'value at risk is summed from the cases themselves');
assert.equal(row(full, 'recall-open').amount, 6200, 'the closed Class I case is excluded');
assert.equal(row(full, 'recall-open').tone, 'bad', 'a Class I escalates the row');
const noClassI = deriveActions({ ...sources, recalls: [recalls[1]] }, { now: NOW, today: TODAY });
assert.equal(row(noClassI, 'recall-open').tone, 'warn', 'without Class I the same row drops to warn');
assert.equal(row(noClassI, 'recall-open').count, 1);

// Claims: rupees arrive through fromPaisa, never hand-divided.
const pend = pendingTotals(claims);
assert.equal(row(full, 'claims-pending').count, pend.count);
assert.equal(row(full, 'claims-pending').amount, fromPaisa(pend.paisa), 'pending money = pendingTotals, converted once');
assert.equal(row(full, 'claims-payout').count, claims.filter((c) => c.status === 'approved').length);
assert.equal(row(full, 'claims-payout').amount, fromPaisa(outstandingApprovedPaisa(claims)));
assert.equal(row(full, 'claims-payout').amount, 500, 'paid and rejected claims are nobody\'s action');

// Reviews go through the review screen's own counter.
assert.equal(row(full, 'reviews-overdue').count, countOverdueReviews(staff, reviews, undefined, TODAY));
assert.equal(row(full, 'reviews-overdue').count, 1, 'one active staff member, never reviewed');

// Stock + suppliers: counts are the alert rows themselves.
assert.equal(row(full, 'stock-out').count, stock.filter((i) => i.status === 'Out of Stock').length);
assert.equal(row(full, 'stock-low').count, stock.filter((i) => i.status === 'Low Stock').length);
const overdueSup = supplierAlerts.filter((a) => a.kind === 'overdue');
assert.equal(row(full, 'supplier-overdue').count, overdueSup.length);
assert.equal(row(full, 'supplier-overdue').amount, overdueSup.reduce((n, a) => n + a.amount, 0), 'overdue money = summed alert amounts');
assert.equal(row(full, 'supplier-credit').count, supplierAlerts.filter((a) => a.kind === 'over-limit' || a.kind === 'near-limit').length);

// Till: only urgent alerts count, and the screen pre-computes urgent.
assert.equal(row(full, 'till-urgent').count, tillAlerts.filter((a) => a.urgent).length, 'no window = every urgent unread');

// ---- 3. The period filter trims dated events only -------------------------------
const window7 = { start: NOW - 7 * 24 * 60 * 60_000, end: NOW };
const trimmed = deriveActions(sources, { now: NOW, today: TODAY, eventWindow: window7 });
assert.equal(row(trimmed, 'till-urgent').count, 1, 'the 40-day-old urgent alert falls out of a 7-day window');
assert.equal(
  row(trimmed, 'haccp-untrained-readings').count,
  readingsLoggedWhileUntrained(certs, points, readings, TODAY).filter((r) => r.loggedAt >= window7.start && r.loggedAt <= window7.end).length,
  'untrained readings respect the window on their own loggedAt',
);
for (const id of ['licence-expired', 'claims-pending', 'supplier-overdue', 'recall-open']) {
  assert.ok(row(trimmed, id), `current-state signal ${id} must survive any period filter`);
  assert.deepEqual(
    { count: row(trimmed, id).count, amount: row(trimmed, id).amount },
    { count: row(full, id).count, amount: row(full, id).amount },
    `period filter must not change ${id}`,
  );
}

// ---- Row invariants ---------------------------------------------------------------
for (const rows of [full, trimmed]) {
  assert.ok(rows.length > 0, 'fixtures are built to produce rows');
  const ids = rows.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'row ids are unique');
  for (const r of rows) {
    assert.ok(r.count > 0, `zero-count rows are never emitted (${r.id})`);
    assert.ok(typeof r.tab === 'string' && r.tab.length > 0, `every row is navigable (${r.id})`);
    assert.ok(['quality', 'people', 'stock', 'till'].includes(r.group), `grouped (${r.id})`);
    assert.ok(typeof r.detail === 'string' && r.detail.length > 0, `every row names its records (${r.id})`);
    if (r.amount !== undefined) assert.ok(Number.isFinite(r.amount) && r.amount >= 0, `money is a real number (${r.id})`);
  }
}

console.log('action-rollup: all assertions passed');
