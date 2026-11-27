// Runnable check for the coupon register.
//   node --experimental-strip-types __tests__/coupon-store.check.mjs
//
// The whole point of this store is that a coupon's numbers are borrowed from
// real POS orders and its money-off is applied by the real till rule. So the
// check asserts three things: refusals write nothing, nothing is seeded, and the
// redemption figures foot to the order rows they were counted from.
//
// A stub `window` is installed BEFORE the modules load so `pos-store`'s
// `persistDiscounts` has somewhere to write — that is what lets this file prove
// the issued rule actually reaches `pos:discounts`.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const written = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (written.has(k) ? written.get(k) : null),
    setItem: (k, v) => written.set(k, String(v)),
    removeItem: (k) => written.delete(k),
    key: (i) => [...written.keys()][i] ?? null,
    get length() { return written.size; },
  },
  addEventListener: () => {},
};

const {
  normalizeCode,
  validateCoupon,
  createCoupon,
  updateCoupon,
  issueTillRule,
  setCouponLive,
  retireCoupon,
  redemptionsFor,
  redemptionTotals,
  capUsedPct,
  describeOffer,
  isWithinValidity,
  ruleIdFor,
  toPaisa,
  getCoupons,
} = await import('../lib/coupon-store.ts');

const ACTOR = 'Owner';

/* ---------------------------- nothing is seeded ---------------------------- */

assert.deepEqual(getCoupons().coupons, [], 'a fresh register holds no codes at all');

/* ----------------------- refusals write zero rows -------------------------- */

const refusals = [
  { input: { code: 'AB', label: 'Too short', type: 'percentage', percent: 10 }, why: 'a 2-character code' },
  { input: { code: '', label: 'No code', type: 'percentage', percent: 10 }, why: 'an empty code' },
  { input: { code: '!!!!', label: 'No usable characters', type: 'percentage', percent: 10 }, why: 'punctuation only' },
  { input: { code: 'TENOFF', label: '', type: 'percentage', percent: 10 }, why: 'an unnamed offer' },
  { input: { code: 'TENOFF', label: 'Ten off', type: 'percentage' }, why: 'a missing percentage' },
  { input: { code: 'TENOFF', label: 'Ten off', type: 'percentage', percent: 140 }, why: 'more than 100% off' },
  { input: { code: 'FIFTY', label: 'Fifty off', type: 'fixed', fixedAmount: 0 }, why: 'a zero money-off' },
  { input: { code: 'FIFTY', label: 'Fifty off', type: 'fixed', fixedAmount: 'abc' }, why: 'a non-numeric amount' },
  { input: { code: 'BACKWARDS', label: 'Bad window', type: 'percentage', percent: 10, startDate: '2026-12-01', endDate: '2026-11-01' }, why: 'expiry before start' },
  { input: { code: 'STALE', label: 'Expired', type: 'percentage', percent: 10, endDate: '2020-01-01' }, why: 'an expiry already past' },
  { input: { code: 'SHAPED', label: 'Bad date', type: 'percentage', percent: 10, startDate: '01/02/2027' }, why: 'a non-ISO date' },
  { input: { code: 'CAPPED', label: 'Bad cap', type: 'percentage', percent: 10, maxUses: 2.5 }, why: 'a fractional usage cap' },
  { input: { code: 'FREEBIE', label: 'Off beats the minimum', type: 'fixed', fixedAmount: 1000, minOrderAmount: 1000 }, why: 'a free ticket' },
];
for (const { input, why } of refusals) {
  const out = createCoupon(input, ACTOR);
  assert.equal(out.ok, false, `${why} must be refused`);
  assert.ok(typeof out.error === 'string' && out.error.length > 0, `${why} must come back with a reason`);
}
assert.equal(getCoupons().coupons.length, 0, 'every refusal above wrote zero rows');

/* ------------------------------- normalization ----------------------------- */

assert.equal(normalizeCode('  friday-25 '), 'FRIDAY-25');
assert.equal(normalizeCode('friday 25% off!'), 'FRIDAY-25-OFF');
assert.equal(normalizeCode('a'.repeat(40)).length, 24, 'a code is capped at 24 characters');

/* --------------------------------- creating -------------------------------- */

