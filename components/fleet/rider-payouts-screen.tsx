'use client';

import { useMemo, useState } from 'react';
import { Banknote, CheckCircle2, ClipboardList, ShieldAlert, TruckIcon, Wallet } from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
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
  recordPayout,
  settlePayout,
  recordedUnpaidPaisa,
  settledThisMonthPaisa,
  outstandingByRider,
  pendingForRider,
  useRiderPayouts,
  type RiderPayout,
} from '@/lib/rider-payout-store';
import { useFleetRiders, rosterName } from '@/lib/fleet-rider-store';
import { usePosOrders, formatMoney } from '@/lib/pos-store';
import { useCurrentUserId, useStaff } from '@/lib/staff-store';
import { fromPaisa } from '@/lib/expense-claim-store';
import { cn } from '@/lib/utils';

const fmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const fmtFull = (ts: number) => new Date(ts).toLocaleString();

/** Full lifecycle sentence for the status cell's title — the money trail at a hover. */
function lifecycleTitle(p: RiderPayout): string {
  const parts = [`Recorded ${fmtFull(p.recordedAt)} by ${rosterName(p.recordedBy)}`, `${p.count} delivered ${p.count === 1 ? 'ticket' : 'tickets'} at ${formatMoney(fromPaisa(p.ratePaisa), true)} each`];
  if (p.status === 'paid' && p.paidAt && p.paidBy) parts.push(`Paid ${fmtFull(p.paidAt)} by ${rosterName(p.paidBy)} via payroll adjustment ${p.adjustmentId}`);
  return parts.join(' · ');
}

type Feedback = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

