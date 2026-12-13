'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

/*
 * STAFF MANAGEMENT — RMS admin module
 * -----------------------------------
 * Five fully-integrated screens (Employees, Roles & Permissions, Shifts,
 * Attendance, Payroll) that all read and write ONE shared external store
 * (lib/staff-store), so an edit on any screen flows to the others in real time:
 *
 *   staff[]  ─┬─ shifts[]      (linked by staffId → drives Schedule + Payroll hours)
 *             ├─ attendance[]  (linked by staffId → clock in/out, live "on the clock")
 *             └─ rolePermissions{} + customRoles[] (linked by role → drives access)
 *
 * Design: pure-black surface, white type, NO shadcn UI imports, NO hard borders
 * (structure comes from translucent white fills + spacing, not outlines). Every
 * screen is height-bounded — the page itself never grows a vertical scrollbar;
 * only inner content regions scroll, with the scrollbar hidden. Tabular content
 * is centered (the staff identity column stays left for readability). All filter
 * controls live in a detached black header bar with cashier-style dropdowns.
 *
 * The admin shell remounts this component per sub-tab via a React `key`; because
 * the data lives in the external store, that remount never wipes state.
 */

import {useEffect, useMemo, useRef, useState} from 'react';
import { Clock, Search, Plus, Phone, Mail, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, CalendarDays, MessageSquare, UserX, Wallet, CheckCircle2, Check as Check2, X, ShieldCheck, Users, AlertTriangle, TrendingUp, Ban, Lock, History, Eye, EyeOff, Copy, Layers, SlidersHorizontal } from 'lucide-react';
import {ROLE_META, ROLE_ORDER, STATUS_META, ATT_STATUS_META, FALLBACK_ROLE_META, PERMISSIONS, WEEK_DAYS, PAY_TYPE_LABEL, rateDisplay, ROLE_TAG_META, ROLE_TAG_LIST, roleTagOf, roleTagKeyOf, roleDescriptionOf, roleDefaultPayOf, type RoleTagKey, type RoleTagMeta, type RoleOverride, SHIFT_BANDS, SHIFT_BAND_MAP, SHIFT_SECTIONS, ROLE_COLOR_LIST, bandForTimes, type ShiftBand, type ShiftBandKey, fullName, initials, rupees, todayISO, weekdayOf, periodOf, periodLabel, validateStaffForm, roleUsesPin, staffShiftIds, STANDARD_DAY_HOURS, QUOTA_LEAVE_TYPES, LEAVE_TYPE_META, LEAVE_STATUS_META, type StaffMember, type RoleKey, type StaffStatus, type EmploymentType, type Shift, type ShiftTemplate, type AttendanceRecord, type AttendanceStatus, type CustomRole, type RoleMeta, type Permission, type StaffErrors, type LatenessRule, type LateSlab, type AttendancePolicy, type QuotaLeaveType, type LeaveRequest, type LeaveType, type PayrollRun, isDeleteProtected} from './staff-data';



import {useStaff, usePermissions, useShifts, useShiftTemplates, usePreviousWeekShifts, useAttendance, useCashierDetached, useCustomRoles, useRoleOverrides, useLeave, useAdjustments, useCurrentUserId, setStaff, setPermissions, setShifts, setShiftTemplates, setAttendance, setCustomRoles, setRoleOverrides, setLeave, setAdjustments, setCurrentUserId, weeklyHoursFor, WORKING_DAYS_PER_MONTH, shiftHours, attendanceStatsFor, roleHasPermission, conflictingShifts, coverageByDay, isOnPaidLeave, payrollFor, payrollForScope, monthScope, useLatenessRule, setLatenessRule, useAttendancePolicy, setAttendancePolicy, useOvertimeRule, setOvertimeRule, useSalaryHistory, usePayrollRuns, setPayrollRuns, setPayrollActions, usePaidLedger, setPaidLedger, paidKey, payrollCSV, PAYROLL_EXPENSE_PREFIX} from '@/lib/staff-store';
import { logActivity, useActivity, type ActivityEntry } from '@/lib/audit-store';


import {assignedWindows, dayBasisFor, dayCutLabel, lateDayCut, lateDeductionFor, lateLabel, minutesLate, plannedHoursOf, plannedOf, resolveWindow, slabRangeLabel, stampLateness} from '@/lib/attendance-rule';
import {absenceCutIndex, dayKey, paidSplitOfRequest, policyForMember} from '@/lib/attendance-policy';
import { registerExportProvider } from '@/lib/csv-export';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import {perDayOf, rateOn, type SalaryRevision} from '@/lib/salary-history';
import type {OvertimeRule} from '@/lib/overtime-rule';
import {useExpenses, saveExpense, deleteExpense} from '@/lib/inventory-store';
import {actorName} from '@/lib/session-store';
import {EmptyPanel, FieldLabel, Input as InvInput} from '@/components/inventory/inventory-ui';
   import {Button} from '@/components/ui/button';
  import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Checkbox} from '@/components/ui/checkbox';
import {Switch} from '@/components/ui/switch';
import {Badge} from '@/components/ui/badge';
import {Avatar, AvatarFallback} from '@/components/ui/avatar';
import {CleanEmployeeTable, type EmployeeRowMeta} from '@/components/staff/clean-employee-table';
import {Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter} from '@/components/ui/dialog';
import {Calendar} from '@/components/ui/calendar';
import {Popover, PopoverTrigger, PopoverContent} from '@/components/ui/popover';
import {format, parseISO} from 'date-fns';
import {Table, TableHead, TableCell} from '@/components/ui/table';
import {cn} from '@/lib/utils';
import {ShiftDefinition} from '@/lib/pos-store';
import {useShiftWindows, setShiftWindowEnabled, getShiftWindowEnabled, toShiftDefinition, minToHhmm, type ShiftWindow} from '@/lib/shift-windows';
import {canApprove} from '@/lib/session-store';
import { isHashedPin, maskPinDisplay } from '@/lib/pin-security';

/** minute-of-day -> "6:00 AM" style label. */
const shiftMinLabel = (min: number) => {
  const h = Math.floor(min / 60) % 24;
  const m = ((min % 60) + 60) % 60;
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
};
/** "6:00 AM – 2:00 PM (+1)" style range label from a shift definition. */
const shiftRangeLabel = (def: ShiftDefinition) =>
  `${shiftMinLabel(def.startMin)} – ${shiftMinLabel(def.endMin)}${def.endMin <= def.startMin ? ' +1' : ''}`;
/** minute-of-day -> "HH:MM" for a native <input type="time">. */
const shiftToTimeInput = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(((min % 60) + 60) % 60).padStart(2, '0')}`;

/**
 * The register shift windows an employee is assigned to, in canonical order.
 *
 * An employee can sit in several windows at once (Morning + Night, say), so
 * every consumer has to read the list rather than the legacy single `shiftId`.
 * Filtering `defs` (instead of mapping the ids) keeps Morning → Evening → Night
 * order regardless of the click order in the form, and silently drops ids whose
 * window has since been deleted.
 */
const assignedShiftDefs = (s: StaffMember, defs: ShiftDefinition[]): ShiftDefinition[] => {
  const ids = new Set(staffShiftIds(s));
  return defs.filter((d) => ids.has(d.id));
};

/** "HH:MM" -> minute-of-day. */
const hhmmToMinutes = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]);

/**
 * One-line summary of where an employee sits in the shift structure:
 * `{ title: 'Morning + Night', hours: '6:00 AM – 2:00 PM · 10:00 PM – 6:00 AM +1' }`,
 * falling back to their own custom hours when no window is assigned.
 */
const shiftAssignmentSummary = (s: StaffMember, defs: ShiftDefinition[]) => {
  const mine = assignedShiftDefs(s, defs);
  if (mine.length === 0) {
    return {
      title: 'Own shift',
      hours: `${shiftMinLabel(hhmmToMinutes(s.shiftStart))} – ${shiftMinLabel(hhmmToMinutes(s.shiftEnd))}`,
      count: 0,
    };
  }
  return {
    title: mine.map((d) => d.name).join(' + '),
    hours: mine.map(shiftRangeLabel).join(' · '),
    count: mine.length,
  };
};

type TabId = 'all' | 'roles' | 'schedule' | 'attendance' | 'payroll';

/* ================================================================== */
/* Small primitives (no shadcn) — all black-themed, all borderless.    */
/* ================================================================== */

// Click-away helper for detached dropdowns.
function useClickAway<T extends HTMLElement>(onAway: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onAway();
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onAway]);
  return ref;
}

// Primary + ghost buttons.
function Btn({
  children,
  onClick,
  variant = 'solid',
  size = 'md',
  disabled,
  className = '',
  type = 'button',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: 'solid' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  type?: 'button' | 'submit';
}) {
  // Map the module's semantic variants onto shadcn Button variants.
  // `solid` uses the (now white) primary token, so we add a border to keep it
  // legible on the light surfaces; `ghost` uses the (now black) secondary token.
  const shadVariant = variant === 'solid' ? 'default' : variant === 'danger' ? 'destructive' : 'secondary';
  return (
    <Button
      type={type}
      onClick={onClick}
      disabled={disabled}
      variant={shadVariant}
      size={size === 'sm' ? 'sm' : 'default'}
      className={cn('gap-1.5 font-semibold', variant === 'solid' && 'border border-border', className)}
    >
      {children}
    </Button>
  );
}

// Detached dropdown (cashier-style): floating panel, hidden by default.
/** Live Orders' own filter-trigger skin (live-orders.tsx ~551), applied through
 *  triggerClassName so the other Dropdown callers keep the staff default. */
const LIVE_ORDERS_TRIGGER =
  'w-44 border-gray-300 py-2 pl-3 pr-2.5 text-[13px] shadow-none transition-colors hover:border-gray-400 hover:bg-white hover:shadow-none active:scale-100 focus:outline-none focus:ring-2 focus:ring-gray-900/10';
/** Live Orders paints its chevron grey and 16px; the staff default is 14px and
 *  inherits the trigger's near-black text. */
const LIVE_ORDERS_CHEVRON = 'h-4 w-4 text-gray-500';
/** Its panel is the trigger's own width, softly rounded and one shade lighter. */
const LIVE_ORDERS_MENU = 'w-44 rounded-lg border-gray-200 overflow-hidden';

function Dropdown({
  label,
  icon,
  value,
  children,
  triggerClassName = '',
  chevronClassName = '',
  menuClassName = '',
}: {
  label?: string;
  icon?: React.ReactNode;
  value: React.ReactNode;
  width?: string;
  triggerClassName?: string;
  chevronClassName?: string;
  menuClassName?: string;
  children: (close: () => void) => React.ReactNode;
}) {
  // Detached custom dropdown (same pattern as the cashier screen): a styled
  // trigger button plus an absolutely-positioned menu that closes on outside
  // click. The render-prop `close` lets callsites dismiss the menu on select.
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn('flex shrink-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-[8px] text-sm text-gray-900 shadow-sm transition-all duration-150 hover:border-gray-300 hover:bg-gray-50 hover:shadow active:scale-[0.97]', triggerClassName)}
      >
        {icon}
        {label && <span>{label}</span>}
        <span>{value}</span>
        <ChevronDown className={cn('chevron ml-auto h-3.5 w-3.5 transition-transform', chevronClassName, open && 'rotate-180')} />
      </button>
      {open && (
        <div className={cn('absolute left-0 top-full z-50 mt-1 w-max min-w-full rounded-[7px] border border-gray-300 bg-white py-1 shadow-lg', menuClassName)}>
          {children(close)}
        </div>
      )}
    </div>
  );
}

// One selectable row inside a Dropdown.
function MenuOption({
  active,
  onClick,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 whitespace-nowrap px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100',
        active ? 'font-semibold text-gray-900' : 'text-gray-700',
      )}
    >
      {children}
    </button>
  );
}

// Text / time / number field.
function TextInput({
  value,
  onChange,
  placeholder,
  type = 'text',
  className = '',
}: {
  value: string | number;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  className?: string;
}) {
  return (
    <Input
      type={type}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={cn('[color-scheme:light]', className)}
    />
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

/* Attractive time picker with up/down arrow steppers.
   Reads/writes a 24h "HH:MM" string so callers stay unchanged. */
function TimePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [rawH, rawM] = (value || '00:00').split(':');
  const h24 = Number.parseInt(rawH, 10) || 0;
  const minute = Number.parseInt(rawM, 10) || 0;
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;

  const pad = (n: number) => n.toString().padStart(2, '0');

  const emit = (h12: number, m: number, p: 'AM' | 'PM') => {
    const h = p === 'PM' ? (h12 % 12) + 12 : h12 % 12;
    onChange(`${pad(h)}:${pad(m)}`);
  };

  const stepHour = (dir: 1 | -1) => {
    const next = ((hour12 - 1 + dir + 12) % 12) + 1; // wrap 1..12
    emit(next, minute, period);
  };
  const stepMinute = (dir: 1 | -1) => {
    const next = (minute + dir * 5 + 60) % 60; // wrap in 5-min steps
    emit(hour12, next, period);
  };

  const Stepper = ({
    label,
    display,
    onUp,
    onDown,
  }: {
    label: string;
    display: string;
    onUp: () => void;
    onDown: () => void;
  }) => (
    <div className="flex flex-1 items-center justify-center gap-0.5">
      <span className="text-sm font-bold tabular-nums leading-none text-black" aria-label={label}>
        {display}
      </span>
      <div className="flex flex-col">
        <button
          type="button"
          aria-label={`Increase ${label}`}
          onClick={onUp}
          className="flex h-3 w-4 items-center justify-center rounded-[3px] text-gray-400 transition-colors hover:bg-gray-100 hover:text-black"
        >
          <ChevronUp className="h-3 w-3" />
        </button>
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          onClick={onDown}
          className="flex h-3 w-4 items-center justify-center rounded-[3px] text-gray-400 transition-colors hover:bg-gray-100 hover:text-black"
        >
          <ChevronDown className="h-3 w-3" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-[38px] items-center gap-1 rounded-sm border border-gray-300 bg-white px-2 shadow-sm transition-colors focus-within:border-black/40">
      <Stepper label="hour" display={pad(hour12)} onUp={() => stepHour(1)} onDown={() => stepHour(-1)} />
      <span className="text-sm font-bold text-gray-300">:</span>
      <Stepper label="minute" display={pad(minute)} onUp={() => stepMinute(1)} onDown={() => stepMinute(-1)} />
      <div className="ml-0.5 flex shrink-0 overflow-hidden rounded-[5px] bg-gray-100 p-0.5">
        {(['AM', 'PM'] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => emit(hour12, minute, p)}
            className={cn(
              'rounded-sm px-1.5 py-0.5 text-[10px] font-bold transition-colors',
              period === p ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black',
            )}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}

// Checkbox (shadcn).
function Check({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} />;
}

// Toggle switch (shadcn).
function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <Switch checked={checked} onCheckedChange={onChange} />;
}

// Modal shell (fixed overlay, closes on backdrop + Esc).
function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  wide,
  cashierHeader,
  overflowVisible,
  productSize,
  panelClassName = '',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  cashierHeader?: boolean;
  overflowVisible?: boolean;
  /** Match the New Product dialog footprint exactly (880 x 640, capped to viewport). */
  productSize?: boolean;
  /** Extra classes on the panel itself — the only way to reach DialogContent's
   *  default 1px border without restyling every dialog in the module. */
  panelClassName?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          'flex flex-col gap-0 p-0',
          overflowVisible ? 'overflow-visible' : 'overflow-hidden',
          productSize
            ? 'h-[640px] max-h-[calc(100vh-2rem)] w-[880px] max-w-[calc(100vw-2rem)] sm:max-w-[880px]'
            : cn('max-h-[88vh]', wide ? 'sm:max-w-2xl' : 'sm:max-w-md'),
          panelClassName,
        )}
      >
        <DialogHeader className="flex flex-row items-center justify-between gap-3 space-y-0 border-none bg-black px-6 py-4 text-left shadow-none">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <Users className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="truncate text-base font-bold text-white">{title}</DialogTitle>
              {subtitle && <DialogDescription className="truncate text-xs text-gray-300">{subtitle}</DialogDescription>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </DialogHeader>
        <div className={cn('min-h-0 flex-1 px-5 py-4 scrollbar-hide', overflowVisible ? 'overflow-visible' : 'overflow-auto')}>{children}</div>
        {footer && <DialogFooter className="px-5 pb-5 pt-1">{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

// Role metadata resolver (built-in + custom roles), with a neutral fallback.
function useRoleMeta(): (role: string) => RoleMeta & { key: string } {
  const custom = useCustomRoles();
  const overrides = useRoleOverrides();
  return (role: string): RoleMeta & { key: string } => {
    // Effective color tag wins for identity classes so a role's chosen tag
    // shows up everywhere (avatars, badges) across Attendance & Shifts.
    const tag = roleTagOf(role, custom, overrides);
    const builtin = (ROLE_META as Record<string, RoleMeta>)[role];
    if (builtin) return { ...builtin, dot: tag.dot, ring: tag.ring, badge: tag.badge };
    const c = custom.find((r) => r.key === role);
    if (c) return { key: c.key, label: c.label, badge: tag.badge, dot: tag.dot, ring: tag.ring } as RoleMeta & { key: string };
    return { key: role, label: role, ...FALLBACK_ROLE_META, dot: tag.dot, ring: tag.ring, badge: tag.badge } as RoleMeta & { key: string };
  };
}

// The signed-in staff member (session). Resolves the currentUserId against the
// live staff list. The id is empty on a clean slate and stale once the record it
// pointed at is removed, so fall back to an owner before the first member: a
// low-privilege first hire must not lock the admin out of their own module.
function useCurrentUser(): StaffMember | null {
  const staff = useStaff();
  const id = useCurrentUserId();
  return staff.find((s) => s.id === id) ?? staff.find((s) => s.role === 'owner') ?? staff[0] ?? null;
}

// Whether the signed-in user's role holds a given permission — the real gate
// the module enforces. The owner always passes.
function useCan(perm: Permission): boolean {
  const user = useCurrentUser();
  const permissions = usePermissions();
  const customRoles = useCustomRoles();
  // Null only means the roster is empty (see useCurrentUser), and this module
  // mounts exclusively behind the admin PIN — so the first hire stays addable.
  if (!user) return true;
  if (user.role === 'owner') return true;
  return roleHasPermission(user.role, perm, permissions, customRoles);
}

// Inline "permission required" notice shown when the signed-in user lacks the
// permission a screen's actions need.
function PermissionNote({ perm }: { perm: Permission }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-600">
      <Lock className="h-4 w-4 shrink-0 text-gray-400" />
      <span>
        You need the <strong className="font-semibold text-gray-900">{perm}</strong> permission to make changes here. Actions are
        read-only for your role.
      </span>
    </div>
  );
}

// A compact "signed in as" session switcher. Simulates login so permission
// gating has a subject; switching updates every gated control live.
function SessionSwitcher({ metaFor }: { metaFor: (role: string) => RoleMeta & { key: string } }) {
  const staff = useStaff();
  const user = useCurrentUser();
  if (!user) return null;
  return (
    <Dropdown
      label="Signed in"
      width="w-60"
      value={fullName(user)}
    >
      {(close) => (
        <>
          <p className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-400">Sign in as</p>
          {staff
            .filter((s) => s.status !== 'inactive')
            .map((s) => (
              <MenuOption
                key={s.id}
                active={user.id === s.id}
                onClick={() => {
                  setCurrentUserId(s.id);
                  close();
                }}
              >
                <span className="flex items-center gap-2">
                  <span className={`h-1.5 w-1.5 rounded-full ${metaFor(s.role).dot}`} />
                  <span className="flex-1">{fullName(s)}</span>
                  <span className="text-[11px] text-gray-400">{metaFor(s.role).label}</span>
                </span>
              </MenuOption>
            ))}
        </>
      )}
    </Dropdown>
  );
}

// Colored avatar disc, ringed by the role color, initials in white.
function StaffAvatar({
  s,
  size = 'md',
  metaFor,
}: {
  s: StaffMember;
  size?: 'sm' | 'md' | 'lg';
  metaFor: (role: string) => RoleMeta & { key: string };
}) {
  const dims = size === 'lg' ? 'h-12 w-12 text-sm' : size === 'sm' ? 'h-8 w-8 text-[11px]' : 'h-9 w-9 text-xs';
  const meta = metaFor(s.role);
  return (
    <div className="relative shrink-0">
      <Avatar className={cn(dims, 'ring-2', meta.ring)}>
        <AvatarFallback className="bg-gray-200 font-semibold text-gray-900">
          {initials(s)}
        </AvatarFallback>
      </Avatar>
      {s.clockedIn && (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-3 w-3 items-center justify-center">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gray-900/60" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-gray-900 ring-2 ring-white" />
        </span>
      )}
    </div>
  );
}

function RoleBadge({ role, metaFor }: { role: string; metaFor: (role: string) => RoleMeta & { key: string } }) {
  const m = metaFor(role);
  return (
    <Badge variant="secondary" className="w-24 justify-center !rounded-md border-transparent !py-1 text-[10px] font-normal uppercase tracking-wide bg-gray-900 text-white">
      {m.label}
    </Badge>
  );
}

function StatusBadge({ status }: { status: StaffStatus }) {
  const m = STATUS_META[status];
  return (
    <Badge variant="secondary" className={cn('w-24 justify-center !rounded-md border-transparent !py-1 text-[10px] font-normal uppercase tracking-wide', m.badge)}>
      {m.label}
    </Badge>
  );
}

/* Shared page scaffold: a detached black filter header + one flex-1 scroll
   region so the page never scrolls, only the content area does. */
function Screen({ header, children }: { header?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {header && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          {header}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto scrollbar-hide">{children}</div>
    </div>
  );
}

// Centered table primitives built on shadcn Table (identity column opts out via `left`).
function Th({ children, left }: { children?: React.ReactNode; left?: boolean }) {
  return (
    <TableHead
      className={cn(
        'h-auto whitespace-nowrap px-4 py-3 text-[12px] font-normal uppercase tracking-wide text-gray-400',
        left ? 'text-left' : 'text-center',
      )}
    >
      {children}
    </TableHead>
  );
}
function Td({ children, left, className = '' }: { children?: React.ReactNode; left?: boolean; className?: string }) {
  return (
    <TableCell className={cn('px-4 py-3 text-[12px] font-normal', left ? 'text-left' : 'text-center', className)}>
      {children}
    </TableCell>
  );
}

/* ================================================================== */
/* ROOT                                                                */
/* ================================================================== */

type DrawerTab = 'overview' | 'attendance' | 'shift' | 'payroll';

export default function StaffManagement({ initialTab = 'all', attView = 'roll', range }: { initialTab?: TabId; attView?: 'roll' | 'leave'; range?: RangeId }) {
  const staff = useStaff();
  const metaFor = useRoleMeta();
  const user = useCurrentUser();
  const canManage = useCan('Manage Staff');
  // Who may delete is now the plain manage permission; *which* rows are safe to
  // delete is decided per account by `isDeleteProtected` below and in the table.
  const canDelete = canManage;

  // View-local UI state.
  const [staffDialogOpen, setStaffDialogOpen] = useState(false);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  // Which pane the shared drawer opens on, and which month it prices. Attendance
  // hands it the period already on screen so drilling in never resets the window.
  const [detailTab, setDetailTab] = useState<DrawerTab>('overview');
  const [detailPeriod, setDetailPeriod] = useState<string>(periodOf(todayISO()));

  const openStaff = (id: string, tab: DrawerTab = 'overview', period?: string) => {
    setDetailTab(tab);
    if (period) setDetailPeriod(period);
    setDetailId(id);
  };
  const [denied, setDenied] = useState(false);

  const openAdd = () => {
    if (!canManage) {
      setDenied(true);
      return;
    }
    setEditing(null);
    setStaffDialogOpen(true);
  };

  // The "Add Staff Member" action now lives in the admin panel top bar.
  // Listen for its event and open the create dialog from here.
  useEffect(() => {
    const handler = () => openAdd();
    window.addEventListener('pos:add-staff', handler);
    return () => window.removeEventListener('pos:add-staff', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManage]);
  const openEdit = (m: StaffMember) => {
    if (!canManage) {
      setDenied(true);
      return;
    }
    setEditing(m);
    setStaffDialogOpen(true);
  };

  const saveStaff = (m: StaffMember) => {
    const isNew = !staff.some((s) => s.id === m.id);
    setStaff((prev) => {
      const exists = prev.some((s) => s.id === m.id);
      return exists ? prev.map((s) => (s.id === m.id ? m : s)) : [...prev, m];
    });
    if (isNew && ['waiter', 'rider'].includes(m.role)) openStaff(m.id);
    logActivity(isNew ? 'Added staff' : 'Edited staff', `${fullName(m)} · ${metaFor(m.role).label}`);
    setStaffDialogOpen(false);
  };

  // Cascading delete across every linked structure.
  const deleteStaff = (id: string) => {
    const victim = staff.find((s) => s.id === id);
    // Enforced here, not only by hiding the button: the drawer, the row action
    // and any future caller all funnel through this one writer.
    if (!canDelete || !victim || isDeleteProtected(victim, user?.id)) {
      setDenied(true);
      return;
    }
    setStaff((prev) => prev.filter((s) => s.id !== id));
    setShifts((prev) => prev.filter((sh) => sh.staffId !== id));
    setAttendance((prev) => prev.filter((a) => a.staffId !== id));
    setLeave((prev) => prev.filter((l) => l.staffId !== id));
    setAdjustments((prev) => prev.filter((a) => a.staffId !== id));
    if (victim) logActivity('Removed staff', `${fullName(victim)} · ${metaFor(victim.role).label}`);
    setDetailId(null);
  };

  // Deactivate ≠ delete: flip a member between active and inactive. Their
  // attendance, leave and adjustment records are all kept, but while they are
  // inactive they take no part in the working screens — Attendance and Payroll
  // are handed `activeStaff` below, the Employees table drops their Edit and
  // Delete, and the Schedule roster filters them. Only reactivating puts them
  // back, and their history comes with them.
  const toggleStatus = (id: string) => {
    if (!canManage) {
      setDenied(true);
      return;
    }
    const target = staff.find((s) => s.id === id);
    if (!target) return;
    const next: StaffStatus = target.status === 'inactive' ? 'active' : 'inactive';
    setStaff((prev) => prev.map((s) => (s.id === id ? { ...s, status: next, clockedIn: next === 'inactive' ? false : s.clockedIn } : s)));
    logActivity(next === 'inactive' ? 'Deactivated staff' : 'Reactivated staff', `${fullName(target)} · ${metaFor(target.role).label}`);
  };

  /** Everyone who is not deactivated — the list the working screens run on. */
  const activeStaff = useMemo(
    () => staff.filter((s) => s.status !== 'inactive'),
    [staff],
  );

  const detailStaff = staff.find((s) => s.id === detailId) ?? null;

  return (
    <>
      {initialTab === 'all' && (
        <AllStaffTab staff={staff} metaFor={metaFor} range={range} onEdit={openEdit} onOpen={(id) => openStaff(id)} onDelete={deleteStaff} canManage={canManage} canDelete={canDelete} />
      )}
      {initialTab === 'roles' && <RolesTab staff={staff} metaFor={metaFor} />}
      {initialTab === 'schedule' && <ScheduleTab staff={staff} metaFor={metaFor} />}
      {initialTab === 'attendance' && <AttendanceTab staff={activeStaff} metaFor={metaFor} view={attView} onOpen={(id, period) => openStaff(id, 'attendance', period)} />}
      {initialTab === 'payroll' && <PayrollTab staff={activeStaff} metaFor={metaFor} onOpen={(id, period) => openStaff(id, 'payroll', period)} />}

      <StaffDialog open={staffDialogOpen} onClose={() => setStaffDialogOpen(false)} editing={editing} onSave={saveStaff} metaFor={metaFor} />
      <StaffDrawer staff={detailStaff} metaFor={metaFor} initialTab={detailTab} period={detailPeriod} onClose={() => setDetailId(null)} onEdit={openEdit} onDelete={deleteStaff} onToggleStatus={toggleStatus} canManage={canManage} canDelete={canDelete} />

      <Modal
        open={denied}
        onClose={() => setDenied(false)}
        title="Permission required"
        subtitle="Your role can't manage staff records."
        footer={<Button onClick={() => setDenied(false)} className="rounded-[7px] bg-black text-white hover:bg-black/90">Got it</Button>}
      >
        <div className="flex items-start gap-3 py-2 text-sm text-gray-600">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-gray-400" />
          <p>
            Adding, editing, or removing staff needs the <strong className="font-semibold text-gray-900">Manage Staff</strong> permission.
            Switch to a role that has it (Owner or Manager) using the &ldquo;Signed in&rdquo; selector on the Roles tab.
          </p>
        </div>
      </Modal>
    </>
  );
}

/* ================================================================== */
/* TAB 1 — EMPLOYEES                                                   */
/* ================================================================== */

function AllStaffTab({
  staff,
  metaFor,
  range,
  onEdit,
  onOpen,
  onDelete,
  canManage,
  canDelete,
}: {
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  /** The header's day window, bounded on `hireDate` — "who joined in this period". */
  range?: RangeId;
  onEdit: (m: StaffMember) => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  canManage: boolean;
  canDelete: boolean;
}) {
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | StaffStatus>('all');
  const [payFilter, setPayFilter] = useState<'all' | EmploymentType>('all');
  const cashierOnly = useCashierDetached();
  const customRoles = useCustomRoles();

  // KPI sources for the list view — the same shared stores the other tabs read,
  // so hours / attendance / pay stay in sync with edits made anywhere else.
  const shifts = useShifts();
  const attendance = useAttendance();
  const adjustments = useAdjustments();
  const leave = useLeave();

  // Row-level action targets (list view): delete confirmation + messaging.
  const [confirmDelete, setConfirmDelete] = useState<StaffMember | null>(null);
  const [messaging, setMessaging] = useState<StaffMember | null>(null);

  const roleChoices = [...ROLE_ORDER, ...customRoles.map((c) => c.key)];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return staff.filter((s) => {
      if (cashierOnly && s.role !== 'cashier') return false;
      if (roleFilter !== 'all' && s.role !== roleFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (payFilter !== 'all' && s.employmentType !== payFilter) return false;
      // The header's day window reads `hireDate` — "who joined in this period".
      if (!isDayInListWindow(s.hireDate, range)) return false;
      if (q && !`${fullName(s)} ${s.email} ${s.phone} ${metaFor(s.role).label}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [staff, query, roleFilter, statusFilter, payFilter, cashierOnly, metaFor, range]);

  const activeCount = staff.filter((s) => s.status === 'active').length;
  const onClock = staff.filter((s) => s.clockedIn).length;

  // Roster-level KPI rollup for the list view's summary cards — aggregated from
  // the same shared stores each row reads, so the totals always match the table.
  // The live lateness ladder and attendance policy are inputs, not background
  // assumptions: retuning either one has to move this number on the same tick.
  const rule = useLatenessRule();
  const policy = useAttendancePolicy();
  const listKpis = useMemo(() => {
    let hours = 0;
    let net = 0;
    let present = 0;
    let recorded = 0;
    const month = todayISO().slice(0, 7);
    filtered.forEach((s) => {
      hours += weeklyHoursFor(s.id, shifts);
      net += payrollFor(s, attendance, adjustments, leave, month, rule, policy).net;
      const att = attendanceStatsFor(s.id, attendance);
      present += att.present;
      recorded += att.recorded;
    });
    return {
      hours: Math.round(hours),
      net,
      rate: recorded > 0 ? Math.round((present / recorded) * 100) : null,
      present,
      recorded,
    };
  }, [filtered, shifts, attendance, adjustments, leave, rule, policy]);

  const listSummary = [
    { label: 'Employees', value: String(filtered.length), sub: `${activeCount} active · ${onClock} on the clock`, icon: Users },
    { label: 'Scheduled Hours', value: `${listKpis.hours} h`, sub: 'This week, all shown', icon: Clock },
    { label: 'Attendance', value: listKpis.rate === null ? '—' : `${listKpis.rate}%`, sub: listKpis.recorded > 0 ? `${listKpis.present}/${listKpis.recorded} present` : 'No records yet', icon: TrendingUp },
    { label: 'Net Pay', value: rupees(listKpis.net), sub: 'This month, all shown', icon: Wallet },
  ];

  // Hoisted out of the table's JSX so the rows and the Export read ONE set of
  // figures. Behaviour unchanged: still every member in the roster, and still
  // payrollFor(...) WITHOUT the ladder/policy inputs — that is what the rows show
  // (the Net Pay KPI above does pass them, so the card and the rows can differ).
  const rowMeta = useMemo(() => {
    const m = new Map<string, EmployeeRowMeta>();
    const month = todayISO().slice(0, 7);
    for (const s of staff) {
      const att = attendanceStatsFor(s.id, attendance);
      const pay = payrollFor(s, attendance, adjustments, leave, month);
      const rate = att.recorded > 0 ? Math.round((att.present / att.recorded) * 100) : null;
      const baseRate =
        s.employmentType === 'hourly'
          ? `${rupees(s.hourlyRate)}/hr`
          : s.employmentType === 'daily'
            ? `${rupees(s.dailyRate ?? 0)}/day`
            : `${rupees(s.monthlySalary)}/mo`;
      m.set(s.id, {
        attendancePct: rate,
        attendancePresent: att.present,
        attendanceRecorded: att.recorded,
        netPay: pay.net,
        baseRate,
      });
    }
    return m;
  }, [staff, attendance, adjustments, leave]);

  // The banner's Export writes the rows the toolbar leaves — search, role, status,
  // pay type and the cashier-only switch now genuinely reach the table, which they
  // did not before. Money is the raw number behind rupees().
  useEffect(
    () =>
      registerExportProvider('team', () => ({
        filename: 'employees',
        headers: ['Employee', 'Role', 'Pay type', 'Status', 'Join date', 'Email', 'Phone', 'Attendance %', 'Present', 'Recorded', 'Net pay (month)', 'Base rate'],
        rows: filtered.map((s) => {
          const meta = rowMeta.get(s.id);
          return [
            fullName(s),
            metaFor(s.role).label,
            s.employmentType,
            s.status,
            s.hireDate || '',
            s.email,
            s.phone,
            meta?.attendancePct ?? '',
            meta?.attendancePresent ?? 0,
            meta?.attendanceRecorded ?? 0,
            meta ? Math.round(meta.netPay) : '',
            meta?.baseRate ?? '',
          ];
        }),
      })),
    [filtered, rowMeta, metaFor],
  );

  return (
    <Screen>
      <div className="flex h-full min-h-0 flex-col gap-5">
        <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
          {listSummary.map((c) => (
            <div key={c.label} className="flex flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-gray-900">{c.label}</p>
                <c.icon className="h-4 w-4 text-gray-900" />
              </div>
              <p className="mt-3 text-xl font-bold text-gray-900">{c.value}</p>
              <p className="mt-2 text-xs text-gray-500">{c.sub}</p>
            </div>
          ))}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search staff…"
              className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
            />
          </div>

          <SubtabFilters>
<Dropdown label={roleFilter === 'all' ? undefined : 'Role'} value={roleFilter === 'all' ? 'All Roles' : metaFor(roleFilter).label} triggerClassName={LIVE_ORDERS_TRIGGER} chevronClassName={LIVE_ORDERS_CHEVRON} menuClassName={LIVE_ORDERS_MENU}>
            {(close) => (
              <>
                <MenuOption active={roleFilter === 'all'} onClick={() => { setRoleFilter('all'); close(); }}>
                  All Roles
                </MenuOption>
                {roleChoices.map((r) => (
                  <MenuOption key={r} active={roleFilter === r} onClick={() => { setRoleFilter(r); close(); }}>
                    {metaFor(r).label}
                  </MenuOption>
                ))}
              </>
            )}
          </Dropdown>
<Dropdown label={statusFilter === 'all' ? undefined : 'Status'} width="w-44" value={statusFilter === 'all' ? 'All Status' : STATUS_META[statusFilter].label} triggerClassName={LIVE_ORDERS_TRIGGER} chevronClassName={LIVE_ORDERS_CHEVRON} menuClassName={LIVE_ORDERS_MENU}>
            {(close) => (
              <>
                <MenuOption active={statusFilter === 'all'} onClick={() => { setStatusFilter('all'); close(); }}>
                  All Status
                </MenuOption>
                {(['active', 'on-leave', 'inactive'] as StaffStatus[]).map((st) => (
                  <MenuOption key={st} active={statusFilter === st} onClick={() => { setStatusFilter(st); close(); }}>
                    {STATUS_META[st].label}
                  </MenuOption>
                ))}
              </>
            )}
          </Dropdown>
<Dropdown label={payFilter === 'all' ? undefined : 'Pay type'} width="w-44" value={payFilter === 'all' ? 'All Pay Types' : PAY_TYPE_LABEL[payFilter]} triggerClassName={LIVE_ORDERS_TRIGGER} chevronClassName={LIVE_ORDERS_CHEVRON} menuClassName={LIVE_ORDERS_MENU}>
            {(close) => (
              <>
                <MenuOption active={payFilter === 'all'} onClick={() => { setPayFilter('all'); close(); }}>
                  All Pay Types
                </MenuOption>
                {(['daily', 'hourly', 'salaried'] as EmploymentType[]).map((pt) => (
                  <MenuOption key={pt} active={payFilter === pt} onClick={() => { setPayFilter(pt); close(); }}>
                    {PAY_TYPE_LABEL[pt]}
                  </MenuOption>
                ))}
              </>
            )}
          </Dropdown>
</SubtabFilters>

          

          

        </div>

        <CleanEmployeeTable
          staff={filtered}
          meta={rowMeta}
          canManage={canManage}
          canDelete={canDelete}
          onEdit={onEdit}
          onDelete={(s) => setConfirmDelete(s)}
          onAdd={() => window.dispatchEvent(new CustomEvent('pos:add-staff'))}
          onOpen={(s) => onOpen(s.id)}
        />
      </div>

      {/* Row-level messaging (list view) — reuses the same composer as the drawer. */}
      {messaging && (
        <MessageDialog open={!!messaging} onClose={() => setMessaging(null)} staff={messaging} />
      )}

      {/* Row-level delete confirmation (list view) with cascade warning. */}
      <Modal
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title={confirmDelete ? `Remove ${fullName(confirmDelete)}?` : ''}
        subtitle="This permanently deletes the employee and everything linked to them."
        cashierHeader
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmDelete(null)} className="rounded-[7px]">Cancel</Button>
            <Button
              onClick={() => {
                if (confirmDelete) onDelete(confirmDelete.id);
                setConfirmDelete(null);
              }}
              className="rounded-[7px] bg-red-600 px-5 text-white hover:bg-red-600/90"
            >
              <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /> Delete permanently
            </Button>
          </>
        }
      >
        {confirmDelete && (
          <div className="flex flex-col gap-3 py-1 text-sm">
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Deleting <strong className="font-semibold">{fullName(confirmDelete)}</strong> also removes all of their
                linked records across the Staff module. This can&apos;t be undone.
              </p>
            </div>
            <ul className="flex flex-col gap-1.5">
              <CascadeRow label="Scheduled shifts" count={shifts.filter((sh) => sh.staffId === confirmDelete.id).length} />
              <CascadeRow label="Attendance records" count={attendance.filter((a) => a.staffId === confirmDelete.id).length} />
              <CascadeRow label="Leave requests" count={leave.filter((l) => l.staffId === confirmDelete.id).length} />
              <CascadeRow label="Payroll adjustments" count={adjustments.filter((a) => a.staffId === confirmDelete.id).length} />
            </ul>
          </div>
        )}
      </Modal>
    </Screen>
  );
}

