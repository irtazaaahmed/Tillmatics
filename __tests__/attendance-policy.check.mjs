// Runnable check for the attendance policy math: node __tests__/attendance-policy.check.mjs
// Plain assertions, no framework — this file is not part of the app.

import assert from 'node:assert/strict';
import { register } from 'node:module';
import {
  absenceCutIndex,
  absenceDayCut,
  eachDate,
  leaveQuotaUsage,
  overlappingLeave,
  paidLeaveKeySet,
  paidSplitOfRequest,
  policyForMember,
  quotaExhaustedKeys,
} from '../lib/attendance-policy.ts';

register('./ts-alias-loader.mjs', import.meta.url);
const { DEFAULT_ATTENDANCE_POLICY } = await import('../components/staff/staff-data.ts');

let ran = 0;
const test = (name, fn) => {
  fn();
  ran += 1;
  console.log(`  ok  ${name}`);
};

const policy = DEFAULT_ATTENDANCE_POLICY; // annual 12 · sick 8 · emergency 3 · absence 1.0
const req = (o) => ({
  id: o.id ?? Math.random().toString(36).slice(2),
  staffId: o.staffId ?? 'st-1',
  type: o.type ?? 'sick',
  from: o.from,
  to: o.to ?? o.from,
  reason: '',
  status: o.status ?? 'approved',
  paid: o.paid ?? true,
});
const att = (o) => ({
  id: o.id ?? Math.random().toString(36).slice(2),
  staffId: o.staffId ?? 'st-1',
  date: o.date,
  status: o.status ?? 'absent',
  clockIn: o.clockIn ?? null,
  clockOut: o.clockOut ?? null,
  totalHours: o.totalHours ?? 0,
  overtimeHours: 0,
  note: '',
});

/* --------------------------------- dates ---------------------------------- */

test('eachDate is inclusive and handles a single day', () => {
  assert.deepEqual(eachDate('2026-03-01', '2026-03-03'), ['2026-03-01', '2026-03-02', '2026-03-03']);
  assert.deepEqual(eachDate('2026-03-05', '2026-03-05'), ['2026-03-05']);
});

test('eachDate survives a reversed range and clamps an absurd one', () => {
  assert.deepEqual(eachDate('2026-03-03', '2026-03-01'), eachDate('2026-03-01', '2026-03-03'));
  assert.equal(eachDate('2026-01-01', '2030-01-01').length, 366);
  assert.deepEqual(eachDate('', ''), []);
  assert.deepEqual(eachDate('not-a-date', '2026-03-01'), []);
});

/* ------------------------------- leave quota ------------------------------- */

test('inside the allowance every approved paid day is paid', () => {
  const leave = [req({ type: 'sick', from: '2026-04-01', to: '2026-04-05' })];
  const paid = paidLeaveKeySet(leave, policy);
  assert.equal(paid.size, 5);
  assert.equal(quotaExhaustedKeys(leave, policy).size, 0);
});

test('an employee allowance replaces the company one', () => {
  const leave = [req({ type: 'sick', from: '2026-04-01', to: '2026-04-10' })]; // 10 days
  assert.equal(paidLeaveKeySet(leave, policy).size, 8, 'the company default pays 8 of 10');

  const raised = policyForMember(policy, { sickLeaveQuota: 12 });
  assert.equal(paidLeaveKeySet(leave, raised).size, 10, 'their own 12 pays all of it');
  assert.equal(leaveQuotaUsage(leave, raised, 'st-1', '2026').sick.left, 2);

  // 0 is a real answer ("this person gets no paid sick leave"), not "unset".
  assert.equal(paidLeaveKeySet(leave, policyForMember(policy, { sickLeaveQuota: 0 })).size, 0);
});

test('a blank or nonsense allowance falls back instead of unpaid-ing everything', () => {
  assert.equal(policyForMember(policy, {}), policy, 'field never set');
  assert.equal(policyForMember(policy, null), policy, 'no member at all');
  assert.equal(policyForMember(policy, { sickLeaveQuota: 'lots' }), policy, 'not a number');
  assert.equal(policyForMember(policy, { sickLeaveQuota: NaN }), policy, 'NaN');
  assert.equal(policyForMember(policy, { sickLeaveQuota: 8 }), policy, 'same as company');
  assert.equal(policyForMember(policy, { sickLeaveQuota: -4 }).leaveQuota.sick, 0, 'clamped');
  // Only sick is overridable; the other two allowances must keep the policy value.
  assert.equal(policyForMember(policy, { sickLeaveQuota: 2 }).leaveQuota.annual, 12);
});

