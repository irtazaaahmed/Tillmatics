'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CalendarX,
  FileSignature,
  Hourglass,
  PenOff,
  ShieldCheck,
} from 'lucide-react';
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
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  CONTRACT_KINDS,
  addContract,
  daysToEnd,
  endBand,
  hireDateConflict,
  isUnsigned,
  kindMeta,
  needsAttention,
  probationEndsOn,
  probationState,
  updateContract,
  useContracts,
  type AttentionReason,
  type ContractInput,
  type ContractKind,
  type EndBand,
  type StaffContract,
} from '@/lib/contract-store';
import { useStaff } from '@/lib/staff-store';
import { ROLE_META, fullName } from '@/components/staff/staff-data';
import { cn } from '@/lib/utils';

/** Word + tone per band. One table so a label and its colour can never disagree. */
const BAND_META: Record<EndBand, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle'; rank: number }> = {
  ended: { label: 'Past end date', tone: 'bad', rank: 0 },
  due: { label: 'Ends ≤7 days', tone: 'bad', rank: 1 },
  soon: { label: 'Ends ≤30 days', tone: 'warn', rank: 2 },
  watch: { label: 'Ends ≤60 days', tone: 'warn', rank: 3 },
  active: { label: 'Running', tone: 'good', rank: 4 },
  'open-ended': { label: 'No end date', tone: 'idle', rank: 5 },
};

const REASON_META: Record<AttentionReason, { text: string; tone: 'warn' | 'bad' | 'idle' }> = {
  unsigned: { text: 'Never signed', tone: 'bad' },
  ended: { text: 'Ran past its end date', tone: 'bad' },
  expiring: { text: 'Ending soon', tone: 'warn' },
  'probation-lapsed': { text: 'Probation closed — confirm or extend', tone: 'warn' },
  'date-conflict': { text: 'Starts before roster hire date', tone: 'bad' },
};

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'open', label: 'Running' },
  { id: 'unsigned', label: 'Unsigned' },
  { id: 'ended', label: 'Ended' },
] as const;
type BoardFilter = (typeof FILTERS)[number]['id'];

const fmtDate = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

function daysText(days: number | null): string {
  if (days === null) return 'open-ended';
  if (days < 0) return `${-days}d ago`;
  if (days === 0) return 'ends today';
  return `${days}d left`;
}

interface FormShape {
  staffId: string;
  ref: string;
  kind: ContractKind;
  startDate: string;
  endDate: string;
  probationMonths: string;
  noticeDays: string;
  signedOn: string;
  notes: string;
}

const BLANK_FORM: FormShape = {
  staffId: '',
  ref: '',
  kind: 'permanent',
  startDate: '',
  endDate: '',
  probationMonths: '',
  noticeDays: '',
  signedOn: '',
  notes: '',
};

/** Blank optional fields become null, never a coerced zero — the store refuses the rest. */
function toInput(form: FormShape): ContractInput {
  return {
    ref: form.ref,
    staffId: form.staffId,
    kind: form.kind,
    startDate: form.startDate,
    endDate: form.endDate || null,
    probationMonths: form.probationMonths.trim() ? Number.parseInt(form.probationMonths, 10) : NaN,
    noticePeriodDays: form.noticeDays.trim() ? Number.parseInt(form.noticeDays, 10) : NaN,
    signedOn: form.signedOn || null,
    notes: form.notes || null,
  };
}

function fromContract(c: StaffContract): FormShape {
  return {
    staffId: c.staffId,
    ref: c.ref,
    kind: c.kind,
    startDate: c.startDate,
    endDate: c.endDate ?? '',
    probationMonths: String(c.probationMonths),
    noticeDays: String(c.noticePeriodDays),
    signedOn: c.signedOn ?? '',
    notes: c.notes ?? '',
  };
}

