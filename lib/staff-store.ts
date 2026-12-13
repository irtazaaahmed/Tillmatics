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
  WEEK_DAYS,
  WORKING_DAYS_PER_MONTH,
  DEFAULT_LATENESS_RULE,
  DEFAULT_ATTENDANCE_POLICY,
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
} from '@/components/staff/staff-data';
import { setAuditActor } from '@/lib/audit-store';
import { lateDeductionFor, minutesLate, dayBasisFor, plannedHoursOf } from '@/lib/attendance-rule';
import {
  absenceCutIndex,
  dayKey,
  isAbsenceRecord,
  paidLeaveKeySet,
  policyForMember,
} from '@/lib/attendance-policy';
import {
  rateOn,
  salariedBasePay,
  perDayOf,
  ratesOf,
  type PayRates,
  type SalaryRevision,
} from '@/lib/salary-history';
import {
  DEFAULT_OVERTIME_RULE,
  approvedOtMinutes,
  dayKindFor,
  otMultiplierLabel,
  overtimeForDay,
  overtimeForPeriod,
  sanitizeOvertimeRule,
  type Holiday,
  type OtDay,
  type OvertimeRequest,
  type OvertimeRule,
} from '@/lib/overtime-rule';
import { readStored, wrap } from '@/lib/staff-storage';
import { hashPin, isHashedPin, verifyPin } from '@/lib/pin-security';

// Legacy seed PINs from before seed accounts were removed. MIGRATION DETECTION
// ONLY — used to flag existing accounts still on a default PIN. Never used to
// create accounts or sign anyone in.
const LEGACY_DEFAULT_PIN_BY_ROLE: Record<string, string> = {
  owner: '333333',
  manager: '222222',
  cashier: '111111',
  waiter: '444444',
};

function normalizeStaffPins(list: StaffMember[]): { list: StaffMember[]; changed: boolean } {
  let changed = false;
  const next = list.map((m) => {
    const raw = (m.pin ?? '').trim();
    const pin = raw && !isHashedPin(raw) && /^\d{6}$/.test(raw) ? hashPin(raw) : m.pin;
    // Legacy-default migration: flag while the PIN still verifies against the
    // role's old seed default; clear as soon as it no longer does (this also
    // clears the flag when the PIN is changed via the existing Staff form,
    // which saves through setStaff → here).
    const legacyPin = LEGACY_DEFAULT_PIN_BY_ROLE[m.role];
    const pinChangeRequired =
      legacyPin && pin
        ? verifyPin(legacyPin, pin)
          ? true
          : undefined
        : m.pinChangeRequired;
    if (pin === m.pin && pinChangeRequired === m.pinChangeRequired) return m;
    changed = true;
    return { ...m, pin, pinChangeRequired };
  });
  return { list: changed ? next : list, changed };
}

type Updater<T> = T | ((prev: T) => T);
const resolve = <T,>(u: Updater<T>, prev: T): T =>
  typeof u === 'function' ? (u as (p: T) => T)(prev) : u;

const uid = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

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
const TEMPLATES_KEY = 'rms:staff-shift-templates';
const PREV_SHIFTS_KEY = 'rms:staff-prev-shifts';
const RUNS_KEY = 'rms:staff-payroll-runs';
const LATE_RULE_KEY = 'rms:staff-lateness-rule';
const POLICY_KEY = 'rms:staff-attendance-policy';
const SALARY_HIST_KEY = 'rms:staff-salary-history';
const OT_RULE_KEY = 'rms:staff-overtime-rule';
const OT_REQ_KEY = 'rms:staff-overtime-requests';
const HOLIDAYS_KEY = 'rms:staff-holidays';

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
// The currently "signed-in" staff member. Permission checks resolve against
// THIS user's role and audit entries are attributed to them. Empty = nobody
// signed in; there is no default/owner fallback user.
let currentUserId = '';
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

