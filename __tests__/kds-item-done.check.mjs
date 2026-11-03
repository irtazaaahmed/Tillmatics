// Runnable check for the KDS item-readiness flags. Node only, no test framework:
//   node --experimental-strip-types __tests__/kds-item-done.check.mjs
// Fails if a tick leaks across tickets, if a line ticks itself, or if unticking stops
// cleaning the persisted map.
import assert from 'node:assert/strict';

const { itemDoneKey, parseItemDoneMap, withItemToggled } = await import('../lib/kds-item-done.ts');

const ticket = { orderNumber: 9, createdAt: 1_700_000_000_000 };
const other = { orderNumber: 10, createdAt: 1_700_000_000_000 };

assert.equal(itemDoneKey(ticket, 2), '9-1700000000000-2');

// Hydration never throws on junk, and only an object is trusted.
assert.deepEqual(parseItemDoneMap(null), {});
assert.deepEqual(parseItemDoneMap('not json'), {});
assert.deepEqual(parseItemDoneMap('null'), {});
assert.deepEqual(parseItemDoneMap('7'), {});
assert.deepEqual(parseItemDoneMap('{"9-1700000000000-0":true}'), { '9-1700000000000-0': true });

// Only a clicked line is ticked — a ticket that moves columns fills nothing itself.
let map = {};
map = withItemToggled(map, itemDoneKey(ticket, 1));
assert.deepEqual(map, { '9-1700000000000-1': true });
assert.equal(map[itemDoneKey(ticket, 0)], undefined, 'neighbouring line must stay un-ticked');
assert.equal(map[itemDoneKey(other, 1)], undefined, 'a flag must never read across tickets');

// Toggling off deletes the key rather than leaving a false behind to accumulate.
map = withItemToggled(map, itemDoneKey(ticket, 1));
assert.deepEqual(map, {});

console.log('kds-item-done: all checks passed');
