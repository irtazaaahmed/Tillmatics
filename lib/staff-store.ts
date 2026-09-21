'use client';

// Shared, real-time Staff data store.
//
// This is the single source of truth for the Staff module's employees,
// role permissions, weekly shifts and attendance. It exists because the admin
// shell mounts <StaffManagement /> with a *different React key per sub-tab*
// (Employees / Roles / Shifts / Attendance / Payroll), which remounts the
// component and would otherwise reset local state every time you switch tabs.
// Holding the data in a tiny framework-agnostic external store (subscribe /
// getSnapshot) consumed through React's `useSyncExternalStore` means every
// sub-tab reads and writes the exact same records, so the five screens are
// genuinely integrated: add an employee on Employees and they immediately
// appear in Roles counts, the Schedule roster, Attendance and Payroll. It also
// persists to localStorage so edits survive navigation and reloads.

import { useSyncExternalStore } from 'react';
import {
  INITIAL_STAFF,
  INITIAL_PERMISSIONS,
  INITIAL_SHIFTS,
  INITIAL_PREV_SHIFTS,
  INITIAL_SHIFT_TEMPLATES,
  INITIAL_ATTENDANCE,
  INITIAL_LEAVE,
  INITIAL_ADJUSTMENTS,
  ADJUSTMENT_META,
  STANDARD_DAY_HOURS,
  OVERTIME_MULTIPLIER,
  WORKING_DAYS_PER_MONTH,
  DEFAULT_LATENESS_RULE,
  DEFAULT_ATTENDANCE_POLICY,
  buildStaffSeed,
  periodOf,
  periodLabel,
  staffShiftIds,
  type AttendanceStatus,
  type AttendancePolicy,
  type LatenessRule,
  type QuotaLeaveType,
  type StaffMember,
  type PermissionMatrix,
  type Permission,
  type Shift,
  type ShiftTemplate,
  type AttendanceRecord,
  type CustomRole,
  type RoleOverrides,
  type LeaveRequest,
  type PayrollAdjustment,
  type PayrollRun,
  type ActivityEntry,
} from '@/components/staff/staff-data';
import { lateDeductionFor, minutesLate } from '@/lib/attendance-rule';
import {
  absenceCutIndex,
  dayKey,
  isAbsenceRecord,
  paidLeaveKeySet,
} from '@/lib/attendance-policy';

type Updater<T> = T | ((prev: T) => T);
const resolve = <T,>(u: Updater<T>, prev: T): T =>
  typeof u === 'function' ? (u as (p: T) => T)(prev) : u;

/* --------------------------------- State ---------------------------------- */

const STAFF_KEY = 'rms:staff';
const PERMS_KEY = 'rms:staff-permissions';
const SHIFTS_KEY = 'rms:staff-shifts';
const ATT_KEY = 'rms:staff-attendance';
const CASHIER_KEY = 'rms:staff-cashier-detached';
const CUSTOM_ROLES_KEY = 'rms:staff-custom-roles';
const ROLE_OVERRIDES_KEY = 'rms:staff-role-overrides';
const LEAVE_KEY = 'rms:staff-leave';
const ADJ_KEY = 'rms:staff-adjustments';
const PAID_KEY = 'rms:staff-payroll-paid';
const SESSION_KEY = 'rms:staff-session';
const ACTIVITY_KEY = 'rms:staff-activity';
const TEMPLATES_KEY = 'rms:staff-shift-templates';
const PREV_SHIFTS_KEY = 'rms:staff-prev-shifts';
const RUNS_KEY = 'rms:staff-payroll-runs';
const LATE_RULE_KEY = 'rms:staff-lateness-rule';
const POLICY_KEY = 'rms:staff-attendance-policy';

let staff: StaffMember[] = INITIAL_STAFF;
let permissions: PermissionMatrix = INITIAL_PERMISSIONS;
let shifts: Shift[] = INITIAL_SHIFTS;
let shiftTemplates: ShiftTemplate[] = INITIAL_SHIFT_TEMPLATES;
// Archived "last week" roster, kept so the Shifts page can duplicate it into
// the current week via "Copy Previous Week".
let previousWeekShifts: Shift[] = INITIAL_PREV_SHIFTS;
let attendance: AttendanceRecord[] = INITIAL_ATTENDANCE;
let customRoles: CustomRole[] = [];
// Per-role editable overrides (description / color tag / default pay type) so
// the advanced Roles page can edit built-in roles without touching the RoleKey
// union or the permission matrix.
let roleOverrides: RoleOverrides = {};
let leave: LeaveRequest[] = INITIAL_LEAVE;
let adjustments: PayrollAdjustment[] = INITIAL_ADJUSTMENTS;
// Finalized payroll runs keyed by scope key.
let payrollRuns: Record<string, PayrollRun> = {};
// Persisted "paid" ledger keyed by `${period}:${staffId}` → true once paid, so
// running payroll survives tab remounts and reloads.
let paidLedger: Record<string, boolean> = {};
// The currently "signed-in" staff member. This is the missing session concept:
// every permission check resolves against THIS user's role, and audit entries
// are attributed to them. Defaults to the owner.
let currentUserId: string = INITIAL_STAFF[0]?.id ?? '';
// Append-only audit trail of staff-module actions.
let activity: ActivityEntry[] = [];
// Global "Cashier View" filter. Lives in the store (not component state) so it
// persists as the admin shell remounts this module for each sub-tab.
let cashierDetached = false;
// The lateness ladder in force. Store-level rather than a constant because the
// Attendance screen lets the owner tune it, and every payroll figure — not just
// the sheet on screen — has to be priced against the same copy.
let latenessRule: LatenessRule = DEFAULT_LATENESS_RULE;

