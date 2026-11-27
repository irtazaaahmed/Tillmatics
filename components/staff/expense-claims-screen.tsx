'use client';

import { useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  Clock3,
  FileText,
  Paperclip,
  Plus,
  ReceiptText,
  ShieldAlert,
  XCircle,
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
  CLAIM_CATEGORIES,
  CLAIM_CATEGORY_LABEL,
  approveClaim,
  claimAmount,
  fileClaim,
  fromPaisa,
  noReceiptCount,
  outstandingApprovedPaisa,
  paidThisMonthPaisa,
  pendingTotals,
  rejectClaim,
  settleClaim,
  useExpenseClaims,
  type ClaimStatus,
  type ExpenseClaim,
} from '@/lib/expense-claim-store';
import { useCurrentUserId, useStaff } from '@/lib/staff-store';
import { fullName, todayISO } from '@/components/staff/staff-data';
import { formatMoney } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

const STATUS_META: Record<ClaimStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle'; icon: typeof Clock3 }> = {
  submitted: { label: 'Submitted', tone: 'warn', icon: Clock3 },
  approved: { label: 'Approved · owed', tone: 'idle', icon: CheckCircle2 },
  rejected: { label: 'Rejected', tone: 'bad', icon: XCircle },
  paid: { label: 'Paid out', tone: 'good', icon: Banknote },
};

const FILTERS = [
  { id: 'all', label: 'All', match: (_: ClaimStatus) => true },
  { id: 'submitted', label: 'Pending', match: (s: ClaimStatus) => s === 'submitted' },
  { id: 'approved', label: 'Owed', match: (s: ClaimStatus) => s === 'approved' },
  { id: 'paid', label: 'Paid', match: (s: ClaimStatus) => s === 'paid' },
  { id: 'rejected', label: 'Rejected', match: (s: ClaimStatus) => s === 'rejected' },
] as const;

type Feedback = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

const fmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const fmtFull = (ts: number) => new Date(ts).toLocaleString();

/** Full lifecycle sentence for the status cell's title — the audit trail at a hover. */
function lifecycleTitle(c: ExpenseClaim, nameOf: (id: string) => string): string {
  const parts = [`Filed ${fmtFull(c.filedAt)}`];
  if (c.status === 'rejected' && c.decidedAt) parts.push(`Rejected ${fmtFull(c.decidedAt)} by ${nameOf(c.decidedBy!)} — ${c.rejectReason}`);
  if (c.decidedBy && c.decidedAt && c.status !== 'rejected') parts.push(`Approved ${fmtFull(c.decidedAt)} by ${nameOf(c.decidedBy)}`);
  if (c.status === 'paid' && c.paidAt && c.paidBy) parts.push(`Paid ${fmtFull(c.paidAt)} by ${nameOf(c.paidBy)} via payroll adjustment ${c.adjustmentId}`);
  return parts.join(' · ');
}

/**
 * Staff expense claims. A manager sees the pending register, decides on it, and
 * settles approved claims into the ONLY pay path that exists: one bonus line
 * in Staff ▸ Payroll adjustments, appended through the existing staff-store API
 * and tagged with the claim id. Nothing here invents data and nothing here
 * pays a claim twice.
 */
