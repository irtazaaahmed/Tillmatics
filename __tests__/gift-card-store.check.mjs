// Runnable check for the gift-card store. Node only, no test framework:
//   node --experimental-strip-types __tests__/gift-card-store.check.mjs
// The whole point of this module is that a card never holds money of its own — the
// CRM credit ledger does. These asserts fail if a card is ever created without
// exactly one ledger row, if voiding double-posts, or if the two stores drift.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const store = await import('../lib/gift-card-store.ts');
const crm = await import('../lib/crm-store.ts');

const { validateIssue, makeCardCode, cardTotals, issueGiftCard, voidGiftCard, getGiftCards } = store;

/* ------------------------------ input rules ------------------------------- */

assert.equal(validateIssue({ phone: '', amount: 500 }), 'Enter the recipient phone number.');
assert.equal(validateIssue({ phone: 'abc', amount: 500 }), 'Enter the recipient phone number.');
assert.equal(validateIssue({ phone: '03001234567', amount: 0 }), 'Card value must be more than Rs 0.');
assert.equal(validateIssue({ phone: '03001234567', amount: -200 }), 'Card value must be more than Rs 0.');
assert.equal(validateIssue({ phone: '03001234567', amount: NaN }), 'Card value must be more than Rs 0.');
assert.equal(validateIssue({ phone: '03001234567', amount: 20_000_000 }), 'Card value is too large.');
assert.equal(validateIssue({ phone: '0300 123 4567', amount: 2000 }), null, 'formatted phone + real amount is valid');

// A code is only useful if it cannot collide with one already issued.
const fixedRandom = () => 0.1111;
assert.equal(makeCardCode(new Set(), fixedRandom), 'GC-1999-1999', 'an injected source makes the code reproducible');
const fallback = makeCardCode(new Set(['GC-1999-1999']), fixedRandom);
assert.notEqual(fallback, 'GC-1999-1999', 'a taken code is never handed back');
assert.match(fallback, /^GC-\d{8}$/, 'the exhausted loop falls to the timestamp tail, not to a duplicate');

/* ------------------------- issue → exactly one row ------------------------- */

const phone = '+92 300-5551212';
const before = crm.getCreditTransactions().length;
const issued = issueGiftCard({ phone, name: 'Gift Receiver', amount: 2500, note: 'Birthday' });

assert.equal(issued.ok, true, `issue must succeed, got ${issued.ok === false ? issued.error : ''}`);
const card = issued.card;
assert.equal(crm.getCreditTransactions().length, before + 1, 'one card posts exactly one ledger row');
assert.equal(card.txnId, issued.txn.id, 'the card points at the row it posted');
assert.equal(issued.txn.type, 'Credit Added');
assert.equal(issued.txn.amount, 2500, 'the ledger stores the signed delta, positive for prepaid credit');

const holder = crm.findCustomerByPhone('+923005551212');
assert.ok(holder, 'the recipient is found by the normalized phone');
assert.equal(holder.creditBalance, 2500, 'the value is spendable at the till, in the customer record');
assert.equal(holder.name, 'Gift Receiver');

/* ------------------------ a second card reuses them ------------------------ */

const second = issueGiftCard({ phone, amount: 1000 });
assert.equal(second.ok, true);
assert.equal(crm.findCustomerByPhone('+923005551212').id, holder.id, 'no duplicate customer row per phone');
assert.equal(crm.findCustomerByPhone('+923005551212').creditBalance, 3500, 'both cards stack in the wallet');
assert.notEqual(second.card.code, card.code, 'codes differ');

/* ------------------------------ totals math -------------------------------- */

assert.deepEqual(cardTotals(getGiftCards()), {
  issuedValue: 3500,
  outstanding: 3500,
  voidedValue: 0,
  activeCount: 2,
  voidedCount: 0,
});

/* --------------------------- void reverses, once --------------------------- */

const voided = voidGiftCard(card.code, 'Card never handed over');
assert.equal(voided.ok, true);
assert.equal(voided.card.status, 'Void');
assert.equal(crm.findCustomerByPhone('+923005551212').creditBalance, 1000, 'void claws back only that card');
assert.equal(crm.getCreditTransactions().filter((t) => t.type === 'Credit Used').length, 1, 'one reversal row');

const again = voidGiftCard(card.code, 'double void attempt');
assert.equal(again.ok, false, 'a void card cannot be voided again');
assert.equal(crm.findCustomerByPhone('+923005551212').creditBalance, 1000, 'and the refusal moves no money');

const totals = cardTotals(getGiftCards());
assert.equal(totals.outstanding, 1000);
assert.equal(totals.voidedValue, 2500);
assert.equal(totals.activeCount, 1);
assert.equal(totals.voidedCount, 1);

/* --------------------- a refused ledger leaves no card --------------------- */

crm.updateCustomer(crm.findCustomerByPhone('+923005551212').id, { status: 'Blacklisted' });
const cardsBefore = getGiftCards().length;
const blocked = issueGiftCard({ phone, amount: 700 });
assert.equal(blocked.ok, false, 'blacklisted recipients are refused by the ledger');
assert.equal(getGiftCards().length, cardsBefore, 'and the refusal creates no card record');

console.log('gift-card-store: all checks passed');
