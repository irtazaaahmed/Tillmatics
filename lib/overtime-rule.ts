'use client';

// What extra hours cost.
//
// Overtime used to be two constants welded into the payroll engine — eight
// hours and one-and-a-half times — applied to every venue regardless of what it
// actually pays, and priced off `hourlyRate` even for staff who are paid a
// monthly salary and therefore have no hourly rate at all. For those people the
// engine computed 1.5 × 0 and paid them nothing for working late.
//
// This module makes the rule data and takes the day's rupee value as an
// argument, so a salaried chef's overtime is worth a fraction of his own day
// rather than nothing. It imports nothing at runtime: a check file loads it
// under plain node, which cannot resolve the webpack `@/` alias.

/** Whether a day counts as ordinary, a scheduled rest day, or a holiday. */
export type DayKind = 'normal' | 'rest' | 'holiday';
export type HolidayKind = 'public' | 'closed' | 'optional';

export interface Holiday {
  id: string;
  date: string; // ISO
  name: string;
  kind: HolidayKind;
}

export interface OvertimeRule {
  /** Hours in one day beyond which the excess is overtime. */
  dailyThresholdHours: number;
  /** Premium on an ordinary day. */
  multiplier: number;
  /** Premium when they worked a day they were rostered off. */
  restDayMultiplier: number;
  /** Premium on a public holiday or a day the restaurant was shut. */
  publicHolidayMultiplier: number;
  /** Unapproved overtime is shown on the payslip but not paid. */
  requireApproval: boolean;
  /** 0 charges every minute; 15/30/60 round each day's overtime DOWN to that step. */
  roundingMin: number;
  /** 0 = unlimited, else overtime past this many hours in one day is not paid. */
  maxOtPerDayHours: number;
  /** 0 = unlimited, else the period's paid overtime is capped at this many hours. */
  maxOtPerMonthHours: number;
}

/** A day with no planned hours on it is priced as a standard shift. */
const FALLBACK_DAY_HOURS = 8;

/**
 * Defaults are the two constants this engine replaces — eight hours and 1.5× —
 * on all three day kinds, so storing a rule at all changes no payslip. The
 * numbers live here because this rule now owns them.
 */
export const DEFAULT_OVERTIME_RULE: OvertimeRule = {
  dailyThresholdHours: 8,
  multiplier: 1.5,
  restDayMultiplier: 1.5,
  publicHolidayMultiplier: 1.5,
  requireApproval: false,
  roundingMin: 0,
  maxOtPerDayHours: 0,
  maxOtPerMonthHours: 0,
};

/** A starting point most venues actually use: plain 1.5×, double on rest days
 *  and holidays. Applied only when the owner clicks it. */
export const PREMIUM_OVERTIME_RULE: OvertimeRule = {
  ...DEFAULT_OVERTIME_RULE,
  restDayMultiplier: 2,
  publicHolidayMultiplier: 2,
};

const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

/** Clamp a hand-edited rule the way the ladder and policy are clamped. */
export function sanitizeOvertimeRule(r: Partial<OvertimeRule> | null | undefined): OvertimeRule {
  const round = num(r?.roundingMin, DEFAULT_OVERTIME_RULE.roundingMin);
  return {
    dailyThresholdHours: Math.min(24, Math.max(0, num(r?.dailyThresholdHours, 8))),
    multiplier: Math.min(4, Math.max(0, num(r?.multiplier, 1.5))),
    restDayMultiplier: Math.min(4, Math.max(0, num(r?.restDayMultiplier, 1.5))),
    publicHolidayMultiplier: Math.min(4, Math.max(0, num(r?.publicHolidayMultiplier, 1.5))),
    requireApproval: r?.requireApproval === true,
    roundingMin: round === 15 || round === 30 || round === 60 ? round : 0,
    maxOtPerDayHours: Math.min(16, Math.max(0, num(r?.maxOtPerDayHours, 0))),
    maxOtPerMonthHours: Math.min(200, Math.max(0, num(r?.maxOtPerMonthHours, 0))),
  };
}

