// Runnable check for delivery zones: the config refuses anything unusable
// (blank name, duplicate name, negative fee, keyword-less zone, silly radius,
// out-of-range base coordinates) and writes zero rows when it does; usage is
// then computed live from real POS tickets and the buckets MUST foot —
// matched-per-zone + outside == every live delivery ticket, fees included.
//   node --experimental-strip-types __tests__/delivery-zones-store.check.mjs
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
// pos:orders is a bare JSON array written the way the till writes it; every
// timestamp carries a date so the legacy-seed purge leaves them alone.

const now = Date.now();
const ago = (mins) => now - mins * 60_000;
const stamp = (mins) => new Date(ago(mins)).toLocaleString();
let seq = 700;
const mk = (over) => ({
  items: [{ name: 'Biryani', qty: 1, price: 600, total: 600 }],
  total: 600,
  subtotal: 600,
  cash: 600,
  online: 0,
  card: 0,
  credit: 0,
  change: 0,
  timestamp: stamp(300),
  createdAt: ago(300),
  orderNumber: ++seq,
  tokenNumber: seq,
  orderType: 'delivery',
  paymentMethod: 'cash',
  status: 'PAID',
  deliveryFee: 0,
  ...over,
});

const d1 = mk({ deliveryAddress: 'Flat 3, DHA Phase 5, Lahore', deliveryFee: 150, completedAt: ago(200) });
const d2 = mk({ deliveryAddress: '12 DHA-5 lane 2', deliveryFee: 200 }); // still on the road
const g1 = mk({ deliveryAddress: 'House 9, Gulberg 3', deliveryFee: 100, completedAt: ago(150) });
const x1 = mk({ deliveryAddress: 'somewhere the map has never heard of', deliveryFee: 50, completedAt: ago(140) });
const dead = mk({ deliveryAddress: 'Flat 1 DHA Phase 5', deliveryFee: 999, status: 'CANCELLED' }); // never counts
const dineIn = mk({ orderType: 'dine-in', deliveryAddress: 'DHA Phase 5', deliveryFee: 0 }); // never a delivery

mem.set('pos:orders', JSON.stringify([d1, d2, g1, x1, dead, dineIn]));

const { unwrap } = await import('../lib/staff-storage.ts');
const { getActivity } = await import('../lib/audit-store.ts');
const { getOrders } = await import('../lib/pos-store.ts');
const {
  setBase,
  addZone,
  updateZone,
  setZoneActive,
  removeZone,
  matchZone,
  zoneUsage,
  getDeliveryZones,
  MAX_ZONES,
} = await import('../lib/delivery-zones-store.ts');

const zones = () => getDeliveryZones().zones;

/* -------------------------------- nothing seeded ------------------------------ */

assert.equal(getDeliveryZones().base, null, 'no kitchen coordinates are invented — the base starts unset');
assert.equal(zones().length, 0, 'no demo zones are seeded');
assert.equal(mem.has('rms:delivery-zones'), false, 'reading writes nothing');
assert.equal(matchZone('Flat 3, DHA Phase 5, Lahore', zones()), null, 'with no zones, every address is outside');

/* ------------------------------- base boundaries ------------------------------ */

assert.equal(setBase({ name: '  ', lat: 31.5, lng: 74.3 }).ok, false, 'an unnamed base is refused');
assert.equal(setBase({ name: 'Main', lat: 91, lng: 74 }).ok, false, 'latitude cannot exceed 90');
assert.equal(setBase({ name: 'Main', lat: -90.1, lng: 74 }).ok, false, 'nor fall below -90');
assert.equal(setBase({ name: 'Main', lat: 31.5, lng: 181 }).ok, false, 'longitude cannot exceed 180');
assert.equal(setBase({ name: 'Main', lat: Number.NaN, lng: 74 }).ok, false, 'non-finite coordinates are refused');
assert.equal(getDeliveryZones().base, null, 'every refusal left the base unset');
assert.equal(mem.has('rms:delivery-zones'), false, 'and wrote no storage at all');

assert.equal(setBase({ name: 'Main Kitchen', lat: 31.5204, lng: 74.3587 }).ok, true, 'real coordinates the owner typed are accepted');
assert.equal(JSON.parse(mem.get('rms:delivery-zones')).v, 1, 'versioned envelope like every house store');
assert.equal(setBase({ name: 'Second Home Kitchen', lat: 30, lng: 70 }).ok, true, 'a second set replaces — there is only ever one base');
assert.equal(getDeliveryZones().zones.length, 0, 'and touching the base never invents a zone');
setBase({ name: 'Main Kitchen', lat: 31.5204, lng: 74.3587 });

