// Runnable check for the waitlist store: an empty start, refusals that write
// zero rows, and every wait figure footing to the stored timestamps.
//   node --experimental-strip-types __tests__/waitlist-store.check.mjs
// The screen's whole promise is that no number is typed by hand — longest wait,
// average wait, covers standing are all arithmetic over queuedAt / seatedAt /
// leftAt. If that arithmetic drifts, the queue lies about the floor.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  addToWaitlist,
  seatParty,
  markGone,
  waitingRows,
  peopleWaiting,
  longestWaitMins,
  sameLocalDay,
  waitToSeatMins,
  averageWaitToSeatMins,
  getWaitlist,
  MAX_WAITLIST_PARTY,
} = await import('../lib/waitlist-store.ts');

const MIN = 60_000;
const parties = () => getWaitlist().parties;

// --- Starts empty: nothing seeded, no fake walk-ins --------------------------
assert.deepEqual(parties(), [], 'the queue starts empty');

// --- Refusals at the store boundary, each writing ZERO rows ------------------
assert.equal(addToWaitlist({ name: '   ', partySize: 2 }).ok, false, 'an unnamed party is refused');
assert.equal(addToWaitlist({ name: 'Ali', partySize: 0 }).ok, false, 'zero guests is not a party');
assert.equal(addToWaitlist({ name: 'Ali', partySize: 'abc' }).ok, false, 'a non-number is refused');
assert.equal(addToWaitlist({ name: 'Ali', partySize: 2.5 }).ok, false, 'half a guest is refused');
assert.equal(addToWaitlist({ name: 'Ali', partySize: MAX_WAITLIST_PARTY + 1 }).ok, false, 'a monster party is refused');
assert.match(
  addToWaitlist({ name: 'Ali', partySize: MAX_WAITLIST_PARTY + 1 }).error,
  /Catering/i,
  'and the refusal points at the right screen',
);
assert.equal(parties().length, 0, 'five refusals stored not one row');

// --- A real add: every figure is a stored timestamp, not a typed claim -------
const added = addToWaitlist({ name: 'Bilal', phone: '0300-111 2201', partySize: 4, note: 'high chair' });
assert.equal(added.ok, true);
const bilal = parties()[0];
assert.equal(bilal.status, 'waiting', 'a new row is waiting');
assert.ok(Number.isFinite(bilal.queuedAt) && bilal.queuedAt > 0, 'the clock starts on its own');
assert.equal(bilal.seatedAt, null);
assert.equal(bilal.leftAt, null);
assert.equal(bilal.seatedTable, null, 'no table is claimed for a party still standing');
assert.equal(bilal.phone, '03001112201', 'the phone is normalized like a reservation phone');
assert.equal(typeof bilal.addedBy, 'string', 'the row knows who wrote it');

// --- Queue arithmetic foots to its own rows ----------------------------------
assert.equal(waitingRows(parties()).length, 1);
assert.equal(peopleWaiting(parties()), 4, 'covers waiting is the sum of the waiting rows');
assert.equal(longestWaitMins(parties(), Date.now() + 25 * MIN), 25, 'the front of the queue ages from its own queuedAt');
assert.equal(longestWaitMins([], Date.now()), null, 'an empty queue has no wait, not a zero wait');

// --- seat / gone: one close-out per row, refusals change nothing -------------
assert.equal(seatParty('wl-nope', 'Table 2').ok, false, 'an unknown row cannot be seated');
assert.equal(seatParty(bilal.id, '   ').ok, false, 'seating needs the table it actually happened at');
assert.equal(parties()[0].status, 'waiting', 'the refused seat changed nothing');
assert.equal(seatParty(bilal.id, 'Table 2').ok, true);
assert.equal(parties()[0].status, 'seated');
assert.ok(Number.isFinite(parties()[0].seatedAt), 'the seat stamps its own clock');
assert.equal(parties()[0].seatedTable, 'Table 2');
assert.match(seatParty(bilal.id, 'Table 3').error, /closed out/i, 'a seated row is closed — no double seat');
assert.match(markGone(bilal.id).error, /closed out/i, 'and it cannot walk out afterwards');
assert.equal(parties()[0].seatedTable, 'Table 2', 'the refused writes left the row untouched');

const second = addToWaitlist({ name: 'Sara', partySize: 3 });
assert.equal(second.ok, true);
assert.equal(markGone(second.party.id).ok, true);
assert.equal(parties().find((p) => p.id === second.party.id).status, 'gone');
assert.ok(parties().find((p) => p.id === second.party.id).leftAt > 0, 'a walk-out keeps its own clock');
assert.equal(peopleWaiting(parties()), 0, 'closed rows leave the covers count');
assert.equal(waitingRows(parties()).length, 0, 'the queue itself shows none');

// --- Pure helpers over synthetic rows: the maths, asserted as data -----------
const NOW = Date.parse('2026-11-15T12:00:00');
const row = (id, extra) => ({
  id,
  name: id,
  phone: '',
  partySize: 2,
  note: '',
  status: 'waiting',
  queuedAt: NOW - 30 * MIN,
  seatedAt: null,
  leftAt: null,
  seatedTable: null,
  addedBy: 'tester',
  seatedBy: null,
  ...extra,
});

assert.equal(waitToSeatMins(row('a', { status: 'seated', seatedAt: NOW - 10 * MIN })), 20, '20 minutes from the row’s own two stamps');
assert.equal(waitToSeatMins(row('b')), null, 'a still-waiting row has no completed wait');

const day = new Date(NOW);
assert.equal(sameLocalDay(NOW, day), true, 'noon today is today');
assert.equal(sameLocalDay(NOW - 20 * 3600_000, day), false, 'yesterday evening is not today');

const mixed = [
  row('s1', { status: 'seated', seatedAt: NOW - 5 * MIN }), // waited 25
  row('s2', { status: 'seated', seatedAt: NOW - 2 * MIN }), // waited 28
  row('g1', { status: 'gone', leftAt: NOW - 1 * MIN }), // waited 29
  row('w1'), // still waiting — counts in nothing closed
  row('old', { status: 'seated', queuedAt: NOW - 3 * 24 * 3600_000, seatedAt: NOW - 3 * 24 * 3600_000 + 10 * MIN }), // closed days ago
];
assert.equal(averageWaitToSeatMins(mixed, day), 27, 'mean of the 25/28/29 waits that CLOSED today');
assert.equal(averageWaitToSeatMins([row('w1')], day), null, 'nothing closed today reads null, not zero');
assert.equal(peopleWaiting(mixed), 2, 'one waiting row of 2 guests is the standing total');

console.log('waitlist-store: all assertions passed');