// Leave allowances and the absence charge. Same reasoning as the ladder: the
// payroll engine, the Attendance sheet and the leave approval screen must all
// price against one stored copy, not three hand-carried numbers.
let attendancePolicy: AttendancePolicy = DEFAULT_ATTENDANCE_POLICY;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const STAFF_PURGE_KEY = 'rms:staff-purged-dummy-v1';
// One-shot demo seeding, separate from the purge above: a profile that already
// has data still gets a team, a rota and a priced history to look at, while a
// demo row the manager deletes stays deleted (no by-id merge here).
const DEMO_SEED_KEY = 'rms:staff-demo-seeded-v1';

let hydrated = false;
function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    if (window.localStorage.getItem(STAFF_PURGE_KEY) !== 'done') {
      window.localStorage.removeItem(STAFF_KEY);
      window.localStorage.removeItem(SHIFTS_KEY);
      window.localStorage.removeItem(ATT_KEY);
      window.localStorage.removeItem(LEAVE_KEY);
      window.localStorage.removeItem(ADJ_KEY);
      window.localStorage.removeItem(PREV_SHIFTS_KEY);
      window.localStorage.removeItem(PAID_KEY);
      window.localStorage.removeItem(RUNS_KEY);
      window.localStorage.setItem(STAFF_PURGE_KEY, 'done');
      staff = [];
      shifts = [];
      attendance = [];
      leave = [];
      adjustments = [];
      previousWeekShifts = [];
    }
    const s = window.localStorage.getItem(STAFF_KEY);
    if (s) staff = JSON.parse(s);
    // A profile that saved its roster before these defaults existed must still
    // show them. Matching on id means an edited default is never overwritten.
    const missing = INITIAL_STAFF.filter((d) => !staff.some((m) => m.id === d.id));
    if (missing.length) staff = [...staff, ...missing];
    const p = window.localStorage.getItem(PERMS_KEY);
    if (p) permissions = JSON.parse(p);
    const sh = window.localStorage.getItem(SHIFTS_KEY);
    if (sh) shifts = JSON.parse(sh);
    const a = window.localStorage.getItem(ATT_KEY);
    if (a) attendance = JSON.parse(a);
    const c = window.localStorage.getItem(CASHIER_KEY);
    if (c) cashierDetached = JSON.parse(c);
    const cr = window.localStorage.getItem(CUSTOM_ROLES_KEY);
    if (cr) customRoles = JSON.parse(cr);
    const ro = window.localStorage.getItem(ROLE_OVERRIDES_KEY);
    if (ro) roleOverrides = JSON.parse(ro);
    const lv = window.localStorage.getItem(LEAVE_KEY);
    if (lv) leave = JSON.parse(lv);
    const adj = window.localStorage.getItem(ADJ_KEY);
    if (adj) adjustments = JSON.parse(adj);
    const pd = window.localStorage.getItem(PAID_KEY);
    if (pd) paidLedger = JSON.parse(pd);
    const se = window.localStorage.getItem(SESSION_KEY);
    if (se) currentUserId = JSON.parse(se);
    const ac = window.localStorage.getItem(ACTIVITY_KEY);
    if (ac) activity = JSON.parse(ac);
    const tp = window.localStorage.getItem(TEMPLATES_KEY);
    if (tp) shiftTemplates = JSON.parse(tp);
    const pw = window.localStorage.getItem(PREV_SHIFTS_KEY);
    if (pw) previousWeekShifts = JSON.parse(pw);
    const rn = window.localStorage.getItem(RUNS_KEY);
    if (rn) payrollRuns = JSON.parse(rn);
    const lr = window.localStorage.getItem(LATE_RULE_KEY);
    if (lr) latenessRule = sanitizeRule(JSON.parse(lr));
    const ap = window.localStorage.getItem(POLICY_KEY);
    if (ap) attendancePolicy = sanitizePolicy(JSON.parse(ap));

    if (window.localStorage.getItem(DEMO_SEED_KEY) !== 'done') {
      window.localStorage.setItem(DEMO_SEED_KEY, 'done');
      const seed = buildStaffSeed();
      const fresh = <T extends { id: string }>(next: T[], into: T[]) =>
        next.filter((n) => !into.some((x) => x.id === n.id));
      staff = [...staff, ...fresh(seed.staff, staff)];
      shifts = [...shifts, ...fresh(seed.shifts, shifts)];
      attendance = [...attendance, ...fresh(seed.attendance, attendance)];
      leave = [...leave, ...fresh(seed.leave, leave)];
      adjustments = [...adjustments, ...fresh(seed.adjustments, adjustments)];
      persist(STAFF_KEY, staff);
      persist(SHIFTS_KEY, shifts);
      persist(ATT_KEY, attendance);
      persist(LEAVE_KEY, leave);
      persist(ADJ_KEY, adjustments);
    }
  } catch {
    /* ignore parse / privacy-mode errors */
  }

  // Live-sync across browser tabs.
  window.addEventListener('storage', (e) => {
    try {
      if (e.key === STAFF_KEY && e.newValue) staff = JSON.parse(e.newValue);
      else if (e.key === PERMS_KEY && e.newValue) permissions = JSON.parse(e.newValue);
      else if (e.key === SHIFTS_KEY && e.newValue) shifts = JSON.parse(e.newValue);
      else if (e.key === ATT_KEY && e.newValue) attendance = JSON.parse(e.newValue);
      else if (e.key === CASHIER_KEY && e.newValue) cashierDetached = JSON.parse(e.newValue);
      else if (e.key === CUSTOM_ROLES_KEY && e.newValue) customRoles = JSON.parse(e.newValue);
      else if (e.key === ROLE_OVERRIDES_KEY && e.newValue) roleOverrides = JSON.parse(e.newValue);
      else if (e.key === LEAVE_KEY && e.newValue) leave = JSON.parse(e.newValue);
      else if (e.key === ADJ_KEY && e.newValue) adjustments = JSON.parse(e.newValue);
      else if (e.key === PAID_KEY && e.newValue) paidLedger = JSON.parse(e.newValue);
      else if (e.key === SESSION_KEY && e.newValue) currentUserId = JSON.parse(e.newValue);
      else if (e.key === ACTIVITY_KEY && e.newValue) activity = JSON.parse(e.newValue);
      else if (e.key === TEMPLATES_KEY && e.newValue) shiftTemplates = JSON.parse(e.newValue);
      else if (e.key === PREV_SHIFTS_KEY && e.newValue) previousWeekShifts = JSON.parse(e.newValue);
      else if (e.key === RUNS_KEY && e.newValue) payrollRuns = JSON.parse(e.newValue);
      else if (e.key === LATE_RULE_KEY && e.newValue) latenessRule = sanitizeRule(JSON.parse(e.newValue));
      else if (e.key === POLICY_KEY && e.newValue) attendancePolicy = sanitizePolicy(JSON.parse(e.newValue));
      else return;
      emit();
    } catch {
      /* ignore */
    }
  });
  emit();
}

