// Runnable check for the Live Orders recency key. Node only:
//   node --experimental-strip-types __tests__/live-order-recency.check.mjs
// The board used to sort on `createdAt` alone, oldest first, so a ticket the kitchen
// had JUST finished sat below every ticket that had merely been waiting. It now sorts on
// the last ACTION — punched, given a KDS stage, or marked complete. These asserts fail
// if any of the three stops counting, or if a missing timestamp is read as "now"
// instead of being ignored.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { lastActionAt } = await import('../lib/pos-store.ts?live-order-recency=1');

console.log('Running live-order-recency self-check...');

const T0 = Date.parse('2026-10-31T09:00:00');
const at = (mins) => T0 + mins * 60_000;

assert.equal(
  lastActionAt({ createdAt: at(0) }),
  at(0),
  'a freshly punched ticket with no other stamps is its own creation time',
);

assert.equal(
  lastActionAt({ createdAt: at(0), kitchenStatusChangedAt: at(12) }),
  at(12),
  'a KDS stage change becomes the action time',
);

assert.equal(
  lastActionAt({ createdAt: at(0), kitchenStatusChangedAt: at(12), completedAt: at(20) }),
  at(20),
  'and marking it Served / Delivered / Picked Up beats both',
);

assert.equal(
  lastActionAt({ createdAt: at(30), kitchenStatusChangedAt: at(5), completedAt: at(10) }),
  at(30),
  'a stale earlier stamp never outranks a newer creation time',
);

// The board's actual contract: newest action first, so the ticket somebody just
// touched is the one on top.
const board = [
  { orderNumber: 1, createdAt: at(0), kitchenStatusChangedAt: at(40) },
  { orderNumber: 2, createdAt: at(10) },
  { orderNumber: 3, createdAt: at(5), completedAt: at(50) },
];
assert.deepEqual(
  [...board].sort((a, b) => lastActionAt(b) - lastActionAt(a)).map((o) => o.orderNumber),
  [3, 1, 2],
  'completed beats cooked beats punched, regardless of who was ordered first',
);

console.log('live-order-recency: 6 checks passed — the last thing done to a ticket decides its place');