test('the day past the allowance is not paid, and is reported as exhausted', () => {
  const leave = [req({ type: 'emergency', from: '2026-05-01', to: '2026-05-04' })]; // quota 3
  const paid = paidLeaveKeySet(leave, policy);
  assert.equal(paid.size, 3);
  assert.ok(paid.has('st-1|2026-05-03'));
  assert.ok(!paid.has('st-1|2026-05-04'));
  assert.deepEqual([...quotaExhaustedKeys(leave, policy)], ['st-1|2026-05-04']);
});

test('quota runs out in date order, not the order requests were filed', () => {
  const leave = [
    req({ id: 'late', type: 'emergency', from: '2026-06-10', to: '2026-06-11' }),
    req({ id: 'early', type: 'emergency', from: '2026-06-01', to: '2026-06-09' }),
  ];
  const paid = paidLeaveKeySet(leave, policy);
  assert.equal(paid.size, 3);
  for (let d = 1; d <= 3; d++) assert.ok(paid.has(`st-1|2026-06-0${d}`), `day ${d} should be paid`);
  assert.ok(!paid.has('st-1|2026-06-04'));
});

test('the allowance resets on 1 January', () => {
  const leave = [
    req({ type: 'emergency', from: '2026-12-30', to: '2026-12-31' }),
    req({ type: 'emergency', from: '2027-01-01', to: '2027-01-02' }),
  ];
  const paid = paidLeaveKeySet(leave, policy);
  assert.equal(paid.size, 4, 'both years have room, so nothing is refused');
  assert.equal(leaveQuotaUsage(leave, policy, 'st-1', '2026').emergency.used, 2);
  assert.equal(leaveQuotaUsage(leave, policy, 'st-1', '2027').emergency.used, 2);
});

test('each type keeps its own allowance', () => {
  const leave = [
    req({ type: 'sick', from: '2026-07-01', to: '2026-07-03' }),
    req({ type: 'annual', from: '2026-07-01', to: '2026-07-03' }),
  ];
  const use = leaveQuotaUsage(leave, policy, 'st-1', '2026');
  assert.deepEqual(use.sick, { used: 3, quota: 8, left: 5 });
  assert.deepEqual(use.annual, { used: 3, quota: 12, left: 9 });
  assert.deepEqual(use.emergency, { used: 0, quota: 3, left: 3 });
  assert.equal(paidLeaveKeySet(leave, policy).size, 3, 'a shared day is paid once');
});

test('one employee’s allowance does not touch another’s', () => {
  const leave = [
    req({ staffId: 'a', type: 'emergency', from: '2026-08-01', to: '2026-08-05' }),
    req({ staffId: 'b', type: 'emergency', from: '2026-08-01', to: '2026-08-02' }),
  ];
  assert.equal(paidLeaveKeySet(leave, policy).size, 5);
  assert.equal(leaveQuotaUsage(leave, policy, 'b', '2026').emergency.used, 2);
});

test('rejected, pending and unpaid requests grant nothing', () => {
  const leave = [
    req({ type: 'sick', from: '2026-04-01', status: 'rejected' }),
    req({ type: 'sick', from: '2026-04-02', status: 'pending' }),
    req({ type: 'sick', from: '2026-04-03', paid: false }),
  ];
  assert.equal(paidLeaveKeySet(leave, policy).size, 0);
});

test('a quota of zero refuses everything of that type', () => {
  const none = { ...policy, leaveQuota: { ...policy.leaveQuota, sick: 0 } };
  const leave = [req({ type: 'sick', from: '2026-04-01', to: '2026-04-02' })];
  assert.equal(paidLeaveKeySet(leave, none).size, 0);
  assert.equal(quotaExhaustedKeys(leave, none).size, 2);
});

