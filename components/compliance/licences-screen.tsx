'use client';
import { Input } from '@/components/ui/input';

import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, FileText, ShieldCheck } from 'lucide-react';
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
  addDoc,
  daysRemaining,
  DOC_KINDS,
  docState,
  kindLabel,
  renewDoc,
  renewalWindowStart,
  setDocStatus,
  updateDoc,
  useLicences,
  type DocInput,
  type DocKind,
  type DocState,
  type StatutoryDoc,
} from '@/lib/licence-store';
import { formatMoney } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

/** Word + tone + sort rank per band. One table so a label and its colour can never disagree. */
const STATE_META: Record<DocState, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle'; rank: number }> = {
  expired: { label: 'Expired', tone: 'bad', rank: 0 },
  due: { label: 'Due ≤7 days', tone: 'bad', rank: 1 },
  soon: { label: 'Due ≤30 days', tone: 'warn', rank: 2 },
  valid: { label: 'Valid', tone: 'good', rank: 3 },
  'no-expiry': { label: 'No expiry', tone: 'idle', rank: 4 },
  withdrawn: { label: 'Withdrawn', tone: 'idle', rank: 5 },
};

const fmtDate = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const money = (n: number | null) => (n === null ? '—' : formatMoney(n));

function daysText(days: number | null): string {
  if (days === null) return 'no expiry';
  if (days < 0) return `${-days}d overdue`;
  if (days === 0) return 'expires today';
  return `${days}d left`;
}

interface FormShape {
  name: string;
  kind: DocKind;
  authority: string;
  referenceNo: string;
  holder: string;
  issuedOn: string;
  expiresOn: string;
  renewalCost: string;
  renewalLeadDays: string;
  notes: string;
}

const BLANK_FORM: FormShape = {
  name: '',
  kind: 'food-license',
  authority: '',
  referenceNo: '',
  holder: '',
  issuedOn: '',
  expiresOn: '',
  renewalCost: '',
  renewalLeadDays: '30',
  notes: '',
};

function toInput(form: FormShape): DocInput {
  const cost = form.renewalCost.trim();
  return {
    name: form.name,
    kind: form.kind,
    authority: form.authority,
    referenceNo: form.referenceNo.trim() || null,
    holder: form.holder,
    issuedOn: form.issuedOn || null,
    expiresOn: form.expiresOn || null,
    renewalCost: cost ? Number.parseFloat(cost.replace(',', '.')) : null,
    renewalLeadDays: Number.parseInt(form.renewalLeadDays, 10),
    status: 'active',
    notes: form.notes || null,
  };
}

function fromDoc(doc: StatutoryDoc): FormShape {
  return {
    name: doc.name,
    kind: doc.kind,
    authority: doc.authority,
    referenceNo: doc.referenceNo ?? '',
    holder: doc.holder,
    issuedOn: doc.issuedOn ?? '',
    expiresOn: doc.expiresOn ?? '',
    renewalCost: doc.renewalCost === null ? '' : String(doc.renewalCost),
    renewalLeadDays: String(doc.renewalLeadDays),
    notes: doc.notes ?? '',
  };
}

