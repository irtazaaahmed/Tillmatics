// Runnable check for the FBR e-invoice register's money math, payload rules and
// status machine. This screen reports tax: a drifted rounding rule or a legal
// transition that quietly became illegal corrupts a compliance trail without
// ever throwing, so the boundaries are asserted as data.
//   node --experimental-strip-types __tests__/einvoice-store.check.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  roundMoney,
  nextStatus,
  validateFbrFields,
  buildFbrPayload,
  queueInvoiceFromOrder,
  retryInvoice,
  markAccepted,
  markRejected,
  setFbrSettings,
  getEInvoice,
} = await import('../lib/einvoice-store.ts');

/* roundMoney: 2dp, PKR-safe, no float drift, half away from zero. */
assert.equal(roundMoney(0.1 + 0.2), 0.3, 'binary noise collapses to the exact paisa');
assert.equal(roundMoney(1.005), 1.01, 'a half-paisa price rounds away from zero');
assert.equal(roundMoney(2.674), 2.67, 'a hair under half rounds down');
assert.equal(roundMoney(-1.005), -1.01, 'refunds round away from zero too, not toward it');
assert.equal(roundMoney(123456.789), 123456.79, 'rupee-scale amounts stay exact');
assert.equal(roundMoney(10), 10, 'whole amounts are untouched');
assert.equal(roundMoney(Number.NaN), 0, 'a NaN never enters a money field');

/* nextStatus: the legal edges of the register, and every illegal jump. */
assert.equal(nextStatus('pending', true), 'queued');
assert.equal(nextStatus('pending', false), 'queued', 'pending advances on queue, not on outcome');
assert.equal(nextStatus('queued', true), 'accepted');
assert.equal(nextStatus('queued', false), 'rejected');
assert.equal(nextStatus('rejected', false), 'retrying', 'a rejected record re-queues on operator retry');
assert.equal(nextStatus('retrying', true), 'accepted');
assert.equal(nextStatus('retrying', false), 'rejected');
assert.equal(nextStatus('accepted', true), null, 'accepted is terminal');
assert.equal(nextStatus('accepted', false), null, 'accepted is terminal in both directions');

/* validateFbrFields: each rejection rule as data. */
const base = {
  sellerPin: '1234567-8',
  sellerStn: '1234567-8',
  invoiceNumber: 'BP-00001',
  invoiceDate: '2026-11-15',
  invoiceTime: '12:00:00',
  currency: 'PKR',
  lineItems: [{ description: 'Chicken Biryani', qty: 1, rate: 500, amount: 500 }],
  taxableValue: 500,
  taxAmount: 0,
  grossTotal: 500,
  localTrackingId: 'einv-x',
};
assert.deepEqual(validateFbrFields(base), [], 'a clean payload has no problems');
assert.ok(validateFbrFields({ ...base, sellerPin: '' }).some((p) => /PIN/.test(p)), 'missing PIN is a problem');
assert.ok(validateFbrFields({ ...base, sellerPin: '12-34' }).some((p) => /format/.test(p)), 'malformed PIN is a problem');
assert.ok(validateFbrFields({ ...base, sellerStn: '' }).some((p) => /STN/.test(p)), 'missing STN is a problem');
assert.ok(validateFbrFields({ ...base, taxableValue: -1, grossTotal: -1 }).some((p) => /negative/i.test(p)), 'a negative amount is a problem');
assert.ok(
  validateFbrFields({ ...base, grossTotal: 500.5 }).some((p) => /does not equal/i.test(p)),
  'gross ≠ net + gst past a paisa is a problem',
);
assert.deepEqual(validateFbrFields({ ...base, grossTotal: 500.01 }), [], 'one paisa of drift is tolerated');
assert.ok(
  validateFbrFields(base, ['BP-00001']).some((p) => /already in the register/.test(p)),
  'an invoice number collision is a problem',
);

