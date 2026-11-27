// Runnable check for the catering store: empty start (orders AND packages),
// refusals that write zero rows, totals that foot to their own rows, and the
// till link that cannot point at a ticket which does not exist.
//   node --experimental-strip-types __tests__/catering-store.check.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  addPackage,
  addCateringOrder,
  setCateringStatus,
  recordDeposit,
  setQuotedTotal,
  linkCateringOrder,
  cateringTotals,
  balanceDue,
  daysToEvent,
  isUpcoming,
  getCatering,
} = await import('../lib/catering-store.ts');

const orders = () => getCatering().orders;
const pkgs = () => getCatering().packages;

// --- Nothing is seeded: no fake events, no invented package prices -----------
assert.deepEqual(orders(), [], 'the register starts empty');
assert.deepEqual(pkgs(), [], 'packages start empty — prices are the owner’s to define');

// --- Package boundary ---------------------------------------------------------
assert.equal(addPackage({ label: '  ', perHead: 900 }).ok, false, 'an unnamed package is refused');
assert.equal(addPackage({ label: 'BBQ', perHead: 0 }).ok, false, 'a zero price is refused');
assert.equal(addPackage({ label: 'BBQ', perHead: 'cheap' }).ok, false, 'a non-number price is refused');
assert.equal(pkgs().length, 0, 'three refusals stored nothing');
const pkg = addPackage({ label: 'BBQ platter', perHead: 1200 });
assert.equal(pkg.ok, true);
assert.equal(pkgs().length, 1);
assert.equal(addPackage({ label: 'bbq PLATTER', perHead: 999 }).ok, false, 'a repeat name (case-insensitive) is refused');
assert.equal(pkgs().length, 1, 'the duplicate stored nothing');

// --- Order boundary, each refusal writing zero rows ---------------------------
const pkgId = pkgs()[0].id;
assert.equal(addCateringOrder({ customerName: '', eventDate: '2026-12-01', headcount: 40 }).ok, false, 'a nameless enquiry is refused');
assert.equal(addCateringOrder({ customerName: 'Smith', eventDate: '01/12/2026', headcount: 40 }).ok, false, 'the date must be YYYY-MM-DD');
assert.equal(addCateringOrder({ customerName: 'Smith', eventDate: '2026-12-01', headcount: 0 }).ok, false, 'zero guests is not an event');
assert.equal(addCateringOrder({ customerName: 'Smith', eventDate: '2026-12-01', headcount: 12.5 }).ok, false, 'half a guest is refused');
assert.equal(addCateringOrder({ customerName: 'Smith', eventDate: '2026-12-01', headcount: 40, packageId: 'pkg-ghost' }).ok, false, 'an unknown package cannot be ordered');
assert.equal(addCateringOrder({ customerName: 'Smith', eventDate: '2026-12-01', headcount: 40, quotedTotal: 5000, depositPaid: 6000 }).ok, false, 'a deposit above the quote is refused');
assert.equal(addCateringOrder({ customerName: 'Smith', eventDate: '2026-02-30', headcount: 40 }).ok, false, 'a shaped-but-impossible date is refused too');
assert.equal(addCateringOrder({ customerName: 'Smith', eventDate: '2026-12-01', headcount: 40, eventTime: '25:00' }).ok, false, 'a service time out of range is refused');
assert.equal(orders().length, 0, 'eight refusals stored not one row');

const made = addCateringOrder({
  customerName: 'Smith wedding',
  phone: '0300-111 2201',
  eventDate: '2026-12-01',
  eventTime: '19:00',
  headcount: 40,
  packageId: pkgId,
  quotedTotal: 50000,
  depositPaid: 10000,
});
assert.equal(made.ok, true);
const smith = orders()[0];
assert.equal(smith.status, 'quote', 'a new event starts as a quote, never as a confirmed sale');
assert.equal(smith.orderNumber, null, 'no till link until one is verified');
assert.equal(smith.phone, '03001112201', 'phones normalize like reservations');

