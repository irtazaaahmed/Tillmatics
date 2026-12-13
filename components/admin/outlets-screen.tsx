'use client';
import { Input } from '@/components/ui/input';

/**
 * Admin → Outlets — the venue register.
 *
 * This is a CONFIGURATION and STATUTORY register, not a reporting screen. The app
 * runs a single till and no order record carries an outlet field (see the header of
 * lib/outlet-store.ts), so per-outlet sales, order counts, revenue share, average
 * ticket or stock are not shown here: they are not recorded anywhere, and printing
 * them would be fabrication. What is real: the rows the owner enters, the status
 * lifecycle the store enforces, the trading length derived from the opening date on
 * file, and the paperwork that NAMES the outlet — exact text matches against licence
 * holders (lib/licence-store.ts) and HACCP point locations (lib/haccp-store.ts),
 * labelled as text matches, not foreign keys.
 *
 * The store seeds empty. The intake form leads; an empty register is stated, not
 * papered over with zeros.
 */

import { useMemo, useState } from 'react';
import { CalendarCheck2,
  CalendarX2,
  ClipboardList,
  FileText,
  MapPin,
  Phone,
  Plus,
  ShieldAlert,
  Store,
  PencilLine,
  XCircle } from 'lucide-react';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  BTN_GHOST,
  BTN_PRIMARY,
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
  beginTrading,
  closeOutlet,
  createOutlet,
  localTodayIso,
  outletRecords,
  outletStats,
  removeOutlet,
  tradingLength,
  updateOutlet,
  useOutlets,
  type Outlet,
  type OutletStatus,
} from '@/lib/outlet-store';
import { useLicences } from '@/lib/licence-store';
import { useHaccp } from '@/lib/haccp-store';
import { actorName } from '@/lib/session-store';
import { cn } from '@/lib/utils';

const STATUS_META: Record<OutletStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle'; icon: typeof Store }> = {
  planned: { label: 'Planned', tone: 'idle', icon: CalendarCheck2 },
  trading: { label: 'Trading', tone: 'good', icon: Store },
  closed: { label: 'Closed', tone: 'bad', icon: XCircle },
};

const FILTERS = [
  { id: 'all', label: 'All', match: (_: OutletStatus) => true },
  { id: 'planned', label: 'Planned', match: (s: OutletStatus) => s === 'planned' },
  { id: 'trading', label: 'Trading', match: (s: OutletStatus) => s === 'trading' },
  { id: 'closed', label: 'Closed', match: (s: OutletStatus) => s === 'closed' },
] as const;

const fmtDate = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

type Feedback = { kind: 'ok' | 'bad'; text: string } | null;

const BLANK_FORM = { name: '', address: '', phone: '', openedOn: '', notes: '' };
type FormValues = typeof BLANK_FORM;