/* buildFbrPayload: the field map carries the standard FBR names, verbatim values. */
const record = {
  id: 'einv-1',
  posOrderId: 'o1',
  invoiceNo: 'BP-00042',
  sellerPin: '',
  sellerStn: '',
  amounts: { net: 1000, gst: 50, gross: 1050 },
  status: 'pending',
  attemptedAt: Date.parse('2026-11-15T12:00:00'),
  acknowledgedAt: null,
  errorCode: null,
  errorText: null,
  lines: [{ description: 'Seekh Kabab', qty: 2, rate: 500, amount: 1000 }],
};
const payload = buildFbrPayload(record, { pin: '7654321-2', stn: '7654321-2' });
assert.equal(payload.sellerPin, '7654321-2', 'settings fill a record snapshotted before configuration');
assert.equal(payload.invoiceNumber, 'BP-00042');
assert.equal(payload.taxableValue, 1000);
assert.equal(payload.taxAmount, 50);
assert.equal(payload.grossTotal, 1050);
assert.equal(payload.localTrackingId, 'einv-1', 'the tracking id is named as local, never as an FBR ack');
assert.match(payload.invoiceDate, /^\d{4}-\d{2}-\d{2}$/);

/* The duplicate-invoice guard and the queue rules, on the live store. */
assert.equal(setFbrSettings('not-a-pin', '1234567-8').ok, false, 'a malformed PIN is refused outright');
assert.equal(setFbrSettings('1234567-8', 'short').ok, false, 'a malformed STN is refused outright');
assert.equal(setFbrSettings('1234567-8', '1234567-8').ok, true);

const order = (over = {}) => ({
  id: undefined,
  orderNumber: 501,
  createdAt: Date.now(),
  status: 'PAID',
  subtotal: 1000,
  tax: { name: 'GST', rate: 5, amount: 50 },
  total: 1050,
  items: [{ id: 'i', name: 'Karahi', price: 500, quantity: 2, total: 1000 }],
  ...over,
});

const queued = queueInvoiceFromOrder(order());
assert.equal(queued.ok, true, 'a settled, reconciling order queues');
const head = getEInvoice().records[0];
assert.equal(head.status, 'queued', 'with PIN/STN configured a fresh record queues, not pends');
assert.equal(head.amounts.gross, 1050, 'the record carries the real POS amounts');
assert.equal(head.invoiceNo, 'BP-00501', 'the register uses the receipt’s own invoice label');

const dupe = queueInvoiceFromOrder(order());
assert.equal(dupe.ok, false, 'the same order cannot be queued twice');
assert.match(dupe.error, /only once/, 'and the refusal says why');
assert.equal(queueInvoiceFromOrder(order({ orderNumber: 501, createdAt: Date.now() - 1 })).ok, false, 'same invoice number, different row — still a collision');

assert.equal(queueInvoiceFromOrder(order({ status: 'UNPAID' })).ok, false, 'an unsettled order is not an invoice');
assert.equal(queueInvoiceFromOrder(order({ total: 999 })).ok, false, 'a total that does not reconcile to net + gst is refused');
assert.equal(getEInvoice().records.length, 1, 'refusals wrote nothing');

/* Retry rules: only a rejected invoice retries; an accepted one never does. */
const second = queueInvoiceFromOrder(order({ orderNumber: 502, total: 1050 }));
assert.equal(second.ok, true);
assert.equal(markRejected(second.id, 'LOCAL', 'Connector not installed').ok, true);
assert.equal(retryInvoice(second.id).ok, true, 'a rejected invoice can be retried');
assert.equal(getEInvoice().records.find((r) => r.id === second.id).status, 'retrying');
assert.equal(retryInvoice(second.id).ok, false, 'a record already retrying is not re-retried');

assert.equal(markAccepted(head.id).ok, true, 'queued → accepted via the connector seam');
assert.equal(retryInvoice(head.id).ok, false, 'an accepted invoice is final');
assert.equal(markAccepted(head.id).ok, false, 'and cannot be accepted twice');
assert.equal(markRejected(head.id, 'X', 'y').ok, false, 'nor rejected after the fact');

console.log('einvoice-store: all assertions passed');
