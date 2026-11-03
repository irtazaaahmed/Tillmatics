// Runnable check for the Credit Ledger's per-invoice lines. Node only:
//   node --experimental-strip-types __tests__/credit-ledger-lines.check.mjs
// The ledger used to be one row per credit MOVEMENT. It is now one line per
// credit-carrying invoice, plus every movement that names no invoice at all (a typed
// Refund, a manual Credit Added) so nothing recorded goes invisible. These asserts
// hold the four rules that make that safe: no bill is counted twice, a settlement
// that names its bills in the prose is still the invoice's line and not its own,
// an order matching no customer produces no phantom row, and the two kinds interleave
// by date rather than splitting into blocks.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { creditLedgerLines } = await import('../lib/crm-store.ts?credit-ledger-lines=1');

console.log('Running credit-ledger-lines self-check...');

// Only id / name / phone are read for matching; the rest of Customer is irrelevant here.
const ali = { id: 7, name: 'Ali Raza', phone: '03001234567' };
const noOne = { id: 8, name: 'Walk-in', phone: '03111111111' };
const customers = [ali, noOne];

const orders = [
  { orderNumber: 9, total: 995, credit: 995, status: 'UNPAID', createdAt: Date.parse('2026-10-20T10:00:00'), customerPhone: '03001234567' },
  { orderNumber: 11, total: 400, credit: 250, paidCredit: 150, status: 'PARTIAL', createdAt: Date.parse('2026-10-25T10:00:00'), phone: '3001234567' },
  { orderNumber: 12, total: 250, credit: 250, status: 'UNPAID', createdAt: Date.parse('2026-10-26T10:00:00'), customerPhone: '03999999999' },
];

const txn = (over) => ({
  id: 1, customerId: 7, date: '2026-10-21', type: 'Refund Issued', amount: 200,
  balanceAfter: 45, description: 'Refund', orderId: null, staffName: 'Majid Ali', ...over,
});
const transactions = [
  txn({}),
  txn({ id: 2, description: 'Settled 1 order: #9 PARTIAL (Rs 995)' }),
  txn({ id: 3, type: 'Credit Used', amount: -995, description: 'Order #9 credited', orderId: 9 }),
  txn({ id: 4, date: '2026-10-27', description: 'Bulk payment overage — prepaid credit' }),
];

const lines = creditLedgerLines(orders, customers, transactions);
const keys = lines.map((l) => l.key);

assert.deepEqual(
  keys,
  ['t4', 'i11', 't1', 'i9'],
  'both kinds interleaved by date — the overage on the 27th, invoice 11 on the 25th, the refund on the 21st, invoice 9 on the 20th',
);

assert.equal(lines.length, 4, 'two invoices and two no-invoice movements');
assert.ok(!keys.includes('t2'), 'the settlement naming #9 in its prose is not its own line — invoice 9 already carries it');
assert.ok(!keys.includes('t3'), 'and neither is the movement with a structured orderId');
assert.ok(!keys.includes('i12'), 'an order matching no customer produces no phantom row');

const inv = lines.find((l) => l.key === 'i9');
assert.equal(inv.invoice, 'BP-00009', 'invoice numbers use the drawer\'s own padded format');
assert.equal(inv.customerId, 7, 'matched to Ali by phone');
assert.equal(inv.amount, 995);
assert.equal(inv.balance, 995, 'nothing paid yet, so amount and balance are the whole bill');
assert.equal(inv.description, null, 'an invoice line carries no note of its own');

const partial = lines.find((l) => l.key === 'i11');
assert.equal(partial.customerId, 7, 'a short-stored phone still matches the full one');
assert.equal(partial.amount, 400, 'the credit taken does not shrink with the payment');
assert.equal(partial.balance, 250, 'and the balance is what is left owed');

const manual = lines.find((l) => l.key === 't1');
assert.equal(manual.invoice, null, 'a typed refund has no bill, so the column shows a gap');
assert.equal(manual.status, 'Refund Issued', 'and its chip is the movement type, not a bill status');
assert.equal(manual.description, 'Refund', 'its note survives — this is the audit trail');

console.log('credit-ledger-lines: 16 checks passed — no bill counted twice, no manual entry lost');