const made = createCoupon(
  { code: 'friday25', label: 'Friday 25% off', type: 'percentage', percent: 25, maxUses: 2 },
  ACTOR,
);
assert.equal(made.ok, true);
const coupon = made.coupon;
assert.equal(coupon.code, 'FRIDAY25', 'the stored code is the normalized one');
assert.equal(coupon.status, 'draft', 'a new code starts as a draft, not live');
assert.equal(coupon.discountId, null, 'a draft owns no till rule yet');
assert.equal(coupon.percent, 25);
assert.equal(coupon.fixedPaisa, null);
assert.equal(describeOffer(coupon), '25% off');

// A duplicate of the same code, however it is typed, is refused.
assert.equal(createCoupon({ code: ' FRIDAY-25 ', label: 'dupe', type: 'percentage', percent: 5 }, ACTOR).ok, true);
const dup = createCoupon({ code: 'friday25', label: 'again', type: 'percentage', percent: 5 }, ACTOR);
assert.equal(dup.ok, false, 'the same code cannot be issued twice');
assert.match(dup.error, /already exists/);

/* --------------------------- the till rule is real -------------------------- */

// Nothing can go live before the till can apply it.
assert.equal(setCouponLive(coupon.id, true, ACTOR).ok, false, 'an unlinked coupon cannot go live');

const issued = issueTillRule(coupon.id, ACTOR);
assert.equal(issued.ok, true);
assert.equal(issued.discountId, ruleIdFor('FRIDAY25'), 'the rule id is derived from the code');
assert.equal(getCoupons().coupons.find((c) => c.id === coupon.id).status, 'live', 'issuing makes it live');

// Re-read the row: the store returns a new object on every write, so the copy
// taken at creation still shows `discountId: null`.
const linked = getCoupons().coupons.find((c) => c.id === coupon.id);
assert.equal(linked.discountId, issued.discountId, 'the row on disk carries the rule id');

assert.equal(issueTillRule(coupon.id, ACTOR).ok, false, 'a second issue is refused');

const rules = JSON.parse(written.get('pos:discounts'));
const rule = rules.filter((d) => d.id === issued.discountId);
assert.equal(rule.length, 1, 'exactly one till rule was written for the code');
assert.equal(rule[0].name, 'Coupon FRIDAY25');
assert.equal(rule[0].type, 'percentage');
assert.equal(rule[0].value, 25);
assert.equal(rule[0].maxUses, 2);
assert.equal(rule[0].usedCount, 0, 'the register claims no usage of its own');

const fixed = createCoupon(
  { code: 'rs150', label: 'Rs 150 off a 500 bill', type: 'fixed', fixedAmount: 150, minOrderAmount: 500 },
  ACTOR,
);
assert.equal(fixed.ok, true);
assert.equal(fixed.coupon.fixedPaisa, 15000, 'money-off is stored as integer paisa');
assert.equal(fixed.coupon.minOrderPaisa, 50000);
assert.equal(describeOffer(fixed.coupon), '150 off');
issueTillRule(fixed.coupon.id, ACTOR);
const fixedRule = JSON.parse(written.get('pos:discounts')).find((d) => d.id === ruleIdFor('RS150'));
assert.equal(fixedRule.value, 150, 'the rule carries rupees, not paisa');
assert.equal(fixedRule.minOrderAmount, 500);

/* ---------------------- redemptions come from orders ----------------------- */

// No orders yet means no redemptions — not a blank, not an estimate.
assert.deepEqual(redemptionsFor(coupon, []), { count: 0, paisa: 0, lastAt: null });
assert.equal(redemptionTotals(getCoupons().coupons, []).orders, 0);

const order = (n, discountId, amount, status = 'PAID', createdAt = 1_700_000_000_000) => ({
  id: `o${n}`,
  orderNumber: n,
  createdAt,
  status,
  discountId,
  discount: { type: 'percentage', value: 25, amount },
});

const rows = [
  order(1, issued.discountId, 250, 'PAID', 1_700_000_100_000),
  order(2, issued.discountId, 120, 'PAID', 1_700_000_200_000),
  order(3, issued.discountId, 999, 'CANCELLED'),
  order(4, issued.discountId, 999, 'REVERSED'),
  order(5, ruleIdFor('RS150'), 150, 'PARTIAL'),
  order(6, 'DISC-2', 100, 'PAID'),
  order(7, undefined, 0, 'PAID'),
];

