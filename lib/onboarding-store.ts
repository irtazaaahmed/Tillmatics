/**
 * New-hire onboarding — the steps a hire must clear before they are safe to
 * put on a till or onto a food line.
 *
 * The trap this design exists to avoid: a tick-box screen where a manager
 * paints everything green without anything being true. So every task carries
 * `kind: 'auto' | 'manual'`. An AUTO task (CNIC captured, POS PIN issued, role
 * assigned) is derived at read time from the live staff record and is never
 * stored — the moment a manager deletes the CNIC the step goes back to open.
 * A MANUAL task (allergen briefing, uniform, shadowed shift, cash handover)
 * genuinely needs a human, so it stores who signed it off and when.
 *
 * One record per staff id, started explicitly or lazily from `hireDate`, built
 * from a task template whose `dueAfterDays` offsets make "day 3 of a 14-day
 * plan" computable. Onboarded status is fully derived: reopening any step
 * un-onboards the hire — there is no sticky green.
 *
 * The plan records start EMPTY: onboarding follows the real roster from
 * lib/staff-store, no fake new hires, no pre-completed steps. Day maths is
 * done through lib/batch-expiry's `daysToExpiry` so it agrees with the rest of
 * the app (local midnights, DST-safe; due today is due, not overdue).
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, cross-tab `storage` sync, useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { hasConfiguredPin } from '@/lib/pin-security';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { daysToExpiry } from '@/lib/batch-expiry';
import { getStaffSnapshot } from '@/lib/staff-store';
import { ROLE_META, roleUsesPin, type CustomRole, type RoleKey, type StaffMember } from '@/components/staff/staff-data';

const KEY = 'rms:staff-onboarding';

/* --------------------------------- Types ---------------------------------- */

export type TaskKind = 'auto' | 'manual';

/** Which fact on the staff record proves an auto step. */
export type AutoCheck = 'id-proof' | 'pos-pin' | 'role-assigned';
export const AUTO_CHECKS: AutoCheck[] = ['id-proof', 'pos-pin', 'role-assigned'];

export interface TaskSpec {
  /** Unique within a plan. */
  key: string;
  label: string;
  kind: TaskKind;
  /** Days after the plan start that this step is due. Whole number, 0..365. */
  dueAfterDays: number;
  /** Auto steps must name the staff-record fact that verifies them. */
  check?: AutoCheck;
  hint?: string;
}

export interface TaskTemplate {
  id: string;
  label: string;
  blurb: string;
  tasks: TaskSpec[];
}

/** One human sign-off: who ticked it, when. */
export interface ManualDone {
  by: string;
  at: number;
}

export interface OnboardingRecord {
  id: string;
  staffId: string;
  templateId: string;
  /** ISO yyyy-mm-dd the plan counts from — the hire's hireDate unless moved. */
  startISO: string;
  createdAt: number;
  /** Snapshot of the plan at start time, so later template edits can't rewrite history. */
  tasks: TaskSpec[];
  /** Manual completions ONLY. Auto steps never appear here — they are derived. */
  manualDone: Record<string, ManualDone>;
}

interface OnboardingState {
  records: OnboardingRecord[];
  templates: TaskTemplate[];
}

/* ------------------------------- Templates -------------------------------- */

/**
 * The two plans a restaurant actually runs. Till staff clear cash-handling
 * steps; kitchen staff never touch a till, so their plan carries no PIN or
 * cash-handover step at all — a template that lies about the job is worse
 * than one that is missing.
 */
