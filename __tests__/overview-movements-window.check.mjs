// Runnable check for the Overview ▸ Stock Movements card's period filter.
//   node --experimental-strip-types __tests__/overview-movements-window.check.mjs
// The card keeps only transactions whose `timestamp` falls in the same day Set the rest of the
// page uses. That join is `t.timestamp.slice(0, 10)` against `windowDays(...)` keys — if the two
// formats ever drift, the card does not error, it just goes empty. These are the assertions that
// catch the drift, plus the ordering the table promises.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { recentMovements, movementDirection } = await import('../lib/overview-stock-cards.ts');
const { windowDays } = await import('../lib/finance-rollup.ts');

const days = windowDays(6, 0, '2026-11-15');
assert.equal(days.length, 7, 'a Last 7 Days window is seven day keys');
assert.match(days[0], /^\d{4}-\d{2}-\d{2}$/, 'window keys are ISO dates');

// Both timestamp shapes the store actually writes: a live ISO stamp and a seeded batch receipt.
const shapes = ['2026-11-15T09:42:13.512Z', '2026-11-15T00:00:00'];
for (const ts of shapes) {
  assert.ok(days.includes(ts.slice(0, 10)), `${ts} must join the window by its first 10 characters`);
}

const txn = (id, timestamp, quantity) => ({ id, timestamp, quantity, itemName: `Item ${id}` });
const rows = recentMovements([txn(1, '2026-11-13T10:00:00.000Z', 5), txn(2, '2026-11-15T10:00:00.000Z', -3), txn(3, '2026-11-14T10:00:00.000Z', 1)]);
assert.deepEqual(rows.map((r) => r.id), [2, 3, 1], 'newest first');
assert.deepEqual(rows.map(movementDirection), ['Out', 'In', 'In'], 'direction comes from the signed quantity');
assert.equal(recentMovements(Array.from({ length: 9 }, (_, i) => txn(i, `2026-11-15T10:00:00.000Z`, 1))).length, 5, 'the card shows five rows');

console.log('overview-movements: window join holds for both timestamp shapes, newest-first, signed direction, five rows — all assertions passed');
