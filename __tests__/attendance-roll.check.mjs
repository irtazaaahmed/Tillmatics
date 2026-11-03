// The Attendance roll's money column must be the payroll engine's number, not a
// re-derivation of it. `perDayOf` is the basis the engine charges an unpaid
// absence against; `dayBasisFor` (attendance-rule, which prices lateness) is a
// different number for everyone who is not salaried. Substituting one for the
// other bills a daily-wage member twice for a day they were never paid for —
// which is the bug these three asserts exist to keep visible.
//
// Run: node --experimental-strip-types __tests__/attendance-roll.check.mjs

import assert from 'node:assert/strict';
import { perDayOf } from '../lib/salary-history.ts';

const WORKING_DAYS = 26;

let n = 0;
const ok = (msg) => {
  console.log(`  ok  ${msg}`);
  n += 1;
};

// A daily-wage cook: paid per day worked, so `monthlySalary` is 0 and an absence
// costs them nothing on top of the day they were not paid for.
const daily = { employmentType: 'daily', monthlySalary: 0, hourlyRate: 0, dailyRate: 1200 };
assert.equal(perDayOf(daily, WORKING_DAYS), 0);
ok('a daily-wage member has no per-day absence basis — the roll must not invent one');

// A salaried manager: one day of the month is the monthly figure over the
// working days the engine owns, not over the calendar.
const salaried = { employmentType: 'salaried', monthlySalary: 60000, hourlyRate: 0, dailyRate: 0 };
assert.equal(perDayOf(salaried, WORKING_DAYS), 60000 / 26);
assert.equal(Math.round(perDayOf(salaried, WORKING_DAYS)), 2308);
ok('a salaried day is monthly salary / working days (Rs 2,308 of Rs 60,000)');

// The divisor is guarded: a policy edit that zeroes it must not make every
// absence infinitely expensive by dividing by zero.
assert.equal(perDayOf(salaried, 0), 60000);
ok('a zero working-days divisor falls back to 1 instead of dividing by zero');

console.log(`\n${n} attendance-roll basis checks passed`);