const stats = redemptionsFor(linked, rows);
assert.equal(stats.count, 2, 'only the settled tickets that name this rule count');
assert.equal(stats.paisa, toPaisa(250) + toPaisa(120), 'the given-away total is the sum of those rows');
assert.equal(stats.lastAt, 1_700_000_200_000, 'the last redemption is the newest matched row');

// An unlinked coupon is a hard zero, whatever the till has done.
const unlinked = createCoupon({ code: 'NOTILLYET', label: 'Draft only', type: 'percentage', percent: 5 }, ACTOR).coupon;
assert.deepEqual(redemptionsFor(unlinked, rows), { count: 0, paisa: 0, lastAt: null });

// Two codes sharing one rule must not count the same ticket twice.
const twin = { ...linked, id: 'cpn-twin' };
const totals = redemptionTotals([linked, twin], rows);
assert.equal(totals.perCoupon.get(linked.id).count, 2, 'each code still sees its own rule');
assert.equal(totals.orders, 2, 'the two codes sharing a rule still describe two tickets, not four');
assert.equal(totals.paisa, stats.paisa, 'the register total equals the same rows once over');
assert.equal(totals.linkedCoupons, 2, 'the twin and the code it copies are both linked');

// Across DIFFERENT rules the register total is still just the matched rows, added once.
const wholeRegister = redemptionTotals(getCoupons().coupons, rows);
assert.equal(wholeRegister.orders, 3, 'FRIDAY25\'s two tickets plus RS150\'s one');
assert.equal(wholeRegister.paisa, toPaisa(250) + toPaisa(120) + toPaisa(150), 'the money off equals those three rows');

// The usage cap is compared against real orders, and never reads above 100%.
assert.equal(capUsedPct(linked, stats), 100, '2 of a 2-use cap is fully used');
assert.equal(capUsedPct(linked, { count: 9, paisa: 0, lastAt: null }), 100, 'over-cap still shows 100%');
assert.equal(capUsedPct(fixed.coupon, stats), null, 'an uncapped code has no percentage');

/* --------------------------------- lifecycle -------------------------------- */

assert.equal(isWithinValidity(linked), true, 'a code with no dates is always in its window');
const dated = createCoupon({ code: 'FUTURECODE', label: 'Not started', type: 'percentage', percent: 10, startDate: '2999-01-01' }, ACTOR).coupon;
assert.equal(isWithinValidity(dated), false, 'a code that starts in 2999 is not open today');

assert.equal(updateCoupon(coupon.id, { ...coupon, code: 'REBRANDED', label: 'Friday 30%', type: 'percentage', percent: 30 }, ACTOR).ok, true);
assert.equal(getCoupons().coupons.find((c) => c.id === coupon.id).code, 'FRIDAY25', 'the code itself is immutable');
assert.equal(describeOffer(getCoupons().coupons.find((c) => c.id === coupon.id)), '30% off', 'the terms did change');

assert.equal(retireCoupon(coupon.id, ACTOR).ok, true);
assert.equal(retireCoupon(coupon.id, ACTOR).ok, false, 'retiring twice is refused');
assert.equal(setCouponLive(coupon.id, true, ACTOR).ok, false, 'a retired code cannot be re-opened');
assert.equal(updateCoupon(coupon.id, { code: 'FRIDAY25', label: 'x', type: 'percentage', percent: 5 }, ACTOR).ok, false, 'a retired code is not editable');
assert.equal(issueTillRule(unlinked.id, ACTOR).ok, true);
assert.equal(retireCoupon(unlinked.id, ACTOR).ok, true);
assert.equal(JSON.parse(written.get('pos:discounts')).find((d) => d.id === ruleIdFor('NOTILLYET')).active, false, 'retiring withdraws the till rule');
assert.equal(isWithinValidity(getCoupons().coupons.find((c) => c.id === unlinked.id)), false, 'a retired code is out of its window');

/* ------------------------ the envelope actually persisted ------------------ */

assert.ok(written.get('rms:coupons'), 'the register wrote its own key');
assert.match(written.get('rms:coupons'), /^\{"v":1,"data":\{"coupons":\[/, 'written through the versioned staff-storage envelope');
assert.equal(JSON.parse(written.get('rms:coupons')).data.coupons.length, getCoupons().coupons.length, 'the stored rows are the live rows');
assert.equal(
  getCoupons().coupons.every((c) => c.status !== 'retired' || c.retiredAt !== null),
  true,
  'every retired row carries the moment it was retired',
);

console.log('coupon-store: all assertions passed');
