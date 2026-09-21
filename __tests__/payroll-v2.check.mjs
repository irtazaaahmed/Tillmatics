// Runnable checks for the effective-dated pay and overtime engines.
//   node __tests__/payroll-v2.check.mjs
// Plain asserts, no framework. Node strips the types from the imported .ts files.

import assert from 'node:assert/strict';
import {
  rateOn,
  ratesOf,
  perDayOf,
  salariedBasePay,
  revisionsInside,
  revisionPercentChange,
} from '../lib/salary-history.ts';
import {
  DEFAULT_OVERTIME_RULE,
  PREMIUM_OVERTIME_RULE,
  sanitizeOvertimeRule,
  overtimeMinutesOf,
  roundOtMinutes,
  otHourlyBasis,
  multiplierFor,
  dayKindFor,
  overtimeForDay,
  overtimeForPeriod,
} from '../lib/overtime-rule.ts';

let n = 0;
const check = (name, fn) => {
  fn();
  n += 1;
};

const member = {
  id: 's1',
  firstName: 'Test',
  lastName: 'Case',
  role: 'manager',
  status: 'active',
  email: '',
  phone: '',
  shiftStart: '09:00',
  shiftEnd: '17:00',
  employmentType: 'salaried',
  monthlySalary: 60000,
  hourlyRate: 0,
  hireDate: '2026-01-01',
  daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
};

const rev = (effectiveFrom, monthlySalary, at) => ({
  id: `r${at}`,
  staffId: 's1',
  effectiveFrom,
  employmentType: 'salaried',
  monthlySalary,
  hourlyRate: 0,
  dailyRate: 0,
  reason: 'test',
  approvedBy: 'owner',
  at,
});

// A raise to 60,000 from 16 Sep, with the old 52,000 recorded beneath it.
const history = [rev('2026-01-01', 52000, 1), rev('2026-09-16', 60000, 2)];

/* ------------------------------ salary history ----------------------------- */

check('no history prices from the live record', () => {
  assert.deepEqual(rateOn(member, '2026-09-05', []), ratesOf(member));
});

check('rateOn picks the newest revision effective on or before the day', () => {
  assert.equal(rateOn(member, '2026-09-15', history).monthlySalary, 52000);
  assert.equal(rateOn(member, '2026-09-16', history).monthlySalary, 60000);
  assert.equal(rateOn(member, '2026-12-31', history).monthlySalary, 60000);
});

check("a day older than every revision uses the earliest rate, not today's", () => {
  assert.equal(rateOn(member, '2025-05-05', history).monthlySalary, 52000);
});

check('same-day revisions resolve by write time', () => {
  const two = [rev('2026-09-01', 50000, 10), rev('2026-09-01', 55000, 20)];
  assert.equal(rateOn(member, '2026-09-01', two).monthlySalary, 55000);
});

check('one day of a salaried member is salary over the paid-days basis', () => {
  const rates = { employmentType: 'salaried', monthlySalary: 52000, hourlyRate: 0, dailyRate: 0 };
  assert.equal(perDayOf(rates, 26), 2000);
  assert.equal(perDayOf(rates, 0), 52000); // a zero divisor cannot divide by zero
});

check('a period with no change inside it pays the flat monthly figure', () => {
  const r = salariedBasePay(member, '2026-08-01', '2026-08-31', history);
  assert.equal(r.split, false);
  assert.equal(r.amount, 52000);
});

check('a mid-month raise splits the month pro-rata by calendar days', () => {
  const r = salariedBasePay(member, '2026-09-01', '2026-09-30', history);
  assert.equal(r.split, true);
  // 15 days at 52,000/30 plus 15 days at 60,000/30.
  assert.ok(Math.abs(r.amount - 56000) < 0.01, `expected 56000, got ${r.amount}`);
});

