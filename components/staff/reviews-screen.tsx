'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, FileText, Send, Star, UserCheck, Users } from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Rail,
  Scroll,
  StatusChip,
} from '@/components/shared/module-ui';
import {
  DEFAULT_CYCLE_DAYS,
  acknowledgeReview,
  countOverdueReviews,
  createReview,
  issueReview,
  reviewStaleness,
  updateReview,
  useReviews,
  type ReviewBand,
  type ReviewInput,
  type StaffReview,
  type StalenessRow,
} from '@/lib/review-store';
import { attendanceStatsFor, useAttendance, useStaff } from '@/lib/staff-store';
import { ROLE_META, STANDARD_DAY_HOURS, fullName, todayISO } from '@/components/staff/staff-data';
import { useSession } from '@/lib/session-store';
import { cn } from '@/lib/utils';

/** Band word + tone per staleness band — same ≤7 / ≤30 vocabulary as the licence register. */
const BAND_META: Record<ReviewBand, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle' }> = {
  never: { label: 'Never reviewed', tone: 'bad' },
  overdue: { label: 'Overdue', tone: 'bad' },
  due: { label: 'Due ≤7 days', tone: 'warn' },
  soon: { label: 'Due ≤30 days', tone: 'idle' },
  current: { label: 'Up to date', tone: 'good' },
};

const STATUS_META: Record<StaffReview['status'], { label: string; tone: 'good' | 'warn' | 'bad' | 'idle' }> = {
  draft: { label: 'Draft', tone: 'idle' },
  issued: { label: 'Issued', tone: 'warn' },
  acknowledged: { label: 'Acknowledged', tone: 'good' },
};

/** Rating is icon + number + word, never colour alone. */
const RATING_WORDS: Record<number, string> = {
  1: 'Poor',
  2: 'Needs work',
  3: 'Meets expectations',
  4: 'Strong',
  5: 'Outstanding',
};

const CYCLES = [90, 180, 365];
const DAY_MS = 86_400_000;

/** Local-midnight ISO from a Date — toISOString() would call "today" yesterday
 *  for anyone past midnight UTC+ (house rule: date maths on local midnights). */
function localIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** periodEnd + cycle days, on the same local-midnight convention as lib/batch-expiry. */
function isoFrom(periodEnd: string, addDays: number): string {
  const d = new Date(`${periodEnd}T00:00:00`);
  d.setDate(d.getDate() + addDays);
  return localIso(d);
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

/** Full timestamp for a row's `title` — the visible text is only ever a date. */
const fullStamp = (r: StaffReview): string | undefined =>
  r.status === 'acknowledged'
    ? `Acknowledged ${r.acknowledgedAt === null ? '—' : new Date(r.acknowledgedAt).toLocaleString()}`
    : r.status === 'issued'
      ? `Issued ${r.issuedAt === null ? '—' : new Date(r.issuedAt).toLocaleString()}`
      : `Drafted ${new Date(r.createdAt).toLocaleString()} · updated ${new Date(r.updatedAt).toLocaleString()}`;

function daysText(row: StalenessRow): string {
  if (row.band === 'never') return 'no signed review';
  const d = row.daysUntilDue ?? 0;
  if (d < 0) return `${-d}d overdue`;
  if (d === 0) return 'due today';
  return `${d}d left`;
}

const Label = ({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) => (
  <label htmlFor={htmlFor} className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
    {children}
  </label>
);

const TEXTAREA =
  'min-h-[58px] w-full resize-y rounded-lg border border-border bg-background px-2.5 py-2 text-[12px] leading-relaxed text-foreground transition-shadow placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 motion-reduce:transition-none';

function RatingView({ rating }: { rating: number | null }) {
  if (rating === null) return <span className="text-[11px] italic text-muted-foreground">not rated</span>;
  return (
    <span className="inline-flex items-center gap-0.5" title={`${rating} of 5 — ${RATING_WORDS[rating]}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={cn('h-3.5 w-3.5 shrink-0', n <= rating ? 'fill-gray-900 text-gray-900 dark:fill-gray-100 dark:text-gray-100' : 'text-gray-300 dark:text-gray-600')}
          aria-hidden="true"
        />
      ))}
      <span className="ml-1.5 text-[11px] font-semibold tabular-nums text-foreground">{rating}/5 · {RATING_WORDS[rating]}</span>
    </span>
  );
}

interface FormShape {
  staffId: string;
  reviewerId: string;
  periodLabel: string;
  periodEnd: string;
  rating: string;
  strengths: string;
  improvements: string;
  goals: string;
}

export default function ReviewsScreen() {
  const roster = useStaff();
  const reviews = useReviews();
  const attendance = useAttendance();
  const session = useSession();
  const [cycleDays, setCycleDays] = useState<number>(DEFAULT_CYCLE_DAYS);
  const [now, setNow] = useState(() => Date.now());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingStatus, setEditingStatus] = useState<StaffReview['status'] | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [form, setForm] = useState<FormShape>({
    staffId: '',
    reviewerId: session?.staffId ?? '',
    periodLabel: '',
    periodEnd: '',
    rating: '',
    strengths: '',
    improvements: '',
    goals: '',
  });

  const touch = () => setNow(Date.now());
  const set = (patch: Partial<FormShape>) => setForm((f) => ({ ...f, ...patch }));
  const locked = editingStatus === 'acknowledged';

  const memberOf = (id: string) => roster.find((s) => s.id === id);
  const nameOf = (id: string) => {
    const m = memberOf(id);
    return m ? fullName(m) : id;
  };
  const editing = editingId ? reviews.find((r) => r.id === editingId) ?? null : null;

  // The ranked board — this is what the screen opens on, not a name-sorted list.
  const board = useMemo(
    () => reviewStaleness(roster, reviews, cycleDays, new Date(now)),
    [roster, reviews, cycleDays, now],
  );

  const history = useMemo(
    () => [...reviews].sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.updatedAt - a.updatedAt),
    [reviews],
  );

  const draftsWaiting = reviews.filter((r) => r.status === 'draft').length;
  const awaitingAck = reviews.filter((r) => r.status === 'issued').length;
  const issuedThisCycle = reviews.filter((r) => r.issuedAt !== null && r.issuedAt >= now - cycleDays * DAY_MS).length;
  const stale12 = countOverdueReviews(roster, reviews, 365, new Date(now));

  // Real attendance evidence for the subject, recomputed on every read of the
  // attendance store. Nothing here is copied into the review record — a frozen
  // attendance number becomes a lie the next time the sheet is corrected.
  const subject = form.staffId ? memberOf(form.staffId) : undefined;
  const evidence = useMemo(() => {
    if (!subject) return null;
    const stats = attendanceStatsFor(subject.id, attendance);
    const overtimeHours = attendance.reduce(
      (sum, a) => (a.staffId === subject.id && a.totalHours > STANDARD_DAY_HOURS ? sum + (a.totalHours - STANDARD_DAY_HOURS) : sum),
      0,
    );
    return { ...stats, overtimeHours };
  }, [subject, attendance]);

  function resetForm() {
    setEditingId(null);
    setEditingStatus(null);
    setForm({ staffId: '', reviewerId: session?.staffId ?? '', periodLabel: '', periodEnd: '', rating: '', strengths: '', improvements: '', goals: '' });
  }

  function startNew(staffId: string) {
    resetForm();
    set({ staffId });
    setFeedback(null);
  }

  function startEdit(r: StaffReview) {
    setEditingId(r.id);
    setEditingStatus(r.status);
    setForm({
      staffId: r.staffId,
      reviewerId: r.reviewerId,
      periodLabel: r.periodLabel,
      periodEnd: r.periodEnd,
      rating: r.rating === null ? '' : String(r.rating),
      strengths: r.strengths,
      improvements: r.improvements,
      goals: r.goals,
    });
    setFeedback(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (locked) return;
    const input: ReviewInput = {
      staffId: form.staffId,
      reviewerId: form.reviewerId,
      periodLabel: form.periodLabel,
      periodEnd: form.periodEnd,
      rating: form.rating === '' ? null : Number.parseInt(form.rating, 10),
      strengths: form.strengths,
      improvements: form.improvements,
      goals: form.goals,
    };
    const result = editingId ? updateReview(editingId, input, roster) : createReview(input, roster);
    if (!result.ok) {
      setFeedback({ kind: 'bad', text: result.error });
      return;
    }
    setFeedback({
      kind: 'ok',
      text: editingId ? 'Review updated.' : `${nameOf(input.staffId)} · ${input.periodLabel.trim()} saved as a draft.`,
    });
    resetForm();
    touch();
  }

  function doIssue(id: string) {
    const r = issueReview(id);
    setFeedback(r.ok ? { kind: 'ok', text: 'Review issued — the employee can now acknowledge it.' } : { kind: 'bad', text: r.error });
    touch();
  }

  function doAcknowledge(id: string) {
    const r = acknowledgeReview(id);
    setFeedback(r.ok ? { kind: 'ok', text: 'Acknowledged — the document is signed and frozen.' } : { kind: 'bad', text: r.error });
    touch();
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label={`Issued this ${cycleDays}d cycle`}
          value={issuedThisCycle}
          hint={issuedThisCycle ? 'Completed reviews handed over inside the current cycle' : 'No review has been issued in this cycle yet'}
          icon={Send}
          tone={issuedThisCycle ? 'good' : 'neutral'}
        />
        <Metric
          label="No review in 12 months"
          value={stale12}
          hint={stale12 ? `of ${roster.length} on the roster — overdue or never reviewed` : 'Everyone on the roster has a signed review within the year'}
          icon={AlertTriangle}
          tone={stale12 ? 'bad' : 'good'}
        />
        <Metric
          label="Drafts to issue"
          value={draftsWaiting}
          hint={draftsWaiting ? 'Not yet visible to the employee' : 'Nothing left in draft'}
          icon={FileText}
          tone={draftsWaiting ? 'warn' : 'neutral'}
        />
        <Metric
          label="Awaiting acknowledgement"
          value={awaitingAck}
          hint={awaitingAck ? 'Issued, but the employee has not signed yet' : 'Every issued review is signed'}
          icon={UserCheck}
          tone={awaitingAck ? 'warn' : 'good'}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Panel
          title="Due for a review"
          subtitle="Ranked by how long each person has gone without an issued review — never-reviewed first, then most overdue. A draft does not stop the clock."
          action={
            <div className="flex items-center gap-2">
              <Label htmlFor="rv-cycle">Cycle</Label>
              <select
                id="rv-cycle"
                value={cycleDays}
                onChange={(e) => { setCycleDays(Number.parseInt(e.target.value, 10)); touch(); }}
                className={FIELD}
              >
                {CYCLES.map((c) => (
                  <option key={c} value={c}>{c} days</option>
                ))}
              </select>
            </div>
          }
          className="min-h-0"
        >
          {roster.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No staff on the roster"
              description="Reviews are documents about real people. Add the team on the Staff screen first — nothing here is invented."
            />
          ) : (
            <Scroll className="h-full">
              {board.map((row) => {
                const member = memberOf(row.staffId);
                if (!member) return null;
                const meta = BAND_META[row.band];
                return (
                  <div key={row.staffId} className="group grid grid-cols-[3px_minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b border-gray-100 px-4 py-2.5 transition-colors last:border-b-0 hover:bg-gray-50 dark:border-border dark:hover:bg-muted/50 motion-reduce:transition-none">
                    <Rail tone={meta.tone} className="self-stretch" />
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-semibold text-foreground">{fullName(member)}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                        <span>{ROLE_META[member.role]?.label ?? member.role}</span>
                        <span aria-hidden="true">·</span>
                        {row.lastReview ? (
                          <span className="tabular-nums" title={`Period ${row.lastReview.periodLabel} ended ${row.lastReview.periodEnd} · issued ${row.lastReview.issuedAt === null ? '—' : new Date(row.lastReview.issuedAt).toLocaleString()}`}>
                            last covered to {fmtDate(row.lastReview.periodEnd)}
                          </span>
                        ) : (
                          <span className="italic">no signed review on record</span>
                        )}
                      </p>
                    </div>
                    <StatusChip tone={meta.tone} label={meta.label} className="justify-self-end" />
                    <div className="flex items-center gap-3 justify-self-end">
                      <p
                        className={cn('text-[13px] font-bold tabular-nums', row.band === 'never' || row.band === 'overdue' ? 'text-red-700 dark:text-red-300' : row.band === 'due' ? 'text-amber-700 dark:text-amber-300' : 'text-foreground')}
                        title={row.lastReview ? `Next review due ${fmtDate(isoFrom(row.lastReview.periodEnd, cycleDays))}` : 'No issued review to date a next one from'}
                      >
                        {daysText(row)}
                      </p>
                      <button type="button" onClick={() => startNew(row.staffId)} className={cn(BTN_GHOST, 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100')}>
                        Review
                      </button>
                    </div>
                  </div>
                );
              })}
            </Scroll>
          )}
        </Panel>

        <div className="flex min-h-0 flex-col gap-3">
          <Panel
            title={editingId ? (locked ? `Signed review — ${nameOf(form.staffId)}` : `Edit review — ${nameOf(form.staffId) || 'draft'}`) : 'New review'}
            subtitle={locked ? 'The employee signed this one. Changes need a new period, not an overwrite.' : 'Everything comes from the real roster and the real attendance sheet.'}
            className="shrink-0"
          >
            <form onSubmit={submit} className="flex flex-col gap-3 p-4">
              <div>
                <Label htmlFor="rv-staff">Subject (employee)</Label>
                <select id="rv-staff" value={form.staffId} disabled={locked} onChange={(e) => set({ staffId: e.target.value })} className={cn(FIELD, 'w-full')}>
                  <option value="">Choose from the roster…</option>
                  {roster.map((m) => (
                    <option key={m.id} value={m.id}>{fullName(m)} — {ROLE_META[m.role]?.label ?? m.role}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="rv-reviewer">Reviewer</Label>
                <select id="rv-reviewer" value={form.reviewerId} disabled={locked} onChange={(e) => set({ reviewerId: e.target.value })} className={cn(FIELD, 'w-full')}>
                  <option value="">Choose from the roster…</option>
                  {roster.filter((m) => m.id !== form.staffId).map((m) => (
                    <option key={m.id} value={m.id}>{fullName(m)} — {ROLE_META[m.role]?.label ?? m.role}</option>
                  ))}
                </select>
              </div>

              {subject && (
                <div className="rounded-lg border border-border bg-muted/40 p-3">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Attendance evidence · {fullName(subject)}</p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">
                    Computed live from the attendance store on every read — none of it is stored in this review.
                  </p>
                  {!evidence || evidence.recorded === 0 ? (
                    <p className="mt-2 text-[11px] italic text-muted-foreground">No attendance recorded for this person yet.</p>
                  ) : (
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums">
                      <dt className="text-muted-foreground">Days worked</dt>
                      <dd className="text-right font-semibold text-foreground">{evidence.present}</dd>
                      <dt className="text-muted-foreground">Late days</dt>
                      <dd className="text-right font-semibold text-foreground">{evidence.late} · {evidence.lateMinutes} min</dd>
                      <dt className="text-muted-foreground">Absent days</dt>
                      <dd className="text-right font-semibold text-foreground">{evidence.absent}</dd>
                      <dt className="text-muted-foreground">Hours logged</dt>
                      <dd className="text-right font-semibold text-foreground">{evidence.hours.toFixed(1)}</dd>
                      <dt className="text-muted-foreground">Overtime hours</dt>
                      <dd className="text-right font-semibold text-foreground">{evidence.overtimeHours.toFixed(1)}</dd>
                    </dl>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="rv-period">Period label</Label>
                  <input id="rv-period" value={form.periodLabel} disabled={locked} onChange={(e) => set({ periodLabel: e.target.value })} placeholder="2026-Q3" className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="rv-period-end">Period ends</Label>
                  <input id="rv-period-end" type="date" value={form.periodEnd} disabled={locked} max={todayISO()} onChange={(e) => set({ periodEnd: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
              </div>

              <fieldset disabled={locked}>
                <legend className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Overall rating</legend>
                <div className="flex items-center gap-1" role="group" aria-label="Overall rating from 1 to 5 stars">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={form.rating === String(n)}
                      title={`${n} of 5 — ${RATING_WORDS[n]}`}
                      onClick={() => set({ rating: form.rating === String(n) ? '' : String(n) })}
                      className={cn(
                        'rounded-md p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 motion-reduce:transition-none',
                        Number(form.rating) >= n ? 'text-gray-900 dark:text-gray-100' : 'text-gray-300 dark:text-gray-600',
                      )}
                    >
                      <Star className={cn('h-4 w-4', Number(form.rating) >= n && 'fill-current')} aria-hidden="true" />
                      <span className="sr-only">{n} of 5 — {RATING_WORDS[n]}</span>
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
                  {form.rating ? `${form.rating} of 5 — ${RATING_WORDS[Number(form.rating)]}` : 'No rating yet — one is required before issuing.'}
                </p>
              </fieldset>

              <div>
                <Label htmlFor="rv-strengths">Strengths</Label>
                <textarea id="rv-strengths" value={form.strengths} disabled={locked} onChange={(e) => set({ strengths: e.target.value })} placeholder="What this person does well…" className={TEXTAREA} />
              </div>
              <div>
                <Label htmlFor="rv-improvements">What to work on</Label>
                <textarea id="rv-improvements" value={form.improvements} disabled={locked} onChange={(e) => set({ improvements: e.target.value })} placeholder="Where the next period should improve…" className={TEXTAREA} />
              </div>
              <div>
                <Label htmlFor="rv-goals">Agreed goals for next period</Label>
                <textarea id="rv-goals" value={form.goals} disabled={locked} onChange={(e) => set({ goals: e.target.value })} placeholder="Specific, checkable at the next review…" className={TEXTAREA} />
              </div>

              {locked ? (
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {editing?.acknowledgedAt !== null && editing?.acknowledgedAt !== undefined
                    ? `Signed ${new Date(editing.acknowledgedAt).toLocaleString()} — read-only.`
                    : 'Signed — read-only.'}
                  <button type="button" onClick={resetForm} className={cn(BTN_GHOST, 'ml-2 h-7 text-[11px]')}>Close</button>
                </p>
              ) : (
                <div className="flex gap-2">
                  <button type="submit" className={cn(BTN_PRIMARY, 'flex-1 justify-center')}>{editingId ? 'Save changes' : 'Save draft'}</button>
                  {editingId && (
                    <button type="button" onClick={resetForm} className={BTN_GHOST}>Cancel</button>
                  )}
                </div>
              )}
              <p role="status" aria-live="polite" className="min-h-[16px] text-[11px] leading-relaxed">
                {feedback && (
                  <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
                    {feedback.text}
                  </span>
                )}
              </p>
            </form>
          </Panel>

          <Panel
            title="Review history"
            subtitle="Every review on file, most recent period first. Drafts are only ever visible to the reviewer."
            className="min-h-0 flex-1"
          >
            {history.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No reviews yet"
                description="This register follows the real roster — the board opposite already lists everyone who needs one. A review is stored only when a named reviewer writes it; nothing is seeded."
              />
            ) : (
              <Scroll className="h-full">
                {history.map((r) => (
                  <div key={r.id} className={cn('group border-b border-gray-100 px-4 py-2.5 transition-colors last:border-b-0 hover:bg-gray-50 dark:border-border dark:hover:bg-muted/50 motion-reduce:transition-none', r.status === 'draft' && 'opacity-90')}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="min-w-0 truncate text-[12.5px] font-semibold text-foreground">
                        {nameOf(r.staffId)}
                        <span className="ml-2 text-[11px] font-normal tabular-nums text-muted-foreground">{r.periodLabel} · to {fmtDate(r.periodEnd)}</span>
                      </p>
                      <span title={fullStamp(r)}>
                        <StatusChip tone={STATUS_META[r.status].tone} label={STATUS_META[r.status].label} className="shrink-0" />
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <RatingView rating={r.rating} />
                      <div className="flex items-center gap-1.5">
                        {(r.status === 'draft' || r.status === 'issued') && (
                          <button type="button" onClick={() => startEdit(r)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>Edit</button>
                        )}
                        {r.status === 'draft' && (
                          <button type="button" onClick={() => doIssue(r.id)} className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}>Issue</button>
                        )}
                        {r.status === 'issued' && (
                          <button type="button" onClick={() => doAcknowledge(r.id)} className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}>Acknowledge</button>
                        )}
                        {r.status === 'acknowledged' && (
                          <button type="button" onClick={() => startEdit(r)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} title="Signed records are read-only">View</button>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 text-[10.5px] text-muted-foreground">
                      by {nameOf(r.reviewerId)}
                      {r.issuedAt !== null && <span className="tabular-nums"> · issued {fmtDate(localIso(new Date(r.issuedAt)))}</span>}
                      {r.acknowledgedAt !== null && <span className="tabular-nums"> · signed {fmtDate(localIso(new Date(r.acknowledgedAt)))}</span>}
                    </p>
                  </div>
                ))}
              </Scroll>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
