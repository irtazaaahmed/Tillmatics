'use client';

/*
 * STAFF UI-ONLY STORE SHIM
 * ------------------------
 * The Staff sub-tabs (Employees, Roles & Permissions, Shifts, Attendance,
 * Payroll) are display-only: every hook returns the seed snapshot and every
 * write is a no-op. Nothing here reads or writes the real staff store,
 * localStorage, or the cashier session — those stay fully wired for everyone
 * else (cashier PIN + sell gate, register shifts, reports, backup).
 *
 * Static snapshots are module constants so hook identity is stable across
 * renders (no memo/dep churn). Pure helpers are re-exported unchanged from the
 * real stores — they are stateless functions over their arguments.
 */

import {
  INITIAL_STAFF,
  INITIAL_PERMISSIONS,
  INITIAL_SHIFTS,
  INITIAL_SHIFT_TEMPLATES,
  INITIAL_PREV_SHIFTS,
  INITIAL_ATTENDANCE,
  INITIAL_LEAVE,
  INITIAL_ADJUSTMENTS,
  type StaffMember,
  type PermissionMatrix,
  type Shift,
  type ShiftTemplate,
  type AttendanceRecord,
  type CustomRole,
  type RoleOverrides,
  type LeaveRequest,
  type PayrollAdjustment,
  type PayrollRun,
} from './staff-data';
import { type ActivityEntry } from '@/lib/audit-store';
import { DEFAULT_SHIFT_WINDOWS, type ShiftWindow } from '@/lib/shift-windows';

/* ------------------------- static seed snapshots -------------------------- */

const staticStaff = INITIAL_STAFF;
const staticPermissions = INITIAL_PERMISSIONS;
const staticShifts = INITIAL_SHIFTS;
const staticShiftTemplates = INITIAL_SHIFT_TEMPLATES;
const staticPrevShifts = INITIAL_PREV_SHIFTS;
const staticAttendance = INITIAL_ATTENDANCE;
const staticLeave = INITIAL_LEAVE;
const staticAdjustments = INITIAL_ADJUSTMENTS;
const staticCustomRoles: CustomRole[] = [];
const staticRoleOverrides: RoleOverrides = {};
const staticPayrollRuns: Record<string, PayrollRun> = {};
const staticPaidLedger: Record<string, boolean> = {};
const staticActivity: ActivityEntry[] = [];
const staticShiftWindows: ShiftWindow[] = DEFAULT_SHIFT_WINDOWS;
const staticUserId = staticStaff[0]?.id ?? 's1';

/* ------------------------------ static reads ------------------------------ */

export const useStaff = (): StaffMember[] => staticStaff;
export const usePermissions = (): PermissionMatrix => staticPermissions;
export const useShifts = (): Shift[] => staticShifts;
export const useShiftTemplates = (): ShiftTemplate[] => staticShiftTemplates;
export const usePreviousWeekShifts = (): Shift[] => staticPrevShifts;
export const usePayrollRuns = (): Record<string, PayrollRun> => staticPayrollRuns;
export const useAttendance = (): AttendanceRecord[] => staticAttendance;
export const useCashierDetached = (): boolean => false;
export const useCustomRoles = (): CustomRole[] => staticCustomRoles;
export const useRoleOverrides = (): RoleOverrides => staticRoleOverrides;
export const useLeave = (): LeaveRequest[] => staticLeave;
export const useAdjustments = (): PayrollAdjustment[] => staticAdjustments;
export const usePaidLedger = (): Record<string, boolean> => staticPaidLedger;
export const useCurrentUserId = (): string => staticUserId;
export const useActivity = (): ActivityEntry[] => staticActivity;
export const useShiftWindows = (): ShiftWindow[] => staticShiftWindows;

/* ------------------------------ no-op writes ------------------------------ */
// Same names + signatures as the real stores so the screen imports only swap
// the module path. Calls are accepted and dropped. Updaters stay generically
// typed so callers' `(prev) => ...` callbacks keep their parameter inference.

type Updater<T> = T | ((prev: T) => T);

export const setStaff = (_u: Updater<StaffMember[]>): void => {};
export const setPermissions = (_u: Updater<PermissionMatrix>): void => {};
export const setShifts = (_u: Updater<Shift[]>): void => {};
export const setShiftTemplates = (_u: Updater<ShiftTemplate[]>): void => {};
export const setPreviousWeekShifts = (_u: Updater<Shift[]>): void => {};
export const setPayrollRuns = (_u: Updater<Record<string, PayrollRun>>): void => {};
export const setAttendance = (_u: Updater<AttendanceRecord[]>): void => {};
export const setCashierDetached = (_u: Updater<boolean>): void => {};
export const setCustomRoles = (_u: Updater<CustomRole[]>): void => {};
export const setRoleOverrides = (_u: Updater<RoleOverrides>): void => {};
export const setLeave = (_u: Updater<LeaveRequest[]>): void => {};
export const setAdjustments = (_u: Updater<PayrollAdjustment[]>): void => {};
export const setPaidLedger = (_u: Updater<Record<string, boolean>>): void => {};
export const setCurrentUserId = (_u: Updater<string>): void => {};
export const logActivity = (_action: string, _detail: string): void => {};
export const setShiftWindows = (_u: Updater<ShiftWindow[]>): void => {};
export const upsertShiftWindow = (_w: ShiftWindow): void => {};
export const removeShiftWindow = (_id: string): void => {};
export const retimeShiftWindow = (_id: string, _startMin: number, _endMin: number): void => {};

/* ------------------- pure helpers (stateless, re-exported) ------------------ */

export {
  shiftHours,
  effectiveShiftHours,
  weeklyHoursFor,
  WORKING_DAYS_PER_MONTH,
  attendanceStatsFor,
  lateStatus,
  permsForRole,
  roleHasPermission,
  conflictingShifts,
  coverageByDay,
  periodStatsFor,
  isOnPaidLeave,
  payrollFor,
  payrollForScope,
  monthScope,
  rangeScope,
  paidKey,
  payrollCSV,
  downloadText,
} from '@/lib/staff-store';
export type { PayrollScope, PayrollLine } from '@/lib/staff-store';
export {
  windowLabel,
  windowHours,
  minToHhmm,
  hhmmToMin,
} from '@/lib/shift-windows';
