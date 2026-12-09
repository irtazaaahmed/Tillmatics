// Run: node --experimental-strip-types __tests__/crm-screens-source.check.mjs
// Source guards for the two CRM screens' honesty contract. They fail if:
//   1. the coupon screen ever reads usage off the till's per-rule counter (nothing
//      in the app writes it — incrementDiscountUsage has no callers) instead of
//      counting settled POS orders through the coupon store's derived helpers;
//   2. either screen starts importing logActivity (every store mutator already
//      writes its own audit entry; a screen-side second entry would double-count);
//   3. either screen grows a tip / gratuity / per-waiter metric — no PosOrder
//      field backs any of them, so any such figure could only be invented;
//   4. the screens bypass the stores and touch the storage keys directly.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const clean = (p) => readFileSync(p, 'utf8').replace(/\r/g, '');
const coupons = clean('components/crm/coupons-screen.tsx');
const feedback = clean('components/crm/feedback-screen.tsx');

/* 1 — redemptions are counted from tickets, never from a dead counter. */
assert.match(coupons, /redemptionTotals\(coupons, orders\)/, 'the coupon register totals redemptions from the order list');
assert.match(coupons, /import \{[^}]*usePosOrders[^}]*\} from '@\/lib\/pos-store'/, 'the order list itself is read from the POS store');
assert.match(coupons, /from '@\/lib\/coupon-store'/, 'usage figures come through the coupon store');
assert.ok(!coupons.includes('usedCount'), 'the till\'s unused per-rule counter appears nowhere on the screen');
assert.ok(!coupons.includes('incrementDiscountUsage'), 'the dead usage counter is never invoked');
assert.ok(!coupons.includes('DISC-coupon-'), 'the coupon namespace is minted by the store (ruleIdFor), never hand-rolled on the screen');
assert.match(coupons, /issueTillRule/, 'issuing a till rule goes through the coupon store');
assert.match(clean('lib/coupon-store.ts'), /DISC-coupon-\$\{code\}/, 'the store still owns the DISC-coupon- namespace the till picker filters on');

/* 2 — no screen-side audit writes; the stores own that path. */
for (const [name, src] of [['coupons-screen', coupons], ['feedback-screen', feedback]]) {
  assert.ok(!src.includes('logActivity'), `${name} must not import or call logActivity`);
  assert.ok(!src.includes('audit-store'), `${name} must not import the audit store`);
}

/* 3 — no tip, gratuity, or per-waiter metric is rendered. */
const words = /tip|gratuit|waiter|service score/i;
const metricLabels = (src) => [...src.matchAll(/<(?:Metric|StatCard)\s[^>]*?label="([^"]*)"/gs)].map((m) => m[1]);
assert.ok(metricLabels(coupons).length >= 4 && metricLabels(feedback).length >= 8, 'both screens render their metric strips');
for (const label of [...metricLabels(coupons), ...metricLabels(feedback)]) {
  assert.ok(!words.test(label), `metric label "${label}" would display an unsupported figure`);
}
// The word "tip" may only ever appear inside the sentence declaring it is NOT shown.
for (const [name, src] of [['coupons-screen', coupons], ['feedback-screen', feedback]]) {
  for (const m of src.matchAll(/[^\n]*\b(?:tip|tips|gratuity|gratuities)\b[^\n]*/gi)) {
    assert.match(m[0], /no record of|never|not (shown|recorded)/i, `${name} mentions tips without disclaiming them: ${m[0]}`);
  }
}

/* 4 — screens read and write only through the stores' own surfaces. */
assert.match(feedback, /useFeedback\(\)|useFeedback\(\)/, 'feedback rows are read through the CRM store hook');
assert.ok(feedback.includes('useFeedback') && feedback.includes('useComplaints'), 'both tables come from crm-store hooks');
assert.ok(!/localStorage/.test(coupons) && !/localStorage/.test(feedback), 'neither screen touches storage directly');
assert.match(feedback, /feedbackStats\(|complaintStats\(/, 'headline figures are the log module\'s derived stats');
assert.match(feedback, /COMPLAINT_MOVES\[c\.status\]/, 'complaint moves are offered only from the log\'s transition table');
assert.ok(!feedback.includes('review-store'), 'staff performance reviews stay a separate concern');

console.log('crm-screens-source: all honesty guards passed');
