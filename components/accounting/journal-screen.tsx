'use client';

// Accounting ▸ Journal.
//
// Two ways money gets into the ledger, and only two:
//  • The posting bridge PROPOSES entries from already-settled facts — a business
//    day's live orders, expense lines (a finalised payroll run is one of those),
//    supplier payments. Nothing is auto-written: every proposal is reviewed and
//    posted by hand here, the once-only sourceRef guard marks what is already
//    in, and a proposal missing a counterparty account cannot be posted until a
//    human picks one.
//  • A manual entry, for corrections and anything the till does not record
//    (opening balances, service charges, depreciation).
//
// Posted entries are immutable. A wrong posting is fixed with a mirroring entry.

import { Fragment, useMemo, useState } from 'react';
import { BookOpen, Download, Plus, Scale, Trash2 } from 'lucide-react';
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
  TABLE_HEAD,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  buildProposals,
  entryTotals,
  postEntry,
  postProposal,
  useAccounting,
  type Proposal,
} from '@/lib/accounting-store';
import { windowDays } from '@/lib/finance-rollup';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { businessDateOf, formatMoney, getOldestOrderAge, usePosOrders } from '@/lib/pos-store';
import { useExpenses, useSupplierPayments } from '@/lib/inventory-store';
import { CHECKPOINTS, generateDateFilters, type PeriodOption } from '@/lib/date-filters';
import { useSession } from '@/lib/session-store';
import { cn } from '@/lib/utils';

const rs = (paisa: number) => formatMoney(paisa / 100, true);

