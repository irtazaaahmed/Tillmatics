// Runnable check for rider payouts: the ONE attribution rule (till `riderName`
// text vs the roster name), that a recorded statement locks its tickets so no
// order can ever sit on two payouts, and that settlement appends exactly ONE
// payroll adjustment through the existing staff-store path — a replayed settle
// lands no second line. Money is asserted as data, not code paths.
//   node --experimental-strip-types __tests__/rider-payout-store.check.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const mem = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  },
  addEventListener: () => {},
};

/* ------------------------------ seed REAL orders ------------------------------ */
// pos:orders is stored as a bare JSON array (no envelope) by the till itself.
// Timestamps carry a date (toLocaleString, like the cashier writes) so the
// one-shot legacy-seed purge in pos-store leaves these live tickets alone.

const now = Date.now();
const ago = (mins) => now - mins * 60_000;
const stamp = (mins) => new Date(ago(mins)).toLocaleString();
let seq = 900;
const mk = (over) => ({
  items: [{ name: 'Karahi plate', qty: 1, price: 850, total: 850 }],
  total: 850,
  subtotal: 850,
  cash: 850,
  online: 0,
  card: 0,
  credit: 0,
  change: 0,
  timestamp: stamp(240),
  createdAt: ago(240),
  orderNumber: ++seq,
  tokenNumber: seq,
  orderType: 'delivery',
  paymentMethod: 'cash',
  status: 'PAID',
  ...over,
});

const o1 = mk({ id: 'ord-d1', riderName: 'kamran   ali', completedAt: ago(200), deliveryFee: 100 });
const o2 = mk({ riderName: 'Kamran Ali', completedAt: ago(180), deliveryFee: 60 });
const o3 = mk({ riderName: 'Kamran Ali', completedAt: ago(150), status: 'CANCELLED', deliveryFee: 90 });
const o4 = mk({ riderName: 'Kamran Ali', deliveryFee: 80 }); // still on the road
const o5 = mk({ riderName: 'Bilal Ahmed', completedAt: ago(120), deliveryFee: 70 }); // typed, never linked
const o6 = mk({ orderType: 'dine-in', riderName: 'Kamran Ali', completedAt: ago(110) });
const o7 = mk({ riderName: 'cashier user', deliveryFee: 120 }); // will complete mid-check
const o8 = mk({ id: 'ord-d8', riderName: 'cashier   user', completedAt: ago(200), deliveryFee: 100 }); // folded roster name
const o9 = mk({ riderName: 'Cashier User', completedAt: ago(180), deliveryFee: 60 }); // exact roster name

mem.set('pos:orders', JSON.stringify([o1, o2, o3, o4, o5, o6, o7, o8, o9]));

const { unwrap } = await import('../lib/staff-storage.ts');
const { getActivity } = await import('../lib/audit-store.ts');
const { getOrders, markOrderComplete } = await import('../lib/pos-store.ts');
const { todayISO, periodOf } = await import('../components/staff/staff-data.ts');
const { linkRider, updateRider, setRiderActive, unlinkRider, getFleetRiders } = await import('../lib/fleet-rider-store.ts');
const {
  normText,
  orderKeyOf,
  isDeliveredTicket,
  recordedOrderKeys,
  deliveredTicketsFor,
  liveDeliveryTickets,
  deliveryFeePaisa,
  pendingForRider,
  recordPayout,
  settlePayout,
  recordedUnpaidPaisa,
  settledThisMonthPaisa,
  outstandingByRider,
  getRiderPayouts,
} = await import('../lib/rider-payout-store.ts');

const payouts = () => getRiderPayouts().payouts;
const payoutAdjustments = () => {
  const raw = mem.get('rms:staff-adjustments');
  const data = raw ? unwrap(raw).data ?? [] : [];
  return data.filter((a) => String(a.note).startsWith('Rider payout'));
};

/* -------------------------------- nothing seeded ------------------------------ */

assert.equal(payouts().length, 0, 'the payout ledger starts empty — no demo statements');
assert.equal(mem.has('rms:rider-payouts'), false, 'reading the store writes nothing');
assert.equal(getOrders().length, 9, 'the seeded real orders survive hydration (date-bearing timestamps)');

/* -------------------------------- the matching rules --------------------------- */

assert.equal(normText('  KaMran   ALI '), 'kamran ali', 'attribution folds case and runs of spaces');
assert.equal(orderKeyOf(o1), 'ord-d1', 'a till id is the stable key when one exists');
assert.equal(orderKeyOf(o2), `bp-${o2.orderNumber}-${o2.createdAt}`, 'an id-less ticket is still uniquely addressable');

assert.equal(isDeliveredTicket(o1), true);
assert.equal(isDeliveredTicket(o3), false, 'a cancelled drop was never earned');
assert.equal(isDeliveredTicket({ ...o1, status: 'REFUNDED' }), false, 'refunded is not earned either');
assert.equal(isDeliveredTicket({ ...o1, status: 'REVERSED' }), false, 'nor reversed');
assert.equal(isDeliveredTicket(o4), false, 'an undelivered ticket is not earned yet');
assert.equal(isDeliveredTicket(o6), false, 'a dine-in is not a delivery no matter who is typed on it');