// --- Money rules on the stored row --------------------------------------------
assert.equal(recordDeposit(smith.id, 5000).ok, false, 'a deposit is only ever recorded UP to what was taken');
assert.equal(recordDeposit(smith.id, 60000).ok, false, 'above the quote is refused');
assert.equal(smith.depositPaid, 10000, 'the refusals changed nothing');
assert.equal(recordDeposit(smith.id, 20000).ok, true);
assert.equal(orders()[0].depositPaid, 20000);
assert.equal(setQuotedTotal(smith.id, 15000).ok, false, 'a quote cannot drop below the money already taken');
assert.equal(balanceDue(orders()[0]), 30000, 'balance is pure arithmetic: 50000 − 20000');

// --- The till link must resolve to a real pos:orders record -------------------
// In this headless run the till register holds no orders, so EVERY link is a
// refusal — which is exactly the guarantee: a linked sale cannot be typed in.
assert.equal(linkCateringOrder(smith.id, 999999).ok, false, 'a number with no ticket behind it is refused');
assert.match(linkCateringOrder(smith.id, 999999).error, /No till ticket/i, 'and the refusal says why');
assert.equal(linkCateringOrder(smith.id, 'x').ok, false, 'a non-number is refused');
assert.equal(orders()[0].orderNumber, null, 'a refused link stores nothing');

// --- Lifecycle -----------------------------------------------------------------
assert.equal(setCateringStatus(smith.id, 'confirmed').ok, true);
assert.equal(setCateringStatus(smith.id, 'confirmed').ok, false, 'setting the same status twice is a no-op refusal');
assert.equal(setCateringStatus('cat-ghost', 'confirmed').ok, false, 'unknown rows refuse');
assert.equal(setCateringStatus(smith.id, 'cancelled').ok, true);
assert.equal(recordDeposit(smith.id, 25000).ok, false, 'money is not taken against a cancelled event');
assert.equal(orders()[0].depositPaid, 20000, 'and the refusal left the row alone');
assert.equal(setCateringStatus(smith.id, 'confirmed').ok, true, 'reopening is allowed — a wrong Cancel is human');

// --- Day maths comes from lib/batch-expiry (local midnights) --------------------
const TODAY = new Date(2026, 10, 15); // 15 Nov 2026
assert.equal(daysToEvent({ ...smith, eventDate: '2026-11-15' }, TODAY), 0, 'today reads day zero');
assert.equal(daysToEvent({ ...smith, eventDate: '2026-11-27' }, TODAY), 12, 'twelve nights out');
assert.equal(daysToEvent({ ...smith, eventDate: '2026-11-14' }, TODAY), -1, 'yesterday is negative, not hidden');
assert.equal(isUpcoming({ ...smith, eventDate: '2026-11-14' }, TODAY), false, 'a past date is not upcoming');
assert.equal(isUpcoming({ ...smith, eventDate: '2026-12-01', status: 'cancelled' }, TODAY), false, 'cancelled is never upcoming');
assert.equal(isUpcoming({ ...smith, eventDate: '2026-12-01', status: 'confirmed' }, TODAY), true);

// --- Totals foot to their own rows ----------------------------------------------
const t = cateringTotals(orders(), TODAY);
const open = orders().filter((o) => o.status !== 'cancelled');
assert.equal(t.openOrders, open.length);
assert.equal(t.depositsCollected, open.reduce((n, o) => n + o.depositPaid, 0), 'deposits = sum of stored depositPaid');
assert.equal(t.quotedAgreed, open.reduce((n, o) => n + (o.quotedTotal ?? 0), 0));
assert.equal(
  t.balanceOutstanding,
  open.reduce((n, o) => n + (o.quotedTotal === null ? 0 : Math.max(0, o.quotedTotal - o.depositPaid)), 0),
  'balance = per-row quote − deposit',
);
assert.equal(t.upcomingCovers, t.upcomingEvents === 0 ? 0 : open.filter((o) => isUpcoming(o, TODAY)).reduce((n, o) => n + o.headcount, 0));

// An unquoted order is NOT zero — it is absent from the money sums.
const un = addCateringOrder({ customerName: 'Verbatim', eventDate: '2026-12-24', headcount: 12 });
assert.equal(un.ok, true);
assert.equal(balanceDue(orders().find((o) => o.id === un.order.id)), null, 'unquoted has no balance figure');
const t2 = cateringTotals(orders(), TODAY);
assert.equal(t2.unquotedOpen, 1, 'and the screen is told one order is unquoted');

console.log('catering-store: all assertions passed');
