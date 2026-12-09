// Runnable check for inventory-store persistence. Node only, no test framework:
//   node --experimental-strip-types __tests__/inventory-store-persistence.check.mjs
// The module used to be memory-only, so a supplier payment recorded on the Payments
// tab vanished on reload. These asserts fail if that regression returns — including
// the subtle one where a stored blob is loaded but a new collection's default is
// lost with it.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const KEY = 'pos:inventory-state-v2';

/** A localStorage + addEventListener shim the store can be pointed at. */
function makeWindow(seed = {}) {
  const data = { ...seed };
  const handlers = [];
  return {
    handlers,
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => {
        data[k] = String(v);
      },
      removeItem: (k) => {
        delete data[k];
      },
    },
    addEventListener: (type, fn) => {
      if (type === 'storage') handlers.push(fn);
    },
    _data: data,
  };
}

let n = 0;
const freshImport = async () => {
  // A distinct query string makes node instantiate the module again, which is the
  // only honest way to test "what does the next page load see".
  const mod = await import(`../lib/inventory-store.ts?reload=${(n += 1)}`);
  return mod;
};

/* --------------------------- first run on a device -------------------------- */

globalThis.window = makeWindow();
const first = await freshImport();
assert.ok(first.getInventoryState, 'the store loads headless');
const written = globalThis.window.localStorage.getItem(KEY);
assert.ok(written, 'the first load persists the built-in state');
const parsedFirst = JSON.parse(written);
assert.ok(Array.isArray(parsedFirst.suppliers) && parsedFirst.suppliers.length === 0, 'a fresh venue ships NO demo suppliers');
assert.equal(parsedFirst.payments.length, 0, 'no payments exist yet');

/* ------------------- a payment survives the next page load ------------------ */

const supplier = first.saveSupplier({ name: 'Fresh Produce Co', paymentTerms: 'Net 15' });
const supplierId = supplier.id;
const payment = first.recordSupplierPayment({
  supplierId,
  amount: 1234.5,
  method: 'Bank Transfer',
  reference: 'NEFT-7712',
  notes: 'Part payment',
});
assert.equal(payment.amount, 1234.5, 'the amount is stored to the paise');

const afterWrite = JSON.parse(globalThis.window.localStorage.getItem(KEY));
assert.equal(afterWrite.payments.length, 1, 'the write reached storage, not just memory');
assert.equal(afterWrite.payments[0].reference, 'NEFT-7712');

globalThis.window = makeWindow({ [KEY]: globalThis.window.localStorage.getItem(KEY) });
const reloaded = await freshImport();
const carried = reloaded.getInventoryState().payments;
assert.equal(carried.length, 1, 'the reloaded store sees the payment');
assert.equal(carried[0].id, payment.id, 'with its id intact');
assert.equal(carried[0].supplierId, supplierId);

/* ------------------- a blob from before a collection existed ---------------- */

const stale = JSON.parse(globalThis.window.localStorage.getItem(KEY));
delete stale.locations; // a collection added after this device last saved
globalThis.window = makeWindow({ [KEY]: JSON.stringify(stale) });
const afterMissing = await freshImport();
assert.ok(Array.isArray(afterMissing.getInventoryState().locations), 'an absent collection falls back to its default');
assert.equal(afterMissing.getInventoryState().payments.length, 1, 'and the rows that were stored still load');

/* ------------------------------ junk in storage ----------------------------- */

globalThis.window = makeWindow({ [KEY]: 'not json at all' });
const afterJunk = await freshImport();
assert.ok(Array.isArray(afterJunk.getInventoryState().suppliers), 'a malformed blob does not blank the module');
assert.equal(afterJunk.getInventoryState().payments.length, 0, 'it falls back to the built-in state');

/* ------------------------------ other tabs sync ----------------------------- */

globalThis.window = makeWindow({ [KEY]: JSON.stringify({ payments: [], suppliers: [] }) });
const syncing = await freshImport();
const before = syncing.getInventoryState().suppliers.length;
assert.equal(globalThis.window.handlers.length, 1, 'one storage listener is registered');

const remote = { suppliers: [{ id: 991, name: 'Remote Supplier', creditLimit: 0, paymentTerms: 'Net 30' }] };
const snapshotBefore = globalThis.window.localStorage.getItem(KEY);
globalThis.window.handlers[0]({ key: KEY, newValue: JSON.stringify(remote) });
assert.equal(syncing.getInventoryState().suppliers.length, 1, "another tab's write is applied here");
assert.equal(syncing.getInventoryState().suppliers[0].name, 'Remote Supplier');
assert.equal(
  globalThis.window.localStorage.getItem(KEY),
  snapshotBefore,
  'applying a remote write must not echo it straight back to storage',
);

// An unrelated key must be ignored entirely.
const untouched = syncing.getInventoryState().suppliers.length;
globalThis.window.handlers[0]({ key: 'pos:orders', newValue: '{"suppliers":[]}' });
assert.equal(syncing.getInventoryState().suppliers.length, untouched, 'a different key is not ours');

/* ------------------------- the undo window is real ------------------------- */

const { isPaymentLocked, PAYMENT_UNDO_WINDOW_MS } = reloaded;
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
assert.equal(PAYMENT_UNDO_WINDOW_MS, 5 * 60 * 1000);
assert.equal(isPaymentLocked({ createdAt: iso(1000) }), false, 'a fresh payment is undoable');
assert.equal(isPaymentLocked({ createdAt: iso(4 * 60 * 1000) }), false, 'still undoable at four minutes');
assert.equal(isPaymentLocked({ createdAt: iso(6 * 60 * 1000) }), true, 'locked past five minutes');
assert.equal(isPaymentLocked({}), true, 'a historical row with no createdAt counts as locked');

// The rule the UI now shows must be the rule the writer obeys — same predicate,
// not a copy that can drift.
const undoable = reloaded.recordSupplierPayment({
  supplierId,
  amount: 50,
  method: 'Cash',
  reference: 'UNDO-ME',
  notes: '',
});
assert.equal(isPaymentLocked(undoable), false);
reloaded.deleteSupplierPayment(undoable.id);
assert.equal(
  reloaded.getInventoryState().payments.some((p) => p.id === undoable.id),
  false,
  'an undoable payment is removed',
);
const paymentsInMemory = reloaded.getInventoryState().payments.length;
assert.equal(paymentsInMemory, 1, 'the undo removed the new row and left the carried one');
assert.equal(reloaded.getInventoryState().payments[0].reference, 'NEFT-7712');

// A row that loaded from storage already past its window must survive the call —
// this is the silent no-op the UI now warns about instead of triggering.
globalThis.window = makeWindow({
  [KEY]: JSON.stringify({
    suppliers: [{ id: 7, name: 'Old Supplier' }],
    payments: [
      {
        id: 401,
        supplierId: 7,
        amount: 900,
        method: 'Cash',
        date: '2026-01-01',
        createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        reference: 'ANCIENT',
        linkedReceiptIds: [],
        notes: '',
      },
    ],
  }),
});
const aged = await freshImport();
assert.equal(isPaymentLocked(aged.getInventoryState().payments[0]), true, 'a 10-minute-old row loads locked');
aged.deleteSupplierPayment(401);
assert.equal(aged.getInventoryState().payments.length, 1, 'and the delete is refused, not silently applied');
assert.equal(aged.getInventoryState().payments[0].reference, 'ANCIENT');

console.log('inventory-store-persistence: all checks passed');
