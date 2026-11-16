// Shared types, role metadata and realistic mock data for the Staff Management
// page. Kept in one module so every tab (staff, roles, schedule, attendance,
// payroll) reads from a single source of truth held in local React state.

import { getCurrency } from '@/lib/pos-store';

export type RoleKey =
  | 'owner'
  | 'manager'
  | 'head-chef'
  | 'line-cook'
  | 'sous-chef'
  | 'waiter'
  | 'host'
  | 'bartender'
  | 'cashier'
  | 'busser'
  | 'driver'
  | 'rider'
  | 'dishwasher'
  | 'stock-manager';

export type StaffStatus = 'active' | 'on-leave' | 'inactive';

// How a staff member is paid. Salaried = fixed monthly salary (attendance
// deductions apply); Hourly = paid strictly for hours worked × hourly rate.
export type EmploymentType = 'salaried' | 'hourly' | 'daily';

export interface StaffMember {
  id: string;
  firstName: string;
  lastName: string;
  role: RoleKey;
  status: StaffStatus;
  email: string;
  phone: string;
  shiftStart: string; // "09:00"
  shiftEnd: string; // "17:00"
  shiftId?: string; // primary assigned register shift window id (kept for back-compat; mirrors shiftIds[0])
  shiftIds?: string[]; // ids of every register shift window (Morning/Evening/Night) this employee is assigned to. empty/undefined = own/custom shift
  /**
   * Maximum number of distinct shift windows the employee is allowed to open
   * in a single business day. 0 / undefined means unlimited. Enforced by the
   * Shifts tab when the cashier scans in.
   */
  maxShiftsPerDay?: number;
  employmentType: EmploymentType; // drives the payroll engine
  monthlySalary: number; // fixed monthly salary (Rs) — salaried staff
  hourlyRate: number; // Rs/hour — hourly staff (and overtime base)
  dailyRate?: number; // Rs/day — daily-wage staff (paid per day worked)
  hireDate: string; // ISO date
  daysAvailable: string[]; // ["Mon","Tue"...]
  pin?: string; // 6-digit POS PIN
  clockedIn?: boolean; // live "on the clock" state, drives the green pulse dot
  address?: string; // optional home address
  /**
   * Sick days this employee gets, replacing the venue-wide
   * `AttendancePolicy.leaveQuota.sick`. Undefined means "use the policy", which is
   * what every existing record has — resolve it through `policyForMember` so no
   * consumer can price an absence against a number the manager never set.
   */
  sickLeaveQuota?: number;
  idProof?: string; // optional government ID / CNIC number
}

// Human-facing pay-type labels the spec calls for. The internal EmploymentType
// stays as-is (salaried/hourly/daily) so the payroll engine is untouched; this
// is purely the presentation mapping used by badges and rate labels.
export const PAY_TYPE_LABEL: Record<EmploymentType, string> = {
  daily: 'Daily',
  hourly: 'Hourly',
  salaried: 'Monthly',
};

// The rate-field label shown in the Add/Edit dialog, keyed by pay type.
export const RATE_LABEL: Record<EmploymentType, string> = {
  daily: 'Daily Rate',
  hourly: 'Hourly Rate',
  salaried: 'Monthly Salary',
};

// The effective rate value for a member, resolved from their pay type.
export function rateOf(s: StaffMember): number {
  if (s.employmentType === 'daily') return s.dailyRate ?? 0;
  if (s.employmentType === 'hourly') return s.hourlyRate ?? 0;
  return s.monthlySalary ?? 0;
}

// Compact rate display, e.g. "Rs 1,200 / day".
export function rateDisplay(s: StaffMember): string {
  const suffix = s.employmentType === 'daily' ? ' / day' : s.employmentType === 'hourly' ? ' / hr' : ' / mo';
  return rupees(rateOf(s)) + suffix;
}

// The shift windows an employee is assigned to. An employee may belong to zero,
// one, or several shifts (set in the Add/Edit dialog); this normalises the two
// storage fields into one list so every caller reads the same thing. Falls back
// to the legacy single `shiftId` for records saved before multi-shift existed.
export function staffShiftIds(s: StaffMember): string[] {
  if (s.shiftIds && s.shiftIds.length) return s.shiftIds;
  return s.shiftId ? [s.shiftId] : [];
}

// Whether an employee is assigned to a particular register shift window.
export function staffInShift(s: StaffMember, shiftId: string): boolean {
  return staffShiftIds(s).includes(shiftId);
}

export interface RoleMeta {
  key: RoleKey;
  label: string;
  // Full Tailwind class strings (never build these dynamically) tuned for the
  // pure-black theme: translucent fill + light text + inset ring, plus a solid
  // dot and an avatar ring color, all color-coded per role.
  badge: string;
  dot: string;
  ring: string;
}

// Every RMS role the spec calls for. Monochrome (black / white / gray) theme —
// all roles share one neutral badge/dot/ring so the module reads pure B&W.
const MONO_BADGE = 'bg-gray-100 text-gray-800 ring-1 ring-inset ring-gray-200';
const MONO_DOT = 'bg-gray-900';
const MONO_RING = 'ring-gray-900/25';

