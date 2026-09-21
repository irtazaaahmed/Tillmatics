'use client';

// Effective-dated pay rates.
//
// The payroll engine used to price every past day with whatever the employee is
// paid TODAY, so a raise given in October silently re-wrote September's payslip
// and every figure already paid out. A rate is now a fact about a date, not
// about a person: each revision says "this rate applies from this day", and the
// day being priced picks the revision that was in force under it.
//
// Pure module — no store, no React — so the same resolution can be unit-checked
// and reused by the payslip, the register and the settlement engine.
//
// Type-only import on purpose: a check file loads this under plain node, which
// cannot resolve the webpack `@/` alias, and erased types are the one import it
// never has to look up.

import type { EmploymentType, StaffMember } from '@/components/staff/staff-data';

export interface PayRates {
  employmentType: EmploymentType;
  monthlySalary: number;
  hourlyRate: number;
  dailyRate: number;
}

/** One pay change. `effectiveFrom` is the first day the new rate is priced on. */
export interface SalaryRevision extends PayRates {
  id: string;
  staffId: string;
  effectiveFrom: string; // ISO date
  reason: string;
  approvedBy: string;
  at: number; // epoch ms, breaks ties between same-day edits
}

export function ratesOf(member: StaffMember): PayRates {
  return {
    employmentType: member.employmentType,
    monthlySalary: member.monthlySalary ?? 0,
    hourlyRate: member.hourlyRate ?? 0,
    dailyRate: member.dailyRate ?? 0,
  };
}

const fromRevision = (r: SalaryRevision): PayRates => ({
  employmentType: r.employmentType,
  monthlySalary: r.monthlySalary,
  hourlyRate: r.hourlyRate,
  dailyRate: r.dailyRate,
});

/** Every revision for one employee, oldest first, ties broken by write time. */
export function revisionsFor(staffId: string, history: SalaryRevision[]): SalaryRevision[] {
  return history
    .filter((r) => r.staffId === staffId)
    .sort((a, b) => (a.effectiveFrom === b.effectiveFrom ? a.at - b.at : a.effectiveFrom < b.effectiveFrom ? -1 : 1));
}

/**
 * The rate in force on one day.
 *
 * Falls back to the EARLIEST known revision when the day predates all of them:
 * the employee's live fields already carry the newer rate, so answering with
 * those would price a past day with money that did not exist yet.
 */
export function rateOn(member: StaffMember, date: string, history: SalaryRevision[]): PayRates {
  const rows = revisionsFor(member.id, history);
  if (!rows.length) return ratesOf(member);
  let chosen: SalaryRevision | undefined;
  for (const r of rows) if (r.effectiveFrom <= date) chosen = r;
  return fromRevision(chosen ?? rows[0]);
}

/**
 * One day of a salaried member's pay. The divisor is passed in rather than
 * imported so this module keeps no runtime dependency on the app's constants —
 * the payroll engine, which owns that number, is the only caller.
 */
export function perDayOf(rates: PayRates, workingDaysPerMonth: number): number {
  return rates.monthlySalary / (workingDaysPerMonth || 1);
}

const daysInMonth = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};

/** Revisions that land strictly inside (lo, hi] — the ones that split a period. */
export function revisionsInside(
  member: StaffMember,
  lo: string,
  hi: string,
  history: SalaryRevision[],
): SalaryRevision[] {
  return revisionsFor(member.id, history).filter((r) => r.effectiveFrom > lo && r.effectiveFrom <= hi);
}

/**
 * What a salaried member's period is worth before any deduction.
 *
 * A period with no pay change inside it earns the flat monthly figure — exactly
 * what the engine paid before history existed, so adding this cannot move an
 * existing payslip. Only a revision landing mid-period splits it, pro-rata by
 * calendar days, so a raise on the 16th pays half the old salary and half the
 * new one for that month.
 */
export function salariedBasePay(
  member: StaffMember,
  lo: string,
  hi: string,
  history: SalaryRevision[],
): { amount: number; split: boolean } {
  const inside = revisionsInside(member, lo, hi, history);
  if (!inside.length) return { amount: rateOn(member, hi, history).monthlySalary, split: false };

  // Walk the change dates oldest first: everything before a revision is priced at
  // the rate the cursor is sitting on, then the cursor jumps to the new rate.
  let amount = 0;
  let cursor = lo;
  for (const r of inside) {
    if (r.effectiveFrom <= cursor) continue; // already covered by an earlier change
    amount += accrue(cursor, prevDay(r.effectiveFrom), rateOn(member, cursor, history).monthlySalary);
    cursor = r.effectiveFrom;
  }
  if (cursor <= hi) amount += accrue(cursor, hi, rateOn(member, cursor, history).monthlySalary);
  return { amount, split: true };
}

/** Salary accrued day by day, each day charged against its own month's length. */
function accrue(lo: string, hi: string, monthlySalary: number): number {
  let sum = 0;
  for (let d = lo; d <= hi; d = nextDay(d)) sum += monthlySalary / daysInMonth(d);
  return sum;
}

/** Percentage change a revision represents, for the dialog's impact preview. */
export function revisionPercentChange(before: PayRates, after: PayRates): number | null {
  const key = after.employmentType;
  const field = key === 'salaried' ? 'monthlySalary' : key === 'hourly' ? 'hourlyRate' : 'dailyRate';
  const b = before[field];
  const a = after[field];
  if (!b) return null;
  return ((a - b) / b) * 100;
}

function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

function prevDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}