export default function OutletsScreen() {
  const { outlets } = useOutlets();
  const docs = useLicences();
  const { points } = useHaccp();
  const today = localTodayIso();

  const [filterId, setFilterId] = useState<(typeof FILTERS)[number]['id']>('all');
  const [form, setForm] = useState<FormValues>(BLANK_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [closing, setClosing] = useState<{ id: string; date: string } | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const stats = useMemo(() => outletStats(outlets), [outlets]);
  const editing = editingId ? outlets.find((o) => o.id === editingId) ?? null : null;

  /** Name-based cross-links, computed per row from records that exist. */
  const matchesFor = (o: Outlet) => outletRecords(o, docs, points);

  const visible = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filterId)!;
    return outlets.filter((o) => f.match(o.status));
  }, [outlets, filterId]);

  const plannedQueue = outlets.filter((o) => o.status === 'planned');
  const tradingQueue = outlets.filter((o) => o.status === 'trading');

  function setField<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function startEdit(o: Outlet) {
    setEditingId(o.id);
    setForm({ name: o.name, address: o.address, phone: o.phone, openedOn: o.openedOn ?? '', notes: o.notes });
    setFeedback({ kind: 'ok', text: `Editing ${o.name}. A closed outlet's record is history and refuses edits; a trading one keeps its opening date.` });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const actor = actorName();
    if (editingId) {
      const out = updateOutlet(editingId, form, actor);
      if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
      setFeedback({ kind: 'ok', text: `${form.name.trim()} saved.` });
    } else {
      const out = createOutlet(form, actor);
      if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
      setFeedback({
        kind: 'ok',
        text: `${out.outlet.name} added as planned. A record cannot declare itself trading before an opening date is on file.`,
      });
    }
    setForm(BLANK_FORM);
    setEditingId(null);
  }

  function act(run: () => { ok: boolean; error?: string }, done: string) {
    const out = run();
    setFeedback(out.ok ? { kind: 'ok', text: done } : { kind: 'bad', text: out.error ?? 'That action was refused.' });
    setClosing(null);
  }

  const columns: TableColumn[] = [
    { label: 'Outlet', width: 220 },
    { label: 'Status', width: 130 },
    { label: 'Opened', width: 110 },
    { label: 'Trading length', width: 120 },
    { label: 'Contact', width: 150 },
    { label: 'Paperwork naming it', width: 190, srLabel: 'Licences and HACCP points whose free text names this outlet exactly' },
    { label: 'Details', width: 96, align: 'right' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {outlets.length > 0 && (
        <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="On the register" value={stats.total} hint="Every venue the business has recorded" icon={Store} />
          <Metric label="Trading" value={stats.trading} hint="Switched on with an opening date on file" icon={CalendarCheck2} tone={stats.trading ? 'good' : 'neutral'} />
          <Metric label="Planned" value={stats.planned} hint="Awaiting an opening date before they can trade" icon={ClipboardList} tone={stats.planned ? 'warn' : 'good'} />
          <Metric label="Closed" value={stats.closed} hint="Terminal records — dates and closer kept" icon={XCircle} tone={stats.closed ? 'neutral' : 'good'} />
        </div>
      )}

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-foreground">Configuration register — no per-outlet figures.</strong>{' '}
          This app runs a single till and no order record carries an outlet field, so sales, order counts or stock per outlet are not
          shown here: they are not recorded anywhere and any figure would be invented. What this register does hold — statuses, opening
          dates, and paperwork that <em>names</em> the outlet — is real and listed below.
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
              {outlets.length} outlet{outlets.length === 1 ? '' : 's'} on the register
            </p>
          </Toolbar>

          <Panel
            title="Outlet register"
            subtitle="One row per venue. Statuses move one way — planned → trading → closed — and a closed record is history."
            className="min-h-0 flex-1"
            bodyClassName="flex flex-col"
          >
            <Table columns={columns} caption="Outlet register — configuration only, no per-outlet transactions exist" ariaLabel="Outlet register" empty={visible.length === 0}>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={columns.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={outlets.length ? 'No outlets match this filter' : 'The register is empty — nothing is pre-filled'} />
                  </td>
                </tr>
              )}
              {visible.map((o) => {
                  const m = STATUS_META[o.status];
                  const matches = matchesFor(o);
                  const length = tradingLength(o);
                  const lifecycle =
                    o.status === 'closed'
                      ? `Traded ${fmtDate(o.openedOn)} → ${fmtDate(o.closedOn)} · closed by ${o.closedBy ?? '—'}`
                      : o.openedOn
                        ? `Opening date ${fmtDate(o.openedOn)} · trading length measured to today`
                        : 'No opening date on file yet';
                  return (
                    <tr key={o.id} className={TABLE_ROW}>
                      <td className={TABLE_CELL}>
                        <p className="truncate font-semibold text-foreground">{o.name}</p>
                        <p className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] text-muted-foreground" title={o.address}>
                          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" /> {o.address}
                        </p>
                      </td>
                      <td className={TABLE_CELL}>
                        <span title={`${lifecycle} · last edited ${new Date(o.updatedAt).toLocaleString()} by ${o.updatedBy}`}>
                          <StatusChip tone={m.tone} label={m.label} icon={m.icon} />
                        </span>
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>{fmtDate(o.openedOn)}</td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>
                        {o.status === 'closed' && o.openedOn && o.closedOn
                          ? `closed after ${length ?? '—'}`
                          : length ?? (o.status === 'planned' ? 'not open yet' : '—')}
                      </td>
                      <td className={TABLE_CELL}>
                        {o.phone ? (
                          <span className="flex items-center gap-1 truncate tabular-nums text-muted-foreground">
                            <Phone className="h-3 w-3 shrink-0" aria-hidden="true" /> {o.phone}
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">no phone on file</span>
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        {matches.docs.length + matches.points.length === 0 ? (
                          <span className="text-[11px] text-muted-foreground">nothing names it</span>
                        ) : (
                          <span
                            className="text-[11px] text-muted-foreground"
                            title={[
                              ...matches.docs.map((d) => `Licence: ${d.name}`),
                              ...matches.points.map((p) => `Control point: ${p.name} (${p.location})`),
                            ].join('\n')}
                          >
                            <FileText className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden="true" />
                            {matches.docs.length} licence{matches.docs.length === 1 ? '' : 's'} ·{' '}
                            {matches.points.length} control point{matches.points.length === 1 ? '' : 's'}
                          </span>
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right')}>
                        {o.status === 'closed' ? (
                          <span className="text-[10.5px] text-muted-foreground">sealed</span>
                        ) : (
                          <button type="button" onClick={() => startEdit(o)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>
                            <PencilLine className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </Table>

            {/* The panel's CTA survives as a line under the table, so the header stays visible. */}
            {visible.length === 0 && (
              <div className="flex shrink-0 justify-center px-4 pb-4">
                <button type="button" className={BTN_PRIMARY} onClick={() => document.getElementById('outlet-name')?.focus()}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add the first outlet
                </button>
              </div>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel
            title={editing ? `Correct ${editing.name}` : 'Add an outlet'}
            subtitle={editing
              ? (editing.status === 'trading' ? 'Trading venues keep their opening date — that date is what every "trading since" statement rests on.' : 'Details may be corrected while the record is live.')
              : 'The venue as paperwork and staff name it. It enters as planned; trading needs the date on file.'}
          >
            <form onSubmit={submit} className="flex flex-col gap-3 p-4">
              <div>
                <label htmlFor="outlet-name" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Name
                </label>
                <input
                  id="outlet-name"
                  value={form.name}
                  onChange={(e) => setField('name', e.target.value)}
                  autoComplete="off"
                  placeholder="e.g. Gulberg"
                  className={cn(FIELD, 'w-full')}
                />
              </div>
              <div>
                <label htmlFor="outlet-address" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Address
                </label>
                <input
                  id="outlet-address"
                  value={form.address}
                  onChange={(e) => setField('address', e.target.value)}
                  autoComplete="off"
                  placeholder="Street, area, city"
                  className={cn(FIELD, 'w-full')}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="outlet-phone" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Phone <span className="font-normal normal-case">(optional)</span>
                  </label>
                  <input
                    id="outlet-phone"
                    value={form.phone}
                    onChange={(e) => setField('phone', e.target.value)}
                    inputMode="tel"
                    autoComplete="off"
                    placeholder="+92…"
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
                <div>
                  <label htmlFor="outlet-opened" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Opened on
                  </label>
                  <Input
                    id="outlet-opened"
                    type="date"
                    value={form.openedOn}
                    max={today}
                    onChange={(e) => setField('openedOn', e.target.value)}
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="outlet-notes" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Notes <span className="font-normal normal-case">(optional)</span>
                </label>
                <textarea
                  id="outlet-notes"
                  value={form.notes}
                  onChange={(e) => setField('notes', e.target.value)}
                  rows={2}
                  placeholder="Licence files kept here, landlord terms, anything the register should carry."
                  className={cn(FIELD, 'h-auto w-full resize-y py-2 leading-relaxed')}
                />
              </div>
              <div className="flex gap-2">
                <button type="submit" className={cn(BTN_PRIMARY, 'flex-1 justify-center')}>
                  {editing ? 'Save corrections' : <><Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add outlet</>}
                </button>
                {editing && (
                  <button
                    type="button"
                    onClick={() => { setEditingId(null); setForm(BLANK_FORM); setFeedback(null); }}
                    className={BTN_GHOST}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </Panel>

          <Panel
            title="Awaiting first trading day"
            subtitle="Trading is reached only with an opening date on file, and the date cannot be in the future."
          >
            {plannedQueue.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No planned outlets. New records land here until they open.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {plannedQueue.map((o) => (
                  <div key={o.id} className="rounded-lg border border-border bg-background/60 p-3">
                    <p className="truncate text-[12px] font-semibold text-foreground">{o.name}</p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={o.address}>{o.address}</p>
                    <div className="mt-2 flex items-center gap-2">
                      {o.openedOn ? (
                        <button
                          type="button"
                          onClick={() => act(() => beginTrading(o.id, actorName()), `${o.name} is now trading from ${fmtDate(o.openedOn)}.`)}
                          className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}
                        >
                          <CalendarCheck2 className="h-3.5 w-3.5" aria-hidden="true" /> Start trading
                        </button>
                      ) : (
                        <button type="button" onClick={() => startEdit(o)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>
                          Set opening date
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => act(() => removeOutlet(o.id, actorName()), `${o.name} removed — a never-traded plan leaves no history.`)}
                        className={cn(BTN_GHOST, 'ml-auto h-7 px-2 text-[11px]')}
                        title="Only a planned outlet that never traded can be deleted"
                      >
                        <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /> Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="Trading · can be closed"
            subtitle="Closing is terminal: the last trading day and who closed it stay on the record, and a re-opened venue is a new one."
          >
            {tradingQueue.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                Nothing is trading. Venues appear here once their first day is switched on.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {tradingQueue.map((o) => (
                  <div key={o.id} className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-semibold text-foreground">{o.name}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {o.openedOn ? `opened ${fmtDate(o.openedOn)} · ${tradingLength(o) ?? ''}` : 'no opening date on file'}
                        </p>
                      </div>
                      {closing?.id === o.id && <StatusChip tone="warn" label="Closing" icon={CalendarX2} />}
                    </div>
                    {closing?.id === o.id ? (
                      <form
                        className="mt-2 flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          act(
                            () => closeOutlet(o.id, closing.date, actorName()),
                            `${o.name} closed as of ${fmtDate(closing.date)}. The record is now sealed.`,
                          );
                        }}
                      >
                        <label className="sr-only" htmlFor={`outlet-close-${o.id}`}>Last trading day for {o.name}</label>
                        <Input
                          id={`outlet-close-${o.id}`}
                          type="date"
                          value={closing.date}
                          max={today}
                          min={o.openedOn ?? undefined}
                          onChange={(e) => setClosing({ id: o.id, date: e.target.value })}
                          className={cn(FIELD, 'min-w-0 flex-1 tabular-nums')}
                        />
                        <button type="submit" disabled={!closing.date} className={BTN_PRIMARY}>Confirm</button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setClosing({ id: o.id, date: today })}
                        className={cn(BTN_GHOST, 'mt-2 h-7 w-full justify-center px-2 text-[11px]')}
                      >
                        <CalendarX2 className="h-3.5 w-3.5" aria-hidden="true" /> Close this outlet…
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <p className="px-1 pb-1 text-[10.5px] leading-relaxed text-muted-foreground">
            The paperwork column joins on the NAME, exactly: a licence whose holder field reads &quot;&outlets[0]?.name ?? &apos;this outlet&apos;&quot;
            counts, &quot;…-3&quot; does not. It is a text match to check by eye, not a foreign key.
          </p>
        </Scroll>
      </div>

      <p role="status" aria-live="polite" className="min-h-[16px] shrink-0 text-[11px] leading-relaxed">
        {feedback && (
          <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
            {feedback.text}
          </span>
        )}
      </p>
    </div>
  );
}