/* ---------------------------- approval previews ---------------------------- */

test('a pending request reports how much of it will be unpaid', () => {
  const leave = [
    req({ type: 'emergency', from: '2026-02-01', to: '2026-02-02' }),
    req({ id: 'p', type: 'emergency', from: '2026-02-05', to: '2026-02-06', status: 'pending' }),
  ];
  // quota 3: days 1,2 already taken, so day 5 takes the last slot and day 6 does not
  assert.deepEqual(paidSplitOfRequest(leave[1], leave, policy), { days: 2, paid: 1, unpaid: 1 });
});

test('a pending request entirely beyond the allowance is all unpaid', () => {
  const leave = [
    req({ type: 'annual', from: '2026-01-01', to: '2026-01-12' }),
    req({ id: 'p', type: 'annual', from: '2026-06-01', to: '2026-06-03', status: 'pending' }),
  ];
  assert.deepEqual(paidSplitOfRequest(leave[1], leave, policy), { days: 3, paid: 0, unpaid: 3 });
});

test('an approved request does not count itself twice', () => {
  const leave = [req({ id: 'a', type: 'annual', from: '2026-01-01', to: '2026-01-10' })];
  assert.deepEqual(paidSplitOfRequest(leave[0], leave, policy), { days: 10, paid: 10, unpaid: 0 });
});

test('a straddling request is judged against both years', () => {
  const leave = [
    req({ type: 'emergency', from: '2026-01-01', to: '2026-01-02' }),
    req({ id: 'p', type: 'emergency', from: '2026-12-30', to: '2027-01-01', status: 'pending' }),
  ];
  // 2026 already holds 2 of its 3 slots, so of {30, 31 Dec} only the 30th fits;
  // 1 Jan 2027 is a fresh year and pays.
  assert.deepEqual(paidSplitOfRequest(leave[1], leave, policy), { days: 3, paid: 2, unpaid: 1 });
});

/* -------------------------------- absences --------------------------------- */

test('the default policy prices every unpaid absence at a whole day', () => {
  const attendance = [att({ date: '2026-04-01' }), att({ date: '2026-04-02' })];
  const index = absenceCutIndex(attendance, [], policy);
  assert.deepEqual([...index], [['st-1|2026-04-01', 1], ['st-1|2026-04-02', 1]]);
});

test('holidays, present days and paid leave never appear', () => {
  const attendance = [
    att({ date: '2026-04-01', status: 'holiday' }),
    att({ date: '2026-04-02', status: 'present' }),
    att({ date: '2026-04-03', status: 'half-day' }),
    att({ date: '2026-04-04', status: 'on-time' }),
    att({ date: '2026-04-05', status: 'late' }),
    att({ date: '2026-04-06', status: 'leave' }),
  ];
  const leave = [req({ type: 'sick', from: '2026-04-06', to: '2026-04-06' })];
  assert.equal(absenceCutIndex(attendance, leave, policy).size, 0);
});

test('a granted allowance protects the leave day it covers', () => {
  const attendance = [att({ date: '2026-05-01', status: 'leave' }), att({ date: '2026-05-02', status: 'leave' })];
  const leave = [req({ type: 'emergency', from: '2026-05-01', to: '2026-05-02' })]; // quota 3
  assert.equal(absenceCutIndex(attendance, leave, policy).size, 0);
});

test('once the allowance is spent the leave day is charged again', () => {
  const attendance = [att({ date: '2026-05-04', status: 'leave' })];
  const leave = [req({ type: 'emergency', from: '2026-05-01', to: '2026-05-04' })]; // 4th loses
  const index = absenceCutIndex(attendance, leave, policy);
  assert.equal(index.get('st-1|2026-05-04'), 1);
});

test('forgiveFirst spares exactly the first absence of the month', () => {
  const forgiving = { ...policy, absence: { ...policy.absence, forgiveFirst: true } };
  const attendance = [att({ date: '2026-06-01' }), att({ date: '2026-06-02' })];
  const index = absenceCutIndex(attendance, [], forgiving);
  assert.equal(index.has('st-1|2026-06-01'), false);
  assert.equal(index.get('st-1|2026-06-02'), 1);
});

