// Runnable check for the reservation store. Node only, no test framework:
//   node --experimental-strip-types __tests__/reservation-store.check.mjs
// A booking must not be able to masquerade as a ticket, and a table must not be
// sold twice. These asserts pin both: the form cannot store an empty shell, the
// overlap rule catches a window that merely TOUCHES an existing hold, a seated
// party keeps its table until it is billed out, closing a booking frees the
// table before its end time, legacy rows without an end time self-heal on load,
// and the list survives reload in booking order.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const KEY = 'pos:reservations';

function makeWindow(seed = {}) {
  const data = { ...seed };
  return {
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
}

const point = (over) => ({
  id: 1, guestName: 'Ayesha', phone: '03001238950', date: '2026-11-03',
  startTime: '19:00', endTime: '21:00', partySize: 4, tableNumber: 'Table 6',
  status: 'Booked', note: '', createdAt: '', createdBy: 'Till', ...over,
});

globalThis.window = makeWindow();
globalThis.localStorage = globalThis.window.localStorage;

const {
  validateReservation, addReservation, updateReservation, deleteReservation, setReservationStatus,
  getReservations, getReservationById, holdIsLive, isHoldClosed, seatAndHandOff, takePendingSeat,
  tablesBookedInWindow, todayKey,
} = await import(`../lib/reservation-store.ts?reservation-check=1`);

const booking = (over) => ({
  guestName: 'Ayesha', phone: '03001238950', date: '2026-11-03',
  startTime: '19:00', endTime: '21:00', partySize: '4',
  tableNumber: 'Table 6', note: 'Window if possible', ...over,
});

/* ------------------------------- Rejections -------------------------------- */
assert.ok(validateReservation(booking({ guestName: '   ' })), 'blank guest name is rejected');
assert.ok(validateReservation(booking({ date: '' })), 'a booking without a date is rejected');
assert.ok(validateReservation(booking({ startTime: '' })), 'a booking without a start is rejected');
assert.ok(validateReservation(booking({ endTime: '' })), 'a booking without an end is rejected');
assert.ok(validateReservation(booking({ endTime: '18:30' })), 'an end before the start is rejected');
assert.ok(validateReservation(booking({ partySize: '0' })), 'party size 0 is rejected');
assert.equal(validateReservation(booking({})), null, 'a complete booking passes');

/* -------------------------------- Acceptance ------------------------------- */
const first = addReservation(booking({}));
assert.equal(first.ok, true, 'a valid booking is stored');
assert.equal(getReservations().length, 1, 'exactly one row after the rejects above');
if (first.ok) {
  assert.equal(first.reservation.status, 'Booked', 'a new booking starts as Booked');
  assert.equal(first.reservation.partySize, 4, 'party size is stored as a number, not the typed string');
  assert.equal(typeof first.reservation.createdBy, 'string', 'the booking records who took it');
}

// Two more rows, on other tables or other days, so the sort test cannot be
// confused by the overlap rule refusing them.
addReservation(booking({ guestName: 'Bilal', date: '2026-11-05', startTime: '20:00', endTime: '22:00' }));
addReservation(booking({ guestName: 'Carmen', startTime: '18:30', endTime: '20:30', tableNumber: 'Table 3' }));
assert.deepEqual(
  getReservations().map((r) => r.guestName),
  ['Carmen', 'Ayesha', 'Bilal'],
  'rows stay sorted by date then start, whichever order they arrive in',
);

/* --------------------------------- Status ---------------------------------- */
const carmen = getReservations()[0];
assert.equal(setReservationStatus(carmen.id, 'Seated'), true, 'a known booking can be seated');
assert.equal(getReservations()[0].status, 'Seated', 'the seated row keeps its sort position');
assert.equal(setReservationStatus(9999, 'Seated'), false, 'an unknown id changes nothing');
assert.equal(setReservationStatus(carmen.id, 'Cancelled'), true, 'a booking can be cancelled');
assert.equal(getReservations().length, 3, 'cancelling keeps the row — it is the record the table was held');

/* ------------------------------ Double-booking ------------------------------ */
// Table 6 is Ayesha's from 19:00 to 21:00. Every one of these passes an explicit
// list so the rules are proven without touching the store.
const held = getReservations();
const clash = validateReservation(booking({}), held);
assert.ok(clash, 'the same window on the same table is rejected');
assert.match(clash ?? '', /Ayesha/, 'the rejection names who already holds the table');
assert.match(clash ?? '', /19:00-21:00/, 'and quotes the window it clashes with');
assert.ok(validateReservation(booking({ startTime: '20:00', endTime: '22:00' }), held), 'a window that only OVERLAPS is rejected too');
assert.ok(validateReservation(booking({ startTime: '19:30', endTime: '20:00' }), held), 'a window contained inside a hold is rejected');
assert.equal(validateReservation(booking({ startTime: '18:00', endTime: '19:00' }), held), null, 'ending exactly when the hold starts is free');
assert.equal(validateReservation(booking({ startTime: '21:00', endTime: '22:00' }), held), null, 'starting exactly when the hold ends is free');
assert.equal(validateReservation(booking({ tableNumber: 'Table 2' }), held), null, 'a different table in the same window is fine');
assert.equal(validateReservation(booking({ tableNumber: '' }), held), null, 'a booking not tied to a table cannot clash');
assert.equal(
  validateReservation(booking({}), held.map((r) => (r.guestName === 'Ayesha' ? { ...r, status: 'Cancelled' } : r))),
  null,
  'cancelling a booking releases its table',
);
assert.equal(
  validateReservation(booking({}), held.map((r) => (r.guestName === 'Ayesha' ? { ...r, status: 'Completed' } : r))),
  null,
  'and billing it out releases it too',
);
assert.ok(
  validateReservation(booking({}), held.map((r) => (r.guestName === 'Ayesha' ? { ...r, status: 'Seated' } : r))),
  'a party that is eating still holds the table against a new booking',
);

// The writer, not just the form: the default argument is what protects a caller
// that never validated first.
const refused = addReservation(booking({ guestName: 'Duplicate', startTime: '20:00', endTime: '20:30' }));
assert.equal(refused.ok, false, 'addReservation itself refuses the overlap');
assert.equal(getReservations().length, 3, 'the refused booking was never stored');

/* ------------------------------- Persistence ------------------------------- */
const written = JSON.parse(globalThis.window.localStorage.getItem(KEY));
assert.equal(written.length, 3, 'the store writes through to localStorage on every change');
assert.equal(written[2].guestName, 'Bilal', 'the persisted order matches the in-memory order');
assert.match(todayKey(), /^\d{4}-\d{2}-\d{2}$/, 'the form default is a YYYY-MM-DD the date input accepts');

/* ------------------------------ The customer join --------------------------- */
// A booking is only useful at the till if it knows WHO is coming. The phone is
// the join key the whole CRM already uses.
const { upsertCustomer } = await import('../lib/crm-store.ts');
const imran = upsertCustomer({ name: 'Imran Shafiq', phone: '03007771234' });
const joined = addReservation(booking({
  guestName: 'Imran', phone: '0300 777 1234', date: '2026-12-01', startTime: '20:00', endTime: '22:00', tableNumber: 'Table 8',
}));
assert.equal(joined.ok, true, 'a booking for a known phone is accepted');
assert.equal(joined.ok ? joined.reservation.customerId : null, imran.id, 'it carries the CRM customer id, not just a phone');
const stranger = addReservation(booking({
  guestName: 'Walk-in', phone: '03009990000', date: '2026-12-02', startTime: '20:00', endTime: '22:00', tableNumber: 'Table 9',
}));
assert.equal(stranger.ok ? stranger.reservation.customerId : 'ERR', null, 'an unknown phone books without inventing a customer');

/* ------------------------------ The hold window ----------------------------- */
// The table is blocked only while the hold covers the clock — a 7pm booking must
// not cost the table its lunch covers, and nothing blocks before its start time.
// A seated party still opens at that start but never closes: the booked end time
// no longer bounds it, because a party that has not paid has not left.
const at = (h, m, day = 3) => new Date(2026, 10, day, h, m, 0);
const hold = point({ id: 40, date: '2026-11-03', startTime: '19:00', endTime: '21:00', tableNumber: 'Table 6' });
assert.equal(holdIsLive(hold, at(18, 59)), false, 'not live before it starts');
assert.equal(holdIsLive(hold, at(19, 0)), true, 'live at its start');
assert.equal(holdIsLive(hold, at(20, 59)), true, 'live right up to the end');
assert.equal(holdIsLive(hold, at(21, 0)), false, 'released the moment it ends');
assert.equal(holdIsLive(hold, at(19, 30, 4)), false, 'a hold only ever covers its own date');
assert.equal(holdIsLive({ ...hold, status: 'Seated' }, at(18, 20)), false, 'seated early does not take the table out of service before its window opens');
assert.equal(holdIsLive({ ...hold, status: 'Seated' }, at(18, 59)), false, 'not held right up to the minute before the start');
assert.equal(holdIsLive({ ...hold, status: 'Seated' }, at(19, 0)), true, 'the hold begins at the booked start');
assert.equal(holdIsLive({ ...hold, status: 'Seated' }, at(19, 30)), true, 'a seated party still holds the table — the hold ends at bill-out, not at Seat');
assert.equal(holdIsLive({ ...hold, status: 'Seated' }, at(21, 30)), true, 'still seated past the end time — a party that has not paid has not left');
assert.equal(holdIsLive({ ...hold, status: 'Seated' }, at(23, 59)), true, 'and it keeps holding however late the meal runs');
assert.equal(holdIsLive({ ...hold, status: 'Seated' }, at(21, 30, 4)), false, 'but the day rolling over clears a party nobody billed out');
assert.equal(holdIsLive({ ...hold, status: 'Booked' }, at(21, 30)), false, 'a no-show that never sat down stops blocking at its end time');
assert.equal(holdIsLive({ ...hold, status: 'Completed' }, at(19, 30)), false, 'billing out releases the table before its end time');
assert.equal(holdIsLive({ ...hold, status: 'Cancelled' }, at(19, 30)), false, 'cancelling releases it too');
assert.equal(holdIsLive({ ...hold, tableNumber: '' }, at(19, 30)), false, 'a booking with no table blocks nothing');

/* -------------------------------- Seat hand-off ------------------------------ */
const ayesha = getReservations().find((r) => r.guestName === 'Ayesha');
const handed = seatAndHandOff(ayesha.id);
assert.equal(handed?.status, 'Seated', 'Seat marks the booking Seated');
assert.equal(getReservationById(ayesha.id)?.status, 'Seated', 'and the store keeps that status');
assert.equal(takePendingSeat()?.id, ayesha.id, 'the hand-off reaches the till through the pending slot');
assert.equal(takePendingSeat(), null, 'drained once, so a reload does not re-open the ticket');
assert.equal(seatAndHandOff(9999), null, 'seating an unknown id does nothing');

/* ------------------------------ Edit and delete ----------------------------- */
// The subtle one: an edit must not clash with the row it is editing.
const imranBooking = getReservations().find((r) => r.guestName === 'Imran');
const edit = (over) => ({
  guestName: 'Imran', phone: '03007771234', date: '2026-12-01', startTime: '20:00', endTime: '22:00',
  partySize: '6', tableNumber: 'Table 8', note: '', ...over,
});
assert.equal(updateReservation(imranBooking.id, edit({})).ok, true, 'an edit keeps its own window — a row must not clash with itself');
assert.equal(getReservationById(imranBooking.id)?.partySize, 6, 'the edit lands in the store');
assert.equal(updateReservation(imranBooking.id, edit({ endTime: '' })).ok, false, 'an invalid edit is refused');
assert.equal(updateReservation(9999, edit({})).ok, false, 'editing an unknown id is refused');
const zara = addReservation({
  guestName: 'Zara', phone: '', date: '2026-12-01', startTime: '22:00', endTime: '23:00',
  partySize: '2', tableNumber: 'Table 8', note: '',
});
assert.equal(zara.ok, true, 'a window merely touching another hold on the same table is allowed');
assert.equal(updateReservation(zara.ok ? zara.reservation.id : 0, {
  guestName: 'Zara', phone: '', date: '2026-12-01', startTime: '21:00', endTime: '23:00',
  partySize: '2', tableNumber: 'Table 8', note: '',
}).ok, false, 'but dragging it onto the existing hold is refused');
assert.equal(getReservations().length, 6, 'nothing above added or removed a row');
assert.equal(deleteReservation(zara.ok ? zara.reservation.id : 0), true, 'Delete removes the booking');
assert.equal(getReservations().length, 5, 'and the row is gone, not left behind as Cancelled');
assert.equal(deleteReservation(9999), false, 'deleting an unknown id does nothing');

/* ----------------------- Legacy rows that predate endTime ------------------ */
const legacyWin = makeWindow({
  [KEY]: JSON.stringify([point({ id: 7, date: '2026-11-09', startTime: undefined, endTime: undefined, time: '20:00' })]),
});
globalThis.window = legacyWin;
globalThis.localStorage = legacyWin.localStorage;
const legacyMod = await import(`../lib/reservation-store.ts?legacy=1`);
const [legacy] = legacyMod.getReservations();
assert.equal(legacy.startTime, '20:00', 'a stored row keeps its single time as the start');
assert.equal(legacy.endTime, '22:00', 'and gains the two-hour hold the old rule implied');
assert.equal(legacy.time, undefined, 'the stale time key is dropped, not carried along');
assert.equal(legacyMod.addMinutes('23:00', 180), '23:59', 'a hold running past midnight clamps instead of wrapping');

/* --------------------- The booking form's table list ----------------------- */
// Both pickers keep a booked table ON the list and simply refuse to select it:
// Dine In when the hold covers the clock, the booking form when it covers the
// window being typed — and the row being edited must not block its own table.
const others = [
  point({ id: 1, tableNumber: 'Table 6' }),
  point({ id: 2, tableNumber: 'Table 7', status: 'Seated' }),
  point({ id: 3, tableNumber: 'Table 8', status: 'Completed' }),
  point({ id: 4, tableNumber: 'Table 9', status: 'Cancelled' }),
  point({ id: 5, tableNumber: 'Table 10', date: '2026-11-04' }),
  point({ id: 6, tableNumber: '' }),
];
const slot = { date: '2026-11-03', startTime: '19:00', endTime: '21:00' };
assert.deepEqual([...tablesBookedInWindow(others, slot).keys()], ['Table 6', 'Table 7'], 'an open booking or a seated party takes the table; a closed one does not');
assert.equal(tablesBookedInWindow(others, slot).get('Table 6')?.id, 1, 'the row it hands back is the booking that owns the table');
assert.equal(tablesBookedInWindow(others, slot).get('Table 7')?.status, 'Seated', 'and for a seated party it is the Seated row, not a stale booking');
assert.equal(tablesBookedInWindow(others, slot).get('Table 6')?.guestName, 'Ayesha', 'so the picker can name who holds it');
assert.deepEqual([...tablesBookedInWindow(others, { ...slot, startTime: '21:00', endTime: '22:00' }).keys()], [], 'a window that only touches the end is free');
assert.deepEqual([...tablesBookedInWindow(others, { ...slot, startTime: '18:00', endTime: '19:00' }).keys()], [], 'a window that only touches the start is free');
assert.deepEqual([...tablesBookedInWindow(others, slot, 1).keys()], ['Table 7'], 'the row being edited stays off its own block');
assert.deepEqual([...tablesBookedInWindow(others, { date: '2026-11-04', startTime: '19:00', endTime: '21:00' }).keys()], ['Table 10'], 'another day never blocks the one being typed');
assert.equal(tablesBookedInWindow(others, { date: '', startTime: '', endTime: '' }).size, 0, 'an incomplete window blocks nothing');
assert.equal(isHoldClosed(point({ status: 'Booked' })), false, 'a Booked booking is still open');
assert.equal(isHoldClosed(point({ status: 'Seated' })), false, 'a Seated booking is still open');
assert.equal(isHoldClosed(point({ status: 'Completed' })), true, 'Completed closes the hold');
assert.equal(isHoldClosed(point({ status: 'Cancelled' })), true, 'Cancelled closes the hold');

/* ------------------------- The bill closes the booking --------------------- */
// Generating the bill is what frees the table — paid, part-paid or walked out on
// account alike — and it vacates EVERY booking holding that table at that moment,
// because a re-booked table otherwise keeps showing its reservation detail.
const closeWin = makeWindow({
  [KEY]: JSON.stringify([
    point({ id: 11, tableNumber: 'Table 6' }),
    point({ id: 12, tableNumber: 'Table 7', status: 'Seated' }),
    point({ id: 13, tableNumber: 'Table 8', status: 'Completed' }),
    point({ id: 14, tableNumber: 'Table 9', status: 'Cancelled' }),
    point({ id: 15, tableNumber: 'Table 6', startTime: '12:00', endTime: '13:00' }),
    point({ id: 16, tableNumber: 'Table 11', date: '2026-11-04' }),
    point({ id: 17, tableNumber: 'Table 13' }),
    point({ id: 18, tableNumber: 'Table 13', status: 'Seated' }),
    point({ id: 19, tableNumber: 'Table 6', startTime: '19:30', endTime: '20:00' }),
  ]),
});
globalThis.window = closeWin;
globalThis.localStorage = closeWin.localStorage;
const closeMod = await import(`../lib/reservation-store.ts?close-check=1`);
const bill = (over, now = at(19, 30)) => closeMod.closeReservationsOnBill(over, now).map((r) => r.id);

assert.deepEqual(bill({ tableNumber: '' }), [], 'a ticket with no table closes nothing');
assert.deepEqual(bill({}), [], 'a ticket with neither table nor id closes nothing');
assert.deepEqual(bill({ tableNumber: 'Table 20' }), [], 'a table nobody booked is untouched');
assert.deepEqual(bill({ tableNumber: 'Table 11' }), [], 'a booking taken for another day is not tonight’s');
assert.deepEqual(bill({ reservationId: 13, tableNumber: 'Table 8' }), [], 'an already-completed booking is left alone');
assert.deepEqual(bill({ reservationId: 14, tableNumber: 'Table 9' }), [], 'a cancelled booking is not resurrected');
assert.deepEqual(bill({ reservationId: 16, tableNumber: 'Table 20' }), [], 'a stamped booking on another table closes nothing here');
assert.deepEqual(
  closeMod.getReservations().map((r) => [r.id, r.status]),
  [[15, 'Booked'], [11, 'Booked'], [12, 'Seated'], [13, 'Completed'], [14, 'Cancelled'], [17, 'Booked'], [18, 'Seated'], [19, 'Booked'], [16, 'Booked']],
  'every refusal above changed nothing, and the list kept its booking order',
);

assert.deepEqual(bill({ tableNumber: 'Table 6' }, at(19, 45)), [11, 19], 'one bill vacates every booking holding that table at that moment');
assert.equal(closeMod.getReservationById(15)?.status, 'Booked', 'the same table’s earlier window is not the one being billed');
assert.equal(closeMod.getReservationById(11)?.status, 'Completed', 'the row is kept as the record, not deleted');
assert.equal(closeMod.holdIsLive(closeMod.getReservationById(11), at(19, 45)), false, 'and its table is free at once');
assert.equal(closeMod.holdIsLive(closeMod.getReservationById(19), at(19, 45)), false, 'with the overlapping re-booking gone beside it');
assert.deepEqual(bill({ reservationId: 12, tableNumber: 'Table 7' }), [12], 'a seated party is who the bill closes');
assert.deepEqual(bill({ reservationId: 12, tableNumber: 'Table 7' }), [], 'a second bill on a closed booking closes nothing');
assert.deepEqual(bill({ tableNumber: 'Table 8' }), [], 'a table whose only booking is Completed matches nothing');
assert.deepEqual(bill({ tableNumber: 'Table 13' }), [17, 18], 'a booked and a seated overlap on one table both go on one bill');
assert.deepEqual(bill({ tableNumber: 'Table 6' }, at(12, 30)), [15], 'rung at lunch, it closes the lunch window instead');
assert.equal(closeMod.tablesBookedInWindow(closeMod.getReservations(), slot).size, 0, 'nothing left open on that day still claims a table');
const persisted = JSON.parse(globalThis.window.localStorage.getItem(KEY));
assert.equal(persisted.find((r) => r.id === 11)?.status, 'Completed', 'the closes write through to storage');
assert.equal(persisted.find((r) => r.id === 16)?.status, 'Booked', 'and a booking for another day survives every one of them');

console.log('reservation-store: 107 checks passed');
