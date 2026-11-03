// What leave is *allowed*, and what a day of absence *costs*.
//
// Pure functions only: no store, no React, no `window`. The payroll engine and
// the Attendance sheet both read their answers from here, so the number a
// manager sees beside a shift row is the number that lands on the payslip —
// they used to disagree because each priced an absence on its own.
//
// Two rules the shapes in `staff-data.ts` only imply:
//   · Quota is per employee, per *calendar* year, per type. A request that
//     straddles 31 Dec / 1 Jan spends from two allowances, because that is how
//     an allowance that resets annually has to be counted.
//   · Absence ordinals (`forgiveFirst`, `escalateFrom`) run per *calendar*
//     month, so a payroll run for days 1–15 does not restart the count that the
//     second half of the same month continues.

import type {
  AttendancePolicy,
  AttendanceRecord,
  LeaveRequest,
  LeaveType,
  QuotaLeaveType,
} from '@/components/staff/staff-data';

/** `unpaid` is unlimited by definition, so it never consumes an allowance. */
const QUOTA_TYPES: readonly QuotaLeaveType[] = ['annual', 'sick', 'emergency'];

const isQuotaType = (t: LeaveType): t is QuotaLeaveType =>
  (QUOTA_TYPES as readonly LeaveType[]).includes(t);

const periodOf = (iso: string) => iso.slice(0, 7);
const yearOf = (iso: string) => iso.slice(0, 4);
const isISODate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '');

/* --------------------------- per-employee allowance ------------------------ */

/**
 * The venue policy as it applies to ONE employee — their own sick allowance, if
 * they have one, folded in over the company number.
 *
 * Every consumer in this module already takes a policy, so resolving the override
 * here means there is no callback for a call site to forget. That matters: payroll
 * and the attendance sheet used to disagree precisely because each picked up the
 * allowance its own way.
 */
export function policyForMember(
  policy: AttendancePolicy,
  member: { sickLeaveQuota?: number } | null | undefined,
): AttendancePolicy {
  const own = member?.sickLeaveQuota;
  // A blank or a nonsense number is not an allowance. Falling back beats letting a
  // hand-edited record silently unpaid every sick day that employee takes.
  if (own == null || !Number.isFinite(Number(own))) return policy;
  const sick = Math.max(0, Math.round(Number(own)));
  return sick === policy.leaveQuota.sick
    ? policy
    : { ...policy, leaveQuota: { ...policy.leaveQuota, sick } };
}

/* -------------------------------- keys ----------------------------------- */

/** The join key every index below uses: one employee's one day. */
export function dayKey(staffId: string, date: string): string {
  return `${staffId}|${date}`;
}

/** Inclusive days a request covers. A range that is not two real dates yields
 *  nothing, and an absurd one is clamped rather than obeyed — one corrupt row
 *  must not hang payroll, and `to: 'nonsense'` sorts after every date. */
export function eachDate(from: string, to: string, capDays = 366): string[] {
  if (!isISODate(from) || !isISODate(to)) return [];
  const lo = from <= to ? from : to;
  const hi = from <= to ? to : from;
  const start = new Date(`${lo}T00:00:00Z`);
  if (Number.isNaN(start.getTime())) return [];
  const out: string[] = [];
  for (let i = 0; i < capDays; i++) {
    const iso = new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    if (iso > hi) break;
    out.push(iso);
  }
  return out;
}

/* ------------------------------ paid leave -------------------------------- */

interface Grant {
  /** `staff|date` days that are paid, allowance permitting. */
  paid: Set<string>;
  /** `staff|date` days an approved paid request lost to its allowance. */
  exhausted: Set<string>;
  /** `staff|type|year` -> distinct days granted, for the balance readouts. */
  used: Map<string, number>;
}

/**
 * Apply the allowances to the approved paid requests.
 *
 * Approved-and-marked-paid is no longer enough on its own: with `annual: 12` the
 * thirteenth annual day is not paid, however approving the manager was when they
 * clicked it. Days are granted oldest-first inside each calendar year, so the
 * earliest request in the year is the one protected — the ordering nobody has to
 * argue about at payroll.
 *
 * Nothing here is cached. The last time this module kept a copy of a rule it was
 * judging people against a start time that had since been retuned.
 */
function grants(leave: LeaveRequest[], policy: AttendancePolicy): Grant {
  const paid = new Set<string>();
  const exhausted = new Set<string>();
  const used = new Map<string, number>();
  // staff|type|year -> the distinct days competing for that type's allowance
  const byGroup = new Map<string, Set<string>>();

  for (const l of leave) {
    if (l.status !== 'approved' || !l.paid) continue;
    if (!isQuotaType(l.type)) {
      // A paid day outside the rationed types passes through unlimited.
      for (const d of eachDate(l.from, l.to)) paid.add(dayKey(l.staffId, d));
      continue;
    }
    for (const d of eachDate(l.from, l.to)) {
      const g = `${l.staffId}|${l.type}|${yearOf(d)}`;
      let set = byGroup.get(g);
      if (!set) byGroup.set(g, (set = new Set()));
      set.add(d);
    }
  }

  for (const [g, days] of byGroup) {
    const [staffId, type] = g.split('|');
    const quota = policy.leaveQuota[type as QuotaLeaveType];
    const sorted = [...days].sort();
    sorted.forEach((d, i) => {
      const k = dayKey(staffId, d);
      (i < quota ? paid : exhausted).add(k);
    });
    used.set(g, Math.min(sorted.length, quota));
  }

  return { paid, exhausted, used };
}