function StaffCard({
  s,
  metaFor,
  onEdit,
  onOpen,
  canManage,
}: {
  s: StaffMember;
  metaFor: (role: string) => RoleMeta & { key: string };
  onEdit: (m: StaffMember) => void;
  onOpen: (id: string) => void;
  canManage: boolean;
}) {
  return (
    <div
      onClick={() => onOpen(s.id)}
      className="group flex cursor-pointer flex-col gap-3 rounded-2xl bg-white p-4 transition-colors hover:bg-gray-100"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-gray-900">{fullName(s)}</p>
          <div className="mt-1"><RoleBadge role={s.role} metaFor={metaFor} /></div>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onEdit(s); }}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 opacity-0 transition-all hover:bg-gray-200 hover:text-gray-900 group-hover:opacity-100"
            aria-label="Edit"
          >
            <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between text-xs text-gray-500">
        <StatusBadge status={s.status} />
        <span className="inline-flex items-center gap-1 tabular-nums">
          <Clock className="h-3.5 w-3.5" />
          {s.shiftStart}–{s.shiftEnd}
        </span>
      </div>

      <div className="h-px bg-gray-100" />

      <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <a href={`tel:${s.phone}`} className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-gray-100 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-900">
          <Phone className="h-3.5 w-3.5" /> Call
        </a>
        <a href={`mailto:${s.email}`} className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-gray-100 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-900">
          <Mail className="h-3.5 w-3.5" /> Email
        </a>
      </div>
    </div>
  );
}

/* ================================================================== */
/* TAB 2 — ROLES & PERMISSIONS                                         */
/* ================================================================== */

/* ================================================================== */
/* TAB 2 — ROLES  (role categories: identity, headcount, payroll)      */
/* ================================================================== */

// Small square icon action button used on the role cards.
function IconBtn({
  children,
  onClick,
  label,
  danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  label: string;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        'flex h-7 w-7 items-center justify-center rounded-lg text-gray-400 transition-colors',
        danger ? 'hover:bg-red-50 hover:text-red-600' : 'hover:bg-gray-200 hover:text-gray-900',
      )}
    >
      {children}
    </button>
  );
}

// One role category card: color tag + name + description + headcount + pay-type
// suggestion + view/edit/delete actions. Clicking the body opens the detail view.
function RoleCard({
  label,
  custom,
  count,
  tag,
  description,
  defaultPay,
  onView,
  onEdit,
  onDelete,
}: {
  label: string;
  custom: boolean;
  count: number;
  tag: RoleTagMeta;
  description: string;
  defaultPay?: EmploymentType;
  onView: () => void;
  onEdit: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-gray-100 transition-shadow hover:shadow-sm">
      <div className="flex items-start gap-3">
        <span className={cn('mt-1 h-3 w-3 shrink-0 rounded-full', tag.dot)} aria-hidden />
        <button type="button" onClick={onView} className="min-w-0 flex-1 text-left">
          <span className="flex items-center gap-2">
            <span className="truncate font-semibold text-gray-900">{label}</span>
            <span
              className={cn(
                'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                custom ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-500',
              )}
            >
              {custom ? 'Custom' : 'System'}
            </span>
          </span>
          <p className="mt-1 line-clamp-2 min-h-[2rem] text-xs leading-relaxed text-gray-500">
            {description || 'No description yet.'}
          </p>
        </button>
      </div>
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
          <Users className="h-3 w-3" />
          {count} {count === 1 ? 'employee' : 'employees'}
        </span>
        {defaultPay && (
          <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', tag.badge)}>
            {PAY_TYPE_LABEL[defaultPay]}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <IconBtn label={`View ${label}`} onClick={onView}>
            <Eye className="h-3.5 w-3.5" />
          </IconBtn>
          <IconBtn label={`Edit ${label}`} onClick={onEdit}>
            <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
          </IconBtn>
          {onDelete && (
            <IconBtn label={`Delete ${label}`} danger onClick={onDelete}>
              <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
            </IconBtn>
          )}
        </div>
      </div>
    </div>
  );
}

function RolesTab({ staff, metaFor }: { staff: StaffMember[]; metaFor: (role: string) => RoleMeta & { key: string } }) {
  const customRoles = useCustomRoles();
  const overrides = useRoleOverrides();
  const activity = useActivity();
  const canManage = useCan('Manage Staff');
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CustomRole | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    const handler = () => (canManage ? setAddOpen(true) : setDenied(true));
    window.addEventListener('pos:add-role', handler);
    return () => window.removeEventListener('pos:add-role', handler);
  }, [canManage]);

  const roleKeys = [...ROLE_ORDER, ...customRoles.map((c) => c.key)];
  const existingLabels = roleKeys.map((r) => metaFor(r).label);
  const isCustom = (role: string) => customRoles.some((c) => c.key === role);
  const countByRole = (role: string) => staff.filter((s) => s.role === role).length;

  const requireManage = (fn: () => void) => () => (canManage ? fn() : setDenied(true));

  return (
    <Screen
      header={
        <>
          <p className="max-w-md text-sm text-gray-500">
            Role categories used across the whole staff module. Each carries a color tag, a suggested pay type and a live headcount.
          </p>
          <SessionSwitcher metaFor={metaFor} />
        </>
      }
    >
      {!canManage && (
        <div className="mb-3">
          <PermissionNote perm="Manage Staff" />
        </div>
      )}

      <div className="mb-4 grid grid-cols-3 gap-2.5">
        <Stat label="Roles" value={String(roleKeys.length)} />
        <Stat label="Employees assigned" value={String(staff.length)} />
        <Stat label="Custom roles" value={String(customRoles.length)} />
      </div>

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
        {roleKeys.map((role) => (
          <RoleCard
            key={role}
            label={metaFor(role).label}
            custom={isCustom(role)}
            count={countByRole(role)}
            tag={roleTagOf(role, customRoles, overrides)}
            description={roleDescriptionOf(role, customRoles, overrides)}
            defaultPay={roleDefaultPayOf(role, customRoles, overrides)}
            onView={() => setDetail(role)}
            onEdit={requireManage(() => setEditing(role))}
            onDelete={
              isCustom(role)
                ? requireManage(() => setDeleting(customRoles.find((c) => c.key === role) ?? null))
                : undefined
            }
          />
        ))}
      </div>

      <ActivityLog staff={staff} activity={activity} />

      <AddRoleModal open={addOpen} onClose={() => setAddOpen(false)} existingKeys={roleKeys} existingLabels={existingLabels} />
      <EditRoleModal
        roleKey={editing}
        label={editing ? metaFor(editing).label : ''}
        custom={editing ? isCustom(editing) : false}
        existingLabels={existingLabels}
        onClose={() => setEditing(null)}
      />
      <DeleteRoleModal
        role={deleting}
        staff={staff}
        metaFor={metaFor}
        roleOptions={roleKeys.filter((r) => r !== deleting?.key)}
        onClose={() => setDeleting(null)}
      />
      <RoleDetailModal
        roleKey={detail}
        label={detail ? metaFor(detail).label : ''}
        staff={staff}
        metaFor={metaFor}
        canManage={canManage}
        onClose={() => setDetail(null)}
        onEdit={() => {
          const r = detail;
          setDetail(null);
          if (r) requireManage(() => setEditing(r))();
        }}
      />
      <Modal
        open={denied}
        onClose={() => setDenied(false)}
        title="Permission required"
        subtitle="Your role can't manage roles."
        footer={<Button onClick={() => setDenied(false)} className="rounded-[7px] bg-black text-white hover:bg-black/90">Got it</Button>}
      >
        <div className="flex items-start gap-3 py-2 text-sm text-gray-600">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-gray-400" />
          <p>Creating or editing roles needs the <strong className="font-semibold text-gray-900">Manage Staff</strong> permission.</p>
        </div>
      </Modal>
    </Screen>
  );
}

