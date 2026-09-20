'use client';

// How lateness is priced.
//
// This lives apart from both the payroll engine and the screen because three
// places used to disagree about what "on time" meant: the staff record cached a
// copy of its shift window's start (`shiftStart`), the register compared against
// the live window, and the Attendance sheet compared against the cache. Retuning
// a window refreshed only the live one, so every employee went on being judged
// against a time that no longer existed. Here the window is the only answer, and
// nothing caches it.

import {
  DEFAULT_LATENESS_RULE,
  STANDARD_DAY_HOURS,
  WORKING_DAYS_PER_MONTH,
  staffShiftIds,
  type AttendanceRecord,
  type AttendanceStatus,
  type LatenessRule,
  type StaffMember,
} from '@/components/staff/staff-data';
import { hhmmToMin, minToHhmm, windowMinutes, type ShiftWindow } from '@/lib/shift-windows';

/* ------------------------------- lateness --------------------------------- */

/**
 * Minutes between a planned start and the actual arrival.
 *
 * A Night window starting 22:00 is still the same shift at 01:00, so an arrival
 * whose clock reads *before* the start is usually the following morning, not
 * thirteen hours early. Anything more than twelve hours "early" has wrapped the
 * clock; arriving before the planned start is genuinely on time, so the result
 * never goes negative.
 */
export function minutesLate(clockIn: string, plannedStart: string): number {
  const diff = hhmmToMin(clockIn) - hhmmToMin(plannedStart);
  const wrapped = diff < -720 ? diff + 1440 : diff;
  return Math.max(0, wrapped);
}

/** Fraction of one day's pay a given lateness costs. */
export function lateDayCut(lateMin: number, rule: LatenessRule = DEFAULT_LATENESS_RULE): number {
  if (lateMin <= rule.graceMin) return 0;
  const hit = rule.slabs.find((s) => lateMin <= s.upToMin);
  if (hit) return hit.dayCut;
  return rule.slabs.length ? rule.slabs[rule.slabs.length - 1].dayCut : 0;
}

/** The status the rule assigns an arrival: on time inside grace, late beyond it. */
export function statusForArrival(
  lateMin: number,
  rule: LatenessRule = DEFAULT_LATENESS_RULE,
): AttendanceStatus {
  return lateMin > rule.graceMin ? 'late' : 'on-time';
}

/* ------------------------------- the money -------------------------------- */

/**
 * One day of this member's pay, on the basis their own pay type uses, so the
 * same ladder is not accidentally worth more to a salaried manager than to a
 * daily-wage cleaner. Hourly staff are priced against the hours their shift
 * actually plans for, not a flat eight.
 */
export function dayBasisFor(member: StaffMember, plannedHours: number): number {
  if (member.employmentType === 'daily') return member.dailyRate ?? 0;
  if (member.employmentType === 'hourly') {
    return (member.hourlyRate ?? 0) * (plannedHours || STANDARD_DAY_HOURS);
  }
  return (member.monthlySalary ?? 0) / WORKING_DAYS_PER_MONTH;
}

/** Planned hours behind a record: its snapshotted window, else a standard day. */
export function plannedHoursOf(rec: AttendanceRecord): number {
  if (!rec.plannedStart || !rec.plannedEnd) return STANDARD_DAY_HOURS;
  return (
    windowMinutes({
      startMin: hhmmToMin(rec.plannedStart),
      endMin: hhmmToMin(rec.plannedEnd),
    }) / 60
  );
}

/**
 * What one record's lateness costs. A day that was never worked is priced by
 * the absence rule that already exists, so it is never charged twice here.
 */
export function lateDeductionFor(
  member: StaffMember,
  rec: AttendanceRecord,
  rule: LatenessRule = DEFAULT_LATENESS_RULE,
): number {
  if (!rec.clockIn || !rec.lateMinutes) return 0;
  if (rec.status === 'absent' || rec.status === 'leave' || rec.status === 'holiday') return 0;
  return dayBasisFor(member, plannedHoursOf(rec)) * lateDayCut(rec.lateMinutes, rule);
}

/* ------------------------------- the shift -------------------------------- */

