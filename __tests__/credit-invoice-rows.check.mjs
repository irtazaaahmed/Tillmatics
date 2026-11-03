// Runnable check for the customer drawer's per-invoice credit rows. Node only:
//   node --experimental-strip-types __tests__/credit-invoice-rows.check.mjs
// The credit tab was one row per MOVEMENT (Refund, Paid, Credited…), which meant a
// payment appended a line and the bill it settled kept showing its old state. It is
// now one row per INVOICE whose status and balance come from the live order. These
// asserts hold the three promises that swap makes: a fully settled bill STAYS on
// the list at zero balance rather than vanishing, a bill that never went to credit
// never appears, and `amount` still names the credit taken after part of it is paid.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { creditInvoiceRows } = await import('../lib/crm-store.ts?credit-invoice-rows=1');

console.log('Running credit-invoice-rows self-check...');

const rows = creditInvoiceRows([
  { orderNumber: 3, total: 189, credit: 189, status: 'UNPAID' },
  { orderNumber: 4, total: 189, credit: 89, paidCredit: 100, status: 'PARTIAL' },
  { orderNumber: 5, total: 189, credit: 0, paidCredit: 189, status: 'PAID' },
  { orderNumber: 6, total: 400, credit: 0, status: 'PAID' },
  { orderNumber: 7, total: 189, credit: 189, status: 'REVERSED' },
  { orderNumber: 8, total: 90, credit: -50, paidCredit: 90, status: 'PAID' },
]);

assert.deepEqual(
  rows.map((r) => r.orderNumber),
  [8, 5, 4, 3],
  'newest invoice first, and the reversed bill is not among them',
);

assert.equal(rows.length, 4, 'the four bills with credit against them, and no others');
assert.ok(!rows.some((r) => r.orderNumber === 6), 'a cash bill that never went to credit is not listed');
assert.ok(!rows.some((r) => r.orderNumber === 7), 'a reversed bill owes nothing, so it is not listed');

const unpaid = rows.find((r) => r.orderNumber === 3);
assert.deepEqual(
  unpaid,
  { orderNumber: 3, status: 'UNPAID', amount: 189, balance: 189 },
  'an untouched credit row shows the whole bill as both amount and balance',
);

const partial = rows.find((r) => r.orderNumber === 4);
assert.equal(partial.amount, 189, 'a part payment does not shrink the credit originally taken');
assert.equal(partial.balance, 89, 'and the balance is what is still owed');

const paid = rows.find((r) => r.orderNumber === 5);
assert.deepEqual(
  paid,
  { orderNumber: 5, status: 'PAID', amount: 189, balance: 0 },
  'a fully settled bill STAYS on the list at zero balance — that is the line updating, not disappearing',
);

const over = rows.find((r) => r.orderNumber === 8);
assert.equal(over.balance, 0, 'a credit driven below zero still reports nothing owed');
assert.equal(over.amount, 90, 'and its amount is the credit taken, not the negative remainder');

console.log('credit-invoice-rows: 10 checks passed — one line per invoice, settled bills stay visible at zero');
