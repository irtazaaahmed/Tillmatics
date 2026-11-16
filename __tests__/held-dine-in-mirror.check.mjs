// Runnable check for the held dine-in mirror. Node only, no test framework:
//   node --experimental-strip-types __tests__/held-dine-in-mirror.check.mjs
// Fails if the new-item diff or the dine-in-only guard regresses.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { upsertHeldDineInMirror, removeHeldDineInMirror, clearItemNewFlags, getOrders, setOrders } =
  await import('../lib/pos-store.ts');

const line = (id, name, quantity) => ({ id, name, price: 100, quantity, total: 100 * quantity });
const held = (orderItems, orderType = 'dine-in') => ({
  id: 'order_1',
  invoiceLabel: 'BP-90001',
  type: 'Dine-in',
  orderType,
  orderItems,
  total: orderItems.reduce((n, i) => n + i.total, 0),
  subtotal: orderItems.reduce((n, i) => n + i.total, 0),
  discountAmount: 0,
  time: '12:00',
  createdAt: 1_700_000_000_000,
  tokenNumber: 7,
  tableNumber: 'Table 09',
  waiterName: 'Bilal',
  heldBy: 'Hira',
});
const mirrors = () => getOrders().filter((o) => o.onHold === true);

setOrders([]);

// First hold: nothing is new, the board had never seen this ticket.
upsertHeldDineInMirror(held([line('1', 'Chicken Tikka', 1), line('13', 'Zinger Burger', 1)]));
let [mirror] = mirrors();
assert.equal(mirrors().length, 1, 'one mirror row');
assert.equal(mirror.orderNumber, 90001);
assert.equal(mirror.status, 'UNPAID');
assert.equal(mirror.kitchenStatus, 'new');
assert.deepEqual(mirror.items.map((i) => !!i.isNewItem), [false, false], 'first hold flags nothing');

// Re-hold after recall with one new product and one quantity bump.
upsertHeldDineInMirror(
  held([line('1', 'Chicken Tikka', 3), line('13', 'Zinger Burger', 1), line('22', 'Garlic Dip', 2)]),
);
mirror = mirrors()[0];
assert.equal(mirrors().length, 1, 're-hold updates the same row, never stacks a second');
assert.equal(mirror.createdAt, 1_700_000_000_000, 'createdAt survives so kitchen ticks keep working');
assert.deepEqual(
  mirror.items.map((i) => [i.id, !!i.isNewItem]),
  [
    ['1', true],
    ['13', false],
    ['22', true],
  ],
  'a quantity bump and a new product both flag; an untouched line does not',
);

// The kitchen taps the New Items bar: every marker on the ticket clears at once.
clearItemNewFlags(90001, mirror.createdAt);
assert.deepEqual(
  mirrors()[0].items.map((i) => !!i.isNewItem),
  [false, false, false],
  'acknowledging clears the whole ticket',
);

// A later hold that changes nothing must not resurrect any marker.
upsertHeldDineInMirror(
  held([line('1', 'Chicken Tikka', 3), line('13', 'Zinger Burger', 1), line('22', 'Garlic Dip', 2)]),
);
assert.deepEqual(
  mirrors()[0].items.map((i) => !!i.isNewItem),
  [false, false, false],
  'no ghost flags on an unchanged re-hold',
);

// Adding to the same ticket again re-arms the bar, for that line only.
upsertHeldDineInMirror(
  held([
    line('1', 'Chicken Tikka', 3),
    line('13', 'Zinger Burger', 1),
    line('22', 'Garlic Dip', 2),
    line('31', 'Cola', 1),
  ]),
);
assert.deepEqual(
  mirrors()[0].items.map((i) => !!i.isNewItem),
  [false, false, false, true],
  'a further addition flags only what arrived',
);
clearItemNewFlags(90001, mirrors()[0].createdAt);

// A till cart line carries no `total`; the mirror must derive it rather than
// write a PosOrderItem with a hole in it.
upsertHeldDineInMirror(held([{ id: '1', name: 'Chicken Tikka', price: 250, quantity: 2 }]));
assert.equal(mirrors()[0].items[0].total, 500, 'total derived from price × quantity');

// Takeaway and delivery are never mirrored.
for (const type of ['takeaway', 'delivery']) {
  upsertHeldDineInMirror(held([line('1', 'Chicken Tikka', 1)], type));
  assert.equal(mirrors().length, 1, `${type} hold creates no kitchen row`);
}

// Discarding the hold drops the ticket off the board.
removeHeldDineInMirror(90001);
assert.equal(mirrors().length, 0);
assert.equal(getOrders().length, 0, 'nothing else was touched');

console.log('held dine-in mirror check: passed');
