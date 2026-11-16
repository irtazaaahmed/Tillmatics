import assert from 'node:assert/strict';
import { topStockValue, recentMovements, lowStockRows, movementDirection, movementLocation, STOCK_CARD_ROWS } from '../lib/overview-stock-cards.ts';

const item = (name, currentStock, unitCost, status, reorderPoint) => ({
  id: name, name, currentStock, unitCost, totalValue: currentStock * unitCost, status, reorderPoint, unit: 'kg',
});

const top = topStockValue([
  item('A', 10, 100, 'In Stock', 5),
  item('B', 5, 500, 'In Stock', 5),
  item('C', 100, 1, 'In Stock', 5),
  item('D', 2, 2000, 'In Stock', 5),
  item('E', 7, 300, 'In Stock', 5),
  item('F', 1, 1, 'In Stock', 5),
]);
assert.deepEqual(top.map((i) => i.name), ['D', 'B', 'E', 'A', 'C']);
assert.equal(top.length, STOCK_CARD_ROWS);

const txn = (id, timestamp, quantity, locationId = null) => ({ id, timestamp, quantity, locationId, unit: 'kg', itemName: `I${id}` });
const recent = recentMovements([
  txn(1, '2026-11-01T00:00:00', 5),
  txn(2, '2026-11-03T00:00:00', -2),
  txn(3, '2026-11-02T00:00:00', 7),
]);
assert.deepEqual(recent.map((t) => t.id), [2, 3, 1]);
assert.equal(recentMovements(Array.from({ length: 7 }, (_, i) => txn(i + 1, `2026-11-0${i + 1}T00:00:00`, 1))).length, STOCK_CARD_ROWS);
assert.deepEqual(recentMovements([txn(1, '2026-11-01T00:00:00', 1), txn(2, '2026-11-01T00:00:00', 1)]).map((t) => t.id), [2, 1]);

const low = lowStockRows([
  item('ok', 50, 1, 'In Stock', 10),
  item('shallow', 9, 1, 'Low Stock', 10),
  item('out', 0, 1, 'Out of Stock', 10),
  item('deep', 2, 1, 'Low Stock', 20),
  item('expired', 1, 1, 'Expired', 10),
]);
assert.deepEqual(low.map((i) => i.name), ['out', 'deep', 'shallow']);

assert.equal(movementDirection(txn(1, '2026-11-01T00:00:00', 5)), 'In');
assert.equal(movementDirection(txn(2, '2026-11-01T00:00:00', -5)), 'Out');

const locations = [{ id: 'walk-in-fridge', name: 'Walk-in Fridge' }];
assert.equal(movementLocation(txn(1, '2026-11-01T00:00:00', 1, 'Walk-in Fridge'), locations), 'Walk-in Fridge');
assert.equal(movementLocation(txn(2, '2026-11-01T00:00:00', 1, 'walk-in-fridge'), locations), 'Walk-in Fridge');
assert.equal(movementLocation(txn(3, '2026-11-01T00:00:00', 1, null), locations), '—');
assert.equal(movementLocation(txn(4, '2026-11-01T00:00:00', 1, 'Bar'), locations), 'Bar');

console.log('overview-stock-cards: all checks passed');