check('a revision landing on the last day changes only that day', () => {
  const h = [rev('2026-01-01', 30000, 1), rev('2026-09-30', 31000, 2)];
  const r = salariedBasePay(member, '2026-09-01', '2026-09-30', h);
  assert.ok(Math.abs(r.amount - (30000 * (29 / 30) + 31000 / 30)) < 0.01, `got ${r.amount}`);
});

check('two changes in one period are priced in order', () => {
  const h = [rev('2026-01-01', 20000, 1), rev('2026-09-11', 30000, 2), rev('2026-09-21', 40000, 3)];
  const r = salariedBasePay(member, '2026-09-01', '2026-09-30', h);
  const want = 20000 * (10 / 30) + 30000 * (10 / 30) + 40000 * (10 / 30);
  assert.ok(Math.abs(r.amount - want) < 0.01, `expected ${want}, got ${r.amount}`);
});

check('a revision on or before the period start is not a split', () => {
  assert.deepEqual(
    revisionsInside(member, '2026-09-16', '2026-09-30', history).map((r) => r.effectiveFrom),
    [],
  );
  assert.deepEqual(
    revisionsInside(member, '2026-09-01', '2026-09-30', history).map((r) => r.effectiveFrom),
    ['2026-09-16'],
  );
});

check('percent change is measured against the rate it replaces', () => {
  const before = { employmentType: 'salaried', monthlySalary: 52000, hourlyRate: 0, dailyRate: 0 };
  const after = { employmentType: 'salaried', monthlySalary: 60000, hourlyRate: 0, dailyRate: 0 };
  assert.ok(Math.abs(revisionPercentChange(before, after) - 15.3846) < 0.001);
  assert.equal(revisionPercentChange({ ...before, monthlySalary: 0 }, after), null);
});

/* --------------------------------- overtime -------------------------------- */

const HOURLY = { hourlyRate: 500, dayBasis: 4000 }; // dayBasis unused: an explicit rate wins
const SALARIED = { hourlyRate: 0, dayBasis: 2000 }; // 52,000 a month over 26 paid days

check('the default rule reproduces the old eight hours at 1.5x', () => {
  const d = overtimeForDay({
    date: '2026-09-21', totalHours: 10, plannedHours: 8, ...HOURLY, rule: DEFAULT_OVERTIME_RULE, dayKind: 'normal',
  });
  assert.equal(d.minutes, 120);
  assert.equal(d.multiplier, 1.5);
  assert.equal(d.amount, 1500);
});

check('hours up to the threshold are not overtime', () => {
  assert.equal(overtimeMinutesOf(8, DEFAULT_OVERTIME_RULE), 0);
  assert.equal(overtimeMinutesOf(7.2, DEFAULT_OVERTIME_RULE), 0);
  assert.equal(overtimeMinutesOf(9, DEFAULT_OVERTIME_RULE), 60);
});

check('rounding always goes down to the venue step', () => {
  assert.equal(roundOtMinutes(95, 0), 95);
  assert.equal(roundOtMinutes(95, 15), 90);
  assert.equal(roundOtMinutes(95, 30), 90);
  assert.equal(roundOtMinutes(89, 30), 60);
  assert.equal(roundOtMinutes(14, 15), 0);
});

check('a member with no hourly rate is priced off their own day', () => {
  assert.equal(otHourlyBasis(0, 10, 2000), 200); // a 2,000 day over a 10-hour shift
  assert.equal(otHourlyBasis(0, 0, 3000), 375); // no planned hours -> a standard day
  assert.equal(otHourlyBasis(500, 6, 4000), 500); // an explicit rate always wins
  assert.equal(otHourlyBasis(0, 8, 0), 0); // nothing to price the day at
});

check('overtime a salaried worker was previously paid nothing for now pays', () => {
  const d = overtimeForDay({
    date: '2026-09-21', totalHours: 10, plannedHours: 10, ...SALARIED, rule: DEFAULT_OVERTIME_RULE, dayKind: 'normal',
  });
  // v1: overtimeHours * member.hourlyRate (0) * 1.5 = 0. Now 2 h at 200/h at 1.5x.
  assert.equal(d.amount, 600);
});