/**
 * Clamp an owner-edited rule so a bad save can never zero or invert a payslip:
 * grace floors at 0, cuts stay 0–1, slabs sort, and the last one covers the day.
 */
function sanitizeRule(r: Partial<LatenessRule> | null | undefined): LatenessRule {
  const graceMin = Math.max(0, Math.round(Number(r?.graceMin) || 0));
  const slabs = (Array.isArray(r?.slabs) ? r.slabs : [])
    .map((s) => ({
      upToMin: Math.max(1, Math.round(Number(s?.upToMin) || 0)),
      dayCut: Math.min(1, Math.max(0, Number(s?.dayCut) || 0)),
    }))
    .filter((s) => s.upToMin > graceMin)
    .sort((a, b) => a.upToMin - b.upToMin);
  if (!slabs.length) return DEFAULT_LATENESS_RULE;
  slabs[slabs.length - 1] = { upToMin: 1440, dayCut: slabs[slabs.length - 1].dayCut };
  return { graceMin, slabs };
}

/**
 * Clamp a hand-edited policy the same way the ladder is clamped: fractions stay
 * 0–1 and day counts stay whole and non-negative, so a half-typed edit can never
 * zero or invert a payslip.
 */
function sanitizePolicy(p: Partial<AttendancePolicy> | null | undefined): AttendancePolicy {
  const frac = (v: unknown, fallback: number) =>
    Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : fallback;
  const days = (v: unknown, fallback: number) =>
    Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : fallback;
  const q = p?.leaveQuota;
  const a = p?.absence;
  const escalateFrom = Math.max(0, Math.round(Number(a?.escalateFrom) || 0));
  return {
    leaveQuota: {
      annual: days(q?.annual, DEFAULT_ATTENDANCE_POLICY.leaveQuota.annual),
      sick: days(q?.sick, DEFAULT_ATTENDANCE_POLICY.leaveQuota.sick),
      emergency: days(q?.emergency, DEFAULT_ATTENDANCE_POLICY.leaveQuota.emergency),
    },
    absence: {
      dayCut: frac(a?.dayCut, DEFAULT_ATTENDANCE_POLICY.absence.dayCut),
      forgiveFirst: a?.forgiveFirst === true,
      // A threshold of 0 or 1 would either never fire or fire on every absence,
      // so both are read as "escalation off".
      escalateFrom: escalateFrom <= 1 ? 0 : escalateFrom,
      escalateCut: frac(a?.escalateCut, DEFAULT_ATTENDANCE_POLICY.absence.escalateCut),
    },
  };
}

const persist = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota / privacy-mode errors */
  }
};