// Pay is effective-dated: the rate a past day was priced at is a fact about that
// day, so a raise given in October cannot re-write September's payslip.
let salaryHistory: SalaryRevision[] = [];
// Overtime terms, which used to be two constants inside the payroll engine.
let overtimeRule: OvertimeRule = DEFAULT_OVERTIME_RULE;
let overtimeRequests: OvertimeRequest[] = [];
// The venue's calendar: what counts as a paid holiday and what counts as shut.
let holidays: Holiday[] = [];

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const STAFF_PURGE_KEY = 'rms:staff-purged-dummy-v1';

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
    // Every read goes through the versioned envelope: a value saved before
    // versioning existed arrives un-wrapped and is migrated rather than dropped.
    const loadedStaff = readStored(window.localStorage.getItem(STAFF_KEY), staff, STAFF_KEY);
    // No seed staff is ever merged in: the stored roster is the whole roster.
    // (Fresh install = empty array = nobody can sign in yet.)
    const normalized = normalizeStaffPins(loadedStaff);
    staff = normalized.list;
    if (normalized.changed) persist(STAFF_KEY, staff);
    permissions = readStored(window.localStorage.getItem(PERMS_KEY), permissions);
    shifts = readStored(window.localStorage.getItem(SHIFTS_KEY), shifts);
    attendance = readStored(window.localStorage.getItem(ATT_KEY), attendance);
    cashierDetached = readStored(window.localStorage.getItem(CASHIER_KEY), cashierDetached);
    customRoles = readStored(window.localStorage.getItem(CUSTOM_ROLES_KEY), customRoles);
    roleOverrides = readStored(window.localStorage.getItem(ROLE_OVERRIDES_KEY), roleOverrides);
    leave = readStored(window.localStorage.getItem(LEAVE_KEY), leave);
    adjustments = readStored(window.localStorage.getItem(ADJ_KEY), adjustments);
    paidLedger = readStored(window.localStorage.getItem(PAID_KEY), paidLedger);
    currentUserId = readStored(window.localStorage.getItem(SESSION_KEY), currentUserId);
    // A stored id that no longer resolves to a real staff record is signed out.
    if (currentUserId && !staff.some((m) => m.id === currentUserId)) currentUserId = '';
    shiftTemplates = readStored(window.localStorage.getItem(TEMPLATES_KEY), shiftTemplates);
    previousWeekShifts = readStored(window.localStorage.getItem(PREV_SHIFTS_KEY), previousWeekShifts);
    payrollRuns = readStored(window.localStorage.getItem(RUNS_KEY), payrollRuns);
    latenessRule = sanitizeRule(readStored(window.localStorage.getItem(LATE_RULE_KEY), null));
    attendancePolicy = sanitizePolicy(readStored(window.localStorage.getItem(POLICY_KEY), null));
    salaryHistory = readStored(window.localStorage.getItem(SALARY_HIST_KEY), salaryHistory);
    overtimeRule = sanitizeOvertimeRule(readStored(window.localStorage.getItem(OT_RULE_KEY), null));
    overtimeRequests = readStored(window.localStorage.getItem(OT_REQ_KEY), overtimeRequests);
    holidays = readStored(window.localStorage.getItem(HOLIDAYS_KEY), holidays);
  } catch {
    /* ignore parse / privacy-mode errors */
  }

  // Live-sync across browser tabs.
  window.addEventListener('storage', (e) => {
    try {
      if (e.key === STAFF_KEY && e.newValue) staff = normalizeStaffPins(readStored(e.newValue, staff, STAFF_KEY)).list;
      else if (e.key === PERMS_KEY && e.newValue) permissions = readStored(e.newValue, permissions);
      else if (e.key === SHIFTS_KEY && e.newValue) shifts = readStored(e.newValue, shifts);
      else if (e.key === ATT_KEY && e.newValue) attendance = readStored(e.newValue, attendance);
      else if (e.key === CASHIER_KEY && e.newValue) cashierDetached = readStored(e.newValue, cashierDetached);
      else if (e.key === CUSTOM_ROLES_KEY && e.newValue) customRoles = readStored(e.newValue, customRoles);
      else if (e.key === ROLE_OVERRIDES_KEY && e.newValue) roleOverrides = readStored(e.newValue, roleOverrides);
      else if (e.key === LEAVE_KEY && e.newValue) leave = readStored(e.newValue, leave);
      else if (e.key === ADJ_KEY && e.newValue) adjustments = readStored(e.newValue, adjustments);
      else if (e.key === PAID_KEY && e.newValue) paidLedger = readStored(e.newValue, paidLedger);
      else if (e.key === SESSION_KEY && e.newValue) currentUserId = readStored(e.newValue, currentUserId);
      else if (e.key === TEMPLATES_KEY && e.newValue) shiftTemplates = readStored(e.newValue, shiftTemplates);
      else if (e.key === PREV_SHIFTS_KEY && e.newValue) previousWeekShifts = readStored(e.newValue, previousWeekShifts);
      else if (e.key === RUNS_KEY && e.newValue) payrollRuns = readStored(e.newValue, payrollRuns);
      else if (e.key === LATE_RULE_KEY && e.newValue) latenessRule = sanitizeRule(readStored(e.newValue, null));
      else if (e.key === POLICY_KEY && e.newValue) attendancePolicy = sanitizePolicy(readStored(e.newValue, null));
      else if (e.key === SALARY_HIST_KEY && e.newValue) salaryHistory = readStored(e.newValue, salaryHistory);
      else if (e.key === OT_RULE_KEY && e.newValue) overtimeRule = sanitizeOvertimeRule(readStored(e.newValue, null));
      else if (e.key === OT_REQ_KEY && e.newValue) overtimeRequests = readStored(e.newValue, overtimeRequests);
      else if (e.key === HOLIDAYS_KEY && e.newValue) holidays = readStored(e.newValue, holidays);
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
    window.localStorage.setItem(key, wrap(value));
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
  staff = normalizeStaffPins(resolve(u, staff)).list;
  persist(STAFF_KEY, staff);
  emit();
}

/**
 * First-run setup: create the one owner account on a fresh install.
 * Succeeds ONLY while the roster is empty. The PIN is validated with the same
 * rules as the Staff form (exactly 6 digits, unique — validateStaffForm in
 * staff-data.ts) and stored hashed via setStaff → normalizeStaffPins.
 * Returns the stored staff record (hashed PIN); throws Error on any failure.
 */
export function createFirstOwner(input: { name: string; pin: string }): StaffMember {
  hydrate();
  if (staff.length > 0) throw new Error('An owner account already exists.');
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('Owner name is required.');
  const pin = (input.pin ?? '').trim();
  if (!/^\d{6}$/.test(pin)) throw new Error('PIN must be exactly 6 digits.');
  if (staff.some((s) => verifyPin(pin, s.pin))) throw new Error('This PIN is already used by another staff member.');
  if (verifyPin(LEGACY_DEFAULT_PIN_BY_ROLE.owner, pin)) throw new Error('Choose a PIN other than the old default.');
  const [firstName, ...rest] = name.split(/\s+/);
  const member: StaffMember = {
    id: uid('s'),
    firstName,
    lastName: rest.join(' '),
    role: 'owner',
    status: 'active',
    email: '',
    phone: '',
    shiftStart: '10:00',
    shiftEnd: '22:00',
    employmentType: 'salaried',
    monthlySalary: 0,
    hourlyRate: 0,
    hireDate: '',
    daysAvailable: [...WEEK_DAYS],
    pin,
  };
  setStaff((prev) => [...prev, member]);
  const created = staff.find((s) => s.id === member.id);
  if (!created) throw new Error('Could not create the owner account.');
  return created;
}

/**
 * Change a staff member's POS PIN (same validation/hashing as the Staff form,
 * via setStaff → normalizeStaffPins) and clear the legacy-default
 * pinChangeRequired flag. The new PIN must be 6 digits, unique across staff,
 * and not the role's legacy default. Returns the stored record; throws Error
 * on any failure.
 */
export function changeStaffPin(staffId: string, newPin: string): StaffMember {
  hydrate();
  const target = staff.find((s) => s.id === staffId);
  if (!target) throw new Error('Staff member not found.');
  const pin = (newPin ?? '').trim();
  if (!/^\d{6}$/.test(pin)) throw new Error('PIN must be exactly 6 digits.');
  if (staff.some((s) => s.id !== staffId && verifyPin(pin, s.pin))) throw new Error('This PIN is already used by another staff member.');
  const legacyPin = LEGACY_DEFAULT_PIN_BY_ROLE[target.role];
  if (legacyPin && verifyPin(legacyPin, pin)) throw new Error('Choose a PIN other than the old default.');
  setStaff((prev) =>
    prev.map((s) => (s.id === staffId ? { ...s, pin, pinChangeRequired: undefined } : s)),
  );
  const updated = staff.find((s) => s.id === staffId);
  if (!updated) throw new Error('Staff member not found.');
  return updated;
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
/** Pay, overtime terms and the venue calendar are rules like the ladder: one
 *  stored copy, read by every screen that prices anything. */
export function setSalaryHistory(u: Updater<SalaryRevision[]>) {
  salaryHistory = resolve(u, salaryHistory);
  persist(SALARY_HIST_KEY, salaryHistory);
  emit();
}

export function setOvertimeRule(u: Updater<OvertimeRule>) {
  overtimeRule = sanitizeOvertimeRule(resolve(u, overtimeRule));
  persist(OT_RULE_KEY, overtimeRule);
  emit();
}

export function getOvertimeRule(): OvertimeRule {
  hydrate();
  return overtimeRule;
}

export function setOvertimeRequests(u: Updater<OvertimeRequest[]>) {
  overtimeRequests = resolve(u, overtimeRequests);
  persist(OT_REQ_KEY, overtimeRequests);
  emit();
}

export function setHolidays(u: Updater<Holiday[]>) {
  holidays = resolve(u, holidays);
  persist(HOLIDAYS_KEY, holidays);
  emit();
}

/**
 * Record a pay change and move the live record onto the new rate.
 *
 * A person's FIRST revision also writes an opening row at their hire date
 * carrying the OLD rate. Without that row there is nothing to price the days
 * before the raise with, and the engine would answer with today's figure — which
 * is precisely the bug effective-dated pay exists to stop.
 */
export function applySalaryRevision(
  staffId: string,
  next: PayRates,
  effectiveFrom: string,
  reason: string,
): SalaryRevision | null {
  hydrate();
  const member = staff.find((m) => m.id === staffId);
  if (!member) return null;
  const at = Date.now();
  const opening: SalaryRevision[] = salaryHistory.some((r) => r.staffId === staffId)
    ? []
    : [
        {
          ...ratesOf(member),
          id: uid('sal'),
          staffId,
          effectiveFrom: member.hireDate || '2000-01-01',
          reason: 'Original rate',
          approvedBy: currentUserId,
          at: at - 1,
        },
      ];
  const revision: SalaryRevision = {
    ...next,
    id: uid('sal'),
    staffId,
    effectiveFrom,
    reason,
    approvedBy: currentUserId,
    at,
  };
  setSalaryHistory((prev) => [...opening, ...prev, revision]);
  setStaff((prev) => prev.map((m) => (m.id === staffId ? { ...m, ...next } : m)));
  return revision;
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
  // The trail lives in lib/audit-store.ts, which must be told who is acting without
  // importing this module back — that edge would close a cycle.
  setAuditActor(currentUserId);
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
const serverCurrentUserId = () => '';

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

/** Which close actions the Payroll tab's month on screen actually offers. The page
 *  banner renders exactly these, so a Finalize pill never appears on a month the
 *  signed-in role cannot close — the same rule that hides the banner Export when no
 *  provider is registered. Null means the Payroll tab is not mounted. */
export type PayrollActions = { finalize: boolean; reopen: boolean };
let payrollActions: PayrollActions | null = null;
const getPayrollActions = () => payrollActions;
export function setPayrollActions(next: PayrollActions | null): void {
  const same =
    (!payrollActions && !next) ||
    (!!payrollActions &&
      !!next &&
      payrollActions.finalize === next.finalize &&
      payrollActions.reopen === next.reopen);
  if (same) return;
  payrollActions = next;
  emit();
}
export function usePayrollActions(): PayrollActions | null {
  return useSyncExternalStore(subscribe, getPayrollActions, () => null);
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

// Stable server snapshots: a new array per call would make useSyncExternalStore
// re-render in a loop on the first paint.
const serverSalaryHistory: SalaryRevision[] = [];
const serverOvertimeRequests: OvertimeRequest[] = [];
const serverHolidays: Holiday[] = [];

export function getSalaryHistory(): SalaryRevision[] {
  hydrate();
  return salaryHistory;
}
export function useSalaryHistory(): SalaryRevision[] {
  return useSyncExternalStore(subscribe, getSalaryHistory, () => serverSalaryHistory);
}
export function useOvertimeRule(): OvertimeRule {
  return useSyncExternalStore(subscribe, getOvertimeRule, () => DEFAULT_OVERTIME_RULE);
}
export function getOvertimeRequests(): OvertimeRequest[] {
  hydrate();
  return overtimeRequests;
}
export function useOvertimeRequests(): OvertimeRequest[] {
  return useSyncExternalStore(subscribe, getOvertimeRequests, () => serverOvertimeRequests);
}
export function getHolidays(): Holiday[] {
  hydrate();
  return holidays;
}
export function useHolidays(): Holiday[] {
  return useSyncExternalStore(subscribe, getHolidays, () => serverHolidays);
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
  member: Pick<StaffMember, 'id' | 'sickLeaveQuota'>,
  date: string,
  leave: LeaveRequest[],
  policy: AttendancePolicy = getAttendancePolicy(),
): boolean {
  return paidLeaveKeySet(leave, policyForMember(policy, member)).has(dayKey(member.id, date));
}

/* -------------------------------- Payroll --------------------------------- */

/** Every finalized payroll run posts one expense line whose description starts with
 *  this prefix. The Payroll tab writes it and Financials reads it to split payroll
 *  out of money-out, so the two can never drift apart and double-count a month. */
export const PAYROLL_EXPENSE_PREFIX = 'Payroll run — ';

export interface PayrollLine {
  employmentType: StaffMember['employmentType'];
  regularHours: number;
  overtimeHours: number;
  regularPay: number; // salary (salaried) OR hours×rate (hourly)
  overtimePay: number;
  /** The part of overtime that is holiday / rest-day premium, not the base rate. */
  holidayPay: number;
  restDayPay: number;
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
  otMinutes: number; // overtime worked and paid
  otUnpaidMinutes: number; // worked but not paid (unapproved, or capped away)
  /** A pay change fell inside this period, so it was priced at two rates. */
  rateSplit: boolean;
  earnings: PayComponent[];
  deductions: PayComponent[];
  warnings: string[];
}

/** A payroll window. Either a whole calendar month ("YYYY-MM") or an arbitrary
 *  custom date range — the engine treats both the same way via the matchers,
 *  so Payroll can run for a month with seeded data OR any ad-hoc range. */
export interface PayrollScope {
  key: string; // stable id, used for the paid ledger
  label: string; // human label for headers / CSV
  from: string; // first day of the window, ISO — what a pay change is measured against
  to: string; // last day of the window, ISO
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
  const [y, m] = period.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return {
    key: period,
    label: periodLabel(period),
    from: `${period}-01`,
    to: `${period}-${String(last).padStart(2, '0')}`,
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
    from: lo,
    to: hi,
    matchDate: (iso) => iso >= lo && iso <= hi,
    matchPeriod: (p) => p >= periodOf(lo) && p <= periodOf(hi),
  };
}

/** One line on a payslip, with the reason the engine produced it. Screens print
 *  these; none of them adds numbers up by hand. */
export interface PayComponent {
  key: string;
  label: string;
  amount: number;
  why?: string;
}

/** Extra pricing context. Everything defaults to what is in force in the store,
 *  so a caller that passes nothing still cannot price against a stale rule. */
export interface PayContext {
  otRule?: OvertimeRule;
  history?: SalaryRevision[];
  holidays?: Holiday[];
  otRequests?: OvertimeRequest[];
}

/** Statuses that count as time at the till. Anything else was not a working day,
 *  and the absence rule is what owns it. */
const WORKED_STATUSES = new Set<AttendanceStatus>(['present', 'on-time', 'late', 'half-day']);

/** The real payroll engine, generalised over a scope: hourly vs salaried,
 *  overtime at the stored rule's multiplier on the day's own kind, one-off
 *  bonuses / advances / deductions, salary deductions for UNPAID absences only
 *  (a granted leave allowance protects the day beneath it), and the lateness
 *  ladder priced against the shift the day was actually worked — every day at
 *  the rate that was in force beneath it.
 *
 *  `rule`, `policy` and `pay` default to whatever is in force in the store, not
 *  the factory settings, so a caller that forgets to pass them still cannot pay
 *  out a stale rate. */
export function payrollForScope(
  member: StaffMember,
  attendance: AttendanceRecord[],
  adjustments: PayrollAdjustment[],
  leave: LeaveRequest[],
  scope: PayrollScope,
  rule: LatenessRule = getLatenessRule(),
  basePolicy: AttendancePolicy = getAttendancePolicy(),
  pay: PayContext = {},
): PayrollLine {
  // The venue policy with THIS employee's own sick allowance folded in, resolved
  // once at the top so the paid-leave set and the absence cuts below cannot drift
  // apart by each reading a different allowance.
  const policy = policyForMember(basePolicy, member);
  const otRule = pay.otRule ?? getOvertimeRule();
  const history = pay.history ?? getSalaryHistory();
  const holidays = pay.holidays ?? getHolidays();
  const otRequests = pay.otRequests ?? getOvertimeRequests();

  const mine = attendance.filter((a) => a.staffId === member.id && scope.matchDate(a.date));
  const stats = statsForAttendance(mine);

  /** The member as they were paid on one day — same record, that day's rates —
   *  so every existing pricer can be handed it unchanged. */
  const pricedOn = (iso: string): StaffMember => ({ ...member, ...rateOn(member, iso, history) });

  const adj = adjustments.filter((a) => a.staffId === member.id && scope.matchPeriod(a.period));
  let bonus = 0;
  let advance = 0;
  let extraDeduction = 0;
  for (const a of adj) {
    if (a.type === 'bonus') bonus += a.amount;
    else if (a.type === 'advance') advance += a.amount;
    else extraDeduction += a.amount;
  }

  /* ------------------------------- overtime -------------------------------- */
  const otDays: OtDay[] = [];
  for (const a of mine) {
    if (!WORKED_STATUSES.has(a.status) || !a.totalHours) continue;
    const m = pricedOn(a.date);
    const planned = plannedHoursOf(a);
    const day = overtimeForDay({
      date: a.date,
      totalHours: a.totalHours,
      plannedHours: planned,
      hourlyRate: m.hourlyRate ?? 0,
      dayBasis: dayBasisFor(m, planned),
      rule: otRule,
      dayKind: dayKindFor(a.date, m.daysAvailable ?? [], holidays),
      approvedMinutes: approvedOtMinutes(member.id, a.date, otRequests),
    });
    if (day.minutes > 0) otDays.push(day);
  }
  const ot = overtimeForPeriod(otDays, otRule);
  const overtimePay = ot.amount;
  // The premium part of a holiday or rest-day shift, split out of the overtime
  // line so a payslip can show what the premium cost rather than burying it.
  const premiumOf = (d: OtDay) =>
    d.paidMinutes > 0 && otRule.multiplier > 0 && d.multiplier > otRule.multiplier
      ? d.amount * (1 - otRule.multiplier / d.multiplier)
      : 0;
  const holidayPay = ot.entries.filter((d) => d.dayKind === 'holiday').reduce((s, d) => s + premiumOf(d), 0);
  const restDayPay = ot.entries.filter((d) => d.dayKind === 'rest').reduce((s, d) => s + premiumOf(d), 0);
  const overtimeBase = overtimePay - holidayPay - restDayPay;

  /* ---------------------------- unpaid absences ---------------------------- */
  // Unpaid absences + unpaid leave (beyond what an allowance actually covers) —
  // these drive the salaried deduction. Holidays never deduct, and a day the
  // policy forgives is counted as unpaid but charged nothing. Each day is
  // charged against the salary that was in force under it.
  const paidKeys = paidLeaveKeySet(leave, policy);
  const cuts = absenceCutIndex(attendance, leave, policy);
  let unpaidAbsentDays = 0;
  let absentDeduction = 0;
  for (const a of mine) {
    if (!isAbsenceRecord(a)) continue;
    const key = dayKey(member.id, a.date);
    if (paidKeys.has(key)) continue;
    unpaidAbsentDays += 1;
    const fraction = cuts.get(key) ?? 0;
    if (fraction > 0) {
      absentDeduction += fraction * perDayOf(rateOn(member, a.date, history), WORKING_DAYS_PER_MONTH);
    }
  }

  /* ------------------------------ the earnings ----------------------------- */
  const warnings: string[] = [];
  let regularPay = 0;
  let regularWhy = '';
  if (member.employmentType === 'hourly') {
    for (const a of mine) {
      if (!WORKED_STATUSES.has(a.status)) continue;
      regularPay += Math.min(a.totalHours ?? 0, STANDARD_DAY_HOURS) * (rateOn(member, a.date, history).hourlyRate ?? 0);
    }
    regularWhy = `${stats.regularHours.toFixed(1)} h at the rate in force each day`;
  } else if (member.employmentType === 'daily') {
    // Daily wage: paid strictly for each day actually worked (half-days = 0.5),
    // so unpaid absences simply aren't paid — no separate deduction needed.
    for (const a of mine) {
      if (!WORKED_STATUSES.has(a.status)) continue;
      regularPay += (a.status === 'half-day' ? 0.5 : 1) * (rateOn(member, a.date, history).dailyRate ?? 0);
    }
    regularWhy = `${stats.workedDays} day${stats.workedDays === 1 ? '' : 's'} at the rate in force each day`;
  } else {
    const base = salariedBasePay(member, scope.from, scope.to, history);
    regularPay = base.amount;
    regularWhy = base.split
      ? 'Monthly salary, pro-rated across a pay change inside the period'
      : 'Fixed monthly salary';
    if (base.split) warnings.push('Pay changed inside this period — priced at both rates');
  }

  // Priced per record against that day's own window and that day's own rate.
  // Absent/leave/holiday return 0 — the absence rule above owns those days and
  // must not bill them twice.
  const lateDeduction = mine.reduce((sum, a) => sum + lateDeductionFor(pricedOn(a.date), a, rule), 0);

  const adjustmentsNet = bonus - advance - extraDeduction;
  const gross = regularPay + overtimePay + bonus;
  const net = Math.max(0, gross - absentDeduction - lateDeduction - advance - extraDeduction);

  if (ot.unpaidMinutes > 0) {
    warnings.push(`${(ot.unpaidMinutes / 60).toFixed(1)} h overtime worked but not paid`);
  }
  if (ot.cappedMinutes > 0) {
    warnings.push(`Overtime capped for the period: ${(ot.cappedMinutes / 60).toFixed(1)} h removed`);
  }

  const earnings: PayComponent[] = [
    {
      key: 'regular',
      label:
        member.employmentType === 'salaried'
          ? 'Monthly salary'
          : member.employmentType === 'hourly'
            ? 'Hours worked'
            : 'Days worked',
      amount: regularPay,
      why: regularWhy,
    },
  ];
  if (overtimeBase) {
    earnings.push({
      key: 'overtime',
      label: `Overtime at ${otMultiplierLabel(otRule.multiplier)}`,
      amount: overtimeBase,
      why: `${(ot.paidMinutes / 60).toFixed(1)} h beyond ${otRule.dailyThresholdHours} h a day`,
    });
  }
  if (restDayPay) {
    earnings.push({
      key: 'restDay',
      label: `Rest-day premium at ${otMultiplierLabel(otRule.restDayMultiplier)}`,
      amount: restDayPay,
      why: 'Hours worked on a day they were rostered off',
    });
  }
  if (holidayPay) {
    earnings.push({
      key: 'holiday',
      label: `Holiday premium at ${otMultiplierLabel(otRule.publicHolidayMultiplier)}`,
      amount: holidayPay,
      why: 'Hours worked on a public or closure day',
    });
  }
  if (bonus) earnings.push({ key: 'bonus', label: 'Bonus', amount: bonus, why: 'Adjustments logged in this period' });

  const deductions: PayComponent[] = [];
  if (lateDeduction) {
    deductions.push({
      key: 'late',
      label: 'Lateness',
      amount: lateDeduction,
      why: `${stats.lateMinutes} min late, priced by the ladder on each day's own rate`,
    });
  }
  if (absentDeduction) {
    deductions.push({
      key: 'absence',
      label: 'Unpaid absence',
      amount: absentDeduction,
      why: `${unpaidAbsentDays} day${unpaidAbsentDays === 1 ? '' : 's'} not covered by an allowance`,
    });
  }
  if (advance) deductions.push({ key: 'advance', label: 'Advance / loan', amount: advance });
  if (extraDeduction) deductions.push({ key: 'deduction', label: 'Other deduction', amount: extraDeduction });

  return {
    employmentType: member.employmentType,
    regularHours: stats.regularHours,
    overtimeHours: ot.minutes / 60,
    regularPay,
    overtimePay,
    holidayPay,
    restDayPay,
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
    otMinutes: ot.paidMinutes,
    otUnpaidMinutes: ot.unpaidMinutes,
    rateSplit: warnings.some((w) => w.startsWith('Pay changed')),
    earnings,
    deductions,
    warnings,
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
  pay: PayContext = {},
): PayrollLine {
  return payrollForScope(member, attendance, adjustments, leave, monthScope(period), rule, policy, pay);
}

/** Stable ledger key for a paid mark. */
export function paidKey(period: string, staffId: string): string {
  return `${period}:${staffId}`;
}

/** The payroll export payload. Quoting, CRLF and the Excel BOM belong to the
 *  banner's writer (`lib/csv-export.ts`), so this returns cells, not a string. */
export function payrollCSV(
  rows: { member: StaffMember; line: PayrollLine; paid: boolean }[],
): { headers: string[]; rows: (string | number)[][] } {
  return {
    headers: ['Staff', 'Role', 'Type', 'Reg Hours', 'OT Hours', 'Regular Pay', 'OT Pay', 'Bonus', 'Advance', 'Deduction', 'Absent Days', 'Absent Deduction', 'Late Minutes', 'Late Deduction', 'Net Pay', 'Status'],
    rows: rows.map((r) => [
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
    ]),
  };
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