assert.deepEqual(deliveredTicketsFor('Kamran Ali', getOrders(), new Set()).map(orderKeyOf), [orderKeyOf(o1), orderKeyOf(o2)], 'one folded-name rule, applied in order');
assert.deepEqual(deliveredTicketsFor('', getOrders(), new Set()), [], 'a blank rider name attributes nothing — ever');
assert.deepEqual(deliveredTicketsFor('Kamran Ali', getOrders(), new Set([orderKeyOf(o1)])).map((o) => o.orderNumber), [o2.orderNumber], 'excluded keys drop out of the pool');
assert.equal(liveDeliveryTickets(getOrders()).length, 7, 'live delivery tickets keep everything except the cancelled drop and the dine-in (o1,o2,o4,o5,o7,o8,o9)');
assert.equal(deliveryFeePaisa(o1), 10000, 'the fee is what the till stamped, in whole paisa');
assert.equal(deliveryFeePaisa({ ...o1, deliveryFee: undefined }), 0, 'a ticket with no fee field is zero, not unknown');

/* ------------------------------------ the link -------------------------------- */

linkRider({ staffId: 's-cashier', vehicleType: 'motorcycle', rate: 12.5 });
const rider = getFleetRiders().riders.find((r) => r.staffId === 's-cashier');
const orders = getOrders();
const pend = pendingForRider(rider, orders, payouts());
assert.equal(pend.count, 2, 'two earned tickets match the roster name, case and spaces folded');
assert.equal(pend.paisa, 2500, 'pending = tickets x current rate (2 x 1250 paisa)');
assert.equal(recordedOrderKeys(payouts()).size, 0);

/* -------------------------------- boundary refusals ---------------------------- */

assert.equal(recordPayout('ghost', 's-manager').ok, false, 'an unlinked person cannot have a payout');
assert.match(recordPayout('ghost', 's-manager').error, /register/i);
assert.equal(recordPayout('s-cashier', 'nope').ok, false, 'the recorder must be a real staff member');
assert.match(recordPayout('s-cashier', 'nope').error, /roster/i);
assert.equal(payouts().length, 0, 'refusals wrote no payout rows');
assert.equal(mem.has('rms:rider-payouts'), false, 'and did not even create the storage key');

linkRider({ staffId: 's-manager', vehicleType: 'bicycle', rate: 0 });
assert.equal(recordPayout('s-manager', 's-admin').ok, false, 'a rate-0 rider has no per-drop pay to record');
assert.match(recordPayout('s-manager', 's-admin').error, /rate/i);

setRiderActive('s-manager', false);
assert.equal(recordPayout('s-manager', 's-admin').ok, false, 'a deactivated rider cannot start a statement');
setRiderActive('s-manager', true);
assert.equal(unlinkRider('s-manager').ok, true);

/* --------------------------- record: lock the tickets --------------------------- */

const rec = recordPayout('s-cashier', 's-manager');
assert.equal(rec.ok, true);
const p1 = rec.payout;
assert.equal(p1.count, 2);
assert.equal(p1.paisa, 2500, 'the statement foots to its own tickets at the recorded rate');
assert.equal(p1.riderName, 'Cashier User', 'the roster name is snapshotted into the money row');
assert.equal(p1.ratePaisa, 1250, 'the rate is snapshotted too — a later edit cannot move this row');
assert.deepEqual(p1.orderKeys, [orderKeyOf(o8), orderKeyOf(o9)]);
assert.equal(p1.status, 'recorded', 'recording is NOT paying — money has not moved');
assert.equal(p1.adjustmentId, null);
assert.equal(JSON.parse(mem.get('rms:rider-payouts')).v, 1, 'versioned envelope like the rest of the app');
assert.equal(payoutAdjustments().length, 0, 'recording never touches payroll');

assert.equal(pendingForRider(rider, getOrders(), payouts()).count, 0, 'locked tickets vanish from every later pending figure');
assert.equal(recordPayout('s-cashier', 's-manager').ok, false, 'nothing new — replaying the record is refused');
assert.match(recordPayout('s-cashier', 's-manager').error, /already/i);
assert.equal(payouts().length, 1, 'and the refusal added no row');

/* --------------------- a NEW drop still counts after locking -------------------- */

markOrderComplete(o7.orderNumber, o7.createdAt);
const after = getOrders().find((o) => o.orderNumber === o7.orderNumber);
assert.equal(typeof after.completedAt, 'number', 'the board marked it delivered through the real pos-store path');
const pend2 = pendingForRider(rider, getOrders(), payouts());
assert.equal(pend2.count, 1, 'only the new ticket is pending — the two locked ones can never reappear');
const p2 = recordPayout('s-cashier', 's-manager').payout;
assert.deepEqual(p2.orderKeys, [orderKeyOf(o7)]);
assert.equal(new Set(p1.orderKeys).has(orderKeyOf(o7)), false, 'the two statements share no ticket');

