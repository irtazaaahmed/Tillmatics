// Runnable check for the rider register: nothing is seeded, every boundary
// refusal writes zero rows, the roster link is the only identity (no second
// person record), and a deactivated/unlinked rider cannot start a new payout.
// Money attribution itself is proven in rider-payout-store.check.mjs.
//   node --experimental-strip-types __tests__/fleet-rider-store.check.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

// In-memory window so the store runs its REAL localStorage paths.
const mem = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  },
  addEventListener: () => {},
};

const { unwrap } = await import('../lib/staff-storage.ts');
const { getActivity } = await import('../lib/audit-store.ts');
const { getStaffSnapshot } = await import('../lib/staff-store.ts');
const { fullName } = await import('../components/staff/staff-data.ts');
const {
  linkRider,
  updateRider,
  setRiderActive,
  unlinkRider,
  rosterName,
  getFleetRiders,
  VEHICLE_TYPES,
  DELIVERY_ROLES,
} = await import('../lib/fleet-rider-store.ts');

const rows = () => getFleetRiders().riders;

/* -------------------------------- nothing seeded ------------------------------ */

assert.equal(rows().length, 0, 'a fresh register is EMPTY — no demo fleet is ever seeded');
assert.equal(mem.has('rms:fleet-riders'), false, 'merely reading the store writes nothing');

/* --------------------------------- roster truth ------------------------------- */

assert.ok(getStaffSnapshot().some((s) => s.id === 's-cashier'), 'the check rides on a built-in login account');
assert.ok(DELIVERY_ROLES.includes('rider'), 'a roster role literally named rider counts as delivery staff');

/* -------------------------------- boundary refusals --------------------------- */

assert.equal(linkRider({ staffId: 'ghost', vehicleType: 'motorcycle', rate: 10 }).ok, false, 'a non-roster person cannot be linked');
assert.match(linkRider({ staffId: 'ghost', vehicleType: 'motorcycle', rate: 10 }).error, /roster/i);
assert.equal(linkRider({ staffId: 's-cashier', vehicleType: 'hovercraft', rate: 10 }).ok, false, 'only the listed vehicles exist');
assert.equal(linkRider({ staffId: 's-cashier', vehicleType: 'motorcycle', rate: Number.NaN }).ok, false, 'a non-finite rate is refused');
assert.equal(linkRider({ staffId: 's-cashier', vehicleType: 'motorcycle', rate: -5 }).ok, false, 'a negative rate is refused');
assert.equal(rows().length, 0, 'every refusal wrote nothing');
assert.equal(mem.has('rms:fleet-riders'), false, 'and a refusal never even created the storage key');

/* ------------------------------------ the link -------------------------------- */

const linked = linkRider({ staffId: 's-cashier', vehicleType: 'motorcycle', licensePlate: ' LEA-7421 ', rate: 12.5 });
assert.equal(linked.ok, true, 'a real roster rider links fine');
assert.equal(linked.rider.ratePaisa, 1250, 'the rate is stored as whole paisa');
assert.equal(linked.rider.licensePlate, 'LEA-7421', 'a plate is trimmed, not reformatted');
assert.equal(linked.rider.active, true);
assert.equal(rosterName('s-cashier'), fullName(getStaffSnapshot().find((s) => s.id === 's-cashier')), 'rosterName resolves through the ONE person record');
assert.equal(rosterName('ghost'), 'ghost', 'an unresolvable id falls back to the raw id, never to a made-up name');
const env = JSON.parse(mem.get('rms:fleet-riders'));
assert.equal(env.v, 1, 'stored in the versioned staff-storage envelope');
assert.equal(env.data.riders.length, 1);

const noPlate = linkRider({ staffId: 's-manager', vehicleType: 'bicycle', licensePlate: '   ', rate: 0 });
assert.equal(noPlate.ok, true, 'salary-only (rate 0) and no plate are legitimate links');
assert.equal(noPlate.rider.licensePlate, null, 'a blank plate is recorded as null, never a silent blank');
assert.equal(noPlate.rider.ratePaisa, 0);

/* --------------------------------- no duplicates ------------------------------ */

assert.equal(linkRider({ staffId: 's-cashier', vehicleType: 'car', rate: 20 }).ok, false, 'row identity IS the person — no second link');
assert.match(linkRider({ staffId: 's-cashier', vehicleType: 'car', rate: 20 }).error, /already/i);
assert.equal(rows().length, 2, 'the duplicate attempt changed nothing');
assert.equal(rows().find((r) => r.staffId === 's-cashier').vehicleType, 'motorcycle', 'and did not overwrite the live row');

/* ------------------------------------ edits ----------------------------------- */

assert.equal(updateRider('ghost', { vehicleType: 'car', rate: 5 }).ok, false, 'unknown rider cannot be edited');
assert.equal(updateRider('s-cashier', { vehicleType: 'spaceship', rate: 5 }).ok, false, 'edit validates like the link does');
assert.equal(updateRider('s-cashier', { vehicleType: 'van', licensePlate: '', rate: 15 }).ok, true);
const edited = rows().find((r) => r.staffId === 's-cashier');
assert.equal(edited.vehicleType, 'van');
assert.equal(edited.ratePaisa, 1500);
assert.equal(edited.licensePlate, null, 'clearing the plate lands null');
assert.equal(updateRider('s-cashier', { vehicleType: 'van', rate: Number.NaN }).ok, false);
assert.equal(rows().find((r) => r.staffId === 's-cashier').ratePaisa, 1500, 'a refused edit leaves the row untouched');

/* ------------------------------ park and unlink ------------------------------- */

assert.equal(setRiderActive('s-cashier', false).ok, true);
assert.equal(rows().find((r) => r.staffId === 's-cashier').active, false, 'deactivating parks the rider without erasing the link');
assert.equal(setRiderActive('ghost', true).ok, false, 'unknown rider');
assert.equal(setRiderActive('s-cashier', true).ok, true);

assert.equal(unlinkRider('s-cashier').ok, true);
assert.equal(rows().length, 1);
assert.equal(unlinkRider('s-cashier').ok, false, 'unlinking twice refuses — the row is gone');

/* ----------------------------------- audit ------------------------------------ */

const log = getActivity();
assert.ok(log.some((e) => e.action === 'Linked a rider' && e.module === 'fleet'), 'linking is audited under the fleet module');
assert.ok(log.some((e) => e.action === 'Unlinked a rider' && e.module === 'fleet' && e.severity === 'warning'), 'unlinking is audited at warning');
assert.ok(log.some((e) => e.action === 'Deactivated a rider' && e.module === 'fleet'), 'parking is audited');
assert.equal(VEHICLE_TYPES.length, 4, 'the vehicle list is what the UI offers — one source');

console.log('fleet-rider-store: all assertions passed');