export const BUILTIN_TEMPLATES: TaskTemplate[] = [
  {
    id: 'tpl-till',
    label: 'Floor & till — 14 days',
    blurb: 'Front-of-house and anyone who opens a register.',
    tasks: [
      { key: 'role', label: 'Role assigned in Staff', kind: 'auto', check: 'role-assigned', dueAfterDays: 0, hint: 'Verified live: the role must resolve to a built-in or custom role.' },
      { key: 'id-proof', label: 'Government ID / CNIC captured', kind: 'auto', check: 'id-proof', dueAfterDays: 1, hint: 'Verified live from the staff record — there is no tick here.' },
      { key: 'pin', label: 'POS PIN issued', kind: 'auto', check: 'pos-pin', dueAfterDays: 2, hint: 'Verified live: 6 digits on the staff record, or a role that never carries a PIN.' },
      { key: 'allergen', label: 'Allergen & food-hygiene briefing', kind: 'manual', dueAfterDays: 3 },
      { key: 'uniform', label: 'Uniform issued', kind: 'manual', dueAfterDays: 4 },
      { key: 'shadow', label: 'First shift shadowed', kind: 'manual', dueAfterDays: 7 },
      { key: 'cash', label: 'Cash-handling handover', kind: 'manual', dueAfterDays: 13 },
    ],
  },
  {
    id: 'tpl-kitchen',
    label: 'Kitchen line — 7 days',
    blurb: 'Prep, line and porters. No till steps — they never open a drawer.',
    tasks: [
      { key: 'role', label: 'Role assigned in Staff', kind: 'auto', check: 'role-assigned', dueAfterDays: 0 },
      { key: 'id-proof', label: 'Government ID / CNIC captured', kind: 'auto', check: 'id-proof', dueAfterDays: 1 },
      { key: 'allergen', label: 'Allergen & food-hygiene briefing', kind: 'manual', dueAfterDays: 1 },
      { key: 'uniform', label: 'Uniform issued', kind: 'manual', dueAfterDays: 2 },
      { key: 'shadow', label: 'First shift shadowed', kind: 'manual', dueAfterDays: 6 },
    ],
  },
];

const EMPTY: OnboardingState = { records: [], templates: BUILTIN_TEMPLATES };

/* --------------------------------- State ---------------------------------- */

let state: OnboardingState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): OnboardingState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<OnboardingState>(window.localStorage.getItem(KEY), EMPTY);
    return {
      records: Array.isArray(stored?.records) ? stored.records : [],
      // Templates are built-in defaults unless the venue stored its own — same
      // rule as the HACCP points (lib/haccp-store.ts).
      templates: Array.isArray(stored?.templates) && stored.templates.length ? stored.templates : BUILTIN_TEMPLATES,
    };
  } catch {
    return EMPTY;
  }
}

if (typeof window !== 'undefined') {
  state = read();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) {
      state = read();
      emit();
    }
  });
}

function commit(next: OnboardingState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

/* -------------------------------- Date maths ------------------------------- */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const pad2 = (n: number) => String(n).padStart(2, '0');
const localISO = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** startISO + n days, on a local calendar (a DST day inside the window shifts
 *  both midnights equally, so the day count stays exact — same rationale as lib/batch-expiry). */
function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return localISO(d);
}

/* ------------------------------ Verification ------------------------------- */

/** Does a role key resolve — built-in ROLE_META or a manager-created custom role? */
export function roleResolves(role: string, customRoles: CustomRole[]): boolean {
  return !!ROLE_META[role as RoleKey] || customRoles.some((r) => r.key === role);
}

/**
 * The single auto-verification rule for one check, read off the LIVE staff
 * record. `pos-pin` deliberately reuses validateStaffForm's rule (staff-data):
 * only cashier/manager/owner carry a PIN, and one that exists is exactly 6
 * digits. A waiter's PIN step is verified by the role never needing one —
 * anything weaker would let half-typed credentials pass.
 */
export function autoVerified(check: AutoCheck, member: StaffMember, customRoles: CustomRole[]): boolean {
  switch (check) {
    case 'id-proof':
      return !!(member.idProof && member.idProof.trim());
    case 'pos-pin':
      return !roleUsesPin(member.role) || hasConfiguredPin(member.pin);
    case 'role-assigned':
      return roleResolves(member.role, customRoles);
  }
}

