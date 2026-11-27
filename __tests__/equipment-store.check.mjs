// Runnable check for the equipment servicing register.
//   node --experimental-strip-types __tests__/equipment-store.check.mjs
// `serviceState` decides what the register paints red and what a venue must
// book an engineer for. A drifted boundary silently misclassifies real assets,
// so the due-date edges are asserted as data, against local midnights.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  serviceDueDate,
  daysUntilService,
  serviceState,
  isProbeCalibrationOverdue,
  validateAsset,
  addAsset,
  recordService,
  getEquipment,
} = await import('../lib/equipment-store.ts');

// 15 Nov 2026, local midnight — same-day arithmetic must not depend on the zone.
const TODAY = new Date(2026, 10, 15);

const asset = (over = {}) => ({
  id: 'a1', name: 'Probe', category: 'measuring', location: 'Line', serial: 'SN-1', vendor: '',
  installedOn: null, serviceIntervalDays: 30, lastServicedOn: '2026-10-16',
  calibrationRequired: true, linkedCcpIds: [], status: 'operational', notes: '', ...over,
});

// --- serviceDueDate -----------------------------------------------------------
// Anchor is the last service: 2026-10-16 + 30d = 2026-11-15.
assert.equal(serviceDueDate(asset()), '2026-11-15', 'due date anchors on the last service');
// Never serviced but installed: the install date stands in, so a new unit still gets a due date.
assert.equal(serviceDueDate(asset({ lastServicedOn: null, installedOn: '2026-10-01' })), '2026-10-31',
  'install date is the fallback anchor');
assert.equal(serviceDueDate(asset({ serviceIntervalDays: null })), null, 'no interval means no due date');
assert.equal(serviceDueDate(asset({ lastServicedOn: null, installedOn: null })), null,
  'an interval with no anchor date is unscheduled');
// Month ends: 31 Jan + 28d must land on 28 Feb, not blow the calendar up.
assert.equal(serviceDueDate(asset({ lastServicedOn: '2026-01-31', serviceIntervalDays: 28 })), '2026-02-28',
  'day maths crosses month ends correctly');

// --- daysUntilService ---------------------------------------------------------
assert.equal(daysUntilService(asset({ lastServicedOn: '2026-10-16' }), TODAY), 0, 'due today is zero');
assert.equal(daysUntilService(asset({ lastServicedOn: '2026-10-15' }), TODAY), -1, 'yesterday due is negative');
assert.equal(daysUntilService(asset({ lastServicedOn: '2026-11-15', serviceIntervalDays: 90 }), TODAY), 90,
  'serviced today pushes the next due 90 days out');
assert.equal(daysUntilService(asset({ serviceIntervalDays: null }), TODAY), null, 'unscheduled has no count');

// --- serviceState (exact edges) -----------------------------------------------
assert.equal(serviceState(asset({ lastServicedOn: '2026-10-15' }), TODAY), 'overdue', 'due yesterday is overdue');
assert.equal(serviceState(asset({ lastServicedOn: '2026-10-16' }), TODAY), 'due-soon', 'due today is due, not overdue');
// DUE_SOON_DAYS = 30: 30 days out is still due-soon, 31 is ok.
assert.equal(serviceState(asset({ lastServicedOn: '2026-10-16', serviceIntervalDays: 60 }), TODAY), 'due-soon',
  '30 days out is on the due-soon edge');
assert.equal(serviceState(asset({ lastServicedOn: '2026-10-16', serviceIntervalDays: 61 }), TODAY), 'ok',
  '31 days out clears the due-soon band');
assert.equal(serviceState(asset({ lastServicedOn: '2026-11-15', serviceIntervalDays: 90 }), TODAY), 'ok',
  'serviced today with a 90d interval is fine');
assert.equal(serviceState(asset({ serviceIntervalDays: null }), TODAY), 'unscheduled', 'null interval is unscheduled');
assert.equal(serviceState(asset({ lastServicedOn: null, installedOn: null, serviceIntervalDays: 30 }), TODAY),
  'unscheduled', 'no anchor date is unscheduled, never overdue');