/** Public and closure days earn the holiday premium; an optional day does not. */
export function holidayOn(date: string, holidays: Holiday[]): Holiday | undefined {
  return holidays.find((h) => h.date === date && h.kind !== 'optional');
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * What kind of day this was for this person. A holiday outranks a rest day:
 * working Christmas Eve when you were also rostered off is a holiday shift.
 */
export function dayKindFor(date: string, daysAvailable: string[], holidays: Holiday[]): DayKind {
  if (holidayOn(date, holidays)) return 'holiday';
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00`).getDay()];
  return daysAvailable.includes(weekday) ? 'normal' : 'rest';
}

export function multiplierFor(kind: DayKind, rule: OvertimeRule): number {
  if (kind === 'holiday') return rule.publicHolidayMultiplier;
  if (kind === 'rest') return rule.restDayMultiplier;
  return rule.multiplier;
}

/** Drop a day's overtime to the venue's step, never up. */
export function roundOtMinutes(minutes: number, roundingMin: number): number {
  if (!roundingMin || minutes <= 0) return Math.max(0, minutes);
  return Math.floor(minutes / roundingMin) * roundingMin;
}

/** Minutes worked past the daily threshold, before any cap or rounding. */
export function overtimeMinutesOf(totalHours: number, rule: OvertimeRule): number {
  const minutes = (totalHours - rule.dailyThresholdHours) * 60;
  return minutes > 0 ? minutes : 0;
}

/**
 * What one hour of this person's overtime is worth.
 *
 * Anyone with an explicit hourly rate is priced at it, exactly as before. The
 * rest — a salaried chef, a daily-wage cleaner — have no hourly rate to read,
 * so the basis is one day's pay spread over the hours that day actually
 * planned. `dayBasis` comes from the payroll engine, which is the only place
 * that knows what a day of this member's pay is.
 */
export function otHourlyBasis(hourlyRate: number, plannedHours: number, dayBasis: number): number {
  if (hourlyRate > 0) return hourlyRate;
  if (!dayBasis) return 0;
  return dayBasis / (plannedHours > 0 ? plannedHours : FALLBACK_DAY_HOURS);
}

export interface OtDay {
  date: string;
  /** Overtime actually worked, after rounding and the daily cap. */
  minutes: number;
  /** The part of that which is paid — less when approval is required. */
  paidMinutes: number;
  multiplier: number;
  amount: number;
  dayKind: DayKind;
  /** Why this day is worth what it is, quoted on the payslip. */
  reason: string;
}

export interface OtDayInput {
  date: string;
  totalHours: number;
  plannedHours: number;
  hourlyRate: number;
  dayBasis: number;
  rule: OvertimeRule;
  dayKind: DayKind;
  /** Minutes an approver signed off; ignored unless the rule requires approval. */
  approvedMinutes?: number;
}

/** One day's overtime, priced at the multiplier that day deserves. */
export function overtimeForDay(input: OtDayInput): OtDay {
  const { date, totalHours, plannedHours, hourlyRate, dayBasis, rule, dayKind } = input;
  const raw = overtimeMinutesOf(totalHours, rule);
  const rounded = roundOtMinutes(raw, rule.roundingMin);
  const capped = rule.maxOtPerDayHours > 0 ? Math.min(rounded, rule.maxOtPerDayHours * 60) : rounded;
  const multiplier = multiplierFor(dayKind, rule);
  const paid = rule.requireApproval ? Math.max(0, Math.min(capped, input.approvedMinutes ?? 0)) : capped;
  const basis = otHourlyBasis(hourlyRate, plannedHours, dayBasis);
  const amount = (paid / 60) * basis * multiplier;

  const kindLabel = dayKind === 'holiday' ? 'holiday' : dayKind === 'rest' ? 'rest day' : null;
  const bits = [kindLabel ? `${kindLabel} at ${otMultiplierLabel(multiplier)}` : `${otMultiplierLabel(multiplier)} overtime`];
  if (capped < rounded) bits.push('capped for the day');
  if (rule.requireApproval && paid < capped) bits.push('unapproved, unpaid');
  return {
    date,
    minutes: capped,
    paidMinutes: paid,
    multiplier,
    amount,
    dayKind,
    reason: `${(capped / 60).toFixed(1)} h over ${rule.dailyThresholdHours} h · ${bits.join(' · ')}`,
  };
}

export interface OtPeriod {
  entries: OtDay[];
  minutes: number;
  paidMinutes: number;
  unpaidMinutes: number;
  amount: number;
  /** Minutes the period cap removed, so the payslip can say so out loud. */
  cappedMinutes: number;
}

/**
 * A whole period of overtime days, with the monthly cap applied from the last
 * day backwards — the hours they worked first are the hours that get paid.
 */
export function overtimeForPeriod(days: OtDay[], rule: OvertimeRule): OtPeriod {
  const capMin = rule.maxOtPerMonthHours > 0 ? rule.maxOtPerMonthHours * 60 : 0;
  const entries = [...days];
  let excess = 0;
  if (capMin > 0) {
    let total = entries.reduce((s, d) => s + d.paidMinutes, 0);
    for (let i = entries.length - 1; i >= 0 && total > capMin; i--) {
      const trim = Math.min(entries[i].paidMinutes, total - capMin);
      if (trim <= 0) continue;
      const perPaidMin = entries[i].paidMinutes ? entries[i].amount / entries[i].paidMinutes : 0;
      const paidMinutes = entries[i].paidMinutes - trim;
      entries[i] = {
        ...entries[i],
        paidMinutes,
        amount: paidMinutes * perPaidMin,
        reason: `${entries[i].reason} · capped for the month`,
      };
      total -= trim;
      excess += trim;
    }
  }
  const minutes = entries.reduce((s, d) => s + d.minutes, 0);
  const paidMinutes = entries.reduce((s, d) => s + d.paidMinutes, 0);
  return {
    entries,
    minutes,
    paidMinutes,
    unpaidMinutes: Math.max(0, minutes - paidMinutes),
    amount: entries.reduce((s, d) => s + d.amount, 0),
    cappedMinutes: excess,
  };
}

/** "1.5×" / "2×" — the shape the rules tooltip and payslip both use. */
export function otMultiplierLabel(m: number): string {
  return `${Number(m.toFixed(2))}×`;
}

/* ------------------------------ overtime requests --------------------------- */

/**
 * A signed-off claim for extra hours. Only needed when the rule requires
 * approval, but recorded either way so a venue can turn the gate on later and
 * find the paper already there.
 */
export interface OvertimeRequest {
  id: string;
  staffId: string;
  date: string; // ISO
  minutes: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: string;
  approvedBy?: string;
  at: number;
}

/** Minutes an approver has signed off for one person on one day. */
export function approvedOtMinutes(staffId: string, date: string, requests: OvertimeRequest[]): number {
  return requests
    .filter((r) => r.staffId === staffId && r.date === date && r.status === 'approved')
    .reduce((s, r) => s + Math.max(0, r.minutes), 0);
}