function subscribe(cb: () => void) {
  hydrate();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/* --------------------------------- Actions -------------------------------- */

export function setStaff(u: Updater<StaffMember[]>) {
  staff = resolve(u, staff);
  persist(STAFF_KEY, staff);
  emit();
}

/** Assign or unassign a staff member to/from a shift window */
export function setShiftMembership(staffId: string, windowId: string, member: boolean) {
  setStaff((prev) =>
    prev.map((s) => {
      if (s.id !== staffId) return s;
      const cur = staffShiftIds(s);
      const next = member
        ? Array.from(new Set([...cur, windowId]))
        : cur.filter((id) => id !== windowId);
      return { ...s, shiftIds: next };
    }),
  );
}
export function setPermissions(u: Updater<PermissionMatrix>) {
  permissions = resolve(u, permissions);
  persist(PERMS_KEY, permissions);
  emit();
}
export function setShifts(u: Updater<Shift[]>) {
  shifts = resolve(u, shifts);
  persist(SHIFTS_KEY, shifts);
  emit();
}
export function setShiftTemplates(u: Updater<ShiftTemplate[]>) {
  shiftTemplates = resolve(u, shiftTemplates);
  persist(TEMPLATES_KEY, shiftTemplates);
  emit();
}
export function setPreviousWeekShifts(u: Updater<Shift[]>) {
  previousWeekShifts = resolve(u, previousWeekShifts);
  persist(PREV_SHIFTS_KEY, previousWeekShifts);
  emit();
}
export function setPayrollRuns(u: Updater<Record<string, PayrollRun>>) {
  payrollRuns = resolve(u, payrollRuns);
  persist(RUNS_KEY, payrollRuns);
  emit();
}
export function setAttendance(u: Updater<AttendanceRecord[]>) {
  attendance = resolve(u, attendance);
  persist(ATT_KEY, attendance);
  emit();
}
export function setCashierDetached(u: Updater<boolean>) {
  cashierDetached = resolve(u, cashierDetached);
  persist(CASHIER_KEY, cashierDetached);
  emit();
}
/** Sanitized on write too: a half-typed edit from the Attendance screen must not reach storage. */
export function setLatenessRule(u: Updater<LatenessRule>) {
  hydrate();
  latenessRule = sanitizeRule(resolve(u, latenessRule));
  persist(LATE_RULE_KEY, latenessRule);
  emit();
}

export function getAttendancePolicy(): AttendancePolicy {
  hydrate();
  return attendancePolicy;
}

/** Sanitized on write like the ladder, so a bad edit cannot price a month wrong. */
export function setAttendancePolicy(u: Updater<AttendancePolicy>) {
  hydrate();
  attendancePolicy = sanitizePolicy(resolve(u, attendancePolicy));
  persist(POLICY_KEY, attendancePolicy);
  emit();
}
export function setCustomRoles(u: Updater<CustomRole[]>) {
  customRoles = resolve(u, customRoles);
  persist(CUSTOM_ROLES_KEY, customRoles);
  emit();
}
export function setRoleOverrides(u: Updater<RoleOverrides>) {
  roleOverrides = resolve(u, roleOverrides);
  persist(ROLE_OVERRIDES_KEY, roleOverrides);
  emit();
}
export function setLeave(u: Updater<LeaveRequest[]>) {
  leave = resolve(u, leave);
  persist(LEAVE_KEY, leave);
  emit();
}
export function setAdjustments(u: Updater<PayrollAdjustment[]>) {
  adjustments = resolve(u, adjustments);
  persist(ADJ_KEY, adjustments);
  emit();
}
export function setPaidLedger(u: Updater<Record<string, boolean>>) {
  paidLedger = resolve(u, paidLedger);
  persist(PAID_KEY, paidLedger);
  emit();
}
export function setCurrentUserId(u: Updater<string>) {
  currentUserId = resolve(u, currentUserId);
  persist(SESSION_KEY, currentUserId);
  emit();
}
/** Append one audit-log entry (newest first). Trimmed to the last 200 entries. */
export function logActivity(action: string, detail: string) {
  const entry: ActivityEntry = {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ts: Date.now(),
    actorId: currentUserId,
    action,
    detail,
  };
  activity = [entry, ...activity].slice(0, 200);
  persist(ACTIVITY_KEY, activity);
  emit();
}

/* --------------------------------- Hooks ---------------------------------- */

const getStaff = () => staff;
const getPermissions = () => permissions;
const getShifts = () => shifts;
const getShiftTemplates = () => shiftTemplates;
const getPreviousWeekShifts = () => previousWeekShifts;
const getPayrollRuns = () => payrollRuns;
const getAttendance = () => attendance;
const getCashierDetached = () => cashierDetached;
const getCustomRoles = () => customRoles;
const getRoleOverrides = () => roleOverrides;
const getLeave = () => leave;
const getAdjustments = () => adjustments;
const getPaidLedger = () => paidLedger;
const getCurrentUserId = () => currentUserId;
const getActivity = () => activity;

/** The ladder in force, hydrated first so callers outside React get the saved rule. */
export function getLatenessRule(): LatenessRule {
  hydrate();
  return latenessRule;
}

// Stable server snapshots (SSR) — always the seed references.
const serverStaff = () => INITIAL_STAFF;
const serverPermissions = () => INITIAL_PERMISSIONS;
const serverShifts = () => INITIAL_SHIFTS;
const serverShiftTemplates = () => INITIAL_SHIFT_TEMPLATES;
const serverPreviousWeekShifts = () => INITIAL_PREV_SHIFTS;
const EMPTY_RUNS: Record<string, PayrollRun> = {};
const serverPayrollRuns = () => EMPTY_RUNS;
const serverAttendance = () => INITIAL_ATTENDANCE;
const serverCashierDetached = () => false;
const EMPTY_CUSTOM_ROLES: CustomRole[] = [];
const serverCustomRoles = () => EMPTY_CUSTOM_ROLES;
const EMPTY_ROLE_OVERRIDES: RoleOverrides = {};
const serverRoleOverrides = () => EMPTY_ROLE_OVERRIDES;
const serverLeave = () => INITIAL_LEAVE;
const serverAdjustments = () => INITIAL_ADJUSTMENTS;
const EMPTY_PAID: Record<string, boolean> = {};
const serverPaidLedger = () => EMPTY_PAID;
const serverCurrentUserId = () => INITIAL_STAFF[0]?.id ?? '';
const EMPTY_ACTIVITY: ActivityEntry[] = [];
const serverActivity = () => EMPTY_ACTIVITY;

export function useStaff(): StaffMember[] {
  return useSyncExternalStore(subscribe, getStaff, serverStaff);
}
/**
 * The live roster for callers outside React (e.g. the shift PIN check at
 * submit time), so they read the saved records rather than the seed.
 */
export function getStaffSnapshot(): StaffMember[] {
  hydrate();
  return staff;
}
export function usePermissions(): PermissionMatrix {
  return useSyncExternalStore(subscribe, getPermissions, serverPermissions);
}
export function useShifts(): Shift[] {
  return useSyncExternalStore(subscribe, getShifts, serverShifts);
}
export function useShiftTemplates(): ShiftTemplate[] {
  return useSyncExternalStore(subscribe, getShiftTemplates, serverShiftTemplates);
}
export function usePreviousWeekShifts(): Shift[] {
  return useSyncExternalStore(subscribe, getPreviousWeekShifts, serverPreviousWeekShifts);
}
export function usePayrollRuns(): Record<string, PayrollRun> {
  return useSyncExternalStore(subscribe, getPayrollRuns, serverPayrollRuns);
}
export function useAttendance(): AttendanceRecord[] {
  return useSyncExternalStore(subscribe, getAttendance, serverAttendance);
}
export function useCashierDetached(): boolean {
  return useSyncExternalStore(subscribe, getCashierDetached, serverCashierDetached);
}
export function useLatenessRule(): LatenessRule {
  return useSyncExternalStore(subscribe, getLatenessRule, () => DEFAULT_LATENESS_RULE);
}

export function useAttendancePolicy(): AttendancePolicy {
  return useSyncExternalStore(subscribe, getAttendancePolicy, () => DEFAULT_ATTENDANCE_POLICY);
}
export function useCustomRoles(): CustomRole[] {
  return useSyncExternalStore(subscribe, getCustomRoles, serverCustomRoles);
}
export function useRoleOverrides(): RoleOverrides {
  return useSyncExternalStore(subscribe, getRoleOverrides, serverRoleOverrides);
}
export function useLeave(): LeaveRequest[] {
  return useSyncExternalStore(subscribe, getLeave, serverLeave);
}
export function useAdjustments(): PayrollAdjustment[] {
  return useSyncExternalStore(subscribe, getAdjustments, serverAdjustments);
}
export function usePaidLedger(): Record<string, boolean> {
  return useSyncExternalStore(subscribe, getPaidLedger, serverPaidLedger);
}
export function useCurrentUserId(): string {
  return useSyncExternalStore(subscribe, getCurrentUserId, serverCurrentUserId);
}
export function useActivity(): ActivityEntry[] {
  return useSyncExternalStore(subscribe, getActivity, serverActivity);
}

/* -------------------------------- Derived --------------------------------- */

/** Duration of a single shift in hours, correctly handling overnight shifts
 *  (e.g. 18:00 → 02:00 = 8h) so Schedule feeds Payroll with real numbers. */
export function shiftHours(start: string, end: string): number {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  let mins = eh * 60 + em - (sh * 60 + sm);
  if (mins <= 0) mins += 24 * 60; // crosses midnight
  return mins / 60;
}

/** Hours a single shift contributes. A manual `actualHours` override wins over
 *  the computed start→end duration — this is the bridge that lets the Shifts
 *  page feed adjusted hours into Attendance/Payroll for hourly staff. */
export function effectiveShiftHours(s: Shift): number {
  if (typeof s.actualHours === 'number' && !Number.isNaN(s.actualHours)) return s.actualHours;
  return shiftHours(s.start, s.end);
}

/** Total scheduled hours this week for a staff member, summed from the shared
 *  shifts list (honoring per-shift actual-hours overrides). This is the bridge
 *  that makes Payroll a real function of the Schedule instead of an invented
 *  number. */
export function weeklyHoursFor(staffId: string, list: Shift[]): number {
  return list
    .filter((s) => s.staffId === staffId)
    .reduce((sum, s) => sum + effectiveShiftHours(s), 0);
}

/** Standard paid working days used to convert a fixed monthly salary into a
 *  per-day rate for attendance-based deductions. Declared with the other pay
 *  constants so the lateness rule prices a "day" exactly as payroll does;
 *  re-exported here because every consumer of this module already looks here. */
export { WORKING_DAYS_PER_MONTH };

/** Attendance rollup for one staff member across the shared attendance list —
 *  the single source the Attendance and Payroll screens both read from. */
export function attendanceStatsFor(staffId: string, list: AttendanceRecord[]) {
  const mine = list.filter((a) => a.staffId === staffId);
  const worked = new Set(['present', 'on-time', 'late', 'half-day']);
  const present = mine.filter((a) => worked.has(a.status)).length;
  const late = mine.filter((a) => a.status === 'late').length;
  const absent = mine.filter((a) => a.status === 'absent').length;
  const hours = mine.reduce((sum, a) => sum + a.totalHours, 0);
  const lateMinutes = mine.reduce((sum, a) => sum + (a.lateMinutes ?? 0), 0);
  return { recorded: mine.length, present, late, lateMinutes, absent, hours };
}

/** Decide on-time vs late by comparing an actual clock-in against the planned
 *  start, allowing the rule's grace. Midnight-aware: a 00:40 arrival on a 23:00
 *  night shift is 100 minutes late, not "13 hours early". */
export function lateStatus(
  clockIn: string,
  shiftStart: string,
  graceMins = DEFAULT_LATENESS_RULE.graceMin,
): AttendanceStatus {
  return minutesLate(clockIn, shiftStart) > graceMins ? 'late' : 'on-time';
}

/* --------------------------- Permission checks ---------------------------- */

/** Resolve the effective permission set for a role, spanning built-in roles
 *  and runtime custom roles. */
export function permsForRole(
  role: string,
  permissions: PermissionMatrix,
  customRoles: CustomRole[],
): Record<string, boolean> {
  const builtin = (permissions as Record<string, Record<string, boolean>>)[role];
  if (builtin) return builtin;
  return customRoles.find((r) => r.key === role)?.perms ?? {};
}

/** Does a given role hold a permission? This is the check the whole module now
 *  actually gates on, instead of the toggles being cosmetic. */
export function roleHasPermission(
  role: string,
  perm: Permission,
  permissions: PermissionMatrix,
  customRoles: CustomRole[],
): boolean {
  return !!permsForRole(role, permissions, customRoles)[perm];
}

/* ------------------------------- Schedule --------------------------------- */

/** Minutes-from-midnight helper used for overlap math. */
function toMin(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

/** Do two time ranges on the same day overlap? Overnight-aware. */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const as = toMin(aStart);
  let ae = toMin(aEnd);
  if (ae <= as) ae += 24 * 60;
  const bs = toMin(bStart);
  let be = toMin(bEnd);
  if (be <= bs) be += 24 * 60;
  return as < be && bs < ae;
}

/** Existing shifts for a staff member on a day that overlap a candidate range.
 *  `ignoreId` lets the edit flow exclude the shift being edited. */
export function conflictingShifts(
  staffId: string,
  day: string,
  start: string,
  end: string,
  list: Shift[],
  ignoreId?: string,
): Shift[] {
  return list.filter(
    (s) =>
      s.staffId === staffId &&
      s.day === day &&
      s.id !== ignoreId &&
      rangesOverlap(start, end, s.start, s.end),
  );
}

/** Per-day coverage counts across active roster shifts, plus which days fall
 *  below a minimum staffing threshold. */
export function coverageByDay(shifts: Shift[], activeStaffIds: Set<string>, days: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of days) out[d] = 0;
  for (const s of shifts) {
    if (activeStaffIds.has(s.staffId) && d_in(out, s.day)) out[s.day] += 1;
  }
  return out;
}
function d_in(o: Record<string, number>, k: string) {
  return Object.prototype.hasOwnProperty.call(o, k);
}