export const ROLE_META: Record<RoleKey, RoleMeta> = {
  owner: { key: 'owner', label: 'Admin', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  manager: { key: 'manager', label: 'Manager', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  'head-chef': { key: 'head-chef', label: 'Chef', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  'line-cook': { key: 'line-cook', label: 'Cook', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  'sous-chef': { key: 'sous-chef', label: 'Sous Chef', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  waiter: { key: 'waiter', label: 'Waiter', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  host: { key: 'host', label: 'Host / Hostess', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  bartender: { key: 'bartender', label: 'Bartender', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  cashier: { key: 'cashier', label: 'Cashier', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  busser: { key: 'busser', label: 'Busser', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  driver: { key: 'driver', label: 'Delivery Driver', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  rider: { key: 'rider', label: 'Rider', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  dishwasher: { key: 'dishwasher', label: 'Dishwasher', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
  'stock-manager': { key: 'stock-manager', label: 'Inventory / Stock', badge: MONO_BADGE, dot: MONO_DOT, ring: MONO_RING },
};

export const ROLE_ORDER: RoleKey[] = [
  'owner', 'manager', 'head-chef', 'line-cook', 'waiter', 'cashier', 'dishwasher', 'rider',
];

// Short descriptions + non-enforced default pay-type suggestion per built-in role.
export const ROLE_DESCRIPTION: Record<RoleKey, string> = {
  owner: 'Full system access and ownership.',
  manager: 'Runs the floor, staff and daily operations.',
  'head-chef': 'Leads the kitchen and menu execution.',
  'line-cook': 'Prepares dishes on the line.',
  'sous-chef': 'Second-in-command in the kitchen.',
  waiter: 'Takes orders and serves guests.',
  host: 'Greets and seats guests.',
  bartender: 'Prepares and serves drinks.',
  cashier: 'Handles payments and the register.',
  busser: 'Clears and resets tables.',
  driver: 'Delivers orders to customers.',
  rider: 'Bike delivery rider.',
  dishwasher: 'Keeps the kitchen clean and stocked.',
  'stock-manager': 'Manages inventory and supplies.',
};

export const ROLE_DEFAULT_PAY: Record<RoleKey, EmploymentType> = {
  owner: 'salaried',
  manager: 'salaried',
  'head-chef': 'salaried',
  'line-cook': 'salaried',
  'sous-chef': 'salaried',
  waiter: 'hourly',
  host: 'hourly',
  bartender: 'hourly',
  cashier: 'salaried',
  busser: 'hourly',
  driver: 'daily',
  rider: 'daily',
  dishwasher: 'hourly',
  'stock-manager': 'salaried',
};

// Custom roles created at runtime via "Create Custom Role". Stored in the shared
// store so they persist and appear in every tab's role dropdowns and badges.
export interface CustomRole {
  key: string;
  label: string;
  badge: string;
  dot: string;
  ring: string;
  perms: Record<string, boolean>;
  description?: string; // optional human description
  colorTag?: string; // color-choice name (see ROLE_COLOR_CHOICES)
  defaultPayType?: EmploymentType; // non-enforced suggestion for new hires
}

// A restrained accent palette used *only* as small role identity dots/bars so
// the module stays monochrome overall while satisfying the spec's request for
// color-coded roles across Attendance and Shifts. `dot` is the solid swatch;
// `soft` is a translucent chip fill; `text` keeps contrast on the black theme.
export interface RoleColor {
  name: string;
  label: string;
  dot: string; // solid swatch, e.g. bg-sky-500
  soft: string; // translucent chip, e.g. bg-sky-500/15 text + ring
  bar: string; // left-accent bar
}

export const ROLE_COLORS: Record<string, RoleColor> = {
  slate: { name: 'slate', label: 'Slate', dot: 'bg-slate-400', soft: 'bg-slate-400/15 text-slate-200 ring-1 ring-inset ring-slate-400/30', bar: 'bg-slate-400' },
  sky: { name: 'sky', label: 'Sky', dot: 'bg-sky-500', soft: 'bg-sky-500/15 text-sky-200 ring-1 ring-inset ring-sky-500/30', bar: 'bg-sky-500' },
  emerald: { name: 'emerald', label: 'Emerald', dot: 'bg-emerald-500', soft: 'bg-emerald-500/15 text-emerald-200 ring-1 ring-inset ring-emerald-500/30', bar: 'bg-emerald-500' },
  amber: { name: 'amber', label: 'Amber', dot: 'bg-amber-500', soft: 'bg-amber-500/15 text-amber-200 ring-1 ring-inset ring-amber-500/30', bar: 'bg-amber-500' },
  violet: { name: 'violet', label: 'Violet', dot: 'bg-violet-500', soft: 'bg-violet-500/15 text-violet-200 ring-1 ring-inset ring-violet-500/30', bar: 'bg-violet-500' },
  rose: { name: 'rose', label: 'Rose', dot: 'bg-rose-500', soft: 'bg-rose-500/15 text-rose-200 ring-1 ring-inset ring-rose-500/30', bar: 'bg-rose-500' },
  cyan: { name: 'cyan', label: 'Cyan', dot: 'bg-cyan-500', soft: 'bg-cyan-500/15 text-cyan-200 ring-1 ring-inset ring-cyan-500/30', bar: 'bg-cyan-500' },
  orange: { name: 'orange', label: 'Orange', dot: 'bg-orange-500', soft: 'bg-orange-500/15 text-orange-200 ring-1 ring-inset ring-orange-500/30', bar: 'bg-orange-500' },
};

export const ROLE_COLOR_LIST = Object.values(ROLE_COLORS);

// Default color assignment for the built-in roles.
export const ROLE_COLOR_KEY: Record<RoleKey, string> = {
  owner: 'slate',
  manager: 'violet',
  'head-chef': 'rose',
  'line-cook': 'orange',
  'sous-chef': 'orange',
  waiter: 'sky',
  host: 'cyan',
  bartender: 'amber',
  cashier: 'emerald',
  busser: 'slate',
  driver: 'cyan',
  rider: 'cyan',
  dishwasher: 'slate',
  'stock-manager': 'amber',
};

export function roleColorOf(key: string, customRoles: CustomRole[] = []): RoleColor {
  const builtin = ROLE_COLOR_KEY[key as RoleKey];
  if (builtin) return ROLE_COLORS[builtin];
  const custom = customRoles.find((r) => r.key === key)?.colorTag;
  return ROLE_COLORS[custom ?? 'slate'] ?? ROLE_COLORS.slate;
}

// Palette offered by the color picker in the Create Custom Role modal. Each
// entry carries the full class strings so Tailwind keeps them in the build.
export const ROLE_COLOR_CHOICES: { name: string; swatch: string; badge: string; dot: string; ring: string }[] = [
  { name: 'black', swatch: 'bg-gray-900', badge: 'bg-gray-100 text-gray-800 ring-1 ring-inset ring-gray-200', dot: 'bg-gray-900', ring: 'ring-gray-900/25' },
  { name: 'graphite', swatch: 'bg-gray-700', badge: 'bg-gray-100 text-gray-800 ring-1 ring-inset ring-gray-200', dot: 'bg-gray-700', ring: 'ring-gray-700/25' },
  { name: 'steel', swatch: 'bg-gray-500', badge: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-200', dot: 'bg-gray-500', ring: 'ring-gray-500/25' },
  { name: 'silver', swatch: 'bg-gray-400', badge: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-200', dot: 'bg-gray-400', ring: 'ring-gray-400/25' },
  { name: 'ash', swatch: 'bg-gray-300', badge: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-200', dot: 'bg-gray-300', ring: 'ring-gray-300/40' },
  { name: 'white', swatch: 'bg-white ring-1 ring-inset ring-gray-300', badge: 'bg-white text-gray-800 ring-1 ring-inset ring-gray-300', dot: 'bg-gray-200', ring: 'ring-gray-200' },
];

// ---- Color tags (advanced Roles page) ----
// A vivid, restrained palette used as each role's identity tag so a role is
// instantly recognisable by color across the Roles, Attendance and Shifts
// screens. Every entry carries FULL literal Tailwind class strings (never build
// these dynamically) so the classes survive the production build. Tuned for the
// module's light/white surfaces (mid-weight text on a translucent chip).
export const ROLE_TAG_KEYS = ['slate', 'sky', 'emerald', 'amber', 'violet', 'rose', 'cyan', 'orange'] as const;
export type RoleTagKey = (typeof ROLE_TAG_KEYS)[number];

export interface RoleTagMeta {
  key: RoleTagKey;
  label: string;
  swatch: string; // solid picker swatch
  dot: string; // solid identity dot
  ring: string; // avatar ring color (pairs with `ring-2`)
  badge: string; // translucent chip fill + text + ring
}

export const ROLE_TAG_META: Record<RoleTagKey, RoleTagMeta> = {
  slate: { key: 'slate', label: 'Slate', swatch: 'bg-slate-500', dot: 'bg-slate-500', ring: 'ring-slate-500/30', badge: 'bg-slate-500/15 text-slate-700 ring-1 ring-inset ring-slate-500/30' },
  sky: { key: 'sky', label: 'Sky', swatch: 'bg-sky-500', dot: 'bg-sky-500', ring: 'ring-sky-500/30', badge: 'bg-sky-500/15 text-sky-700 ring-1 ring-inset ring-sky-500/30' },
  emerald: { key: 'emerald', label: 'Emerald', swatch: 'bg-emerald-500', dot: 'bg-emerald-500', ring: 'ring-emerald-500/30', badge: 'bg-emerald-500/15 text-emerald-700 ring-1 ring-inset ring-emerald-500/30' },
  amber: { key: 'amber', label: 'Amber', swatch: 'bg-amber-500', dot: 'bg-amber-500', ring: 'ring-amber-500/30', badge: 'bg-amber-500/15 text-amber-700 ring-1 ring-inset ring-amber-500/30' },
  violet: { key: 'violet', label: 'Violet', swatch: 'bg-violet-500', dot: 'bg-violet-500', ring: 'ring-violet-500/30', badge: 'bg-violet-500/15 text-violet-700 ring-1 ring-inset ring-violet-500/30' },
  rose: { key: 'rose', label: 'Rose', swatch: 'bg-rose-500', dot: 'bg-rose-500', ring: 'ring-rose-500/30', badge: 'bg-rose-500/15 text-rose-700 ring-1 ring-inset ring-rose-500/30' },
  cyan: { key: 'cyan', label: 'Cyan', swatch: 'bg-cyan-500', dot: 'bg-cyan-500', ring: 'ring-cyan-500/30', badge: 'bg-cyan-500/15 text-cyan-700 ring-1 ring-inset ring-cyan-500/30' },
  orange: { key: 'orange', label: 'Orange', swatch: 'bg-orange-500', dot: 'bg-orange-500', ring: 'ring-orange-500/30', badge: 'bg-orange-500/15 text-orange-700 ring-1 ring-inset ring-orange-500/30' },
};

export const ROLE_TAG_LIST = ROLE_TAG_KEYS.map((k) => ROLE_TAG_META[k]);

// Per-role editable overrides (description / color tag / default pay type). This
// lets the advanced Roles page edit BUILT-IN roles too, without touching the
// permission matrix or the RoleKey union. Keyed by role key.
export interface RoleOverride {
  description?: string;
  colorTag?: RoleTagKey;
  defaultPayType?: EmploymentType;
}
export type RoleOverrides = Record<string, RoleOverride>;

const isTagKey = (v: unknown): v is RoleTagKey => typeof v === 'string' && (ROLE_TAG_KEYS as readonly string[]).includes(v);

/** Effective color-tag key for any role: override → custom role → built-in map → slate. */
export function roleTagKeyOf(key: string, customRoles: CustomRole[] = [], overrides: RoleOverrides = {}): RoleTagKey {
  const o = overrides[key]?.colorTag;
  if (isTagKey(o)) return o;
  const c = customRoles.find((r) => r.key === key)?.colorTag;
  if (isTagKey(c)) return c;
  const b = ROLE_COLOR_KEY[key as RoleKey];
  if (isTagKey(b)) return b;
  return 'slate';
}

/** Resolved tag metadata (class strings) for any role. */
export function roleTagOf(key: string, customRoles: CustomRole[] = [], overrides: RoleOverrides = {}): RoleTagMeta {
  return ROLE_TAG_META[roleTagKeyOf(key, customRoles, overrides)];
}

/** Effective description for any role: override → custom role → built-in map → ''. */
export function roleDescriptionOf(key: string, customRoles: CustomRole[] = [], overrides: RoleOverrides = {}): string {
  return overrides[key]?.description ?? customRoles.find((r) => r.key === key)?.description ?? ROLE_DESCRIPTION[key as RoleKey] ?? '';
}

/** Effective (non-enforced) default pay-type suggestion for any role, if any. */
export function roleDefaultPayOf(key: string, customRoles: CustomRole[] = [], overrides: RoleOverrides = {}): EmploymentType | undefined {
  return overrides[key]?.defaultPayType ?? customRoles.find((r) => r.key === key)?.defaultPayType ?? ROLE_DEFAULT_PAY[key as RoleKey];
}

// Neutral fallback used when a role key has no metadata (safety net).
export const FALLBACK_ROLE_META = {
  badge: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-200',
  dot: 'bg-gray-900',
  ring: 'ring-gray-300',
};

// Monochrome status scale: active = solid black, on-leave = mid gray,
// inactive = faint gray. A live "clocked in" state is rendered separately as a
// black pulsing dot by the component.
export const STATUS_META: Record<StaffStatus, { label: string; dot: string; badge: string }> = {
  active: { label: 'Active', dot: 'bg-[#16a34a]', badge: 'bg-[#16a34a] text-white ring-1 ring-inset ring-[#16a34a]' },
  'on-leave': { label: 'On Leave', dot: 'bg-gray-500', badge: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-200' },
  inactive: { label: 'Inactive', dot: 'bg-gray-300', badge: 'bg-gray-100 text-gray-400 ring-1 ring-inset ring-gray-200' },
};

export const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Full day names keyed by the abbreviated day used across the roster data. */
export const WEEK_DAY_LABELS: Record<string, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

export function fullName(s: Pick<StaffMember, 'firstName' | 'lastName'>) {
  return `${s.firstName} ${s.lastName}`;
}

export function initials(s: StaffMember) {
  return `${s.firstName[0] ?? ''}${s.lastName[0] ?? ''}`.toUpperCase();
}

// The three default accounts, always present in Staff. Every field on them is
// editable; none of them is deletable (see NO_STAFF_DELETE_ROLES). The PINs
// mirror the till login codes in app/page.tsx so the record and the keypad
// agree: cashier 111111, manager 222222, admin 333333.
// Owner must stay index 0 — it is the fallback session subject for gating.
export const INITIAL_STAFF: StaffMember[] = [
  {
    id: 's-admin',
    firstName: 'Admin', lastName: 'User',
    role: 'owner', status: 'active',
    email: 'admin@brothersfood.pk', phone: '+92 300 0000003',
    shiftStart: '10:00', shiftEnd: '22:00',
    shiftIds: ['sw-morning', 'sw-evening'],
    employmentType: 'salaried', monthlySalary: 250000, hourlyRate: 1300,
    hireDate: '2026-01-01',
    daysAvailable: [...WEEK_DAYS],
    pin: '333333',
  },
  {
    id: 's-manager',
    firstName: 'Manager', lastName: 'User',
    role: 'manager', status: 'active',
    email: 'manager@brothersfood.pk', phone: '+92 300 0000002',
    shiftStart: '08:00', shiftEnd: '16:00',
    shiftIds: ['sw-morning'],
    employmentType: 'salaried', monthlySalary: 120000, hourlyRate: 580,
    hireDate: '2026-01-01',
    daysAvailable: [...WEEK_DAYS],
    pin: '222222',
  },
  {
    id: 's-cashier',
    firstName: 'Cashier', lastName: 'User',
    role: 'cashier', status: 'active',
    email: 'cashier@brothersfood.pk', phone: '+92 300 0000001',
    shiftStart: '14:00', shiftEnd: '22:00',
    shiftIds: ['sw-evening'],
    employmentType: 'salaried', monthlySalary: 60000, hourlyRate: 350,
    hireDate: '2026-01-01',
    daysAvailable: [...WEEK_DAYS],
    pin: '111111',
  },
];

// ---- Roles & Permissions ----
export const PERMISSIONS = [
  'Access POS',
  'Process Payments',
  'Void/Refund Orders',
  'Edit Menu',
  'Manage Staff',
  'View Reports',
  'Manage Inventory',
  'Open/Close Register',
  'Approve Discounts',
  'Process Payroll',
  'Manage Schedule',
  'System Settings',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type PermissionMatrix = Record<RoleKey, Record<Permission, boolean>>;

function perms(list: Permission[]): Record<Permission, boolean> {
  return PERMISSIONS.reduce((acc, p) => {
    acc[p] = list.includes(p);
    return acc;
  }, {} as Record<Permission, boolean>);
}

export const INITIAL_PERMISSIONS: PermissionMatrix = {
  owner: perms([...PERMISSIONS]),
  manager: perms(['Access POS', 'Process Payments', 'Void/Refund Orders', 'Edit Menu', 'Manage Staff', 'View Reports', 'Manage Inventory', 'Open/Close Register', 'Approve Discounts', 'Process Payroll', 'Manage Schedule']),
  'head-chef': perms(['Edit Menu', 'View Reports', 'Manage Inventory', 'Manage Schedule']),
  'sous-chef': perms(['Edit Menu', 'Manage Inventory']),
  'line-cook': perms(['Manage Inventory']),
  waiter: perms(['Access POS', 'Process Payments']),
  host: perms(['Access POS']),
  bartender: perms(['Access POS', 'Process Payments']),
  cashier: perms(['Access POS', 'Process Payments', 'Open/Close Register', 'Manage Staff']),
  busser: perms([]),
  driver: perms(['Access POS']),
  rider: perms(['Access POS']),
  dishwasher: perms([]),
  'stock-manager': perms(['Manage Inventory', 'View Reports']),
};

// ---- Schedule (weekly shifts) ----
// Reusable shift template: a named window (e.g. "Opening 09:00–17:00") with a
// color tag, used to stamp the weekly roster instead of retyping times.
export interface ShiftTemplate {
  id: string;
  name: string;
  startTime: string; // "09:00"
  endTime: string; // "17:00"
  colorTag: string; // ROLE_COLORS key, reused for shift identity
}

// The four named shift windows used throughout the entire app.
// IDs here MUST match the shiftIds[] values in INITIAL_STAFF above.
// The roster screen, Shifts tab, and Open Register dialog all derive from these.
export const INITIAL_SHIFT_TEMPLATES: ShiftTemplate[] = [
  { id: 'sw-morning', name: 'Morning',   startTime: '08:00', endTime: '16:00', colorTag: 'sky' },
  { id: 'sw-evening', name: 'Evening',   startTime: '17:00', endTime: '01:00', colorTag: 'amber' },
  { id: 'sw-night',   name: 'Night',     startTime: '22:00', endTime: '06:00', colorTag: 'violet' },
  { id: 'sw-own',     name: 'Own Shift', startTime: '09:00', endTime: '17:00', colorTag: 'emerald' },
];

// ---- Shift bands ----
// The four ways a shift can be created in the Add Shift dialog. The three fixed
// bands pre-fill a start/end pair; "custom" leaves the times to the user.
export type ShiftBandKey = 'morning' | 'evening' | 'night' | 'custom';

export interface ShiftBand {
  key: ShiftBandKey;
  label: string;
  start: string; // '' for custom
  end: string; // '' for custom
  hint: string;
}

export const SHIFT_BANDS: ShiftBand[] = [
  { key: 'morning', label: 'Morning', start: '06:00', end: '14:00', hint: '06:00 – 14:00' },
  { key: 'evening', label: 'Evening', start: '14:00', end: '22:00', hint: '14:00 – 22:00' },
  { key: 'night', label: 'Night', start: '22:00', end: '06:00', hint: '22:00 – 06:00' },
  { key: 'custom', label: 'Custom', start: '', end: '', hint: 'Pick any times' },
];

export const SHIFT_BAND_MAP: Record<ShiftBandKey, ShiftBand> = SHIFT_BANDS.reduce(
  (acc, b) => { acc[b.key] = b; return acc; },
  {} as Record<ShiftBandKey, ShiftBand>,
);

/** Which fixed band a start/end pair matches, or 'custom' when it matches none. */
export function bandForTimes(start: string, end: string): ShiftBandKey {
  const hit = SHIFT_BANDS.find((b) => b.key !== 'custom' && b.start === start && b.end === end);
  return hit ? hit.key : 'custom';
}

export interface Shift {
  id: string;
  staffId: string;
  day: string; // "Mon"
  start: string; // "09:00"
  end: string; // "17:00"
  templateId?: string; // link to the ShiftTemplate used to stamp this shift
  isOvertime?: boolean; // manually flagged as overtime
  actualHours?: number; // manual override of computed duration (feeds Attendance)
  shiftType?: ShiftBandKey; // preset band this shift was created from
  breakMins?: number; // unpaid break inside the shift, in minutes
  notes?: string; // short free-text note
  active?: boolean; // false = shift kept on the roster but paused (undefined = active)
  label?: string; // human-facing shift name, e.g. "Lunch", "Dinner"
  section?: string; // service area / station key (see SHIFT_SECTIONS)
  color?: string; // color-tag name for calendar readability (see ROLE_COLORS)
  repeatWeekly?: boolean; // repeat this shift on the same day every week
}

// Restaurant service areas a shift can cover. Used by the Add Shift dialog so a
// shift is tied to where the work happens (front-of-house, kitchen, etc.).
export const SHIFT_SECTIONS: { key: string; label: string }[] = [
  { key: 'foh', label: 'Front of House' },
  { key: 'boh', label: 'Back of House' },
  { key: 'bar', label: 'Bar' },
  { key: 'kitchen', label: 'Kitchen' },
  { key: 'patio', label: 'Patio' },
];

export const INITIAL_SHIFTS: Shift[] = [];

// Previous week's roster — used by "Copy Previous Week" in the Shifts page.
export const INITIAL_PREV_SHIFTS: Shift[] = [];

// ---- Attendance ----
// Spreadsheet statuses the Attendance grid uses. 'on-time'/'late' are retained
// (legacy clock-based) and both roll up as a full present day. 'present' is the
// generic full day; 'half-day' = 0.5; 'leave'/'holiday' are non-worked days.
export type AttendanceStatus = 'present' | 'on-time' | 'late' | 'half-day' | 'absent' | 'leave' | 'holiday';

// A present-type status contributes a worked day (full).
export const PRESENT_STATUSES: AttendanceStatus[] = ['present', 'on-time', 'late'];

export const ATT_STATUS_META: Record<AttendanceStatus, { label: string; short: string; badge: string; dot: string; cell: string }> = {
  present: { label: 'Present', short: 'P', badge: 'bg-emerald-500/15 text-emerald-200 ring-1 ring-inset ring-emerald-500/30', dot: 'bg-emerald-500', cell: 'bg-emerald-500/15 text-emerald-200' },
  'on-time': { label: 'On Time', short: 'P', badge: 'bg-emerald-500/15 text-emerald-200 ring-1 ring-inset ring-emerald-500/30', dot: 'bg-emerald-500', cell: 'bg-emerald-500/15 text-emerald-200' },
  late: { label: 'Late', short: 'L', badge: 'bg-amber-500/15 text-amber-200 ring-1 ring-inset ring-amber-500/30', dot: 'bg-amber-500', cell: 'bg-amber-500/15 text-amber-200' },
  'half-day': { label: 'Half-day', short: '½', badge: 'bg-sky-500/15 text-sky-200 ring-1 ring-inset ring-sky-500/30', dot: 'bg-sky-500', cell: 'bg-sky-500/15 text-sky-200' },
  absent: { label: 'Absent', short: 'A', badge: 'bg-rose-500/15 text-rose-200 ring-1 ring-inset ring-rose-500/30', dot: 'bg-rose-500', cell: 'bg-rose-500/15 text-rose-200' },
  leave: { label: 'On Leave', short: 'LV', badge: 'bg-violet-500/15 text-violet-200 ring-1 ring-inset ring-violet-500/30', dot: 'bg-violet-500', cell: 'bg-violet-500/15 text-violet-200' },
  holiday: { label: 'Holiday', short: 'H', badge: 'bg-white/10 text-gray-300 ring-1 ring-inset ring-white/15', dot: 'bg-gray-400', cell: 'bg-white/[0.06] text-gray-300' },
};

// One correction in an attendance record's audit trail.
export interface AttendanceEdit {
  ts: number; // epoch ms
  by: string; // staff id who made the change
  from: AttendanceStatus | 'new';
  to: AttendanceStatus;
  hours?: number;
}

export interface AttendanceRecord {
  id: string;
  staffId: string;
  date: string; // ISO
  clockIn: string | null;
  clockOut: string | null;
  totalHours: number;
  status: AttendanceStatus;
  note?: string;
  markedBy?: string; // staff id who last set this record
  markedAt?: number; // epoch ms of last change
  history?: AttendanceEdit[]; // audit trail of corrections
  /**
   * The `ShiftWindow` this day was worked against. Lateness is meaningless
   * without it: an employee assigned to both Morning and Evening cannot be
   * judged against a single stored start time.
   */
  windowId?: string;
  /**
   * The window's planned in/out, snapshotted onto the record. Read live from
   * the window instead and retuning Morning to 07:30 would quietly re-open
   * every past lateness case the venue already paid out on.
   */
  plannedStart?: string; // "08:00"
  plannedEnd?: string; // "16:00"
  /**
   * Minutes the clock-in fell after `plannedStart`, clamped at 0. The grace
   * allowance is deliberately NOT baked in here — this is the measured fact, and
   * the rule in force decides whether it costs anything. The money is never
   * stored either, so changing the rule reprices the month instead of freezing it
   * into old rows.
   */
  lateMinutes?: number;
}

/** One step of the lateness ladder: arriving up to `upToMin` minutes late
 *  costs `dayCut` of that day's pay. */
export interface LateSlab {
  upToMin: number;
  dayCut: number;
}

/**
 * How being late is charged. Kept as data and editable on the Attendance screen
 * rather than baked into the engine — a house rule the owner cannot see or tune
 * is a rule that will be argued about every payday.
 */
export interface LatenessRule {
  /** Minutes after the planned start that still count as on time. */
  graceMin: number;
  /** Ascending slabs, each priced as a fraction of one day's pay. */
  slabs: LateSlab[];
}

/**
 * 10 minutes of grace, then a quarter of the day, half, three quarters, and a
 * full day past two hours. The last slab's `upToMin` is a day's minutes so the
 * ladder always terminates.
 */
export const DEFAULT_LATENESS_RULE: LatenessRule = {
  graceMin: 10,
  slabs: [
    { upToMin: 30, dayCut: 0.25 },
    { upToMin: 60, dayCut: 0.5 },
    { upToMin: 120, dayCut: 0.75 },
    { upToMin: 1440, dayCut: 1 },
  ],
};

export const INITIAL_ATTENDANCE: AttendanceRecord[] = [];

export function rupees(n: number) {
  return getCurrency().symbol + ' ' + Math.round(n).toLocaleString('en-PK');
}

// ---- Leave management ----
export type LeaveType = 'annual' | 'sick' | 'unpaid' | 'emergency';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export const LEAVE_TYPE_META: Record<LeaveType, { label: string }> = {
  annual: { label: 'Annual' },
  sick: { label: 'Sick' },
  unpaid: { label: 'Unpaid' },
  emergency: { label: 'Emergency' },
};

export const LEAVE_STATUS_META: Record<LeaveStatus, { label: string; badge: string; dot: string }> = {
  pending: { label: 'Pending', badge: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-200', dot: 'bg-gray-500' },
  approved: { label: 'Approved', badge: 'bg-gray-900 text-white ring-1 ring-inset ring-gray-900', dot: 'bg-gray-900' },
  rejected: { label: 'Rejected', badge: 'bg-gray-100 text-gray-400 ring-1 ring-inset ring-gray-200', dot: 'bg-gray-300' },
};

export interface LeaveRequest {
  id: string;
  staffId: string;
  type: LeaveType;
  from: string; // ISO date
  to: string; // ISO date
  reason: string;
  status: LeaveStatus;
  paid: boolean; // paid leave does not deduct salary
}

export const INITIAL_LEAVE: LeaveRequest[] = [];

/* ------------------------- attendance policy engine ------------------------ */

/** Leave types that carry an allowance. `unpaid` is unlimited by definition. */
export type QuotaLeaveType = Exclude<LeaveType, 'unpaid'>;

export const QUOTA_LEAVE_TYPES: QuotaLeaveType[] = ['annual', 'sick', 'emergency'];

/**
 * What an unpaid absence costs. The vocabulary matches the lateness ladder on
 * purpose — a day's pay times a fraction — so one mental model covers both.
 */
export interface AbsenceRule {
  /** Fraction of one day's pay: 0.25, 0.5, 0.75 or 1. */
  dayCut: number;
  /** Forgive the first unpaid absence of each calendar month. */
  forgiveFirst: boolean;
  /** 0 turns escalation off. From the Nth unpaid absence in the month… */
  escalateFrom: number;
  /** …charge this fraction instead of `dayCut`. */
  escalateCut: number;
}

export interface AttendancePolicy {
  /** Paid days per employee per calendar year, by leave type. */
  leaveQuota: Record<QuotaLeaveType, number>;
  absence: AbsenceRule;
}

/**
 * Defaults are chosen so upgrading changes no payroll figure: `dayCut: 1` with no
 * forgiveness and no escalation is exactly what the engine hard-coded before
 * (`unpaidAbsentDays * monthlySalary / 26`). The leave allowance is the one new
 * constraint — paid leave used to be unlimited.
 */
export const DEFAULT_ATTENDANCE_POLICY: AttendancePolicy = {
  leaveQuota: { annual: 12, sick: 8, emergency: 3 },
  absence: { dayCut: 1, forgiveFirst: false, escalateFrom: 0, escalateCut: 1 },
};

// ---- Payroll adjustments (bonuses / advances / one-off deductions) ----
export type AdjustmentType = 'bonus' | 'advance' | 'deduction';

export const ADJUSTMENT_META: Record<AdjustmentType, { label: string; sign: 1 | -1 }> = {
  bonus: { label: 'Bonus', sign: 1 },
  advance: { label: 'Advance / Loan', sign: -1 },
  deduction: { label: 'Deduction', sign: -1 },
};

export interface PayrollAdjustment {
  id: string;
  staffId: string;
  period: string; // "2026-08"
  type: AdjustmentType;
  amount: number; // always positive; sign comes from ADJUSTMENT_META
  note: string;
}

export const INITIAL_ADJUSTMENTS: PayrollAdjustment[] = [];

// ---- Payroll runs & receipts ----
export type PaymentMethod = 'cash' | 'bank' | 'mobile';

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  bank: 'Bank Transfer',
  mobile: 'Mobile Wallet',
};

// A single employee line captured at the moment a payroll run is finalized, so
// history is immutable even if later attendance/rates change.
export interface FinalizedLine {
  staffId: string;
  name: string;
  role: string;
  payType: EmploymentType;
  daysOrHours: string; // human summary, e.g. "22 days" or "168.0 h"
  basePay: number;
  overtimePay: number;
  deductions: number;
  adjustments: number;
  netPay: number;
  paid: boolean;
  receiptNo?: string;
  paidAt?: number;
  method?: PaymentMethod;
}

// A finalized (locked) payroll run for one scope/period.
export interface PayrollRun {
  key: string; // scope key (period or range key)
  label: string;
  finalizedAt: number;
  finalizedBy: string;
  lines: FinalizedLine[];
}

// Standard full-time working hours in one day — the threshold beyond which
// hours worked on a given day count as overtime (paid at 1.5×).
export const STANDARD_DAY_HOURS = 8;
export const OVERTIME_MULTIPLIER = 1.5;

/**
 * Standard paid working days used to turn a fixed monthly salary into a per-day
 * rate. Lives with the pay constants so the payroll engine and the lateness
 * rule price a "day" identically.
 */
export const WORKING_DAYS_PER_MONTH = 26;

// Local YYYY-MM-DD for "today" (used by the Attendance screen).
export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

// Which weekday label ("Mon"..."Sun") a given ISO date falls on.
export function weekdayOf(iso: string): string {
  const idx = new Date(iso + 'T00:00:00').getDay(); // 0=Sun
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][idx];
}

// Human month label from a "YYYY-MM" period key.
export function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

// The "YYYY-MM" period key a given ISO date belongs to.
export function periodOf(iso: string): string {
  return iso.slice(0, 7);
}

// ---- Audit / activity log ----
// Every meaningful staff-module action appends one entry so managers have a
// tamper-evident trail of who did what. Kept intentionally small and flat.
// ---- Employee validation ----
// Central, reusable validation so the Add/Edit dialog can enforce real rules
// (required fields, email/phone format, and — critically — PIN uniqueness,
// since PINs are POS logins). Returns a field→message map; empty = valid.
export type StaffErrors = Partial<Record<'firstName' | 'lastName' | 'email' | 'phone' | 'pin' | 'hourlyRate' | 'monthlySalary' | 'dailyRate', string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+()\-\s\d]{7,}$/;

// Normalise a phone for duplicate detection (strip spaces / punctuation).
const normPhone = (p: string) => p.replace(/[^\d]/g, '');

// Only staff with POS/back-office access carry a till login (POS PIN):
// cashier, manager, and admin (the owner). Every other role has no PIN field.
export function roleUsesPin(role: string): boolean {
  return role === 'cashier' || role === 'manager' || role === 'owner';
}

/**
 * One solid fill per register window kind, shared by every screen that tags a
 * shift so "Evening" is the same colour in Staff and in Attendance. Keyed on
 * `kind`, not the name, so renaming a window keeps its colour. Shades are
 * -700/-800 because every one of them carries white text.
 */
export const SHIFT_KIND_TAG: Record<string, string> = {
  morning: 'bg-orange-700',
  evening: 'bg-violet-700',
  night: 'bg-indigo-800',
  custom: 'bg-gray-600',
};

export const shiftTagColor = (kind: string): string => SHIFT_KIND_TAG[kind] ?? 'bg-gray-600';

/**
 * Accounts that can never be deleted: the three roles that hold a till PIN —
 * cashier, manager and admin (the owner) — plus the signed-in user's own record,
 * which would lock them out of the till they are standing at.
 */
export function isDeleteProtected(
  s: { id: string; role: string },
  currentId?: string | null,
): boolean {
  return roleUsesPin(s.role) || (!!currentId && s.id === currentId);
}

export function validateStaffForm(form: StaffMember, all: StaffMember[]): StaffErrors {
  const e: StaffErrors = {};
  if (!form.firstName.trim()) e.firstName = 'First name is required.';
  if (!form.lastName.trim()) e.lastName = 'Last name is required.';
  if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) e.email = 'Enter a valid email address.';
  if (!form.phone.trim()) e.phone = 'Phone is required.';
  else if (!PHONE_RE.test(form.phone.trim())) e.phone = 'Enter a valid phone number.';

  // No duplicate name + phone combination.
  const name = `${form.firstName.trim()} ${form.lastName.trim()}`.toLowerCase();
  const phone = normPhone(form.phone);
  if (name.trim() && phone && all.some((s) => s.id !== form.id && `${s.firstName.trim()} ${s.lastName.trim()}`.toLowerCase() === name && normPhone(s.phone) === phone))
    e.phone = 'A staff member with this name and phone already exists.';

  // The POS PIN is the staff member's till login, so it is set explicitly by
  // the manager — never auto-generated — and must be unique across staff.
  // Only staff with POS access (cashier / manager / admin-owner) get a PIN, so
  // it is only required and validated for those roles.
  if (roleUsesPin(form.role)) {
    const pin = (form.pin ?? '').trim();
    if (!pin) e.pin = 'Password (POS PIN) is required.';
    else if (!/^\d{6}$/.test(pin)) e.pin = 'PIN must be exactly 6 digits.';
    else if (all.some((s) => s.id !== form.id && (s.pin ?? '').trim() === pin))
      e.pin = 'This PIN is already used by another staff member.';
  }

  if (form.employmentType === 'hourly' && (!form.hourlyRate || form.hourlyRate <= 0))
    e.hourlyRate = 'Hourly staff need an hourly rate above 0.';
  if (form.employmentType === 'salaried' && (!form.monthlySalary || form.monthlySalary <= 0))
    e.monthlySalary = 'Salaried staff need a monthly salary above 0.';
  if (form.employmentType === 'daily' && (!form.dailyRate || form.dailyRate <= 0))
    e.dailyRate = 'Daily-wage staff need a daily rate above 0.';

  return e;
}

/* -------------------------------- Demo seed ---------------------------------
 *
 * A profile with only the three default accounts has no rota, no history and no
 * payroll, so every sub-tab reads as empty and cannot be judged. This assembles
 * a working restaurant around them — rota, two months of attendance, leave
 * requests and payroll adjustments — built the day it is asked for, so the
 * screens never show a month nobody is looking at.
 *
 * The rows are generated rather than literal because they have to agree with
 * each other: an attendance day is only priced correctly if it carries the
 * window its member was actually rostered to, and an approved paid leave is only
 * protected if a record exists on those same dates. Writing that by hand rots
 * the first time a date is mistyped.
 */

/** One seeded employee. Pay type comes from the role's default; days available
 *  and shift assignments are derived from `week`, so they cannot drift. */
interface SeedMember {
  id: string;
  first: string;
  last: string;
  role: RoleKey;
  /** Weekday → the shift window worked that day. A missing day is a rest day. */
  week: Record<string, string>;
  salary?: number; // Rs/month
  hourly?: number; // Rs/hour — also the overtime base for every pay type
  daily?: number; // Rs/day
  phone: string;
  hired: string;
  status?: StaffStatus;
}

const SHIFT_WINDOWS: Record<string, ShiftTemplate> = INITIAL_SHIFT_TEMPLATES.reduce(
  (acc, t) => { acc[t.id] = t; return acc; },
  {} as Record<string, ShiftTemplate>,
);

// Which service area a role works — labels come from SHIFT_SECTIONS.
const SECTION_FOR_ROLE: Record<RoleKey, string> = {
  owner: 'foh',
  manager: 'foh',
  'head-chef': 'kitchen',
  'sous-chef': 'kitchen',
  'line-cook': 'kitchen',
  waiter: 'foh',
  host: 'foh',
  bartender: 'bar',
  cashier: 'foh',
  busser: 'patio',
  driver: 'foh',
  rider: 'foh',
  dishwasher: 'boh',
  'stock-manager': 'boh',
};

const SEED_TEAM: SeedMember[] = [
  {
    id: 's-chef', first: 'Bilal', last: 'Ahmed', role: 'head-chef',
    salary: 95000, hourly: 480, phone: '+92 300 1111101', hired: '2024-03-11',
    week: { Mon: 'sw-morning', Tue: 'sw-morning', Wed: 'sw-morning', Thu: 'sw-morning', Fri: 'sw-evening', Sat: 'sw-evening', Sun: 'sw-evening' },
  },
  {
    id: 's-sous', first: 'Usman', last: 'Tariq', role: 'sous-chef',
    salary: 64000, hourly: 320, phone: '+92 300 1111102', hired: '2024-09-02',
    week: { Mon: 'sw-evening', Tue: 'sw-evening', Wed: 'sw-evening', Thu: 'sw-evening', Fri: 'sw-evening', Sat: 'sw-morning', Sun: 'sw-morning' },
  },
  {
    id: 's-cook', first: 'Ayesha', last: 'Khan', role: 'line-cook',
    salary: 48000, hourly: 250, phone: '+92 301 2221103', hired: '2025-01-20',
    week: { Mon: 'sw-morning', Tue: 'sw-morning', Thu: 'sw-morning', Fri: 'sw-morning', Sat: 'sw-morning' },
  },
  {
    id: 's-waiter', first: 'Hamza', last: 'Raza', role: 'waiter',
    hourly: 190, phone: '+92 302 3331104', hired: '2025-06-16',
    week: { Mon: 'sw-evening', Wed: 'sw-evening', Thu: 'sw-evening', Fri: 'sw-night', Sat: 'sw-night', Sun: 'sw-evening' },
  },
  {
    id: 's-host', first: 'Sana', last: 'Iqbal', role: 'host',
    hourly: 170, phone: '+92 300 4441106', hired: '2025-02-10',
    week: { Mon: 'sw-morning', Tue: 'sw-morning', Wed: 'sw-morning', Thu: 'sw-morning', Fri: 'sw-morning', Sat: 'sw-morning' },
  },
  {
    id: 's-bar', first: 'Farhan', last: 'Sheikh', role: 'bartender',
    hourly: 230, phone: '+92 300 5551107', hired: '2024-07-25', status: 'on-leave',
    week: { Wed: 'sw-night', Thu: 'sw-night', Fri: 'sw-night', Sat: 'sw-night', Sun: 'sw-night' },
  },
  {
    id: 's-busser', first: 'Talha', last: 'Nadeem', role: 'busser',
    hourly: 150, phone: '+92 303 6661108', hired: '2026-02-02',
    week: { Mon: 'sw-evening', Tue: 'sw-evening', Wed: 'sw-evening', Fri: 'sw-evening', Sat: 'sw-evening', Sun: 'sw-evening' },
  },
  {
    id: 's-rider', first: 'Kamran', last: 'Ali', role: 'rider',
    daily: 2400, hourly: 300, phone: '+92 300 7771109', hired: '2025-04-14',
    week: { Mon: 'sw-evening', Tue: 'sw-evening', Thu: 'sw-evening', Fri: 'sw-night', Sat: 'sw-night', Sun: 'sw-night' },
  },
  {
    id: 's-driver', first: 'Junaid', last: 'Aslam', role: 'driver',
    daily: 2000, hourly: 250, phone: '+92 300 8881110', hired: '2025-08-01',
    week: { Mon: 'sw-own', Tue: 'sw-own', Wed: 'sw-own', Thu: 'sw-own', Fri: 'sw-own', Sat: 'sw-own' },
  },
  {
    id: 's-dish', first: 'Nasir', last: 'Mehmood', role: 'dishwasher',
    hourly: 130, phone: '+92 311 9991111', hired: '2026-03-09',
    week: { Mon: 'sw-morning', Tue: 'sw-morning', Wed: 'sw-morning', Thu: 'sw-morning', Fri: 'sw-morning', Sat: 'sw-morning', Sun: 'sw-morning' },
  },
  // Off the rota and out of payroll: the row a manager still has to be able to
  // see, filter and reactivate.
  {
    id: 's-stock', first: 'Irfan', last: 'Qureshi', role: 'stock-manager',
    salary: 56000, hourly: 280, phone: '+92 300 1011112', hired: '2024-05-06',
    status: 'inactive', week: {},
  },
];

// The three default accounts work the rota too, so they are not the empty rows
// on an otherwise populated screen. Each is rostered only on windows it is
// already assigned to, and their own records are never rewritten here.
const CORE_WEEKS: Record<string, Record<string, string>> = {
  's-admin': { Mon: 'sw-morning', Tue: 'sw-morning', Wed: 'sw-morning', Thu: 'sw-morning', Fri: 'sw-morning', Sat: 'sw-evening' },
  's-manager': { Mon: 'sw-morning', Tue: 'sw-morning', Wed: 'sw-morning', Thu: 'sw-morning', Fri: 'sw-morning', Sat: 'sw-morning', Sun: 'sw-morning' },
  's-cashier': { Mon: 'sw-evening', Tue: 'sw-evening', Wed: 'sw-evening', Thu: 'sw-evening', Fri: 'sw-evening', Sat: 'sw-evening', Sun: 'sw-evening' },
};

// Offsets in days from "today", so the requests are always either recently
// closed or still live rather than frozen against one calendar.
interface SeedLeave {
  staffId: string;
  type: LeaveType;
  from: number;
  to: number;
  reason: string;
  status: LeaveStatus;
  paid: boolean;
}

const SEED_LEAVE: SeedLeave[] = [
  { staffId: 's-cook', type: 'annual', from: -9, to: -7, reason: 'Family visit, booked a month ahead', status: 'approved', paid: true },
  { staffId: 's-sous', type: 'sick', from: -6, to: -5, reason: 'Fever — advised rest by phone', status: 'approved', paid: false },
  { staffId: 's-bar', type: 'sick', from: -20, to: -14, reason: 'Fractured wrist, cleared to return next week', status: 'approved', paid: true },
  { staffId: 's-rider', type: 'emergency', from: -12, to: -11, reason: 'Requested at short notice during the dinner rush', status: 'rejected', paid: false },
  { staffId: 's-waiter', type: 'annual', from: 3, to: 5, reason: 'Wedding in the family', status: 'pending', paid: true },
  { staffId: 's-cashier', type: 'annual', from: 7, to: 9, reason: 'Visa appointment', status: 'pending', paid: true },
];

interface SeedAdjustment {
  staffId: string;
  type: AdjustmentType;
  amount: number;
  note: string;
  monthsAgo: number;
}

const SEED_ADJUSTMENTS: SeedAdjustment[] = [
  { staffId: 's-chef', type: 'bonus', amount: 15000, note: 'Kitchen team incentive', monthsAgo: 0 },
  { staffId: 's-waiter', type: 'advance', amount: 8000, note: 'Salary advance, recovered next month', monthsAgo: 0 },
  { staffId: 's-busser', type: 'deduction', amount: 1200, note: 'Broken crockery from the pass', monthsAgo: 0 },
  { staffId: 's-manager', type: 'bonus', amount: 20000, note: 'Month-close target met', monthsAgo: 0 },
  { staffId: 's-cook', type: 'bonus', amount: 6000, note: 'Trained two new cooks', monthsAgo: 1 },
  { staffId: 's-rider', type: 'advance', amount: 5000, note: 'Advance against deliveries', monthsAgo: 1 },
  { staffId: 's-cashier', type: 'deduction', amount: 1500, note: 'Till shortage at handover', monthsAgo: 1 },
];

// The day sheet opens on today, so the last day is composed rather than rolled:
// one rung of the ladder each, and a no-show so the roster reconciliation strip
// has something to report. Anyone viewing the demo today sees the whole rule
// spelled out in a single table.
const TODAY_OUTCOMES: { kind: 'work' | 'half' | 'ot' | 'absent'; late: number }[] = [
  { kind: 'work', late: 7 },  // inside the grace allowance — costs nothing
  { kind: 'work', late: 20 }, // ¼ of the day
  { kind: 'work', late: 45 }, // ½
  { kind: 'work', late: 85 }, // ¾
  { kind: 'work', late: 150 }, // a full day
  { kind: 'work', late: 3 },  // on time
  { kind: 'half', late: 4 },  // left early
  { kind: 'ot', late: 0 },    // stayed two hours past the window
  { kind: 'absent', late: 0 }, // rostered, never arrived
  { kind: 'work', late: 26 },
  { kind: 'work', late: 55 },
];

const pad2 = (n: number) => String(n).padStart(2, '0');
const toIso = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const shiftIso = (iso: string, days: number) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return toIso(d);
};
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const toHHMM = (min: number) => {
  const wrapped = ((min % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`;
};
/** Minutes between two clock readings, forwards across midnight. */
const spanMin = (from: number, to: number) => (((to - from) % 1440) + 1440) % 1440;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** FNV-1a. A member-day hashes to the same outcome every time, so the demo does
 *  not reshuffle on each reload of an already-seeded profile. */
function hash32(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 1;
}

/** How a rolled day went, spread across every rung of the default ladder. */
function outcomeFor(roll: number): { kind: 'work' | 'half' | 'ot' | 'absent' | 'holiday'; late: number } {
  if (roll < 750) return { kind: 'work', late: roll % 9 };           // 0–8 min: grace
  if (roll < 820) return { kind: 'work', late: 12 + (roll % 18) };  // 11–30: ¼ day
  if (roll < 875) return { kind: 'work', late: 33 + (roll % 26) };  // 31–60: ½ day
  if (roll < 915) return { kind: 'work', late: 63 + (roll % 56) };  // 61–120: ¾ day
  if (roll < 940) return { kind: 'work', late: 125 + (roll % 76) }; // past 120: full day
  if (roll < 965) return { kind: 'half', late: roll % 6 };
  if (roll < 985) return { kind: 'ot', late: roll % 5 };
  if (roll < 998) return { kind: 'absent', late: 0 };
  return { kind: 'holiday', late: 0 };
}

function toSeedMember(spec: SeedMember): StaffMember {
  const days = WEEK_DAYS.filter((d) => spec.week[d]);
  const primary = SHIFT_WINDOWS[days.length ? spec.week[days[0]] : 'sw-own'];
  return {
    id: spec.id,
    firstName: spec.first,
    lastName: spec.last,
    role: spec.role,
    status: spec.status ?? 'active',
    email: `${spec.first}.${spec.last}@brothersfood.pk`.toLowerCase(),
    phone: spec.phone,
    shiftStart: primary.startTime,
    shiftEnd: primary.endTime,
    shiftIds: Array.from(new Set(days.map((d) => spec.week[d]))),
    employmentType: ROLE_DEFAULT_PAY[spec.role],
    monthlySalary: spec.salary ?? 0,
    hourlyRate: spec.hourly ?? 0,
    dailyRate: spec.daily,
    hireDate: spec.hired,
    daysAvailable: days,
  };
}

export interface StaffSeed {
  staff: StaffMember[];
  shifts: Shift[];
  attendance: AttendanceRecord[];
  leave: LeaveRequest[];
  adjustments: PayrollAdjustment[];
}

/** The demo team, rota, priced history, leave and adjustments for `today`. */
export function buildStaffSeed(today: string = todayISO()): StaffSeed {
  const seeded = SEED_TEAM.map(toSeedMember);
  const team = [
    ...SEED_TEAM.map((spec, i) => ({ member: seeded[i], week: spec.week })),
    ...INITIAL_STAFF.map((m) => ({ member: m, week: CORE_WEEKS[m.id] ?? {} })),
  ];

  const leave: LeaveRequest[] = SEED_LEAVE.map((l, i) => ({
    id: `seed-leave-${i + 1}`,
    staffId: l.staffId,
    type: l.type,
    from: shiftIso(today, l.from),
    to: shiftIso(today, l.to),
    reason: l.reason,
    status: l.status,
    paid: l.paid,
  }));

  const adjustments: PayrollAdjustment[] = SEED_ADJUSTMENTS.map((a, i) => {
    const monthStart = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - a.monthsAgo, 1);
    return {
      id: `seed-adj-${i + 1}`,
      staffId: a.staffId,
      period: toIso(monthStart).slice(0, 7),
      type: a.type,
      amount: a.amount,
      note: a.note,
    };
  });

  const shifts: Shift[] = [];
  for (const { member, week } of team) {
    for (const day of WEEK_DAYS) {
      const tpl = SHIFT_WINDOWS[week[day]];
      if (!tpl) continue;
      shifts.push({
        id: `seed-sh-${member.id}-${day}`,
        staffId: member.id,
        day,
        start: tpl.startTime,
        end: tpl.endTime,
        templateId: tpl.id,
        label: tpl.name,
        section: SECTION_FOR_ROLE[member.role],
        color: tpl.colorTag,
        repeatWeekly: true,
        active: true,
      });
    }
  }

  // Previous month through today: enough history for the month roll-up, the
  // period selector and the drawer's payroll trend to be real.
  const cursor = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1);
  const dates: string[] = [];
  for (;;) {
    const iso = toIso(cursor);
    if (iso > today) break;
    dates.push(iso);
    cursor.setDate(cursor.getDate() + 1);
  }

  const approved = leave.filter((l) => l.status === 'approved');
  const attendance: AttendanceRecord[] = [];
  let rung = 0;
  for (const { member, week } of team) {
    if (member.status === 'inactive') continue;
    for (const date of dates) {
      const tpl = SHIFT_WINDOWS[week[weekdayOf(date)]];
      if (!tpl) continue;
      const base = {
        id: `seed-att-${member.id}-${date}`,
        staffId: member.id,
        date,
        windowId: tpl.id,
        plannedStart: tpl.startTime,
        plannedEnd: tpl.endTime,
      };
      const off = approved.find(
        (l) => l.staffId === member.id && date >= l.from && date <= l.to,
      );
      if (off) {
        attendance.push({
          ...base,
          clockIn: null,
          clockOut: null,
          totalHours: 0,
          status: 'leave',
          lateMinutes: 0,
          note: off.paid
            ? `Approved paid ${LEAVE_TYPE_META[off.type].label.toLowerCase()} leave`
            : `Approved unpaid ${LEAVE_TYPE_META[off.type].label.toLowerCase()} leave`,
        });
        continue;
      }
      const forced = date === today ? TODAY_OUTCOMES[rung++ % TODAY_OUTCOMES.length] : null;
      const { kind, late } = forced ?? outcomeFor(hash32(`${member.id}|${date}`) % 1000);
      const start = toMin(tpl.startTime);
      const planned = spanMin(start, toMin(tpl.endTime));
      if (kind === 'absent' || kind === 'holiday') {
        attendance.push({
          ...base,
          clockIn: null,
          clockOut: null,
          totalHours: 0,
          status: kind,
          lateMinutes: 0,
        });
        continue;
      }
      const worked = kind === 'half' ? Math.round(planned / 2) : kind === 'ot' ? planned + 120 : planned;
      attendance.push({
        ...base,
        clockIn: toHHMM(start + late),
        clockOut: toHHMM(start + late + worked),
        totalHours: round1(worked / 60),
        lateMinutes: late,
        status:
          kind === 'half' ? 'half-day'
          : late > DEFAULT_LATENESS_RULE.graceMin ? 'late'
          : 'on-time',
      });
    }
  }

  return { staff: seeded, shifts, attendance, leave, adjustments };
}