// --- isProbeCalibrationOverdue ------------------------------------------------
assert.equal(isProbeCalibrationOverdue(asset({ lastServicedOn: '2026-10-01' }), TODAY), true,
  'an overdue measuring instrument invalidates its readings');
assert.equal(isProbeCalibrationOverdue(asset({ lastServicedOn: '2026-11-15', serviceIntervalDays: 90 }), TODAY), false,
  'a freshly calibrated probe is not flagged');
assert.equal(isProbeCalibrationOverdue(asset({ lastServicedOn: '2026-10-01', calibrationRequired: false }), TODAY), false,
  'a fryer past service is overdue, but not a calibration breach');
assert.equal(isProbeCalibrationOverdue(asset({ lastServicedOn: '2026-10-01', serviceIntervalDays: null }), TODAY), false,
  'an unscheduled probe is a paperwork gap, not a proven-bad reading');
assert.equal(isProbeCalibrationOverdue(asset({ lastServicedOn: '2026-10-01', status: 'decommissioned' }), TODAY), false,
  'a scrapped unit backs no control point');

// --- validateAsset --------------------------------------------------------------
assert.deepEqual(validateAsset(asset()), [], 'a complete draft passes');
assert.ok(validateAsset(asset({ name: '  ' })).some((p) => /name/i.test(p)), 'blank name is refused');
assert.ok(validateAsset(asset({ serial: '' })).some((p) => /serial/i.test(p)),
  'calibration-required instruments need a serial');
assert.deepEqual(validateAsset(asset({ serial: '', calibrationRequired: false })), [],
  'a trolley does not need a serial');
assert.ok(validateAsset(asset({ serviceIntervalDays: 0 })).some((p) => /interval/i.test(p)), 'a 0-day interval is refused');
assert.ok(validateAsset(asset({ serviceIntervalDays: -5 })).some((p) => /interval/i.test(p)), 'negative is refused');
assert.ok(validateAsset(asset({ serviceIntervalDays: 3651 })).some((p) => /interval/i.test(p)), 'over ten years is a typo');
assert.deepEqual(validateAsset(asset({ serviceIntervalDays: 3650 })), [], '3650 is the top edge');
assert.deepEqual(validateAsset(asset({ serviceIntervalDays: null })), [], 'a blank interval is a legitimate choice');
assert.ok(validateAsset(asset({ installedOn: '2026-06-01', lastServicedOn: '2026-05-01' })).some((p) => /installed/i.test(p)),
  'installed-on after last service is impossible');
assert.deepEqual(validateAsset(asset({ installedOn: '2026-05-01', lastServicedOn: '2026-05-01' })), [],
  'serviced on the install day is allowed');

// --- recordService clears the overdue state -------------------------------------
const id = addAsset({
  name: 'Walk-in Chiller probe', category: 'measuring', location: 'Main Kitchen', serial: 'BRK-4471',
  calibrationRequired: true, serviceIntervalDays: 30, lastServicedOn: '2026-10-01',
});
const registered = getEquipment().assets.find((a) => a.id === id);
assert.equal(registered.name, 'Walk-in Chiller probe');
assert.equal(registered.serial, 'BRK-4471', 'the serial survives registration — certificates cite it');
assert.equal(serviceState(registered, TODAY), 'overdue', '1 Oct + 30d was 31 Oct; due as of 15 Nov');
assert.equal(recordService(id, '2026-11-15', 'staff-9'), true);
const serviced = getEquipment().assets.find((a) => a.id === id);
assert.equal(serviced.lastServicedOn, '2026-11-15', 'the service record updates');
assert.equal(serviceState(serviced, TODAY), 'due-soon', 'servicing today re-anchors: due 30d out, inside 30');
assert.equal(isProbeCalibrationOverdue(serviced, TODAY), false, 'the calibration breach is cleared');
assert.equal(recordService('no-such-asset', '2026-11-15', 'staff-9'), false, 'an unknown id changes nothing');
assert.equal(getEquipment().assets.length, 1, 'the failed write added no row');

console.log('equipment-store: all assertions passed');