/* ------------------------------- Attendance ------------------------------- */

/** Split a set of attendance records into the present/late/absent counts and
 *  regular-vs-overtime hours (anything beyond STANDARD_DAY_HOURS in a day)
 *  the Attendance and Payroll screens both build on. */
const PRESENT_SET = new Set<AttendanceStatus>(['present', 'on-time', 'late']);

export function statsForAttendance(mine: AttendanceRecord[]) {
  let regularHours = 0;
  let overtimeHours = 0;
  let present = 0; // full present days (incl on-time/late)
  let late = 0;
  let lateMinutes = 0;
  let absent = 0;
  let halfDays = 0;
  let leaveDays = 0;
  let holidayDays = 0;
  for (const a of mine) {
    if (a.status === 'absent') {
      absent += 1;
      continue;
    }
    if (a.status === 'leave') {
      leaveDays += 1;
      continue;
    }
    if (a.status === 'holiday') {
      holidayDays += 1;
      continue;
    }
    if (a.status === 'half-day') {
      halfDays += 1;
      lateMinutes += a.lateMinutes ?? 0;
      regularHours += Math.min(a.totalHours, STANDARD_DAY_HOURS);
      overtimeHours += Math.max(0, a.totalHours - STANDARD_DAY_HOURS);
      continue;
    }
    // present-type
    present += 1;
    if (a.status === 'late') late += 1;
    lateMinutes += a.lateMinutes ?? 0;
    regularHours += Math.min(a.totalHours, STANDARD_DAY_HOURS);
    overtimeHours += Math.max(0, a.totalHours - STANDARD_DAY_HOURS);
  }
  // Worked-day equivalent for daily-wage staff (half-days count as 0.5).
  const workedDays = present + halfDays * 0.5;
  return {
    recorded: mine.length,
    present,
    late,
    lateMinutes,
    absent,
    halfDays,
    leaveDays,
    holidayDays,
    workedDays,
    regularHours,
    overtimeHours,
    totalHours: regularHours + overtimeHours,
  };
}

