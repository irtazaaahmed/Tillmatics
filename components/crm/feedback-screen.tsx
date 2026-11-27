'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCheck,
  CircleDollarSign,
  Clock3,
  Inbox,
  LifeBuoy,
  MessageSquare,
  MessageSquareText,
  PhoneCall,
  Plus,
  Send,
  ShieldAlert,
  Star,
} from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  assignComplaint,
  COMPLAINT_CATEGORIES,
  COMPLAINT_MOVES,
  complaintStats,
  feedbackStats,
  FEEDBACK_CATEGORIES,
  moveComplaint,
  NOT_ON_FILE,
  openComplaint,
  PRIORITIES,
  recordFeedback,
  respondToFeedback,
  ticketOnFile,
  ageDays,
} from '@/lib/feedback-log';
import {
  useComplaints,
  useCustomers,
  useFeedback,
  type Complaint,
  type ComplaintCategory,
  type ComplaintStatus,
  type FeedbackCategory,
  type Priority,
} from '@/lib/crm-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { currency } from '@/components/reports/report-ui';
import { useStaff } from '@/lib/staff-store';
import { fullName, todayISO } from '@/components/staff/staff-data';
import { actorName } from '@/lib/session-store';
import { cn } from '@/lib/utils';

type Mode = 'feedback' | 'complaints';
type UiFeedback = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

const PRIORITY_TONE: Record<Priority, 'bad' | 'warn' | 'idle'> = {
  Critical: 'bad',
  High: 'warn',
  Medium: 'idle',
  Low: 'idle',
};

const STATUS_TONE: Record<ComplaintStatus, 'good' | 'warn' | 'bad' | 'idle'> = {
  Open: 'warn',
  'In Progress': 'idle',
  Escalated: 'bad',
  Resolved: 'good',
  Closed: 'idle',
};

const SENTIMENT_TONE: Record<string, 'good' | 'warn' | 'bad'> = {
  Positive: 'good',
  Neutral: 'warn',
  Negative: 'bad',
};

/** The label a quoted ticket gets — derived from the till's own order list. */
function TicketLabel({ orderId, onFile }: { orderId: string | null; onFile: boolean }) {
  if (!orderId) return <span className="text-[11px] text-muted-foreground">no ticket quoted</span>;
  return onFile ? (
    <span className="tabular-nums text-foreground" title="This ticket exists in the till's order list">#{orderId} · on file</span>
  ) : (
    <span title="No settled or open order carries this ticket number on this till">
      <StatusChip tone="warn" label={`${orderId} · not on file`} />
    </span>
  );
}

/**
 * Guest feedback and complaints — the CRM's intake screen.
 *
 * The two tables live inside the CRM store and nothing else in the app writes
 * them, so this screen leads with intake, not a buried modal. Every figure shown
 * is derived by lib/feedback-log from rows that actually exist; a rating, reply,
 * or compensation that was never written is reported as absent, never estimated.
 * All writes go through the log's validated mutators, each of which records its
 * own entry in the staff activity audit — this screen makes no audit calls.
 */