const Label = ({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) => (
  <label htmlFor={htmlFor} className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
    {children}
  </label>
);

export default function ContractsScreen() {
  const contracts = useContracts();
  const staff = useStaff();
  const [now, setNow] = useState(() => new Date());
  const [form, setForm] = useState<FormShape>(BLANK_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // Refreshed on every write so bands age correctly without a timer.
  const touch = () => setNow(new Date());
  const set = (patch: Partial<FormShape>) => setForm((f) => ({ ...f, ...patch }));

  const staffById = useMemo(() => new Map(staff.map((m) => [m.id, m])), [staff]);

  const rows = useMemo(
    () =>
      contracts
        .map((c) => {
          const member = staffById.get(c.staffId);
          return {
            c,
            member,
            band: endBand(c, now),
            days: daysToEnd(c, now),
            probation: probationState(c, now),
            reasons: needsAttention(c, member, now),
          };
        })
        .sort(
          (a, b) =>
            BAND_META[a.band].rank - BAND_META[b.band].rank ||
            (a.days ?? Number.MAX_SAFE_INTEGER) - (b.days ?? Number.MAX_SAFE_INTEGER) ||
            a.c.ref.localeCompare(b.c.ref),
        ),
    [contracts, staffById, now],
  );

  const visible = rows.filter((r) => {
    if (filter === 'attention') return r.reasons.length > 0;
    if (filter === 'open') return r.band !== 'ended';
    if (filter === 'unsigned') return isUnsigned(r.c);
    if (filter === 'ended') return r.band === 'ended';
    return true;
  });

  const attention = rows.filter((r) => r.reasons.length > 0);
  const expiringCount = rows.filter((r) => r.band === 'due' || r.band === 'soon' || r.band === 'watch').length;
  const activeCount = rows.filter((r) => r.band !== 'ended').length;
  const probationOpen = rows.filter((r) => r.probation === 'open').length;
  const probationLapsed = rows.filter((r) => r.probation === 'lapsed').length;
  const unsignedCount = rows.filter((r) => isUnsigned(r.c)).length;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = toInput(form);
    const result = editingId ? updateContract(editingId, input) : addContract(input);
    if (!result.ok) {
      setFeedback({ kind: 'bad', text: result.errors.join(' ') });
      return;
    }
    setFeedback({
      kind: 'ok',
      text: editingId
        ? `${input.ref.trim()} updated.`
        : `${input.ref.trim()} filed${input.signedOn ? '' : ' as unsigned — it stays in the attention queue until the paper is signed'}.`,
    });
    setForm(BLANK_FORM);
    setEditingId(null);
    touch();
  }

  function startEdit(c: StaffContract) {
    setEditingId(c.id);
    setForm(fromContract(c));
    setFeedback(null);
  }

  /** The one write an owner can always make for an unsigned contract: today, in person. */
  function markSigned(id: string) {
    const result = updateContract(id, { signedOn: new Date().toISOString().slice(0, 10) });
    if (result.ok) {
      setFeedback({ kind: 'ok', text: 'Signature dated today. If the paper was signed earlier, edit the contract with the real date.' });
    } else {
      setFeedback({ kind: 'bad', text: result.errors.join(' ') });
    }
    touch();
  }

  const columns: TableColumn[] = [
    { label: 'Reference', width: 130 },
    { label: 'Employee', width: 170 },
    { label: 'Kind', width: 120 },
    { label: 'Term', width: 185 },
    { label: 'Probation', width: 125 },
    { label: 'Notice', width: 75, align: 'right' },
    { label: 'Status', width: 215 },
    { label: 'Actions', width: 150, srLabel: 'Edit or mark this contract signed' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Contracts running"
          value={activeCount}
          hint={`${contracts.length} on the register${contracts.length - activeCount ? ` · ${contracts.length - activeCount} ended` : ''}`}
          icon={FileSignature}
          tone="neutral"
        />
        <Metric
          label="Ending ≤60 days"
          value={expiringCount}
          hint={expiringCount ? 'Give notice, renew or off-board on time' : 'Nobody is due to leave inside two months'}
          icon={CalendarClock}
          tone={expiringCount ? 'warn' : 'good'}
        />
        <Metric
          label="Probation open"
          value={probationOpen}
          hint={probationLapsed ? `${probationLapsed} closed — confirm or extend` : 'Nothing awaiting a confirmation decision'}
          icon={Hourglass}
          tone={probationLapsed ? 'bad' : probationOpen ? 'warn' : 'good'}
        />
        <Metric
          label="Unsigned"
          value={unsignedCount}
          hint={unsignedCount ? 'Terms nobody has agreed to in writing' : 'Every contract on file carries a signature date'}
          icon={PenOff}
          tone={unsignedCount ? 'bad' : 'good'}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Panel
          title="Contract register"
          subtitle="Employment terms only. Pay rates, hire dates and ID numbers live on the Staff tab and are deliberately not repeated here."
          action={
            <div role="group" aria-label="Filter contracts" className="flex rounded-lg border border-border p-0.5">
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
          }
          className="min-h-0"
        >
          {contracts.length === 0 ? (
            <EmptyState
              icon={FileSignature}
              title="No contracts filed yet"
              description="This register holds what the employment paperwork says: its reference, kind, term dates, probation and notice period — and whether the employee ever signed it. It starts empty because a contract number nobody printed is a liability, not a demo. File the first real contract from the form alongside."
            />
          ) : visible.length === 0 ? (
            <EmptyState
              icon={filter === 'unsigned' ? PenOff : CalendarClock}
              title="Nothing matches this filter"
              description={
                filter === 'unsigned'
                  ? 'Every contract on the register carries a signature date. That is the state you want.'
                  : filter === 'ended'
                    ? 'No contract on file has run past its end date.'
                    : 'Widen the filter to see the rest of the register.'
              }
            />
          ) : (
            <Table columns={columns} caption="Staff contract register" ariaLabel="Contract register">
              {visible.map(({ c, member, band, days, probation, reasons }) => {
                const conflict = hireDateConflict(c, member);
                const pe = probationEndsOn(c);
                return (
                  <tr key={c.id} className={cn(TABLE_ROW, band === 'ended' && 'bg-red-50/70 dark:bg-red-950/30')}>
                    <td className={cn(TABLE_CELL, 'truncate font-semibold tabular-nums text-foreground')} title={c.notes ?? c.ref}>
                      {c.ref}
                    </td>
                    <td className={cn(TABLE_CELL, 'truncate text-foreground')}>
                      {member ? fullName(member) : <span className="italic text-red-700 dark:text-red-300">Not on the roster</span>}
                      {member && <span className="ml-1.5 text-[10.5px] text-muted-foreground">{ROLE_META[member.role]?.label ?? member.role}</span>}
                    </td>
                    <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{kindMeta(c.kind)?.label ?? c.kind}</td>
                    <td className={cn(TABLE_CELL, 'whitespace-nowrap tabular-nums text-muted-foreground')} title={`Starts ${fmtDate(c.startDate)}${c.endDate ? ` · ends ${fmtDate(c.endDate)}` : ' · no end date'}`}>
                      {fmtDate(c.startDate)} → {fmtDate(c.endDate)}
                    </td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={pe ? `Probation ends ${fmtDate(pe)}` : 'No probation period on this contract'}>
                      {c.probationMonths ? `${c.probationMonths} mo · ${probation === 'open' ? 'open' : 'closed'}` : '—'}
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{c.noticePeriodDays} d</td>
                    <td className={TABLE_CELL}>
                      <div className="flex flex-wrap items-center gap-1">
                        {isUnsigned(c) && <StatusChip tone="bad" label="Unsigned" icon={PenOff} />}
                        <StatusChip tone={BAND_META[band].tone} label={BAND_META[band].label} icon={band === 'ended' ? CalendarX : band === 'open-ended' ? ShieldCheck : CalendarClock} />
                        {probation === 'lapsed' && <StatusChip tone="warn" label="Probation over" icon={Hourglass} />}
                        {conflict && (
                          <StatusChip
                            tone="bad"
                            label="Before hire date"
                            icon={AlertTriangle}
                            className="normal-case tracking-normal"
                          />
                        )}
                      </div>
                    </td>
                    <td className={cn(TABLE_CELL, 'whitespace-nowrap')}>
                      <div className="flex items-center gap-1.5">
                        {isUnsigned(c) && (
                          <button
                            type="button"
                            onClick={() => markSigned(c.id)}
                            className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}
                            title="Dated today — edit the contract if the paper was actually signed earlier"
                          >
                            <PenOff className="h-3 w-3" aria-hidden="true" /> Sign
                          </button>
                        )}
                        <button type="button" onClick={() => startEdit(c)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>
                          Edit
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Panel>

        <div className="flex min-h-0 flex-col gap-3">
          <Panel title={editingId ? `Edit — ${form.ref.trim() || 'contract'}` : 'File a contract'} subtitle="Record what the paper says. Blank optional fields stay blank — nothing is invented.">
            <form onSubmit={submit} className="flex flex-col gap-3 p-4">
              <div>
                <Label htmlFor="ctr-staff">Employee</Label>
                <select id="ctr-staff" value={form.staffId} onChange={(e) => set({ staffId: e.target.value })} className={cn(FIELD, 'w-full')} required>
                  <option value="">Choose from the roster…</option>
                  {staff.map((m) => (
                    <option key={m.id} value={m.id}>
                      {fullName(m)} — {ROLE_META[m.role]?.label ?? m.role}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="ctr-ref">Contract reference</Label>
                  <input id="ctr-ref" value={form.ref} onChange={(e) => set({ ref: e.target.value })} placeholder="As printed, e.g. CTR-2026-014" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" required />
                </div>
                <div>
                  <Label htmlFor="ctr-kind">Kind</Label>
                  <select
                    id="ctr-kind"
                    value={form.kind}
                    onChange={(e) => {
                      const kind = e.target.value as ContractKind;
                      set(kindMeta(kind)?.allowsEnd ? { kind } : { kind, endDate: '' });
                    }}
                    className={cn(FIELD, 'w-full')}
                  >
                    {CONTRACT_KINDS.map((k) => (
                      <option key={k.id} value={k.id}>{k.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="ctr-start">Starts on</Label>
                  <input id="ctr-start" type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} required />
                </div>
                <div>
                  <Label htmlFor="ctr-end">
                    Ends on {kindMeta(form.kind)?.needsEnd ? '' : '(optional)'}
                  </Label>
                  <input
                    id="ctr-end"
                    type="date"
                    value={form.endDate}
                    onChange={(e) => set({ endDate: e.target.value })}
                    className={cn(FIELD, 'w-full tabular-nums')}
                    disabled={form.kind === 'permanent'}
                    title={form.kind === 'permanent' ? 'A permanent contract carries no end date — that is what makes it permanent' : 'The lapse date printed on the paper'}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="ctr-probation">Probation (months)</Label>
                  <input id="ctr-probation" inputMode="numeric" value={form.probationMonths} onChange={(e) => set({ probationMonths: e.target.value })} placeholder="0 = none" className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div>
                  <Label htmlFor="ctr-notice">Notice period (days)</Label>
                  <input id="ctr-notice" inputMode="numeric" value={form.noticeDays} onChange={(e) => set({ noticeDays: e.target.value })} placeholder="As printed on the contract" className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
              </div>
              <div>
                <Label htmlFor="ctr-signed">Signed on</Label>
                <input id="ctr-signed" type="date" value={form.signedOn} onChange={(e) => set({ signedOn: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} />
                {!form.signedOn && (
                  <p className="mt-1 flex items-center gap-1.5 text-[11px] text-red-700 dark:text-red-300">
                    <PenOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                    Left blank, this contract files as unsigned and stays in the attention queue.
                  </p>
                )}
              </div>
              <div>
                <Label htmlFor="ctr-notes">Notes <span className="font-normal normal-case">(optional)</span></Label>
                <input id="ctr-notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Renewable once, subject to review…" className={cn(FIELD, 'w-full')} />
              </div>
              <div className="flex gap-2">
                <button type="submit" className={cn(BTN_PRIMARY, 'flex-1 justify-center')}>{editingId ? 'Save changes' : 'File contract'}</button>
                {editingId && (
                  <button type="button" onClick={() => { setEditingId(null); setForm(BLANK_FORM); setFeedback(null); }} className={BTN_GHOST}>Cancel</button>
                )}
              </div>
              <p role="status" aria-live="polite" className="min-h-[16px] text-[11px] leading-relaxed">
                {feedback && (
                  <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
                    {feedback.text}
                  </span>
                )}
              </p>
            </form>
          </Panel>

          <Panel title="Needs attention" subtitle="The four things an owner can act on: signatures, departures, probations, contradictions." className="min-h-0 flex-1">
            {contracts.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
                <ShieldCheck className="h-7 w-7 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <p className="max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
                  This queue fills as contracts file: anything unsigned, ending inside 60 days, past a probation date, or starting before the roster hire date.
                </p>
              </div>
            ) : attention.length === 0 ? (
              <div className="flex items-center gap-3 px-4 py-6">
                <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <p className="text-[12px] text-muted-foreground">Every contract is signed, in date, and its probations are settled.</p>
              </div>
            ) : (
              <Scroll className="max-h-full">
                {attention.map(({ c, member, band, days, reasons }) => {
                  const worst = reasons.some((r) => REASON_META[r].tone === 'bad') ? 'bad' : 'warn';
                  return (
                    <div
                      key={c.id}
                      className="group grid grid-cols-[3px_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-gray-100 px-4 py-2.5 transition-colors last:border-b-0 hover:bg-gray-50 dark:border-border dark:hover:bg-muted/50 motion-reduce:transition-none"
                    >
                      <Rail tone={worst} className="self-stretch" />
                      <div className="min-w-0">
                        <p className="truncate text-[12.5px] font-semibold text-foreground">
                          {member ? fullName(member) : c.staffId}
                          <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{c.ref}</span>
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                          {reasons.map((r) => (
                            <span key={r}>{REASON_META[r].text}</span>
                          ))}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 justify-self-end">
                        {days !== null && (
                          <p
                            className={cn('text-[12px] font-bold tabular-nums', BAND_META[band].tone === 'bad' ? 'text-red-700 dark:text-red-300' : 'text-amber-700 dark:text-amber-300')}
                            title={c.endDate ? `Ends ${fmtDate(c.endDate)}` : undefined}
                          >
                            {daysText(days)}
                          </p>
                        )}
                        {isUnsigned(c) && (
                          <button
                            type="button"
                            onClick={() => markSigned(c.id)}
                            className={cn(BTN_GHOST, 'h-7 px-2 text-[11px] opacity-0 group-focus-within:opacity-100 group-hover:opacity-100')}
                            title="Dated today — edit the contract if the paper was actually signed earlier"
                          >
                            Sign
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => startEdit(c)}
                          className={cn(BTN_GHOST, 'h-7 px-2 text-[11px] opacity-0 group-focus-within:opacity-100 group-hover:opacity-100')}
                        >
                          Open
                        </button>
                      </div>
                    </div>
                  );
                })}
              </Scroll>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