/** Attendance rollup for a staff member within a "YYYY-MM" period, splitting
 *  regular vs overtime hours (anything beyond STANDARD_DAY_HOURS in a day). */
export function periodStatsFor(staffId: string, list: AttendanceRecord[], period: string) {
  return statsForAttendance(list.filter((a) => a.staffId === staffId && periodOf(a.date) === period));
}

/**
 * Is this date paid leave — approved, marked paid, *and* still inside the
 * allowance? All three, because a manager approving a fourteenth annual day was
 * approving a day the venue has no budget to pay for; the answer at payroll has
 * to be the venue's, not the mood of whoever clicked first.
 *
 * Callers that need it for many days at once go through `absenceCutIndex` or
 * `paidLeaveKeySet` instead, which expand every request once.
 */
export function isOnPaidLeave(
  staffId: string,
  date: string,
  leave: LeaveRequest[],
  policy: AttendancePolicy = getAttendancePolicy(),
): boolean {
  return paidLeaveKeySet(leave, policy).has(dayKey(staffId, date));
}

/* -------------------------------- Payroll --------------------------------- */

export interface PayrollLine {
  employmentType: StaffMember['employmentType'];
  regularHours: number;
  overtimeHours: number;
  regularPay: number; // salary (salaried) OR hours×rate (hourly)
  overtimePay: number;
  bonus: number;
  advance: number;
  extraDeduction: number; // one-off deductions
  absentDays: number;
  unpaidAbsentDays: number; // absences the employee is not paid for
  absentDeduction: number; // salaried only; each day at the policy's fraction
  lateMinutes: number; // total minutes late across the scope
  lateDeduction: number; // what the lateness ladder costs them in this scope
  adjustmentsNet: number; // bonus − advance − deduction
  gross: number;
  net: number;
}

