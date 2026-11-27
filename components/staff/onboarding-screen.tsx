'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CalendarClock,
  ClipboardCheck,
  FileText,
  KeyRound,
  Plus,
  RotateCcw,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Meter,
  Metric,
  Panel,
  Rail,
  Scroll,
  StatusChip,
  Toolbar,
} from '@/components/shared/module-ui';
import {
  addTask,
  completeTask,
  deriveView,
  reopenTask,
  setTaskDue,
  startOnboarding,
  useOnboarding,
  type OnboardingView,
  type TaskState,
} from '@/lib/onboarding-store';
import { useCustomRoles, useCurrentUserId, useStaff } from '@/lib/staff-store';
import { ROLE_META, fullName, roleUsesPin, type RoleKey, type StaffMember } from '@/components/staff/staff-data';
import { cn } from '@/lib/utils';

/** What a pending auto step needs, in the manager's words — the fix is always
 *  in the Staff module, never a tick on this screen. */
const AUTO_FIX: Record<string, string> = {
  'id-proof': 'Needs the CNIC written on the staff record',
  'pos-pin': 'Needs a 6-digit POS PIN on the staff record',
  'role-assigned': 'Needs a role that resolves in Staff → Roles',
};

const FILTERS = [
  { id: 'all', label: 'All hires' },
  { id: 'progress', label: 'In onboarding' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'done', label: 'Done' },
] as const;

type FilterId = (typeof FILTERS)[number]['id'];

const fmtDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });

const roleLabel = (role: string) => ROLE_META[role as RoleKey]?.label ?? role;

interface HireRow {
  member: StaffMember;
  view: OnboardingView;
}

function rowTone(view: OnboardingView): { tone: 'good' | 'warn' | 'bad' | 'idle'; label: string; icon: typeof Users } {
  if (!view.record) return { tone: 'idle', label: 'Not started', icon: UserPlus };
  if (view.onboarded) return { tone: 'good', label: 'Onboarded', icon: BadgeCheck };
  if (view.overdueKeys.length) return { tone: 'bad', label: 'Overdue', icon: AlertTriangle };
  if (view.tasks.some((t) => t.kind === 'auto' && !t.done)) return { tone: 'warn', label: 'Proof missing', icon: KeyRound };
  return { tone: 'warn', label: 'In progress', icon: ClipboardCheck };
}

