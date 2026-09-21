'use client';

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

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Search,
  Plus,
  Phone,
  Mail,
  ChevronDown,
  ChevronUp,
  Pencil,
  CalendarDays,
  MessageSquare,
  UserX,
  Wallet,
  CheckCircle2,
  LogIn,
  LogOut,
  Download,
  X,
  ShieldCheck,
  Users,
  Trash2,
  AlertTriangle,
  TrendingUp,
  Coins,
  ChevronLeft,
  ChevronRight,
  Check as Check2,
  Ban,
  UserCog,
  Lock,
  Plane,
  History,
  Eye,
  EyeOff,
  Copy,
  Zap,
  Layers,
} from 'lucide-react';
import {
  ROLE_META,
  ROLE_ORDER,
  STATUS_META,
  ATT_STATUS_META,
  FALLBACK_ROLE_META,
  PERMISSIONS,
  WEEK_DAYS,
  LEAVE_TYPE_META,
  LEAVE_STATUS_META,
  ADJUSTMENT_META,
  STANDARD_DAY_HOURS,
  DEFAULT_LATENESS_RULE,
  PAY_TYPE_LABEL,
  RATE_LABEL,
  rateOf,
  rateDisplay,
  ROLE_TAG_META,
  ROLE_TAG_LIST,
  roleTagOf,
  roleTagKeyOf,
  roleDescriptionOf,
  roleDefaultPayOf,
  type RoleTagKey,
  type RoleTagMeta,
  type RoleOverride,
  PAYMENT_METHOD_LABEL,
  INITIAL_SHIFT_TEMPLATES,
  SHIFT_BANDS,
  SHIFT_BAND_MAP,
  SHIFT_SECTIONS,
  ROLE_COLOR_LIST,
  bandForTimes,
  type ShiftBand,
  type ShiftBandKey,
  fullName,
  initials,
  rupees,
  todayISO,
  weekdayOf,
  periodOf,
  periodLabel,
  validateStaffForm,
  roleUsesPin,
  staffShiftIds,
  type StaffMember,
  type RoleKey,
  type StaffStatus,
  type EmploymentType,
  type Shift,
  type ShiftTemplate,
  type AttendanceRecord,
  type AttendanceStatus,
  type AttendanceEdit,
  type CustomRole,
  type RoleMeta,
  type Permission,
  type LeaveRequest,
  type LeaveType,
  type LeaveStatus,
  type PayrollAdjustment,
  type AdjustmentType,
  type PayrollRun,
  type FinalizedLine,
  type PaymentMethod,
  type StaffErrors,
  type ActivityEntry,
  type LatenessRule,
  type LateSlab,
  isDeleteProtected,
} from './staff-data';
import {
  useStaff,
  usePermissions,
  useShifts,
  useShiftTemplates,
  usePreviousWeekShifts,
  usePayrollRuns,
  useAttendance,
  useCashierDetached,
  useCustomRoles,
  useRoleOverrides,
  useLeave,
  useAdjustments,
  usePaidLedger,
  useCurrentUserId,
  useActivity,
  setStaff,
  setPermissions,
  setShifts,
  setShiftTemplates,
  setPreviousWeekShifts,
  setPayrollRuns,
  setAttendance,
  setCashierDetached,
  setCustomRoles,
  setRoleOverrides,
  setLeave,
  setAdjustments,
  setPaidLedger,
  setCurrentUserId,
  logActivity,
  weeklyHoursFor,
  WORKING_DAYS_PER_MONTH,
  shiftHours,
  effectiveShiftHours,
  attendanceStatsFor,
  roleHasPermission,
  permsForRole,
  conflictingShifts,
  coverageByDay,
  periodStatsFor,
  isOnPaidLeave,
  payrollFor,
  payrollForScope,
  monthScope,
  rangeScope,
  type PayrollScope,
  paidKey,
  payrollCSV,
  downloadText,
  useLatenessRule,
  setLatenessRule,
  type PayrollLine,
} from '@/lib/staff-store';
import {
  dayBasisFor,
  dayCutLabel,
  lateDayCut,
  lateDeductionFor,
  lateLabel,
  minutesLate,
  plannedHoursOf,
  plannedOf,
  resolveWindow,
  slabRangeLabel,
  stampLateness,
} from '@/lib/attendance-rule';
   import { Button } from '@/components/ui/button';
  import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  CleanEmployeeTable,
  type EmployeeRowMeta,
} from '@/components/staff/clean-employee-table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Calendar } from '@/components/ui/calendar';
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from '@/components/ui/popover';
import { format, parseISO } from 'date-fns';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import type { ShiftDefinition } from '@/lib/pos-store';
import { useShiftWindows, setShiftWindowEnabled, getShiftWindowEnabled, setShiftWindowManager, toShiftDefinition, minToHhmm, type ShiftWindow } from '@/lib/shift-windows';
import { canApprove } from '@/lib/session-store';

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