/** A payroll window. Either a whole calendar month ("YYYY-MM") or an arbitrary
 *  custom date range — the engine treats both the same way via the matchers,
 *  so Payroll can run for a month with seeded data OR any ad-hoc range. */
export interface PayrollScope {
  key: string; // stable id, used for the paid ledger
  label: string; // human label for headers / CSV
  matchDate: (iso: string) => boolean; // for attendance + leave (day-level)
  matchPeriod: (period: string) => boolean; // for adjustments (month-level)
}

/** Readable label for a custom day range, e.g. "Aug 1 – Aug 15, 2026". */
function rangeLabel(lo: string, hi: string): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  const loD = new Date(lo + 'T00:00:00');
  const hiD = new Date(hi + 'T00:00:00');
  const year = hiD.getFullYear();
  return `${loD.toLocaleDateString('en-US', opts)} – ${hiD.toLocaleDateString('en-US', opts)}, ${year}`;
}

/** Scope for a single calendar month. */
export function monthScope(period: string): PayrollScope {
  return {
    key: period,
    label: periodLabel(period),
    matchDate: (iso) => periodOf(iso) === period,
    matchPeriod: (p) => p === period,
  };
}

/** Scope for an arbitrary [from, to] date range (inclusive, order-agnostic).
 *  Adjustments are month-keyed, so any adjustment whose month overlaps the
 *  range is included. */
export function rangeScope(from: string, to: string): PayrollScope {
  const lo = from <= to ? from : to;
  const hi = from <= to ? to : from;
  return {
    key: `range:${lo}:${hi}`,
    label: rangeLabel(lo, hi),
    matchDate: (iso) => iso >= lo && iso <= hi,
    matchPeriod: (p) => p >= periodOf(lo) && p <= periodOf(hi),
  };
}

/** The real payroll engine, generalised over a scope: hourly vs salaried,
 *  overtime at 1.5×, one-off bonuses / advances / deductions, salary
 *  deductions for UNPAID absences only (a granted leave allowance protects the
 *  day beneath it), and the lateness ladder priced against the shift the day
 *  was actually worked.
 *
 *  `rule` and `policy` default to whatever is in force in the store, not the
 *  factory settings, so a caller that forgets to pass them still cannot pay out
 *  a stale rate. */
