// Runnable check for the legacy demo-ticket purge. Node only, no test framework:
//   node --experimental-strip-types __tests__/legacy-seed-order-purge.check.mjs
// Fails if the guard stops matching the deleted seeder's leftovers, or starts matching
// a real sale — including a parked dine-in, which is the one live ticket that carries
// the same time-only timestamp shape.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { isLegacySeedOrder, upsertHeldDineInMirror, setOrders, getOrders } =
  await import('../lib/pos-store.ts');

// Field shapes lifted from the six tickets a device actually stored on 2026-10-19
// (.qoder-backups/kds-dummy-purge-20261019). The till writes `timestamp` with
// `toLocaleString()`, so the bare time is what marks a fake.
const fake = (orderNumber, timestamp, extra = {}) => ({
  orderNumber,
  tokenNumber: orderNumber,
  orderType: 'dine-in',
  paymentMethod: 'cash',
  status: 'PAID',
  kitchenStatus: 'new',
  timestamp,
  createdAt: 1_790_204_394_069 + orderNumber * 420_000,
  subtotal: 1747,
  total: 1747,
  cash: 2000,
  online: 0,
  card: 0,
  credit: 0,
  change: 253,
  items: [{ id: '1', name: 'Chicken Tikka', price: 1149, quantity: 1, total: 1149 }],
  ...extra,
});

assert.ok(isLegacySeedOrder(fake(1, '04:29 PM')), 'bare-time PAID ticket is a seed fake');
assert.ok(isLegacySeedOrder(fake(6, '3:59 PM')), 'single-digit hour and lower-case-free form still caught');

// A sale punched at the till: the date is always in the string, so no locale format of
// `toLocaleString()` can read as a fake.
assert.ok(!isLegacySeedOrder(fake(7, '10/19/2026, 4:29:54 PM')), 'en-US sale timestamp survives');
assert.ok(!isLegacySeedOrder(fake(8, '19/10/2026, 16:29:54')), 'en-GB 24-hour sale timestamp survives');
assert.ok(!isLegacySeedOrder(fake(9, '04:29 PM', { originalCredit: 0 })), 'a ticket that went through checkout is kept');

// The trap this guard has to clear: `upsertHeldDineInMirror` writes a time-only
// timestamp onto a REAL parked dine-in ticket. Built here through the live function,
// not hand-written, so the pairing with onHold is the code's own.
setOrders([]);
upsertHeldDineInMirror({
  id: 'order_1',
  invoiceLabel: 'BP-90001',
  type: 'Dine-in',
  orderType: 'dine-in',
  orderItems: [{ id: '1', name: 'Chicken Tikka', price: 100, quantity: 1, total: 100 }],
  total: 100,
  subtotal: 100,
  discountAmount: 0,
  time: '04:29',
  createdAt: 1_790_204_394_069,
  tokenNumber: 7,
  tableNumber: 'Table 09',
  waiterName: 'Bilal',
  heldBy: 'Hira',
});
const mirror = getOrders().find((o) => o.onHold === true);
assert.ok(mirror, 'the mirror row exists to test against');
assert.match(mirror.timestamp, /^\d{1,2}:\d{2}\s?[AP]M$/i, 'and it really does carry a bare time');
assert.ok(!isLegacySeedOrder(mirror), 'a parked dine-in must never be purged');

// Nothing else on the board is touched by the same rule.
setOrders([]);
const untouched = [fake(11, '10/19/2026, 9:00:00 AM'), fake(12, '10/19/2026, 9:05:00 AM')];
setOrders(untouched);
assert.equal(getOrders().filter(isLegacySeedOrder).length, 0, 'no real ticket matches');

console.log('legacy-seed-order-purge: 8 checks passed');