export default function FeedbackScreen() {
  const feedbackRows = useFeedback();
  const complaintRows = useComplaints();
  const customers = useCustomers();
  const staff = useStaff();
  const orders = usePosOrders();

  const [mode, setMode] = useState<Mode>('feedback');
  const [feedback, setFeedback] = useState<UiFeedback>(null);

  const [fbForm, setFbForm] = useState({
    customerId: String(NOT_ON_FILE),
    customerName: '',
    rating: '',
    category: '',
    comment: '',
    date: todayISO(),
    orderId: '',
    isPublic: false,
  });
  const [coForm, setCoForm] = useState({
    customerId: String(NOT_ON_FILE),
    customerName: '',
    category: '',
    priority: '',
    subject: '',
    description: '',
    date: todayISO(),
    orderId: '',
    followUpDate: '',
  });
  const [reply, setReply] = useState<{ id: number; text: string } | null>(null);
  const [resolving, setResolving] = useState<{ id: number; resolution: string; compensation: string } | null>(null);

  const stats = useMemo(() => feedbackStats(feedbackRows), [feedbackRows]);
  const cstats = useMemo(() => complaintStats(complaintRows), [complaintRows]);
  const onFile = useMemo(() => {
    const set = new Set<string>();
    for (const f of feedbackRows) if (f.orderId && ticketOnFile(f.orderId, orders)) set.add(f.orderId);
    for (const c of complaintRows) if (c.orderId && ticketOnFile(c.orderId, orders)) set.add(c.orderId);
    return set;
  }, [feedbackRows, complaintRows, orders]);

  const unanswered = feedbackRows.filter((r) => !r.response);
  const needsMove = complaintRows.filter((c) => c.status === 'Open' || c.status === 'In Progress' || c.status === 'Escalated');
  const awaitingClosure = complaintRows.filter((c) => c.status === 'Resolved');

  function act(run: () => { ok: boolean; error?: string }, done: string) {
    const out = run();
    setFeedback(out.ok ? { kind: 'ok', text: done } : { kind: 'bad', text: out.error ?? 'That action was refused.' });
    setReply(null);
    setResolving(null);
  }

  function submitFeedback(e: React.FormEvent) {
    e.preventDefault();
    const out = recordFeedback(
      {
        customerId: Number(fbForm.customerId),
        customerName: fbForm.customerName,
        rating: fbForm.rating,
        category: fbForm.category as FeedbackCategory,
        comment: fbForm.comment,
        date: fbForm.date,
        orderId: fbForm.orderId,
        isPublic: fbForm.isPublic,
      },
      actorName(),
    );
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
    setFeedback({ kind: 'ok', text: `Feedback from ${out.row.customerName} recorded at ${out.row.rating}/5. Its sentiment was derived from that rating.` });
    setFbForm((f) => ({ ...f, customerName: '', rating: '', category: '', comment: '', orderId: '', isPublic: false }));
  }

  function submitComplaint(e: React.FormEvent) {
    e.preventDefault();
    const out = openComplaint(
      {
        customerId: Number(coForm.customerId),
        customerName: coForm.customerName,
        category: coForm.category as ComplaintCategory,
        priority: coForm.priority as Priority,
        subject: coForm.subject,
        description: coForm.description,
        date: coForm.date,
        orderId: coForm.orderId,
        followUpDate: coForm.followUpDate,
      },
      actorName(),
    );
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
    setFeedback({ kind: 'ok', text: `Complaint “${out.row.subject}” opened. Nothing is promised yet — resolution and compensation stay empty until someone writes them.` });
    setCoForm((f) => ({ ...f, customerName: '', subject: '', description: '', orderId: '', followUpDate: '' }));
  }

  const guestOptions = (
    <>
      <option value={String(NOT_ON_FILE)}>Walk-in / not on the CRM</option>
      {customers.map((c) => (
        <option key={c.id} value={String(c.id)}>
          {c.name}
        </option>
      ))}
    </>
  );

  const fbColumns: TableColumn[] = [
    { label: 'Guest', width: 148 },
    { label: 'Rating', width: 128 },
    { label: 'Category', width: 100 },
    { label: 'What they said', width: 264 },
    { label: 'Logged', width: 100 },
    { label: 'Ticket', width: 128 },
    { label: 'Reply', width: 116 },
  ];

  const coColumns: TableColumn[] = [
    { label: 'Complaint', width: 224 },
    { label: 'Priority', width: 92 },
    { label: 'Status', width: 116 },
    { label: 'Age', width: 76 },
    { label: 'Owner', width: 128 },
    { label: 'Follow-up', width: 112 },
    { label: 'Ticket', width: 128 },
    { label: 'Compensation', width: 112, align: 'right' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {mode === 'feedback' ? (
          <>
            <Metric label="Entries on file" value={stats.count} hint="Rows in the CRM feedback table. This screen is the only place the app writes them." icon={Inbox} tone="neutral" />
            <Metric
              label="Average rating"
              value={stats.avg ?? '—'}
              hint={stats.avg === null ? 'No rating is on file yet, so there is no average to show.' : 'Mean of the stored 1–5 ratings, to one decimal.'}
              icon={Star}
              tone={stats.avg !== null && stats.avg < 3 ? 'bad' : 'neutral'}
            />
            <Metric
              label="Awaiting a reply"
              value={stats.unanswered}
              hint="Entries nobody has answered. Each can be answered exactly once."
              icon={MessageSquareText}
              tone={stats.unanswered ? 'warn' : 'good'}
            />
            <Metric
              label="Negative entries"
              value={stats.negative}
              hint="Rated 2/5 or lower — the list worth a phone call."
              icon={PhoneCall}
              tone={stats.negative ? 'bad' : 'good'}
            />
          </>
        ) : (
          <>
            <Metric label="Active complaints" value={cstats.active} hint="Open or In Progress on the register, counted from the rows themselves." icon={AlertTriangle} tone={cstats.active ? 'warn' : 'good'} />
            <Metric label="Escalated" value={cstats.escalated} hint="Raised past counter level; every escalation is audited by the store." icon={ShieldAlert} tone={cstats.escalated ? 'bad' : 'good'} />
            <Metric
              label="Follow-up overdue"
              value={cstats.followUpDue}
              hint="Stored follow-up dates that passed on complaints that were never closed."
              icon={CalendarClock}
              tone={cstats.followUpDue ? 'warn' : 'good'}
            />
            <Metric
              label="Compensation given"
              value={currency(cstats.compensation)}
              hint={`${formatMoney(cstats.compensation)} exact — only ever counted on complaints whose resolution is written down.`}
              icon={CircleDollarSign}
              tone={cstats.compensation ? 'warn' : 'good'}
            />
          </>
        )}
      </div>

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        {mode === 'feedback' ? (
          <>
            <MessageSquare className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>
              <strong className="text-foreground">What a guest actually said, kept whole.</strong> Entries are typed in as staff heard
              them; sentiment is derived from the stored rating, never chosen by hand, and each entry accepts exactly one reply so the
              responder stays on record. The app keeps no record of tips, gratuities or per-waiter service scores, so nothing of the
              kind is shown on this screen.
            </p>
          </>
        ) : (
          <>
            <LifeBuoy className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>
              <strong className="text-foreground">A complaint only closes through its states.</strong>{' '}
              {`Open goes to In Progress or Escalated; only Escalated and In Progress can resolve, and a complaint must be Resolved before it is Closed — closing is final.`}{' '}
              <strong className="text-foreground">Nothing is promised early:</strong> a resolution can only be recorded together with
              the compensation given at that moment (0 if none), so the money figure above is the sum of real, written-down outcomes.
            </p>
          </>
        )}
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <div role="group" aria-label="Register mode" className="flex rounded-lg border border-border p-0.5">
              {(
                [
                  { id: 'feedback', label: 'Guest feedback' },
                  { id: 'complaints', label: 'Complaints' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  aria-pressed={mode === m.id}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                    mode === m.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="ml-auto text-[11px] text-muted-foreground">
              {mode === 'feedback'
                ? `${feedbackRows.length} entr${feedbackRows.length === 1 ? 'y' : 'ies'} recorded`
                : `${complaintRows.length} complaint${complaintRows.length === 1 ? '' : 's'} on the register`}
            </p>
          </Toolbar>

          <Panel
            title={mode === 'feedback' ? 'Feedback register' : 'Complaint register'}
            subtitle={
              mode === 'feedback'
                ? 'One row per entry, newest first. A reply shows who answered and when.'
                : 'One row per complaint, newest first. Age counts from the logged date; compensation only appears once a resolution is written.'
            }
            className="min-h-0 flex-1"
          >
            {mode === 'feedback' ? (
              feedbackRows.length === 0 ? (
                <EmptyState
                  icon={MessageSquare}
                  title="No guest has been written down yet"
                  description={
                    <>
                      Nothing is seeded here, and the register starts empty on purpose: an entry appears only when staff record what a
                      guest actually said. Until then there is no average, no sentiment split — the figures above show that absence
                      plainly. Use the form on the right to record the first one.
                    </>
                  }
                />
              ) : (
                <Table columns={fbColumns} caption="Guest feedback register" ariaLabel="Feedback register">
                  {feedbackRows.map((r) => (
                    <tr key={r.id} className={TABLE_ROW}>
                      <td className={TABLE_CELL}>
                        <p className="truncate font-semibold text-foreground" title={r.customerId === NOT_ON_FILE ? 'Walk-in — not on the CRM' : `CRM customer id ${r.customerId}`}>
                          {r.customerName}
                        </p>
                        {r.customerId === NOT_ON_FILE && <p className="mt-0.5 text-[10px] uppercase tracking-[0.06em] text-muted-foreground">walk-in</p>}
                      </td>
                      <td className={TABLE_CELL}>
                        <span className="inline-flex items-center gap-1 text-foreground" title={`Stored rating ${r.rating} of 5`}>
                          <Star className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                          <span className="text-[12px] font-bold tabular-nums">{r.rating}/5</span>
                        </span>
                        <p className="mt-0.5 text-[10px] uppercase tracking-[0.06em] text-muted-foreground">
                          sentiment derived: {r.sentiment}
                        </p>
                      </td>
                      <td className={cn(TABLE_CELL, 'text-muted-foreground')}>{r.category}</td>
                      <td className={TABLE_CELL}>
                        <p className="line-clamp-2 text-foreground" title={r.comment}>{r.comment}</p>
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={`${ageDays(r.date)} day${ageDays(r.date) === 1 ? '' : 's'} old`}>
                        {r.date}
                      </td>
                      <td className={TABLE_CELL}>
                        <TicketLabel orderId={r.orderId} onFile={r.orderId ? onFile.has(r.orderId) : false} />
                      </td>
                      <td className={TABLE_CELL}>
                        {r.response ? (
                          <span title={`Answered by ${r.respondedBy ?? 'the business'} on ${r.respondedAt ? new Date(r.respondedAt).toLocaleString() : '—'}: “${r.response}”`}>
                            <StatusChip tone="good" label="Answered" icon={CheckCheck} />
                          </span>
                        ) : (
                          <StatusChip tone="warn" label="No reply" icon={Clock3} />
                        )}
                      </td>
                    </tr>
                  ))}
                </Table>
              )
            ) : complaintRows.length === 0 ? (
              <EmptyState
                icon={Inbox}
                title="No complaints on the register"
                description={
                  <>
                    An empty complaint register is an honest one — the table ships empty and this screen is its only writer. The moment
                    a guest is unhappy and staff write it down, it appears here with its age, owner and permitted moves.
                  </>
                }
                />
            ) : (
              <Table columns={coColumns} caption="Complaint register" ariaLabel="Complaint register">
                {complaintRows.map((c) => (
                  <tr key={c.id} className={TABLE_ROW}>
                    <td className={TABLE_CELL}>
                      <p className="truncate font-semibold text-foreground" title={c.description}>{c.subject}</p>
                      <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
                        {c.customerName} · {c.category}
                      </p>
                    </td>
                    <td className={TABLE_CELL}>
                      <StatusChip tone={PRIORITY_TONE[c.priority]} label={c.priority} />
                    </td>
                    <td className={TABLE_CELL}>
                      <span
                        title={
                          [
                            `Logged ${c.date}`,
                            c.resolvedAt ? `Resolved ${new Date(c.resolvedAt).toLocaleString()}` : null,
                            c.resolution ? `Resolution: ${c.resolution}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        }
                      >
                        <StatusChip tone={STATUS_TONE[c.status]} label={c.status} />
                      </span>
                    </td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>{ageDays(c.date)}d</td>
                    <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{c.assignedTo ?? 'unassigned'}</td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>
                      {c.followUpDate ? (
                        <span className={c.followUpDate < todayISO() && c.status !== 'Closed' ? 'font-semibold text-red-700 dark:text-red-300' : undefined}>
                          {c.followUpDate}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={TABLE_CELL}>
                      <TicketLabel orderId={c.orderId} onFile={c.orderId ? onFile.has(c.orderId) : false} />
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums font-semibold text-foreground')}>
                      {c.resolution && c.compensation > 0 ? formatMoney(c.compensation) : <span className="font-normal text-muted-foreground">—</span>}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          {mode === 'feedback' ? (
            <>
              <Panel title="Record guest feedback" subtitle="Type it as the guest said it. Sentiment is derived from the stars you pick.">
                <form onSubmit={submitFeedback} className="flex flex-col gap-3 p-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="fb-guest" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Guest
                      </label>
                      <select
                        id="fb-guest"
                        value={fbForm.customerId}
                        onChange={(e) => setFbForm((f) => ({ ...f, customerId: e.target.value }))}
                        className={cn(FIELD, 'w-full')}
                      >
                        {guestOptions}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="fb-name" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        {fbForm.customerId === String(NOT_ON_FILE) ? 'Their name (optional)' : 'Guest name (from CRM)'}
                      </label>
                      <input
                        id="fb-name"
                        value={fbForm.customerId === String(NOT_ON_FILE) ? fbForm.customerName : (customers.find((c) => String(c.id) === fbForm.customerId)?.name ?? '')}
                        onChange={(e) => setFbForm((f) => ({ ...f, customerName: e.target.value }))}
                        disabled={fbForm.customerId !== String(NOT_ON_FILE)}
                        autoComplete="off"
                        placeholder="Leave blank for 'Walk-in guest'"
                        className={cn(FIELD, 'w-full disabled:opacity-60')}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="fb-rating" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Stars
                      </label>
                      <select
                        id="fb-rating"
                        value={fbForm.rating}
                        onChange={(e) => setFbForm((f) => ({ ...f, rating: e.target.value }))}
                        className={cn(FIELD, 'w-full tabular-nums')}
                      >
                        <option value="">1–5…</option>
                        {[5, 4, 3, 2, 1].map((n) => (
                          <option key={n} value={String(n)}>
                            {n} / 5
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="fb-category" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Category
                      </label>
                      <select
                        id="fb-category"
                        value={fbForm.category}
                        onChange={(e) => setFbForm((f) => ({ ...f, category: e.target.value }))}
                        className={cn(FIELD, 'w-full')}
                      >
                        <option value="">Pick one…</option>
                        {FEEDBACK_CATEGORIES.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="fb-date" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        When
                      </label>
                      <input
                        id="fb-date"
                        type="date"
                        value={fbForm.date}
                        max={todayISO()}
                        onChange={(e) => setFbForm((f) => ({ ...f, date: e.target.value }))}
                        className={cn(FIELD, 'w-full tabular-nums')}
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="fb-comment" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      What they said
                    </label>
                    <textarea
                      id="fb-comment"
                      value={fbForm.comment}
                      onChange={(e) => setFbForm((f) => ({ ...f, comment: e.target.value }))}
                      rows={3}
                      placeholder="In the guest's own words — the store refuses a near-empty comment."
                      className={cn(FIELD, 'h-auto w-full resize-y py-2 leading-relaxed')}
                    />
                  </div>
                  <div>
                    <label htmlFor="fb-ticket" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Ticket no. <span className="font-normal normal-case">(if the guest quoted one)</span>
                    </label>
                    <input
                      id="fb-ticket"
                      value={fbForm.orderId}
                      onChange={(e) => setFbForm((f) => ({ ...f, orderId: e.target.value }))}
                      autoComplete="off"
                      placeholder="Stored as typed; the register checks it against the till's orders"
                      className={cn(FIELD, 'w-full tabular-nums')}
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={fbForm.isPublic}
                      onChange={(e) => setFbForm((f) => ({ ...f, isPublic: e.target.checked }))}
                      className="h-3.5 w-3.5 rounded border-border"
                    />
                    Show this entry publicly
                  </label>
                  <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Record entry
                  </button>
                </form>
              </Panel>

              <Panel
                title="Awaiting a reply"
                subtitle="One reply per entry, then the responder and the moment stay on record."
              >
                {unanswered.length === 0 ? (
                  <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                    {feedbackRows.length === 0
                      ? 'Nothing to answer yet — the queue fills as feedback is recorded.'
                      : 'Every entry on file has an answer. Nobody is owed a reply.'}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2 p-2">
                    {unanswered.map((r) => (
                      <div key={r.id} className="rounded-lg border border-border bg-background/60 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[12px] font-semibold text-foreground">{r.customerName}</p>
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground" title={r.comment}>{r.comment}</p>
                          </div>
                          <StatusChip tone={SENTIMENT_TONE[r.sentiment] ?? 'idle'} label={`${r.rating}/5`} icon={Star} className="shrink-0" />
                        </div>
                        {reply?.id === r.id ? (
                          <form
                            className="mt-2 flex flex-col gap-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              act(() => respondToFeedback(r.id, reply.text, actorName()), `Reply recorded for ${r.customerName}. The entry is answered and can't be edited again.`);
                            }}
                          >
                            <label className="sr-only" htmlFor={`fb-reply-${r.id}`}>
                              Reply to {r.customerName}
                            </label>
                            <textarea
                              id={`fb-reply-${r.id}`}
                              value={reply.text}
                              onChange={(e) => setReply({ id: r.id, text: e.target.value })}
                              rows={2}
                              placeholder="A sentence the guest can act on — ten characters minimum."
                              className={cn(FIELD, 'h-auto w-full resize-y py-2 leading-relaxed')}
                            />
                            <div className="flex gap-2">
                              <button type="submit" disabled={reply.text.trim().length === 0} className={cn(BTN_PRIMARY, 'h-7 text-[11px]')}>
                                <Send className="h-3.5 w-3.5" aria-hidden="true" /> Send reply
                              </button>
                              <button type="button" onClick={() => setReply(null)} className={cn(BTN_GHOST, 'h-7 text-[11px]')}>
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : (
                          <button type="button" onClick={() => setReply({ id: r.id, text: '' })} className={cn(BTN_GHOST, 'mt-2 h-7 px-2 text-[11px]')}>
                            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" /> Reply · {ageDays(r.date)}d old
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </>
          ) : (
            <>
              <Panel title="Raise a complaint" subtitle="What the guest reported, in their terms. Nothing is promised at this point.">
                <form onSubmit={submitComplaint} className="flex flex-col gap-3 p-4">
                  <div>
                    <label htmlFor="co-guest" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Guest
                    </label>
                    <select
                      id="co-guest"
                      value={coForm.customerId}
                      onChange={(e) => setCoForm((f) => ({ ...f, customerId: e.target.value }))}
                      className={cn(FIELD, 'w-full')}
                    >
                      {guestOptions}
                    </select>
                  </div>
                  {coForm.customerId === String(NOT_ON_FILE) && (
                    <div>
                      <label htmlFor="co-name" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Their name <span className="font-normal normal-case">(optional)</span>
                      </label>
                      <input
                        id="co-name"
                        value={coForm.customerName}
                        onChange={(e) => setCoForm((f) => ({ ...f, customerName: e.target.value }))}
                        autoComplete="off"
                        placeholder="Leave blank for 'Walk-in guest'"
                        className={cn(FIELD, 'w-full')}
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="co-category" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Category
                      </label>
                      <select
                        id="co-category"
                        value={coForm.category}
                        onChange={(e) => setCoForm((f) => ({ ...f, category: e.target.value }))}
                        className={cn(FIELD, 'w-full')}
                      >
                        <option value="">Pick one…</option>
                        {COMPLAINT_CATEGORIES.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="co-priority" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Priority
                      </label>
                      <select
                        id="co-priority"
                        value={coForm.priority}
                        onChange={(e) => setCoForm((f) => ({ ...f, priority: e.target.value }))}
                        className={cn(FIELD, 'w-full')}
                      >
                        <option value="">Pick one…</option>
                        {PRIORITIES.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="co-subject" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Subject
                    </label>
                    <input
                      id="co-subject"
                      value={coForm.subject}
                      onChange={(e) => setCoForm((f) => ({ ...f, subject: e.target.value }))}
                      autoComplete="off"
                      placeholder="Cold starter, second visit"
                      className={cn(FIELD, 'w-full')}
                    />
                  </div>
                  <div>
                    <label htmlFor="co-desc" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      What happened
                    </label>
                    <textarea
                      id="co-desc"
                      value={coForm.description}
                      onChange={(e) => setCoForm((f) => ({ ...f, description: e.target.value }))}
                      rows={3}
                      placeholder="Ten words minimum, in the guest's own terms — the store refuses less."
                      className={cn(FIELD, 'h-auto w-full resize-y py-2 leading-relaxed')}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="co-date" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Reported on
                      </label>
                      <input
                        id="co-date"
                        type="date"
                        value={coForm.date}
                        max={todayISO()}
                        onChange={(e) => setCoForm((f) => ({ ...f, date: e.target.value }))}
                        className={cn(FIELD, 'w-full tabular-nums')}
                      />
                    </div>
                    <div>
                      <label htmlFor="co-ticket" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Ticket no. <span className="font-normal normal-case">(if quoted)</span>
                      </label>
                      <input
                        id="co-ticket"
                        value={coForm.orderId}
                        onChange={(e) => setCoForm((f) => ({ ...f, orderId: e.target.value }))}
                        autoComplete="off"
                        placeholder="Checked against the till"
                        className={cn(FIELD, 'w-full tabular-nums')}
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="co-followup" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                      Follow up by <span className="font-normal normal-case">(optional)</span>
                    </label>
                    <input
                      id="co-followup"
                      type="date"
                      value={coForm.followUpDate}
                      onChange={(e) => setCoForm((f) => ({ ...f, followUpDate: e.target.value }))}
                      className={cn(FIELD, 'w-full tabular-nums')}
                    />
                  </div>
                  <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Open complaint
                  </button>
                </form>
              </Panel>

              <Panel
                title="Needs a decision"
                subtitle="Moves are limited to the ones the complaint machine allows from its current state."
              >
                {needsMove.length === 0 ? (
                  <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                    {complaintRows.length === 0
                      ? 'Nothing waits on anyone yet — the queue fills as complaints are raised.'
                      : 'No complaint is waiting on a manager decision.'}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2 p-2">
                    {needsMove.map((c) => (
                      <div key={c.id} className="rounded-lg border border-border bg-background/60 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[12px] font-semibold text-foreground" title={c.description}>{c.subject}</p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {c.customerName} · {ageDays(c.date)}d old{c.assignedTo ? ` · with ${c.assignedTo}` : ' · unassigned'}
                            </p>
                          </div>
                          <StatusChip tone={PRIORITY_TONE[c.priority]} label={c.priority} className="shrink-0" />
                        </div>
                        {!c.assignedTo && (
                          <div className="mt-2">
                            <label className="sr-only" htmlFor={`co-assign-${c.id}`}>
                              Assign complaint {c.id} to a staff member
                            </label>
                            <select
                              id={`co-assign-${c.id}`}
                              value=""
                              onChange={(e) => e.target.value && act(() => assignComplaint(c.id, e.target.value, actorName()), `“${c.subject}” assigned to ${e.target.value}.`)}
                              className={cn(FIELD, 'w-full text-muted-foreground')}
                            >
                              <option value="">Assign to a staff member…</option>
                              {staff.map((s) => (
                                <option key={s.id} value={fullName(s)}>
                                  {fullName(s)}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {resolving?.id === c.id ? (
                          <form
                            className="mt-2 flex flex-col gap-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              act(
                                () => moveComplaint(c.id, 'Resolved', { resolution: resolving.resolution, compensation: resolving.compensation }, actorName()),
                                `“${c.subject}” resolved${resolving.compensation.trim() ? ` with ${formatMoney(Number(resolving.compensation.replace(/,/g, '')) || 0)} compensation` : ' — no compensation recorded'}. It can now be closed or re-opened.`,
                              );
                            }}
                          >
                            <label className="sr-only" htmlFor={`co-res-${c.id}`}>
                              How this complaint was resolved
                            </label>
                            <textarea
                              id={`co-res-${c.id}`}
                              value={resolving.resolution}
                              onChange={(e) => setResolving({ ...resolving, resolution: e.target.value })}
                              rows={2}
                              placeholder="What actually fixed it — ten words minimum, required to resolve."
                              className={cn(FIELD, 'h-auto w-full resize-y py-2 leading-relaxed')}
                            />
                            <div className="flex gap-2">
                              <input
                                value={resolving.compensation}
                                onChange={(e) => setResolving({ ...resolving, compensation: e.target.value })}
                                inputMode="decimal"
                                placeholder="Compensation, if any"
                                aria-label={`Compensation given to resolve complaint ${c.id}`}
                                className={cn(FIELD, 'min-w-0 flex-1 tabular-nums')}
                              />
                              <button type="submit" className={cn(BTN_PRIMARY, 'h-7 shrink-0 text-[11px]')}>Confirm resolve</button>
                              <button type="button" onClick={() => setResolving(null)} className={cn(BTN_GHOST, 'h-7 shrink-0 text-[11px]')}>
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            {COMPLAINT_MOVES[c.status].map((to) => (
                              <button
                                key={to}
                                type="button"
                                onClick={() =>
                                  to === 'Resolved'
                                    ? setResolving({ id: c.id, resolution: '', compensation: '' })
                                    : act(
                                        () => moveComplaint(c.id, to, {}, actorName()),
                                        `“${c.subject}” → ${to}.${to === 'Escalated' ? ' The owner sees this in the audit trail.' : ''}`,
                                      )
                                }
                                className={cn(to === 'Escalated' ? BTN_GHOST : to === 'In Progress' ? BTN_GHOST : BTN_PRIMARY, 'h-7 px-2 text-[11px]', to === 'Escalated' && 'text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40')}
                              >
                                {to === 'Resolved' ? <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" /> : to === 'Escalated' ? <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" /> : <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />}
                                {to === 'Resolved' ? 'Resolve…' : to === 'In Progress' ? 'Start work' : to}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              <Panel
                title="Resolved · awaiting closure"
                subtitle="Closing is final. Re-opening clears the stored resolution, because the guest was not satisfied."
              >
                {awaitingClosure.length === 0 ? (
                  <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                    No resolved complaint is sitting open for closure.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2 p-2">
                    {awaitingClosure.map((c) => (
                      <div key={c.id} className="rounded-lg border border-border bg-background/60 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[12px] font-semibold text-foreground">{c.subject}</p>
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground" title={c.resolution ?? ''}>
                              {c.customerName} · resolved: {c.resolution}
                              {c.compensation > 0 ? ` · ${formatMoney(c.compensation)} compensated` : ' · no compensation'}
                            </p>
                          </div>
                        </div>
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            onClick={() => act(() => moveComplaint(c.id, 'Closed', {}, actorName()), `“${c.subject}” closed. This is final.`)}
                            className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}
                          >
                            <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" /> Close
                          </button>
                          <button
                            type="button"
                            onClick={() => act(() => moveComplaint(c.id, 'In Progress', {}, actorName()), `“${c.subject}” re-opened — the earlier resolution no longer stands.`)}
                            className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}
                          >
                            Reopen
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </>
          )}
        </Scroll>
      </div>

      <p role="status" aria-live="polite" className="min-h-[16px] shrink-0 text-[11px] leading-relaxed">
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
  );
}