/* ------------------------ rate drift: frozen vs current ------------------------ */

updateRider('s-cashier', { vehicleType: 'motorcycle', rate: 20 });
const { setOrders } = await import('../lib/pos-store.ts');
const o10 = mk({ riderName: 'Cashier User', deliveryFee: 90 }); // punched open, not delivered yet
setOrders((prev) => [...prev, o10]);
markOrderComplete(o10.orderNumber, o10.createdAt); // completed AFTER the rate change
const pend3 = pendingForRider(getFleetRiders().riders.find((r) => r.staffId === 's-cashier'), getOrders(), payouts());
assert.equal(pend3.count, 1);
assert.equal(pend3.paisa, 2000, 'a FRESH pending figure prices at the CURRENT rate (2000), honestly');
assert.equal(p1.paisa, 2500, 'and the recorded statement keeps its snapshot (2 x 1250)');

/* ------------------- settle: ONE adjustment, never a second -------------------- */

assert.equal(settlePayout('nope', 's-manager').ok, false, 'unknown payout');
assert.equal(settlePayout(p1.id, 'nope').ok, false, 'the payer must be on the roster');
assert.equal(settlePayout(p1.id, 's-cashier').ok, false, 'a rider cannot pay themselves out');
assert.match(settlePayout(p1.id, 's-cashier').error, /Self-settlement/);
assert.equal(getActivity()[0].severity, 'critical', 'and the self-settle refusal is audited critical');
assert.equal(getActivity()[0].module, 'fleet');
assert.equal(payoutAdjustments().length, 0, 'every refusal landed zero payroll lines');

const st = settlePayout(p1.id, 's-manager');
assert.equal(st.ok, true);
assert.equal(st.adjustmentId, `adj-payout-${p1.id}`, 'the payout names the single adjustment that paid it');
const row1 = payouts().find((p) => p.id === p1.id);
assert.equal(row1.status, 'paid', 'paid is the terminal state');
assert.equal(row1.paidBy, 's-manager');
assert.equal(row1.adjustmentId, `adj-payout-${p1.id}`);
const adjs = payoutAdjustments();
assert.equal(adjs.length, 1, 'settling appended exactly one payroll adjustment, through the existing staff-store API');
assert.deepEqual(
  { staffId: adjs[0].staffId, type: adjs[0].type, amount: adjs[0].amount, period: adjs[0].period },
  { staffId: 's-cashier', type: 'bonus', amount: 25, period: periodOf(todayISO()) },
  'a bonus for the rider, at the statement amount (2500 paisa = Rs 25), in this month',
);

assert.equal(settlePayout(p1.id, 's-admin').ok, false, 'a paid statement is final');
assert.match(settlePayout(p1.id, 's-admin').error, /once|final/i);
assert.equal(payoutAdjustments().length, 1, 'and the replay landed no second line — double payment is impossible');

/* ---------------------------------- totals foot -------------------------------- */

assert.equal(recordedUnpaidPaisa(payouts()), p2.paisa, 'unpaid totals only the recorded rows, from their own values');
assert.equal(settledThisMonthPaisa(payouts()), 2500, 'settled this month is exactly the paid row');
assert.equal(settledThisMonthPaisa(payouts(), '2000-01'), 0, 'a month with no settlements shows zero');

const st2 = settlePayout(p2.id, 's-admin');
assert.equal(st2.ok, true);
const adjs2 = payoutAdjustments();
assert.equal(adjs2.length, 2, 'two settled statements, two payroll lines');
assert.equal(new Set(adjs2.map((a) => a.id)).size, 2, 'distinct ids — no statement shares a payout line');
assert.equal(recordedUnpaidPaisa(payouts()), 0, 'nothing left on record');
assert.equal(settledThisMonthPaisa(payouts()), 2500 + 1250, 'the month total is the sum of its rows, nothing invented');

/* -------------------------- nothing slips through the net --------------------- */

const riderRow = getFleetRiders().riders.find((r) => r.staffId === 's-cashier');
const outstanding = outstandingByRider([riderRow], getOrders(), payouts());
assert.equal(outstanding.length, 1, 'the fresh drop (o10) is still outstanding');
assert.equal(outstanding[0].count, 1);
assert.equal(outstanding[0].paisa, 2000);
assert.equal(o5.riderName, 'Bilal Ahmed');
assert.equal(deliveredTicketsFor('Kamran Ali', getOrders(), recordedOrderKeys(payouts())).length, 2, 'the typed-but-unlinked rider earns nothing on Cashier statements, and their tickets are not silently reassigned');

const log = getActivity();
assert.ok(log.some((e) => e.action === 'Recorded a rider payout' && e.module === 'fleet'), 'recording is audited');
assert.ok(log.some((e) => e.action === 'Settled a rider payout' && e.severity === 'success' && e.module === 'fleet'), 'settlement is audited at success');

console.log('rider-payout-store: all assertions passed');
