// Runnable check for the demo seeder's safety properties.
//   node --experimental-strip-types __tests__/demo-data-safety.check.mjs
//
// The failure being pinned: the seeder this replaces called
// `setOrders(() => DEFAULT_ORDERS)` — an overwrite that deleted every real
// ticket on the device. So three things must hold, and each is asserted here:
//   1. seeding APPENDS — a real ticket booked before the seed is still there after;
//   2. it seeds on one click even beside real records, and reports that the
//      figures are now mixed;
//   3. removal deletes exactly the demo rows and leaves the real ones untouched,
//      in count and in identity.
import assert from 'node:assert/strict';
import { register } from 'node:module';

// demo-data.ts imports '@/lib/pos-store' and '@/lib/inventory-store', which Node
// cannot resolve without the alias loader.
register('./ts-alias-loader.mjs', import.meta.url);

const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  addEventListener: () => {},
};
globalThis.localStorage = globalThis.window.localStorage;

const { getOrders, setOrders } = await import('../lib/pos-store.ts');
const { getInventoryState, saveExpense } = await import('../lib/inventory-store.ts');
const { getReservations } = await import('../lib/reservation-store.ts');
const { getCustomers } = await import('../lib/crm-store.ts');
const { demoIsLoaded, hasRealRecords, removeDemo, seedDemo } = await import('../lib/demo-data.ts');

const realTicket = {
  items: [{ id: 'i1', name: 'Chicken Biryani', price: 480, quantity: 1, total: 480 }],
  subtotal: 480,
  total: 480,
  cash: 480,
  card: 0,
  online: 0,
  credit: 0,
  change: 0,
  timestamp: new Date().toLocaleString('en-GB'),
  createdAt: Date.now(),
  orderNumber: 4242,
  tokenNumber: 7,
  orderType: 'dine-in',
  paymentMethod: 'cash',
  status: 'PAID',
};

// --- 0. nothing built-in may look like a booked record -----------------------
// If the stores shipped sample customers or bookings, the guard below would
// refuse to seed on every device and the feature would be dead on arrival.
assert.equal(getCustomers().length, 0, 'no sample customers on a fresh device');
assert.equal(getReservations().length, 0, 'no sample bookings on a fresh device');

// --- 1. a device with nothing booked accepts the seed, and it appends ---------
assert.equal(hasRealRecords(), false, 'an empty store must not look real');
assert.equal(demoIsLoaded(), false, 'no manifest yet');

const seeded = seedDemo();
assert.equal(seeded.ok, true, 'seeding an empty device must succeed');
assert.ok(seeded.orders > 0 && seeded.expenses > 0, 'the seed must produce rows');
assert.ok(seeded.reservations > 0, 'bookings for today must be created');
assert.ok(seeded.customers > 0, 'named guests must be created');
assert.equal(getOrders().length, seeded.orders, 'first seed holds only demo tickets');
assert.equal(getReservations().length, seeded.reservations, 'every booking landed');
assert.equal(getCustomers().length, seeded.customers, 'every guest landed');
assert.ok(
  getCustomers().some((c) => c.creditBalance < 0),
  'at least one guest must owe, or the Credit out band stays blank',
);
assert.equal(demoIsLoaded(), true, 'the manifest is written');

// --- 2. a second seed is refused while the demo set is loaded -----------------
setOrders((prev) => [...prev, realTicket]);
assert.equal(hasRealRecords(), true, 'a booked ticket is a real record');

const second = seedDemo();
assert.equal(second.ok, false, 'seeding twice must refuse');

// --- 3. removal is exact: demo rows go, the real ticket stays -----------------
const removed = removeDemo();
assert.equal(removed.orders, seeded.orders, 'removal reports the ids it created');
// One real ticket plus the whole demo set, minus exactly the demo set again.
assert.equal(getOrders().length, 1, 'only the real ticket is left');
assert.equal(getOrders()[0].orderNumber, 4242, 'and it is the same ticket');
assert.equal(getInventoryState().expenses.length, 0, 'demo cost lines all go');
assert.equal(demoIsLoaded(), false, 'the manifest is cleared');

// --- 4. beside real records it appends on ONE call, and reverses exactly ------
const mixed = seedDemo();
assert.equal(mixed.ok, true, 'one click seeds even beside real records');
assert.equal(mixed.mixed, true, 'and reports the figures are now mixed');
assert.equal(getOrders().length, 1 + mixed.orders, 'the real ticket is still there, demo appended');
assert.equal(getOrders().filter((o) => o.orderNumber === 4242).length, 1, 'not duplicated, not overwritten');

const cleared = removeDemo();
assert.equal(getOrders().length, 1, 'removing the demo leaves exactly the real ticket');
assert.equal(getOrders()[0].orderNumber, 4242, 'and it is the same one');
assert.equal(getInventoryState().expenses.length, 0, 'no demo cost line survives');
assert.equal(getReservations().length, 0, 'no demo booking survives');
assert.equal(getCustomers().length, 0, 'no demo guest survives');
assert.equal(cleared.orders, mixed.orders, 'removal reports what it deleted');
assert.equal(demoIsLoaded(), false, 'the manifest is cleared');

console.log(
  `demo-data safety: ${seeded.orders} tickets, ${seeded.expenses} cost lines, ${seeded.reservations} bookings and ${seeded.customers} guests appended and removed exactly; mixing beside a real ticket appended ${mixed.orders} more on one call and left the real one intact. OK`,
);