// Audit trail of staff-module actions, attributed to the acting session user.
function ActivityLog({ staff, activity }: { staff: StaffMember[]; activity: ActivityEntry[] }) {
  const nameFor = (id: string) => {
    const s = staff.find((x) => x.id === id);
    return s ? fullName(s) : 'System';
  };
  return (
    <div className="mt-4 rounded-2xl bg-white p-4 ring-1 ring-gray-200">
      <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
        <History className="h-3.5 w-3.5" /> Audit log
      </p>
      {activity.length === 0 ? (
        <Empty>No activity recorded yet. Actions across the staff module will appear here.</Empty>
      ) : (
        <div className="flex max-h-64 flex-col gap-1.5 overflow-auto scrollbar-hide">
          {activity.slice(0, 40).map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 font-medium text-gray-900">{e.action}</span>
                <span className="truncate text-gray-500">{e.detail}</span>
              </span>
              <span className="shrink-0 text-right text-xs tabular-nums text-gray-400">
                {nameFor(e.actorId)} · {new Date(e.ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Rename a custom role. The key is preserved so existing staff assignments and
// permission grants stay intact; only the display label changes.
// Color-tag picker: eight solid swatches for a role's visual identity.
function ColorTagPicker({ value, onChange }: { value: RoleTagKey; onChange: (v: RoleTagKey) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {ROLE_TAG_LIST.map((t) => (
        <button
          key={t.key}
          type="button"
          onClick={() => onChange(t.key)}
          aria-label={t.label}
          aria-pressed={value === t.key}
          title={t.label}
          className={cn(
            'relative flex h-8 w-8 items-center justify-center rounded-full ring-offset-2 transition-transform hover:scale-105',
            value === t.key && 'ring-2 ring-black',
          )}
        >
          <span className={cn('h-6 w-6 rounded-full', t.swatch)} />
          {value === t.key && <Check2 className="absolute h-3.5 w-3.5 text-white" />}
        </button>
      ))}
    </div>
  );
}

// Optional default pay-type suggestion — a non-enforced hint, so "None" is valid.
function PayTypePicker({ value, onChange }: { value?: EmploymentType; onChange: (v?: EmploymentType) => void }) {
  const opts: { key?: EmploymentType; label: string }[] = [
    { key: undefined, label: 'None' },
    { key: 'daily', label: PAY_TYPE_LABEL.daily },
    { key: 'hourly', label: PAY_TYPE_LABEL.hourly },
    { key: 'salaried', label: PAY_TYPE_LABEL.salaried },
  ];
  return (
    <div className="flex w-full overflow-hidden rounded-[7px] border border-gray-300 bg-gray-50 p-0.5">
      {opts.map((o) => (
        <button
          key={o.label}
          type="button"
          onClick={() => onChange(o.key)}
          className={cn(
            'flex-1 rounded-[5px] px-2 py-1.5 text-xs font-semibold transition-colors',
            value === o.key ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// Edit a role. Custom roles are fully editable; built-in "system" roles keep
// their fixed name but their appearance (description / color / pay-type
// suggestion) is editable via the per-role overrides store.
function EditRoleModal({
  roleKey,
  label,
  custom,
  existingLabels,
  onClose,
}: {
  roleKey: string | null;
  label: string;
  custom: boolean;
  existingLabels: string[];
  onClose: () => void;
}) {
  const customRoles = useCustomRoles();
  const overrides = useRoleOverrides();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<RoleTagKey>('slate');
  const [pay, setPay] = useState<EmploymentType | undefined>(undefined);

  useEffect(() => {
    if (!roleKey) return;
    setName(label);
    setDescription(roleDescriptionOf(roleKey, customRoles, overrides));
    setColor(roleTagKeyOf(roleKey, customRoles, overrides));
    setPay(roleDefaultPayOf(roleKey, customRoles, overrides));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleKey]);
  if (!roleKey) return null;

  const trimmed = name.trim();
  const dupLabel =
    custom &&
    existingLabels.some((l) => l.toLowerCase() === trimmed.toLowerCase() && l.toLowerCase() !== label.toLowerCase());
  const invalid = custom && (!trimmed || dupLabel);

  const submit = () => {
    if (invalid) return;
    if (custom) {
      const tag = ROLE_TAG_META[color];
      setCustomRoles((prev) =>
        prev.map((r) =>
          r.key === roleKey
            ? { ...r, label: trimmed, description, colorTag: color, defaultPayType: pay, dot: tag.dot, ring: tag.ring, badge: tag.badge }
            : r,
        ),
      );
    } else {
      const next: RoleOverride = { description, colorTag: color, defaultPayType: pay };
      setRoleOverrides((prev) => ({ ...prev, [roleKey]: next }));
    }
    logActivity('Updated role', custom ? trimmed : label);
    onClose();
  };

  return (
    <Modal
      open={!!roleKey}
      onClose={onClose}
      title="Edit Role"
      subtitle={custom ? 'Update this custom role. Staff keep their assignment.' : 'System role — the name is fixed, but its appearance is editable.'}
      cashierHeader
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={submit} disabled={invalid} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">Save Changes</Button>
        </>
      }
    >
      <RoleFormFields
        name={name}
        setName={setName}
        nameDisabled={!custom}
        nameError={dupLabel ? 'A role with this name already exists.' : undefined}
        description={description}
        setDescription={setDescription}
        color={color}
        setColor={setColor}
        pay={pay}
        setPay={setPay}
      />
    </Modal>
  );
}

// Shared Name / Description / Color / Pay-type field set used by both the Add
// and Edit role modals so the two stay perfectly in sync.
function RoleFormFields({
  name,
  setName,
  nameDisabled,
  nameError,
  description,
  setDescription,
  color,
  setColor,
  pay,
  setPay,
}: {
  name: string;
  setName: (v: string) => void;
  nameDisabled?: boolean;
  nameError?: string;
  description: string;
  setDescription: (v: string) => void;
  color: RoleTagKey;
  setColor: (v: RoleTagKey) => void;
  pay?: EmploymentType;
  setPay: (v?: EmploymentType) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="role-name">Role name</Label>
        <Input
          id="role-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Shift Supervisor"
          disabled={nameDisabled}
          autoFocus={!nameDisabled}
          className="rounded-[7px] disabled:cursor-not-allowed disabled:opacity-60"
        />
        {nameDisabled && <p className="text-[11px] text-gray-400">System role names can&apos;t be changed.</p>}
        <FieldError>{nameError}</FieldError>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="role-desc">Description</Label>
        <textarea
          id="role-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What this role is responsible for…"
          rows={2}
          className="min-h-[64px] resize-none rounded-[7px] border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm outline-none transition-colors placeholder:text-gray-400 focus:border-black/40"
        />
      </div>

      <div className="grid gap-2">
        <Label>Color tag</Label>
        <ColorTagPicker value={color} onChange={setColor} />
        <p className="text-[11px] text-gray-400">Used to identify this role across Attendance &amp; Shifts.</p>
      </div>

      <div className="grid gap-2">
        <Label>Default pay type <span className="font-normal text-gray-400">(suggestion)</span></Label>
        <PayTypePicker value={pay} onChange={setPay} />
      </div>
    </div>
  );
}

// Delete a custom role. Any staff currently holding it must be reassigned to
// another role first, so no employee is ever left with a dangling role key.
function DeleteRoleModal({
  role,
  staff,
  metaFor,
  roleOptions,
  onClose,
}: {
  role: CustomRole | null;
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  roleOptions: string[];
  onClose: () => void;
}) {
  const [target, setTarget] = useState<string>(roleOptions[0] ?? 'waiter');
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    if (role) {
      setTarget(roleOptions[0] ?? 'waiter');
      setPickerOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);
  if (!role) return null;

  const assigned = staff.filter((s) => s.role === role.key);

  const submit = () => {
    if (assigned.length > 0) {
      setStaff((prev) => prev.map((s) => (s.role === role.key ? { ...s, role: target as RoleKey } : s)));
    }
    setCustomRoles((prev) => prev.filter((r) => r.key !== role.key));
    logActivity(
      'Deleted role',
      assigned.length > 0
        ? `${role.label} �� ${assigned.length} staff reassigned to ${metaFor(target).label}`
        : role.label,
    );
    onClose();
  };

  return (
    <Modal
      open={!!role}
      onClose={onClose}
      title="Delete Role"
      subtitle={`Remove the "${role.label}" role.`}
      cashierHeader
      overflowVisible
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={submit} className="rounded-[7px] bg-red-600 px-6 text-white hover:bg-red-600/90">
            {assigned.length > 0 ? 'Reassign & Delete' : 'Delete Role'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {assigned.length === 0 ? (
          <p className="text-sm text-gray-600">
            No staff currently hold this role, so it can be removed immediately.
          </p>
        ) : (
          <>
            <div className="flex items-start gap-2.5 rounded-xl bg-gray-50 px-3.5 py-3 text-sm text-gray-600">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
              <span>
                <strong className="font-semibold text-gray-900">{assigned.length}</strong>{' '}
                {assigned.length === 1 ? 'staff member holds' : 'staff members hold'} this role. Choose a role to move{' '}
                {assigned.length === 1 ? 'them' : 'them all'} to before deleting.
              </span>
            </div>
            <div className="grid gap-1.5">
              <Label>Reassign to</Label>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setPickerOpen((v) => !v)}
                  className="w-full cursor-pointer rounded-[7px] border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm font-medium text-black shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-black/20"
                  style={{ position: 'relative', zIndex: 10 }}
                >
                  <span className="flex items-center gap-2">
                    <span className={cn('h-1.5 w-1.5 rounded-full', metaFor(target).dot)} />
                    {metaFor(target).label}
                  </span>
                  <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${pickerOpen ? 'rotate-180' : ''}`} />
                </button>
                {pickerOpen && (
                  <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-40 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg scrollbar-hide animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                    {roleOptions.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => { setTarget(r); setPickerOpen(false); }}
                        className={cn(
                          'flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100',
                          target === r ? 'bg-gray-100 font-medium' : 'text-black',
                        )}
                      >
                        <span className={cn('h-1.5 w-1.5 rounded-full', metaFor(r).dot)} />
                        {metaFor(r).label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function AddRoleModal({
  open,
  onClose,
  existingKeys,
  existingLabels,
}: {
  open: boolean;
  onClose: () => void;
  existingKeys: string[];
  existingLabels: string[];
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<RoleTagKey>('sky');
  const [pay, setPay] = useState<EmploymentType | undefined>(undefined);

  useEffect(() => {
    if (open) {
      setName('');
      setDescription('');
      setColor('sky');
      setPay(undefined);
    }
  }, [open]);

  const trimmed = name.trim();
  const dup = existingLabels.some((l) => l.toLowerCase() === trimmed.toLowerCase());
  const invalid = !trimmed || dup;

  const submit = () => {
    if (invalid) return;
    // A stable, unique key derived from the name — this is the role's `id`.
    const base = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'role';
    let key = base;
    let n = 1;
    while (existingKeys.includes(key)) key = `${base}-${n++}`;
    const tag = ROLE_TAG_META[color];
    const role: CustomRole = {
      key,
      label: trimmed,
      badge: tag.badge,
      dot: tag.dot,
      ring: tag.ring,
      perms: {},
      description,
      colorTag: color,
      defaultPayType: pay,
    };
    setCustomRoles((prev) => [...prev, role]);
    logActivity('Created role', trimmed);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add Role"
      subtitle="Create a new role category. It appears everywhere instantly."
      cashierHeader
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={submit} disabled={invalid} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">Create Role</Button>
        </>
      }
    >
      <RoleFormFields
        name={name}
        setName={setName}
        nameError={dup ? 'A role with this name already exists.' : undefined}
        description={description}
        setDescription={setDescription}
        color={color}
        setColor={setColor}
        pay={pay}
        setPay={setPay}
      />
    </Modal>
  );
}

// Role detail view: every employee under the role and the role's total payroll
// cost this period, plus the role's live permission set (editable if allowed).
function RoleDetailModal({
  roleKey,
  label,
  staff,
  metaFor,
  canManage,
  onClose,
  onEdit,
}: {
  roleKey: string | null;
  label: string;
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  canManage: boolean;
  onClose: () => void;
  onEdit: () => void;
}) {
  const customRoles = useCustomRoles();
  const overrides = useRoleOverrides();
  const permissions = usePermissions();
  const attendance = useAttendance();
  const adjustments = useAdjustments();
  const leave = useLeave();

  if (!roleKey) return null;

  const period = todayISO().slice(0, 7);
  const members = staff.filter((s) => s.role === roleKey);
  const lines = members.map((m) => ({ m, line: payrollFor(m, attendance, adjustments, leave, period) }));
  const totalNet = lines.reduce((sum, r) => sum + r.line.net, 0);
  const tag = roleTagOf(roleKey, customRoles, overrides);
  const description = roleDescriptionOf(roleKey, customRoles, overrides);
  const pay = roleDefaultPayOf(roleKey, customRoles, overrides);
  const custom = customRoles.some((c) => c.key === roleKey);

  const permFor: Record<string, boolean> =
    (permissions as Record<string, Record<string, boolean>>)[roleKey] ??
    customRoles.find((r) => r.key === roleKey)?.perms ??
    {};
  const grantedCount = PERMISSIONS.filter((p) => permFor[p]).length;

  const toggle = (perm: string, val: boolean) => {
    if (!canManage) return;
    if ((permissions as Record<string, unknown>)[roleKey]) {
      setPermissions((prev) => ({ ...prev, [roleKey]: { ...(prev as Record<string, Record<string, boolean>>)[roleKey], [perm]: val } }) as typeof prev);
    } else {
      setCustomRoles((prev) => prev.map((r) => (r.key === roleKey ? { ...r, perms: { ...r.perms, [perm]: val } } : r)));
    }
    logActivity(val ? 'Granted permission' : 'Revoked permission', `${perm} · ${label}`);
  };

  return (
    <Modal
      open={!!roleKey}
      onClose={onClose}
      title={label}
      subtitle={custom ? 'Custom role' : 'System role'}
      wide
      cashierHeader
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Close</Button>
          {canManage && (
            <Button onClick={onEdit} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">
              <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px] mr-1.5" /> Edit Role
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Identity */}
        <div className="flex items-start gap-3 rounded-xl bg-gray-50 p-3.5">
          <span className={cn('mt-1 h-3.5 w-3.5 shrink-0 rounded-full', tag.dot)} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-relaxed text-gray-600">{description || 'No description yet.'}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', tag.badge)}>
                {ROLE_TAG_META[tag.key].label} tag
              </span>
              {pay ? (
                <span className="rounded-full bg-gray-200 px-2 py-0.5 text-[11px] font-semibold text-gray-700">
                  Suggested pay · {PAY_TYPE_LABEL[pay]}
                </span>
              ) : (
                <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-400">No pay suggestion</span>
              )}
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">
                {grantedCount}/{PERMISSIONS.length} permissions
              </span>
            </div>
          </div>
        </div>

        {/* Headcount + payroll cost */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex items-center gap-3 rounded-xl bg-white p-3.5 ring-1 ring-gray-100">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-100">
              <Users className="h-4 w-4 text-gray-600" />
            </div>
            <div>
              <p className="text-lg font-bold tabular-nums leading-none text-gray-900">{members.length}</p>
              <p className="mt-1 text-xs text-gray-400">{members.length === 1 ? 'Employee' : 'Employees'}</p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-xl bg-white p-3.5 ring-1 ring-gray-100">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-100">
              <Wallet className="h-4 w-4 text-gray-600" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-lg font-bold tabular-nums leading-none text-gray-900">{rupees(Math.round(totalNet))}</p>
              <p className="mt-1 truncate text-xs text-gray-400">Payroll · {periodLabel(period)}</p>
            </div>
          </div>
        </div>

        {/* Employees under this role */}
        <Section title={`Employees (${members.length})`}>
          {members.length === 0 ? (
            <Empty>No employees are assigned to this role yet.</Empty>
          ) : (
            <div className="flex flex-col gap-1.5">
              {lines.map(({ m, line }) => (
                <div key={m.id} className="flex items-center gap-3 rounded-xl bg-white px-3 py-2.5 ring-1 ring-gray-100">
                  <StaffAvatar s={m} size="sm" metaFor={metaFor} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900">{fullName(m)}</p>
                    <p className="truncate text-xs text-gray-400">{rateDisplay(m)}</p>
                  </div>
                  <StatusBadge status={m.status} />
                  <div className="w-24 text-right">
                    <p className="text-sm font-semibold tabular-nums text-gray-900">{rupees(Math.round(line.net))}</p>
                    <p className="text-[10px] uppercase tracking-wide text-gray-400">this period</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>

        {/* Permissions */}
        <Section title="Permissions">
          {!canManage && (
            <p className="mb-1 text-[11px] text-gray-400">Read-only — you need the Manage Staff permission to change these.</p>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {PERMISSIONS.map((perm) => (
              <label
                key={perm}
                className={cn(
                  'flex items-center gap-2.5 rounded-[7px] px-3 py-2.5 text-sm transition-colors',
                  permFor[perm] ? 'bg-gray-200 text-gray-900' : 'bg-gray-50 text-gray-500',
                  canManage ? 'cursor-pointer hover:bg-gray-100' : 'cursor-not-allowed opacity-70',
                )}
              >
                <Check checked={!!permFor[perm]} onChange={(v) => toggle(perm, v)} />
                {perm}
              </label>
            ))}
          </div>
        </Section>
      </div>
    </Modal>
  );
}

/* ================================================================== */
/* TAB 3 — SHIFTS / SCHEDULE                                           */
/* ================================================================== */

const MIN_COVERAGE = 2;

// Format a shift duration in hours as a compact label ("8h", "7.5h").
function durLabel(hours: number): string {
  const r = Math.round(hours * 10) / 10;
  return (Number.isInteger(r) ? r.toString() : r.toFixed(1)) + 'h';
}

// Resolve the color-tag metadata for a shift from its linked template. Returns
// null for custom (template-less) shifts, which render in the neutral style.
function shiftTagMetaOf(sh: Shift, templates: ShiftTemplate[]): RoleTagMeta | null {
  if (!sh.templateId) return null;
  const t = templates.find((x) => x.id === sh.templateId);
  if (!t) return null;
  return ROLE_TAG_META[t.colorTag as RoleTagKey] ?? null;
}

/* ---- Shift template management: define reusable named windows ------------- */

function TemplateManager({
  templates,
  canManage,
  onAdd,
  onEdit,
}: {
  templates: ShiftTemplate[];
  canManage: boolean;
  onAdd: () => void;
  onEdit: (t: ShiftTemplate) => void;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-400">
        <Layers className="h-3.5 w-3.5" /> Templates
      </span>
      {templates.map((t) => {
        const tag = ROLE_TAG_META[t.colorTag as RoleTagKey] ?? ROLE_TAG_META.slate;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => canManage && onEdit(t)}
            disabled={!canManage}
            title={canManage ? 'Edit template' : t.name}
            className={cn(
              'group inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
              tag.badge,
              canManage && 'hover:brightness-95 cursor-pointer',
            )}
          >
            <span className={cn('h-2 w-2 rounded-full', tag.dot)} />
            <span className="font-semibold">{t.name}</span>
            <span className="tabular-nums opacity-80">
              {t.startTime}–{t.endTime}
            </span>
            <span className="rounded bg-black/5 px-1 tabular-nums opacity-70">{durLabel(shiftHours(t.startTime, t.endTime))}</span>
          </button>
        );
      })}
      {canManage && (
        <button
          type="button"
          onClick={onAdd}
          className="inline-flex items-center gap-1 rounded-lg border border-dashed border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-500 transition-colors hover:border-gray-400 hover:text-gray-700"
        >
          <Plus className="h-3.5 w-3.5" /> Template
        </button>
      )}
    </div>
  );
}

function TemplateDialog({
  open,
  onClose,
  editing,
  templates,
  onSave,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  editing: ShiftTemplate | null;
  templates: ShiftTemplate[];
  onSave: (t: ShiftTemplate) => void;
  onDelete: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [colorTag, setColorTag] = useState<RoleTagKey>('sky');

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? '');
      setStartTime(editing?.startTime ?? '09:00');
      setEndTime(editing?.endTime ?? '17:00');
      setColorTag((editing?.colorTag as RoleTagKey) ?? 'sky');
    }
  }, [open, editing]);

  const trimmed = name.trim();
  // Name must be unique across templates (case-insensitive), excluding self.
  const dupe = templates.some((t) => t.id !== editing?.id && t.name.trim().toLowerCase() === trimmed.toLowerCase());
  const canSave = trimmed.length > 0 && !dupe;
  const duration = shiftHours(startTime, endTime);

  const submit = () => {
    if (!canSave) return;
    onSave({ id: editing?.id ?? `st-${Date.now()}`, name: trimmed, startTime, endTime, colorTag });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit Template' : 'New Shift Template'}
      subtitle="A reusable named window you can stamp onto the roster."
      wide
      cashierHeader
      overflowVisible
      footer={
        <>
          {editing && (
            <Button
              variant="outline"
              onClick={() => onDelete(editing.id)}
              className="mr-auto rounded-[7px] border-red-200 text-red-600 hover:bg-red-50 hover:text-red-600"
            >
              <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /> Delete
            </Button>
          )}
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={submit} disabled={!canSave} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">
            {editing ? 'Save Template' : 'Create Template'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 [&_input]:rounded-[7px]">
        <div className="grid gap-1.5">
          <Label htmlFor="tpl-name">Name</Label>
          <Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Opening" />
          {dupe && <p className="text-[11px] font-medium text-red-600">A template with this name already exists.</p>}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label>Start</Label>
            <TimePicker value={startTime} onChange={setStartTime} />
          </div>
          <div className="grid gap-1.5">
            <Label>End</Label>
            <TimePicker value={endTime} onChange={setEndTime} />
          </div>
          <div className="grid gap-1.5">
            <Label>Duration</Label>
            <div className="flex h-[38px] items-center gap-1.5 rounded-[7px] border border-gray-200 bg-gray-50 px-3 text-sm font-semibold tabular-nums text-gray-700">
              <Clock className="h-3.5 w-3.5 text-gray-400" />
              {durLabel(duration)}
            </div>
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label>Color tag</Label>
          <div className="flex flex-wrap gap-2">
            {ROLE_TAG_LIST.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setColorTag(c.key)}
                title={c.label}
                aria-label={c.label}
                className={cn(
                  'h-8 w-8 rounded-full ring-2 ring-offset-2 transition-transform hover:scale-105',
                  c.swatch,
                  colorTag === c.key ? 'ring-black' : 'ring-transparent',
                )}
              >
                {colorTag === c.key && <Check2 className="mx-auto h-4 w-4 text-white" />}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-gray-400">Used to identify this shift across the roster &amp; Attendance.</p>
        </div>
      </div>
    </Modal>
  );
}

/* ================================================================== */
/* ATTENDANCE                                                          */
/* ================================================================== */

/** Light-surface tokens for the muster roll. `ATT_STATUS_META` in staff-data
 *  still carries the dark-theme text colours the drawer was built against, so
 *  the roll keeps its own map rather than re-tokening a shared constant that
 *  another screen reads. Solid fills at the -700 step: white lettering on the
 *  -500/-600 versions of these hues lands between 2.2:1 and 4.3:1, and the chip
 *  text is 11px bold, which needs 4.5:1. `leave` is the exception — no yellow
 *  holds white text (yellow-700 is the first that does, and it reads brown and
 *  collides with `late`'s amber), so it is a light yellow with dark lettering. */
const ATT_ROLL: Record<AttendanceStatus, { short: string; cell: string }> = {
  present: { short: 'P', cell: 'bg-emerald-700 text-white' },
  'on-time': { short: 'P', cell: 'bg-emerald-700 text-white' },
  late: { short: 'L', cell: 'bg-amber-700 text-white' },
  'half-day': { short: '½', cell: 'bg-sky-700 text-white' },
  leave: { short: 'LV', cell: 'bg-yellow-400 text-gray-900 dark:text-gray-900' },
  absent: { short: 'A', cell: 'bg-rose-700 text-white' },
  holiday: { short: 'H', cell: 'bg-gray-700 text-white' },
};

const ROLL_STATUSES: AttendanceStatus[] = ['present', 'on-time', 'late', 'half-day', 'leave', 'absent', 'holiday'];

const periodDays = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};
const dayISO = (period: string, d: number) => `${period}-${String(d).padStart(2, '0')}`;
const stepPeriod = (period: string, delta: number) => {
  const [y, m] = period.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
};

function AttendanceTab({
  staff,
  metaFor,
  view,
  onOpen,
}: {
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  view: 'roll' | 'leave';
  onOpen: (staffId: string, period: string) => void;
}) {
  const canManage = useCan('Manage Staff');
  const attendance = useAttendance();
  const leave = useLeave();
  const adjustments = useAdjustments();
  const payHistory = useSalaryHistory();
  const rule = useLatenessRule();
  const policy = useAttendancePolicy();
  const windows = useShiftWindows();
  const customRoles = useCustomRoles();
  const me = useCurrentUser();

  const [period, setPeriod] = useState(todayISO().slice(0, 7));
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | string>('all');
  const [cell, setCell] = useState<{ staffId: string; date: string } | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);

  const roleChoices = [...ROLE_ORDER, ...customRoles.map((c) => c.key)];
  const days = periodDays(period);

  // The banner's "New leave request" reaches this dialog the same way every other
  // banner button reaches its screen's dialog.
  useEffect(() => {
    const on = () => setLeaveOpen(true);
    window.addEventListener('pos:new-leave-request', on);
    return () => window.removeEventListener('pos:new-leave-request', on);
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return staff.filter((s) => {
      if (roleFilter !== 'all' && s.role !== roleFilter) return false;
      if (q && !`${fullName(s)} ${metaFor(s.role).label}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [staff, query, roleFilter, metaFor]);

  // One month's records, indexed by the same `staff|date` key the policy engine
  // uses, so the roll and the payslip look up a day the identical way.
  const byDay = useMemo(() => {
    const m = new Map<string, AttendanceRecord>();
    for (const a of attendance) if (periodOf(a.date) === period) m.set(dayKey(a.staffId, a.date), a);
    return m;
  }, [attendance, period]);

  const absenceCuts = useMemo(() => absenceCutIndex(attendance, leave, policy), [attendance, leave, policy]);

  // Every money figure comes back from `payrollForScope` itself rather than being
  // re-derived here. An absence is charged against the monthly salary divided by
  // the working days, which is not the same number as a daily-wage person's day;
  // a roll that priced it its own way would show cuts no payslip ever makes.
  const scope = useMemo(() => monthScope(period), [period]);
  const rows = useMemo(
    () =>
      shown.map((s) => {
        let present = 0, late = 0, absent = 0, onLeave = 0, holiday = 0, halfDay = 0, hours = 0, marked = 0;
        for (let d = 1; d <= days; d++) {
          const rec = byDay.get(dayKey(s.id, dayISO(period, d)));
          if (!rec) continue;
          marked++;
          hours += rec.totalHours || 0;
          if (rec.status === 'absent') absent++;
          else if (rec.status === 'leave') onLeave++;
          else if (rec.status === 'holiday') holiday++;
          else if (rec.status === 'half-day') { halfDay++; present++; }
          else present++;
          if (rec.status === 'late') late++;
        }
        const line = payrollForScope(s, attendance, adjustments, leave, scope, rule, policy);
        return { s, marked, present, late, absent, onLeave, holiday, halfDay, lateMin: line.lateMinutes, cuts: line.lateDeduction + line.absentDeduction, hours };
      }),
    [shown, byDay, period, days, attendance, adjustments, leave, scope, rule, policy],
  );

  // The banner's Export writes the muster roll for the month the stepper is on,
  // narrowed by the same role/search filters: one column per day of that month
  // carrying the short code the cell paints (P / L / ½ / LV / A / H), empty where
  // nothing was marked. Late and Cuts are the row's own payrollForScope figures —
  // not recomputed here.
  useEffect(
    () =>
      registerExportProvider('attendance', () => ({
        filename: `attendance-${period}`,
        headers: [
          'Employee',
          'Role',
          ...Array.from({ length: days }, (_, i) => dayISO(period, i + 1)),
          'Late (min)',
          'Cuts',
          'Marked',
          'Present',
          'Late days',
          'Absent',
          'On leave',
          'Holiday',
          'Half day',
          'Hours',
        ],
        rows: rows.map((r) => [
          fullName(r.s),
          metaFor(r.s.role).label,
          ...Array.from({ length: days }, (_, i) => {
            const rec = byDay.get(dayKey(r.s.id, dayISO(period, i + 1)));
            return rec ? ATT_ROLL[rec.status].short : '';
          }),
          r.lateMin,
          +r.cuts.toFixed(2),
          r.marked,
          r.present,
          r.late,
          r.absent,
          r.onLeave,
          r.holiday,
          r.halfDay,
          +r.hours.toFixed(1),
        ]),
      })),
    [rows, byDay, period, days, metaFor],
  );

  const total = rows.reduce(
    (t, r) => ({
      marked: t.marked + r.marked,
      present: t.present + r.present,
      late: t.late + r.late,
      absent: t.absent + r.absent,
      onLeave: t.onLeave + r.onLeave,
      holiday: t.holiday + r.holiday,
      halfDay: t.halfDay + r.halfDay,
      lateMin: t.lateMin + r.lateMin,
      cuts: t.cuts + r.cuts,
    }),
    { marked: 0, present: 0, late: 0, absent: 0, onLeave: 0, holiday: 0, halfDay: 0, lateMin: 0, cuts: 0 },
  );

  const summary = [
    { label: 'Days Marked', value: `${total.marked}`, sub: `${shown.length} staff · ${days} days in ${periodLabel(period)}` },
    { label: 'Present', value: `${total.present}`, sub: `${total.late} late · ${total.halfDay} half-days` },
    { label: 'Absent / Leave', value: `${total.absent} · ${total.onLeave}`, sub: `${total.holiday} holidays marked` },
    { label: 'Cut This Month', value: rupees(total.cuts), sub: `${lateLabel(total.lateMin)} · your ladder` },
  ];

  return (
    <Screen>
      <div className="flex h-full min-h-0 flex-col gap-4">
        <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
          {summary.map((c) => (
            <div key={c.label} className="flex flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-bold text-gray-900">{c.label}</p>
              <p className="mt-3 text-xl font-bold text-gray-900">{c.value}</p>
              <p className="mt-2 text-xs text-gray-500">{c.sub}</p>
            </div>
          ))}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <div className="flex items-center gap-1 rounded-lg bg-black px-1.5 py-1.5">
            <button type="button" onClick={() => setPeriod((p) => stepPeriod(p, -1))} aria-label="Previous month" className="rounded-md bg-white p-1.5 text-gray-900 transition-colors hover:bg-gray-200">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[9.5rem] text-center text-sm font-bold text-white">{periodLabel(period)}</span>
            <button type="button" onClick={() => setPeriod((p) => stepPeriod(p, 1))} aria-label="Next month" className="rounded-md bg-white p-1.5 text-gray-900 transition-colors hover:bg-gray-200">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search staff…"
              className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
            />
          </div>

          <SubtabFilters>
<Dropdown value={roleFilter === 'all' ? 'All Roles' : metaFor(roleFilter).label}>
            {(close) => (
              <>
                <MenuOption active={roleFilter === 'all'} onClick={() => { setRoleFilter('all'); close(); }}>All Roles</MenuOption>
                {roleChoices.map((r) => (
                  <MenuOption key={r} active={roleFilter === r} onClick={() => { setRoleFilter(r); close(); }}>{metaFor(r).label}</MenuOption>
                ))}
              </>
            )}
          </Dropdown>
</SubtabFilters>

          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="flex shrink-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 shadow-sm transition-all duration-150 hover:border-gray-300 hover:bg-gray-50 active:scale-[0.97]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" /> Rules
          </button>
        </div>

        {view === 'roll' ? (
          <>
            <MusterRoll
              rows={rows}
              days={days}
              period={period}
              byDay={byDay}
              absenceCuts={absenceCuts}
              history={payHistory}
              rule={rule}
              metaFor={metaFor}
              canManage={canManage}
              onCell={(staffId, date) => (canManage ? setCell({ staffId, date }) : undefined)}
              onOpen={(staffId) => onOpen(staffId, period)}
            />
          </>
        ) : (
          <LeaveQueue staff={staff} metaFor={metaFor} leave={leave} policy={policy} canManage={canManage} />
        )}
      </div>

      {cell && (
        <AttendanceDayPanel
          member={staff.find((s) => s.id === cell.staffId) ?? null}
          date={cell.date}
          record={byDay.get(dayKey(cell.staffId, cell.date)) ?? null}
          attendance={attendance}
          windows={windows}
          rule={rule}
          actorId={me?.id}
          onClose={() => setCell(null)}
        />
      )}
      <AttendanceRulesDialog open={rulesOpen} onClose={() => setRulesOpen(false)} staff={shown.length ? shown : staff} />
      <LeaveRequestDialog open={leaveOpen} onClose={() => setLeaveOpen(false)} staff={staff} metaFor={metaFor} policy={policy} leave={leave} canManage={canManage} />
    </Screen>
  );
}

/* ------------------------------ the matrix ------------------------------ */

function MusterRoll({
  rows,
  days,
  period,
  byDay,
  absenceCuts,
  history,
  rule,
  metaFor,
  canManage,
  onCell,
  onOpen,
}: {
  rows: { s: StaffMember; marked: number; present: number; late: number; absent: number; onLeave: number; holiday: number; halfDay: number; lateMin: number; cuts: number; hours: number }[];
  days: number;
  period: string;
  byDay: Map<string, AttendanceRecord>;
  absenceCuts: Map<string, number>;
  history: SalaryRevision[];
  rule: LatenessRule;
  metaFor: (role: string) => RoleMeta & { key: string };
  canManage: boolean;
  onCell: (staffId: string, date: string) => void;
  onOpen: (staffId: string) => void;
}) {
  const dayNums = Array.from({ length: days }, (_, i) => i + 1);
  // Fixed layout is what makes these widths stick. Under auto layout the
  // Employee column sized itself to its widest identity line, so `min-w` was
  // only a floor and the column could not be narrowed at all; `truncate` also
  // needs a definite cell width before it will ellipsize. The day columns take
  // whatever the fixed three leave.
  const EMP_COL_W = 208;
  const DAY_COL_W = 30;
  const LATE_COL_W = 84;
  const CUTS_COL_W = 104;
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-gray-200 bg-white shadow-sm scrollbar-hide">
      <table data-erp-table="true"
        className={`w-full table-fixed border-separate border-spacing-0 text-[12px]${rows.length === 0 ? ' h-full' : ''}`}
        style={{ minWidth: EMP_COL_W + days * DAY_COL_W + LATE_COL_W + CUTS_COL_W }}
      >
        <colgroup>
          <col style={{ width: EMP_COL_W }} />
          {dayNums.map((d) => (
            <col key={d} style={{ width: DAY_COL_W }} />
          ))}
          <col style={{ width: LATE_COL_W }} />
          <col style={{ width: CUTS_COL_W }} />
        </colgroup>
        <thead>
          <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
            <th className="sticky left-0 top-0 z-20 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-8 py-3 text-center text-[12px] font-normal text-white">
              Employee
            </th>
            {dayNums.map((d) => {
              const iso = dayISO(period, d);
              const wknd = ['Sat', 'Sun'].includes(weekdayOf(iso));
              return (
                <th key={d} className={cn('sticky top-0 z-10 bg-gradient-to-b from-neutral-900 to-black px-0 py-3 text-center text-[10px] font-normal leading-tight', wknd ? 'text-white/40' : 'text-white/90')}>
                  <span className="block">{weekdayOf(iso).slice(0, 1)}</span>
                  <span className="block tabular-nums">{d}</span>
                </th>
              );
            })}
            {['Late', 'Cuts'].map((h) => (
              <th key={h} className="sticky top-0 z-10 whitespace-nowrap border-l border-white/10 bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={days + 3} className="px-3 py-0 align-middle">
                <EmptyPanel row title="No employees match this filter." />
              </td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.s.id} onClick={() => onOpen(r.s.id)} className="group cursor-pointer border-b border-gray-100 transition-colors hover:bg-gray-50">
              <td className="sticky left-0 z-10 bg-inherit py-1.5 pl-16 pr-8 text-left">
                <p className="truncate text-[12px] font-normal text-gray-900">{fullName(r.s)}</p>
                <p className="truncate text-[11px] leading-tight text-gray-400">{rollIdentity(r.s, metaFor)}</p>
              </td>
              {dayNums.map((d) => {
                const iso = dayISO(period, d);
                const rec = byDay.get(dayKey(r.s.id, iso));
                const m = rec ? ATT_ROLL[rec.status] : null;
                // The absence half of this figure uses the engine's own basis —
                // the monthly salary over the working days, at the rate in force
                // on the day — not the employee's day wage, which for a daily-
                // rated member is a different (and wrong) number.
                const ac = absenceCuts.get(dayKey(r.s.id, iso)) ?? 0;
                const cut = rec ? lateDeductionFor(r.s, rec, rule) + ac * perDayOf(rateOn(r.s, iso, history), WORKING_DAYS_PER_MONTH) : 0;
                const tip = !rec
                  ? `${weekdayOf(iso)} ${d} ${periodLabel(period)} — not marked`
                  : `${weekdayOf(iso)} ${d} · ${ATT_STATUS_META[rec.status].label}${rec.clockIn ? ` · ${rec.clockIn}→${rec.clockOut ?? '—'}` : ''}${
                      rec.lateMinutes ? ` · ${lateLabel(rec.lateMinutes)}` : ''
                    }${cut > 0 ? ` · −${rupees(cut)}` : ''}`;
                return (
                  <td key={d} className="border-b border-gray-100 px-0 py-1.5 text-center">
                    <button
                      type="button"
                      disabled={!canManage}
                      onClick={(e) => { e.stopPropagation(); onCell(r.s.id, iso); }}
                      title={tip}
                      aria-label={`${fullName(r.s)} on ${iso}`}
                      className={cn(
                        'mx-auto flex h-7 w-7 items-center justify-center rounded-md text-[11px] font-bold transition-colors',
                        m ? m.cell : 'bg-white text-gray-300 ring-1 ring-inset ring-gray-100',
                        canManage && !m && 'hover:ring-gray-400',
                        canManage || 'cursor-default',
                      )}
                    >
                      {m?.short ?? '·'}
                    </button>
                  </td>
                );
              })}
              <td className="border-b border-gray-100 px-3 py-3 text-center text-[12px] tabular-nums text-gray-500">
                {r.lateMin ? lateLabel(r.lateMin).replace('Late by ', '') : '—'}
              </td>
              <td className={cn('border-b border-l border-gray-100 px-3 py-3 text-center text-[12px] font-semibold tabular-nums', r.cuts > 0 ? 'text-rose-600' : 'text-gray-300')}>
                {r.cuts > 0 ? `−${rupees(r.cuts)}` : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The roll's identity cell shows role and pay basis, which is what makes a cut
// figure readable: ½ day means Rs 1,150 to one person and Rs 2,300 to another.
function rollIdentity(s: StaffMember, metaFor: (role: string) => RoleMeta & { key: string }) {
  const basis =
    s.employmentType === 'daily' ? `${rupees(s.dailyRate ?? 0)}/day` : s.employmentType === 'hourly' ? `${rupees(s.hourlyRate)}/hr` : `${rupees(s.monthlySalary)}/mo`;
  return `${metaFor(s.role).label} · ${basis}`;
}

/* ----------------------------- one employee-day ---------------------------- */

function AttendanceDayPanel({
  member,
  date,
  record,
  attendance,
  windows,
  rule,
  actorId,
  onClose,
}: {
  member: StaffMember | null;
  date: string;
  record: AttendanceRecord | null;
  attendance: AttendanceRecord[];
  windows: ShiftWindow[];
  rule: LatenessRule;
  actorId?: string;
  onClose: () => void;
}) {
  const mine = member ? assignedWindows(member, windows) : [];
  const [windowId, setWindowId] = useState(() => record?.windowId ?? (member ? resolveWindow(member, windows, record?.clockIn ?? null)?.id ?? '' : ''));
  const [status, setStatus] = useState<AttendanceStatus>(record?.status ?? 'present');
  const [clockIn, setClockIn] = useState(record?.clockIn ?? '');
  const [clockOut, setClockOut] = useState(record?.clockOut ?? '');
  const [note, setNote] = useState(record?.note ?? '');

  if (!member) return null;

  const win = windows.find((w) => w.id === windowId) ?? null;
  const planned = win ? plannedOf(win) : null;
  const lateMin = clockIn && planned ? minutesLate(clockIn, planned.start) : 0;
  const frac = lateDayCut(lateMin, rule);
  const basis = dayBasisFor(member, planned?.hours ?? STANDARD_DAY_HOURS);
  const cost = frac * basis;
  const hours = clockIn && clockOut ? shiftHours(clockIn, clockOut) : 0;

  const save = () => {
    // Always through stampLateness: a record saved without a resolved window is
    // priced at zero by payroll, silently.
    const draft: AttendanceRecord = {
      id: record?.id ?? `att-${member.id}-${date}`,
      staffId: member.id,
      date,
      clockIn: clockIn || null,
      clockOut: clockOut || null,
      totalHours: hours,
      status,
      note: note.trim() || undefined,
      markedBy: actorId,
      markedAt: Date.now(),
      history: record?.history,
      windowId: win?.id,
      plannedStart: planned?.start,
      plannedEnd: planned?.end,
      lateMinutes: lateMin,
    };
    const stamped = stampLateness(member, draft, windows, rule);
    const prev = attendance.find((a) => a.staffId === member.id && a.date === date);
    setAttendance((list) => {
      const i = list.findIndex((a) => a.staffId === member.id && a.date === date);
      if (i < 0) return [...list, stamped];
      const copy = [...list];
      copy[i] = {
        ...stamped,
        history: [...(prev?.history ?? []), { ts: Date.now(), by: actorId ?? '', from: prev?.status ?? 'new', to: stamped.status, hours: stamped.totalHours }],
      };
      return copy;
    });
    logActivity('Attendance marked', `${fullName(member)} · ${date} · ${ATT_STATUS_META[stamped.status].label}${stamped.lateMinutes ? ` · ${lateLabel(stamped.lateMinutes)}` : ''}`);
    onClose();
  };

  const clear = () => {
    setAttendance((list) => list.filter((a) => !(a.staffId === member.id && a.date === date)));
    logActivity('Attendance cleared', `${fullName(member)} · ${date}`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      cashierHeader
      wide
      title={fullName(member)}
      subtitle={`${weekdayOf(date)} ${Number(date.slice(8))} ${periodLabel(periodOf(date))} · ${member.employmentType}`}
      footer={
        <>
          {record && (
            <Button variant="outline" onClick={clear} className="mr-auto rounded-[7px] text-red-600 hover:bg-red-50 hover:text-red-700">
              <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /> Clear this day
            </Button>
          )}
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={save} className="rounded-[7px] bg-gray-900 px-5 text-white hover:bg-black">Save day</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Shift window</p>
          {mine.length === 0 ? (
            <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500">
              No shift window is assigned to this employee, so lateness cannot be judged. Assign one under Shifts first.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {mine.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setWindowId(w.id)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors',
                    windowId === w.id ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300',
                  )}
                >
                  {w.name} · {minToHhmm(w.startMin)}–{minToHhmm(w.endMin)}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Clock in"><TimePicker value={clockIn || '09:00'} onChange={(v) => setClockIn(v)} /></Field>
          <Field label="Clock out"><TimePicker value={clockOut || '17:00'} onChange={(v) => setClockOut(v)} /></Field>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Status</p>
          <div className="flex flex-wrap gap-1.5">
            {ROLL_STATUSES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatus(st)}
                className={cn(
                  'rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors',
                  status === st ? cn('ring-1 ring-inset', ATT_ROLL[st].cell, 'border-transparent') : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300',
                )}
              >
                {ATT_STATUS_META[st].label}
              </button>
            ))}
          </div>
        </div>

        {/* The consequence, spelled out before the save — a ladder the manager
            only sees on the payslip is a ladder that gets argued about. */}
        <div className="rounded-lg bg-gray-900 px-3.5 py-3 text-xs text-white">
          {planned ? (
            <>
              <p className="font-semibold">
                Planned start {planned.start} · {planned.hours.toFixed(1)} h day · your grace is {rule.graceMin} min
              </p>
              <p className="mt-1 text-gray-300">
                {clockIn
                  ? lateMin > rule.graceMin
                    ? `${lateLabel(lateMin)} → ${dayCutLabel(frac)} of this day = −${rupees(cost)} (day basis ${rupees(basis)})`
                    : `On time — ${lateMin} min is inside the ${rule.graceMin}-minute grace. Nothing cut.`
                  : 'No clock-in, so lateness is not judged for this day.'}
              </p>
            </>
          ) : (
            <p className="text-gray-300">Hours worked: {hours ? `${hours.toFixed(1)} h` : '—'}</p>
          )}
        </div>

        <Field label="Note (optional)">
          <TextInput value={note} onChange={setNote} placeholder="e.g. came in after the delivery van broke down" />
        </Field>
      </div>
    </Modal>
  );
}

/* ------------------------------- leave queue ------------------------------ */

function LeaveQueue({
  staff,
  metaFor,
  leave,
  policy,
  canManage,
}: {
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  leave: LeaveRequest[];
  policy: AttendancePolicy;
  canManage: boolean;
}) {
  const byId = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const ordered = useMemo(
    () => [...leave].sort((a, b) => (a.status === b.status ? (a.from < b.from ? 1 : -1) : a.status === 'pending' ? -1 : b.status === 'pending' ? 1 : 0)),
    [leave],
  );
  const decide = (id: string, status: 'approved' | 'rejected') => {
    const req = leave.find((l) => l.id === id);
    if (!req) return;
    setLeave((prev) => prev.map((l) => (l.id === id ? { ...l, status } : l)));
    const who = byId.get(req.staffId);
    logActivity(
      status === 'approved' ? 'Leave approved' : 'Leave rejected',
      `${who ? fullName(who) : req.staffId} · ${LEAVE_TYPE_META[req.type].label} · ${req.from}→${req.to} · ${req.paid ? 'paid' : 'unpaid'}`,
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {ordered.length === 0 ? (
        <Empty>No leave requests yet. Add one and it appears here for approval.</Empty>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-gray-200 bg-white shadow-sm scrollbar-hide">
          <table data-erp-table="true" className="w-full text-[12px]">
            <thead>
              <tr className="border-b border-white/10 text-[12px] text-white/90 shadow-sm">
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black py-3 pl-16 pr-3 text-left text-[12px] font-normal text-white">Employee</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Type</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Dates</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Days</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Pay effect</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Status</th>
                {canManage && <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Decide</th>}
              </tr>
            </thead>
            <tbody>
              {ordered.map((l) => {
                const s = byId.get(l.staffId);
                const split = paidSplitOfRequest(l, leave, policyForMember(policy, s));
                const meta = LEAVE_STATUS_META[l.status];
                return (
                  <tr key={l.id} className="group border-b border-gray-100 transition-colors hover:bg-gray-50">
                    <td className="py-3 pl-16 pr-3 text-left">
                      <p className="text-[12px] font-semibold text-gray-900">{s ? fullName(s) : 'Removed employee'}</p>
                      {s && <p className="text-[11px] text-gray-400">{metaFor(s.role).label}</p>}
                    </td>
                    <td className="px-3 py-3 text-center text-[12px] font-normal text-gray-700">{LEAVE_TYPE_META[l.type].label}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-center text-[12px] font-normal tabular-nums text-gray-700">
                      {l.from === l.to ? l.from : `${l.from} → ${l.to}`}
                    </td>
                    <td className="px-3 py-3 text-center text-[12px] font-normal tabular-nums text-gray-900">{split.days}</td>
                    <td className="px-3 py-3 text-center text-[12px] font-normal text-gray-700">
                      {l.paid ? (
                        split.unpaid > 0 ? (
                          <span className="text-amber-700">{split.paid} paid · {split.unpaid} unpaid (allowance spent)</span>
                        ) : (
                          <span className="text-emerald-700">Paid — no salary cut</span>
                        )
                      ) : (
                        <span className="text-rose-600">Unpaid — every day is cut</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-center">
                      <Badge className={cn('w-28 justify-center !px-1 !py-1 text-[12px]', meta.badge)}>
                        {meta.label}
                      </Badge>
                    </td>
                    {canManage && (
                      <td className="px-3 py-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {l.status !== 'approved' && (
                            <button type="button" onClick={() => decide(l.id, 'approved')} title="Approve" className="rounded-md p-1.5 text-gray-900 transition-colors hover:bg-emerald-50">
                              <Check2 className="h-[15px] w-[15px]" />
                            </button>
                          )}
                          {l.status !== 'rejected' && (
                            <button type="button" onClick={() => decide(l.id, 'rejected')} title="Reject" className="rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50">
                              <X className="h-[15px] w-[15px]" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ------------------------------- date picker ------------------------------- */

function isoToDate(iso: string): Date | undefined {
  if (!iso) return undefined;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

const dateToISO = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Calendar-backed date field exchanging plain yyyy-mm-dd strings — the same
 *  control the Add Item pop-up uses for Expiry Date, copied rather than imported
 *  because stock-levels.tsx is a screen, not a component library. Procurement
 *  and Wastage each keep their own copy the same way. */
function DateField({
  value,
  onChange,
  placeholder = 'Pick a date',
}: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = isoToDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-[12px] transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-black/10 ${selected ? 'text-gray-900' : 'text-gray-400'}`}
        >
          <span className="tabular-nums">
            {selected ? selected.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : placeholder}
          </span>
          <CalendarDays className="h-4 w-4 shrink-0 text-gray-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="z-[120] w-auto overflow-hidden rounded-3xl border-black bg-black p-0 shadow-2xl" align="end" side="bottom">
        <Calendar
          mode="single"
          className="rounded-3xl border !border-black !bg-black p-4 pr-[calc(1rem+10px)] pl-[calc(1rem+10px)] text-white [--cell-size:--spacing(7)] [&_.rdp-caption_label]:font-normal [&_.rdp-caption_label]:text-white [&_.rdp-day_button]:text-white [&_.rdp-day_button:hover]:!bg-white/10 [&_.rdp-weekday]:text-white/40 [&_thead]:hidden [&_.rdp-weekdays]:!hidden [&_.rdp-month]:gap-2 [&_.rdp-month_grid]:-mt-2 [&_button]:text-white [&_[data-selected-single=true]]:!bg-white [&_[data-selected-single=true]]:!text-black [&_[data-today=true]]:!bg-white/10 [&_[data-today=true]]:!text-white"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => {
            onChange(date ? dateToISO(date) : '');
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function LeaveRequestDialog({
  open,
  onClose,
  staff,
  metaFor,
  policy,
  leave,
  canManage,
}: {
  open: boolean;
  onClose: () => void;
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  policy: AttendancePolicy;
  leave: LeaveRequest[];
  canManage: boolean;
}) {
  // No employee pre-selected: whose leave this is, is the first decision, and
  // defaulting it to whoever happens to be first on the roster invites a request
  // filed against the wrong person.
  const [staffId, setStaffId] = useState('');
  const [type, setType] = useState<LeaveType>('annual');
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  // Deliberately no default: whether leave costs salary is the one thing a
  // manager must decide on purpose, never by scrolling past a pre-ticked box.
  const [paid, setPaid] = useState<'paid' | 'unpaid' | null>(null);
  const [reason, setReason] = useState('');

  const member = staff.find((s) => s.id === staffId) ?? null;
  const draft: LeaveRequest = { id: '__draft', staffId, type, from, to, reason, status: 'pending', paid: paid === 'paid' };
  const split = paid === null || !member ? null : paidSplitOfRequest(draft, leave, policyForMember(policy, member));
  const dayBasis = member ? dayBasisFor(member, STANDARD_DAY_HOURS) : 0;

  const save = () => {
    if (!member || paid === null || split === null) return;
    setLeave((prev) => [...prev, { ...draft, id: `lv-${Date.now()}` }]);
    logActivity('Leave requested', `${fullName(member)} · ${LEAVE_TYPE_META[type].label} · ${paid} · ${split.days}d`);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      cashierHeader
      productSize
      panelClassName="border-black"
      title="Leave request"
      subtitle="Mark it Paid or Unpaid — that choice is what payroll prices."
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={save} disabled={!canManage || !member || paid === null} className="rounded-[7px] bg-gray-900 px-5 text-white hover:bg-black">
            Add to queue
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <FieldLabel className="text-[10px]">Employee <span className="text-red-500">*</span></FieldLabel>
          <Dropdown
            value={member ? `${fullName(member)} · ${metaFor(member.role).label}` : 'Select'}
            triggerClassName="w-full justify-between px-3 text-[12px] font-normal text-gray-900 shadow-none hover:bg-white hover:shadow-none active:scale-100"
            menuClassName="w-full max-h-[296px] overflow-y-auto scrollbar-hide"
          >
            {(close) => (
              <>
                {staff.map((s) => (
                  <MenuOption key={s.id} active={s.id === staffId} onClick={() => { setStaffId(s.id); close(); }}>
                    {fullName(s)} · {metaFor(s.role).label}
                  </MenuOption>
                ))}
              </>
            )}
          </Dropdown>
        </div>

        <div>
          <FieldLabel className="text-[10px]">Leave type <span className="text-red-500">*</span></FieldLabel>
          <div className="grid grid-cols-4 gap-2">
            {(['annual', 'sick', 'emergency', 'unpaid'] as LeaveType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                aria-pressed={type === t}
                className={cn(
                  'flex flex-col items-start gap-0.5 rounded-xl border p-3 text-left transition-all duration-150',
                  type === t ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-900 hover:border-gray-400',
                )}
              >
                <span className="text-[12px] font-normal">{LEAVE_TYPE_META[t].label}</span>
                <span className={cn('text-[12px]', type === t ? 'text-gray-300' : 'text-gray-500')}>
                  {t === 'unpaid' ? 'always costs the day' : 'allowance-capped'}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <FieldLabel className="text-[10px]">From <span className="text-red-500">*</span></FieldLabel>
            <DateField value={from} onChange={setFrom} />
          </div>
          <div>
            <FieldLabel className="text-[10px]">To <span className="text-red-500">*</span></FieldLabel>
            <DateField value={to} onChange={setTo} />
          </div>
        </div>

        <div>
          <FieldLabel className="text-[10px]">Is this leave paid? <span className="text-red-500">*</span></FieldLabel>
          <div className="grid grid-cols-2 gap-2">
            {([['paid', 'Paid leave', 'Salary continues while the allowance lasts'], ['unpaid', 'Unpaid leave', 'Each day is deducted from pay']] as const).map(([k, title, desc]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPaid(k)}
                aria-pressed={paid === k}
                className={cn(
                  'flex flex-col items-start gap-0.5 rounded-xl border p-3 text-left transition-all duration-150',
                  paid === k ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-900 hover:border-gray-400',
                )}
              >
                <span className="text-[12px] font-normal">{title}</span>
                <span className={cn('text-[12px]', paid === k ? 'text-gray-300' : 'text-gray-500')}>{desc}</span>
              </button>
            ))}
          </div>
        </div>

        {type !== 'unpaid' && paid === 'unpaid' && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Marking {LEAVE_TYPE_META[type].label.toLowerCase()} leave unpaid still spends nothing from its allowance — but every one of these{' '}
            {split?.days ?? 0} day(s) costs {rupees(dayBasis)}.
          </p>
        )}

        <div className="rounded-lg bg-black px-3.5 py-3 text-xs text-white">
          {paid === null ? (
            <p className="font-semibold">Choose Paid or Unpaid to see what this costs.</p>
          ) : split === null ? (
            <p>Select an employee first.</p>
          ) : (
            <>
              <p className="font-semibold">
                {split.days} day(s) · {LEAVE_TYPE_META[type].label} · {paid === 'paid' ? 'paid' : 'unpaid'}
              </p>
              <p className="mt-1">
                {paid === 'unpaid'
                  ? `Deducts ${rupees(split.days * dayBasis)} from this employee's pay.`
                  : split.unpaid > 0
                    ? `Allowance covers ${split.paid} day(s); the other ${split.unpaid} deduct ${rupees(split.unpaid * dayBasis)}.`
                    : `Nothing is deducted. ${LEAVE_TYPE_META[type].label} allowance still has days left.`}
              </p>
            </>
          )}
        </div>

        <div>
          <FieldLabel className="text-[10px]">Reason</FieldLabel>
          <InvInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. family wedding" className="h-[76px]" />
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------- the rules ------------------------------- */

/** Percent <-> the fraction the engine stores. The owner types the number; no
 *  preset list, no ¼/½/¾ buttons. */
const pctOf = (frac: number) => Math.round(frac * 10000) / 100;
const fracOf = (v: string) => Math.min(100, Math.max(0, Number(v) || 0)) / 100;

function AttendanceRulesDialog({ open, onClose, staff }: { open: boolean; onClose: () => void; staff: StaffMember[] }) {
  const liveRule = useLatenessRule();
  const livePolicy = useAttendancePolicy();
  const liveOt = useOvertimeRule();
  const [rule, setRule] = useState(liveRule);
  const [policy, setPolicy] = useState(livePolicy);
  const [ot, setOt] = useState(liveOt);
  const [sampleId, setSampleId] = useState('');

  // Re-read the live rules each time the dialog opens, so a dialog left open
  // while someone else edits never saves over their change.
  useEffect(() => {
    if (!open) return;
    setRule(liveRule);
    setPolicy(livePolicy);
    setOt(liveOt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Default the preview to the most expensive day on the roster. The first
  // member is often a seed-data apprentice at Rs 1 a day, and a preview that
  // reads "−Rs 0" for every band teaches the owner to distrust the preview.
  const sample =
    staff.find((s) => s.id === sampleId) ??
    [...staff].sort((a, b) => dayBasisFor(b, STANDARD_DAY_HOURS) - dayBasisFor(a, STANDARD_DAY_HOURS))[0] ??
    null;
  const basis = sample ? dayBasisFor(sample, STANDARD_DAY_HOURS) : 0;
  const money = (frac: number) => (sample ? rupees(basis * frac) : '—');

  const setSlab = (i: number, patch: Partial<LateSlab>) =>
    setRule((r) => ({ ...r, slabs: r.slabs.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const addSlab = () =>
    setRule((r) => ({ ...r, slabs: [...r.slabs, { upToMin: (r.slabs[r.slabs.length - 1]?.upToMin ?? r.graceMin) + 30, dayCut: 0 }] }));
  const removeSlab = (i: number) => setRule((r) => ({ ...r, slabs: r.slabs.filter((_, j) => j !== i) }));

  const save = () => {
    const slabs = [...rule.slabs].sort((a, b) => a.upToMin - b.upToMin);
    setLatenessRule({ graceMin: Math.max(0, Math.round(rule.graceMin) || 0), slabs });
    setAttendancePolicy(policy);
    setOvertimeRule(ot);
    logActivity(
      'Attendance rules changed',
      `grace ${rule.graceMin} min · ${slabs.length} late bands · absence ${pctOf(policy.absence.dayCut)}% · quotas ${QUOTA_LEAVE_TYPES.map((t) => `${t}:${policy.leaveQuota[t]}`).join(',')}`,
    );
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      cashierHeader
      productSize
      panelClassName="border-0"
      title="Attendance & pay rules"
      subtitle="Every number here is yours to type. Nothing is fixed."
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-sm">Cancel</Button>
          <Button onClick={save} className="rounded-sm bg-black px-5 text-white hover:bg-black">Save rules</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1 rounded-lg px-3 py-2">
          <p className="text-xs text-gray-500">Show the money for</p>
          <Dropdown
            triggerClassName="w-full shadow-none hover:shadow-none"
            menuClassName="w-full max-h-[237px] overflow-y-auto scrollbar-hide"
            value={sample ? `${fullName(sample)} · ${rupees(basis)}/day` : 'No staff'}
          >
            {(close) => (
              <>
                {staff.map((s) => (
                  <MenuOption key={s.id} active={s.id === sample?.id} onClick={() => { setSampleId(s.id); close(); }}>
                    {fullName(s)} · {rupees(dayBasisFor(s, STANDARD_DAY_HOURS))}/day
                  </MenuOption>
                ))}
              </>
            )}
          </Dropdown>
        </div>

        {/* ------------------------------ lateness ----------------------------- */}
        <Section
          card
          title="Lateness ladder"
          action={
            <button type="button" onClick={addSlab} className="rounded-lg border border-white/30 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/10">
              <Plus className="mr-1 inline h-3.5 w-3.5" /> Add a band
            </button>
          }
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Grace — up to this many minutes late still costs nothing</span>
              <TextInput type="number" className="w-24" value={String(rule.graceMin)} onChange={(v) => setRule((r) => ({ ...r, graceMin: Math.max(0, Math.round(Number(v) || 0)) }))} />
            </div>

            {rule.slabs.map((s, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
                <span className="min-w-[7.5rem] text-xs font-semibold text-gray-500">{slabRangeLabel(rule, i)}</span>
                <label className="flex items-center gap-1.5 text-xs text-gray-500">
                  up to
                  <TextInput type="number" className="w-20" value={String(s.upToMin)} onChange={(v) => setSlab(i, { upToMin: Math.max(1, Math.round(Number(v) || 0)) })} />
                  min
                </label>
                <label className="flex items-center gap-1.5 text-xs text-gray-500">
                  cut
                  <TextInput type="number" className="w-24" value={String(pctOf(s.dayCut))} onChange={(v) => setSlab(i, { dayCut: fracOf(v) })} />
                  % of a day
                </label>
                <button type="button" onClick={() => removeSlab(i)} title="Remove this band" aria-label="Remove this band" className="ml-auto flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50">
                  <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                </button>
              </div>
            ))}
          </div>
        </Section>

        {/* ------------------------------ absence ----------------------------- */}
        <Section title="Absence" card>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Each unpaid absence cuts</span>
              <TextInput type="number" className="w-24" value={String(pctOf(policy.absence.dayCut))} onChange={(v) => setPolicy((p) => ({ ...p, absence: { ...p.absence, dayCut: fracOf(v) } }))} />
              <span className="text-xs text-gray-500">% of a day</span>
              <span className="ml-auto whitespace-nowrap text-sm font-semibold text-rose-600">−{money(policy.absence.dayCut)}</span>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Forgive the first unpaid absence of every month</span>
              <Toggle checked={policy.absence.forgiveFirst} onChange={(v) => setPolicy((p) => ({ ...p, absence: { ...p.absence, forgiveFirst: v } }))} />
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">From the</span>
              <TextInput type="number" className="w-20" value={String(policy.absence.escalateFrom)} onChange={(v) => setPolicy((p) => ({ ...p, absence: { ...p.absence, escalateFrom: Math.max(0, Math.round(Number(v) || 0)) } }))} />
              <span className="text-sm text-gray-700">absence in a month, cut</span>
              <TextInput type="number" className="w-24" value={String(pctOf(policy.absence.escalateCut))} onChange={(v) => setPolicy((p) => ({ ...p, absence: { ...p.absence, escalateCut: fracOf(v) } }))} />
              <span className="text-xs text-gray-500">%</span>
              <span className="ml-auto whitespace-nowrap text-[11px] text-gray-400">(0 in the first box switches escalation off)</span>
            </div>
          </div>
        </Section>

        {/* ------------------------------- leave ------------------------------ */}
        <Section title="Leave allowances — days per employee per calendar year" card>
          <div className="flex flex-col gap-2">
            {QUOTA_LEAVE_TYPES.map((t) => (
              <label key={t} className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
                <span className="text-sm text-gray-700">{LEAVE_TYPE_META[t].label}</span>
                <TextInput type="number" className="ml-auto w-24" value={String(policy.leaveQuota[t])} onChange={(v) => setPolicy((p) => ({ ...p, leaveQuota: { ...p.leaveQuota, [t]: Math.max(0, Math.round(Number(v) || 0)) } as AttendancePolicy['leaveQuota'] }))} />
              </label>
            ))}
          </div>
        </Section>

        {/* ------------------------------ overtime ---------------------------- */}
        <Section title="Overtime" card>
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">After how many hours in a day</span>
              <TextInput type="number" className="ml-auto w-20" value={String(ot.dailyThresholdHours)} onChange={(v) => setOt((o) => ({ ...o, dailyThresholdHours: Math.max(0, Number(v) || 0) }))} />
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Ordinary-day multiplier</span>
              <TextInput type="number" className="ml-auto w-20" value={String(ot.multiplier)} onChange={(v) => setOt((o) => ({ ...o, multiplier: Math.max(0, Number(v) || 0) }))} />
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Rested-off-day multiplier</span>
              <TextInput type="number" className="ml-auto w-20" value={String(ot.restDayMultiplier)} onChange={(v) => setOt((o) => ({ ...o, restDayMultiplier: Math.max(0, Number(v) || 0) }))} />
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Public-holiday multiplier</span>
              <TextInput type="number" className="ml-auto w-20" value={String(ot.publicHolidayMultiplier)} onChange={(v) => setOt((o) => ({ ...o, publicHolidayMultiplier: Math.max(0, Number(v) || 0) }))} />
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Round each day down to</span>
              <TextInput type="number" className="ml-auto w-20" value={String(ot.roundingMin)} onChange={(v) => setOt((o) => ({ ...o, roundingMin: Math.max(0, Math.round(Number(v) || 0)) }))} />
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Max OT per day</span>
              <TextInput type="number" className="ml-auto w-20" value={String(ot.maxOtPerDayHours)} onChange={(v) => setOt((o) => ({ ...o, maxOtPerDayHours: Math.max(0, Number(v) || 0) }))} />
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Max OT per period</span>
              <TextInput type="number" className="ml-auto w-20" value={String(ot.maxOtPerMonthHours)} onChange={(v) => setOt((o) => ({ ...o, maxOtPerMonthHours: Math.max(0, Number(v) || 0) }))} />
            </label>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 px-3 py-2">
              <span className="text-sm text-gray-700">Unapproved overtime is not paid</span>
              <Toggle checked={ot.requireApproval} onChange={(v) => setOt((o) => ({ ...o, requireApproval: v }))} />
            </div>
          </div>
        </Section>
      </div>
    </Modal>
  );
}

/* ============================ TAB: PAYROLL ============================ */

/** Column widths are JS constants because the table is `table-fixed`: under auto
 *  layout a `min-w` is only a floor, so this is the only place a column's real
 *  width can live. Same reason `MusterRoll` keeps its four here. */
const PAY_EMP_COL_W = 192;
const PAY_TYPE_COL_W = 96;
const PAY_TIME_COL_W = 128;
const PAY_MONEY_COL_W = 116;
const PAY_NET_COL_W = 132;
const PAY_STATE_COL_W = 104;

/** Ties a finalized run to the single expense line it posts, so re-finalizing
 *  replaces that amount instead of stacking a second salary charge in the P&L. */
const payrollExpenseDesc = (label: string) => `${PAYROLL_EXPENSE_PREFIX}${label}`;

/** One row of the run table, in the shape both the live engine and a frozen
 *  `PayrollRun` can produce. No figure is computed here. */
interface PayRow {
  staffId: string;
  name: string;
  role: string;
  payType: EmploymentType;
  time: string;
  base: number;
  ot: number;
  adj: number;
  ded: number;
  net: number;
  paid: boolean;
}

function PayrollTab({
  staff,
  metaFor,
  onOpen,
}: {
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  onOpen: (staffId: string, period: string) => void;
}) {
  const attendance = useAttendance();
  const leave = useLeave();
  const adjustments = useAdjustments();
  const rule = useLatenessRule();
  const policy = useAttendancePolicy();
  const runs = usePayrollRuns();
  const ledger = usePaidLedger();
  const customRoles = useCustomRoles();
  const expenses = useExpenses();
  const canManage = useCan('Manage Staff');

  const [period, setPeriod] = useState(todayISO().slice(0, 7));
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | string>('all');
  const [confirmFinalize, setConfirmFinalize] = useState(false);

  const scope = useMemo(() => monthScope(period), [period]);
  // An open period prices live off the engine every render; a finalized one
  // prints the snapshot taken when it was locked, so a later rules edit cannot
  // silently rewrite a month people were already paid for.
  const run = runs[scope.key];
  const roleChoices = [...ROLE_ORDER, ...customRoles.map((c) => c.key)];

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return staff.filter((s) => {
      if (roleFilter !== 'all' && s.role !== roleFilter) return false;
      if (q && !`${fullName(s)} ${metaFor(s.role).label}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [staff, query, roleFilter, metaFor]);

  const live = useMemo(
    () => shown.map((s) => ({ s, line: payrollForScope(s, attendance, adjustments, leave, scope, rule, policy) })),
    [shown, attendance, adjustments, leave, scope, rule, policy],
  );

  const rows: PayRow[] = run
    ? run.lines
        .filter((l) => shown.some((s) => s.id === l.staffId))
        .map((l) => ({
          staffId: l.staffId, name: l.name, role: l.role, payType: l.payType, time: l.daysOrHours,
          base: l.basePay, ot: l.overtimePay, adj: l.adjustments, ded: l.deductions, net: l.netPay, paid: l.paid,
        }))
    : live.map(({ s, line }) => ({
        staffId: s.id,
        name: fullName(s),
        role: metaFor(s.role).label,
        payType: line.employmentType,
        time: line.employmentType === 'salaried'
          ? `${WORKING_DAYS_PER_MONTH - line.unpaidAbsentDays}/${WORKING_DAYS_PER_MONTH} days`
          : `${line.regularHours.toFixed(1)} h`,
        base: line.regularPay,
        ot: line.overtimePay,
        adj: line.adjustmentsNet,
        ded: line.absentDeduction + line.lateDeduction,
        net: line.net,
        paid: !!ledger[paidKey(scope.key, s.id)],
      }));

  const sum = rows.reduce(
    (t, r) => ({
      base: t.base + r.base,
      ot: t.ot + r.ot,
      adj: t.adj + r.adj,
      ded: t.ded + r.ded,
      net: t.net + r.net,
    }),
    { base: 0, ot: 0, adj: 0, ded: 0, net: 0 },
  );

  const posted = expenses.find((e) => e.category === 'Payroll' && e.description === payrollExpenseDesc(scope.label));

  const finalize = () => {
    const netTotal = Math.round(rows.reduce((n, r) => n + r.net, 0));
    const nextRun: PayrollRun = {
      key: scope.key,
      label: scope.label,
      finalizedAt: Date.now(),
      finalizedBy: actorName(),
      lines: rows.map((r) => ({
        staffId: r.staffId,
        name: r.name,
        role: r.role,
        payType: r.payType,
        daysOrHours: r.time,
        basePay: r.base,
        overtimePay: r.ot,
        deductions: r.ded,
        adjustments: r.adj,
        netPay: r.net,
        paid: true,
      })),
    };
    setPayrollRuns((prev) => ({ ...prev, [scope.key]: nextRun }));
    setPaidLedger((prev) => {
      const next = { ...prev };
      nextRun.lines.forEach((l) => { next[paidKey(scope.key, l.staffId)] = true; });
      return next;
    });
    // Salary becomes one expense line, not a hand-typed guess.
    const desc = payrollExpenseDesc(scope.label);
    const existing = expenses.find((e) => e.category === 'Payroll' && e.description === desc);
    if (existing) saveExpense({ ...existing, amount: netTotal });
    else
      saveExpense({
        date: scope.to,
        category: 'Payroll',
        description: desc,
        amount: netTotal,
        paymentMethod: 'Bank Transfer',
        approvedBy: actorName(),
        vendor: 'Staff payroll',
        status: 'Paid',
      });
    logActivity('Payroll finalized', `${scope.label} · ${nextRun.lines.length} staff · ${rupees(netTotal)}`);
    setConfirmFinalize(false);
  };

  const reopen = () => {
    setPayrollRuns((prev) => {
      const next = { ...prev };
      delete next[scope.key];
      return next;
    });
    // Voiding the run must void its posted expense too, or the P&L keeps paying
    // a salary that is back on the table as an open figure.
    if (posted) deleteExpense(posted.id);
    logActivity('Payroll reopened', scope.label);
  };

  // The banner's Export writes the rows this table shows, and only while the month
  // is open — the rule that used to hide the in-screen button.
  useEffect(() => {
    if (run) return;
    return registerExportProvider('payroll', () => ({
      filename: `payroll-${scope.key}`,
      ...payrollCSV(live.map(({ s, line }) => ({ member: s, line, paid: !!ledger[paidKey(scope.key, s.id)] }))),
    }));
  }, [run, scope, live, ledger]);

  // Finalize / Re-open live in the page banner now, so this tab publishes which of
  // the pair the month on screen actually offers and answers the banner's click.
  useEffect(() => {
    setPayrollActions({ finalize: !run && canManage, reopen: !!run && canManage });
    return () => setPayrollActions(null);
  }, [run, canManage]);

  useEffect(() => {
    const onFinalize = () => setConfirmFinalize(true);
    const onReopen = () => reopen();
    window.addEventListener('pos:payroll-finalize', onFinalize);
    window.addEventListener('pos:payroll-reopen', onReopen);
    return () => {
      window.removeEventListener('pos:payroll-finalize', onFinalize);
      window.removeEventListener('pos:payroll-reopen', onReopen);
    };
  }, [run, canManage, scope, posted]);

  const kpis = [
    { label: 'Net Payable', value: rupees(sum.net), sub: `${rows.length} staff · ${run ? 'finalized' : 'live figures'}` },
    { label: 'Base Pay', value: rupees(sum.base), sub: run ? 'as locked' : 'salary or hours × rate' },
    { label: 'Overtime Pay', value: rupees(sum.ot), sub: run ? 'as locked' : 'at your rule multipliers' },
    { label: 'Deductions', value: `−${rupees(sum.ded)}`, sub: 'absent + late, from the engine' },
  ];

  const minWidth =
    PAY_EMP_COL_W + PAY_TYPE_COL_W + PAY_TIME_COL_W + PAY_MONEY_COL_W * 4 + PAY_NET_COL_W + PAY_STATE_COL_W;

  return (
    <Screen>
      <div className="flex h-full min-h-0 flex-col gap-4">
        <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
          {kpis.map((c) => (
            <div key={c.label} className="flex flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-bold text-gray-900">{c.label}</p>
              <p className="mt-3 text-xl font-bold text-gray-900 tabular-nums">{c.value}</p>
              <p className="mt-2 text-xs text-gray-500">{c.sub}</p>
            </div>
          ))}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <div className="flex items-center gap-1 rounded-lg bg-black px-1.5 py-1.5">
            <button type="button" onClick={() => setPeriod((p) => stepPeriod(p, -1))} aria-label="Previous month" className="rounded-md bg-white p-1.5 text-gray-900 transition-colors hover:bg-gray-200">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[9.5rem] text-center text-sm font-bold text-white">{periodLabel(period)}</span>
            <button type="button" onClick={() => setPeriod((p) => stepPeriod(p, 1))} aria-label="Next month" className="rounded-md bg-white p-1.5 text-gray-900 transition-colors hover:bg-gray-200">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search staff…"
              className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
            />
          </div>

          <SubtabFilters>
<Dropdown value={roleFilter === 'all' ? 'All Roles' : metaFor(roleFilter).label}>
            {(close) => (
              <>
                <MenuOption active={roleFilter === 'all'} onClick={() => { setRoleFilter('all'); close(); }}>All Roles</MenuOption>
                {roleChoices.map((r) => (
                  <MenuOption key={r} active={roleFilter === r} onClick={() => { setRoleFilter(r); close(); }}>{metaFor(r).label}</MenuOption>
                ))}
              </>
            )}
          </Dropdown>
</SubtabFilters>
        </div>

        {run && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-xs text-gray-600 shadow-sm">
            <Lock className="h-3.5 w-3.5 text-gray-900" />
            <span className="font-semibold text-gray-900">Finalized {new Date(run.finalizedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} by {run.finalizedBy}</span>
            <span>· these {run.lines.length} lines are locked, later attendance or rule edits do not move them</span>
            {posted && <span>· posted to Expenses as {rupees(posted.amount)}</span>}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-gray-200 bg-white shadow-sm scrollbar-hide">
          <table data-erp-table="true" className={`w-full border-separate border-spacing-0 text-sm${rows.length === 0 ? ' h-full' : ''}`} style={{ tableLayout: 'fixed', minWidth }}>
            <colgroup>
              <col style={{ width: PAY_EMP_COL_W }} />
              <col style={{ width: PAY_TYPE_COL_W }} />
              <col style={{ width: PAY_TIME_COL_W }} />
              <col style={{ width: PAY_MONEY_COL_W }} />
              <col style={{ width: PAY_MONEY_COL_W }} />
              <col style={{ width: PAY_MONEY_COL_W }} />
              <col style={{ width: PAY_MONEY_COL_W }} />
              <col style={{ width: PAY_NET_COL_W }} />
              <col style={{ width: PAY_STATE_COL_W }} />
            </colgroup>
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="sticky left-0 top-0 z-20 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-8 py-3 text-center text-[12px] font-normal text-white">Employee</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Type</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Days / Hours</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Base</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Overtime</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Adjustments</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Deductions</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">Net Pay</th>
                <th className="sticky top-0 z-10 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-3 py-3 text-center text-[12px] font-normal">State</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="Nobody on the roster matches these filters." />
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.staffId} className="group cursor-pointer hover:bg-gray-50" onClick={() => onOpen(r.staffId, period)}>
                  <td className="sticky left-0 z-10 bg-inherit pl-16 pr-10 py-1.5 text-left align-middle">
                    {/* One fixed-width block, centred — so every row's name
                        starts at the same x. `w-fit` centred each row on its own
                        width, which left the names starting at a different spot
                        per row and read as centred text. The lines stay
                        left-aligned inside the block; the `<th>` and the
                        colgroup are untouched. */}
                    <div className="mx-auto w-[80%]">
                      <p className="truncate text-[12px] font-normal text-gray-900">{r.name}</p>
                      <p className="truncate text-[11px] leading-tight text-gray-400">{r.role}</p>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] text-gray-600">{PAY_TYPE_LABEL[r.payType]}</td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] tabular-nums text-gray-600">{r.time}</td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] tabular-nums text-gray-700">{rupees(r.base)}</td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] tabular-nums text-gray-700">{r.ot > 0 ? rupees(r.ot) : '—'}</td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] tabular-nums text-gray-700">{r.adj === 0 ? '—' : rupees(r.adj)}</td>
                  <td className="px-3 py-3 text-center align-middle text-[12px] tabular-nums text-rose-600">{r.ded > 0 ? `−${rupees(r.ded)}` : '—'}</td>
                  <td className="px-3 py-3 text-center align-middle text-[13px] font-semibold tabular-nums text-gray-900">{rupees(r.net)}</td>
                  <td className="px-3 py-3 text-center align-middle">
                    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold ${r.paid ? 'bg-emerald-700 text-white' : 'bg-white text-gray-900 ring-1 ring-gray-200'}`}>
                      {r.paid ? 'Paid' : 'Pending'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={confirmFinalize}
        onClose={() => setConfirmFinalize(false)}
        title={`Finalize ${scope.label}?`}
        subtitle="The figures freeze, everyone is marked paid, and one expense line posts."
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmFinalize(false)} className="rounded-sm">Cancel</Button>
            <Button onClick={finalize} className="rounded-sm bg-black text-white hover:bg-black">Finalize run</Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 text-sm text-gray-700">
          <p>{rows.length} staff · net payable <span className="font-semibold tabular-nums">{rupees(sum.net)}</span>.</p>
          <p className="text-xs text-gray-500">
            Re-opening the month later brings the live figures back and removes the posted expense.
          </p>
        </div>
      </Modal>
    </Screen>
  );
}

/** The roster grid is `table-fixed`, so these are the only widths that bind —
 *  same reason `MusterRoll` and the payroll table keep theirs as JS constants.
 *  The seven day columns take whatever the employee column leaves. */
const ROSTER_EMP_COL_W = 208;
const ROSTER_DAY_COL_W = 96;

function ScheduleTab({ staff, metaFor }: { staff: StaffMember[]; metaFor: (role: string) => RoleMeta & { key: string } }) {
  const shifts = useShifts();
  const templates = useShiftTemplates();
  const prevWeek = usePreviousWeekShifts();
  const canManage = useCan('Manage Schedule');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Shift | null>(null);
  // When adding from a specific cell, pre-fill the employee + day.
  const [prefill, setPrefill] = useState<{ staffId: string; day: string } | null>(null);
  const [denied, setDenied] = useState(false);
  // Template management dialog.
  const [tplOpen, setTplOpen] = useState(false);
  const [tplEditing, setTplEditing] = useState<ShiftTemplate | null>(null);
  // Copy-previous-week confirmation.
  const [copyOpen, setCopyOpen] = useState(false);
  const rosterStaff = staff.filter((s) => s.status !== 'inactive');

  const openAdd = (pf?: { staffId: string; day: string }) => {
    if (!canManage) { setDenied(true); return; }
    setEditing(null);
    setPrefill(pf ?? null);
    setDialogOpen(true);
  };
  const openEdit = (sh: Shift) => {
    if (!canManage) { setDenied(true); return; }
    setEditing(sh);
    setPrefill(null);
    setDialogOpen(true);
  };

  useEffect(() => {
    const handler = () => openAdd();
    window.addEventListener('pos:add-shift', handler);
    return () => window.removeEventListener('pos:add-shift', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManage]);

  const staffById = new Map(staff.map((s) => [s.id, s]));
  const cellShifts = (staffId: string, day: string) =>
    shifts
      .filter((sh) => sh.staffId === staffId && sh.day === day)
      .sort((a, b) => a.start.localeCompare(b.start));

  const activeIds = new Set(rosterStaff.map((s) => s.id));
  const coverage = coverageByDay(shifts, activeIds, WEEK_DAYS);

  const saveShift = (sh: Shift) => {
    const isEdit = shifts.some((x) => x.id === sh.id);
    setShifts((prev) => (isEdit ? prev.map((x) => (x.id === sh.id ? sh : x)) : [...prev, sh]));
    const member = staffById.get(sh.staffId);
    logActivity(isEdit ? 'Edited shift' : 'Added shift', `${member ? fullName(member) : sh.staffId} · ${sh.day} ${sh.start}–${sh.end}${sh.isOvertime ? ' (OT)' : ''}`);
    setDialogOpen(false);
  };
  const deleteShift = (id: string) => {
    const sh = shifts.find((x) => x.id === id);
    setShifts((prev) => prev.filter((x) => x.id !== id));
    if (sh) {
      const member = staffById.get(sh.staffId);
      logActivity('Removed shift', `${member ? fullName(member) : sh.staffId} · ${sh.day} ${sh.start}–${sh.end}`);
    }
    setDialogOpen(false);
  };

  // ---- Template handlers ----
  const openAddTemplate = () => { setTplEditing(null); setTplOpen(true); };
  const openEditTemplate = (t: ShiftTemplate) => { setTplEditing(t); setTplOpen(true); };
  const saveTemplate = (t: ShiftTemplate) => {
    const isEdit = templates.some((x) => x.id === t.id);
    setShiftTemplates((prev) => (isEdit ? prev.map((x) => (x.id === t.id ? t : x)) : [...prev, t]));
    logActivity(isEdit ? 'Edited shift template' : 'Created shift template', `${t.name} · ${t.startTime}–${t.endTime}`);
    setTplOpen(false);
  };
  const deleteTemplate = (id: string) => {
    const t = templates.find((x) => x.id === id);
    // Keep any shifts stamped from this template, just unlink them (they become
    // custom shifts) so the roster is never silently emptied.
    setShifts((prev) => prev.map((s) => (s.templateId === id ? { ...s, templateId: undefined } : s)));
    setShiftTemplates((prev) => prev.filter((x) => x.id !== id));
    if (t) logActivity('Deleted shift template', t.name);
    setTplOpen(false);
  };

  // ---- Copy previous week ----
  // Duplicate last week's roster into the current week, adding only shifts that
  // don't overlap an existing one for the same employee/day (safe merge).
  const copyPreview = prevWeek.filter(
    (p) => activeIds.has(p.staffId) && conflictingShifts(p.staffId, p.day, p.start, p.end, shifts).length === 0,
  );
  const doCopyPreviousWeek = () => {
    if (copyPreview.length === 0) { setCopyOpen(false); return; }
    const stamped: Shift[] = copyPreview.map((p, i) => ({
      ...p,
      id: `sh-cp-${Date.now()}-${i}`,
    }));
    setShifts((prev) => [...prev, ...stamped]);
    logActivity('Copied previous week', `${stamped.length} shift${stamped.length === 1 ? '' : 's'} added to the roster`);
    setCopyOpen(false);
  };

  return (
    <Screen
      header={
        <>
          <p className="max-w-md text-sm text-gray-500">
            The week grid — who works which day and at what hours. Click a shift to change it, or use
            the plus in a cell to add one.
          </p>
          <button
            type="button"
            onClick={() => (canManage ? setCopyOpen(true) : setDenied(true))}
            className="flex shrink-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 shadow-sm transition-all duration-150 hover:border-gray-300 hover:bg-gray-50 active:scale-[0.97]"
          >
            <Copy className="h-3.5 w-3.5" /> Copy last week
          </button>
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        {!canManage && (
          <div className="mb-3 shrink-0">
            <PermissionNote perm="Manage Schedule" />
          </div>
        )}

        <div className="shrink-0">
          <TemplateManager
            templates={templates}
            canManage={canManage}
            onAdd={openAddTemplate}
            onEdit={openEditTemplate}
          />
        </div>

        {rosterStaff.length === 0 ? (
          <Empty>Nothing to roster yet — every employee is inactive.</Empty>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-gray-200 bg-white shadow-sm scrollbar-hide">
            <table data-erp-table="true"
              className="w-full table-fixed border-separate border-spacing-0 text-[12px]"
              style={{ minWidth: ROSTER_EMP_COL_W + WEEK_DAYS.length * ROSTER_DAY_COL_W }}
            >
              <colgroup>
                <col style={{ width: ROSTER_EMP_COL_W }} />
                {WEEK_DAYS.map((d) => (
                  <col key={d} style={{ width: ROSTER_DAY_COL_W }} />
                ))}
              </colgroup>
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="sticky left-0 top-0 z-20 whitespace-nowrap bg-gradient-to-b from-neutral-900 to-black px-8 py-3 text-center text-[12px] font-normal text-white">
                    Employee
                  </th>
                  {WEEK_DAYS.map((d) => (
                    <th
                      key={d}
                      className={cn(
                        'sticky top-0 z-10 bg-gradient-to-b from-neutral-900 to-black px-0 py-3 text-center text-[12px] font-normal',
                        ['Sat', 'Sun'].includes(d) ? 'text-white/40' : 'text-white/90',
                      )}
                    >
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rosterStaff.map((s) => (
                  <tr key={s.id} className="group border-b border-gray-100 transition-colors hover:bg-gray-50">
                    <td className="sticky left-0 z-10 bg-inherit py-1.5 pl-8 pr-4 text-left">
                      <p className="truncate text-[12px] font-normal text-gray-900">{fullName(s)}</p>
                      <p className="truncate text-[11px] leading-tight text-gray-400">{metaFor(s.role).label}</p>
                    </td>
                    {WEEK_DAYS.map((d) => {
                      const mine = cellShifts(s.id, d);
                      return (
                        <td key={d} className="border-b border-gray-100 px-1 py-1 align-top">
                          <div className="flex flex-col gap-1">
                            {mine.map((sh) => {
                              const tag = shiftTagMetaOf(sh, templates);
                              const clash = conflictingShifts(sh.staffId, sh.day, sh.start, sh.end, shifts.filter((x) => x.id !== sh.id));
                              return (
                                <button
                                  key={sh.id}
                                  type="button"
                                  onClick={() => openEdit(sh)}
                                  title={
                                    `${sh.start}–${sh.end}` +
                                    (sh.breakMins ? ` · ${sh.breakMins} min break` : '') +
                                    (sh.isOvertime ? ' · overtime' : '') +
                                    (sh.active === false ? ' · paused' : '') +
                                    (clash.length ? ` · overlaps ${clash[0].start}–${clash[0].end}` : '')
                                  }
                                  className={cn(
                                    'rounded-md px-1.5 py-1 text-[11px] font-semibold tabular-nums transition-colors',
                                    tag ? tag.badge : 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-200',
                                    sh.active === false && 'opacity-40',
                                    clash.length && 'ring-1 ring-inset ring-red-400',
                                  )}
                                >
                                  {sh.label ? `${sh.label} ` : ''}
                                  {sh.start}–{sh.end}
                                  {sh.isOvertime ? ' OT' : ''}
                                </button>
                              );
                            })}
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => openAdd({ staffId: s.id, day: d })}
                                aria-label={`Add shift for ${fullName(s)} on ${d}`}
                                title="Schedule a shift"
                                className="self-start rounded-md border border-dashed border-gray-200 px-1.5 py-1 text-gray-300 opacity-0 transition-all hover:border-gray-400 hover:text-gray-600 focus-visible:opacity-100 group-hover:opacity-100"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200 bg-gray-50">
                  <td className="sticky left-0 z-10 bg-gray-50 px-8 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-gray-500">
                    On the roster
                  </td>
                  {WEEK_DAYS.map((d) => (
                    <td key={d} className="px-1 py-2 text-center text-[11px] font-bold tabular-nums text-gray-700">
                      {coverage[d]}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      <ShiftDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        staff={rosterStaff}
        metaFor={metaFor}
        editing={editing}
        prefill={prefill}
        shifts={shifts}
        onSave={saveShift}
        onDelete={deleteShift}
      />
      <TemplateDialog
        open={tplOpen}
        onClose={() => setTplOpen(false)}
        editing={tplEditing}
        templates={templates}
        onSave={saveTemplate}
        onDelete={deleteTemplate}
      />
      <Modal
        open={copyOpen}
        onClose={() => setCopyOpen(false)}
        title="Copy last week's roster?"
        subtitle={`${copyPreview.length} of ${prevWeek.length} shifts from last week fit this week.`}
        footer={
          <>
            <Button variant="outline" onClick={() => setCopyOpen(false)} className="rounded-[7px]">Cancel</Button>
            <Button onClick={doCopyPreviousWeek} className="rounded-[7px] bg-black text-white hover:bg-black/90">
              Copy {copyPreview.length} shift{copyPreview.length === 1 ? '' : 's'}
            </Button>
          </>
        }
      >
        <p className="py-2 text-sm text-gray-600">
          Anything that would overlap a shift already on this week is skipped, so nothing you have
          since added gets doubled.
        </p>
      </Modal>
      <Modal
        open={denied}
        onClose={() => setDenied(false)}
        title="Permission required"
        subtitle="Your role can't manage the schedule."
        footer={<Button onClick={() => setDenied(false)} className="rounded-[7px] bg-black text-white hover:bg-black/90">Got it</Button>}
      >
        <div className="flex items-start gap-3 py-2 text-sm text-gray-600">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-gray-400" />
          <p>Adding or editing shifts needs the <strong className="font-semibold text-gray-900">Manage Schedule</strong> permission.</p>
        </div>
      </Modal>
    </Screen>
  );
}

// One shift-band choice. The selected tile mirrors whatever times are currently
// set, so an edited Morning/Evening/Night shows the real range, not the preset.
function BandTile({
  band,
  active,
  start,
  end,
  onPick,
}: {
  band: ShiftBand;
  active: boolean;
  start: string;
  end: string;
  onPick: (key: ShiftBandKey) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(band.key)}
      aria-pressed={active}
      className={cn(
        'flex flex-col items-start gap-0.5 rounded-sm border px-3 py-2.5 text-left transition-colors',
        active ? 'border-black bg-black text-white' : 'border-gray-300 bg-white text-black hover:bg-gray-50',
      )}
    >
      <span className="text-[13px] font-semibold leading-none">{band.label}</span>
      <span className={cn('text-[11px] tabular-nums', active ? 'text-white/70' : 'text-gray-400')}>
        {active && start && end ? `${start} – ${end}` : band.hint}
      </span>
    </button>
  );
}

function ShiftDialog({
  open,
  onClose,
  staff,
  metaFor,
  editing,
  prefill,
  shifts,
  onSave,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  editing: Shift | null;
  prefill: { staffId: string; day: string } | null;
  shifts: Shift[];
  onSave: (sh: Shift) => void;
  onDelete: (id: string) => void;
}) {
  const [staffId, setStaffId] = useState('');
  const [day, setDay] = useState('Mon');
  const [band, setBand] = useState<ShiftBandKey>('morning');
  const [start, setStart] = useState('06:00');
  const [end, setEnd] = useState('14:00');
  const [breakMins, setBreakMins] = useState('');
  const [notes, setNotes] = useState('');
  const [override, setOverride] = useState(false);
  const [isActive, setIsActive] = useState(true);
  // Restaurant shift details: a human-facing name, the service area it covers,
  // a color tag for calendar readability, and whether it repeats every week.
  const [label, setLabel] = useState('');
  const [section, setSection] = useState('foh');
  const [color, setColor] = useState('slate');
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  // Each fixed band carries its own active/paused switch. The switch under the
  // currently picked band is the one that decides whether the saved shift is
  // active, so the two stay in sync.
  const [bandActive, setBandActive] = useState<Record<string, boolean>>({
  morning: true,
  evening: true,
  night: true,
  custom: true,
  });
  const [dayOpen, setDayOpen] = useState(false);

  useEffect(() => {
    if (open) {
      const initialBand = editing ? (editing.shiftType ?? bandForTimes(editing.start, editing.end)) : 'morning';
      // The staff picker is gone from the form: the member comes from the cell
      // that opened the dialog (or the shift being edited), falling back to the
      // first person on the roster.
      setStaffId(editing?.staffId ?? prefill?.staffId ?? staff[0]?.id ?? '');
      const initialActive = editing ? editing.active !== false : true;
      setIsActive(initialActive);
      // Only the band being edited starts from the saved state; the others
      // default to active.
      setBandActive({
        morning: true,
        evening: true,
        night: true,
        [initialBand]: initialActive,
      });
      setDay(editing?.day ?? prefill?.day ?? 'Mon');
      setBand(initialBand);
      setStart(editing?.start ?? SHIFT_BAND_MAP.morning.start);
      setEnd(editing?.end ?? SHIFT_BAND_MAP.morning.end);
      setBreakMins(editing?.breakMins != null ? String(editing.breakMins) : '');
      setNotes(editing?.notes ?? '');
      setLabel(editing?.label ?? '');
      setSection(editing?.section ?? 'foh');
      setColor(editing?.color ?? 'slate');
      setRepeatWeekly(editing?.repeatWeekly ?? false);
      setOverride(false);
      setDayOpen(false);
    }
  }, [open, editing]);

  // Picking a fixed band stamps its times (still fully editable afterwards);
  // picking Custom clears them so any time range can be entered by hand.
  const pickBand = (key: ShiftBandKey) => {
    setBand(key);
    const b = SHIFT_BAND_MAP[key];
    if (key === 'custom') return;
    // Picking a band adopts that band's own active/paused switch.
    setIsActive(bandActive[key] ?? true);
    setStart(b.start);
    setEnd(b.end);
  };
  // Flip one band's switch. Toggling the picked band also flips the shift state.
  const toggleBand = (key: ShiftBandKey, value: boolean) => {
    setBandActive((prev) => ({ ...prev, [key]: value }));
    if (band === key) setIsActive(value);
  };
  // Every band keeps its own editable times — manual edits stay on the picked
  // band instead of being demoted to Custom. Only Custom still snaps to a
  // matching fixed band when the entered range happens to line up exactly.
  const editStart = (v: string) => { setStart(v); if (band === 'custom') setBand(bandForTimes(v, end)); };
  const editEnd = (v: string) => { setEnd(v); if (band === 'custom') setBand(bandForTimes(start, v)); };

  const selected = staff.find((s) => s.id === staffId);

  // Live duration, overnight-aware, minus the unpaid break.
  const breakVal = Math.max(0, Number.parseInt(breakMins || '0', 10) || 0);
  const grossHours = shiftHours(start, end);
  const paidHours = Math.max(0, grossHours - breakVal / 60);
  const overnight = end <= start;

  // Real-time schedule validation: overlap conflicts against the shared shift
  // list (excluding the shift being edited) and availability against the
  // member's declared working days.
  const conflicts = staffId ? conflictingShifts(staffId, day, start, end, shifts, editing?.id) : [];
  const unavailable = !!selected && selected.daysAvailable.length > 0 && !selected.daysAvailable.includes(day);
  const sameTime = start === end;
  const breakTooLong = breakVal > 0 && breakVal / 60 >= grossHours;
  const blockedByConflict = conflicts.length > 0;
  const blockedByAvailability = unavailable && !override;
  const canSave = !!staffId && !sameTime && !breakTooLong && !blockedByConflict && !blockedByAvailability;

  const submit = () => {
    if (!canSave) return;
    onSave({
      id: editing?.id ?? `sh-${Date.now()}`,
      staffId,
      day,
      start,
      end,
      templateId: editing?.templateId,
      isOvertime: editing?.isOvertime,
      actualHours: editing?.actualHours,
      shiftType: band,
      breakMins: breakVal > 0 ? breakVal : undefined,
      notes: notes.trim() ? notes.trim() : undefined,
      active: isActive,
      label: label.trim() ? label.trim() : undefined,
      section,
      color,
      repeatWeekly: repeatWeekly || undefined,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit Shift' : 'Add Shift'}
      subtitle="Assign a staff member to a day and time range."
      productSize
      cashierHeader
      overflowVisible
      footer={
        <>
          {editing && (
            <Button
              variant="outline"
              onClick={() => onDelete(editing.id)}
              className="mr-auto rounded-[7px] border-red-200 text-red-600 hover:bg-red-50 hover:text-red-600"
            >
              <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /> Delete
            </Button>
          )}
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={submit} disabled={!canSave} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">
            {editing ? 'Save Shift' : 'Add Shift'}
          </Button>
        </>
      }
    >
      {/* Body: Assignment, Shift type and Time range share one row, with the
          summary and warnings stacked underneath inside the 880x640 shell. */}
      <div className="flex h-full min-h-0 flex-col gap-4 [&_input]:rounded-sm [&_[data-slot=select-trigger]]:rounded-sm">
        {/* Single row: assignment + shift type + time range */}
        <div className="grid grid-cols-1 gap-2">
        {/* Assignment */}
        <section className="flex flex-col gap-3 rounded-xl p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="shift-label">Shift name</Label>
              <Input
                id="shift-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Lunch, Dinner"
                className="h-[38px]"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="shift-day">Day</Label>
              <div className="relative">
                <button
                  id="shift-day"
                  type="button"
                  onClick={() => setDayOpen((v) => !v)}
                  className="w-full px-3 py-2 pr-9 border border-gray-300 rounded-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20 bg-white text-black text-sm font-medium transition-colors cursor-pointer text-left"
                  style={{ position: 'relative', zIndex: 10 }}
                >
                  {day}
                  <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${dayOpen ? 'rotate-180' : ''}`} />
                </button>
                {dayOpen && (
                  <div className="absolute top-full left-0 right-0 mt-2 bg-white border border-gray-200 rounded-sm shadow-lg z-50 animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                    {WEEK_DAYS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => { setDay(d); setDayOpen(false); }}
                        className={cn(
                          'w-full px-3 py-2 text-left text-sm hover:bg-gray-100',
                          day === d ? 'bg-gray-100 font-medium' : 'text-black',
                        )}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Shift type — three fixed bands plus a free-form custom option. */}
        <section className="flex flex-col gap-3 rounded-xl p-4">
          {/* All four bands — Morning, Evening, Night and Custom — share one row. */}
          <div className="grid grid-cols-4 gap-2">
            {SHIFT_BANDS.map((b) => {
              const on = bandActive[b.key] ?? true;
              return (
                <div key={b.key} className="flex flex-col gap-1.5">
                  <BandTile
                    band={b}
                    active={band === b.key}
                    start={start}
                    end={end}
                    onPick={pickBand}
                  />
                  {/* Every band — Custom included — carries its own active/paused switch. */}
                  <div
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-sm border px-2.5 py-1.5 transition-colors',
                      on ? 'border-gray-900/15 bg-gray-900/[0.04]' : 'border-gray-200 bg-gray-50/70',
                    )}
                  >
                    <Label
                      htmlFor={`band-active-${b.key}`}
                      className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-gray-600"
                    >
                      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', on ? 'bg-emerald-500' : 'bg-gray-300')} />
                      <span className="truncate">{on ? 'Active' : 'Paused'}</span>
                    </Label>
                    <Switch
                      id={`band-active-${b.key}`}
                      checked={on}
                      onCheckedChange={(v) => toggleBand(b.key, v)}
                      className="scale-[0.8] shrink-0 data-[state=checked]:bg-gray-900 data-[state=unchecked]:bg-gray-300"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Time range */}
        <section className="flex flex-col gap-3 rounded-xl p-4">
          <div className="grid grid-cols-1 gap-4 rounded-sm sm:grid-cols-3">
            <div className="grid gap-1.5">
              <Label htmlFor="shift-start">Start</Label>
              <TimePicker value={start} onChange={editStart} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="shift-end">End</Label>
              <TimePicker value={end} onChange={editEnd} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="shift-break">Break (min)</Label>
              <Input
                id="shift-break"
                type="number"
                min={0}
                step={5}
                value={breakMins}
                onChange={(e) => setBreakMins(e.target.value)}
                placeholder="0"
                className="h-[38px]"
              />
            </div>
          </div>
        </section>

        {/* Details — service area, color tag and weekly recurrence. */}
        <section className="flex flex-col gap-4 rounded-xl p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Service area / station */}
            <div className="grid gap-1.5">
              <Label>Section</Label>
              <div className="flex flex-wrap gap-1.5">
                {SHIFT_SECTIONS.map((s) => {
                  const on = section === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setSection(s.key)}
                      className={cn(
                        'rounded-sm border px-2.5 py-1.5 text-xs font-medium transition-colors',
                        on
                          ? 'border-black bg-black text-white shadow-sm'
                          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50',
                      )}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>
            {/* Color tag for calendar readability */}
            <div className="grid gap-1.5">
              <Label>Color tag</Label>
              <div className="flex flex-wrap items-center gap-2">
                {ROLE_COLOR_LIST.map((c) => {
                  const on = color === c.name;
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => setColor(c.name)}
                      title={c.label}
                      aria-label={c.label}
                      aria-pressed={on}
                      className={cn(
                        'h-6 w-6 rounded-full ring-offset-2 transition-transform',
                        c.dot,
                        on ? 'ring-2 ring-black scale-110' : 'ring-1 ring-black/10 hover:scale-105',
                      )}
                    />
                  );
                })}
              </div>
            </div>
          </div>
          {/* Weekly recurrence */}
          <div className="flex items-center justify-between gap-2 rounded-sm border border-gray-200 px-3 py-2.5">
            <Label htmlFor="shift-repeat" className="flex flex-col gap-0.5">
              <span className="text-sm font-medium text-gray-900">Repeat weekly</span>
              <span className="text-[11px] font-normal text-gray-500">Reuse this shift on {day} every week.</span>
            </Label>
            <Switch
              id="shift-repeat"
              checked={repeatWeekly}
              onCheckedChange={setRepeatWeekly}
              className="data-[state=checked]:bg-gray-900 data-[state=unchecked]:bg-gray-300"
            />
          </div>
        </section>
        </div>

        {/* Validation messages for the entered time range. */}
        {sameTime ? (
          <p className="px-4 text-[11px] font-medium text-red-600">Start and end time can&apos;t be the same.</p>
        ) : breakTooLong ? (
          <p className="px-4 text-[11px] font-medium text-red-600">Break is longer than the shift itself.</p>
        ) : null}

        {/* Conflict detection — overlapping shift on the same day blocks saving. */}
        {blockedByConflict && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Shift conflict on {day}</p>
              <p className="mt-0.5 text-red-600">
                {selected ? fullName(selected) : 'This staff member'} already has{' '}
                {conflicts.map((c) => `${c.start}–${c.end}`).join(', ')}. Adjust the time to remove the overlap.
              </p>
            </div>
          </div>
        )}

        {/* Availability enforcement ������ assigning outside declared days needs an
            explicit override before saving is allowed. */}
        {unavailable && !blockedByConflict && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="flex flex-col gap-2">
              <div>
                <p className="font-semibold">Outside declared availability</p>
                <p className="mt-0.5 text-amber-700">
                  {selected ? fullName(selected) : 'This staff member'} is only available{' '}
                  {selected?.daysAvailable.join(', ') || '—'}. They aren&apos;t normally available on {day}.
                </p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-amber-900">
                <Checkbox checked={override} onCheckedChange={(v) => setOverride(v === true)} />
                Assign anyway
              </label>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** The ladder spelled out in one line — quoted by every screen that prints a
 *  figure derived from it, so a number is never shown without its rule. */
function ruleSummaryText(rule: LatenessRule): string {
  return `${rule.graceMin} min grace · ${rule.slabs
    .map((s, i) => `${slabRangeLabel(rule, i)} = ${dayCutLabel(s.dayCut)}`)
    .join(' · ')}`;
}

/* ================================================================== */
/* STAFF DETAIL DRAWER — the cross-linked, integrated view             */
/* ================================================================== */

function StaffDrawer({
  staff,
  metaFor,
  initialTab = 'overview',
  period,
  onClose,
  onEdit,
  onDelete,
  onToggleStatus,
  canManage,
  canDelete,
}: {
  staff: StaffMember | null;
  metaFor: (role: string) => RoleMeta & { key: string };
  initialTab?: DrawerTab;
  /** Month ("YYYY-MM") the attendance pane prices; defaults to the current one. */
  period?: string;
  onClose: () => void;
  onEdit: (m: StaffMember) => void;
  onDelete: (id: string) => void;
  onToggleStatus: (id: string) => void;
  canManage: boolean;
  canDelete: boolean;
}) {
  const shifts = useShifts();
  const attendance = useAttendance();
  const adjustments = useAdjustments();
  const leave = useLeave();
  const permissions = usePermissions();
  const customRoles = useCustomRoles();
  const allStaff = useStaff();
  const currentStaffId = useCurrentUserId();
  // Register windows, so the overview names every shift this employee is
  // assigned to instead of only printing their raw hours. Read from the merged
  // window store (the same ids staff.shiftIds uses) — not the legacy POS
  // period list, whose ids drifted and made every row look like "Own shift".
  const drawerWindows = useShiftWindows();
  const drawerShiftDefs = drawerWindows.map(toShiftDefinition);
  const rule = useLatenessRule();
  const [confirm, setConfirm] = useState(false);
  const [messaging, setMessaging] = useState(false);
  const [tab, setTab] = useState<DrawerTab>(initialTab);

  useEffect(() => {
    setConfirm(false);
    setMessaging(false);
    setTab(initialTab);
  }, [staff?.id, initialTab]);

  if (!staff) return null;

  const shiftSummary = shiftAssignmentSummary(staff, drawerShiftDefs);
  const myShifts = shifts.filter((sh) => sh.staffId === staff.id);
  const stats = attendanceStatsFor(staff.id, attendance);

  /* The month this drawer prices, day by day. Attendance hands in the period it
     is already showing so drilling in does not silently jump to today's month. */
  const attPeriod = period ?? periodOf(todayISO());
  const monthRecords = attendance
    .filter((a) => a.staffId === staff.id && periodOf(a.date) === attPeriod)
    .sort((a, b) => b.date.localeCompare(a.date));
  const monthLine = payrollFor(staff, attendance, adjustments, leave, attPeriod, rule);
  // Same ladder the sheet charges: a late day costs its rung, an unpaid
  // non-arrival costs the whole day, and never both for the same date.
  const cutFor = (a: AttendanceRecord) => {
    const late = lateDeductionFor(staff, a, rule);
    if (late > 0) return late;
    const unpaid =
      (a.status === 'absent' || a.status === 'leave') && !isOnPaidLeave(staff, a.date, leave);
    return unpaid ? dayBasisFor(staff, plannedHoursOf(a)) : 0;
  };
  // The count tiles the roll no longer carries as columns. Late *time* and the
  // money stay on the roll, where he asked for them.
  const monthTally = {
    present: monthRecords.filter((a) => a.status === 'present' || a.status === 'on-time' || a.status === 'late' || a.status === 'half-day').length,
    late: monthRecords.filter((a) => a.status === 'late').length,
    onLeave: monthRecords.filter((a) => a.status === 'leave').length,
  };
  // Per-month payroll history for the last 4 months (mini summary view).
  const payHistory = (() => {
    const [y, m] = todayISO().slice(0, 7).split('-').map(Number);
    const out: { period: string; line: ReturnType<typeof payrollFor> }[] = [];
    for (let i = 0; i < 4; i++) {
      const d = new Date(y, m - 1 - i, 1);
      const period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      out.push({ period, line: payrollFor(staff, attendance, adjustments, leave, period) });
    }
    return out;
  })();
  // Unified with the Payroll tab: the same full engine (overtime + adjustments
  // + protected paid leave) rather than the legacy salary-only calc, scoped to
  // the current month.
  const pay = payrollFor(staff, attendance, adjustments, leave, todayISO().slice(0, 7));
  // Counts surfaced in the cascading-delete confirmation.
  const linkedShifts = shifts.filter((sh) => sh.staffId === staff.id).length;
  const linkedAttendance = attendance.filter((a) => a.staffId === staff.id).length;
  const linkedLeave = leave.filter((l) => l.staffId === staff.id).length;
  const linkedAdjustments = adjustments.filter((a) => a.staffId === staff.id).length;
  const perms =
    (permissions as Record<string, Record<string, boolean>>)[staff.role] ??
    customRoles.find((r) => r.key === staff.role)?.perms ??
    {};
  const grantedPerms = PERMISSIONS.filter((p) => perms[p]);

  return (
    <div className="fixed inset-0 z-[55] flex justify-end">
      <div className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex h-full w-full max-w-md flex-col overflow-hidden bg-white shadow-2xl shadow-gray-900/10 ring-1 ring-gray-200 animate-staff-fade-up">
        <div className="flex items-start justify-between gap-3 p-5">
          <div className="flex items-center gap-3">
            <StaffAvatar s={staff} size="lg" metaFor={metaFor} />
            <div>
              <p className="text-lg font-bold text-gray-900">{fullName(staff)}</p>
              <div className="mt-1 flex items-center gap-2">
                <RoleBadge role={staff.role} metaFor={metaFor} />
                <StatusBadge status={staff.status} />
              </div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Profile tabs */}
        <div className="flex gap-1 border-b border-gray-100 px-5">
          {([
            ['overview', 'Overview'],
            ['attendance', 'Attendance'],
            ['shift', 'Shifts'],
            ['payroll', 'Payroll'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                'relative -mb-px px-3 py-2.5 text-xs font-semibold transition-colors',
                tab === id ? 'text-gray-900' : 'text-gray-400 hover:text-gray-600',
              )}
            >
              {label}
              {tab === id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-gray-900" />}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-auto px-5 py-5 scrollbar-hide">
          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <InfoCell icon={<Phone className="h-3.5 w-3.5" />} label="Phone" value={staff.phone} />
                <InfoCell icon={<Mail className="h-3.5 w-3.5" />} label="Email" value={staff.email || '—'} />
                <InfoCell icon={<Wallet className="h-3.5 w-3.5" />} label={`${PAY_TYPE_LABEL[staff.employmentType]} rate`} value={rateDisplay(staff)} />
                <InfoCell
                  icon={<Clock className="h-3.5 w-3.5" />}
                  label={shiftSummary.count > 1 ? `Shifts (${shiftSummary.count})` : 'Shift'}
                  value={shiftSummary.count ? `${shiftSummary.title} · ${shiftSummary.hours}` : shiftSummary.hours}
                />
                <InfoCell icon={<CalendarDays className="h-3.5 w-3.5" />} label="Join date" value={staff.hireDate} />
                <InfoCell icon={<ShieldCheck className="h-3.5 w-3.5" />} label="POS PIN" value={maskPinDisplay(staff.pin)} />
                {staff.idProof && <InfoCell icon={<ShieldCheck className="h-3.5 w-3.5" />} label="ID proof" value={staff.idProof} />}
                {staff.address && <div className="col-span-2"><InfoCell icon={<Users className="h-3.5 w-3.5" />} label="Address" value={staff.address} /></div>}
              </div>


              <div className="grid grid-cols-3 gap-2">
                <Stat label="Present" value={`${stats.present}d`} />
                <Stat label="Absent" value={`${stats.absent}d`} />
                <Stat label="Net pay" value={rupees(pay.net)} />
              </div>

              <Section title={`Permissions (${grantedPerms.length})`}>
                {grantedPerms.length === 0 ? (
                  <Empty>No permissions granted for this role.</Empty>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {grantedPerms.map((p) => (
                      <span key={p} className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1 text-xs text-gray-700">
                        <ShieldCheck className="h-3 w-3 text-gray-400" />{p}
                      </span>
                    ))}
                  </div>
                )}
              </Section>
            </>
          )}

          {tab === 'attendance' && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Present" value={`${monthTally.present}`} />
                <Stat label="Late" value={`${monthTally.late}`} />
                <Stat label="Absent" value={`${monthLine.absentDays}d`} />
                <Stat label="On leave" value={`${monthTally.onLeave}d`} />
                <Stat label="Regular hrs" value={`${monthLine.regularHours.toFixed(1)}h`} />
              </div>

              <Section title={`Priced days — ${periodLabel(attPeriod)}`}>
                {monthRecords.length === 0 ? (
                  <Empty>Nothing recorded in {periodLabel(attPeriod)}.</Empty>
                ) : (
                  <>
                    <div className="flex flex-col divide-y divide-gray-100 rounded-lg ring-1 ring-inset ring-gray-200">
                      {monthRecords.map((a) => {
                        const m = ATT_STATUS_META[a.status];
                        const win = drawerWindows.find((w) => w.id === a.windowId);
                        const cut = cutFor(a);
                        return (
                          <div key={a.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                            <span className="w-14 shrink-0 whitespace-nowrap tabular-nums text-gray-900">
                              {weekdayOf(a.date)} {a.date.slice(8)}
                            </span>
                            <span className="w-16 shrink-0 truncate text-gray-500">{win?.name ?? '—'}</span>
                            <span className="w-[5.5rem] shrink-0 whitespace-nowrap tabular-nums text-gray-500">
                              {a.clockIn ? `${a.clockIn}→${a.clockOut ?? '—'}` : '—'}
                            </span>
                            <span className="w-12 shrink-0 tabular-nums text-gray-900">
                              {a.totalHours ? `${a.totalHours.toFixed(1)}h` : '—'}
                            </span>
                            <span className="w-16 shrink-0 whitespace-nowrap tabular-nums text-gray-500">
                              {a.lateMinutes ? lateLabel(a.lateMinutes) : '—'}
                            </span>
                            <span
                              className={cn(
                                'w-16 shrink-0 text-right tabular-nums',
                                cut > 0 ? 'font-semibold text-rose-600' : 'text-gray-300',
                              )}
                              title={cut > 0 ? `Costs ${dayCutLabel(lateDayCut(a.lateMinutes ?? 0, rule))} of a day` : undefined}
                            >
                              {cut > 0 ? `−${rupees(cut)}` : '—'}
                            </span>
                            <span className={cn('ml-auto shrink-0 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium', m.badge)}>
                              <span className={cn('h-1.5 w-1.5 rounded-full', m.dot)} />
                              {m.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-gray-900 px-3 py-2 text-sm text-white">
                      <span className="font-medium">Net payable · {periodLabel(attPeriod)}</span>
                      <span className="flex items-center gap-3 tabular-nums">
                        {(monthLine.absentDeduction > 0 || monthLine.lateDeduction > 0) && (
                          <span className="text-[11px] text-white/60">
                            {monthLine.absentDeduction > 0 && `absence −${rupees(monthLine.absentDeduction)}`}
                            {monthLine.absentDeduction > 0 && monthLine.lateDeduction > 0 && ' · '}
                            {monthLine.lateDeduction > 0 && `lateness −${rupees(monthLine.lateDeduction)}`}
                          </span>
                        )}
                        <strong className="font-semibold">{rupees(monthLine.net)}</strong>
                      </span>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-gray-400">
                      {ruleSummaryText(rule)}
                    </p>
                  </>
                )}
              </Section>
            </>
          )}

          {tab === 'shift' && (
            <Section title="Shift history (weekly roster)">
              {myShifts.length === 0 ? (
                <Empty>No shifts scheduled.</Empty>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {WEEK_DAYS.map((d) => {
                    const dayShifts = myShifts.filter((sh) => sh.day === d);
                    if (dayShifts.length === 0) return null;
                    return (
                      <div key={d} className="flex items-center gap-2 rounded-lg bg-gray-100 px-3 py-2 text-sm">
                        <span className="w-10 shrink-0 text-xs font-semibold text-gray-400">{d}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {dayShifts.map((sh) => (
                            <span key={sh.id} className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-xs tabular-nums text-gray-700 ring-1 ring-inset ring-gray-200">
                              {sh.start}–{sh.end}
                              {sh.isOvertime && <span className="rounded bg-amber-500/15 px-1 text-[10px] font-bold text-amber-600">OT</span>}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Section>
          )}

          {tab === 'payroll' && (
            <>
              <Section title={`Payslip — ${periodLabel(attPeriod)}`}>
                <div className="flex flex-col gap-2">
                  {[...monthLine.earnings, ...monthLine.deductions].map((c) => {
                    const neg = monthLine.deductions.includes(c);
                    return (
                      <div key={`${neg ? 'd' : 'e'}-${c.key}`} className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2">
                        <div className="flex min-w-0 flex-col">
                          <span className="text-sm text-gray-700">{c.label}</span>
                          {c.why && <span className="text-[11px] text-gray-400">{c.why}</span>}
                        </div>
                        <span className={`ml-auto whitespace-nowrap text-sm font-semibold tabular-nums ${neg ? 'text-rose-600' : 'text-gray-900'}`}>
                          {neg ? `−${rupees(c.amount)}` : rupees(c.amount)}
                        </span>
                      </div>
                    );
                  })}
                  <div className="flex items-center gap-3 rounded-lg border border-gray-900 bg-gray-50 px-3 py-2">
                    <span className="text-sm font-semibold text-gray-900">Net pay</span>
                    <span className="ml-auto whitespace-nowrap text-sm font-bold tabular-nums text-gray-900">{rupees(monthLine.net)}</span>
                  </div>
                  {monthLine.warnings.map((w) => (
                    <p key={w} className="text-[11px] text-amber-700">{w}</p>
                  ))}
                </div>
              </Section>

              <Section title="Payroll history (last 4 months)">
                <div className="flex flex-col gap-1.5">
                  {payHistory.map(({ period, line }) => (
                    <div key={period} className="flex items-center justify-between rounded-lg bg-gray-100 px-3 py-2 text-sm">
                      <span className="font-medium text-gray-700">{periodLabel(period)}</span>
                      <span className="tabular-nums font-semibold text-gray-900">{rupees(line.net)}</span>
                    </div>
                  ))}
                </div>
              </Section>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 p-5">
          <Btn className="flex-1" onClick={() => { onEdit(staff); onClose(); }}>
            <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />Edit
          </Btn>
          <Btn variant="ghost" onClick={() => setMessaging(true)}><MessageSquare className="h-4 w-4" />Message</Btn>
          {canManage && (
            <Btn variant="ghost" onClick={() => onToggleStatus(staff.id)}>
              {staff.status === 'inactive' ? (
                <><CheckCircle2 className="h-4 w-4" />Reactivate</>
              ) : (
                <><Ban className="h-4 w-4" />Deactivate</>
              )}
            </Btn>
          )}
          {canDelete && !isDeleteProtected(staff, currentStaffId) && (
            <Btn variant="ghost" onClick={() => setConfirm(true)}><UserX className="h-4 w-4" />Remove</Btn>
          )}
        </div>
      </div>

      <MessageDialog open={messaging} onClose={() => setMessaging(false)} staff={staff} />

      {/* Cascading-delete confirmation — spells out every linked record that
          will be permanently removed alongside the employee. */}
      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Remove ${fullName(staff)}?`}
        subtitle="This permanently deletes the employee and everything linked to them."
        cashierHeader
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(false)} className="rounded-[7px]">Cancel</Button>
            <Button
              onClick={() => onDelete(staff.id)}
              className="rounded-[7px] bg-red-600 px-5 text-white hover:bg-red-600/90"
            >
              <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /> Delete permanently
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 py-1 text-sm">
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Deleting <strong className="font-semibold">{fullName(staff)}</strong> also removes all of their
              linked records across the Staff module. This can&apos;t be undone.
            </p>
          </div>
          <ul className="flex flex-col gap-1.5">
            <CascadeRow label="Scheduled shifts" count={linkedShifts} />
            <CascadeRow label="Attendance records" count={linkedAttendance} />
            <CascadeRow label="Leave requests" count={linkedLeave} />
            <CascadeRow label="Payroll adjustments" count={linkedAdjustments} />
          </ul>
        </div>
      </Modal>
    </div>
  );
}

// One line in the cascading-delete summary: what's linked and how much of it.
function CascadeRow({ label, count }: { label: string; count: number }) {
  return (
    <li className="flex items-center justify-between rounded-lg bg-gray-100 px-3 py-2">
      <span className="text-gray-600">{label}</span>
      <span className="tabular-nums font-semibold text-gray-900">{count}</span>
    </li>
  );
}

// Working "Message" action. There's no messaging backend, so this composes a
// real message and hands it off to the device's Email or SMS app via mailto:/
// sms: deep links, and records the outreach in the audit log.
const MESSAGE_TEMPLATES = [
  { label: 'Shift reminder', body: 'Hi {first}, this is a reminder about your upcoming shift. Please arrive on time. Thanks!' },
  { label: 'Cover request', body: 'Hi {first}, are you available to cover an extra shift this week? Let me know as soon as you can.' },
  { label: 'Great work', body: 'Hi {first}, great job on your recent shifts — really appreciate your effort. Keep it up!' },
];

function MessageDialog({ open, onClose, staff }: { open: boolean; onClose: () => void; staff: StaffMember }) {
  const [channel, setChannel] = useState<'email' | 'sms'>('email');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (open) {
      setChannel('email');
      setSubject('');
      setBody('');
      setSent(false);
    }
  }, [open]);

  const applyTemplate = (tpl: string) => setBody(tpl.replace(/\{first\}/g, staff.firstName));

  const send = () => {
    const text = body.trim();
    if (!text) return;
    if (channel === 'email') {
      const url = `mailto:${encodeURIComponent(staff.email)}?subject=${encodeURIComponent(subject || 'A message from the team')}&body=${encodeURIComponent(text)}`;
      window.open(url, '_blank');
    } else {
      const phone = staff.phone.replace(/[^+\d]/g, '');
      window.open(`sms:${phone}?&body=${encodeURIComponent(text)}`, '_blank');
    }
    logActivity('Messaged staff', `${fullName(staff)} · via ${channel === 'email' ? 'email' : 'SMS'}`);
    setSent(true);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Message ${fullName(staff)}`}
      subtitle={channel === 'email' ? staff.email : staff.phone}
      cashierHeader
      footer={
        sent ? (
          <Button onClick={onClose} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">Done</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
            <Button onClick={send} disabled={!body.trim()} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">
              Send via {channel === 'email' ? 'Email' : 'SMS'}
            </Button>
          </>
        )
      }
    >
      {sent ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <CheckCircle2 className="h-8 w-8 text-gray-900" />
          <p className="text-sm font-medium text-gray-900">Message handed off</p>
          <p className="max-w-xs text-xs text-gray-500">
            Your {channel === 'email' ? 'email' : 'SMS'} app should have opened with the message ready to send to {fullName(staff)}.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4 [&_input]:rounded-[7px] [&_textarea]:rounded-[7px]">
          <div className="flex items-center gap-1 rounded-lg bg-gray-100 p-0.5 text-sm">
            {(['email', 'sms'] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setChannel(c)}
                className={cn(
                  'flex-1 rounded-md px-3 py-1.5 font-medium transition-colors',
                  channel === c ? 'bg-gray-900 text-white' : 'text-gray-500 hover:text-gray-900',
                )}
              >
                {c === 'email' ? 'Email' : 'SMS'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {MESSAGE_TEMPLATES.map((t) => (
              <button
                key={t.label}
                type="button"
                onClick={() => applyTemplate(t.body)}
                className="rounded-full bg-gray-100 px-3 py-1 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-900"
              >
                {t.label}
              </button>
            ))}
          </div>

          {channel === 'email' && (
            <div className="grid gap-1.5">
              <Label htmlFor="msg-subject">Subject</Label>
              <Input id="msg-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="A message from the team" />
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="msg-body">Message</Label>
            <textarea
              id="msg-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={5}
              placeholder={`Write a message to ${staff.firstName}…`}
              className="w-full resize-none rounded-[7px] border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm outline-none transition-colors placeholder:text-gray-400 focus:border-black/40 focus:ring-2 focus:ring-black/10"
            />
          </div>
        </div>
      )}
    </Modal>
  );
}

function InfoCell({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-xs text-gray-400">{icon}{label}</p>
      <p className="mt-0.5 truncate text-sm font-medium text-gray-900">{value}</p>
    </div>
  );
}
import { StatCard } from '@/components/reports/report-ui';

function Stat({ label, value }: { label: string; value: string }) {
  return <StatCard label={label} value={value} delta="" positive />;
}
function Section({ title, action, card, children }: { title: string; action?: React.ReactNode; card?: boolean; children: React.ReactNode }) {
  const head = (
    <div className={card ? 'flex items-center gap-2 border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black px-3 py-2' : 'flex items-center gap-2'}>
      <p className={card ? 'text-sm font-bold text-white' : 'text-xs font-semibold uppercase tracking-wide text-gray-400'}>{title}</p>
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
  if (!card) return <div className="flex flex-col gap-2">{head}{children}</div>;
  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      {head}
      <div className="px-3 py-3">{children}</div>
    </div>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-white px-3 py-4 text-center text-xs text-gray-400">{children}</p>;
}
/** Label + field styling lifted from the inventory "Add New Item" form so the
 *  staff editor reads as the same family of dialogs. */
function SField({ label, required, children }: { label?: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      {label ? (
        <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-600">
          {label}
          {required ? <span className="text-red-500"> *</span> : null}
        </span>
      ) : null}
      {children}
    </div>
  );
}

/** Shared control height so every input, dropdown and read-only box lines up. */
const STAFF_CONTROL_H = 'h-10';

const STAFF_FIELD =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-0 h-10 text-[12px] font-normal text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400';

function FieldError({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p className="flex items-center gap-1 text-[11px] font-medium text-red-600">
      <AlertTriangle className="h-3 w-3" />
      {children}
    </p>
  );
}

/* ================================================================== */
/* PAY PROJECTION                                                      */
/* ================================================================== */

/** Weekday index for the `daysAvailable` labels used across the roster. */
const WEEK_DAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Paid days assumed when a member hasn't declared availability yet — a six-day
 *  week with Sunday off, which is the assumption behind WORKING_DAYS_PER_MONTH (26). */
const DEFAULT_WORK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type PayProjection = {
  /** Month the figure belongs to, e.g. "Aug 2026". */
  monthLabel: string;
  /** Paid days in the whole month, from the member's declared availability. */
  totalWorkingDays: number;
  /** Paid days actually owed this month (fewer when they join mid-month). */
  paidDays: number;
  isPartial: boolean;
  /** What this month costs — pro-rated from the hire date. */
  monthTotal: number;
  /** What a complete month costs, for comparison. */
  fullMonthTotal: number;
  perDay: number;
  caption: string;
  detail: string;
};

/**
 * Turns whichever rate the form is holding into real money for a real month.
 *
 * The important case is a mid-month joiner: someone starting on the 8th with a
 * Rs 45,000 monthly salary is not owed 45,000 for that month. We count the
 * actual paid dates in that calendar month (respecting declared availability),
 * derive a per-day rate, and multiply by the days from the hire date onwards.
 * Hourly and daily rates use the same day count so all three types agree.
 */
function computePayProjection(
  form: Pick<
    StaffMember,
    'employmentType' | 'monthlySalary' | 'hourlyRate' | 'dailyRate' | 'shiftStart' | 'shiftEnd' | 'daysAvailable' | 'hireDate'
  >,
  today: Date = new Date(),
): PayProjection {
  const parsed = form.hireDate ? parseISO(form.hireDate) : today;
  const hire = Number.isNaN(parsed.getTime()) ? today : parsed;
  const firstOfThisMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  // A joiner in (or after) the current month is paid from their hire date;
  // anyone who joined earlier is already on a full monthly cycle.
  const start = hire >= firstOfThisMonth ? hire : firstOfThisMonth;
  const year = start.getFullYear();
  const month = start.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const workDays = form.daysAvailable.length ? form.daysAvailable : DEFAULT_WORK_DAYS;
  const workDayIdx = new Set(
    workDays.map((d) => WEEK_DAY_INDEX[d]).filter((n): n is number => typeof n === 'number'),
  );

  let totalWorkingDays = 0;
  let paidDays = 0;
  for (let d = 1; d <= daysInMonth; d += 1) {
    if (!workDayIdx.has(new Date(year, month, d).getDay())) continue;
    totalWorkingDays += 1;
    if (d >= start.getDate()) paidDays += 1;
  }

  const hoursPerShift = shiftHours(form.shiftStart, form.shiftEnd);
  // Divisor guard: an availability set that never lands in this month.
  const divisor = totalWorkingDays || 1;
  const perDay =
    form.employmentType === 'hourly'
      ? (form.hourlyRate || 0) * hoursPerShift
      : form.employmentType === 'daily'
        ? form.dailyRate ?? 0
        : (form.monthlySalary || 0) / divisor;

  const fullMonthTotal =
    form.employmentType === 'salaried' ? Math.round(form.monthlySalary || 0) : Math.round(perDay * totalWorkingDays);
  const monthTotal = Math.round(perDay * paidDays);
  const isPartial = paidDays < totalWorkingDays;
  const monthLabel = format(new Date(year, month, 1), 'MMM yyyy');

  const rateBasis =
    form.employmentType === 'hourly'
      ? `${rupees(form.hourlyRate || 0)}/hr × ${hoursPerShift.toFixed(1)}h`
      : form.employmentType === 'daily'
        ? `${rupees(form.dailyRate ?? 0)}/day`
        : `${rupees(fullMonthTotal)}/month ÷ ${totalWorkingDays} days`;

  return {
    monthLabel,
    totalWorkingDays,
    paidDays,
    isPartial,
    monthTotal,
    fullMonthTotal,
    perDay,
    caption: isPartial
      ? `${paidDays}/${totalWorkingDays} days from ${format(start, 'd MMM')} · full ${rupees(fullMonthTotal)}`
      : `${totalWorkingDays} days · ${rupees(Math.round(perDay))}/day`,
    detail: `${rateBasis} = ${rupees(Math.round(perDay))}/day × ${paidDays} paid day${paidDays === 1 ? '' : 's'} in ${monthLabel}${
      isPartial ? ` (joined ${format(start, 'd MMM')}; a full month is ${rupees(fullMonthTotal)})` : ''
    }${form.daysAvailable.length ? '' : ' · Mon–Sat assumed until available days are set'}`,
  };
}

/* ================================================================== */
/* ADD / EDIT STAFF DIALOG                                             */
/* ================================================================== */

function StaffDialog({
  open,
  onClose,
  editing,
  onSave,
  metaFor,
}: {
  open: boolean;
  onClose: () => void;
  editing: StaffMember | null;
  onSave: (m: StaffMember) => void;
  metaFor: (role: string) => RoleMeta & { key: string };
}) {
  const customRoles = useCustomRoles();
  const allStaff = useStaff();
  // Read only so the sick-leaves field can say what leaving it blank actually means.
  const attPolicy = useAttendancePolicy();
  // The chips list the merged shift windows — the exact records an assignment
  // is saved against, so a pick here matches what the Employees tab, the
  // Shifts tab and the register all resolve later.
  const shiftDefs = useShiftWindows().map(toShiftDefinition);
  const roleChoices = [...ROLE_ORDER, ...customRoles.map((c) => c.key)];

  // Per-shift enable/disable, mirroring the register "Shift period" chips.
  // Reads from the shared shift-window store so the Enabled state is the same
  // flag the Shifts tab card reads — two-way by construction. Default OFF for
  // every shift: the "shift is open for this employee" only becomes true once
  // the user flips the toggle on. Toggling is a manual decision per shift.
  const isShiftEnabled = (id: string) => getShiftWindowEnabled(id);
  const toggleShiftEnabled = (id: string) =>
    setShiftWindowEnabled(id, !isShiftEnabled(id));
  // Employees can belong to several register shifts at once (Morning + Evening,
  // etc.), so the selection is a list rather than a single id. Same windows the
  // Open Shift register uses, so an assignment made here decides who can run
  // that shift's till.
  const [selectedShiftIds, setSelectedShiftIds] = useState<string[]>([]);
  // Approval side of the assignment. The manager who authorises a shift is
  // stored on the shift window itself (same record the register's Open Shift
  // dialog reads), so setting it here is not a per-employee field — it decides
  // who may open that window and approve its balance movements for everyone in
  // it. `oneManagerForAll` just drives the editor: on, one pick is written to
  // every selected window; off, each window keeps its own manager.
  const shiftWindows = useShiftWindows();
  const [oneManagerForAll, setOneManagerForAll] = useState(false);
  const managerIdOf = (shiftId: string) => shiftWindows.find((w) => w.id === shiftId)?.managerId ?? '';
  const approvers = allStaff.filter((s) => canApprove(s.role) && s.status !== 'inactive');

  const blank: StaffMember = {
    id: '',
    firstName: '',
    lastName: '',
    role: 'waiter',
    status: 'active',
    email: '',
    phone: '',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    maxShiftsPerDay: 0,
    employmentType: 'salaried',
    monthlySalary: 45000,
    hourlyRate: 300,
    dailyRate: 1500,
    hireDate: new Date().toISOString().slice(0, 10),
    daysAvailable: [],
    pin: '',
    clockedIn: false,
  };

  const [form, setForm] = useState<StaffMember>(editing ?? blank);
  const [roleOpen, setRoleOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const employmentTypeLabel: Record<EmploymentType, string> = {
    salaried: 'Salaried (monthly)',
    hourly: 'Hourly',
    daily: 'Daily wage',
  };
  const [showErrors, setShowErrors] = useState(false);
  // POS password (PIN) is masked by default — it is a till login, often typed
  // in front of other staff — with an explicit reveal toggle.
  const [showPin, setShowPin] = useState(false);
  const [seededFor, setSeededFor] = useState<string | null>(null);
  const seedKey = `${open}-${editing?.id ?? 'new'}`;
  if (open && seededFor !== seedKey) {
    setForm(editing ? { ...editing, pin: isHashedPin(editing.pin) ? '' : (editing.pin ?? '') } : { ...blank });
    setRoleOpen(false);
    setTypeOpen(false);
    setShowErrors(false);
    // Seed the shift selection: on edit, start from the saved windows so the
    // assigned ones are pre-highlighted; on create, nothing is open by default
    // — the user opens each shift manually via its per-card toggle. A record
    // with no linked shift falls back to "Own shift".
    const seedShiftIds = editing ? staffShiftIds(editing) : [];
    setSelectedShiftIds(seedShiftIds);
    // Open in "one manager for all" mode when the assigned windows already
    // share a single approver, so the editor mirrors the saved arrangement.
    const seedManagers = seedShiftIds.map((id) => managerIdOf(id));
    setOneManagerForAll(
      seedManagers.length > 1 && seedManagers.every((m) => m && m === seedManagers[0]),
    );
    setSeededFor(seedKey);
  }
  if (!open && seededFor !== null) setSeededFor(null);

  const set = <K extends keyof StaffMember>(k: K, v: StaffMember[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggleDay = (d: string) =>
    setForm((f) => ({
      ...f,
      daysAvailable: f.daysAvailable.includes(d) ? f.daysAvailable.filter((x) => x !== d) : [...f.daysAvailable, d],
    }));

  // Add/remove a shift from this employee's assignment and re-derive their
  // nominal hours to span every assigned shift (earliest start → latest end,
  // in canonical shift order).
  const toggleShiftMembership = (id: string) => {
    const next = selectedShiftIds.includes(id)
      ? selectedShiftIds.filter((x) => x !== id)
      : [...selectedShiftIds, id];
    setSelectedShiftIds(next);
    const chosen = shiftDefs.filter((d) => next.includes(d.id));
    if (chosen.length) {
      set('shiftStart', shiftToTimeInput(chosen[0].startMin));
      set('shiftEnd', shiftToTimeInput(chosen[chosen.length - 1].endMin));
    }
  };

  // Live validation — the source of truth for both inline errors and the
  // Save button's enabled state, including PIN uniqueness across all staff.
  const errors: StaffErrors = validateStaffForm(form, allStaff);
  const isValid = Object.keys(errors).length === 0;

  const submit = () => {
    if (!isValid) {
      setShowErrors(true);
      return;
    }
    // The POS PIN is entered by the manager — validation guarantees it exists,
    // is 6 digits, and is unique, so it is saved as typed (never generated).
    const linkedShiftIds = selectedShiftIds;
    const enteredPin = (form.pin ?? '').trim();
    onSave({
      ...form,
      pin: enteredPin || (editing && isHashedPin(editing.pin) ? editing.pin : ''),
      id: form.id || `s-${Date.now()}`,
      // Persist the full list, plus mirror the first into the legacy single
      // field so older readers (staff table, register period match) keep working.
      shiftIds: linkedShiftIds.length ? linkedShiftIds : undefined,
      shiftId: linkedShiftIds[0],
    });
  };

  const err = (field: keyof StaffErrors) => (showErrors ? errors[field] : undefined);

  // Live "total salary" projection so the pay row answers the obvious question —
  // what does this actually cost for the month they join �� without leaving the dialog.
  const payProjection = computePayProjection(form);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button type="button" aria-label="Close editor" onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div className="relative z-10 flex h-[640px] max-h-[calc(100dvh-2rem)] w-[880px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header — mirrors the New Product dialog */}
        <div className="flex items-center justify-between bg-black px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              {editing ? <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px] text-white invert" /> : <Plus className="h-5 w-5 text-white" />}
            </div>
            <div>
              <h3 className="text-[12px] font-normal text-white">{editing ? 'Edit Staff Member' : 'Add New Staff'}</h3>
              <p className="text-[12px] text-gray-300">{editing ? 'Update this employee record' : 'Add a new employee to your roster'}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto scrollbar-hide px-6 py-5">
          <div className="flex flex-col gap-4">
            {/* Shift period — mirrors the register "Shift period" chips. The
                toggle on each card is the only control: the user decides
                per-shift whether the shift is open or closed for this employee. */}
            <SField>
              {shiftDefs.length === 0 ? (
                <p className="rounded-lg border border-dashed border-gray-300 px-3 py-2 text-xs text-gray-400">
                  No shift windows configured yet.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {shiftDefs.map((d) => {
                    const enabled = isShiftEnabled(d.id);
                    const selected = selectedShiftIds.includes(d.id) && enabled;
                    return (
                      <div
                        key={d.id}
                        className={cn(
                          'flex min-w-44 flex-1 flex-col overflow-hidden rounded-xl border bg-white transition-all',
                          selected
                            ? 'border-gray-900 shadow-sm ring-1 ring-gray-900'
                            : 'border-gray-200 hover:border-gray-300 hover:shadow-sm',
                          !enabled && 'opacity-40 hover:border-gray-200 hover:shadow-none',
                        )}
                      >
                        <button
                          type="button"
                          disabled={!enabled}
                          onClick={() => toggleShiftMembership(d.id)}
                          className={cn(
                            'flex min-w-0 flex-1 flex-col items-start gap-0.5 px-3 py-2.5 text-left',
                            selected ? 'bg-black text-white' : 'bg-white text-gray-700',
                            !enabled && 'cursor-not-allowed',
                          )}
                        >
                          <span className="w-full truncate text-sm font-semibold">{d.name}</span>
                          <span className={cn('text-[10px] tabular-nums', selected ? 'text-white/70' : 'text-gray-400')}>
                            {shiftRangeLabel(d)}
                          </span>
                        </button>
                        <div className="mt-auto flex items-center justify-between gap-2 border-t border-gray-200 bg-gray-50/60 px-3 py-1.5">
                          <span className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                'h-1.5 w-1.5 shrink-0 rounded-full transition-colors',
                                enabled ? 'bg-emerald-500' : 'bg-gray-300',
                              )}
                            />
                            <span
                              className={cn(
                                'text-[10px] font-semibold uppercase tracking-wider transition-colors',
                                enabled ? 'text-gray-600' : 'text-gray-400',
                              )}
                            >
                              {enabled ? 'Enabled' : 'Disabled'}
                            </span>
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={`${enabled ? 'Disable' : 'Enable'} ${d.name} shift`}
                            onClick={() => {
                              toggleShiftEnabled(d.id);
                              if (enabled && selectedShiftIds.includes(d.id))
                                setSelectedShiftIds((prev) => prev.filter((x) => x !== d.id));
                            }}
                            className={cn(
                              'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors',
                              enabled ? 'bg-black' : 'bg-gray-300',
                            )}
                          >
                            <span
                              className={cn(
                                'inline-block h-3 w-3 transform rounded-full bg-white transition-transform',
                                enabled ? 'translate-x-3.5' : 'translate-x-0.5',
                              )}
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Read-back of the assignment: an employee can hold several
                  windows, so spell out exactly which ones (and their hours)
                  will be saved instead of leaving the chips to be re-read.
                  Shown as "Name (Time) | Name (Time)" so each window's hours
                  stay paired with its label even when several are selected. */}
              {(() => {
                const chosen = shiftDefs.filter((d) => selectedShiftIds.includes(d.id));
                if (chosen.length === 0)
                  return (
                    <p className="mt-2 text-[11px] text-gray-400">
                      No shift assigned — pick one or more windows.
                    </p>
                  );
                return (
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                    <span className="font-semibold uppercase tracking-wider text-gray-500">
                      {chosen.length > 1 ? `Assigned · ${chosen.length} shifts` : 'Assigned'}
                    </span>
                    <span className="text-gray-900">
                      {chosen.map((d) => `${d.name} (${shiftRangeLabel(d)})`).join(' | ')}
                    </span>
                  </div>
                );
              })()}

              {/* (Manager approval is configured per shift window in the Shifts
                  tab — not per employee here. Opening/closing a shift does not
                  require manager sign-off at the employee level.) */}
            </SField>

            {/* Identity */}
            <div className="grid grid-cols-3 gap-3">
              <SField label="First name" required>
                <Input id="sf-first" value={form.firstName} onChange={(e) => set('firstName', e.target.value)} placeholder="e.g. Ayesha" aria-invalid={!!err('firstName')} className={cn(STAFF_FIELD, err('firstName') && 'border-red-400')} />
                <FieldError>{err('firstName')}</FieldError>
              </SField>
              <SField label="Last name" required>
                <Input id="sf-last" value={form.lastName} onChange={(e) => set('lastName', e.target.value)} placeholder="e.g. Khan" aria-invalid={!!err('lastName')} className={cn(STAFF_FIELD, err('lastName') && 'border-red-400')} />
                <FieldError>{err('lastName')}</FieldError>
              </SField>
              <SField label="Role">
                <div className="relative">
                  <button
                    id="sf-role"
                    type="button"
                    onClick={() => setRoleOpen((v) => !v)}
                    className={cn(
                      STAFF_CONTROL_H,
                      'w-full rounded-lg border border-gray-200 bg-white pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors focus:border-gray-400',
                    )}
                  >
                    <span className="flex items-center gap-2">
                      {metaFor(form.role).label}
                    </span>
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  </button>
                  {roleOpen && (
                    <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                      {roleChoices.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => { set('role', r as RoleKey); setRoleOpen(false); }}
                          className={cn(
                            'flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100',
                            form.role === r ? 'font-normal text-gray-900' : 'text-gray-700',
                          )}
                        >
                          {metaFor(r).label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </SField>
            </div>

            {/* Shift */}
            <div className="grid grid-cols-3 gap-3">
              <SField label="Phone" required>
                <Input id="sf-phone" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+92 300 0000000" aria-invalid={!!err('phone')} className={cn(STAFF_FIELD, err('phone') && 'border-red-400')} />
                <FieldError>{err('phone')}</FieldError>
              </SField>
              <SField label="Hire date">
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      id="sf-hire"
                      type="button"
                      className={cn(
                        STAFF_CONTROL_H,
                        'w-full rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors focus:border-gray-400',
                      )}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span>
                          {form.hireDate ? format(parseISO(form.hireDate), 'dd-MMM-yyyy') : 'Pick a date'}
                        </span>
                        <CalendarDays className="h-4 w-4 shrink-0 text-gray-500" />
                      </span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-auto overflow-hidden rounded-3xl border-black bg-black p-0 shadow-2xl">
                    <Calendar
                      mode="single"
                      className="rounded-3xl border !border-black !bg-black p-4 pr-[calc(1rem+10px)] pl-[calc(1rem+10px)] text-white [--cell-size:--spacing(7)] [&_.rdp-month_caption]:!justify-end [&_.rdp-caption_label]:font-semibold [&_.rdp-caption_label]:text-white [&_.rdp-caption_label]:text-right [&_.rdp-day_button]:text-white [&_.rdp-day_button:hover]:!bg-white/10 [&_.rdp-weekday]:text-white/40 [&_thead]:hidden [&_.rdp-weekdays]:!hidden [&_.rdp-month_grid]:-mt-2 [&_button]:text-white [&_[data-selected-single=true]]:!bg-white [&_[data-selected-single=true]]:!text-black [&_[data-today=true]]:!bg-white/10 [&_[data-today=true]]:!text-white"
                      defaultMonth={form.hireDate ? parseISO(form.hireDate) : undefined}
                      selected={form.hireDate ? parseISO(form.hireDate) : undefined}
                      onSelect={(d) => set('hireDate', d ? format(d, 'yyyy-MM-dd') : '')}
                    />
                  </PopoverContent>
                </Popover>
              </SField>
              {/* POS password (PIN) — the staff member's till login. Only roles
                  with POS/back-office access (cashier, manager, admin-owner)
                  carry a PIN, so the field only renders for those roles. */}
              {roleUsesPin(form.role) && (
                <SField label="Password (POS PIN)" required={!editing || !isHashedPin(editing.pin)}>
                  <div className="relative">
                    <Input
                      id="sf-pin"
                      value={form.pin ?? ''}
                      onChange={(e) => set('pin', e.target.value.replace(/\D/g, '').slice(0, 6))}
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={6}
                      placeholder={editing && isHashedPin(editing.pin) ? 'Leave blank to keep current PIN' : 'e.g. 123456'}
                      aria-invalid={!!err('pin')}
                      /* Wide tracking only once digits exist, so the placeholder
                         renders with the same spacing as the other fields. */
                      className={cn(STAFF_FIELD, 'pr-9', form.pin && 'tracking-[0.25em]', err('pin') && 'border-red-400')}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((v) => !v)}
                      aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 transition-colors hover:text-gray-900"
                    >
                      {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <FieldError>{err('pin')}</FieldError>
                </SField>
              )}
            </div>

            <div className="grid grid-cols-3 gap-3">
              {/* Pay */}
              <SField label="Employment type">
                <div className="relative">
                  <button
                    id="sf-type"
                    type="button"
                    onClick={() => setTypeOpen((v) => !v)}
                    className={cn(
                      STAFF_CONTROL_H,
                      'w-full rounded-lg border border-gray-200 bg-white pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors focus:border-gray-400',
                    )}
                  >
                    {employmentTypeLabel[form.employmentType]}
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  </button>
                  {typeOpen && (
                    <div className="absolute top-full left-0 right-0 z-50 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                      {(['salaried', 'hourly', 'daily'] as EmploymentType[]).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => { set('employmentType', t); setTypeOpen(false); }}
                          className={cn(
                            'w-full px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100',
                            form.employmentType === t ? 'font-normal text-gray-900' : 'text-gray-700',
                          )}
                        >
                          {employmentTypeLabel[t]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </SField>
              {form.employmentType === 'salaried' && (
                <SField label="Monthly salary (Rs)" required>
                  <Input id="sf-rate" type="number" min={0} value={form.monthlySalary} onChange={(e) => set('monthlySalary', Number(e.target.value))} aria-invalid={!!err('monthlySalary')} className={cn(STAFF_FIELD, err('monthlySalary') && 'border-red-400')} />
                  <FieldError>{err('monthlySalary')}</FieldError>
                </SField>
              )}
              {form.employmentType === 'hourly' && (
                <SField label="Hourly rate (Rs/hr)" required>
                  <Input id="sf-hourly" type="number" min={0} value={form.hourlyRate} onChange={(e) => set('hourlyRate', Number(e.target.value))} aria-invalid={!!err('hourlyRate')} className={cn(STAFF_FIELD, err('hourlyRate') && 'border-red-400')} />
                  <FieldError>{err('hourlyRate')}</FieldError>
                </SField>
              )}
              {form.employmentType === 'daily' && (
                <SField label="Daily rate (Rs/day)" required>
                  <Input id="sf-daily" type="number" min={0} value={form.dailyRate ?? 0} onChange={(e) => set('dailyRate', Number(e.target.value))} aria-invalid={!!err('dailyRate')} className={cn(STAFF_FIELD, err('dailyRate') && 'border-red-400')} />
                  <FieldError>{err('dailyRate')}</FieldError>
                </SField>
              )}
              {/* Total salary calculator — pro-rated from the hire date for the
                  month they actually join, so a mid-month start is not overpaid. */}
              <SField label={`Total salary (${payProjection.monthLabel})`}>
                <div
                  title={payProjection.detail}
                  className={cn(STAFF_CONTROL_H, 'flex flex-col justify-center rounded-lg border border-gray-200 bg-gray-50 px-3')}
                >
                  <span className="text-[13px] font-semibold tabular-nums leading-tight text-gray-900">
                    {rupees(payProjection.monthTotal)}
                    {payProjection.isPartial && (
                      <span className="ml-1.5 align-middle text-[9px] font-semibold uppercase tracking-wide text-amber-600">
                        pro-rata
                      </span>
                    )}
                  </span>
                  <span className="truncate text-[10px] leading-tight text-gray-500">{payProjection.caption}</span>
                </div>
              </SField>
            </div>

            {/* Optional details */}
            <div className="grid grid-cols-3 gap-3">
              <SField label="Email">
                <Input id="sf-email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="name@restaurant.pk" aria-invalid={!!err('email')} className={cn(STAFF_FIELD, err('email') && 'border-red-400')} />
                <FieldError>{err('email')}</FieldError>
              </SField>
              <SField label="Sick leaves">
                <Input id="sf-sickleave" type="number" min={0} step={1} value={form.sickLeaveQuota ?? ''} onChange={(e) => set('sickLeaveQuota', e.target.value === '' ? undefined : Number(e.target.value))} placeholder={`Blank = company ${attPolicy.leaveQuota.sick}`} className={STAFF_FIELD} />
              </SField>
              <SField label="ID proof number">
                <Input id="sf-idproof" value={form.idProof ?? ''} onChange={(e) => set('idProof', e.target.value)} placeholder="CNIC / passport no." className={STAFF_FIELD} />
              </SField>
            </div>

            {(() => {
              const allOn = WEEK_DAYS.every((d) => form.daysAvailable.includes(d));

              return (
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-600">
                      Available days
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          daysAvailable: allOn ? [] : [...WEEK_DAYS],
                        }))
                      }
                      aria-pressed={allOn}
                      className={cn(
                        'rounded-sm border border-black bg-black px-3 py-1 text-[11px] font-medium text-white shadow-sm transition-all duration-150 hover:bg-gray-800 hover:shadow-md active:scale-[0.98]',
                      )}
                    >
                      {allOn ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <div className="rounded-xl border border-gray-200 bg-gray-50/50 p-2.5">
                    <div className="grid grid-cols-7 gap-1.5">
                      {WEEK_DAYS.map((d) => {
                        const on = form.daysAvailable.includes(d);
                        const fullDayLabel =
                          ({
                            Mon: 'Monday',
                            Tue: 'Tuesday',
                            Wed: 'Wednesday',
                            Thu: 'Thursday',
                            Fri: 'Friday',
                            Sat: 'Saturday',
                            Sun: 'Sunday',
                          } as Record<string, string>)[d] ?? d;
                        return (
                          <button
                            key={d}
                            type="button"
                            onClick={() => toggleDay(d)}
                            aria-pressed={on}
                            aria-label={fullDayLabel}
                            className={cn(
                              'flex items-center justify-center rounded-lg border py-2 text-[12px] font-medium transition-all duration-150',
                              on
                                ? 'border-black bg-black text-white shadow-sm'
                                : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400 hover:text-gray-900',
                            )}
                          >
                            {fullDayLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        {/* Footer — mirrors the New Product dialog */}
        <div className="flex items-center justify-end gap-2.5 border-t border-gray-100 bg-gray-50/60 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-[12px] font-normal text-gray-700 transition-colors hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={showErrors && !isValid}
            className="rounded-lg bg-black px-5 py-2 text-[12px] font-normal text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {editing ? 'Save Changes' : 'Add Staff'}
          </button>
        </div>
      </div>
    </div>
  );
}
