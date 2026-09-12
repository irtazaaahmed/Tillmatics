// Shared types, role metadata and realistic mock data for the Staff Management
// page. Kept in one module so every tab (staff, roles, schedule, attendance,
// payroll) reads from a single source of truth held in local React state.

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
  pin?: string; // 4-digit POS PIN
  clockedIn?: boolean; // live "on the clock" state, drives the green pulse dot
  address?: string; // optional home address
  emergencyContact?: string; // optional "Name · phone"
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

export function fullName(s: StaffMember) {
  return `${s.firstName} ${s.lastName}`;
}

export function initials(s: StaffMember) {
  return `${s.firstName[0] ?? ''}${s.lastName[0] ?? ''}`.toUpperCase();
}

// 12 realistic staff covering every listed role.
export const INITIAL_STAFF: StaffMember[] = [
  // ── Owner / Admin ─────────────────────────────────────────────────────────
  {
    id: 's1',
    firstName: 'Majid', lastName: 'Ali',
    role: 'owner', status: 'active',
    email: 'majid@spicehouse.pk', phone: '+92 300 1234567',
    shiftStart: '10:00', shiftEnd: '22:00',
    shiftIds: ['sw-morning', 'sw-afternoon'],
    employmentType: 'salaried', monthlySalary: 280000, hourlyRate: 1500,
    hireDate: '2019-01-01',
    daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    pin: '1001',
    clockedIn: true,
    address: 'House 12, Gulberg III, Lahore',
    emergencyContact: 'Samina Ali · +92 300 9876543',
  },

  // ── Managers ───────────────────────────────────────────────────────────────
  {
    id: 's2',
    firstName: 'Kamran', lastName: 'Javed',
    role: 'manager', status: 'active',
    email: 'kamran@spicehouse.pk', phone: '+92 312 3456012',
    shiftStart: '08:00', shiftEnd: '16:00',
    shiftIds: ['sw-morning'],
    employmentType: 'salaried', monthlySalary: 120000, hourlyRate: 580,
    hireDate: '2020-06-15',
    daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    pin: '1002',
    clockedIn: true,
    address: 'Flat 5A, DHA Phase 4, Lahore',
    idProof: '35202-1234567-1',
  },
  {
    id: 's3',
    firstName: 'Raja', lastName: 'Aleem',
    role: 'manager', status: 'active',
    email: 'raja@spicehouse.pk', phone: '+92 301 2345678',
    shiftStart: '14:00', shiftEnd: '22:00',
    shiftIds: ['sw-afternoon', 'sw-evening'],
    employmentType: 'salaried', monthlySalary: 110000, hourlyRate: 530,
    hireDate: '2021-03-20',
    daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    pin: '1003',
    clockedIn: false,
    address: 'Johar Town, Block D, Lahore',
    idProof: '35202-9876543-9',
  },

  // ── Cashiers ───────────────────────────────────────────────────────────────
  {
    id: 's4',
    firstName: 'Maryam', lastName: 'Butt',
    role: 'cashier', status: 'active',
    email: 'maryam@spicehouse.pk', phone: '+92 308 9012345',
    shiftStart: '08:00', shiftEnd: '16:00',
    shiftIds: ['sw-morning'],
    maxShiftsPerDay: 2,
    employmentType: 'salaried', monthlySalary: 65000, hourlyRate: 315,
    hireDate: '2022-01-16',
    daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    pin: '1004',
    clockedIn: true,
    address: 'Model Town, Lahore',
    idProof: '35202-3456789-3',
  },
  {
    id: 's5',
    firstName: 'Nadia', lastName: 'Yousuf',
    role: 'cashier', status: 'active',
    email: 'nadia@spicehouse.pk', phone: '+92 311 2345601',
    shiftStart: '14:00', shiftEnd: '22:00',
    shiftIds: ['sw-afternoon', 'sw-evening'],
    maxShiftsPerDay: 1,
    employmentType: 'salaried', monthlySalary: 60000, hourlyRate: 290,
    hireDate: '2022-09-02',
    daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    pin: '1005',
    clockedIn: false,
    address: 'Gulshan-e-Ravi, Lahore',
    idProof: '35202-5678901-5',
  },

  // ── Waiters ────────────────────────────────────────────────────────────────
  {
    id: 's6',
    firstName: 'Fatima', lastName: 'Sheikh',
    role: 'waiter', status: 'active',
    email: 'fatima@spicehouse.pk', phone: '+92 305 6789012',
    shiftStart: '08:00', shiftEnd: '16:00',
    shiftIds: ['sw-morning'],
    employmentType: 'hourly', monthlySalary: 45000, hourlyRate: 320,
    hireDate: '2022-04-12',
    daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    pin: '1006',
    clockedIn: true,
  },
  {
    id: 's7',
    firstName: 'Zainab', lastName: 'Iqbal',
    role: 'waiter', status: 'active',
    email: 'zainab@spicehouse.pk', phone: '+92 306 7890123',
    shiftStart: '14:00', shiftEnd: '22:00',
    shiftIds: ['sw-evening'],
    employmentType: 'hourly', monthlySalary: 48000, hourlyRate: 340,
    hireDate: '2023-02-01',
    daysAvailable: ['Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    pin: '1007',
    clockedIn: false,
  },

  // ── Cooks ──────────────────────────────────────────────────────────────────
  {
    id: 's8',
    firstName: 'Hassan', lastName: 'Raza',
    role: 'head-chef', status: 'active',
    email: 'hassan@spicehouse.pk', phone: '+92 302 3456789',
    shiftStart: '08:00', shiftEnd: '16:00',
    shiftIds: ['sw-morning'],
    employmentType: 'salaried', monthlySalary: 100000, hourlyRate: 480,
    hireDate: '2020-01-10',
    daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    pin: '1008',
    clockedIn: true,
    address: 'Shadman Colony, Lahore',
    idProof: '35202-7890123-7',
  },
  {
    id: 's9',
    firstName: 'Usman', lastName: 'Tariq',
    role: 'line-cook', status: 'active',
    email: 'usman@spicehouse.pk', phone: '+92 304 5678901',
    shiftStart: '22:00', shiftEnd: '06:00',
    shiftIds: ['sw-night'],
    employmentType: 'salaried', monthlySalary: 55000, hourlyRate: 265,
    hireDate: '2023-08-05',
    daysAvailable: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    pin: '1009',
    clockedIn: false,
  },

  // ── Delivery ───────────────────────────────────────────────────────────────
  {
    id: 's10',
    firstName: 'Junaid', lastName: 'Aslam',
    role: 'rider', status: 'active',
    email: 'junaid@spicehouse.pk', phone: '+92 310 1234560',
    shiftStart: '14:00', shiftEnd: '22:00',
    shiftIds: ['sw-afternoon', 'sw-evening'],
    employmentType: 'daily', monthlySalary: 0, hourlyRate: 250, dailyRate: 1800,
    hireDate: '2023-03-30',
    daysAvailable: ['Mon', 'Tue', 'Thu', 'Fri', 'Sat'],
    pin: '1010',
    clockedIn: false,
  },
  {
    id: 's11',
    firstName: 'Rehan', lastName: 'Saeed',
    role: 'driver', status: 'active',
    email: 'rehan@spicehouse.pk', phone: '+92 313 4567123',
    shiftStart: '22:00', shiftEnd: '06:00',
    shiftIds: ['sw-night'],
    employmentType: 'daily', monthlySalary: 0, hourlyRate: 240, dailyRate: 2000,
    hireDate: '2023-06-11',
    daysAvailable: ['Mon', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    pin: '1011',
    clockedIn: false,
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
  cashier: perms(['Access POS', 'Process Payments', 'Open/Close Register']),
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
  { id: 'sw-morning',   name: 'Morning',   startTime: '08:00', endTime: '16:00', colorTag: 'sky' },
  { id: 'sw-afternoon', name: 'Afternoon', startTime: '14:00', endTime: '22:00', colorTag: 'emerald' },
  { id: 'sw-evening',   name: 'Evening',   startTime: '17:00', endTime: '01:00', colorTag: 'amber' },
  { id: 'sw-night',     name: 'Night',     startTime: '22:00', endTime: '06:00', colorTag: 'violet' },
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

// This week's roster — each entry ties one employee to one day via the shift
// window template that matches their assignment on the Employees screen.
export const INITIAL_SHIFTS: Shift[] = [
  // Morning shift (sw-morning): Kamran, Maryam, Fatima, Hassan
  { id: 'sh1',  staffId: 's2', day: 'Mon', start: '08:00', end: '16:00', templateId: 'sw-morning', shiftType: 'morning' },
  { id: 'sh2',  staffId: 's4', day: 'Mon', start: '08:00', end: '16:00', templateId: 'sw-morning', shiftType: 'morning' },
  { id: 'sh3',  staffId: 's6', day: 'Mon', start: '08:00', end: '16:00', templateId: 'sw-morning', shiftType: 'morning' },
  { id: 'sh4',  staffId: 's8', day: 'Mon', start: '08:00', end: '16:00', templateId: 'sw-morning', shiftType: 'morning' },

  // Afternoon shift (sw-afternoon): Raja, Nadia, Junaid
  { id: 'sh5',  staffId: 's3', day: 'Mon', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh6',  staffId: 's5', day: 'Mon', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh7',  staffId: 's10', day: 'Mon', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },

  // Evening shift (sw-evening): Raja, Zainab, Junaid
  { id: 'sh8',  staffId: 's3', day: 'Tue', start: '17:00', end: '01:00', templateId: 'sw-evening' },
  { id: 'sh9',  staffId: 's7', day: 'Tue', start: '17:00', end: '01:00', templateId: 'sw-evening' },

  // Night shift (sw-night): Usman, Rehan
  { id: 'sh10', staffId: 's9', day: 'Mon', start: '22:00', end: '06:00', templateId: 'sw-night', shiftType: 'night' },
  { id: 'sh11', staffId: 's11', day: 'Mon', start: '22:00', end: '06:00', templateId: 'sw-night', shiftType: 'night' },

  // Tue
  { id: 'sh12', staffId: 's2', day: 'Tue', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh13', staffId: 's4', day: 'Tue', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh14', staffId: 's8', day: 'Tue', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh15', staffId: 's5', day: 'Tue', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh16', staffId: 's10', day: 'Tue', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },

  // Wed
  { id: 'sh17', staffId: 's2', day: 'Wed', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh18', staffId: 's6', day: 'Wed', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh19', staffId: 's3', day: 'Wed', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh20', staffId: 's7', day: 'Wed', start: '17:00', end: '01:00', templateId: 'sw-evening' },
  { id: 'sh21', staffId: 's9', day: 'Wed', start: '22:00', end: '06:00', templateId: 'sw-night' },

  // Thu
  { id: 'sh22', staffId: 's2', day: 'Thu', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh23', staffId: 's4', day: 'Thu', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh24', staffId: 's8', day: 'Thu', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh25', staffId: 's3', day: 'Thu', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh26', staffId: 's5', day: 'Thu', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh27', staffId: 's10', day: 'Thu', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },

  // Fri
  { id: 'sh28', staffId: 's2', day: 'Fri', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh29', staffId: 's4', day: 'Fri', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh30', staffId: 's6', day: 'Fri', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh31', staffId: 's3', day: 'Fri', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh32', staffId: 's5', day: 'Fri', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh33', staffId: 's7', day: 'Fri', start: '17:00', end: '01:00', templateId: 'sw-evening' },
  { id: 'sh34', staffId: 's9', day: 'Fri', start: '22:00', end: '06:00', templateId: 'sw-night' },
  { id: 'sh35', staffId: 's11', day: 'Fri', start: '22:00', end: '06:00', templateId: 'sw-night' },

  // Sat
  { id: 'sh36', staffId: 's2', day: 'Sat', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh37', staffId: 's8', day: 'Sat', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'sh38', staffId: 's3', day: 'Sat', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh39', staffId: 's5', day: 'Sat', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh40', staffId: 's7', day: 'Sat', start: '17:00', end: '01:00', templateId: 'sw-evening' },
  { id: 'sh41', staffId: 's11', day: 'Sat', start: '22:00', end: '06:00', templateId: 'sw-night' },

  // Sun
  { id: 'sh42', staffId: 's3', day: 'Sun', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'sh43', staffId: 's7', day: 'Sun', start: '17:00', end: '01:00', templateId: 'sw-evening' },
  { id: 'sh44', staffId: 's9', day: 'Sun', start: '22:00', end: '06:00', templateId: 'sw-night' },
  { id: 'sh45', staffId: 's11', day: 'Sun', start: '22:00', end: '06:00', templateId: 'sw-night' },
];

// Previous week's roster — used by "Copy Previous Week" in the Shifts page.
export const INITIAL_PREV_SHIFTS: Shift[] = [
  { id: 'pw1',  staffId: 's2',  day: 'Mon', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'pw2',  staffId: 's4',  day: 'Mon', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'pw3',  staffId: 's6',  day: 'Mon', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'pw4',  staffId: 's3',  day: 'Mon', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'pw5',  staffId: 's5',  day: 'Mon', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'pw6',  staffId: 's7',  day: 'Mon', start: '17:00', end: '01:00', templateId: 'sw-evening' },
  { id: 'pw7',  staffId: 's9',  day: 'Mon', start: '22:00', end: '06:00', templateId: 'sw-night' },
  { id: 'pw8',  staffId: 's2',  day: 'Tue', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'pw9',  staffId: 's8',  day: 'Tue', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'pw10', staffId: 's3',  day: 'Tue', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'pw11', staffId: 's10', day: 'Tue', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'pw12', staffId: 's9',  day: 'Tue', start: '22:00', end: '06:00', templateId: 'sw-night' },
  { id: 'pw13', staffId: 's11', day: 'Tue', start: '22:00', end: '06:00', templateId: 'sw-night' },
  { id: 'pw14', staffId: 's2',  day: 'Wed', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'pw15', staffId: 's4',  day: 'Wed', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'pw16', staffId: 's6',  day: 'Wed', start: '08:00', end: '16:00', templateId: 'sw-morning' },
  { id: 'pw17', staffId: 's3',  day: 'Wed', start: '14:00', end: '22:00', templateId: 'sw-afternoon' },
  { id: 'pw18', staffId: 's7',  day: 'Wed', start: '17:00', end: '01:00', templateId: 'sw-evening' },
  { id: 'pw19', staffId: 's9',  day: 'Wed', start: '22:00', end: '06:00', templateId: 'sw-night' },
  { id: 'pw20', staffId: 's11', day: 'Wed', start: '22:00', end: '06:00', templateId: 'sw-night' },
];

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
}

export const INITIAL_ATTENDANCE: AttendanceRecord[] = [
  // s2 = Kamran (manager, morning)
  { id: 'a1',  staffId: 's2', date: '2026-08-08', clockIn: '07:55', clockOut: '16:05', totalHours: 8.2, status: 'on-time', note: 'Opened register' },
  { id: 'a11', staffId: 's2', date: '2026-08-07', clockIn: '08:02', clockOut: '16:10', totalHours: 8.1, status: 'on-time' },
  // s3 = Raja (manager, afternoon/evening)
  { id: 'a2',  staffId: 's3', date: '2026-08-08', clockIn: '14:10', clockOut: '22:15', totalHours: 8.1, status: 'on-time' },
  { id: 'a13', staffId: 's3', date: '2026-08-07', clockIn: '14:00', clockOut: '23:05', totalHours: 9.1, status: 'on-time' },
  // s4 = Maryam (cashier, morning)
  { id: 'a3',  staffId: 's4', date: '2026-08-08', clockIn: '08:10', clockOut: '16:00', totalHours: 7.8, status: 'on-time', note: 'Till counted' },
  // s5 = Nadia (cashier, afternoon)
  { id: 'a4',  staffId: 's5', date: '2026-08-08', clockIn: '14:22', clockOut: '22:00', totalHours: 7.6, status: 'late', note: 'Late start' },
  // s6 = Fatima (waiter, morning)
  { id: 'a5',  staffId: 's6', date: '2026-08-08', clockIn: '08:05', clockOut: '16:02', totalHours: 8.0, status: 'on-time' },
  // s7 = Zainab (waiter, evening)
  { id: 'a6',  staffId: 's7', date: '2026-08-08', clockIn: '17:15', clockOut: '01:05', totalHours: 7.8, status: 'on-time' },
  // s8 = Hassan (head-chef, morning)
  { id: 'a7',  staffId: 's8', date: '2026-08-08', clockIn: '07:58', clockOut: '16:08', totalHours: 8.2, status: 'on-time' },
  // s9 = Usman (line-cook, night)
  { id: 'a8',  staffId: 's9', date: '2026-08-08', clockIn: '22:02', clockOut: '06:10', totalHours: 8.1, status: 'on-time' },
  // s10 = Junaid (rider, afternoon)
  { id: 'a9',  staffId: 's10', date: '2026-08-08', clockIn: '14:00', clockOut: '22:30', totalHours: 8.5, status: 'on-time' },
  // s11 = Rehan (driver, night)
  { id: 'a10', staffId: 's11', date: '2026-08-08', clockIn: '22:05', clockOut: '05:58', totalHours: 7.9, status: 'on-time' },
];

export function rupees(n: number) {
  return 'Rs ' + Math.round(n).toLocaleString('en-PK');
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

export const INITIAL_LEAVE: LeaveRequest[] = [
  { id: 'lv1', staffId: 's9',  type: 'sick',    from: '2026-08-10', to: '2026-08-11', reason: 'Fever', status: 'pending', paid: true },
  { id: 'lv2', staffId: 's7',  type: 'annual',  from: '2026-08-15', to: '2026-08-17', reason: 'Personal trip', status: 'approved', paid: true },
  { id: 'lv3', staffId: 's10', type: 'unpaid',  from: '2026-08-18', to: '2026-08-18', reason: 'Personal errand', status: 'pending', paid: false },
];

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

export const INITIAL_ADJUSTMENTS: PayrollAdjustment[] = [
  { id: 'adj1', staffId: 's8',  period: '2026-08', type: 'bonus',     amount: 15000, note: 'Ramadan bonus' },
  { id: 'adj2', staffId: 's2',  period: '2026-08', type: 'bonus',     amount: 10000, note: 'Team target hit' },
  { id: 'adj3', staffId: 's5',  period: '2026-08', type: 'advance',   amount: 5000,  note: 'Salary advance' },
];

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
export interface ActivityEntry {
  id: string;
  ts: number; // epoch ms
  actorId: string; // staff id who performed the action
  action: string; // short verb-phrase, e.g. "Ran payroll"
  detail: string; // human context, e.g. "August 2026 · 12 staff"
}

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
    else if (!/^\d{4,6}$/.test(pin)) e.pin = 'PIN must be 4 to 6 digits.';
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

// Generate a unique 4-digit POS PIN that does not collide with existing staff.
export function generateUniquePin(all: StaffMember[]): string {
  const used = new Set(all.map((s) => (s.pin ?? '').trim()));
  let pin = '';
  do {
    pin = String(1000 + Math.floor(Math.random() * 9000));
  } while (used.has(pin));
  return pin;
}