/** Which employee-days count as paid leave once the allowance is applied. */
export function paidLeaveKeySet(leave: LeaveRequest[], policy: AttendancePolicy): Set<string> {
  return grants(leave, policy).paid;
}

/** Days an approved paid request lost to its allowance — absent, unpaid. */
export function quotaExhaustedKeys(leave: LeaveRequest[], policy: AttendancePolicy): Set<string> {
  return grants(leave, policy).exhausted;
}

export interface QuotaSlice {
  used: number;
  quota: number;
  left: number;
}

/** How much of each allowance one employee has spent in one calendar year. */
export function leaveQuotaUsage(
  leave: LeaveRequest[],
  policy: AttendancePolicy,
  staffId: string,
  year: string,
): Record<QuotaLeaveType, QuotaSlice> {
  const { used } = grants(leave, policy);
  const out = {} as Record<QuotaLeaveType, QuotaSlice>;
  for (const t of QUOTA_TYPES) {
    const q = policy.leaveQuota[t];
    const spent = used.get(`${staffId}|${t}|${year}`) ?? 0;
    out[t] = { used: spent, quota: q, left: Math.max(0, q - spent) };
  }
  return out;
}

/**
 * If `request` were approved, how many of its days survive the allowance.
 *
 * Judged against the year as it would stand with the request in it, and ranked
 * by date like every other day — so a long holiday booked in January is
 * protected ahead of a short one booked in November, whichever order the
 * paperwork arrived in. Days that fall in a second calendar year are priced
 * against that year's allowance, which is why the count is grouped by year.
 */
export function paidSplitOfRequest(
  request: LeaveRequest,
  leave: LeaveRequest[],
  policy: AttendancePolicy,
): { days: number; paid: number; unpaid: number } {
  const days = eachDate(request.from, request.to);
  const total = days.length;
  if (!isQuotaType(request.type)) return { days: total, paid: total, unpaid: 0 };

  const quota = policy.leaveQuota[request.type];
  const mine = new Map<string, Set<string>>();
  for (const d of days) {
    const y = yearOf(d);
    let set = mine.get(y);
    if (!set) mine.set(y, (set = new Set()));
    set.add(d);
  }

  let paid = 0;
  for (const [year, own] of mine) {
    const ranked = new Set(own);
    for (const l of leave) {
      if (l.id === request.id || l.status !== 'approved' || !l.paid) continue;
      if (l.staffId !== request.staffId || l.type !== request.type) continue;
      for (const d of eachDate(l.from, l.to)) if (yearOf(d) === year) ranked.add(d);
    }
    [...ranked].sort().forEach((d, i) => {
      if (own.has(d) && i < quota) paid += 1;
    });
  }

  return { days: total, paid, unpaid: total - paid };
}

/**
 * Other approved requests for the same employee that cover any of these days.
 *
 * Double-booked leave is the mistake a spreadsheet never catches: the quota
 * survives it, because the shared days are counted once, but the roster now says
 * the person is away twice and nobody has to notice until they turn up. Surfaced
 * at the decision rather than at payroll.
 */
export function overlappingLeave(request: LeaveRequest, leave: LeaveRequest[]): LeaveRequest[] {
  const days = new Set(eachDate(request.from, request.to));
  if (!days.size) return [];
  return leave.filter(
    (l) =>
      l.id !== request.id &&
      l.staffId === request.staffId &&
      l.status === 'approved' &&
      eachDate(l.from, l.to).some((d) => days.has(d)),
  );
}

/* ------------------------------- absences -------------------------------- */
/** Only these two statuses can cost a day; holidays never do. */
export const isAbsenceRecord = (a: AttendanceRecord) => a.status === 'absent' || a.status === 'leave';

/**
 * What the Nth unpaid absence of a month costs, in fractions of a day. `N` is
 * 1-based — there is no zeroth absence.
 *
 * Forgiveness is checked before escalation so a policy that forgives one and
 * escalates at three reads the way it is written: 0, dayCut, dayCut, escalateCut.
 */
export function absenceDayCut(nthUnpaid: number, policy: AttendancePolicy): number {
  const a = policy.absence;
  if (a.forgiveFirst && nthUnpaid <= 1) return 0;
  if (a.escalateFrom > 0 && nthUnpaid >= a.escalateFrom) return a.escalateCut;
  return a.dayCut;
}

/**
 * Every unpaid absence, keyed `staff|date`, valued in fractions of a day.
 *
 * Built from the whole attendance set rather than a payroll scope so the monthly
 * ordinals stay honest, and silent about days a granted allowance already covers
 * — those are absent but not unpaid, and charging them would be the double-bill
 * the lateness ladder works the same way to avoid.
 */
export function absenceCutIndex(
  attendance: AttendanceRecord[],
  leave: LeaveRequest[],
  policy: AttendancePolicy,
): Map<string, number> {
  const paid = paidLeaveKeySet(leave, policy);
  const seen = new Map<string, number>();
  const out = new Map<string, number>();

  const dated = attendance
    .filter((a) => isAbsenceRecord(a) && !paid.has(dayKey(a.staffId, a.date)))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.staffId < b.staffId ? -1 : 1));

  for (const a of dated) {
    const g = `${a.staffId}|${periodOf(a.date)}`;
    const nth = (seen.get(g) ?? 0) + 1;
    seen.set(g, nth);
    const cut = absenceDayCut(nth, policy);
    if (cut > 0) out.set(dayKey(a.staffId, a.date), cut);
  }
  return out;
}