export default function ExpenseClaimsScreen() {
  const { claims } = useExpenseClaims();
  const staff = useStaff();
  const actorId = useCurrentUserId();
  const actor = staff.find((s) => s.id === actorId);

  const [filterId, setFilterId] = useState<(typeof FILTERS)[number]['id']>('all');
  const [form, setForm] = useState({
    staffId: '',
    amount: '',
    description: '',
    category: 'transport' as string,
    incurredDate: todayISO(),
    receiptRef: '',
  });
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const nameOf = (id: string) => {
    const m = staff.find((s) => s.id === id);
    return m ? fullName(m) : id;
  };

  const pending = useMemo(() => pendingTotals(claims), [claims]);
  const owedPaisa = outstandingApprovedPaisa(claims);
  const paidMonthPaisa = paidThisMonthPaisa(claims);
  const noReceipt = noReceiptCount(claims);

  const visible = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filterId)!;
    return claims.filter((c) => f.match(c.status));
  }, [claims, filterId]);

  const awaitingDecision = claims.filter((c) => c.status === 'submitted');
  const awaitingPayout = claims.filter((c) => c.status === 'approved');

  function submitClaim(e: React.FormEvent) {
    e.preventDefault();
    const out = fileClaim({
      staffId: form.staffId,
      amount: Number.parseFloat(form.amount.replace(/,/g, '')),
      description: form.description,
      category: form.category,
      incurredDate: form.incurredDate,
      receiptRef: form.receiptRef,
    });
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'The claim was not filed.' });
    setFeedback({
      kind: 'ok',
      text: `Claim filed${out.claim?.receiptRef === null ? ' without a receipt — it is flagged in the register' : ''}. Waiting on a manager decision.`,
    });
    setForm((f) => ({ ...f, staffId: '', amount: '', description: '', receiptRef: '' }));
  }

  function decide(run: () => { ok: boolean; error?: string }, done: string) {
    const out = run();
    setFeedback(out.ok ? { kind: 'ok', text: done } : { kind: 'bad', text: out.error ?? 'That action was refused.' });
    setRejecting(null);
  }

  const columns: TableColumn[] = [
    { label: 'Claimant', width: 128 },
    { label: 'Claim', width: 216 },
    { label: 'Amount', width: 104, align: 'right' },
    { label: 'Spent', width: 88 },
    { label: 'Filed', width: 88 },
    { label: 'Receipt', width: 116 },
    { label: 'Status', width: 150 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Pending claims"
          value={pending.count}
          hint={`${formatMoney(fromPaisa(pending.paisa))} waiting on a decision`}
          icon={Clock3}
          tone={pending.count ? 'warn' : 'good'}
        />
        <Metric
          label="Approved & unpaid"
          value={formatMoney(fromPaisa(owedPaisa))}
          hint={owedPaisa ? 'Owed the moment it is settled into payroll' : 'Nothing approved is sitting unpaid'}
          icon={ReceiptText}
          tone={owedPaisa ? 'warn' : 'good'}
        />
        <Metric
          label="Paid out this month"
          value={formatMoney(fromPaisa(paidMonthPaisa))}
          hint="One bonus payroll adjustment per settled claim"
          icon={Banknote}
          tone={paidMonthPaisa ? 'good' : 'neutral'}
        />
        <Metric
          label="Filed without receipt"
          value={noReceipt}
          hint="Legitimate, but check these before approving"
          icon={Paperclip}
          tone={noReceipt ? 'warn' : 'good'}
        />
      </div>

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-foreground">Settling is the only money step.</strong> Paying a claim appends exactly{' '}
          <strong className="text-foreground">one bonus adjustment</strong> to Staff ▸ Payroll for this month, tagged with the claim id —
          this screen never writes pay anywhere else, and a paid or rejected claim is final, so no claim can be paid twice.
        </p>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <div role="group" aria-label="Status filter" className="flex rounded-lg border border-border p-0.5">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterId(f.id)}
                  aria-pressed={filterId === f.id}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                    filterId === f.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <p className="ml-auto text-[11px] text-muted-foreground">
              {claims.length} claim{claims.length === 1 ? '' : 's'} in the register
            </p>
          </Toolbar>

          <Panel
            title="Claims register"
            subtitle="One row per claim, newest first. Amounts are fixed at filing; the status carries who decided, when, and why."
            className="min-h-0 flex-1"
          >
            {visible.length === 0 ? (
              <EmptyState
                icon={FileText}
                title={claims.length ? 'No claims match this filter' : 'Nobody has claimed anything yet'}
                description={
                  claims.length
                    ? 'Widen the status filter to see the rest of the register.'
                    : 'When a staff member spends their own money on the venue’s behalf — ice for a dead machine, a taxi for a delivery, a courier for a part — they file it here. The claim then travels submitted → approved/rejected → paid, and the payout lands as a single bonus line in Staff ▸ Payroll. Nothing is seeded: an empty register means an honest one.'
                }
              />
            ) : (
              <Table columns={columns} caption="Staff expense claims register" ariaLabel="Expense claims register">
                {visible.map((c) => {
                  const m = STATUS_META[c.status];
                  return (
                    <tr key={c.id} className={TABLE_ROW}>
                      <td className={cn(TABLE_CELL, 'truncate font-semibold text-foreground')} title={`Staff id ${c.staffId}`}>
                        {nameOf(c.staffId)}
                      </td>
                      <td className={TABLE_CELL}>
                        <p className="truncate text-foreground">{c.description}</p>
                        <p className="mt-0.5 text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">
                          {CLAIM_CATEGORY_LABEL[c.category]}
                        </p>
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>{formatMoney(claimAmount(c))}</td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={`Spent ${c.incurredDate}`}>
                        {fmtDate(Date.parse(`${c.incurredDate}T00:00:00`))}
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={fmtFull(c.filedAt)}>
                        {fmtDate(c.filedAt)}
                      </td>
                      <td className={TABLE_CELL}>
                        {c.receiptRef ? (
                          <span className="block truncate text-muted-foreground" title={`Receipt: ${c.receiptRef}`}>
                            {c.receiptRef}
                          </span>
                        ) : (
                          <StatusChip tone="warn" label="No receipt" icon={Paperclip} />
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        <span title={lifecycleTitle(c, nameOf)}>
                          <StatusChip tone={m.tone} label={m.label} icon={m.icon} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel title="File a claim" subtitle="Money spent on the venue's behalf, out of your own pocket.">
            <form onSubmit={submitClaim} className="flex flex-col gap-3 p-4">
              <div>
                <label htmlFor="xc-staff" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Claimant
                </label>
                <select
                  id="xc-staff"
                  value={form.staffId}
                  onChange={(e) => setForm((f) => ({ ...f, staffId: e.target.value }))}
                  className={cn(FIELD, 'w-full')}
                >
                  <option value="">Who spent the money…</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {fullName(s)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="xc-amount" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Amount
                </label>
                <input
                  id="xc-amount"
                  value={form.amount}
                  onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="e.g. 1500"
                  className={cn(FIELD, 'w-full tabular-nums')}
                />
              </div>
              <div>
                <label htmlFor="xc-desc" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  What it was for
                </label>
                <input
                  id="xc-desc"
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  autoComplete="off"
                  placeholder="Ice for the walk-in chiller"
                  className={cn(FIELD, 'w-full')}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="xc-category" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Category
                  </label>
                  <select
                    id="xc-category"
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                    className={cn(FIELD, 'w-full')}
                  >
                    {CLAIM_CATEGORIES.map((k) => (
                      <option key={k} value={k}>
                        {CLAIM_CATEGORY_LABEL[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="xc-date" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Date spent
                  </label>
                  <input
                    id="xc-date"
                    type="date"
                    value={form.incurredDate}
                    max={todayISO()}
                    onChange={(e) => setForm((f) => ({ ...f, incurredDate: e.target.value }))}
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="xc-receipt" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Receipt no. / photo file <span className="font-normal normal-case">(optional)</span>
                </label>
                <input
                  id="xc-receipt"
                  value={form.receiptRef}
                  onChange={(e) => setForm((f) => ({ ...f, receiptRef: e.target.value }))}
                  autoComplete="off"
                  placeholder="Leave blank if there is none — it will be flagged, not hidden"
                  className={cn(FIELD, 'w-full')}
                />
              </div>
              <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> File claim
              </button>
            </form>
          </Panel>

          <Panel
            title="Awaiting decision"
            subtitle={`Acting as ${actor ? fullName(actor) : '—'}. The claimant can never approve or settle their own claim.`}
          >
            {awaitingDecision.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                Nothing waits on a manager. Claims appear here the moment they are filed.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {awaitingDecision.map((c) => (
                  <div key={c.id} className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-semibold text-foreground">{nameOf(c.staffId)}</p>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={c.description}>
                          {c.description} · {CLAIM_CATEGORY_LABEL[c.category]}
                        </p>
                      </div>
                      <p className="shrink-0 text-[13px] font-bold tabular-nums text-foreground">{formatMoney(claimAmount(c))}</p>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => decide(() => approveClaim(c.id, actorId), `${c.description} approved — it now shows as owed until settled into payroll.`)}
                        className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => setRejecting((r) => (r?.id === c.id ? null : { id: c.id, reason: '' }))}
                        className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}
                        aria-expanded={rejecting?.id === c.id}
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                      </button>
                      {!c.receiptRef && <StatusChip tone="warn" label="No receipt" icon={Paperclip} className="ml-auto" />}
                    </div>
                    {rejecting?.id === c.id && (
                      <form
                        className="mt-2 flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          decide(() => rejectClaim(c.id, actorId, rejecting.reason), `${c.description} rejected. A rejection is final — the claimant files afresh if needed.`);
                        }}
                      >
                        <label className="sr-only" htmlFor={`xc-reject-${c.id}`}>
                          Reason for rejecting this claim
                        </label>
                        <input
                          id={`xc-reject-${c.id}`}
                          value={rejecting.reason}
                          onChange={(e) => setRejecting({ id: c.id, reason: e.target.value })}
                          placeholder="Reason (required)…"
                          className={cn(FIELD, 'min-w-0 flex-1')}
                        />
                        <button type="submit" disabled={!rejecting.reason.trim()} className={BTN_PRIMARY}>
                          Confirm
                        </button>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="Approved · awaiting payout"
            subtitle="Settling appends one bonus adjustment to Staff ▸ Payroll for this month, then the claim is final."
          >
            {awaitingPayout.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No approved claim is sitting unpaid.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {awaitingPayout.map((c) => (
                  <div key={c.id} className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-semibold text-foreground">{nameOf(c.staffId)}</p>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={c.description}>
                          {c.description} · owed since {c.decidedAt ? fmtDate(c.decidedAt) : '—'}
                        </p>
                      </div>
                      <p className="shrink-0 text-[13px] font-bold tabular-nums text-foreground">{formatMoney(claimAmount(c))}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => decide(() => settleClaim(c.id, actorId), `${c.description} paid out — one bonus adjustment (${formatMoney(claimAmount(c))}) is now in this month's payroll.`)}
                      className={cn(BTN_PRIMARY, 'mt-2 h-7 w-full justify-center px-2 text-[11px]')}
                    >
                      <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> Settle into payroll
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted-foreground">
            A payout here changes what payroll owes, so it is written through the payroll adjustment store — verify it on the
            Payroll tab before closing the month. If this month's payroll run was already finalized, reopen or expect the bonus next month.
          </p>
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