type TabId = 'all' | 'schedule' | 'attendance' | 'payroll';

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
function Dropdown({
  label,
  icon,
  value,
  children,
}: {
  label?: string;
  icon?: React.ReactNode;
  value: React.ReactNode;
  width?: string;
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
        className="flex shrink-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 shadow-sm transition-all duration-150 hover:border-gray-300 hover:bg-gray-50 hover:shadow active:scale-[0.97]"
      >
        {icon}
        {label && <span className="font-semibold">{label}</span>}
        <span className="font-semibold">{value}</span>
        <ChevronDown className={cn('chevron h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-max min-w-full rounded-[7px] border border-gray-300 bg-white py-1 shadow-lg">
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
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        showCloseButton={!cashierHeader}
        className={cn(
          'flex flex-col gap-0 p-0',
          overflowVisible ? 'overflow-visible' : 'overflow-hidden',
          productSize
            ? 'h-[640px] max-h-[calc(100vh-2rem)] w-[880px] max-w-[calc(100vw-2rem)] sm:max-w-[880px]'
            : cn('max-h-[88vh]', wide ? 'sm:max-w-2xl' : 'sm:max-w-md'),
        )}
      >
        {cashierHeader ? (
          <DialogHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-none bg-black px-4 py-[15px] text-left shadow-none [&]:border-0">
            <div className="flex flex-col gap-0.5">
              <DialogTitle className="text-[14px] font-bold text-white">{title}</DialogTitle>
              {subtitle && <DialogDescription className="text-xs text-gray-300">{subtitle}</DialogDescription>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="text-lg leading-none text-white transition-colors hover:text-gray-300"
            >
              ✕
            </button>
          </DialogHeader>
        ) : (
          <DialogHeader className="px-5 pt-5 text-left">
            <DialogTitle className="text-base font-bold">{title}</DialogTitle>
            {subtitle && <DialogDescription className="text-xs">{subtitle}</DialogDescription>}
          </DialogHeader>
        )}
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

export default function StaffManagement({ initialTab = 'all' }: { initialTab?: TabId }) {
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

  // Deactivate ≠ delete: flip a member between active and inactive. Inactive
  // staff are kept in history but hidden from Attendance, Payroll and the
  // Schedule roster (those tabs already filter on status !== 'inactive').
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

  const detailStaff = staff.find((s) => s.id === detailId) ?? null;

  return (
    <>
      {initialTab === 'all' && (
        <AllStaffTab staff={staff} metaFor={metaFor} onEdit={openEdit} onOpen={(id) => openStaff(id)} onDelete={deleteStaff} canManage={canManage} canDelete={canDelete} />
      )}
      {initialTab === 'schedule' && <ScheduleTab staff={staff} metaFor={metaFor} />}
      {initialTab === 'attendance' && <AttendanceTab staff={staff} metaFor={metaFor} onOpenStaff={(id, period) => openStaff(id, 'attendance', period)} />}
      {initialTab === 'payroll' && <PayrollTab staff={staff} metaFor={metaFor} />}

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
  onEdit,
  onOpen,
  onDelete,
  canManage,
  canDelete,
}: {
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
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
      if (q && !`${fullName(s)} ${s.email} ${s.phone} ${metaFor(s.role).label}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [staff, query, roleFilter, statusFilter, payFilter, cashierOnly, metaFor]);

  const activeCount = staff.filter((s) => s.status === 'active').length;
  const onClock = staff.filter((s) => s.clockedIn).length;

  // Roster-level KPI rollup for the list view's summary cards — aggregated from
  // the same shared stores each row reads, so the totals always match the table.
  const listKpis = useMemo(() => {
    let hours = 0;
    let net = 0;
    let present = 0;
    let recorded = 0;
    const month = todayISO().slice(0, 7);
    filtered.forEach((s) => {
      hours += weeklyHoursFor(s.id, shifts);
      net += payrollFor(s, attendance, adjustments, leave, month).net;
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
  }, [filtered, shifts, attendance, adjustments, leave]);

  const listSummary = [
    { label: 'Employees', value: String(filtered.length), sub: `${activeCount} active · ${onClock} on the clock`, icon: Users },
    { label: 'Scheduled Hours', value: `${listKpis.hours} h`, sub: 'This week, all shown', icon: Clock },
    { label: 'Attendance', value: listKpis.rate === null ? '—' : `${listKpis.rate}%`, sub: listKpis.recorded > 0 ? `${listKpis.present}/${listKpis.recorded} present` : 'No records yet', icon: TrendingUp },
    { label: 'Net Pay', value: rupees(listKpis.net), sub: 'This month, all shown', icon: Wallet },
  ];

  return (
    <Screen>
      <div className="flex h-full min-h-0 flex-col gap-5">
        <div className="grid w-full shrink-0 grid-cols-4 gap-2">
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

          <Dropdown label={roleFilter === 'all' ? undefined : 'Role'} value={roleFilter === 'all' ? 'All Roles' : metaFor(roleFilter).label}>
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

          <Dropdown label={statusFilter === 'all' ? undefined : 'Status'} width="w-44" value={statusFilter === 'all' ? 'All Status' : STATUS_META[statusFilter].label}>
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

          <Dropdown label={payFilter === 'all' ? undefined : 'Pay type'} width="w-44" value={payFilter === 'all' ? 'All Pay Types' : PAY_TYPE_LABEL[payFilter]}>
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

        </div>

        <CleanEmployeeTable
          staff={staff}
          meta={(() => {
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
          })()}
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
              <Trash2 className="h-4 w-4" /> Delete permanently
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
            <Pencil className="h-4 w-4" />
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
            <Pencil className="h-3.5 w-3.5" />
          </IconBtn>
          {onDelete && (
            <IconBtn label={`Delete ${label}`} danger onClick={onDelete}>
              <Trash2 className="h-3.5 w-3.5" />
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
              <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit Role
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
              <Trash2 className="h-4 w-4" /> Delete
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
    <Screen>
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
              <Trash2 className="h-4 w-4" /> Delete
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

/* ================================================================== */
/* TAB 4 — ATTENDANCE                                                  */
/* ================================================================== */

function nowClock() {
  return new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function shiftDate(iso: string, deltaDays: number): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}
function prettyDate(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}
// Shift a "YYYY-MM" period key by a number of months (used by the Monthly
// Attendance Summary's month stepper).
function shiftMonth(period: string, deltaMonths: number): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(y, (m - 1) + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/* ---------------------- Attendance screen scaffolding --------------------- */

/**
 * One titled block of the Attendance screen. Each section used to style its own
 * heading — and the day sheet, the block managers look at first, had none at
 * all — so every block now takes its caption, the period it actually covers,
 * and an optional control slot from here instead.
 */
function AttSection({
  title,
  hint,
  actions,
  children,
  className,
}: {
  title: string;
  hint?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('shrink-0 rounded-2xl bg-white p-4 ring-1 ring-gray-200', className)}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-900">{title}</p>
          {hint && <p className="mt-1 text-[11px] text-gray-400">{hint}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Caption for a control in the period bar. The day and month steppers are two
 *  independent windows over two different tables; naming each is what stops the
 *  page reading like one ambiguous date picker. */
function AttCaption({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-500">{label}</span>
      {children}
    </div>
  );
}

/** Shared period-stepper chrome so the day and month controls are identical. */
function AttStepButton({
  onClick,
  label,
  children,
}: {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-8 w-8 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900"
    >
      {children}
    </button>
  );
}

/** The ladder spelled out in one line — quoted by every screen that prints a
 *  figure derived from it, so a number is never shown without its rule. */
function ruleSummaryText(rule: LatenessRule): string {
  return `${rule.graceMin} min grace · ${rule.slabs
    .map((s, i) => `${slabRangeLabel(rule, i)} = ${dayCutLabel(s.dayCut)}`)
    .join(' · ')}`;
}

function AttendanceTab({
  staff,
  metaFor,
  onOpenStaff,
}: {
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  /** Opens the shared staff drawer on this employee's priced month. */
  onOpenStaff: (id: string, period: string) => void;
}) {
  const attendance = useAttendance();
  const shifts = useShifts();
  const leave = useLeave();
  const adjustments = useAdjustments();
  const canSchedule = useCan('Manage Schedule');
  const canManageStaff = useCan('Manage Staff');
  const [date, setDate] = useState<string>(todayISO());
  // Month the rollup is scoped to ("YYYY-MM").
  const [month, setMonth] = useState<string>(periodOf(todayISO()));
  const [view, setView] = useState<'day' | 'month' | 'leave'>('day');
  const [ruleOpen, setRuleOpen] = useState(false);
  const [staffFilter, setStaffFilter] = useState<'all' | string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AttendanceStatus>('all');
  const [manualOpen, setManualOpen] = useState(false);
  const [editingRec, setEditingRec] = useState<AttendanceRecord | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const byId = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const rule = useLatenessRule();
  const windows = useShiftWindows();

  // All records scoped to the selected day, then optionally filtered.
  const dayRecords = attendance.filter((a) => a.date === date);
  const rows = dayRecords.filter(
    (a) => (staffFilter === 'all' || a.staffId === staffFilter) && (statusFilter === 'all' || a.status === statusFilter),
  );

  /**
   * What one day cost the business: the lateness ladder's cut, or a whole day
   * for an unpaid absence. Late and absent never both charge — an absent row
   * has no clock-in, and payroll's absence deduction already owns that day.
   */
  const dayCutOf = (s: StaffMember, a: AttendanceRecord) => {
    const late = lateDeductionFor(s, a, rule);
    if (late > 0) {
      return {
        amount: late,
        why: `${lateLabel(a.lateMinutes ?? 0)} — ${dayCutLabel(lateDayCut(a.lateMinutes ?? 0, rule))} cut`,
      };
    }
    const unpaid =
      (a.status === 'absent' || a.status === 'leave') && !isOnPaidLeave(s.id, a.date, leave);
    if (unpaid) return { amount: dayBasisFor(s, plannedHoursOf(a)), why: 'Full day not worked' };
    return { amount: 0, why: '' };
  };

  const present = dayRecords.filter((a) => a.status !== 'absent').length;
  const late = dayRecords.filter((a) => a.status === 'late').length;
  const absent = dayRecords.filter((a) => a.status === 'absent').length;
  const dayLateMinutes = dayRecords.reduce((sum, a) => sum + (a.lateMinutes ?? 0), 0);
  const dayTotals = dayRecords.reduce(
    (acc, a) => {
      const s = byId.get(a.staffId);
      if (s) acc.cut += dayCutOf(s, a).amount;
      return acc;
    },
    { cut: 0 },
  );

  const weekday = weekdayOf(date);
  const pendingLeave = leave.filter((l) => l.status === 'pending');

  // Monthly attendance rollup, per active staff member, for the selected month.
  // Reuses the SAME payroll engine the Payroll tab runs on, so "days present",
  // the lateness ladder and the salary cut for absences stay perfectly in sync
  // across screens:
  //   • present  — days actually worked (full + half-day equivalents)
  //   • absent   — days marked absent (unpaid → salary of that day is cut)
  //   • leave    — days on leave, split into paid (no cut) vs unpaid (cut)
  //   • late     — minutes late across the month, and what the ladder charges
  const monthRows = useMemo(() => {
    return staff
      .filter((s) => s.status !== 'inactive')
      .map((s) => {
        const stats = periodStatsFor(s.id, attendance, month);
        const line = payrollFor(s, attendance, adjustments, leave, month, rule);
        // Split the month's leave days into paid (protected) vs unpaid (cut).
        const mine = attendance.filter((a) => a.staffId === s.id && periodOf(a.date) === month);
        const paidLeaveDays = mine.filter((a) => a.status === 'leave' && isOnPaidLeave(s.id, a.date, leave)).length;
        const unpaidLeaveDays = stats.leaveDays - paidLeaveDays;
        const perDay = dayBasisFor(s, STANDARD_DAY_HOURS);
        return { s, stats, line, paidLeaveDays, unpaidLeaveDays, perDay };
      })
      .sort(
        (a, b) =>
          b.line.absentDeduction + b.line.lateDeduction - (a.line.absentDeduction + a.line.lateDeduction) ||
          fullName(a.s).localeCompare(fullName(b.s)),
      );
  }, [staff, attendance, adjustments, leave, month, rule]);

  // Month-wide totals for the summary header chips.
  const monthTotals = monthRows.reduce(
    (acc, r) => {
      acc.present += r.stats.workedDays;
      acc.absent += r.stats.absent;
      acc.leave += r.stats.leaveDays;
      acc.lateMinutes += r.stats.lateMinutes;
      acc.absentCut += r.line.absentDeduction;
      acc.lateCut += r.line.lateDeduction;
      return acc;
    },
    { present: 0, absent: 0, leave: 0, lateMinutes: 0, absentCut: 0, lateCut: 0 },
  );

  // Schedule ↔ attendance reconciliation for the selected day: compare who was
  // scheduled (from the roster) against who actually clocked in, flagging
  // "no-show" (scheduled, never clocked in) and "unscheduled" (worked without a
  // shift) so scheduled vs worked hours can be judged at a glance.
  const reconciliation = useMemo(() => {
    const scheduledHoursBy = new Map<string, number>();
    shifts
      .filter((sh) => sh.day === weekday)
      .forEach((sh) => scheduledHoursBy.set(sh.staffId, (scheduledHoursBy.get(sh.staffId) ?? 0) + shiftHours(sh.start, sh.end)));
    const recBy = new Map(dayRecords.map((a) => [a.staffId, a]));
    const ids = new Set<string>([...scheduledHoursBy.keys(), ...dayRecords.map((a) => a.staffId)]);
    const out: { staffId: string; scheduledHours: number; workedHours: number; flag: 'ok' | 'no-show' | 'unscheduled' }[] = [];
    for (const id of Array.from(ids)) {
      if (byId.get(id)?.status === 'inactive') continue;
      const scheduled = scheduledHoursBy.get(id) ?? 0;
      const isScheduled = scheduledHoursBy.has(id);
      const rec = recBy.get(id);
      const didWork = !!rec?.clockIn;
      const workedHours = didWork ? rec!.totalHours : 0;
      const flag: 'ok' | 'no-show' | 'unscheduled' = !isScheduled && didWork ? 'unscheduled' : isScheduled && !didWork ? 'no-show' : 'ok';
      out.push({ staffId: id, scheduledHours: scheduled, workedHours, flag });
    }
    // Flagged rows first, then by name for stability.
    return out.sort((a, b) => {
      const rank = (f: string) => (f === 'ok' ? 1 : 0);
      if (rank(a.flag) !== rank(b.flag)) return rank(a.flag) - rank(b.flag);
      return (byId.get(a.staffId) ? fullName(byId.get(a.staffId)!) : '').localeCompare(byId.get(b.staffId) ? fullName(byId.get(b.staffId)!) : '');
    });
  }, [shifts, dayRecords, weekday, byId]);

  const noShows = reconciliation.filter((r) => r.flag === 'no-show').length;
  const exceptions = reconciliation.filter((r) => r.flag !== 'ok' && byId.has(r.staffId));

  // Generate the day's roll from the published schedule: every staff member
  // scheduled to work this weekday who has no record yet gets a pending
  // (absent-until-clocked-in) row so managers can clock them in/out. Each row is
  // stamped with the shift it was generated for, so even a no-show carries the
  // planned hours its absence is priced against.
  const generateRoll = () => {
    const scheduledIds = new Set(shifts.filter((sh) => sh.day === weekday).map((sh) => sh.staffId));
    const existing = new Set(dayRecords.map((a) => a.staffId));
    const toAdd = [...scheduledIds].filter((id) => !existing.has(id) && byId.get(id)?.status !== 'inactive');
    if (toAdd.length === 0) return;
    const created: AttendanceRecord[] = toAdd.flatMap((id, i) => {
      const member = byId.get(id);
      if (!member) return [];
      const rec: AttendanceRecord = {
        id: `a-${Date.now()}-${i}`,
        staffId: id,
        date,
        clockIn: null,
        clockOut: null,
        totalHours: 0,
        status: 'absent',
        note: 'From schedule',
      };
      return [stampLateness(member, rec, windows, rule)];
    });
    setAttendance((prev) => [...created, ...prev]);
    logActivity('Generated attendance roll', `${prettyDate(date)} · ${created.length} scheduled`);
  };

  // Create OR update an attendance record (the dialog serves both). Every write
  // is re-stamped against the member's own shift window, so a hand-entered row
  // is judged by the same planned start as an automatic one. Editing also
  // re-syncs the live "on the clock" flag so the green pulse stays honest.
  const submitEntry = (raw: AttendanceRecord) => {
    const member = byId.get(raw.staffId);
    const rec = member ? stampLateness(member, raw, windows, rule) : raw;
    const isEdit = attendance.some((a) => a.id === rec.id);
    setAttendance((prev) => (isEdit ? prev.map((a) => (a.id === rec.id ? rec : a)) : [rec, ...prev]));
    if (rec.date === todayISO()) {
      const onClock = !!rec.clockIn && !rec.clockOut;
      setStaff((prev) => prev.map((s) => (s.id === rec.staffId ? { ...s, clockedIn: onClock } : s)));
    }
    const m = byId.get(rec.staffId);
    logActivity(isEdit ? 'Edited attendance' : 'Added attendance', `${m ? fullName(m) : rec.staffId} · ${prettyDate(rec.date)}`);
    setManualOpen(false);
    setEditingRec(null);
  };

  // Delete an attendance row — also clears the live clock flag if the removed
  // record was today's open shift. Fixes accidental "Generate Roll" rows too.
  const deleteRecord = (rec: AttendanceRecord) => {
    setAttendance((prev) => prev.filter((a) => a.id !== rec.id));
    if (rec.date === todayISO() && rec.clockIn && !rec.clockOut) {
      setStaff((prev) => prev.map((s) => (s.id === rec.staffId ? { ...s, clockedIn: false } : s)));
    }
    const m = byId.get(rec.staffId);
    logActivity('Deleted attendance', `${m ? fullName(m) : rec.staffId} · ${prettyDate(rec.date)}`);
  };

  const openEditRecord = (rec: AttendanceRecord) => {
    setEditingRec(rec);
    setManualOpen(true);
  };
  const openManual = () => {
    setEditingRec(null);
    setManualOpen(true);
  };

  // Create a pending leave request from the Attendance tab; it lands in the
  // approve/reject panel below and feeds payroll once approved + paid.
  const addLeave = (req: LeaveRequest) => {
    setLeave((prev) => [req, ...prev]);
    const m = byId.get(req.staffId);
    logActivity('Requested leave', `${m ? fullName(m) : req.staffId} · ${LEAVE_TYPE_META[req.type].label} · ${req.from} → ${req.to}`);
    setLeaveOpen(false);
  };

  const setLeaveStatus = (id: string, status: LeaveStatus) => {
    const req = leave.find((l) => l.id === id);
    setLeave((prev) => prev.map((l) => (l.id === id ? { ...l, status } : l)));
    if (req) {
      const m = byId.get(req.staffId);
      logActivity(status === 'approved' ? 'Approved leave' : 'Rejected leave', `${m ? fullName(m) : req.staffId} · ${LEAVE_TYPE_META[req.type].label}`);
    }
  };

  // Clock actions also flip the staff member's live "on the clock" flag so the
  // green pulse shows across every screen.
  const clockIn = (rec: AttendanceRecord) => {
    const member = byId.get(rec.staffId);
    if (!member) return;
    // Judged against the window they are actually on today, not the start time
    // cached on their profile — and the minutes land on the record, which is
    // what the payroll ladder then prices.
    const stamped = stampLateness(
      member,
      { ...rec, clockIn: nowClock(), status: rec.status === 'absent' ? 'on-time' : rec.status },
      windows,
      rule,
    );
    setAttendance((prev) => prev.map((a) => (a.id === rec.id ? stamped : a)));
    setStaff((prev) => prev.map((s) => (s.id === rec.staffId ? { ...s, clockedIn: true } : s)));
  };
  const clockOut = (rec: AttendanceRecord) => {
    setAttendance((prev) =>
      prev.map((a) => {
        if (a.id !== rec.id || !a.clockIn) return a;
        const [ih, im] = a.clockIn.split(':').map(Number);
        const out = nowClock();
        const [oh, om] = out.split(':').map(Number);
        let mins = oh * 60 + om - (ih * 60 + im);
        if (mins < 0) mins += 24 * 60;
        return { ...a, clockOut: out, totalHours: Math.round((mins / 60) * 10) / 10 };
      }),
    );
    setStaff((prev) => prev.map((s) => (s.id === rec.staffId ? { ...s, clockedIn: false } : s)));
  };

  /** "3h 05m" / "42 min" — a duration read out of a minutes total. */
  const minLabel = (min: number) => {
    if (!min) return '0 min';
    const h = Math.floor(min / 60);
    const m = min % 60;
    if (!h) return `${m} min`;
    return m ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
  };

  // The ladder in one line, quoted wherever a figure from it appears, so nobody
  // has to open a settings screen to know what a 45-minute arrival costs.
  const ruleSummary = ruleSummaryText(rule);

  /* --------------------------------- KPIs --------------------------------- */
  // One card, divided cells — four loose boxes read as four unrelated widgets,
  // and these numbers only mean anything together.

  const VIEWS = [
    { key: 'day', label: 'Day' },
    { key: 'month', label: 'Month' },
    { key: 'leave', label: 'Leave' },
  ] as const;

  const kpis = {
    day: [
      {
        label: 'Present',
        value: String(present),
        sub: `${dayRecords.length} ${dayRecords.length === 1 ? 'record' : 'records'} on ${prettyDate(date)}`,
        icon: Users,
      },
      {
        label: 'Late',
        value: String(late),
        sub: dayLateMinutes ? `${minLabel(dayLateMinutes)} past the planned start` : 'Everyone inside the grace',
        icon: Clock,
      },
      {
        label: 'Absent',
        value: String(absent),
        sub: `${noShows} scheduled but never clocked in`,
        icon: UserX,
      },
      {
        label: 'Cut today',
        value: rupees(dayTotals.cut),
        sub: 'Lateness ladder and unpaid absence',
        icon: Wallet,
      },
    ],
    month: [
      {
        label: 'Days worked',
        value: monthTotals.present.toFixed(1),
        sub: `${periodLabel(month)} · all active staff`,
        icon: Users,
      },
      {
        label: 'Absent days',
        value: String(monthTotals.absent),
        sub: `${rupees(monthTotals.absentCut)} cut`,
        icon: UserX,
      },
      {
        label: 'Time late',
        value: minLabel(monthTotals.lateMinutes),
        sub: `${monthRows.filter((r) => r.stats.lateMinutes > rule.graceMin).length} staff beyond the grace`,
        icon: Clock,
      },
      {
        label: 'Cut this month',
        value: rupees(monthTotals.absentCut + monthTotals.lateCut),
        sub: `${rupees(monthTotals.lateCut)} of it lateness`,
        icon: Wallet,
      },
    ],
    leave: [
      {
        label: 'Pending',
        value: String(pendingLeave.length),
        sub: 'Awaiting a decision',
        icon: Clock,
      },
      {
        label: 'Approved',
        value: String(leave.filter((l) => l.status === 'approved').length),
        sub: 'Protected from absence cuts',
        icon: CheckCircle2,
      },
      {
        label: 'Rejected',
        value: String(leave.filter((l) => l.status === 'rejected').length),
        sub: 'Still expected on shift',
        icon: Ban,
      },
      {
        label: 'Requests',
        value: String(leave.length),
        sub: 'All time',
        icon: Plane,
      },
    ],
  }[view];

  return (
    <Screen>
      <div className="flex flex-col gap-4">
        {/* 1 · Toolbar. The view switch, the period it is scoped to, the filters
            and the actions all belong to the same question — "what am I looking
            at, and what can I do about it" — so they live in one bar. Filters
            only appear where they actually apply. */}
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <div className="flex items-center gap-0.5 rounded-lg bg-gray-100 p-0.5 text-sm">
            {VIEWS.map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => setView(v.key)}
                aria-pressed={view === v.key}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium transition-colors',
                  view === v.key ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-500 hover:text-gray-900',
                )}
              >
                {v.label}
                {v.key === 'leave' && pendingLeave.length > 0 && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-[10px] font-semibold',
                      view === 'leave' ? 'bg-white/25 text-white' : 'bg-gray-900 text-white',
                    )}
                  >
                    {pendingLeave.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          {view !== 'leave' && (
            <div className="h-6 w-px shrink-0 bg-gray-200" aria-hidden />
          )}

          {view === 'day' && (
            <div className="inline-flex items-center gap-1 rounded-lg bg-gray-100 p-0.5">
              <AttStepButton onClick={() => setDate((d) => shiftDate(d, -1))} label="Previous day">
                <ChevronLeft className="h-4 w-4" />
              </AttStepButton>
              <span className="inline-flex items-center gap-2 whitespace-nowrap px-2 text-sm font-medium text-gray-900">
                <CalendarDays className="h-4 w-4 text-gray-500" />
                {prettyDate(date)}
                {date === todayISO() && (
                  <span className="rounded-full bg-gray-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">Today</span>
                )}
              </span>
              <AttStepButton onClick={() => setDate((d) => shiftDate(d, 1))} label="Next day">
                <ChevronRight className="h-4 w-4" />
              </AttStepButton>
            </div>
          )}

          {view === 'month' && (
            <div className="inline-flex items-center gap-1 rounded-lg bg-gray-100 p-0.5">
              <AttStepButton onClick={() => setMonth((m) => shiftMonth(m, -1))} label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </AttStepButton>
              <span className="min-w-[9rem] whitespace-nowrap px-2 text-center text-sm font-medium text-gray-900">
                {periodLabel(month)}
              </span>
              <AttStepButton onClick={() => setMonth((m) => shiftMonth(m, 1))} label="Next month">
                <ChevronRight className="h-4 w-4" />
              </AttStepButton>
            </div>
          )}

          {view === 'day' && (
            <>
              <Dropdown label="Staff" value={staffFilter === 'all' ? 'All Staff' : fullName(byId.get(staffFilter)!)}>
                {(close) => (
                  <>
                    <MenuOption active={staffFilter === 'all'} onClick={() => { setStaffFilter('all'); close(); }}>
                      All Staff
                    </MenuOption>
                    {staff.map((s) => (
                      <MenuOption
                        key={s.id}
                        active={staffFilter === s.id}
                        onClick={() => { setStaffFilter(s.id); close(); }}
                      >
                        {fullName(s)}
                      </MenuOption>
                    ))}
                  </>
                )}
              </Dropdown>

              <Dropdown label="Status" value={statusFilter === 'all' ? 'All Status' : ATT_STATUS_META[statusFilter].label}>
                {(close) => (
                  <>
                    <MenuOption active={statusFilter === 'all'} onClick={() => { setStatusFilter('all'); close(); }}>
                      All Status
                    </MenuOption>
                    {(['present', 'on-time', 'late', 'half-day', 'leave', 'holiday', 'absent'] as AttendanceStatus[]).map((st) => (
                      <MenuOption key={st} active={statusFilter === st} onClick={() => { setStatusFilter(st); close(); }}>
                        <span className="flex items-center gap-2">
                          <span className={`h-1.5 w-1.5 rounded-full ${ATT_STATUS_META[st].dot}`} />
                          {ATT_STATUS_META[st].label}
                        </span>
                      </MenuOption>
                    ))}
                  </>
                )}
              </Dropdown>

              {(staffFilter !== 'all' || statusFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => { setStaffFilter('all'); setStatusFilter('all'); }}
                  className="text-xs font-medium text-gray-500 underline underline-offset-2 transition-colors hover:text-gray-900"
                >
                  Clear filters
                </button>
              )}
            </>
          )}

          {(date !== todayISO() || month !== periodOf(todayISO())) && view !== 'leave' && (
            <button
              type="button"
              onClick={() => {
                setDate(todayISO());
                setMonth(periodOf(todayISO()));
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-700 shadow-sm transition-colors hover:border-gray-300 hover:bg-gray-50"
            >
              <CalendarDays className="h-3.5 w-3.5 text-gray-400" />
              Jump to today
            </button>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRuleOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:border-gray-300 hover:bg-gray-50"
            >
              <Clock className="h-3.5 w-3.5" />
              Lateness rule
            </button>
            {view === 'day' && canSchedule && (
              <>
                <button
                  type="button"
                  onClick={generateRoll}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-200"
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  Generate Roll
                </button>
                <button
                  type="button"
                  onClick={openManual}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-200"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Manual Entry
                </button>
              </>
            )}
            {(view === 'day' || view === 'leave') && canManageStaff && (
              <button
                type="button"
                onClick={() => setLeaveOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-200"
              >
                <Plane className="h-3.5 w-3.5" />
                Request Leave
              </button>
            )}
          </div>
        </div>

        {/* 2 · The numbers. */}
        <div className="grid shrink-0 grid-cols-2 divide-gray-200 rounded-xl border border-gray-200 bg-white shadow-sm sm:divide-x xl:grid-cols-4">
          {kpis.map((c) => (
            <div key={c.label} className="flex flex-col gap-1 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-500">{c.label}</p>
                <c.icon className="h-3.5 w-3.5 text-gray-400" />
              </div>
              <p className="text-2xl font-bold tabular-nums text-gray-900">{c.value}</p>
              <p className="text-xs text-gray-500">{c.sub}</p>
            </div>
          ))}
        </div>

        {/* 3 · One view at a time. */}
        {view === 'day' && (
          <div className="flex flex-col gap-4">
            <AttSection
              title="Daily attendance sheet"
              hint={`${prettyDate(date)} · ${dayRecords.length} of ${staff.filter((s) => s.status !== 'inactive').length} active staff recorded`}
              actions={
                <button
                  type="button"
                  onClick={() => setRuleOpen(true)}
                  className="text-left text-[11px] text-gray-400 transition-colors hover:text-gray-700"
                >
                  {ruleSummary}
                </button>
              }
            >
              <div className="max-h-[52vh] overflow-auto scrollbar-hide rounded-xl border border-gray-200">
                <table className="w-full border-collapse text-sm [&_tbody_td]:border [&_tbody_td]:border-gray-100 [&_thead_th]:border [&_thead_th]:border-gray-200">
                  <thead className="bg-gray-100">
                    <tr>
                      <Th left>Staff</Th>
                      <Th>Shift</Th>
                      <Th>In → Out</Th>
                      <Th>Hours</Th>
                      <Th>Status</Th>
                      <Th>Late</Th>
                      <Th>Cut</Th>
                      <Th>Action</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => {
                      const s = byId.get(a.staffId);
                      if (!s) return null;
                      const m = ATT_STATUS_META[a.status];
                      const win = windows.find((w) => w.id === a.windowId) ?? resolveWindow(s, windows, a.clockIn);
                      const cut = dayCutOf(s, a);
                      const planned =
                        a.plannedStart && a.plannedEnd
                          ? `${a.plannedStart}–${a.plannedEnd}`
                          : win
                            ? `${minToHhmm(win.startMin)}–${minToHhmm(win.endMin)}`
                            : '—';
                      return (
                        <tr key={a.id} title={a.note || undefined} className="transition-colors hover:bg-gray-50">
                          <Td left>
                            <div className="flex items-center gap-2.5">
                              <StaffAvatar s={s} size="sm" metaFor={metaFor} />
                              <button
                                type="button"
                                onClick={() => onOpenStaff(s.id, periodOf(date))}
                                title={`Open ${fullName(s)}'s priced month`}
                                className="font-medium text-gray-900 underline-offset-2 hover:underline"
                              >
                                {fullName(s)}
                              </button>
                            </div>
                          </Td>
                          <Td className="whitespace-nowrap text-gray-600">
                            <span className="font-medium text-gray-900">{win?.name ?? 'Unassigned'}</span>
                            <span className="ml-1.5 text-[11px] tabular-nums text-gray-400">{planned}</span>
                          </Td>
                          <Td className="whitespace-nowrap tabular-nums text-gray-600">
                            {a.clockIn ? a.clockIn : '—'}
                            <span className="mx-1 text-gray-300">→</span>
                            {a.clockOut ?? '—'}
                          </Td>
                          <Td className="whitespace-nowrap">
                            <span className="font-semibold tabular-nums text-gray-900">{a.totalHours.toFixed(1)}h</span>
                            {a.totalHours > STANDARD_DAY_HOURS && (
                              <span className="ml-1.5 rounded-full bg-gray-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                +{(a.totalHours - STANDARD_DAY_HOURS).toFixed(1)}h OT
                              </span>
                            )}
                          </Td>
                          <Td>
                            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${m.badge}`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
                              {m.label}
                            </span>
                          </Td>
                          <Td className="tabular-nums">
                            {a.lateMinutes ? (
                              <span
                                className={cn(
                                  'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset',
                                  lateDayCut(a.lateMinutes, rule) > 0
                                    ? 'bg-amber-50 text-amber-700 ring-amber-200'
                                    : 'bg-gray-50 text-gray-500 ring-gray-200',
                                )}
                                title={lateDayCut(a.lateMinutes, rule) > 0
                                  ? `${dayCutLabel(lateDayCut(a.lateMinutes, rule))} cut`
                                  : `Inside the ${rule.graceMin} minute grace`}
                              >
                                {minLabel(a.lateMinutes)}
                              </span>
                            ) : (
                              <span className="text-gray-300">—</span>
                            )}
                          </Td>
                          <Td className="whitespace-nowrap tabular-nums">
                            {cut.amount > 0 ? (
                              <span
                                className="font-semibold text-rose-600 underline decoration-dotted decoration-rose-200 underline-offset-4"
                                title={cut.why}
                              >
                                −{rupees(cut.amount)}
                              </span>
                            ) : (
                              <span className="text-gray-300">—</span>
                            )}
                          </Td>
                          <Td>
                            <div className="flex items-center justify-center gap-1.5">
                              {!a.clockIn ? (
                                <Btn size="sm" onClick={() => clockIn(a)}><LogIn className="h-3.5 w-3.5" />Clock In</Btn>
                              ) : !a.clockOut ? (
                                <Btn size="sm" variant="ghost" onClick={() => clockOut(a)}><LogOut className="h-3.5 w-3.5" />Clock Out</Btn>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-xs text-gray-400"><CheckCircle2 className="h-3.5 w-3.5" />Done</span>
                              )}
                              {canSchedule && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditRecord(a)}
                                    className="flex h-7 w-7 items-center justify-center rounded-md bg-gray-100 text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900"
                                    aria-label={`Edit attendance for ${fullName(s)}`}
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deleteRecord(a)}
                                    className="flex h-7 w-7 items-center justify-center rounded-md bg-gray-100 text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600"
                                    aria-label={`Delete attendance for ${fullName(s)}`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </Td>
                        </tr>
                      );
                    })}
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-10 text-center text-sm text-gray-400">
                          {dayRecords.length === 0 ? (
                            <>
                              Nothing recorded for {prettyDate(date)}.{' '}
                              {canSchedule && (
                                <button
                                  type="button"
                                  onClick={generateRoll}
                                  className="font-medium text-gray-900 underline underline-offset-2"
                                >
                                  Generate the roll from the schedule
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              {dayRecords.length} {dayRecords.length === 1 ? 'record' : 'records'} this day are hidden by the
                              filters.{' '}
                              <button
                                type="button"
                                onClick={() => { setStaffFilter('all'); setStatusFilter('all'); }}
                                className="font-medium text-gray-900 underline underline-offset-2"
                              >
                                Clear filters
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Roster reconciliation answers the same question the sheet does, so
                  it closes the card as one line instead of opening a second table.
                  Only mismatches are named — a day where everyone rostered turned up
                  as planned has nothing worth a row. */}
              {reconciliation.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
                  {exceptions.length === 0 ? (
                    <span className="flex items-center gap-1.5 text-sm text-gray-500">
                      <CheckCircle2 className="h-3.5 w-3.5 text-gray-900" />
                      All {reconciliation.length} rostered for {weekday} clocked in as scheduled
                    </span>
                  ) : (
                    <>
                      <span className="text-sm font-medium text-gray-900">
                        {exceptions.length} mismatch{exceptions.length === 1 ? '' : 'es'} vs the {weekday} roster
                      </span>
                      {exceptions.map((r) => (
                        <span
                          key={r.staffId}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                            r.flag === 'no-show'
                              ? 'bg-red-50 text-red-600 ring-red-200'
                              : 'bg-amber-50 text-amber-700 ring-amber-200',
                          )}
                        >
                          {fullName(byId.get(r.staffId)!)}
                          <span className="font-normal opacity-70">
                            {r.flag === 'no-show' ? 'no-show' : `unscheduled ${r.workedHours.toFixed(1)}h`}
                          </span>
                        </span>
                      ))}
                    </>
                  )}
                </div>
              )}
            </AttSection>
          </div>
        )}

        {view === 'month' && (
          <AttSection
            title="Monthly rollup"
            hint={`${periodLabel(month)} · days worked, time late, and the salary each one cost`}
            actions={
              <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums text-gray-500">
                <span><strong className="text-gray-900">{monthTotals.present.toFixed(1)}</strong> days worked</span>
                <span><strong className="text-rose-600">{monthTotals.absent}</strong> absent</span>
                <span><strong className="text-violet-600">{monthTotals.leave}</strong> on leave</span>
                <span><strong className="text-amber-700">{minLabel(monthTotals.lateMinutes)}</strong> late</span>
                <span>Cut <strong className="text-rose-600">{rupees(monthTotals.absentCut + monthTotals.lateCut)}</strong></span>
              </div>
            }
          >
            <div className="max-h-[52vh] overflow-auto scrollbar-hide rounded-xl border border-gray-200">
              <table className="w-full border-collapse text-sm [&_tbody_td]:border [&_tbody_td]:border-gray-100 [&_thead_th]:border [&_thead_th]:border-gray-200">
                <thead className="bg-gray-100">
                  <tr>
                    <Th left>Staff</Th>
                    <Th>Present</Th>
                    <Th>Absent</Th>
                    <Th>On Leave</Th>
                    <Th>Late</Th>
                    <Th>Per-Day Pay</Th>
                    <Th>Salary Cut</Th>
                    <Th>Net Payable</Th>
                  </tr>
                </thead>
                <tbody>
                  {monthRows.map(({ s, stats, line, paidLeaveDays, unpaidLeaveDays, perDay }) => {
                    const totalCut = line.absentDeduction + line.lateDeduction;
                    return (
                      <tr key={s.id} className="transition-colors hover:bg-gray-50">
                        <Td left className="whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <StaffAvatar s={s} size="sm" metaFor={metaFor} />
                            <button
                              type="button"
                              onClick={() => onOpenStaff(s.id, month)}
                              title={`Open ${fullName(s)}'s priced ${periodLabel(month)}`}
                              className="font-medium text-gray-900 underline-offset-2 hover:underline"
                            >
                              {fullName(s)}
                            </button>
                            <span className="text-[11px] text-gray-400">
                              {PAY_TYPE_LABEL[s.employmentType]}
                              {s.employmentType === 'hourly' ? ` · ${rupees(s.hourlyRate)}/hr` : ''}
                            </span>
                          </div>
                        </Td>
                        <Td className="font-semibold tabular-nums text-gray-900">{stats.workedDays.toFixed(1)}</Td>
                        <Td className="tabular-nums">
                          {stats.absent > 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-600 ring-1 ring-inset ring-rose-200">
                              {stats.absent}
                            </span>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )}
                        </Td>
                        <Td className="tabular-nums">
                          {stats.leaveDays > 0 ? (
                            <span className="inline-flex flex-wrap items-center justify-center gap-1">
                              {paidLeaveDays > 0 && (
                                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                                  {paidLeaveDays} paid
                                </span>
                              )}
                              {unpaidLeaveDays > 0 && (
                                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-600 ring-1 ring-inset ring-rose-200">
                                  {unpaidLeaveDays} unpaid
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )}
                        </Td>
                        <Td className="whitespace-nowrap tabular-nums">
                          {stats.lateMinutes > 0 ? (
                            <>
                              <span className="font-semibold text-amber-700">{minLabel(stats.lateMinutes)}</span>
                              <span className="ml-1.5 text-[11px] text-gray-400">
                                on {stats.late} {stats.late === 1 ? 'day' : 'days'}
                              </span>
                            </>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )}
                        </Td>
                        <Td className="tabular-nums text-gray-600">{rupees(perDay)}</Td>
                        <Td className="whitespace-nowrap tabular-nums">
                          {totalCut > 0 ? (
                            <span
                              className="font-semibold text-rose-600 underline decoration-dotted decoration-rose-200 underline-offset-4"
                              title={[
                                line.absentDeduction > 0 ? `absence ${rupees(line.absentDeduction)}` : '',
                                line.lateDeduction > 0 ? `lateness ${rupees(line.lateDeduction)}` : '',
                              ].filter(Boolean).join(' · ')}
                            >
                              −{rupees(totalCut)}
                            </span>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )}
                        </Td>
                        <Td className="font-semibold tabular-nums text-gray-900">{rupees(line.net)}</Td>
                      </tr>
                    );
                  })}
                  {monthRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-sm text-gray-400">
                        No active staff to summarise for {periodLabel(month)}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-1.5 text-[11px] text-gray-400">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                Absent and unpaid-leave days each cost a full day; approved paid leave is protected. Lateness costs the
                ladder below, never both for the same day.
              </p>
              <button
                type="button"
                onClick={() => setRuleOpen(true)}
                className="text-[11px] text-gray-500 underline underline-offset-2 transition-colors hover:text-gray-900"
              >
                {ruleSummary}
              </button>
            </div>
          </AttSection>
        )}

        {view === 'leave' && (
          <AttSection
            title="Leave requests"
            hint="Approved and paid leave is never cut from salary"
            actions={
              pendingLeave.length > 0 ? (
                <span className="rounded-full bg-gray-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                  {pendingLeave.length} pending
                </span>
              ) : undefined
            }
          >
            {leave.length === 0 ? (
              <Empty>No leave requests.</Empty>
            ) : (
              <div className="flex flex-col gap-2">
                {leave.map((l) => {
                  const m = byId.get(l.staffId);
                  const st = LEAVE_STATUS_META[l.status];
                  return (
                    <div key={l.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-gray-50 px-3.5 py-3 text-sm">
                      {m && <StaffAvatar s={m} size="sm" metaFor={metaFor} />}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-gray-900">{m ? fullName(m) : l.staffId}</p>
                        <p className="text-xs text-gray-500">
                          {LEAVE_TYPE_META[l.type].label} · {l.from} → {l.to} · {l.paid ? 'Paid' : 'Unpaid'}
                          {l.reason ? ` · ${l.reason}` : ''}
                        </p>
                      </div>
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${st.badge}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                        {st.label}
                      </span>
                      {l.status === 'pending' && canManageStaff && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setLeaveStatus(l.id, 'approved')}
                            className="inline-flex items-center gap-1 rounded-lg bg-gray-900 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-black"
                          >
                            <Check2 className="h-3.5 w-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => setLeaveStatus(l.id, 'rejected')}
                            className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 text-xs font-semibold text-gray-600 transition-colors hover:bg-red-50 hover:text-red-600"
                          >
                            <Ban className="h-3.5 w-3.5" /> Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </AttSection>
        )}
      </div>

      <LatenessRuleDialog
        open={ruleOpen}
        onClose={() => setRuleOpen(false)}
        rule={rule}
        onSave={(next) => {
          setLatenessRule(next);
          logActivity('Updated lateness rule', `${next.graceMin} min grace · ${next.slabs.length} slabs`);
          setRuleOpen(false);
        }}
      />

      <ManualAttendanceDialog
        open={manualOpen}
        onClose={() => { setManualOpen(false); setEditingRec(null); }}
        staff={staff.filter((s) => s.status !== 'inactive')}
        metaFor={metaFor}
        date={date}
        existing={dayRecords}
        editing={editingRec}
        windows={windows}
        rule={rule}
        onSubmit={submitEntry}
      />

      <LeaveDialog
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        staff={staff.filter((s) => s.status !== 'inactive')}
        metaFor={metaFor}
        onSave={addLeave}
      />
    </Screen>
  );
}

/** The fractions a rung may charge. Quarters, because that is how a day that
 *  was half lost is spoken about. */
const CUT_OPTIONS: { v: number; label: string }[] = [
  { v: 0, label: 'None' },
  { v: 0.25, label: '¼' },
  { v: 0.5, label: '½' },
  { v: 0.75, label: '¾' },
  { v: 1, label: 'Full' },
];

// The house lateness ladder, editable. Deliberately shown as minutes → "what
// it costs" rather than percentages: an owner tunes a rule in the units they
// argue about at the till, not in decimals.
function LatenessRuleDialog({
  open,
  onClose,
  rule,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  rule: LatenessRule;
  onSave: (next: LatenessRule) => void;
}) {
  const [graceMin, setGraceMin] = useState(rule.graceMin);
  const [slabs, setSlabs] = useState(rule.slabs);

  useEffect(() => {
    if (open) {
      setGraceMin(rule.graceMin);
      setSlabs(rule.slabs.map((s) => ({ ...s })));
    }
  }, [open, rule]);

  const preview = (min: number) => dayCutLabel(lateDayCut(min, { graceMin, slabs }));
  const canSave = graceMin >= 0 && slabs.length > 0 && slabs.every((s) => s.upToMin > 0);
  // Saving clamps the top rung to a whole day, so an explicit "past" row only
  // earns its place while the ladder still stops short of one.
  const lastSlabUnderADay = (slabs[slabs.length - 1]?.upToMin ?? 0) < 1440;

  const patch = (i: number, next: Partial<LateSlab>) =>
    setSlabs((prev) => prev.map((s, j) => (j === i ? { ...s, ...next } : s)));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Lateness rule"
      subtitle="What arriving late costs, per day"
      wide
      cashierHeader
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => {
              setGraceMin(DEFAULT_LATENESS_RULE.graceMin);
              setSlabs(DEFAULT_LATENESS_RULE.slabs.map((s) => ({ ...s })));
            }}
            className="rounded-[7px]"
          >
            Restore defaults
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
            <Button
              onClick={() => canSave && onSave({ graceMin, slabs })}
              disabled={!canSave}
              className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90"
            >
              Save Rule
            </Button>
          </div>
        </>
      }
    >
      <div className="flex flex-col gap-5 [&_input]:rounded-[7px]">
        <div className="grid gap-1.5 sm:max-w-[16rem]">
          <Label>Grace — minutes still counted as on time</Label>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={0}
              max={120}
              value={String(graceMin)}
              onChange={(e) => setGraceMin(Math.max(0, Number(e.target.value) || 0))}
              className="tabular-nums"
            />
            <span className="text-sm text-gray-500">min</span>
          </div>
          <p className="text-[11px] text-gray-400">
            Arriving {graceMin + 1} minutes after the planned start is the first rung that charges.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-500">Ladder</p>
            <button
              type="button"
              onClick={() => setSlabs((prev) => [...prev, { upToMin: (prev[prev.length - 1]?.upToMin ?? 60) + 60, dayCut: 0.5 }])}
              disabled={slabs.length >= 6}
              className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 transition-colors hover:text-gray-900 disabled:text-gray-300"
            >
              <Plus className="h-3.5 w-3.5" /> Add rung
            </button>
          </div>
          <div className="flex flex-col gap-1.5">
            {slabs.map((s, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl bg-gray-50 px-3 py-2 text-sm">
                <span className="w-24 shrink-0 text-xs text-gray-500">
                  {slabRangeLabel({ graceMin, slabs }, i)}
                </span>
                <Input
                  type="number"
                  min={1}
                  value={String(s.upToMin)}
                  onChange={(e) => patch(i, { upToMin: Math.max(1, Number(e.target.value) || 0) })}
                  className="h-8 w-24 tabular-nums"
                />
                <span className="text-xs text-gray-400">min · cut</span>
                <div className="flex items-center gap-1">
                  {CUT_OPTIONS.map((c) => (
                    <button
                      key={c.v}
                      type="button"
                      onClick={() => patch(i, { dayCut: c.v })}
                      aria-pressed={s.dayCut === c.v}
                      className={cn(
                        'rounded-md px-2 py-1 text-xs font-medium transition-colors',
                        s.dayCut === c.v ? 'bg-gray-900 text-white' : 'bg-white text-gray-500 ring-1 ring-inset ring-gray-200 hover:text-gray-900',
                      )}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setSlabs((prev) => prev.filter((_, j) => j !== i))}
                  disabled={slabs.length <= 1}
                  aria-label={`Remove this rung`}
                  className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-gray-200 p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-500">Reads as</p>
          <div className="mt-2 flex flex-col gap-1 text-sm text-gray-600">
            <p>
              Under {graceMin + 1} min late —{' '}
              <strong className="text-gray-900">{preview(Math.max(0, graceMin - 1))}</strong>
            </p>
            {slabs.map((s, i) => (
              <p key={i}>
                {slabRangeLabel({ graceMin, slabs }, i)} —{' '}
                <strong className="text-gray-900">{preview(s.upToMin)}</strong>
              </p>
            ))}
            {lastSlabUnderADay && (
              <p>
                Past {slabs[slabs.length - 1]?.upToMin ?? 0} min —{' '}
                <strong className="text-gray-900">{preview(9999)}</strong>
              </p>
            )}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-gray-400">
            A cut is one day&apos;s pay at that member&apos;s own rate — monthly salary ÷ {WORKING_DAYS_PER_MONTH} days for
            salaried staff, their daily rate for daily-wage staff, and their hourly rate × the hours their shift plans for
            hourly staff. Judged against the shift window the day was worked, so a retuned shift never re-opens a past
            payslip. Absent days are charged by the absence rule and are never also charged as lateness.
          </p>
        </div>
      </div>
    </Modal>
  );
}

// Manual attendance entry — add a record for staff who were missed by the
// automatic roll, computing total hours (and thus overtime) from clock times.
function ManualAttendanceDialog({
  open,
  onClose,
  staff,
  metaFor,
  date,
  existing,
  editing,
  windows,
  rule,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  date: string;
  existing: AttendanceRecord[];
  editing: AttendanceRecord | null;
  windows: ShiftWindow[];
  rule: LatenessRule;
  onSubmit: (rec: AttendanceRecord) => void;
}) {
  const [staffId, setStaffId] = useState('');
  const [status, setStatus] = useState<AttendanceStatus>('on-time');
  const [clockIn, setClockIn] = useState('09:00');
  const [clockOut, setClockOut] = useState('17:00');
  const [note, setNote] = useState('');
  const [staffOpen, setStaffOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);

  useEffect(() => {
    if (open) {
      // Prefill from the record being edited, else start blank.
      setStaffId(editing?.staffId ?? '');
      setStatus(editing?.status ?? 'on-time');
      setClockIn(editing?.clockIn ?? '09:00');
      setClockOut(editing?.clockOut ?? '17:00');
      setNote(editing?.note ?? '');
      setStaffOpen(false);
      setStatusOpen(false);
    }
  }, [open, editing]);

  const selected = staff.find((s) => s.id === staffId);
  // Duplicate guard: another record for the same staff on this day (excluding
  // the record currently being edited).
  const alreadyLogged = !!staffId && existing.some((a) => a.staffId === staffId && a.id !== editing?.id);
  const isAbsent = status === 'absent';

  const totalHours = useMemo(() => {
    if (isAbsent) return 0;
    const [ih, im] = clockIn.split(':').map(Number);
    const [oh, om] = clockOut.split(':').map(Number);
    let mins = oh * 60 + om - (ih * 60 + im);
    if (mins < 0) mins += 24 * 60;
    return Math.round((mins / 60) * 10) / 10;
  }, [clockIn, clockOut, isAbsent]);

  const canSave = !!staffId && !alreadyLogged;

  // What saving this record would actually charge — the same resolution the
  // store stamps onto the row, previewed here so the entry is never a surprise.
  const win = selected ? resolveWindow(selected, windows, isAbsent ? null : clockIn) : undefined;
  const planned = win ? plannedOf(win) : undefined;
  const lateMin = planned && !isAbsent && clockIn ? minutesLate(clockIn, planned.start) : 0;
  const lateCut =
    selected && planned && lateMin > rule.graceMin
      ? dayBasisFor(selected, planned.hours) * lateDayCut(lateMin, rule)
      : 0;

  const submit = () => {
    if (!canSave) return;
    onSubmit({
      id: editing?.id ?? `a-${Date.now()}`,
      staffId,
      date: editing?.date ?? date,
      clockIn: isAbsent ? null : clockIn,
      clockOut: isAbsent ? null : clockOut,
      totalHours,
      status,
      note: note.trim() || undefined,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit Attendance' : 'Manual Attendance Entry'}
      subtitle={prettyDate(editing?.date ?? date)}
      wide
      cashierHeader
      overflowVisible
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={submit} disabled={!canSave} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">{editing ? 'Save Changes' : 'Add Record'}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 [&_input]:rounded-[7px]">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label>Staff member</Label>
            <div className="relative">
              <button
                type="button"
                onClick={() => { setStaffOpen((v) => !v); setStatusOpen(false); }}
                className="w-full cursor-pointer rounded-[7px] border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm font-medium text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                style={{ position: 'relative', zIndex: 10 }}
              >
                {selected ? (
                  <span className="flex items-center gap-2">
                    <span className={cn('h-1.5 w-1.5 rounded-full', metaFor(selected.role).dot)} />
                    {fullName(selected)}
                  </span>
                ) : (
                  <span className="text-gray-400">Select staff</span>
                )}
                <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${staffOpen ? 'rotate-180' : ''}`} />
              </button>
              {staffOpen && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-40 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg scrollbar-hide animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                  {staff.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => { setStaffId(s.id); setStaffOpen(false); }}
                      className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100', staffId === s.id ? 'bg-gray-100 font-medium' : 'text-black')}
                    >
                      <span className={cn('h-1.5 w-1.5 rounded-full', metaFor(s.role).dot)} />
                      {fullName(s)} <span className="text-gray-400">· {metaFor(s.role).label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Status</Label>
            <div className="relative">
              <button
                type="button"
                onClick={() => { setStatusOpen((v) => !v); setStaffOpen(false); }}
                className="w-full cursor-pointer rounded-[7px] border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm font-medium text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                style={{ position: 'relative', zIndex: 10 }}
              >
                {ATT_STATUS_META[status].label}
                <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${statusOpen ? 'rotate-180' : ''}`} />
              </button>
              {statusOpen && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                  {(['on-time', 'late', 'absent'] as AttendanceStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => { setStatus(st); setStatusOpen(false); }}
                      className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100', status === st ? 'bg-gray-100 font-medium' : 'text-black')}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${ATT_STATUS_META[st].dot}`} />
                      {ATT_STATUS_META[st].label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {!isAbsent && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label>Clock in</Label>
              <TimePicker value={clockIn} onChange={setClockIn} />
            </div>
            <div className="grid gap-1.5">
              <Label>Clock out</Label>
              <TimePicker value={clockOut} onChange={setClockOut} />
            </div>
          </div>
        )}

        {!isAbsent && (
          <div className="flex flex-col gap-2 rounded-xl bg-gray-50 p-3.5 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-gray-500">Working {win ? win.name : 'no assigned shift'}</span>
              <span className="tabular-nums text-gray-500">
                {planned ? `planned ${planned.start}–${planned.end}` : 'no shift window assigned'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-gray-500">Total hours</span>
              <span className="font-semibold tabular-nums text-gray-900">
                {totalHours.toFixed(1)}h
                {totalHours > STANDARD_DAY_HOURS && (
                  <span className="ml-2 rounded-full bg-gray-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                    +{(totalHours - STANDARD_DAY_HOURS).toFixed(1)}h OT
                  </span>
                )}
              </span>
            </div>
            {planned && (
              <div className="flex items-center justify-between gap-3 border-t border-gray-200 pt-2">
                <span className="text-gray-500">
                  {lateMin > rule.graceMin
                    ? `${lateLabel(lateMin)} — ${dayCutLabel(lateDayCut(lateMin, rule))} cut`
                    : lateMin === 0
                      ? 'On time — no cut'
                      : `${lateMin} min late, inside the ${rule.graceMin} min grace`}
                </span>
                <span className={cn('font-semibold tabular-nums', lateCut > 0 ? 'text-rose-600' : 'text-gray-900')}>
                  {lateCut > 0 ? `−${rupees(lateCut)}` : rupees(0)}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="grid gap-1.5">
          <Label htmlFor="att-note">Note</Label>
          <Input id="att-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note" />
        </div>

        {alreadyLogged && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-red-600">
            <AlertTriangle className="h-3.5 w-3.5" /> This staff member already has a record for {prettyDate(date)}.
          </p>
        )}
      </div>
    </Modal>
  );
}

// Request-leave dialog: create a pending leave request (staff, date range,
// type, paid/unpaid, reason). Lands in the approve/reject panel and — once
// approved + paid — protects salary from absence deductions in Payroll.
function LeaveDialog({
  open,
  onClose,
  staff,
  metaFor,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  onSave: (req: LeaveRequest) => void;
}) {
  const [staffId, setStaffId] = useState('');
  const [type, setType] = useState<LeaveType>('annual');
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  const [paid, setPaid] = useState(true);
  const [reason, setReason] = useState('');
  const [staffOpen, setStaffOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setStaffId('');
      setType('annual');
      setFrom(todayISO());
      setTo(todayISO());
      setPaid(true);
      setReason('');
      setStaffOpen(false);
      setTypeOpen(false);
    }
  }, [open]);

  const selected = staff.find((s) => s.id === staffId);
  const validRange = !!from && !!to && from <= to;
  const canSave = !!staffId && validRange;

  const submit = () => {
    if (!canSave) return;
    onSave({
      id: `lv-${Date.now()}`,
      staffId,
      type,
      from,
      to,
      reason: reason.trim(),
      status: 'pending',
      paid,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Request Leave"
      subtitle="Creates a pending request for approval."
      wide
      cashierHeader
      overflowVisible
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={submit} disabled={!canSave} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">Submit Request</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 [&_input]:rounded-[7px]">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label>Staff member</Label>
            <div className="relative">
              <button
                type="button"
                onClick={() => { setStaffOpen((v) => !v); setTypeOpen(false); }}
                className="w-full cursor-pointer rounded-[7px] border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm font-medium text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                style={{ position: 'relative', zIndex: 10 }}
              >
                {selected ? (
                  <span className="flex items-center gap-2">
                    <span className={cn('h-1.5 w-1.5 rounded-full', metaFor(selected.role).dot)} />
                    {fullName(selected)}
                  </span>
                ) : (
                  <span className="text-gray-400">Select staff</span>
                )}
                <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${staffOpen ? 'rotate-180' : ''}`} />
              </button>
              {staffOpen && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-40 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg scrollbar-hide animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                  {staff.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => { setStaffId(s.id); setStaffOpen(false); }}
                      className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100', staffId === s.id ? 'bg-gray-100 font-medium' : 'text-black')}
                    >
                      <span className={cn('h-1.5 w-1.5 rounded-full', metaFor(s.role).dot)} />
                      {fullName(s)} <span className="text-gray-400">· {metaFor(s.role).label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Type</Label>
            <div className="relative">
              <button
                type="button"
                onClick={() => { setTypeOpen((v) => !v); setStaffOpen(false); }}
                className="w-full cursor-pointer rounded-[7px] border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm font-medium text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                style={{ position: 'relative', zIndex: 10 }}
              >
                {LEAVE_TYPE_META[type].label}
                <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${typeOpen ? 'rotate-180' : ''}`} />
              </button>
              {typeOpen && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                  {(['annual', 'sick', 'unpaid', 'emergency'] as LeaveType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => { setType(t); if (t === 'unpaid') setPaid(false); setTypeOpen(false); }}
                      className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100', type === t ? 'bg-gray-100 font-medium' : 'text-black')}
                    >
                      {LEAVE_TYPE_META[t].label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="leave-from">Start date</Label>
            <Input id="leave-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="[color-scheme:light]" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="leave-to">End date</Label>
            <Input id="leave-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="[color-scheme:light]" />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-gray-50 px-3.5 py-3">
          <div className="flex flex-col">
            <span className="text-sm font-medium text-gray-900">Paid leave</span>
            <span className="text-xs text-gray-500">Paid leave is protected from salary deductions.</span>
          </div>
          <Switch checked={paid} onCheckedChange={setPaid} />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="leave-reason">Reason</Label>
          <Input id="leave-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional reason" />
        </div>

        {!validRange && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-red-600">
            <AlertTriangle className="h-3.5 w-3.5" /> End date must be on or after the start date.
          </p>
        )}
      </div>
    </Modal>
  );
}

/* ================================================================== */
/* TAB 5 — PAYROLL  (derived from the shared Schedule + rates)         */
/* ================================================================== */

function PayrollTab({ staff, metaFor }: { staff: StaffMember[]; metaFor: (role: string) => RoleMeta & { key: string } }) {
  const attendance = useAttendance();
  const adjustments = useAdjustments();
  const leave = useLeave();
  const paidLedger = usePaidLedger();
  const canManagePayroll = useCan('Process Payroll');
  const [adjOpen, setAdjOpen] = useState(false);
  const [denied, setDenied] = useState(false);

  // Custom date-range mode — lets payroll run for an arbitrary window even when
  // a month has no seeded data, alongside the monthly buckets.
  const [useRange, setUseRange] = useState(false);
  const [rangeFrom, setRangeFrom] = useState(todayISO().slice(0, 8) + '01');
  const [rangeTo, setRangeTo] = useState(todayISO());

  // Available payroll periods, derived from every attendance record and
  // adjustment, plus the current month — newest first. This makes the period
  // selector a real function of the data instead of a hardcoded list.
  const periods = useMemo(() => {
    const set = new Set<string>();
    attendance.forEach((a) => set.add(periodOf(a.date)));
    adjustments.forEach((a) => set.add(a.period));
    set.add(todayISO().slice(0, 7));
    return Array.from(set).sort().reverse();
  }, [attendance, adjustments]);

  const [period, setPeriod] = useState<string>('');
  const activePeriod = period && periods.includes(period) ? period : periods[0];

  // The active window: either a calendar month or a custom [from, to] range.
  const rangeReady = useRange && !!rangeFrom && !!rangeTo;
  const activeScope: PayrollScope = rangeReady ? rangeScope(rangeFrom, rangeTo) : monthScope(activePeriod);

  // Run the full payroll engine per employee for the active window: hourly vs
  // salaried base, 1.5× overtime, bonuses/advances/deductions, unpaid-absence
  // deductions (approved paid leave is protected) and the lateness ladder.
  const rule = useLatenessRule();
  const rows = useMemo(() => {
    return staff
      .filter((s) => s.status !== 'inactive')
      .map((s) => ({ staff: s, line: payrollForScope(s, attendance, adjustments, leave, activeScope, rule) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staff, attendance, adjustments, leave, activeScope.key, rule]);

  const isPaid = (id: string) => !!paidLedger[paidKey(activeScope.key, id)];

  // Create a payroll adjustment (bonus / advance / deduction). Feeds straight
  // into the engine above so the table + summary recompute live.
  const addAdjustment = (adj: PayrollAdjustment) => {
    setAdjustments((prev) => [adj, ...prev]);
    const m = staff.find((s) => s.id === adj.staffId);
    logActivity(
      'Added payroll adjustment',
      `${m ? fullName(m) : adj.staffId} · ${ADJUSTMENT_META[adj.type].label} ${rupees(adj.amount)} · ${periodLabel(adj.period)}`,
    );
    setAdjOpen(false);
  };
  const openAdjustment = () => {
    if (!canManagePayroll) { setDenied(true); return; }
    setAdjOpen(true);
  };

  const totalNet = rows.reduce((sum, r) => sum + r.line.net, 0);
  const totalOvertime = rows.reduce((sum, r) => sum + r.line.overtimePay, 0);
  const totalAdjustments = rows.reduce((sum, r) => sum + r.line.adjustmentsNet, 0);
  const paidCount = rows.filter((r) => isPaid(r.staff.id)).length;

  const summary = [
    { label: 'Net Payroll', value: rupees(totalNet), sub: activeScope.label, icon: Wallet },
    { label: 'Overtime Pay', value: rupees(totalOvertime), sub: 'At 1.5× hourly rate', icon: TrendingUp },
    { label: 'Adjustments', value: `${totalAdjustments < 0 ? '- ' : '+ '}${rupees(Math.abs(totalAdjustments))}`, sub: 'Bonuses − advances − deductions', icon: Coins },
    { label: 'Paid', value: `${paidCount}/${rows.length}`, sub: 'Marked this window', icon: CheckCircle2 },
  ];

  // Mark a single employee paid/unpaid for the active window (persisted).
  const togglePaid = (id: string) => {
    const key = paidKey(activeScope.key, id);
    setPaidLedger((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Mark every listed employee paid for the active window (persisted ledger).
  const runPayroll = () => {
    setPaidLedger((prev) => {
      const next = { ...prev };
      rows.forEach((r) => (next[paidKey(activeScope.key, r.staff.id)] = true));
      return next;
    });
    logActivity('Ran payroll', `${activeScope.label} · ${rows.length} staff · net ${rupees(totalNet)}`);
  };

  // Export the current window's payroll to CSV via the shared engine helpers.
  const exportCSV = () => {
    const csvRows = rows.map((r) => ({ member: r.staff, line: r.line, paid: isPaid(r.staff.id) }));
    downloadText(`payroll-${activeScope.key.replace(/:/g, '-')}.csv`, payrollCSV(csvRows, activeScope.label));
    logActivity('Exported payroll', `${activeScope.label} · ${rows.length} staff`);
  };

  // The Export / Run Payroll actions live in the admin top-bar header; it
  // dispatches these events so this screen can respond to them.
  useEffect(() => {
    const onRun = () => runPayroll();
    const onExport = () => exportCSV();
    window.addEventListener('pos:run-payroll', onRun as EventListener);
    window.addEventListener('pos:payroll-export', onExport as EventListener);
    return () => {
      window.removeEventListener('pos:run-payroll', onRun as EventListener);
      window.removeEventListener('pos:payroll-export', onExport as EventListener);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, activePeriod]);

  return (
    <Screen
      header={
        <>
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-semibold text-gray-900">Payroll — {activeScope.label}</p>
            <p className="text-xs text-gray-500">Salaried, hourly &amp; daily-wage engine with 1.5× overtime, adjustments and unpaid-absence deductions.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Dropdown label="Period" width="w-56" value={rangeReady ? 'Custom range' : periodLabel(activePeriod)}>
              {(close) => (
                <>
                  {periods.map((p) => (
                    <MenuOption
                      key={p}
                      active={!useRange && p === activePeriod}
                      onClick={() => { setPeriod(p); setUseRange(false); close(); }}
                    >
                      {periodLabel(p)}
                    </MenuOption>
                  ))}
                  <div className="my-1 h-px bg-gray-100" />
                  <MenuOption active={useRange} onClick={() => { setUseRange(true); close(); }}>
                    <span className="flex items-center gap-2">
                      <CalendarDays className="h-3.5 w-3.5 text-gray-400" />
                      Custom range…
                    </span>
                  </MenuOption>
                </>
              )}
            </Dropdown>

            {useRange && (
              <div className="flex items-center gap-1.5 rounded-lg bg-gray-100 px-2 py-1.5">
                <input
                  type="date"
                  value={rangeFrom}
                  max={rangeTo || undefined}
                  onChange={(e) => setRangeFrom(e.target.value)}
                  className="rounded-md bg-white px-2 py-1 text-xs tabular-nums text-gray-900 outline-none ring-1 ring-inset ring-gray-200 [color-scheme:light] focus:ring-gray-900"
                  aria-label="Range start date"
                />
                <span className="text-xs text-gray-400">→</span>
                <input
                  type="date"
                  value={rangeTo}
                  min={rangeFrom || undefined}
                  onChange={(e) => setRangeTo(e.target.value)}
                  className="rounded-md bg-white px-2 py-1 text-xs tabular-nums text-gray-900 outline-none ring-1 ring-inset ring-gray-200 [color-scheme:light] focus:ring-gray-900"
                  aria-label="Range end date"
                />
              </div>
            )}

            {canManagePayroll && (
              <Btn variant="ghost" onClick={openAdjustment}><Plus className="h-4 w-4" />Add Adjustment</Btn>
            )}
            <Btn variant="ghost" onClick={exportCSV}><Download className="h-4 w-4" />Export CSV</Btn>
            <Btn onClick={runPayroll}><CheckCircle2 className="h-4 w-4" />Run Payroll</Btn>
          </div>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {summary.map((c) => (
            <div key={c.label} className="flex flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-gray-900">{c.label}</p>
                <c.icon className="h-4 w-4 text-gray-400" />
              </div>
              <p className="mt-3 text-xl font-bold tabular-nums text-gray-900">{c.value}</p>
              <p className="mt-2 text-xs text-gray-500">{c.sub}</p>
            </div>
          ))}
        </div>

        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full border-collapse [&_tbody_td]:border [&_tbody_td]:border-gray-200 [&_thead_th]:border [&_thead_th]:border-black [&_thead_th]:text-white">
            <thead className="bg-black">
              <tr>
                <Th left>Staff</Th>
                <Th>Type</Th>
                <Th>Reg Hrs</Th>
                <Th>OT Hrs</Th>
                <Th>Base Pay</Th>
                <Th>OT Pay</Th>
                <Th>Adjustments</Th>
                <Th>Deduction</Th>
                <Th>Net Pay</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const l = r.line;
                return (
                  <tr key={r.staff.id} className="transition-colors hover:bg-gray-50">
                    <Td left>
                      <div className="flex items-center gap-2.5">
                        <StaffAvatar s={r.staff} size="sm" metaFor={metaFor} />
                        <div className="flex flex-col">
                          <span className="font-medium text-gray-900">{fullName(r.staff)}</span>
                          <span className="text-xs text-gray-400">{metaFor(r.staff.role).label}</span>
                        </div>
                      </div>
                    </Td>
                    <Td>
                      <span className={cn(
                        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                        l.employmentType === 'salaried'
                          ? 'bg-gray-900 text-white ring-gray-900'
                          : 'bg-gray-100 text-gray-700 ring-gray-200',
                      )}>
                        {l.employmentType === 'hourly' ? 'Hourly' : l.employmentType === 'daily' ? 'Daily' : 'Salaried'}
                      </span>
                    </Td>
                    <Td className="tabular-nums text-gray-600">{l.regularHours.toFixed(1)}</Td>
                    <Td className="tabular-nums text-gray-600">{l.overtimeHours > 0 ? l.overtimeHours.toFixed(1) : '—'}</Td>
                    <Td className="tabular-nums text-gray-600">{rupees(l.regularPay)}</Td>
                    <Td className="tabular-nums text-gray-600">{l.overtimePay > 0 ? rupees(l.overtimePay) : '—'}</Td>
                    <Td className="tabular-nums text-gray-600">
                      {l.adjustmentsNet === 0 ? '—' : (
                        <span className={l.adjustmentsNet < 0 ? 'text-gray-500' : 'text-gray-900'}>
                          {l.adjustmentsNet < 0 ? '- ' : '+ '}{rupees(Math.abs(l.adjustmentsNet))}
                        </span>
                      )}
                    </Td>
                    <Td className="tabular-nums text-gray-600">
                      {(() => {
                        const cut = l.absentDeduction + l.lateDeduction;
                        if (cut <= 0) return '—';
                        return (
                          <div className="leading-tight">
                            <p className="font-semibold text-rose-600">− {rupees(cut)}</p>
                            <p className="text-[10px] text-gray-400">
                              {[
                                l.absentDeduction > 0 ? `absence ${rupees(l.absentDeduction)}` : '',
                                l.lateDeduction > 0 ? `lateness ${rupees(l.lateDeduction)}` : '',
                              ].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                        );
                      })()}
                    </Td>
                    <Td className="font-semibold tabular-nums text-gray-900">{rupees(l.net)}</Td>
                    <Td>
                      <button
                        type="button"
                        onClick={() => togglePaid(r.staff.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors',
                          isPaid(r.staff.id)
                            ? 'bg-gray-900 text-white ring-1 ring-inset ring-gray-900 hover:bg-gray-800'
                            : 'bg-gray-200 text-gray-500 hover:bg-gray-300',
                        )}
                        aria-pressed={isPaid(r.staff.id)}
                      >
                        {isPaid(r.staff.id) ? 'Paid' : 'Pending'}
                      </button>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <AdjustmentDialog
        open={adjOpen}
        onClose={() => setAdjOpen(false)}
        staff={staff.filter((s) => s.status !== 'inactive')}
        metaFor={metaFor}
        periods={periods}
        defaultPeriod={rangeReady ? periods[0] : activePeriod}
        onSave={addAdjustment}
      />

      <Modal
        open={denied}
        onClose={() => setDenied(false)}
        title="Permission required"
        subtitle="Your role can't manage payroll."
        footer={<Button onClick={() => setDenied(false)} className="rounded-[7px] bg-black text-white hover:bg-black/90">Got it</Button>}
      >
        <div className="flex items-start gap-3 py-2 text-sm text-gray-600">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-gray-400" />
          <p>Adding payroll adjustments needs the <strong className="font-semibold text-gray-900">Process Payroll</strong> permission.</p>
        </div>
      </Modal>
    </Screen>
  );
}

// Add-adjustment dialog: create a bonus / advance / one-off deduction for a
// staff member in a chosen period. Feeds the shared adjustments store, which
// the payroll engine reads live.
function AdjustmentDialog({
  open,
  onClose,
  staff,
  metaFor,
  periods,
  defaultPeriod,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  staff: StaffMember[];
  metaFor: (role: string) => RoleMeta & { key: string };
  periods: string[];
  defaultPeriod: string;
  onSave: (adj: PayrollAdjustment) => void;
}) {
  const [staffId, setStaffId] = useState('');
  const [type, setType] = useState<AdjustmentType>('bonus');
  const [amount, setAmount] = useState('');
  const [period, setPeriod] = useState(defaultPeriod);
  const [note, setNote] = useState('');
  const [staffOpen, setStaffOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setStaffId('');
      setType('bonus');
      setAmount('');
      setPeriod(defaultPeriod);
      setNote('');
      setStaffOpen(false);
      setTypeOpen(false);
      setPeriodOpen(false);
    }
  }, [open, defaultPeriod]);

  const selected = staff.find((s) => s.id === staffId);
  const numAmount = Number.parseFloat(amount);
  const validAmount = Number.isFinite(numAmount) && numAmount > 0;
  const canSave = !!staffId && validAmount && !!period;

  const submit = () => {
    if (!canSave) return;
    onSave({
      id: `adj-${Date.now()}`,
      staffId,
      period,
      type,
      amount: Math.round(numAmount),
      note: note.trim(),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add Payroll Adjustment"
      subtitle="Bonus, advance / loan, or one-off deduction."
      wide
      cashierHeader
      overflowVisible
      footer={
        <>
          <Button variant="outline" onClick={onClose} className="rounded-[7px]">Cancel</Button>
          <Button onClick={submit} disabled={!canSave} className="rounded-[7px] bg-black px-6 text-white hover:bg-black/90">Save Adjustment</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 [&_input]:rounded-[7px]">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label>Staff member</Label>
            <div className="relative">
              <button
                type="button"
                onClick={() => { setStaffOpen((v) => !v); setTypeOpen(false); setPeriodOpen(false); }}
                className="w-full cursor-pointer rounded-[7px] border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm font-medium text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                style={{ position: 'relative', zIndex: 10 }}
              >
                {selected ? (
                  <span className="flex items-center gap-2">
                    <span className={cn('h-1.5 w-1.5 rounded-full', metaFor(selected.role).dot)} />
                    {fullName(selected)}
                  </span>
                ) : (
                  <span className="text-gray-400">Select staff</span>
                )}
                <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${staffOpen ? 'rotate-180' : ''}`} />
              </button>
              {staffOpen && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-40 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg scrollbar-hide animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                  {staff.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => { setStaffId(s.id); setStaffOpen(false); }}
                      className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100', staffId === s.id ? 'bg-gray-100 font-medium' : 'text-black')}
                    >
                      <span className={cn('h-1.5 w-1.5 rounded-full', metaFor(s.role).dot)} />
                      {fullName(s)} <span className="text-gray-400">· {metaFor(s.role).label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Type</Label>
            <div className="relative">
              <button
                type="button"
                onClick={() => { setTypeOpen((v) => !v); setStaffOpen(false); setPeriodOpen(false); }}
                className="w-full cursor-pointer rounded-[7px] border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm font-medium text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                style={{ position: 'relative', zIndex: 10 }}
              >
                {ADJUSTMENT_META[type].label}
                <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${typeOpen ? 'rotate-180' : ''}`} />
              </button>
              {typeOpen && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                  {(['bonus', 'advance', 'deduction'] as AdjustmentType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => { setType(t); setTypeOpen(false); }}
                      className={cn('flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100', type === t ? 'bg-gray-100 font-medium' : 'text-black')}
                    >
                      {ADJUSTMENT_META[t].label}
                      <span className="text-xs text-gray-400">{ADJUSTMENT_META[t].sign > 0 ? '+ pay' : '− pay'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="adj-amount">Amount (Rs)</Label>
            <Input
              id="adj-amount"
              type="number"
              min={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 5000"
              className="[color-scheme:light]"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Period</Label>
            <div className="relative">
              <button
                type="button"
                onClick={() => { setPeriodOpen((v) => !v); setStaffOpen(false); setTypeOpen(false); }}
                className="w-full cursor-pointer rounded-[7px] border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm font-medium text-black shadow-sm focus:outline-none focus:ring-2 focus:ring-black/20"
                style={{ position: 'relative', zIndex: 10 }}
              >
                {periodLabel(period)}
                <ChevronDown className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-black transition-transform ${periodOpen ? 'rotate-180' : ''}`} />
              </button>
              {periodOpen && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-40 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg scrollbar-hide animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150">
                  {periods.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => { setPeriod(p); setPeriodOpen(false); }}
                      className={cn('w-full px-3 py-2 text-left text-sm hover:bg-gray-100', period === p ? 'bg-gray-100 font-medium' : 'text-black')}
                    >
                      {periodLabel(p)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="adj-note">Note</Label>
          <Input id="adj-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional context, e.g. Eid bonus" />
        </div>

        {!!staffId && !validAmount && amount !== '' && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-red-600">
            <AlertTriangle className="h-3.5 w-3.5" /> Enter an amount greater than 0.
          </p>
        )}
      </div>
    </Modal>
  );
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
      (a.status === 'absent' || a.status === 'leave') && !isOnPaidLeave(staff.id, a.date, leave);
    return unpaid ? dayBasisFor(staff, plannedHoursOf(a)) : 0;
  };
  const monthCut = monthRecords.reduce((sum, a) => sum + cutFor(a), 0);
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
                <InfoCell icon={<ShieldCheck className="h-3.5 w-3.5" />} label="POS PIN" value={staff.pin ?? '—'} />
                {staff.emergencyContact && <InfoCell icon={<Phone className="h-3.5 w-3.5" />} label="Emergency" value={staff.emergencyContact} />}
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
                <Stat label="Regular hrs" value={`${monthLine.regularHours.toFixed(1)}h`} />
                <Stat label="Time late" value={monthLine.lateMinutes ? lateLabel(monthLine.lateMinutes) : '—'} />
                <Stat label="Absent" value={`${monthLine.absentDays}d`} />
                <Stat label="Cut" value={monthCut > 0 ? `−${rupees(monthCut)}` : rupees(0)} />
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
          )}
        </div>

        <div className="flex items-center gap-2 p-5">
          <Btn className="flex-1" onClick={() => { onEdit(staff); onClose(); }}>
            <Pencil className="h-4 w-4" />Edit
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
              <Trash2 className="h-4 w-4" /> Delete permanently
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
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white px-3 py-2.5 text-center">
      <p className="text-lg font-bold tabular-nums text-gray-900">{value}</p>
      <p className="text-xs text-gray-400">{label}</p>
    </div>
  );
}
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">{title}</p>
      {children}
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
    setForm(editing ?? { ...blank });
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
    onSave({
      ...form,
      pin: (form.pin ?? '').trim(),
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
              {editing ? <Pencil className="h-4 w-4 text-white" /> : <Plus className="h-5 w-5 text-white" />}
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
                <SField label="Password (POS PIN)" required>
                  <div className="relative">
                    <Input
                      id="sf-pin"
                      value={form.pin ?? ''}
                      onChange={(e) => set('pin', e.target.value.replace(/\D/g, '').slice(0, 6))}
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={6}
                      placeholder="e.g. 123456"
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
              <SField label="Emergency contact">
                <Input id="sf-emergency" value={form.emergencyContact ?? ''} onChange={(e) => set('emergencyContact', e.target.value)} placeholder="Name · +92 3xx xxxxxxx" className={STAFF_FIELD} />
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