/** The windows an employee is assigned to, in the venue's own shift order. */
export function assignedWindows(member: StaffMember, windows: ShiftWindow[]): ShiftWindow[] {
  const ids = staffShiftIds(member);
  return windows.filter((w) => ids.includes(w.id));
}

/**
 * Which window a day belongs to. One assignment answers that outright; several
 * are settled by the arrival, since the shift someone actually turned up for is
 * the one they can be late to. Distance is measured around the clock, so an
 * 00:40 arrival is 40 minutes into a 23:00 Night rather than 240 into a 08:00
 * Morning. With nothing to go on an absent day falls back to the first
 * assignment, which the entry dialog lets a manager correct.
 */
export function resolveWindow(
  member: StaffMember,
  windows: ShiftWindow[],
  clockIn?: string | null,
): ShiftWindow | undefined {
  const mine = assignedWindows(member, windows);
  if (mine.length <= 1) return mine[0];
  if (!clockIn) return mine[0];
  const at = hhmmToMin(clockIn);
  const away = (w: ShiftWindow) => {
    const d = Math.abs(at - w.startMin);
    return Math.min(d, 1440 - d);
  };
  return mine.reduce((best, w) => (away(w) < away(best) ? w : best), mine[0]);
}

/** A window's planned in/out as the strings a record stores. */
export function plannedOf(w: ShiftWindow): { start: string; end: string; hours: number } {
  return { start: minToHhmm(w.startMin), end: minToHhmm(w.endMin), hours: windowMinutes(w) / 60 };
}

/** Present-type statuses whose label the rule is allowed to set. Anything the
 *  manager chose on purpose — half-day, absent, leave, holiday — is left alone. */
const ARRIVAL_STATUSES = new Set<AttendanceStatus>(['present', 'on-time', 'late']);

/**
 * Resolve the day's window and record what it means: which window, its planned
 * hours snapshotted, and how late the arrival was.
 *
 * Every writer of attendance goes through this — the register's clock-in, the
 * manual entry dialog, and the sheet's Clock In button — so no path can save a
 * record that payroll will price against a start time nobody was rostered to.
 */
export function stampLateness(
  member: StaffMember,
  rec: AttendanceRecord,
  windows: ShiftWindow[],
  rule: LatenessRule = DEFAULT_LATENESS_RULE,
): AttendanceRecord {
  const w = resolveWindow(member, windows, rec.clockIn);
  if (!w) return { ...rec, lateMinutes: 0 };
  const planned = plannedOf(w);
  const late = rec.clockIn ? minutesLate(rec.clockIn, planned.start) : 0;
  return {
    ...rec,
    windowId: w.id,
    plannedStart: planned.start,
    plannedEnd: planned.end,
    lateMinutes: late,
    status: ARRIVAL_STATUSES.has(rec.status) ? statusForArrival(late, rule) : rec.status,
  };
}

/* ------------------------------- labelling -------------------------------- */

/** "Late by 1h 05m", "Late by 18 min", or "On time". */
export function lateLabel(lateMin: number): string {
  if (!lateMin) return 'On time';
  const h = Math.floor(lateMin / 60);
  const m = lateMin % 60;
  const span = h && m ? `${h}h ${String(m).padStart(2, '0')}m` : h ? `${h}h` : `${m} min`;
  return `Late by ${span}`;
}

/** "11–30 min" / "over 120 min" for one rung of the ladder. */
export function slabRangeLabel(rule: LatenessRule, i: number): string {
  const from = i === 0 ? rule.graceMin + 1 : rule.slabs[i - 1].upToMin + 1;
  const to = rule.slabs[i].upToMin;
  if (to >= 1440) return from > 1439 ? 'beyond a day' : `over ${from - 1} min`;
  return from === to ? `${from} min` : `${from}–${to} min`;
}

/** "¼ day" / "½ day" / "full day" — quarters read better than 0.25. */
export function dayCutLabel(fraction: number): string {
  if (!fraction) return 'No cut';
  const named: Record<string, string> = { '0.25': '¼', '0.5': '½', '0.75': '¾' };
  const key = String(fraction);
  if (named[key]) return `${named[key]} day`;
  if (fraction >= 1) return 'full day';
  return `${Math.round(fraction * 100)}% of a day`;
}