/* -------------------------------- Derived view ----------------------------- */

export interface TaskState extends TaskSpec {
  dueISO: string;
  /** Whole calendar days until due; negative is already past. From batch-expiry. */
  daysLeft: number;
  done: boolean;
  /** Open AND past its due date. A completed step is never overdue. */
  overdue: boolean;
  /** Manual only: who signed it off and when. Auto steps carry neither. */
  completedBy: string | null;
  completedAt: number | null;
}

export interface OnboardingView {
  record: OnboardingRecord | null;
  tasks: TaskState[];
  total: number;
  done: number;
  pct: number;
  overdueKeys: string[];
  /** 1 on the start date, 3 on day three… Null when no plan is running. */
  dayNumber: number | null;
  /** Length of the plan in days: the widest due offset, counting day 1. */
  planDays: number;
  /** All tasks complete RIGHT NOW. Derived — reopen a step and this flips. */
  onboarded: boolean;
}

/**
 * Render one hire's plan against the CURRENT staff record. Nothing is cached:
 * an auto step's `done` is re-derived on every call, which is exactly why
 * deleting a CNIC reopens the step without anyone touching this screen.
 */
export function deriveView(
  record: OnboardingRecord | null,
  member: StaffMember | null,
  customRoles: CustomRole[] = [],
  today = new Date(),
): OnboardingView {
  if (!record) {
    return { record: null, tasks: [], total: 0, done: 0, pct: 0, overdueKeys: [], dayNumber: null, planDays: 0, onboarded: false };
  }
  const tasks: TaskState[] = record.tasks.map((t) => {
    const dueISO = addDaysISO(record.startISO, t.dueAfterDays);
    const daysLeft = daysToExpiry(dueISO, today);
    const manual = record.manualDone[t.key];
    const done =
      t.kind === 'auto'
        ? !!member && !!t.check && autoVerified(t.check, member, customRoles)
        : !!manual;
    return { ...t, dueISO, daysLeft, done, overdue: !done && daysLeft < 0, completedBy: manual?.by ?? null, completedAt: manual?.at ?? null };
  });
  const done = tasks.filter((t) => t.done).length;
  return {
    record,
    tasks,
    total: tasks.length,
    done,
    pct: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
    overdueKeys: tasks.filter((t) => t.overdue).map((t) => t.key),
    dayNumber: Math.max(1, 1 - daysToExpiry(record.startISO, today)),
    planDays: tasks.length ? Math.max(...tasks.map((t) => t.dueAfterDays)) + 1 : 0,
    onboarded: tasks.length > 0 && done === tasks.length,
  };
}

/* ------------------------------ Plan validation ---------------------------- */

/** Human-readable problems with a task list, as data. Empty = fit to store. */
export function validatePlanTasks(tasks: unknown): string[] {
  if (!Array.isArray(tasks) || tasks.length === 0) return ['A plan with no steps would show a green board with nothing behind it.'];
  const errors: string[] = [];
  const keys = new Set<string>();
  for (const t of tasks as TaskSpec[]) {
    if (!t || typeof t.key !== 'string' || !t.key.trim()) errors.push('Every step needs a key.');
    else if (keys.has(t.key)) errors.push(`Step keys must be unique ("${t.key}" repeats).`);
    else keys.add(t.key);
    if (!t || typeof t.label !== 'string' || !t.label.trim()) errors.push('Every step needs a label.');
    if (!t || (t.kind !== 'auto' && t.kind !== 'manual')) errors.push(`Step "${t?.key ?? '?'}" must be auto or manual.`);
    if (!t || !Number.isInteger(t.dueAfterDays) || t.dueAfterDays < 0 || t.dueAfterDays > 365) {
      errors.push(`Due offsets must be whole days between 0 and 365 (step "${t?.key ?? '?'}").`);
    }
    if (t?.kind === 'auto' && !AUTO_CHECKS.includes(t.check as AutoCheck)) {
      errors.push(`Auto step "${t.key}" must name the staff-record fact that verifies it.`);
    }
  }
  return errors;
}