/* -------------------------------- zone refusals ------------------------------- */

assert.equal(addZone({ name: ' ', fee: 100, keywords: ['x'] }).ok, false, 'a zone needs a name');
assert.equal(addZone({ name: 'Gulberg', fee: 100, keywords: [] }).ok, false, 'a zone with no keyword can never match an order — refused as decoration');
assert.match(addZone({ name: 'Gulberg', fee: 100, keywords: ['   '] }).error, /keyword/i, 'blank keywords do not count');
assert.equal(addZone({ name: 'Gulberg', fee: -1, keywords: ['gulberg'] }).ok, false, 'a negative fee is refused');
assert.equal(addZone({ name: 'Gulberg', fee: Number.NaN, keywords: ['gulberg'] }).ok, false, 'a non-finite fee is refused');
assert.equal(addZone({ name: 'Gulberg', fee: 100, keywords: ['gulberg'], radiusKm: 0 }).ok, false, 'a zero-km ring is refused');
assert.equal(addZone({ name: 'Gulberg', fee: 100, keywords: ['gulberg'], radiusKm: 101 }).ok, false, 'a 101 km ring is refused');
assert.equal(zones().length, 0, 'not one refusal wrote a zone');

/* --------------------------------- real zones --------------------------------- */

const za = addZone({ name: 'DHA Phase 5', fee: 149.99, keywords: [' DHA Phase 5 ', 'dha phase 5', 'dha-5'], radiusKm: 4 });
assert.equal(za.ok, true);
assert.equal(za.zone.feePaisa, 14999, 'fees are whole paisa');
assert.deepEqual(za.zone.keywords, ['dha phase 5', 'dha-5'], 'keywords are folded, trimmed and de-duplicated');
assert.ok(za.zone.id.startsWith('zone-'), 'zone ids are store-generated');

const zb = addZone({ name: 'Gulberg', fee: 100, keywords: ['gulberg'], radiusKm: null });
assert.equal(zb.ok, true, 'radius is optional — no ring is drawn rather than a guessed one');
const zd = addZone({ name: 'DHA', fee: 120, keywords: ['dha'] });
assert.equal(addZone({ name: '  dha   phase 5  ', fee: 50, keywords: ['x'] }).ok, false, 'names collide case- and space-insensitively');
assert.match(addZone({ name: '  dha   phase 5  ', fee: 50, keywords: ['x'] }).error, /already exists/i);

const zOld = addZone({ name: 'Old Town', fee: 80, keywords: ['old town'] });
setZoneActive(zOld.zone.id, false);

/* ---------------------------------- matching ---------------------------------- */

assert.equal(matchZone('FLAT 3,  DHA Phase 5, Lahore', zones())?.name, 'DHA Phase 5', 'match is case/space folded');
assert.equal(matchZone('12 dha-5 lane 2', zones())?.name, 'DHA Phase 5', 'the dha-5 keyword claims it');
assert.equal(matchZone('anywhere in DHA', zones())?.name, 'DHA', 'the short-keyword zone catches a bare area name');
assert.equal(matchZone('house in dha phase 5 area', zones())?.name, 'DHA Phase 5', 'longest keyword wins — the bare DHA zone cannot steal it');
assert.equal(matchZone('Flat 1 Old Town', zones()), null, 'a paused zone never claims an order');
assert.equal(matchZone('', zones()), null, 'an empty address belongs nowhere');
assert.equal(matchZone('Gulberg 3', zones())?.name, 'Gulberg');

/* --------------------------- usage foots to its rows --------------------------- */

