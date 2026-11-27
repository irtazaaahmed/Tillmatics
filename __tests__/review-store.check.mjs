// Runnable check for the performance-review store's boundary guards and the
// staleness banding.
//   node --experimental-strip-types __tests__/review-store.check.mjs
// A review becomes a signed HR document the moment it is issued, and the
// staleness board decides who a manager nags this week. A drifted band edge or
// a leaked guard does not throw — it quietly corrupts a real person's record —
// so the bounds are asserted as data, not as code paths.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  createReview,
  updateReview,
  issueReview,
  acknowledgeReview,
  getReviews,
  reviewStaleness,
  countOverdueReviews,
  latestIssuedFor,
  avgRatingFor,
  avgRatingForRole,
} = await import('../lib/review-store.ts');

// Local midnight on the machine's real "today": the future-date guard inside the
// store checks against Date.now(), so the fixture offsets must share its clock
// (the pure banding helpers below still take an explicit today, as licence-store
// .check.mjs does).
const TODAY = new Date();
const iso = (offsetDays) => {
  const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const roster = [
  { id: 's-a', role: 'manager' },
  { id: 's-b', role: 'head-chef' },
  { id: 's-c', role: 'head-chef' },
  { id: 's-d', role: 'waiter' },
];

const input = (patch = {}) => ({
  staffId: 's-d',
  reviewerId: 's-a',
  periodLabel: '2026-Q3',
  periodEnd: iso(-5),
  rating: null,
  strengths: '',
  improvements: '',
  goals: '',
  ...patch,
});

// Nothing is seeded: a review about a real person is never invented.
assert.deepEqual(getReviews(), [], 'the review store starts empty');

// Every refusal is a reason, not a crash — and leaves no row behind.
assert.match(createReview(input({ staffId: 'ghost' }), roster).error, /roster/i, 'a subject off the roster is refused');
assert.match(createReview(input({ reviewerId: 'ghost' }), roster).error, /roster/i, 'a reviewer off the roster is refused');
assert.match(createReview(input({ staffId: 's-a', reviewerId: 's-a' }), roster).error, /self-review/i, 'a self-review is refused here');
assert.match(createReview(input({ periodLabel: '  ' }), roster).error, /period/i, 'an unlabelled period is refused');
assert.match(createReview(input({ periodEnd: '15-11-2026' }), roster).error, /date/i, 'a malformed period end is refused');
assert.match(createReview(input({ periodEnd: iso(1) }), roster).error, /future/i, 'a period ending tomorrow cannot be reviewed');
assert.equal(createReview(input({ periodEnd: iso(0) }), roster).ok, true, 'a period ending today is legal, just tight');
for (const bad of [0, 6, 2.5, '3', Number.NaN]) {
  assert.match(createReview(input({ periodLabel: 'edge', rating: bad }), roster).error, /rating/i, `rating ${bad} is outside 1..5`);
}
assert.equal(createReview(input({ periodLabel: 'edge', rating: 1 }), roster).ok, true, 'the 1 floor is inside');
assert.equal(createReview(input({ periodLabel: 'edge5', rating: 5 }), roster).ok, true, 'the 5 ceiling is inside');
assert.equal(getReviews().length, 3, 'every refusal above wrote nothing');

// One review per person per period, case-insensitively; other periods and
// other people are untouched.
assert.match(createReview(input(), roster).error, /already has a review/i, 'the exact label is a duplicate');
assert.match(createReview(input({ periodLabel: '2026-q3' }), roster).error, /already has a review/i, 'case does not dodge the rule');
assert.match(updateReview(getReviews()[0].id, { periodEnd: iso(9) }, roster).error, /future/i, 'editing re-runs the rules');
assert.equal(updateReview(getReviews()[0].id, { periodLabel: '2026-Q4', periodEnd: iso(-1) }, roster).ok, true, 'a different period label is a different review');
assert.match(updateReview('nope', {}, roster).error, /unknown/i, 'an unknown id is refused, not thrown on');

// The lifecycle: draft → issued → acknowledged, each step guarded.
const first = createReview(input({ periodLabel: '2026-H1', periodEnd: iso(-90) }), roster);
assert.equal(first.ok, true);
assert.match(issueReview(first.id).error, /rating/i, 'a review with no rating cannot be issued');
assert.equal(updateReview(first.id, { rating: 4 }, roster).ok, true);
assert.match(issueReview(first.id).error, /text|feedback/i, 'a review with no written feedback cannot be issued');
assert.equal(updateReview(first.id, { strengths: 'Owns the pass under pressure.' }, roster).ok, true);
assert.equal(issueReview(first.id).ok, true);
const issued = getReviews().find((r) => r.id === first.id);
assert.equal(issued.status, 'issued', 'issuing moves the lifecycle forward');
assert.equal(typeof issued.issuedAt, 'number', 'the issue moment is stamped');
assert.match(issueReview(first.id).error, /already/i, 'issuing twice is refused');

// Acknowledgement is the employee signing an ISSUED document — a draft was never shown to them.
const draft = createReview(input({ staffId: 's-b', periodLabel: '2026-Q3', periodEnd: iso(-2) }), roster);
assert.match(acknowledgeReview(draft.id).error, /never issued/i, 'a draft cannot be acknowledged');
assert.equal(acknowledgeReview(first.id).ok, true);
const signed = getReviews().find((r) => r.id === first.id);
assert.equal(signed.status, 'acknowledged');
assert.equal(typeof signed.acknowledgedAt, 'number', 'the signature moment is stamped');

// Once signed, the record is frozen: every edit and every transition is refused.
const before = JSON.stringify(signed);
assert.match(updateReview(first.id, { strengths: 'rewritten after signature' }, roster).error, /signed/i, 'an acknowledged field cannot be edited');
assert.match(updateReview(first.id, { rating: 5 }, roster).error, /signed/i, 'the rating is frozen too');
assert.match(issueReview(first.id).error, /signed|closed/i, 'a signed review cannot be re-issued');
assert.match(acknowledgeReview(first.id).error, /already/i, 'acknowledging twice is a no-op refusal');
assert.equal(JSON.stringify(getReviews().find((r) => r.id === first.id)), before, 'the refused writes changed nothing');

// Period collisions survive editing too.
assert.match(createReview(input({ staffId: 's-b', periodLabel: '2026-q3', periodEnd: iso(-60) }), roster).error, /already has a review/i, "s-b's Q3 draft already holds that period");
const sBQ4 = createReview(input({ staffId: 's-b', periodLabel: '2026-Q4', periodEnd: iso(-60) }), roster);
assert.equal(sBQ4.ok, true, 'a genuinely new period for s-b is accepted');
assert.match(updateReview(sBQ4.id, { periodLabel: '2026-Q3' }, roster).error, /already has a review/i, 'renaming a draft into an occupied period is refused');
assert.match(issueReview('nope').error, /unknown/i, 'an unknown id cannot be issued');
assert.match(acknowledgeReview('nope').error, /unknown/i, 'an unknown id cannot be acknowledged');

/* ------------------------------ Pure helpers ------------------------------- */

const rev = (staffId, periodEnd, rating, status, id) => ({
  id, staffId, reviewerId: 's-a', periodLabel: id, periodEnd, rating,
  strengths: '', improvements: '', goals: '', status,
  createdAt: 1, updatedAt: 1, issuedAt: 1, acknowledgedAt: status === 'acknowledged' ? 2 : null,
});

// Staleness band edges on a 40-day cycle: due date = last issued periodEnd + 40d.
// Edges chosen against the same ≤7 / ≤30 vocabulary as the licence register.
const BANDS = [
  [iso(-41), -1, 'overdue'],
  [iso(-40), 0, 'due'],
  [iso(-33), 7, 'due'],
  [iso(-32), 8, 'soon'],
  [iso(-10), 30, 'soon'],
  [iso(-9), 31, 'current'],
  [iso(0), 40, 'current'],
];
for (const [periodEnd, days, band] of BANDS) {
  const rows = reviewStaleness([{ id: 'q', role: 'waiter' }], [rev('q', periodEnd, 4, 'issued', 'r1')], 40, TODAY);
  assert.equal(rows[0].band, band, `period ending ${periodEnd} on a 40d cycle is ${days}d out → ${band}`);
  assert.equal(rows[0].daysUntilDue, days);
}
assert.equal(reviewStaleness([{ id: 'q', role: 'waiter' }], [], 40, TODAY)[0].band, 'never', 'no issued review is its own band, not current-by-default');
assert.equal(
  reviewStaleness([{ id: 'q', role: 'waiter' }], [rev('q', iso(-1), 4, 'draft', 'r1')], 40, TODAY)[0].band,
  'never',
  'a draft has told the employee nothing — it does not stop the clock',
);

// The ranking a manager opens: never-reviewed first, then most overdue.
const board = reviewStaleness(
  [
    { id: 'z-current', role: 'waiter' },
    { id: 'x-never', role: 'waiter' },
    { id: 'y-overdue', role: 'waiter' },
  ],
  [rev('z-current', iso(-1), 4, 'issued', 'rz'), rev('y-overdue', iso(-50), 3, 'acknowledged', 'ry')],
  40,
  TODAY,
);
assert.deepEqual(board.map((r) => r.staffId), ['x-never', 'y-overdue', 'z-current'], 'staleness order, not roster order');
assert.equal(countOverdueReviews([{ id: 'x-never', role: 'w' }, { id: 'y-overdue', role: 'w' }, { id: 'z-current', role: 'w' }], [rev('y-overdue', iso(-50), 3, 'issued', 'ry'), rev('z-current', iso(-1), 4, 'issued', 'rz')], 40, TODAY), 2, 'never + overdue count, current does not');

// latestIssuedFor: the newest COMPLETED period wins; drafts never count.
const mixed = [rev('q', iso(-200), 4, 'issued', 'old'), rev('q', iso(-365), 5, 'acknowledged', 'older'), rev('q', iso(-2), 3, 'draft', 'pending')];
assert.equal(latestIssuedFor('q', mixed).id, 'old', 'the latest issued period end wins');
assert.equal(latestIssuedFor('nobody', mixed), null, 'no reviews is null, not a crash');

// Averages run over signed documents only; roles roll up people, not names.
assert.equal(avgRatingFor('q', mixed), 4.5, 'the average is (4+5)/2 of the issued reviews — the draft 3 stays out');
assert.equal(avgRatingFor('x-never', mixed), null, 'no data reads as null, never as a default 3');
assert.equal(
  avgRatingForRole('head-chef', [rev('s-b', iso(-90), 4, 'issued', 'h1'), rev('s-c', iso(-90), 5, 'acknowledged', 'h2'), rev('s-d', iso(-90), 2, 'issued', 'w1')], roster),
  4.5,
  'the kitchen reads as one group',
);
assert.equal(avgRatingForRole('waiter', [rev('s-d', iso(-90), 2, 'issued', 'w1')], roster), 2);
assert.equal(avgRatingForRole('rider', [], roster), null, 'an empty role is honest as null');

console.log('review-store: all assertions passed');