/* --------------------------------- Actions --------------------------------- */

type Refusal = { ok: false; error: string };

/** Plans must be stored against people who exist. useStaff() and getStaffSnapshot()
 *  are the same roster; a hand-typed id can never create a record for a ghost. */
export function startOnboarding(input: {
  staffId: string;
  templateId: string;
  startISO?: string;
}): { ok: true; id: string } | Refusal {
  const member = getStaffSnapshot().find((m) => m.id === input.staffId);
  if (!member) return { ok: false, error: 'That staff id is not on the roster — onboarding follows real hires only.' };
  if (state.records.some((r) => r.staffId === input.staffId)) {
    return { ok: false, error: 'This hire already has an onboarding plan.' };
  }
  const template = state.templates.find((t) => t.id === input.templateId);
  if (!template) return { ok: false, error: 'Unknown onboarding plan.' };
  const errors = validatePlanTasks(template.tasks);
  if (errors.length) return { ok: false, error: errors[0] };
  if (input.startISO && !ISO_DATE.test(input.startISO)) return { ok: false, error: 'Start date must be a real date.' };

  const id = `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const record: OnboardingRecord = {
    id,
    staffId: member.id,
    templateId: template.id,
    // Lazy start: no explicit date means the plan counts from the hire's hireDate.
    startISO: input.startISO || (ISO_DATE.test(member.hireDate) ? member.hireDate : localISO(new Date())),
    createdAt: Date.now(),
    tasks: template.tasks.map((t) => ({ ...t })),
    manualDone: {},
  };
  commit({ ...state, records: [...state.records, record] });
  logActivity('Started onboarding', `${member.firstName} ${member.lastName} · ${template.label}`, { module: 'staff', severity: 'info' });
  return { ok: true, id };
}

function recordOf(staffId: string): OnboardingRecord | undefined {
  return state.records.find((r) => r.staffId === staffId);
}

/**
 * Tick a MANUAL step. Auto steps refuse — their truth lives on the staff
 * record, and a stored tick for them is exactly the fabricated green this
 * screen exists to prevent.
 */
export function completeTask(staffId: string, taskKey: string, actorId: string): { ok: true } | Refusal {
  const record = recordOf(staffId);
  if (!record) return { ok: false, error: 'No onboarding plan for this hire yet.' };
  const task = record.tasks.find((t) => t.key === taskKey);
  if (!task) return { ok: false, error: 'Unknown step in this plan.' };
  if (task.kind === 'auto') return { ok: false, error: 'This step verifies itself from the staff record — fix the record, not a tick.' };
  if (!actorId.trim()) return { ok: false, error: 'Name who delivered this step — an unsigned tick is no evidence.' };
  if (record.manualDone[taskKey]) return { ok: false, error: 'This step is already signed off.' };
  commit({
    ...state,
    records: state.records.map((r) =>
      r.id === record.id ? { ...r, manualDone: { ...r.manualDone, [taskKey]: { by: actorId.trim(), at: Date.now() } } } : r,
    ),
  });
  logActivity('Completed an onboarding step', `${staffId} · ${task.label}`, { module: 'staff', severity: 'success' });
  return { ok: true };
}

/** Undo a human sign-off. Only manual steps have a tick to undo. */
export function reopenTask(staffId: string, taskKey: string): { ok: true } | Refusal {
  const record = recordOf(staffId);
  if (!record) return { ok: false, error: 'No onboarding plan for this hire yet.' };
  const task = record.tasks.find((t) => t.key === taskKey);
  if (!task) return { ok: false, error: 'Unknown step in this plan.' };
  if (task.kind === 'auto') return { ok: false, error: 'Auto-verified steps reopen themselves when the staff record changes — there is no tick here to undo.' };
  if (!record.manualDone[taskKey]) return { ok: false, error: 'This step is not signed off yet.' };
  const manualDone = { ...record.manualDone };
  delete manualDone[taskKey];
  commit({ ...state, records: state.records.map((r) => (r.id === record.id ? { ...r, manualDone } : r)) });
  logActivity('Reopened an onboarding step', `${staffId} · ${task.label}`, { module: 'staff', severity: 'warning' });
  return { ok: true };
}

/** Move one step's deadline for this hire (offsets 0..365, whole days). */
export function setTaskDue(staffId: string, taskKey: string, dueAfterDays: number): { ok: true } | Refusal {
  const record = recordOf(staffId);
  if (!record) return { ok: false, error: 'No onboarding plan for this hire yet.' };
  const task = record.tasks.find((t) => t.key === taskKey);
  if (!task) return { ok: false, error: 'Unknown step in this plan.' };
  if (!Number.isInteger(dueAfterDays) || dueAfterDays < 0 || dueAfterDays > 365) {
    return { ok: false, error: 'Due offsets must be whole days between 0 and 365.' };
  }
  commit({
    ...state,
    records: state.records.map((r) =>
      r.id === record.id ? { ...r, tasks: r.tasks.map((t) => (t.key === taskKey ? { ...t, dueAfterDays } : t)) } : r,
    ),
  });
  logActivity('Moved an onboarding deadline', `${staffId} · ${task.label} → day ${dueAfterDays + 1}`, { module: 'staff', severity: 'info' });
  return { ok: true };
}

/** Add a one-off step to this hire's plan. Always manual — an auto step must
 *  name a staff-record fact, which is a developer claim, not a manager one. */
export function addTask(staffId: string, input: { label: string; dueAfterDays: number }): { ok: true; key: string } | Refusal {
  const record = recordOf(staffId);
  if (!record) return { ok: false, error: 'No onboarding plan for this hire yet.' };
  const label = input.label.trim();
  if (!label) return { ok: false, error: 'Give the step a label.' };
  if (!Number.isInteger(input.dueAfterDays) || input.dueAfterDays < 0 || input.dueAfterDays > 365) {
    return { ok: false, error: 'Due offsets must be whole days between 0 and 365.' };
  }
  const key = `step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const errors = validatePlanTasks([...record.tasks, { key, label, kind: 'manual' as TaskKind, dueAfterDays: input.dueAfterDays }]);
  if (errors.length) return { ok: false, error: errors[0] };
  commit({ ...state, records: state.records.map((r) => (r.id === record.id ? { ...r, tasks: [...r.tasks, { key, label, kind: 'manual', dueAfterDays: input.dueAfterDays }] } : r)) });
  logActivity('Added an onboarding step', `${staffId} · ${label}`, { module: 'staff', severity: 'info' });
  return { ok: true, key };
}

/** Register a house plan. An empty or half-typed template is refused here so
 *  startOnboarding can never snapshot a plan with nothing behind it. */
export function addTemplate(input: { label: string; blurb?: string; tasks: TaskSpec[] }): { ok: true; id: string } | Refusal {
  if (!input.label.trim()) return { ok: false, error: 'Give the plan a name.' };
  const errors = validatePlanTasks(input.tasks);
  if (errors.length) return { ok: false, error: errors[0] };
  const id = `tpl-${Date.now().toString(36)}`;
  commit({
    ...state,
    templates: [...state.templates, { id, label: input.label.trim(), blurb: input.blurb?.trim() ?? '', tasks: input.tasks.map((t) => ({ ...t })) }],
  });
  logActivity('Added an onboarding plan', `${input.label.trim()} · ${input.tasks.length} steps`, { module: 'staff', severity: 'info' });
  return { ok: true, id };
}

/* -------------------------------- Snapshots -------------------------------- */

export const getOnboarding = () => state;

export function useOnboarding(): OnboardingState {
  return useSyncExternalStore(subscribe, getOnboarding, () => EMPTY);
}
