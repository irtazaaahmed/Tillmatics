// The Payroll run table prints five columns per employee — Base, Overtime,
// Adjustments, Deductions, Net — and they must foot to the engine's own `net`.
// If they do not, the table is showing a sum the payslip never makes, which is
// the same class of bug that once read Rs 77,690 where the engine said Rs 75,290.
//
// Run: node --experimental-strip-types __tests__/payroll-run.check.mjs

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { payrollForScope, monthScope } = await import('../lib/staff-store.ts');

const PERIOD = '2026-09';
const scope = monthScope(PERIOD);

let n = 0;
const ok = (msg) => {
  console.log(`  ok  ${msg}`);
  n += 1;
};

const member = (over) => ({
  id: 't1',
  firstName: 'Test',
  lastName: 'Member',
  role: 'cook',
  status: 'active',
  email: 't@example.com',
  phone: '03000000000',
  shiftStart: '09:00',
  shiftEnd: '17:00',
  employmentType: 'salaried',
  monthlySalary: 52000,
  hourlyRate: 0,
  dailyRate: 0,
  hireDate: '2024-01-01',
  daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ...over,
});

const absent = (date) => ({
  id: `a-${date}`,
  staffId: 't1',
  date,
  clockIn: null,
  clockOut: null,
  totalHours: 0,
  status: 'absent',
});

// Exactly the columns PayrollTab renders, in the same arithmetic.
function columns(line) {
  return {
    base: line.regularPay,
    ot: line.overtimePay,
    adj: line.adjustmentsNet,
    ded: line.absentDeduction + line.lateDeduction,
    net: line.net,
  };
}

const foots = (c) => c.base + c.ot + c.adj - c.ded - c.net;

// A salaried member with two unpaid absences: the deductions column has to be
// real, or the identity below would pass on an all-zero line.
const salaried = member({});
const withAbsences = payrollForScope(salaried, [absent('2026-09-10'), absent('2026-09-11')], [], [], scope);
assert.ok(withAbsences.absentDeduction > 0, 'two absences must cost a salaried member something');
ok(`two absences charge ${Math.round(withAbsences.absentDeduction)} of a ${salaried.monthlySalary} salary`);

assert.ok(Math.abs(footsWith(withAbsences)) < 0.01, `columns must foot to net, off by ${footsWith(withAbsences)}`);
ok('Base + Overtime + Adjustments − Deductions = Net, to the paisa');

function footsWith(line) {
  return foots(columns(line));
}

// The drawer's payslip prints the engine's component lists. Those lists, not a
// re-addition, must land on the same net the table's column shows.
const earnings = withAbsences.earnings.reduce((s, c) => s + c.amount, 0);
const deductions = withAbsences.deductions.reduce((s, c) => s + c.amount, 0);
assert.ok(Math.abs(earnings - deductions - withAbsences.net) < 0.01, `payslip ${earnings - deductions} vs net ${withAbsences.net}`);
ok('the payslip component lists sum to the same net as the run table');

assert.equal(
  withAbsences.gross,
  withAbsences.regularPay + withAbsences.overtimePay + withAbsences.bonus,
);
ok('gross is regular + overtime + bonus, nothing else');

// A daily-wage cook is paid per day worked, so the absence column must stay
// empty for them — charging it again is the original double-bill.
const daily = member({ employmentType: 'daily', monthlySalary: 0, dailyRate: 1200 });
const dailyLine = payrollForScope(daily, [absent('2026-09-10')], [], [], scope);
assert.equal(dailyLine.absentDeduction, 0);
ok('a daily-wage absence is not deducted twice');
assert.ok(Math.abs(footsWith(dailyLine)) < 0.01);
ok('the columns foot for a daily-wage member too');

// A bonus and an advance run through the adjustments column.
const adj = [
  { id: 'j1', staffId: 't1', period: PERIOD, type: 'bonus', amount: 5000, note: 'eid' },
  { id: 'j2', staffId: 't1', period: PERIOD, type: 'advance', amount: 2000, note: 'loan' },
];
const withAdj = payrollForScope(salaried, [], adj, [], scope);
assert.equal(withAdj.adjustmentsNet, 3000);
assert.ok(Math.abs(footsWith(withAdj)) < 0.01);
ok('bonus − advance lands in Adjustments and still foots');

console.log(`\n${n} payroll run checks passed`);