check('rest days and holidays take their own multiplier', () => {
  assert.equal(multiplierFor('normal', PREMIUM_OVERTIME_RULE), 1.5);
  assert.equal(multiplierFor('rest', PREMIUM_OVERTIME_RULE), 2);
  assert.equal(multiplierFor('holiday', PREMIUM_OVERTIME_RULE), 2);
});

check('the day kind is decided by the calendar and the roster', () => {
  const holidays = [
    { id: 'h1', date: '2026-09-25', name: 'Birthday', kind: 'public' },
    { id: 'h2', date: '2026-09-26', name: 'Optional fast', kind: 'optional' },
  ];
  assert.equal(dayKindFor('2026-09-25', member.daysAvailable, holidays), 'holiday');
  assert.equal(dayKindFor('2026-09-26', member.daysAvailable, holidays), 'rest'); // Sat, optional day
  assert.equal(dayKindFor('2026-09-21', member.daysAvailable, holidays), 'normal'); // Mon
  assert.equal(dayKindFor('2026-09-21', ['Tue', 'Wed'], holidays), 'rest');
});

check('the holiday premium outranks the ordinary multiplier', () => {
  const d = overtimeForDay({
    date: '2026-09-25', totalHours: 10, plannedHours: 8, ...HOURLY, rule: PREMIUM_OVERTIME_RULE, dayKind: 'holiday',
  });
  assert.equal(d.amount, 2000); // 2 h * 500 * 2
  assert.match(d.reason, /holiday at 2×/);
});

check('unapproved overtime is shown but unpaid when approval is required', () => {
  const rule = { ...DEFAULT_OVERTIME_RULE, requireApproval: true };
  const unapproved = overtimeForDay({
    date: '2026-09-21', totalHours: 10, plannedHours: 8, ...HOURLY, rule, dayKind: 'normal', approvedMinutes: 0,
  });
  assert.equal(unapproved.minutes, 120);
  assert.equal(unapproved.paidMinutes, 0);
  assert.equal(unapproved.amount, 0);
  assert.match(unapproved.reason, /unapproved, unpaid/);
  const partApproved = overtimeForDay({
    date: '2026-09-21', totalHours: 10, plannedHours: 8, ...HOURLY, rule, dayKind: 'normal', approvedMinutes: 60,
  });
  assert.equal(partApproved.paidMinutes, 60);
  assert.equal(partApproved.amount, 750);
});

check('a daily cap trims the hours, not the rate', () => {
  const rule = { ...DEFAULT_OVERTIME_RULE, maxOtPerDayHours: 1 };
  const d = overtimeForDay({
    date: '2026-09-21', totalHours: 9.5, plannedHours: 8, ...HOURLY, rule, dayKind: 'normal',
  });
  assert.equal(d.minutes, 60);
  assert.match(d.reason, /capped for the day/);
});

check('a period cap trims from the last day backwards', () => {
  const rule = { ...DEFAULT_OVERTIME_RULE, maxOtPerMonthHours: 3 };
  const day = (date) => overtimeForDay({
    date, totalHours: 10, plannedHours: 8, ...HOURLY, rule, dayKind: 'normal',
  });
  const p = overtimeForPeriod([day('2026-09-01'), day('2026-09-02')], rule);
  assert.equal(p.minutes, 240);
  assert.equal(p.paidMinutes, 180);
  assert.equal(p.cappedMinutes, 60);
  assert.equal(p.entries[0].paidMinutes, 120);
  assert.equal(p.entries[1].paidMinutes, 60);
  assert.equal(p.amount, 2250); // 1,500 for the first night, 750 for the trimmed second
  assert.match(p.entries[1].reason, /capped for the month/);
});