const Label = ({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) => (
  <label htmlFor={htmlFor} className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
    {children}
  </label>
);

export default function LicencesScreen() {
  const docs = useLicences();
  const [now, setNow] = useState(() => new Date());
  const [form, setForm] = useState<FormShape>(BLANK_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showRenewalDetails, setShowRenewalDetails] = useState(false);
  const [renewingId, setRenewingId] = useState<string | null>(null);
  const [renew, setRenew] = useState({ expiresOn: '', cost: '' });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  const touch = () => setNow(new Date());
  const set = (patch: Partial<FormShape>) => setForm((f) => ({ ...f, ...patch }));

  const rows = useMemo(
    () =>
      docs
        .map((doc) => ({ doc, state: docState(doc, now), days: daysRemaining(doc, now) }))
        .sort((a, b) =>
          STATE_META[a.state].rank - STATE_META[b.state].rank ||
          (a.days ?? Number.MAX_SAFE_INTEGER) - (b.days ?? Number.MAX_SAFE_INTEGER),
        ),
    [docs, now],
  );

  const attention = rows.filter((r) => r.state === 'expired' || r.state === 'due' || r.state === 'soon');
  const expiredCount = rows.filter((r) => r.state === 'expired').length;
  const due30Count = rows.filter((r) => r.state === 'due' || r.state === 'soon').length;
  const next = rows.filter((r) => r.days !== null && r.days >= 0 && r.state !== 'withdrawn')[0];
  const renewing = rows.find((r) => r.doc.id === renewingId) ?? null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = toInput(form);
    const result = editingId ? updateDoc(editingId, input) : addDoc(input);
    if (!result.ok) {
      setFeedback({ kind: 'bad', text: result.errors.join(' ') });
      return;
    }
    setFeedback({
      kind: 'ok',
      text: editingId ? `${input.name.trim()} updated.` : `${input.name.trim()} added to the register.`,
    });
    setForm(BLANK_FORM);
    setEditingId(null);
    setShowRenewalDetails(false);
    touch();
  }

  function submitRenew(e: React.FormEvent) {
    e.preventDefault();
    if (!renewing) return;
    const cost = renew.cost.trim() ? Number.parseInt(renew.cost.replace(/[^0-9-]/g, ''), 10) : null;
    if (renewDoc(renewing.doc.id, renew.expiresOn, Number.isFinite(cost) ? cost : null)) {
      setFeedback({ kind: 'ok', text: `${renewing.doc.name} renewed — valid until ${fmtDate(renew.expiresOn)}.` });
      setRenewingId(null);
      setRenew({ expiresOn: '', cost: '' });
      touch();
    } else {
      setFeedback({ kind: 'bad', text: 'Enter the new expiry date printed on the renewed document.' });
    }
  }

  function startRenewal(r: (typeof rows)[number]) {
    setRenewingId(r.doc.id);
    setRenew({ expiresOn: '', cost: '' });
    setFeedback(null);
  }

  const columns: TableColumn[] = [
    { label: 'Document', width: 210 },
    { label: 'Authority', width: 160 },
    { label: 'Reference', width: 130 },
    { label: 'Holder', width: 130 },
    { label: 'Expires', width: 110 },
    { label: 'Days left', width: 100, align: 'right' },
    { label: 'Renewal cost', width: 110, align: 'right' },
    { label: 'Actions', width: 130, srLabel: 'Renew or edit this document' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Documents on file" value={docs.length} hint={`${rows.filter((r) => r.state === 'withdrawn').length} withdrawn`} icon={FileText} tone="neutral" />
        <Metric label="Expired" value={expiredCount} hint={expiredCount ? 'Expired licence — closure risk' : 'Nothing on the register has lapsed'} icon={AlertTriangle} tone={expiredCount ? 'bad' : 'good'} />
        <Metric label="Due within 30 days" value={due30Count} hint={due30Count ? 'Start these renewals now' : 'Nothing else due this month'} icon={CalendarClock} tone={due30Count ? 'warn' : 'good'} />
        <Metric
          label="Next expiry"
          value={next ? fmtDate(next.doc.expiresOn) : '—'}
          hint={next ? `${daysText(next.days)} · ${next.doc.name}` : 'No dated document on the register'}
          icon={ShieldCheck}
          tone="neutral"
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Panel title="Renew in this order" subtitle="Most urgent first. An expired licence outranks everything on this list." className="shrink-0">
            {docs.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="The register is empty"
                description="Add each licence, certificate and permit the group is required to hold, with the expiry date printed on it. Nothing is invented here — an empty register is honest, a seeded one is a liability."
              />
            ) : attention.length === 0 ? (
              <div className="flex items-center gap-3 px-4 py-6">
                <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <p className="text-[12px] text-muted-foreground">Nothing expired and nothing due in the next 30 days.</p>
              </div>
            ) : (
              <Scroll className="max-h-[280px]">
                {attention.map(({ doc, state, days }) => (
                  <div key={doc.id} className="group grid grid-cols-[3px_minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b border-gray-100 px-4 py-2.5 transition-colors last:border-b-0 hover:bg-gray-50 dark:border-border dark:hover:bg-muted/50 motion-reduce:transition-none">
                    <Rail tone={STATE_META[state].tone} className="self-stretch" />
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-semibold text-foreground">{doc.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                        <span>{kindLabel(doc.kind)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{doc.authority}</span>
                        {renewalWindowStart(doc, now) && (
                          <span aria-hidden="true">· <span className="tabular-nums">renew from {fmtDate(renewalWindowStart(doc, now))}</span></span>
                        )}
                      </p>
                    </div>
                    <StatusChip tone={STATE_META[state].tone} label={STATE_META[state].label} className="justify-self-end" />
                    <div className="flex items-center gap-3 justify-self-end">
                      <p className={cn('text-[13px] font-bold tabular-nums', state === 'expired' || state === 'due' ? 'text-red-700 dark:text-red-300' : 'text-amber-700 dark:text-amber-300')} title={doc.expiresOn ? `Expires ${fmtDate(doc.expiresOn)}` : undefined}>
                        {daysText(days)}
                      </p>
                      <button type="button" onClick={() => startRenewal({ doc, state, days })} className={cn(BTN_GHOST, 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100')}>
                        Renew
                      </button>
                    </div>
                  </div>
                ))}
              </Scroll>
            )}
          </Panel>

          <Panel title="Full register" subtitle="Every document on file, urgent first. Expired rows read red and say so in words." className="min-h-0 flex-1">
            <Table columns={columns} caption="Statutory documents register" ariaLabel="Licences register">
              {rows.map(({ doc, state, days }) => (
                <tr key={doc.id} className={cn(TABLE_ROW, state === 'expired' && 'bg-red-50/70 dark:bg-red-950/30')}>
                  <td className={cn(TABLE_CELL, 'truncate font-medium text-foreground')} title={`${kindLabel(doc.kind)}${doc.status === 'pending-renewal' ? ' · renewal in progress' : ''}`}>
                    {doc.name}
                  </td>
                  <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{doc.authority}</td>
                  <td className={cn(TABLE_CELL, 'truncate tabular-nums text-muted-foreground')}>{doc.referenceNo ?? '—'}</td>
                  <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{doc.holder || '—'}</td>
                  <td className={cn(TABLE_CELL, 'tabular-nums')} title={doc.expiresOn ? `Expires at midnight starting ${new Date(`${doc.expiresOn}T00:00:00`).toLocaleString()}` : 'No expiry date'}>
                    {fmtDate(doc.expiresOn)}
                  </td>
                  <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums', state === 'expired' || state === 'due' ? 'text-red-700 dark:text-red-300' : 'text-foreground')}>
                    {state === 'withdrawn' ? '—' : daysText(days)}
                  </td>
                  <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{money(doc.renewalCost)}</td>
                  <td className={cn(TABLE_CELL, 'whitespace-nowrap')}>
                    <div className="flex items-center gap-1.5">
                      {doc.expiresOn && state !== 'withdrawn' && (
                        <button type="button" onClick={() => startRenewal({ doc, state, days })} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>Renew</button>
                      )}
                      <button type="button" onClick={() => { setEditingId(doc.id); setForm(fromDoc(doc)); setFeedback(null); }} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>Edit</button>
                      {state !== 'withdrawn' ? (
                        <button type="button" onClick={() => { setDocStatus(doc.id, 'withdrawn'); touch(); }} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} title="Keep the record, drop it from the board">Withdraw</button>
                      ) : (
                        <button type="button" onClick={() => { setDocStatus(doc.id, 'active'); touch(); }} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>Restore</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          </Panel>
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          {renewing && (
            <Panel title={`Renew — ${renewing.doc.name}`} subtitle="Enter what the renewed paper actually says.">
              <form onSubmit={submitRenew} className="flex flex-col gap-3 p-4">
                <div>
                  <Label htmlFor="lic-renew-expiry">New expiry date</Label>
                  <Input id="lic-renew-expiry" type="date" value={renew.expiresOn} onChange={(e) => setRenew((r) => ({ ...r, expiresOn: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} required />
                </div>
                <div>
                  <Label htmlFor="lic-renew-cost">Cost paid (Rs) <span className="font-normal normal-case">(optional)</span></Label>
                  <input id="lic-renew-cost" inputMode="numeric" value={renew.cost} onChange={(e) => setRenew((r) => ({ ...r, cost: e.target.value }))} placeholder="e.g. 12000" className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div className="flex gap-2">
                  <button type="submit" className={cn(BTN_PRIMARY, 'flex-1 justify-center')}>Confirm renewal</button>
                  <button type="button" onClick={() => setRenewingId(null)} className={BTN_GHOST}>Cancel</button>
                </div>
              </form>
            </Panel>
          )}

          <Panel title={editingId ? `Edit — ${form.name.trim() || 'document'}` : 'Add document'} subtitle="Identity first. The register only holds what the paper says.">
            <form onSubmit={submit} className="flex flex-col gap-3 p-4">
              <div>
                <Label htmlFor="lic-name">Document name</Label>
                <input id="lic-name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Food licence — main outlet" className={cn(FIELD, 'w-full')} autoComplete="off" />
              </div>
              <div>
                <Label htmlFor="lic-kind">Type</Label>
                <select id="lic-kind" value={form.kind} onChange={(e) => { const kind = e.target.value as DocKind; set({ kind, renewalLeadDays: String(DOC_KINDS.find((k) => k.id === kind)?.defaultLeadDays ?? 30) }); }} className={cn(FIELD, 'w-full')}>
                  {DOC_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>{k.label}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="lic-authority">Issuing authority</Label>
                  <input id="lic-authority" value={form.authority} onChange={(e) => set({ authority: e.target.value })} placeholder="e.g. Punjab Food Authority" className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="lic-ref">Reference no.</Label>
                  <input id="lic-ref" value={form.referenceNo} onChange={(e) => set({ referenceNo: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
                </div>
              </div>
              <div>
                <Label htmlFor="lic-holder">Holder (outlet or person)</Label>
                <input id="lic-holder" value={form.holder} onChange={(e) => set({ holder: e.target.value })} className={cn(FIELD, 'w-full')} autoComplete="off" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="lic-issued">Issued on</Label>
                  <Input id="lic-issued" type="date" value={form.issuedOn} onChange={(e) => set({ issuedOn: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div>
                  <Label htmlFor="lic-expires">Expires on</Label>
                  <Input id="lic-expires" type="date" value={form.expiresOn} onChange={(e) => set({ expiresOn: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
              </div>

              <button type="button" onClick={() => setShowRenewalDetails((v) => !v)} aria-expanded={showRenewalDetails} aria-controls="lic-renewal-fields" className={cn(BTN_GHOST, 'justify-center text-[11px]')}>
                {showRenewalDetails ? 'Hide renewal details' : 'Renewal cost & lead time (optional)'}
              </button>
              {showRenewalDetails && (
                <div id="lic-renewal-fields" className="flex flex-col gap-3 rounded-lg border border-border p-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="lic-cost">Renewal cost (Rs)</Label>
                      <input id="lic-cost" inputMode="numeric" value={form.renewalCost} onChange={(e) => set({ renewalCost: e.target.value })} placeholder="blank = unknown" className={cn(FIELD, 'w-full tabular-nums')} />
                    </div>
                    <div>
                      <Label htmlFor="lic-lead">Start renewal (days early)</Label>
                      <input id="lic-lead" inputMode="numeric" value={form.renewalLeadDays} onChange={(e) => set({ renewalLeadDays: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="lic-notes">Notes <span className="font-normal normal-case">(optional)</span></Label>
                    <input id="lic-notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Renewal needs NOC from…" className={cn(FIELD, 'w-full')} />
                  </div>
                </div>
              )}

              <div className="flex gap-2">
                <button type="submit" className={cn(BTN_PRIMARY, 'flex-1 justify-center')}>{editingId ? 'Save changes' : 'Add to register'}</button>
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
        </div>
      </div>
    </div>
  );
}