const orders = getOrders();
assert.equal(orders.length, 6, 'all seeded real orders survived hydration');
const u = zoneUsage(orders, zones());
assert.equal(u.liveTotal, 4, 'live delivery tickets only — the cancelled drop and the dine-in never count');
const byName = Object.fromEntries(u.rows.map((r) => [r.zone.name, r]));
assert.equal(byName['DHA Phase 5'].count, 2, 'd1 + d2 land in DHA Phase 5');
assert.equal(byName['DHA Phase 5'].deliveredCount, 1, 'd2 is still on the road — delivered counts only completedAt rows');
assert.equal(byName['DHA Phase 5'].chargedPaisa, 15000 + 20000, 'the CHARGED fee is the till stamp, not the zone price list');
assert.equal(byName['DHA Phase 5'].zone.feePaisa, 14999, 'which visibly differs from the configured fee — that gap is the point');
assert.equal(byName.Gulberg.count, 1);
assert.equal(byName['DHA'].count, 0);
assert.equal(byName['Old Town'].count, 0, 'the paused zone claims nothing, live or historical');
assert.equal(u.outside.count, 1, 'the unknown address is shown as outside, never silently dropped');
assert.equal(u.outside.chargedPaisa, 5000);

const matchedCount = u.rows.reduce((s, r) => s + r.count, 0);
const matchedPaisa = u.rows.reduce((s, r) => s + r.chargedPaisa, 0);
assert.equal(matchedCount + u.outside.count, u.liveTotal, 'matched + outside foots to every live delivery ticket');
assert.equal(matchedPaisa + u.outside.chargedPaisa, u.liveChargedPaisa, 'and the fee buckets foot to the live fee sum');
assert.equal(u.liveChargedPaisa, 15000 + 20000 + 10000 + 5000);

/* ----------------------------- edits, pause, removal ---------------------------- */

assert.equal(updateZone('nope', { fee: 10 }).ok, false, 'unknown zone');
assert.equal(updateZone(zb.zone.id, { name: '  DHA phase 5  ' }).ok, false, 'renaming into an existing name collides too');
assert.equal(updateZone(zb.zone.id, { keywords: [] }).ok, false, 'a zone can never be edited into keyword-less decoration');
assert.equal(updateZone(zb.zone.id, { name: 'Gulberg 3', fee: 110, radiusKm: 2.5 }).ok, true);
assert.equal(zones().find((z) => z.id === zb.zone.id).feePaisa, 11000, 'edits land as paisa');
assert.equal(setZoneActive('nope', true).ok, false);

const removed = removeZone(za.zone.id);
assert.equal(removed.ok, true);
assert.equal(removeZone(za.zone.id).ok, false, 'removing twice refuses — the row is gone');
removeZone(zd.zone.id); // and its short-keyword sibling, or 'dha' would still claim the row
const u2 = zoneUsage(orders, zones());
assert.equal(u2.rows.find((r) => r.zone.name === 'DHA Phase 5'), undefined, 'the removed zone leaves the table');
assert.equal(u2.outside.count, 3, 'the two DHA drops re-bucket to outside with the unknown one — usage history is never rewritten by config, only re-bucketed');
assert.equal(u2.rows.reduce((s, r) => s + r.count, 0) + u2.outside.count, u2.liveTotal, 'and the buckets still foot');

/* ----------------------------------- audit ------------------------------------ */

const log = getActivity();
assert.ok(log.some((e) => e.action === 'Set the delivery base location' && e.module === 'fleet'), 'the base is audited');
assert.ok(log.some((e) => e.action === 'Added a delivery zone' && e.module === 'fleet'), 'zones are audited');
assert.ok(log.some((e) => e.action === 'Deactivated a delivery zone' && e.module === 'fleet'), 'pausing is audited');
assert.ok(log.some((e) => e.action === 'Removed a delivery zone' && e.severity === 'warning' && e.module === 'fleet'), 'removal is audited at warning');

/* --------------------------------- the cap ------------------------------------ */
// The trail caps at 200 entries, so the audit block above runs BEFORE this
// loop: 197 more commits would age the early events out of the window.

assert.equal(zones().length <= MAX_ZONES, true);
const before = zones().length;
for (let i = zones().length; i < MAX_ZONES; i++) addZone({ name: `Filler ${i}`, fee: 1, keywords: [`filler${i}`] });
assert.equal(zones().length, MAX_ZONES, `the table holds exactly ${MAX_ZONES} zones`);
assert.equal(addZone({ name: 'One too many', fee: 1, keywords: ['overflow'] }).ok, false, 'a 201st zone is refused');
assert.match(addZone({ name: 'One too many', fee: 1, keywords: ['overflow'] }).error, new RegExp(String(MAX_ZONES)));
assert.equal(zones().length, MAX_ZONES, 'and the refusal wrote no row');
assert.ok(before < MAX_ZONES);

console.log('delivery-zones-store: all assertions passed');