check('no cap leaves a period untouched', () => {
  const day = (date) => overtimeForDay({
    date, totalHours: 10, plannedHours: 8, ...HOURLY, rule: DEFAULT_OVERTIME_RULE, dayKind: 'normal',
  });
  const p = overtimeForPeriod([day('2026-09-01'), day('2026-09-02')], DEFAULT_OVERTIME_RULE);
  assert.equal(p.paidMinutes, 240);
  assert.equal(p.amount, 3000);
  assert.equal(p.cappedMinutes, 0);
  assert.equal(p.unpaidMinutes, 0);
});

check('a hand-edited rule cannot escape its bounds', () => {
  const s = sanitizeOvertimeRule({
    multiplier: 99, dailyThresholdHours: 30, roundingMin: 7, maxOtPerDayHours: -4, requireApproval: 'yes',
  });
  assert.equal(s.multiplier, 4);
  assert.equal(s.dailyThresholdHours, 24);
  assert.equal(s.roundingMin, 0);
  assert.equal(s.maxOtPerDayHours, 0);
  assert.equal(s.requireApproval, false);
  assert.equal(sanitizeOvertimeRule(null).multiplier, 1.5);
});

check('the premium preset raises rest and holiday days only', () => {
  assert.equal(PREMIUM_OVERTIME_RULE.multiplier, 1.5);
  assert.equal(PREMIUM_OVERTIME_RULE.restDayMultiplier, 2);
  assert.equal(PREMIUM_OVERTIME_RULE.publicHolidayMultiplier, 2);
  assert.equal(DEFAULT_OVERTIME_RULE.restDayMultiplier, 1.5);
});

/* ------------------------------- v1 regression ------------------------------ */
// Every figure the rewritten payroll engine produces must equal what v1 produced
// when there is no pay history, no holidays and the default overtime rule.
// The engine itself lives in the store (React + webpack aliases, so it cannot be
// imported here); these are the closed forms it composes from.

check('with no history a salaried period pays the flat salary, as v1 did', () => {
  const bare = { ...member, monthlySalary: 48000 };
  assert.equal(salariedBasePay(bare, '2026-07-01', '2026-07-31', []).amount, 48000);
  assert.equal(rateOn(bare, '2026-07-15', []).monthlySalary, 48000);
  // v1 per-day basis for deductions:
  assert.equal(perDayOf(ratesOf(bare), 26), 48000 / 26);
});

check('default overtime rule reproduces v1: hours-over-eight x rate x 1.5', () => {
  const records = [
    { date: '2026-09-01', totalHours: 11 },
    { date: '2026-09-02', totalHours: 8 },
    { date: '2026-09-03', totalHours: 9.5 },
    { date: '2026-09-04', totalHours: 4 },
  ];
  const rate = 450;
  const days = records.map((r) =>
    overtimeForDay({
      date: r.date, totalHours: r.totalHours, plannedHours: 8, hourlyRate: rate, dayBasis: 3600,
      rule: DEFAULT_OVERTIME_RULE, dayKind: 'normal',
    }),
  );
  const v1 = records.reduce((s, r) => s + Math.max(0, r.totalHours - 8) * rate * 1.5, 0);
  assert.equal(overtimeForPeriod(days, DEFAULT_OVERTIME_RULE).amount, v1);
  // And the hours column agrees with v1's stats overtimeHours.
  const v1Hours = records.reduce((s, r) => s + Math.max(0, r.totalHours - 8), 0);
  assert.equal(overtimeForPeriod(days, DEFAULT_OVERTIME_RULE).minutes / 60, v1Hours);
});

check('a default rule puts no premium on any day, so the payslip has no extra lines', () => {
  const d = overtimeForDay({
    date: '2026-09-25', totalHours: 10, plannedHours: 8, ...HOURLY, rule: DEFAULT_OVERTIME_RULE, dayKind: 'holiday',
  });
  // Same money as an ordinary day: premiumOf() would therefore split out zero.
  assert.equal(d.amount, 1500);
  assert.equal(d.multiplier, DEFAULT_OVERTIME_RULE.multiplier);
});

console.log(`payroll-v2: ${n} checks passed`);
