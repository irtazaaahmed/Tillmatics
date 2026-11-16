// Runnable check for what a kitchen status change does to a PARKED dine-in ticket.
//   node --experimental-strip-types __tests__/held-dine-in-status.check.mjs
// The report being pinned: hold a Dine In order, advance its stage on the KDS, and
// the ticket vanishes from the cashier's On Hold list. The hold lives in
// `pos:held-orders` and the kitchen card in the `onHold` mirror row of `pos:orders`,
// so this proves which of the two the status write actually touches.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  setOrders, getOrders, setHeldOrders, upsertHeldDineInMirror,
  setOrderKitchenStatus, markOrderComplete,
} = await import('../lib/pos-store.ts');

const line = (id, name, quantity) => ({ id, name, price: 100, quantity, total: 100 * quantity });
const heldRecord = {
  id: 'order_1',
  invoiceLabel: 'BP-90001',
  type: 'Dine-in',
  orderType: 'dine-in',
  orderItems: [line('1', 'Chicken Tikka', 1)],
  total: 100,
  subtotal: 100,
  time: '12:00',
  createdAt: 1_700_000_000_000,
  orderNumber: 90001,
  tokenNumber: 7,
  tableNumber: 'Table 09',
  heldAt: 1_700_000_000_000,
  heldBy: 'Hira',
};

// `setHeldOrders` takes an updater, so the current snapshot is readable without a
// new export.
const heldNow = () => {
  let seen = null;
  setHeldOrders((prev) => { seen = prev; return prev; });
  return seen;
};
const mirrors = () => getOrders().filter((o) => o.onHold === true);

setOrders([]);
setHeldOrders([heldRecord]);
upsertHeldDineInMirror(heldRecord);

assert.equal(heldNow().length, 1, 'the park put one row in the cashier On Hold list');
assert.equal(mirrors().length, 1, 'and one mirror row on the kitchen board');
const mirrorCreatedAt = mirrors()[0].createdAt;

for (const stage of ['preparing', 'ready', 'served']) {
  setOrderKitchenStatus(90001, mirrorCreatedAt, stage);
  assert.equal(heldNow().length, 1, `advancing to ${stage} keeps the parked ticket in On Hold`);
  assert.equal(mirrors().length, 1, `advancing to ${stage} keeps the kitchen mirror row`);
  assert.equal(mirrors()[0].kitchenStatus, stage, `${stage} landed on the mirror`);
}

// The other writer the board uses: Served / Delivered via Live Orders.
setOrderKitchenStatus(90001, mirrorCreatedAt, 'new');
markOrderComplete(90001, mirrorCreatedAt);
assert.equal(heldNow().length, 1, 'completing the ticket keeps the parked row in On Hold');
assert.equal(mirrors().length, 1, 'and the mirror survives with onHold intact');
assert.equal(mirrors()[0].onHold, true, 'the mirror is still marked as a parked ticket');
assert.ok(mirrors()[0].completedAt, 'completedAt was stamped');

console.log('held dine-in status: passed — the hold list is not what a status change clears');