export function payrollForScope(
  member: StaffMember,
  attendance: AttendanceRecord[],
  adjustments: PayrollAdjustment[],
  leave: LeaveRequest[],
  scope: PayrollScope,
  rule: LatenessRule = getLatenessRule(),
  policy: AttendancePolicy = getAttendancePolicy(),
): PayrollLine {
  const mine = attendance.filter((a) => a.staffId === member.id && scope.matchDate(a.date));
  const stats = statsForAttendance(mine);

  const adj = adjustments.filter((a) => a.staffId === member.id && scope.matchPeriod(a.period));
  let bonus = 0;
  let advance = 0;
  let extraDeduction = 0;
  for (const a of adj) {
    if (a.type === 'bonus') bonus += a.amount;
    else if (a.type === 'advance') advance += a.amount;
    else extraDeduction += a.amount;
  }

  const overtimePay = stats.overtimeHours * member.hourlyRate * OVERTIME_MULTIPLIER;

  // Unpaid absences + unpaid leave (beyond what an allowance actually covers) —
  // these drive the salaried deduction. Holidays never deduct, and a day the
  // policy forgives is counted as unpaid but charged nothing.
  const paidKeys = paidLeaveKeySet(leave, policy);
  const cuts = absenceCutIndex(attendance, leave, policy);
  let unpaidAbsentDays = 0;
  let absenceCutDays = 0;
  for (const a of mine) {
    if (!isAbsenceRecord(a)) continue;
    const key = dayKey(member.id, a.date);
    if (paidKeys.has(key)) continue;
    unpaidAbsentDays += 1;
    absenceCutDays += cuts.get(key) ?? 0;
  }

  let regularPay: number;
  let absentDeduction = 0;
  if (member.employmentType === 'hourly') {
    regularPay = stats.regularHours * member.hourlyRate;
  } else if (member.employmentType === 'daily') {
    // Daily wage: paid strictly for each day actually worked (half-days = 0.5),
    // so unpaid absences simply aren't paid — no separate deduction needed.
    regularPay = stats.workedDays * (member.dailyRate ?? 0);
  } else {
    regularPay = member.monthlySalary;
    const perDay = member.monthlySalary / WORKING_DAYS_PER_MONTH;
    // Each absence is worth the fraction the policy says for its position in the
    // month — a quarter day, a whole one, or nothing if it was the forgiven
    // first. Absences outside the scope still count toward that position.
    absentDeduction = absenceCutDays * perDay;
  }

  // Priced per record against that day's own window, so the same 40 minutes cost
  // less on a 6-hour shift than a 10-hour one. Absent/leave/holiday return 0 —
  // the absence rule above owns those days and must not bill them twice.
  const lateDeduction = mine.reduce((sum, a) => sum + lateDeductionFor(member, a, rule), 0);

  const adjustmentsNet = bonus - advance - extraDeduction;
  const gross = regularPay + overtimePay + bonus;
  const net = Math.max(
    0,
    regularPay + overtimePay - absentDeduction - lateDeduction + adjustmentsNet,
  );

  return {
    employmentType: member.employmentType,
    regularHours: stats.regularHours,
    overtimeHours: stats.overtimeHours,
    regularPay,
    overtimePay,
    bonus,
    advance,
    extraDeduction,
    absentDays: stats.absent,
    unpaidAbsentDays,
    absentDeduction,
    lateMinutes: stats.lateMinutes,
    lateDeduction,
    adjustmentsNet,
    gross,
    net,
  };
}

/** Convenience wrapper: run payroll for a whole "YYYY-MM" month. */
export function payrollFor(
  member: StaffMember,
  attendance: AttendanceRecord[],
  adjustments: PayrollAdjustment[],
  leave: LeaveRequest[],
  period: string,
  rule: LatenessRule = getLatenessRule(),
  policy: AttendancePolicy = getAttendancePolicy(),
): PayrollLine {
  return payrollForScope(member, attendance, adjustments, leave, monthScope(period), rule, policy);
}

/** Stable ledger key for a paid mark. */
export function paidKey(period: string, staffId: string): string {
  return `${period}:${staffId}`;
}

/** Build a payroll CSV string for a period. */
export function payrollCSV(
  rows: { member: StaffMember; line: PayrollLine; paid: boolean }[],
  period: string,
): string {
  const header = [
    'Staff',
    'Role',
    'Type',
    'Reg Hours',
    'OT Hours',
    'Regular Pay',
    'OT Pay',
    'Bonus',
    'Advance',
    'Deduction',
    'Absent Days',
    'Absent Deduction',
    'Late Minutes',
    'Late Deduction',
    'Net Pay',
    'Status',
  ];
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((r) =>
    [
      `${r.member.firstName} ${r.member.lastName}`,
      r.member.role,
      r.line.employmentType,
      r.line.regularHours.toFixed(1),
      r.line.overtimeHours.toFixed(1),
      Math.round(r.line.regularPay),
      Math.round(r.line.overtimePay),
      Math.round(r.line.bonus),
      Math.round(r.line.advance),
      Math.round(r.line.extraDeduction),
      r.line.unpaidAbsentDays,
      Math.round(r.line.absentDeduction),
      r.line.lateMinutes,
      Math.round(r.line.lateDeduction),
      Math.round(r.line.net),
      r.paid ? 'Paid' : 'Pending',
    ]
      .map(esc)
      .join(','),
  );
  return [`Payroll — ${period}`, header.join(','), ...lines].join('\n');
}

/** Trigger a client-side download of arbitrary text as a file. */
export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8;') {
  if (typeof window === 'undefined') return;
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