test('the month’s forgiveness does not carry into the next month', () => {
  const forgiving = { ...policy, absence: { ...policy.absence, forgiveFirst: true } };
  const attendance = [att({ date: '2026-06-30' }), att({ date: '2026-07-01' })];
  const index = absenceCutIndex(attendance, [], forgiving);
  assert.equal(index.has('st-1|2026-06-30'), false);
  assert.equal(index.has('st-1|2026-07-01'), false);
});

test('escalation fires on the Nth absence and not before', () => {
  const harsh = {
    ...policy,
    absence: { dayCut: 0.5, forgiveFirst: false, escalateFrom: 3, escalateCut: 1 },
  };
  const attendance = [1, 2, 3, 4].map((d) => att({ date: `2026-07-0${d}` }));
  const index = absenceCutIndex(attendance, [], harsh);
  assert.deepEqual([...index.values()], [0.5, 0.5, 1, 1]);
});

test('escalation counts restart with the month', () => {
  const harsh = { ...policy, absence: { dayCut: 0.5, forgiveFirst: false, escalateFrom: 2, escalateCut: 1 } };
  const attendance = [att({ date: '2026-07-31' }), att({ date: '2026-08-01' })];
  assert.deepEqual([...absenceCutIndex(attendance, [], harsh).values()], [0.5, 0.5]);
});

test('a configured quarter-day cut reaches the money', () => {
  const quarter = { ...policy, absence: { dayCut: 0.25, forgiveFirst: false, escalateFrom: 0, escalateCut: 1 } };
  const index = absenceCutIndex([att({ date: '2026-09-01' })], [], quarter);
  assert.equal(index.get('st-1|2026-09-01'), 0.25);
});

test('absenceDayCut is a pure function of the 1-based ordinal', () => {
  const p = { ...policy, absence: { dayCut: 0.75, forgiveFirst: true, escalateFrom: 4, escalateCut: 1 } };
  assert.deepEqual([1, 2, 3, 4, 9].map((n) => absenceDayCut(n, p)), [0, 0.75, 0.75, 1, 1]);
});

test('absences for two employees are numbered independently', () => {
  const attendance = [att({ staffId: 'a', date: '2026-07-01' }), att({ staffId: 'b', date: '2026-07-01' })];
  const index = absenceCutIndex(attendance, [], policy);
  assert.equal(index.get('a|2026-07-01'), 1);
  assert.equal(index.get('b|2026-07-01'), 1);
});

/* -------------------------------- overlaps --------------------------------- */

test('a request sharing days with another approved one is flagged', () => {
  const leave = [req({ id: 'a', type: 'annual', from: '2026-04-01', to: '2026-04-05' })];
  const draft = req({ id: 'b', type: 'sick', from: '2026-04-05', to: '2026-04-08', status: 'pending' });
  assert.deepEqual(overlappingLeave(draft, leave).map((l) => l.id), ['a']);
});

test('back to back requests do not overlap, and neither does a gap day', () => {
  const leave = [req({ id: 'a', type: 'annual', from: '2026-04-01', to: '2026-04-05' })];
  assert.deepEqual(overlappingLeave(req({ id: 'b', from: '2026-04-06', to: '2026-04-08', status: 'pending' }), leave), []);
  assert.deepEqual(overlappingLeave(req({ id: 'b', from: '2026-04-09', to: '2026-04-10', status: 'pending' }), leave), []);
});

test('another employee’s leave never conflicts, and neither does a refused request', () => {
  const leave = [
    req({ id: 'a', staffId: 'x', from: '2026-04-01', to: '2026-04-05' }),
    req({ id: 'r', staffId: 'y', from: '2026-04-01', to: '2026-04-05', status: 'rejected' }),
  ];
  assert.deepEqual(overlappingLeave(req({ id: 'b', staffId: 'y', from: '2026-04-01', to: '2026-04-05', status: 'pending' }), leave), []);
});

test('a request does not conflict with itself', () => {
  const leave = [req({ id: 'a', type: 'sick', from: '2026-04-01', to: '2026-04-03' })];
  assert.deepEqual(overlappingLeave(leave[0], leave), []);
});

console.log(`\n${ran} attendance-policy checks passed`);