/** Parse a typed rupee amount into integer paisa; NaN stays a refusal, not a zero. */
const parsePaisa = (v: string): number | null => {
  const n = Number.parseFloat(v.replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

interface DraftLine {
  accountId: string;
  debit: string;
  credit: string;
  centreId: string;
}

const entryColumns: TableColumn[] = [
  { label: 'Day', width: 116 },
  { label: 'Entry', width: 300 },
  { label: 'Source', width: 150 },
  { label: 'Lines', width: 72, align: 'center' },
  { label: 'Debit', width: 140, align: 'right' },
  { label: '', width: 48, srLabel: 'Open or close the entry lines' },
];

function ProposalCard({
  proposal,
  accounts,
  picks,
  onPick,
  onPost,
  onSkip,
}: {
  proposal: Proposal;
  accounts: { code: string; name: string; type: string; isHeader: boolean }[];
  picks: Record<string, string>;
  onPick: (lineId: string, code: string) => void;
  onPost: (p: Proposal) => void;
  onSkip: (p: Proposal) => void;
}) {
  const { alreadyImported, problems } = proposal;
  const needs = proposal.lines.filter((l) => !l.accountId);
  const ready = !alreadyImported && !problems.length && needs.every((l) => picks[l.id]);
  const status = alreadyImported
    ? { tone: 'idle' as const, label: 'Already posted' }
    : problems.length
      ? { tone: 'bad' as const, label: 'Needs source fix' }
      : needs.length && !ready
        ? { tone: 'warn' as const, label: 'Needs account' }
        : { tone: 'good' as const, label: 'Ready to post' };
  const leafOptions = accounts.filter((a) => !a.isHeader && (!needs.length || needs.every((l) => a.type === l.needs)));

  return (
    <div className={cn('rounded-lg border p-3 motion-safe:transition-colors', alreadyImported ? 'border-border bg-muted/30' : 'border-border bg-card')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[12px] font-semibold text-foreground" title={proposal.memo}>{proposal.memo}</p>
          <p className="mt-0.5 text-[10.5px] tabular-nums text-muted-foreground">
            {proposal.date} · <span className="font-mono">{proposal.sourceRef}</span>
          </p>
        </div>
        <StatusChip tone={status.tone} label={status.label} icon={status.tone === 'idle' ? Scale : undefined} />
      </div>

      <table className="mt-2 w-full text-[11.5px]" aria-label={`Proposed lines for ${proposal.memo}`}>
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-[0.06em] text-muted-foreground">
            <th className="py-1 font-semibold">Account</th>
            <th className="py-1 text-right font-semibold">Debit</th>
            <th className="py-1 text-right font-semibold">Credit</th>
          </tr>
        </thead>
        <tbody>
          {proposal.lines.map((l) => (
            <tr key={l.id} className="border-t border-border/60">
              <td className="py-1.5 pr-2">
                {l.accountId ? (
                  <span className="text-foreground">
                    <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">{l.accountId}</span> {l.label}
                  </span>
                ) : (
                  <span className="flex flex-col gap-1">
                    <span className="text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">{l.label} — pick the {l.needs} account</span>
                    <label htmlFor={`pick-${l.id}`} className="sr-only">Account for {l.label}</label>
                    <select
                      id={`pick-${l.id}`}
                      value={picks[l.id] ?? ''}
                      onChange={(e) => onPick(l.id, e.target.value)}
                      className={cn(FIELD, 'h-7 w-full max-w-[220px]')}
                    >
                      <option value="">Choose…</option>
                      {leafOptions.map((a) => (
                        <option key={a.code} value={a.code}>{a.code} — {a.name}</option>
                      ))}
                    </select>
                  </span>
                )}
              </td>
              <td className="py-1.5 text-right tabular-nums text-foreground">{l.debit ? rs(l.debit) : '—'}</td>
              <td className="py-1.5 text-right tabular-nums text-foreground">{l.credit ? rs(l.credit) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {problems.map((p) => (
        <p key={p} className="mt-2 text-[11px] leading-relaxed text-red-700 dark:text-red-300">{p}</p>
      ))}

      <div className="mt-2 flex justify-end gap-2">
        {!alreadyImported && (
          <button type="button" onClick={() => onSkip(proposal)} className={cn(BTN_GHOST, 'h-7 text-[11px]')}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Not now
          </button>
        )}
        <button type="button" onClick={() => onPost(proposal)} disabled={!ready} className={cn(BTN_PRIMARY, 'h-7 text-[11px]')}>
          <Download className="h-3.5 w-3.5" aria-hidden="true" /> {alreadyImported ? 'In the journal' : 'Post entry'}
        </button>
      </div>
    </div>
  );
}

export default function JournalScreen() {
  const { entries, accounts, costCentres } = useAccounting();
  const orders = usePosOrders();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const session = useSession();

  const periods = useMemo(() => generateDateFilters(CHECKPOINTS, getOldestOrderAge()), []);
  const [period, setPeriod] = useState<PeriodOption | null>(null);
  const opt = period ?? periods[periods.length - 1] ?? periods[0];
  const days = useMemo(() => new Set(windowDays(opt.startOffset, opt.endOffset)), [opt]);

  const [open, setOpen] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad' | 'warn'; text: string } | null>(null);
  const [form, setForm] = useState<{ date: string; memo: string; lines: DraftLine[] }>({
    date: businessDateOf(Date.now()),
    memo: '',
    lines: [{ accountId: '', debit: '', credit: '', centreId: '' }],
  });

  const inWindow = useMemo(() => entries.filter((e) => days.has(e.date)), [entries, days]);
  const windowTotals = useMemo(
    () => inWindow.reduce((t, e) => { const s = entryTotals(e.lines); return { debit: t.debit + s.debit, credit: t.credit + s.credit }; }, { debit: 0, credit: 0 }),
    [inWindow],
  );

  const proposals = useMemo(
    () => buildProposals({ orders, expenses, payments, payrollPrefix: PAYROLL_EXPENSE_PREFIX }),
    [orders, expenses, payments, entries],
  );
  const pending = proposals.filter((p) => !p.alreadyImported && !dismissed.has(p.sourceRef));
  const importable = pending.filter((p) => !p.problems.length);

  function postOne(p: Proposal) {
    const out = postProposal(p, picks, session?.name ?? 'manual');
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'Could not post that proposal.' });
    setFeedback({ kind: 'ok', text: `Posted ${p.sourceRef} — ${p.memo}.` });
  }

  function postManual(e: React.FormEvent) {
    e.preventDefault();
    const lines = form.lines.map((l) => ({
      accountId: l.accountId,
      debit: parsePaisa(l.debit) ?? 0,
      credit: parsePaisa(l.credit) ?? 0,
      costCentreId: l.centreId || null,
    }));
    const out = postEntry({ date: form.date, memo: form.memo, lines, createdBy: session?.name ?? 'manual' });
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'Could not post that entry.' });
    setFeedback({ kind: 'ok', text: `Journal entry posted for ${form.date}.` });
    setForm({ date: businessDateOf(Date.now()), memo: '', lines: [{ accountId: '', debit: '', credit: '', centreId: '' }] });
  }

  const draftTotals = form.lines.reduce(
    (t, l) => ({ debit: t.debit + (parsePaisa(l.debit) ?? 0), credit: t.credit + (parsePaisa(l.credit) ?? 0) }),
    { debit: 0, credit: 0 },
  );

  const leaves = accounts.filter((a) => !a.isHeader);
  const fbTone = (k: 'ok' | 'bad' | 'warn') =>
    k === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : k === 'warn' ? 'text-amber-700 dark:text-amber-300' : 'text-red-700 dark:text-red-300';

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Entries in window" value={inWindow.length} hint={opt.label} icon={BookOpen} />
        <Metric label="Debited" value={rs(windowTotals.debit)} hint="Every posted line, in the selected window" icon={Scale} />
        <Metric
          label="Credited"
          value={rs(windowTotals.credit)}
          hint={windowTotals.debit === windowTotals.credit ? 'Balanced to the paisa' : `Out by ${rs(Math.abs(windowTotals.debit - windowTotals.credit))}`}
          icon={Scale}
          tone={windowTotals.debit === windowTotals.credit ? 'good' : 'bad'}
        />
        <Metric label="Proposals waiting" value={pending.length} hint={`${importable.length} ready to post · already-imported sources are marked and blocked`} icon={Download} tone={importable.length ? 'warn' : 'neutral'} />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel
          title="Journal"
          subtitle="Posted, balanced, immutable. Click a row to see its lines. Corrections are mirroring entries, never edits."
          action={
            <div role="group" aria-label="Period" className="flex flex-wrap rounded-lg border border-border p-0.5">
              {periods.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p)}
                  aria-pressed={opt.id === p.id}
                  className={cn('rounded-md px-2 py-1 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none', opt.id === p.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground')}
                >
                  {p.label}
                </button>
              ))}
            </div>
          }
          className="min-h-0 flex-1"
        >
          {inWindow.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title="Nothing posted in this window"
              description="The journal starts empty by design — accounts are seeded, money never is. Import a settled day from the proposals panel or post a manual entry."
            />
          ) : (
            <Table columns={entryColumns} caption="Posted journal entries" ariaLabel="Journal">
              {inWindow.map((e) => {
                const totals = entryTotals(e.lines);
                const isOpen = open === e.id;
                return (
                  <Fragment key={e.id}>
                    <tr className={cn(TABLE_ROW, 'cursor-pointer')} onClick={() => setOpen(isOpen ? null : e.id)}>
                      <td className={cn(TABLE_CELL, 'pl-4 tabular-nums text-foreground')} title={new Date(e.createdAt).toLocaleString()}>{e.date}</td>
                      <td className={cn(TABLE_CELL, 'truncate font-medium text-foreground')} title={e.memo}>{e.memo}</td>
                      <td className={TABLE_CELL}>
                        <StatusChip tone={e.source === 'manual' ? 'idle' : 'good'} label={e.source === 'manual' ? 'Manual' : e.source.replace(/-/g, ' ')} />
                      </td>
                      <td className={cn(TABLE_CELL, 'text-center tabular-nums text-muted-foreground')}>{e.lines.length}</td>
                      <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums text-foreground')}>{rs(totals.debit)}</td>
                      <td className={cn(TABLE_CELL, 'text-right text-muted-foreground')}>{isOpen ? '▾' : '▸'}</td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-muted/30">
                        <td colSpan={entryColumns.length} className="px-4 py-2">
                          {e.sourceRef && (
                            <p className="mb-1 text-[10.5px] text-muted-foreground">
                              Source <span className="font-mono">{e.sourceRef}</span> · posted by {e.createdBy} ·{' '}
                              <span title={new Date(e.createdAt).toLocaleString()}>{new Date(e.createdAt).toLocaleString()}</span>
                            </p>
                          )}
                          <table className="w-full text-[11.5px]" aria-label={`Lines of entry ${e.id}`}>
                            <thead>
                              <tr className="text-left text-[10px] uppercase tracking-[0.06em] text-muted-foreground">
                                <th className={TABLE_HEAD + ' rounded px-2 py-1'}>Account</th>
                                <th className={TABLE_HEAD + ' rounded px-2 py-1'}>Memo</th>
                                <th className={cn(TABLE_HEAD, 'rounded px-2 py-1 text-right')}>Debit</th>
                                <th className={cn(TABLE_HEAD, 'rounded px-2 py-1 text-right')}>Credit</th>
                              </tr>
                            </thead>
                            <tbody>
                              {e.lines.map((l, i) => {
                                const a = accounts.find((x) => x.code === l.accountId);
                                return (
                                  <tr key={i} className="border-t border-border/60">
                                    <td className="px-2 py-1 text-foreground"><span className="font-mono text-[10.5px] text-muted-foreground">{l.accountId}</span> {a?.name ?? ''}</td>
                                    <td className="px-2 py-1 text-muted-foreground">
                                      {l.memo || '—'}
                                      {l.costCentreId && <span className="ml-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">· {costCentres.find((c) => c.id === l.costCentreId)?.name ?? l.costCentreId}</span>}
                                    </td>
                                    <td className="px-2 py-1 text-right tabular-nums text-foreground">{l.debit ? rs(l.debit) : '—'}</td>
                                    <td className="px-2 py-1 text-right tabular-nums text-foreground">{l.credit ? rs(l.credit) : '—'}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </Table>
          )}
        </Panel>

        <Scroll className="flex min-h-0 flex-col gap-3">
          <Panel title="Import from operations" subtitle="Proposals built from settled orders, expense lines and supplier payments. Nothing posts itself — each entry needs your review. A source fact can only be imported once.">
            {pending.length === 0 ? (
              <p className="px-4 py-6 text-[11.5px] leading-relaxed text-muted-foreground">
                No unposted proposals. COGS from stock consumption, service charges and depreciation are deliberately not proposed — the operational stores do not carry those facts; use a manual entry for them.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {pending.slice(0, 30).map((p) => (
                  <ProposalCard
                    key={p.sourceRef}
                    proposal={p}
                    accounts={accounts}
                    picks={picks}
                    onPick={(lineId, code) => setPicks((s) => ({ ...s, [lineId]: code }))}
                    onPost={postOne}
                    onSkip={(sk) => setDismissed((s) => new Set(s).add(sk.sourceRef))}
                  />
                ))}
                {pending.length > 30 && <p className="px-2 text-[11px] text-muted-foreground">…and {pending.length - 30} more. Post a few, or widen the import by settling fewer days at once.</p>}
              </div>
            )}
          </Panel>

          <Panel title="New entry" subtitle="Manual postings: corrections, opening balances, service charges — anything the till does not record.">
            <form onSubmit={postManual} className="flex flex-col gap-3 p-4">
              <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-2">
                <div>
                  <label htmlFor="je-date" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Day</label>
                  <input id="je-date" type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div>
                  <label htmlFor="je-memo" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Memo</label>
                  <input id="je-memo" value={form.memo} onChange={(e) => setForm((f) => ({ ...f, memo: e.target.value }))} placeholder="Owner opening balance · 100k in the safe" className={cn(FIELD, 'w-full')} />
                </div>
              </div>

              {form.lines.map((l, i) => (
                <div key={i} className="flex flex-col gap-1.5 rounded-lg border border-border/70 p-2">
                  <div className="flex items-end gap-1.5">
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`je-acc-${i}`} className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Account {i + 1}</label>
                      <select id={`je-acc-${i}`} value={l.accountId} onChange={(ev) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, accountId: ev.target.value } : x)) }))} className={cn(FIELD, 'w-full')}>
                        <option value="">Choose…</option>
                        {leaves.map((a) => (
                          <option key={a.code} value={a.code}>{a.code} — {a.name}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove line ${i + 1}`}
                      disabled={form.lines.length < 2}
                      onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}
                      className={cn(BTN_GHOST, 'h-8 justify-center px-1')}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label htmlFor={`je-dr-${i}`} className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Debit</label>
                      <input id={`je-dr-${i}`} value={l.debit} inputMode="decimal" onChange={(ev) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, debit: ev.target.value } : x)) }))} className={cn(FIELD, 'w-full tabular-nums')} placeholder="0.00" />
                    </div>
                    <div>
                      <label htmlFor={`je-cr-${i}`} className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Credit</label>
                      <input id={`je-cr-${i}`} value={l.credit} inputMode="decimal" onChange={(ev) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, credit: ev.target.value } : x)) }))} className={cn(FIELD, 'w-full tabular-nums')} placeholder="0.00" />
                    </div>
                    <div>
                      <label htmlFor={`je-cc-${i}`} className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Centre</label>
                      <select id={`je-cc-${i}`} value={l.centreId} onChange={(ev) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, centreId: ev.target.value } : x)) }))} className={cn(FIELD, 'w-full')}>
                        <option value="">Unallocated</option>
                        {costCentres.filter((c) => c.active).map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  className={cn(BTN_GHOST, 'h-7 text-[11px]')}
                  disabled={form.lines.length >= 12}
                  onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, { accountId: '', debit: '', credit: '', centreId: '' }] }))}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add line
                </button>
                <p className={cn('text-[11px] font-semibold tabular-nums', draftTotals.debit === draftTotals.credit && draftTotals.debit > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300')}>
                  Dr {rs(draftTotals.debit)} · Cr {rs(draftTotals.credit)}
                  {draftTotals.debit !== draftTotals.credit && ` — difference ${rs(Math.abs(draftTotals.debit - draftTotals.credit))}`}
                </p>
              </div>

              <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" /> Post entry
              </button>
            </form>
          </Panel>

          <p role="status" aria-live="polite" className="min-h-[16px] px-1 text-[11px] leading-relaxed">
            {feedback && <span className={fbTone(feedback.kind)}>{feedback.text}</span>}
          </p>
        </Scroll>
      </div>
    </div>
  );
}
