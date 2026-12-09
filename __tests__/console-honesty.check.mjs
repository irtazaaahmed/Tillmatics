// Source guard for the two rebuilt consoles: the fiction must stay gone.
//   node --experimental-strip-types __tests__/console-honesty.check.mjs
//
// Blocks `... * .../` and `// ...` comments are stripped before the
// absence-assertions run, so a screen can DOCUMENT what it deleted (honest
// history in the header) while the check still proves no executable code and
// no rendered metric label reintroduces it. Three things must hold:
//   1. rider-console has no timer-driven position simulation and no Leaflet —
//      nothing in the app receives a location feed, so a moving marker can
//      only ever be a setInterval drawing;
//   2. neither console renders a tip / gratuity / star-rating / performance
//      metric — orders carry no tip field, no server id and no coordinates;
//   3. waiter-console occupancy goes through the SHARED `heldOrderByTable`
//      rule (so it can never disagree with components/foh/tables.tsx), and the
//      rider console re-uses the payout store's attribution functions instead
//      of writing a second riderName match.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const strip = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/\r/g, '');

const waiter = strip(readFileSync('components/foh/waiter-console.tsx', 'utf8'));
const rider = strip(readFileSync('components/foh/rider-console.tsx', 'utf8'));

/** Every static `label="…"` the screens render (Metric captions, chips, cols). */
const labels = (src) => [...src.matchAll(/label="([^"]*)"/g)].map((m) => m[1]);
assert.ok(labels(waiter).length >= 4 && labels(rider).length >= 4, 'label extraction finds the real metric captions');

const BANNED_LABEL_WORDS =
  /\b(tips?|gratuity|star|stars|rating|pool|attentiveness|performance|revenue|earnings|online|ping|gps|eta|distance|served today per)\b/i;

for (const [name, list] of [['waiter-console', labels(waiter)], ['rider-console', labels(rider)]]) {
  for (const label of list) {
    assert.ok(
      !BANNED_LABEL_WORDS.test(label),
      `${name} must not render a fabricated metric — found label "${label}"`,
    );
  }
}

/* 1 — the rider console is a data board, not a simulator. */
const intervals = [...rider.matchAll(/setInterval\(([^;]*)\);/g)].map((m) => m[1].replace(/\s+/g, ' '));
assert.deepEqual(
  intervals,
  ['() => setNow(Date.now()), 30_000'],
  'the only interval is the elapsed-clock tick that keeps SLA/overtime honest — no simulation loop',
);
assert.ok(!/\bsetTimeout\b/.test(rider), 'rider-console has no deferred simulation either');
assert.ok(!/requestAnimationFrame/.test(rider), 'rider-console has no animation loop');
assert.ok(!/leaflet/i.test(rider), 'rider-console imports no Leaflet — orders carry no coordinates to plot');
assert.ok(!/\bMarker\b|\bPolyline\b|L\.map/.test(rider), 'no map primitives survive in rider-console');
for (const banned of ['INITIAL_RIDERS', 'INITIAL_ORDERS', 'RESTAURANT', 'RatingStars', 'LiveMap', 'movingRiders']) {
  assert.ok(!rider.includes(banned), `rider-console fixture identifier "${banned}" is gone`);
}
assert.ok(!/\briderName\b\s*===/.test(rider), 'rider-console does not hand-roll a raw riderName equality match');
assert.ok(!/toLowerCase\(\)\.replace\(/.test(rider), 'rider-console does not re-implement the name folding itself');
assert.ok(/from '@\/lib\/rider-payout-store'/.test(rider), 'rider-console derives from the payout store');
assert.ok(/\bdeliveredTicketsFor\b/.test(rider) && /\bpendingForRider\b/.test(rider), 'rider-console imports the ONE attribution rule');
assert.ok(/\bnormText\b/.test(rider), 'any out-for-delivery match re-uses the store\'s own normText folding');
assert.ok(/\brecordedUnpaidPaisa\b/.test(rider), 'payouts-owed figure comes from the payout store function');
assert.ok(/\borderOvertimeMinutes\b/.test(rider), 'the delivery SLA comes from the persisted business settings');

/* 2 — the waiter console is a floor board off the shared occupancy rule. */
assert.ok(
  /import\s*\{[^}]*\bheldOrderByTable\b[^}]*\}\s*from\s*'@\/lib\/pos-store'/s.test(waiter),
  'waiter-console imports the shared heldOrderByTable helper',
);
assert.ok(/heldOrderByTable\(heldOrders\)/.test(waiter), 'waiter-console computes occupancy WITH heldOrderByTable(heldOrders)');
assert.ok(!/\bof heldOrders\b/.test(waiter), 'waiter-console builds no private loop over the held-orders list');
assert.ok(!/new Map<string, PosHeldOrder>/.test(waiter), 'waiter-console keeps no second table→held-order map');
for (const banned of ['tipsToday', 'TipPool', 'poolShare', 'attentiveness', 'avgServiceMins', 'EarningsPanel', 'PerformancePanel', 'DEFAULT_SECTIONS', 'WAITERS', 'rating:']) {
  assert.ok(!waiter.includes(banned), `waiter-console fixture identifier "${banned}" is gone`);
}
const waiterIntervals = [...waiter.matchAll(/setInterval\(([^;]*)\);/g)].map((m) => m[1].replace(/\s+/g, ' '));
assert.deepEqual(
  waiterIntervals,
  ['() => setNow(Date.now()), 30_000'],
  'the only interval is the elapsed-clock tick for held-order wait times — no simulated tick feed',
);
assert.ok(
  /itemDoneKey[\s\S]*KDS_ITEM_DONE_KEY|KDS_ITEM_DONE_KEY[\s\S]*itemDoneKey/.test(waiter),
  'kitchen ticks are read through the real lib/kds-item-done helpers, not a private store',
);

/* 3 — screens read stores and never write audits themselves. */
assert.ok(!/logActivity/.test(waiter) && !/logActivity/.test(rider), 'neither console imports logActivity — store mutators audit');
assert.ok(/\b(?:EmptyState|EmptyPanel)\b/.test(waiter) && /\b(?:EmptyState|EmptyPanel)\b/.test(rider), 'both consoles render an honest empty state');
assert.ok(!/\bMath\.random\b/.test(waiter) && !/\bMath\.random\b/.test(rider), 'no console invents values');

console.log('console-honesty: all guards passed');