export default function RiderPayoutsScreen() {
  const { payouts } = useRiderPayouts();
  const { riders } = useFleetRiders();
  const orders = usePosOrders();
  const staff = useStaff();
  const actorId = useCurrentUserId();
  const actor = staff.find((s) => s.id === actorId);

  const [feedback, setFeedback] = useState<Feedback>(null);

  const owedNow = useMemo(
    () => riders.reduce((s, r) => (r.active ? s + pendingForRider(r, orders, payouts).paisa : s), 0),
    [riders, orders, payouts],
  );
  const owedNowCount = useMemo(
    () => riders.reduce((s, r) => (r.active ? s + pendingForRider(r, orders, payouts).count : s), 0),
    [riders, orders, payouts],
  );
  const recordedUnpaid = recordedUnpaidPaisa(payouts);
  const settledMonth = settledThisMonthPaisa(payouts);

  const recordable = useMemo(() => outstandingByRider(riders, orders, payouts), [riders, orders, payouts]);
  const awaitingSettle = payouts.filter((p) => p.status === 'recorded');

  function decide(run: () => { ok: boolean; error?: string }, done: string) {
    const out = run();
    setFeedback(out.ok ? { kind: 'ok', text: done } : { kind: 'bad', text: out.error ?? 'That action was refused.' });
  }

  const columns: TableColumn[] = [
    { label: 'Rider', width: 140 },
    { label: 'Deliveries', width: 96, align: 'right' },
    { label: 'Rate', width: 104, align: 'right' },
    { label: 'Amount', width: 116, align: 'right' },
    { label: 'Recorded', width: 108 },
    { label: 'Status', width: 150 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Delivered, not on a payout"
          value={formatMoney(fromPaisa(owedNow))}
          hint={`${owedNowCount} ${owedNowCount === 1 ? 'ticket' : 'tickets'} × today's rates. Record a payout before changing a rate to lock the amount.`}
          icon={Wallet}
          tone={owedNow ? 'warn' : 'good'}
        />
        <Metric
          label="Payouts awaiting settlement"
          value={formatMoney(fromPaisa(recordedUnpaid))}
          hint={recordedUnpaid ? `${awaitingSettle.length} recorded statement${awaitingSettle.length === 1 ? '' : 's'} not yet paid` : 'No recorded payout is sitting unpaid'}
          icon={ClipboardList}
          tone={recordedUnpaid ? 'warn' : 'good'}
        />
        <Metric
          label="Settled this month"
          value={formatMoney(fromPaisa(settledMonth))}
          hint="Each one is a single bonus line in Staff ▸ Payroll"
          icon={Banknote}
          tone={settledMonth ? 'good' : 'neutral'}
        />
        <Metric label="Statements on record" value={payouts.length} hint="One row per recorded period, newest first" icon={ClipboardList} />
      </div>

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-foreground">Settling is the only money step, and it is the payroll path.</strong> Paying a
          payout appends exactly <strong className="text-foreground">one bonus adjustment</strong> to Staff ▸ Payroll for this
          month, tagged with the payout id — this screen writes no cash anywhere else. A delivered ticket can sit on at most{' '}
          <strong className="text-foreground">one statement</strong>, and a paid statement is final, so no sequence of clicks pays anyone twice.
        </p>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <p className="text-[11px] text-muted-foreground">
              Delivery tickets count as earned when they are completed and still stand — CANCELLED, REVERSED and REFUNDED tickets pay nothing.
            </p>
            <p className="ml-auto text-[11px] text-muted-foreground">{payouts.length} statement{payouts.length === 1 ? '' : 's'} on record</p>
          </Toolbar>

          <Panel
            title="Payout statements"
            subtitle="One row per recording, frozen with its ticket list, rate and amount at that moment. Nothing re-flows into a row after the fact."
            className="min-h-0 flex-1"
          >
            {payouts.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="No payout has been recorded yet"
                description="When a rider's delivered tickets add up, record a statement here — it lists exactly which orders it covers, then waits for settlement into payroll. An empty table simply means no period has been closed. Link riders and punch delivery orders first and this fills itself."
              />
            ) : (
              <Table columns={columns} caption="Rider payout statements" ariaLabel="Rider payout statements">
                {payouts.map((p) => (
                  <tr key={p.id} className={TABLE_ROW}>
                    <td className={cn(TABLE_CELL, 'font-semibold text-foreground')} title={`Staff id ${p.staffId}`}>
                      {p.riderName}
                      <p className="mt-0.5 text-[10.5px] font-normal text-muted-foreground">
                        {p.orderKeys.length} order{p.orderKeys.length === 1 ? '' : 's'} locked in
                      </p>
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{p.count}</td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{formatMoney(fromPaisa(p.ratePaisa), true)}</td>
                    <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>{formatMoney(fromPaisa(p.paisa))}</td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={fmtFull(p.recordedAt)}>{fmtDate(p.recordedAt)}</td>
                    <td className={TABLE_CELL}>
                      <span title={lifecycleTitle(p)}>
                        {p.status === 'paid' ? (
                          <StatusChip tone="good" label="Paid out" icon={CheckCircle2} />
                        ) : (
                          <StatusChip tone="warn" label="Recorded · unpaid" icon={ClipboardList} />
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel
            title="Record a payout"
            subtitle="Folds every outstanding delivered ticket into a statement. Money does not move yet."
          >
            {riders.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No riders are linked. Add them under Fleet ▸ Riders first — a payout always names a real staff member.
              </p>
            ) : recordable.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                Nothing to record: every completed delivery ticket is already on a statement, or no rider has delivered anything yet.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {recordable.map(({ rider, count, paisa }) => (
                  <div key={rider.staffId} className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-semibold text-foreground">{rosterName(rider.staffId)}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {count} unpaid {count === 1 ? 'delivery' : 'deliveries'} · {formatMoney(fromPaisa(rider.ratePaisa), true)} each
                        </p>
                      </div>
                      <p className="shrink-0 text-[13px] font-bold tabular-nums text-foreground">{formatMoney(fromPaisa(paisa))}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        decide(
                          () => recordPayout(rider.staffId, actorId),
                          `Statement recorded for ${rosterName(rider.staffId)} — ${count} ${count === 1 ? 'ticket' : 'tickets'}, ${formatMoney(fromPaisa(paisa))}. Those tickets now show here as awaiting settlement.`,
                        )
                      }
                      className={cn(BTN_PRIMARY, 'mt-2 h-7 w-full justify-center px-2 text-[11px]')}
                    >
                      <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" /> Record {count === 1 ? 'payout' : `${count}-drop payout`}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="Awaiting settlement"
            subtitle={`Acting as ${actor ? rosterName(actor.id) : 'the signed-in session'} — a rider can never settle their own payout.`}
          >
            {awaitingSettle.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No recorded statement is sitting unpaid.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {awaitingSettle.map((p) => (
                  <div key={p.id} className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 truncate text-[12px] font-semibold text-foreground">
                          <TruckIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          {p.riderName}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {p.count} {p.count === 1 ? 'delivery' : 'deliveries'} · recorded {fmtDate(p.recordedAt)}
                        </p>
                      </div>
                      <p className="shrink-0 text-[13px] font-bold tabular-nums text-foreground">{formatMoney(fromPaisa(p.paisa))}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        decide(
                          () => settlePayout(p.id, actorId),
                          `${p.riderName}'s payout settled — one bonus adjustment (${formatMoney(fromPaisa(p.paisa))}) is now in this month's payroll.`,
                        )
                      }
                      className={cn(BTN_PRIMARY, 'mt-2 h-7 w-full justify-center px-2 text-[11px]')}
                    >
                      <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> Settle into payroll
                    </button>
                    <button
                      type="button"
                      onClick={() => setFeedback({ kind: 'warn', text: `This statement covers: ${p.orderKeys.join(', ')}.` })}
                      className={cn(BTN_GHOST, 'mt-1.5 h-7 w-full justify-center px-2 text-[11px]')}
                    >
                      Show locked-in tickets
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted-foreground">
            A settlement changes what payroll owes, so verify it on Staff ▸ Payroll before closing the month. If this month's run was
            already finalised, reopen it or expect the bonus next month — the amount never sits in limbo either way.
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