/** One hire on the board: name, role, day-N, progress, rail + chip. */
function HireBoardRow({
  row,
  selected,
  onSelect,
}: {
  row: HireRow;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { member, view } = row;
  const state = rowTone(view);
  const meterTone = view.onboarded ? 'emerald' : view.overdueKeys.length ? 'red' : view.record ? 'indigo' : 'amber';
  return (
    <button
      type="button"
      onClick={() => onSelect(member.id)}
      aria-pressed={selected}
      className={cn(
        'grid w-full grid-cols-[3px_minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b border-gray-100 px-4 py-2.5 text-left transition-colors last:border-b-0 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:border-border dark:hover:bg-muted/50 motion-reduce:transition-none',
        selected && 'bg-indigo-50/70 dark:bg-indigo-950/30',
      )}
    >
      <Rail tone={state.tone} className="self-stretch" />
      <div className="min-w-0">
        <p className="truncate text-[12.5px] font-semibold text-foreground">{fullName(member)}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
          <span>{roleLabel(member.role)}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{view.record ? `Day ${view.dayNumber} of ${view.planDays}` : 'No plan yet'}</span>
          <span aria-hidden="true">·</span>
          <span>hired {fmtDate(member.hireDate)}</span>
        </p>
      </div>
      <div className="w-24 shrink-0">
        <Meter value={view.pct} tone={meterTone} />
        <p className="mt-1 text-right text-[10.5px] tabular-nums text-muted-foreground">
          {view.record ? `${view.done}/${view.total}` : '—'}
        </p>
      </div>
      <StatusChip tone={state.tone} label={state.label} icon={state.icon} className="justify-self-end" />
    </button>
  );
}

/** One step of the selected hire's plan. Auto steps show their verification,
 *  manual steps show their sign-off — the two must never look the same. */
function StepRow({
  task,
  actorName,
  onComplete,
  onReopen,
  onShiftDue,
  shifting,
  shiftValue,
  onShiftChange,
  onShiftSave,
}: {
  task: TaskState;
  actorName: (id: string) => string;
  onComplete: () => void;
  onReopen: () => void;
  onShiftDue: () => void;
  shifting: boolean;
  shiftValue: string;
  onShiftChange: (v: string) => void;
  onShiftSave: () => void;
}) {
  const auto = task.kind === 'auto';
  const tone = task.done ? 'good' : task.overdue ? 'bad' : auto ? 'warn' : 'idle';
  return (
    <li className="border-b border-gray-100 last:border-b-0 dark:border-border">
      <div className="grid grid-cols-[3px_minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-2.5">
        <Rail tone={tone} className="self-stretch" />
        <div className="min-w-0">
          <p className="text-[12px] font-semibold text-foreground">{task.label}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10.5px] text-muted-foreground">
            {auto ? (
              <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-[0.06em] text-indigo-700 dark:text-indigo-300">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" /> Auto-verified
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-[0.06em]">
                <ClipboardCheck className="h-3 w-3" aria-hidden="true" /> Manager tick
              </span>
            )}
            <span aria-hidden="true">·</span>
            <span className="tabular-nums" title={`Due day ${task.dueAfterDays + 1} of the plan`}>
              due {fmtDate(task.dueISO)}
            </span>
            {auto && !task.done && <span>— {AUTO_FIX[task.check ?? ''] ?? 'staff record incomplete'}</span>}
            {!auto && task.done && task.completedAt && (
              <span title={`Signed off ${new Date(task.completedAt).toLocaleString()}`}>
                by {actorName(task.completedBy ?? '')} · {new Date(task.completedAt).toLocaleDateString(undefined, { day: '2-digit', month: 'short' })}
              </span>
            )}
          </p>
          {shifting && (
            <div className="mt-2 flex items-center gap-2">
              <label className="sr-only" htmlFor={`shift-${task.key}`}>
                New due offset for {task.label}, in days after start
              </label>
              <input
                id={`shift-${task.key}`}
                inputMode="numeric"
                value={shiftValue}
                onChange={(e) => onShiftChange(e.target.value)}
                className={cn(FIELD, 'w-20 tabular-nums')}
              />
              <button type="button" onClick={onShiftSave} className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}>
                Save
              </button>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {auto ? (
            <StatusChip
              tone={task.done ? 'good' : 'bad'}
              label={task.done ? 'Verified' : 'No proof'}
              icon={task.done ? BadgeCheck : AlertTriangle}
            />
          ) : task.done ? (
            <button type="button" onClick={onReopen} className={cn(BTN_GHOST, 'h-7 gap-1 px-2 text-[11px]')} title="Undo this sign-off — the hire stops counting as onboarded">
              <RotateCcw className="h-3 w-3" aria-hidden="true" /> Reopen
            </button>
          ) : (
            <button type="button" onClick={onComplete} className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}>
              Sign off
            </button>
          )}
          {!task.done && !auto && (
            <button type="button" onClick={onShiftDue} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} title="Move this deadline, in days from plan start">
              Shift
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

export default function OnboardingScreen() {
  const staff = useStaff();
  const customRoles = useCustomRoles();
  const currentUserId = useCurrentUserId();
  const { records, templates } = useOnboarding();

  const [today, setToday] = useState(() => new Date());
  const [filter, setFilter] = useState<FilterId>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState({ templateId: 'tpl-till', startISO: '' });
  const [newStep, setNewStep] = useState({ label: '', days: '5' });
  const [shift, setShift] = useState<{ key: string; value: string } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad' | 'warn'; text: string } | null>(null);

  // Ages "overdue" without a timer: every write refreshes the clock.
  const touch = () => setToday(new Date());
  const actorName = (id: string) => {
    const m = staff.find((s) => s.id === id);
    return m ? fullName(m) : id;
  };

  const rows = useMemo<HireRow[]>(
    () =>
      staff.map((member) => ({
        member,
        view: deriveView(records.find((r) => r.staffId === member.id) ?? null, member, customRoles, today),
      })),
    [staff, records, customRoles, today],
  );

  const started = rows.filter((r) => r.view.record);
  const inProgress = started.filter((r) => !r.view.onboarded);
  const doneRows = started.filter((r) => r.view.onboarded);
  const overdueSteps = started.reduce((sum, r) => sum + r.view.overdueKeys.length, 0);
  const awaitingProof = inProgress.filter((r) => r.view.tasks.some((t) => t.kind === 'auto' && !t.done));

  const visible = rows.filter((r) => {
    if (filter === 'progress') return !!r.view.record && !r.view.onboarded;
    if (filter === 'done') return r.view.onboarded;
    if (filter === 'attention') return !!r.view.record && (r.view.overdueKeys.length > 0 || r.view.tasks.some((t) => t.kind === 'auto' && !t.done));
    return true;
  });

  const selected = rows.find((r) => r.member.id === selectedId) ?? null;

  function submitStart(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return setFeedback({ kind: 'bad', text: 'Pick a hire on the left first.' });
    const result = startOnboarding({ staffId: selected.member.id, templateId: form.templateId, startISO: form.startISO || undefined });
    if (!result.ok) return setFeedback({ kind: 'bad', text: result.error });
    setFeedback({
      kind: 'ok',
      text: `Plan started for ${fullName(selected.member)}${form.startISO || selected.member.hireDate ? '' : ' from the hire date'}. Auto steps verify themselves against the staff record.`,
    });
    touch();
  }

  function signOff(taskKey: string) {
    if (!selected) return;
    const result = completeTask(selected.member.id, taskKey, currentUserId);
    if (!result.ok) return setFeedback({ kind: 'bad', text: result.error });
    setFeedback({ kind: 'ok', text: 'Signed off. Auto-verified steps never need this — they read the staff record.' });
    touch();
  }

  function reopen(taskKey: string) {
    if (!selected) return;
    const result = reopenTask(selected.member.id, taskKey);
    if (!result.ok) return setFeedback({ kind: 'bad', text: result.error });
    setFeedback({ kind: 'warn', text: 'Step reopened — if that was their last open step, this hire is no longer onboarded.' });
    touch();
  }

  function submitNewStep(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const days = Number.parseInt(newStep.days, 10);
    const result = addTask(selected.member.id, { label: newStep.label, dueAfterDays: days });
    if (!result.ok) return setFeedback({ kind: 'bad', text: result.error });
    setNewStep({ label: '', days: '5' });
    setFeedback({ kind: 'ok', text: 'Extra step added — it will need a manager sign-off.' });
    touch();
  }

  function saveShift(taskKey: string) {
    if (!selected || !shift) return;
    const days = Number.parseInt(shift.value, 10);
    const result = setTaskDue(selected.member.id, taskKey, Number.isFinite(days) ? days : NaN);
    if (!result.ok) return setFeedback({ kind: 'bad', text: result.error });
    setShift(null);
    setFeedback({ kind: 'ok', text: 'Deadline moved for this hire.' });
    touch();
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="In onboarding"
          value={inProgress.length}
          hint={`of ${staff.length} hires on the roster`}
          icon={Users}
          tone="neutral"
        />
        <Metric
          label="Overdue steps"
          value={overdueSteps}
          hint={overdueSteps ? 'Past their plan day and still open' : 'Nothing has slipped past its due date'}
          icon={AlertTriangle}
          tone={overdueSteps ? 'bad' : 'good'}
        />
        <Metric
          label="Fully onboarded"
          value={doneRows.length}
          hint={doneRows.length ? 'Every step verified right now — reopening any one flips this' : 'No hire has cleared a full plan yet'}
          icon={BadgeCheck}
          tone={doneRows.length ? 'good' : 'neutral'}
        />
        <Metric
          label="Awaiting ID / PIN proof"
          value={awaitingProof.length}
          hint={awaitingProof.length ? 'The staff record is missing what the step verifies' : 'Every started hire has ID and PIN on file'}
          icon={KeyRound}
          tone={awaitingProof.length ? 'warn' : 'good'}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Show</span>
            <div role="group" aria-label="Hire filter" className="flex rounded-lg border border-border p-0.5">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  aria-pressed={filter === f.id}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                    filter === f.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <p className="ml-auto text-[11px] tabular-nums text-muted-foreground">
              {started.length}/{staff.length} plans started
            </p>
          </Toolbar>

          <Panel
            title="New hires"
            subtitle="Every row is a real member of the Staff roster. Progress on auto steps is read from the staff record at this moment — nothing here is a tick."
            className="min-h-0 flex-1"
          >
            {staff.length === 0 ? (
              <EmptyState
                icon={Users}
                title="The roster is empty"
                description="Onboarding follows the Staff module. Add employees there and they appear here, ready for a plan — this screen never invents hires."
              />
            ) : visible.length === 0 ? (
              <EmptyState
                icon={CalendarClock}
                title="Nothing in this view"
                description="No hire matches this filter right now. Every onboarding record is started from a roster member — switch the filter to see the rest."
              />
            ) : (
              <Scroll className="flex-1">
                {visible.map((r) => (
                  <HireBoardRow key={r.member.id} row={r} selected={selectedId === r.member.id} onSelect={setSelectedId} />
                ))}
              </Scroll>
            )}
          </Panel>
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          {selected && selected.view.record ? (
            <Panel
              title={`${fullName(selected.member)} — plan`}
              subtitle={`Day ${selected.view.dayNumber} of ${selected.view.planDays} · auto steps are verified live, only ticks are stored.`}
              action={
                <span className="text-[11px] font-bold tabular-nums text-muted-foreground">
                  {selected.view.done}/{selected.view.total} · {selected.view.pct}%
                </span>
              }
              className="min-h-0 flex-1"
            >
              <Scroll className="flex-1">
                <ul className="min-w-0">
                  {selected.view.tasks.map((t) => (
                    <StepRow
                      key={t.key}
                      task={t}
                      actorName={actorName}
                      onComplete={() => signOff(t.key)}
                      onReopen={() => reopen(t.key)}
                      onShiftDue={() => setShift({ key: t.key, value: String(t.dueAfterDays) })}
                      shifting={shift?.key === t.key}
                      shiftValue={shift?.value ?? ''}
                      onShiftChange={(v) => setShift((s) => (s ? { ...s, value: v } : s))}
                      onShiftSave={() => saveShift(t.key)}
                    />
                  ))}
                </ul>
              </Scroll>
            </Panel>
          ) : selected ? (
            <Panel
              title={`Start onboarding — ${fullName(selected.member)}`}
              subtitle="The plan snapshots its steps now; auto steps still verify against the live staff record on every read."
            >
              <form onSubmit={submitStart} className="flex flex-col gap-3 p-4">
                <div>
                  <label htmlFor="ob-template" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Plan
                  </label>
                  <select id="ob-template" value={form.templateId} onChange={(e) => setForm((f) => ({ ...f, templateId: e.target.value }))} className={cn(FIELD, 'w-full')}>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {templates.find((t) => t.id === form.templateId)?.blurb}
                  </p>
                </div>
                <div>
                  <label htmlFor="ob-start" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Day 1 of the plan <span className="font-normal normal-case">(blank = hire date, {fmtDate(selected.member.hireDate)})</span>
                  </label>
                  <input id="ob-start" type="date" value={form.startISO} onChange={(e) => setForm((f) => ({ ...f, startISO: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" /> Start plan
                </button>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Nothing is pre-completed. CNIC, PIN and role read straight from this hire&apos;s staff record —
                  {selected.member.idProof?.trim() ? ' the CNIC is already on file' : ' the CNIC is not on file yet'}
                  {roleUsesPin(selected.member.role) ? ', and their role needs a 6-digit PIN' : ''}.
                </p>
              </form>
            </Panel>
          ) : (
            <Panel title="Selected hire">
              <EmptyState
                icon={FileText}
                title="Pick a hire"
                description="Onboarding records follow the real Staff roster — select one of the hires on the left to start or review their plan. No one is added here and nothing is ticked by default."
              />
            </Panel>
          )}

          {selected && selected.view.record && (
            <Panel title="Add a step for this hire" subtitle="Extra house rules — a custom step is always a manager tick.">
              <form onSubmit={submitNewStep} className="flex flex-col gap-3 p-4">
                <div>
                  <label htmlFor="ob-step-label" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Step
                  </label>
                  <input id="ob-step-label" value={newStep.label} onChange={(e) => setNewStep((s) => ({ ...s, label: e.target.value }))} placeholder="Signed the policy handbook…" className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label htmlFor="ob-step-days" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Due (days after start)
                    </label>
                    <input id="ob-step-days" inputMode="numeric" value={newStep.days} onChange={(e) => setNewStep((s) => ({ ...s, days: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} />
                  </div>
                  <button type="submit" className={BTN_GHOST}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add
                  </button>
                </div>
              </form>
            </Panel>
          )}

          <p role="status" aria-live="polite" className="min-h-[16px] shrink-0 px-1 text-[11px] leading-relaxed">
            {feedback && (
              <span
                className={
                  feedback.kind === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : feedback.kind === 'warn'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-red-700 dark:text-red-300'
                }
              >
                {feedback.text}
              </span>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
