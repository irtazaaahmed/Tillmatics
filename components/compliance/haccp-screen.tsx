'use client';

import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, ClipboardList, ShieldCheck, Thermometer } from 'lucide-react';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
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
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  inBandLabel,
  isDeviation,
  isOverdue,
  latestByPoint,
  logReading,
  setCorrectiveAction,
  useHaccp,
  withinWindow,
  type CcpPoint,
  type TempReading,
} from '@/lib/haccp-store';
import { useSession } from '@/lib/session-store';
import { cn } from '@/lib/utils';

const WINDOWS = [
  { id: '24h', label: '24 hours', hours: 24 },
  { id: '7d', label: '7 days', hours: 24 * 7 },
  { id: '30d', label: '30 days', hours: 24 * 30 },
] as const;

function timeAgo(ts: number, now: number): string {
  const mins = Math.max(0, Math.round((now - ts) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

const temp = (c: number) => `${c > 0 && c < 10 ? c.toFixed(1) : Math.round(c)}°C`;

/** One row per control point: the band it must hold, and what it is actually holding. */
function PointRow({
  point,
  latest,
  now,
  onLog,
}: {
  point: CcpPoint;
  latest: TempReading | undefined;
  now: number;
  onLog: (pointId: string) => void;
}) {
  const overdue = isOverdue(point, latest, now);
  const deviation = latest ? isDeviation(point, latest.tempC) : false;
  const tone = !point.active ? 'idle' : deviation ? 'bad' : overdue ? 'warn' : 'good';
  const label = !point.active ? 'Retired' : deviation ? 'Deviation' : overdue ? 'Check due' : 'In band';

  return (
    <div className="group grid grid-cols-[3px_minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b border-gray-100 px-4 py-2.5 transition-colors last:border-b-0 hover:bg-gray-50 dark:border-border dark:hover:bg-muted/50 motion-reduce:transition-none">
      <Rail tone={tone} className="self-stretch" />
      <div className="min-w-0">
        <p className="truncate text-[12.5px] font-semibold text-foreground">{point.name}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
          <span>{point.location}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">hold {inBandLabel(point)}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">every {point.checkEveryHours}h</span>
        </p>
      </div>
      <StatusChip tone={tone} label={label} className="justify-self-end" />
      <div className="flex items-center gap-3 justify-self-end">
        {latest ? (
          <div className="text-right">
            <p
              className={cn(
                'text-[15px] font-bold tabular-nums leading-none',
                deviation ? 'text-red-700 dark:text-red-300' : 'text-foreground',
              )}
            >
              {temp(latest.tempC)}
            </p>
            <p className="mt-1 text-[10.5px] text-muted-foreground" title={new Date(latest.loggedAt).toLocaleString()}>
              {timeAgo(latest.loggedAt, now)}
            </p>
          </div>
        ) : (
          <p className="text-[11px] italic text-muted-foreground">never logged</p>
        )}
        <button type="button" onClick={() => onLog(point.id)} className={cn(BTN_GHOST, 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100')}>
          Log
        </button>
      </div>
    </div>
  );
}

export default function HaccpScreen() {
  const { points, readings } = useHaccp();
  const session = useSession();
  const [now, setNow] = useState(() => Date.now());
  const [windowId, setWindowId] = useState<(typeof WINDOWS)[number]['id']>('24h');
  const [pointFilter, setPointFilter] = useState<string>('all');
  const [form, setForm] = useState({ pointId: '', value: '', note: '' });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad' | 'warn'; text: string } | null>(null);

  // Refreshed on every write so "check due" ages correctly without a timer.
  const touch = () => setNow(Date.now());

  const active = points.filter((p) => p.active);
  const latest = useMemo(() => latestByPoint(readings), [readings]);

  const windowHours = WINDOWS.find((w) => w.id === windowId)!.hours;
  const windowReadings = useMemo(() => withinWindow(readings, windowHours, now), [readings, windowHours, now]);

  const openDeviations = useMemo(
    () => readings.filter((r) => r.deviation && !r.correctiveAction),
    [readings],
  );
  const inWindowDeviations = windowReadings.filter((r) => r.deviation);
  const compliancePct = windowReadings.length
    ? Math.round(((windowReadings.length - inWindowDeviations.length) / windowReadings.length) * 100)
    : null;
  const overdueCount = active.filter((p) => isOverdue(p, latest.get(p.id), now)).length;

  const trail = useMemo(
    () => (pointFilter === 'all' ? windowReadings : windowReadings.filter((r) => r.pointId === pointFilter)),
    [windowReadings, pointFilter],
  );
  const pointName = (id: string) => points.find((p) => p.id === id)?.name ?? id;

  function submitReading(e: React.FormEvent) {
    e.preventDefault();
    const pointId = form.pointId || active[0]?.id;
    const value = Number.parseFloat(form.value.replace(',', '.'));
    if (!pointId) return setFeedback({ kind: 'bad', text: 'Add a control point first.' });
    if (!Number.isFinite(value)) return setFeedback({ kind: 'bad', text: 'Enter the temperature the probe shows.' });

    const result = logReading({ pointId, tempC: value, byStaffId: session?.staffId ?? 'system', note: form.note.trim() || undefined });
    if (!result.ok) return setFeedback({ kind: 'bad', text: result.error ?? 'Could not log that reading.' });

    touch();
    if (result.deviation) {
      setFeedback({ kind: 'warn', text: `${pointName(pointId)} recorded at ${temp(value)} — outside its band. Record a corrective action below.` });
    } else {
      setFeedback({ kind: 'ok', text: `${pointName(pointId)} logged at ${temp(value)}, within band.` });
    }
    setForm({ pointId: '', value: '', note: '' });
  }

  const trailColumns: TableColumn[] = [
    { label: 'Logged', width: 132 },
    { label: 'Control point', width: 210 },
    { label: 'Reading', width: 96, align: 'right' },
    { label: 'Band', width: 132 },
    { label: 'Status', width: 150 },
    { label: 'By', width: 150 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Compliance"
          value={compliancePct === null ? '—' : `${compliancePct}%`}
          hint={compliancePct === null ? 'No readings in this window yet' : `${windowReadings.length} readings in the last ${windowHours / 24 >= 1 ? `${Math.round(windowHours / 24)}d` : `${windowHours}h`}`}
          icon={ShieldCheck}
          tone={compliancePct === null ? 'neutral' : compliancePct >= 95 ? 'good' : compliancePct >= 85 ? 'warn' : 'bad'}
        />
        <Metric
          label="Open non-conformances"
          value={openDeviations.length}
          hint={openDeviations.length ? 'Each needs a corrective action' : 'Every deviation is closed out'}
          icon={AlertTriangle}
          tone={openDeviations.length ? 'bad' : 'good'}
        />
        <Metric
          label="Checks due"
          value={overdueCount}
          hint={`of ${active.length} active control points`}
          icon={Activity}
          tone={overdueCount ? 'warn' : 'good'}
        />
        <Metric
          label="Readings logged"
          value={readings.length}
          hint={`${trail.length} in the selected window`}
          icon={ClipboardList}
          tone="neutral"
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Panel
            title="Control points"
            subtitle="The units the law expects you to monitor, and what each is holding right now."
            className="min-h-[280px]"
          >
            {active.length === 0 ? (
              <EmptyState
                icon={Thermometer}
                title="No control points yet"
                description="Add the fridges, freezers and hot-holding units this kitchen relies on. Each one gets a safe band and a check interval."
              />
            ) : (
              <Scroll className="flex-1">
                {active.map((p) => (
                  <PointRow key={p.id} point={p} latest={latest.get(p.id)} now={now} onLog={(id) => setForm((f) => ({ ...f, pointId: id }))} />
                ))}
              </Scroll>
            )}
          </Panel>

          <Panel
            title="Reading trail"
            subtitle="Every measurement taken, newest first. This is the log an EHO asks to see."
            action={
              <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor="haccp-point">Filter by control point</label>
                <select
                  id="haccp-point"
                  value={pointFilter}
                  onChange={(e) => setPointFilter(e.target.value)}
                  className={cn(FIELD, 'max-w-[170px]')}
                >
                  <option value="all">All points</option>
                  {points.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <div role="group" aria-label="Time window" className="flex rounded-lg border border-border p-0.5">
                  {WINDOWS.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setWindowId(w.id)}
                      aria-pressed={windowId === w.id}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                        windowId === w.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>
            }
            className="min-h-0 flex-1"
            bodyClassName="flex flex-col"
          >
            <Table columns={trailColumns} caption="HACCP temperature readings" ariaLabel="Reading trail" empty={trail.length === 0}>
              {trail.length === 0 && (
                <tr>
                  <td colSpan={trailColumns.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={`Nothing logged in the last ${WINDOWS.find((w) => w.id === windowId)!.label.toLowerCase()}`} />
                  </td>
                </tr>
              )}
              {trail.map((r) => {
                  const p = points.find((x) => x.id === r.pointId);
                  return (
                    <tr key={r.id} className={TABLE_ROW}>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={new Date(r.loggedAt).toLocaleString()}>
                        {new Date(r.loggedAt).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className={cn(TABLE_CELL, 'truncate font-medium text-foreground')}>{p?.name ?? r.pointId}</td>
                      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums', r.deviation ? 'text-red-700 dark:text-red-300' : 'text-foreground')}>
                        {temp(r.tempC)}
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>{p ? inBandLabel(p) : '—'}</td>
                      <td className={TABLE_CELL}>
                        {r.deviation ? (
                          r.correctiveAction ? (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Actioned
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-red-700 dark:text-red-300">
                              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Open
                            </span>
                          )
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> In band
                          </span>
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>
                        {r.byStaffId === session?.staffId ? session.name : r.byStaffId}
                      </td>
                    </tr>
                  );
                })}
            </Table>
          </Panel>
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          <Panel title="Log a reading" subtitle="Enter what the probe shows, not what it should show.">
            <form onSubmit={submitReading} className="flex flex-col gap-3 p-4">
              <div>
                <label htmlFor="haccp-form-point" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Control point
                </label>
                <select
                  id="haccp-form-point"
                  value={form.pointId}
                  onChange={(e) => setForm((f) => ({ ...f, pointId: e.target.value }))}
                  className={cn(FIELD, 'w-full')}
                >
                  <option value="">Choose a unit…</option>
                  {active.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} — hold {inBandLabel(p)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="haccp-form-value" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Temperature (°C)
                </label>
                <input
                  id="haccp-form-value"
                  value={form.value}
                  onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="e.g. 4.2"
                  className={cn(FIELD, 'w-full tabular-nums')}
                />
              </div>
              <div>
                <label htmlFor="haccp-form-note" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Note <span className="font-normal normal-case text-muted-foreground">(optional)</span>
                </label>
                <input
                  id="haccp-form-note"
                  value={form.note}
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="Door left open during delivery…"
                  className={cn(FIELD, 'w-full')}
                />
              </div>
              <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <Thermometer className="h-3.5 w-3.5" aria-hidden="true" /> Record reading
              </button>
              <p role="status" aria-live="polite" className="min-h-[16px] text-[11px] leading-relaxed">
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
            </form>
          </Panel>

          <Panel
            title="Open non-conformances"
            subtitle="A deviation with no corrective action is the finding that gets written up."
            className="min-h-0 flex-1"
          >
            {openDeviations.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
                <ShieldCheck className="h-7 w-7 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <p className="text-[12px] font-semibold text-foreground">Nothing outstanding</p>
                <p className="max-w-[240px] text-[11px] leading-relaxed text-muted-foreground">
                  Every recorded deviation has a corrective action against it.
                </p>
              </div>
            ) : (
              <Scroll className="flex-1 p-2">
                {openDeviations.slice(0, 25).map((r) => {
                  const p = points.find((x) => x.id === r.pointId);
                  return (
                    <div key={r.id} className="mb-2 rounded-lg border border-red-200 bg-red-50/60 p-3 last:mb-0 dark:border-red-900/60 dark:bg-red-950/30">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[12px] font-semibold text-foreground">{p?.name ?? r.pointId}</p>
                        <p className="shrink-0 text-[13px] font-bold tabular-nums text-red-700 dark:text-red-300">
                          {p && isDeviation(p, r.tempC) ? temp(r.tempC) : temp(r.tempC)}
                        </p>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        needed {p ? inBandLabel(p) : 'a limit'} · {timeAgo(r.loggedAt, now)}
                      </p>
                      <CorrectiveAction reading={r} onDone={touch} />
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

/** One deviation, one action. Closing it is what makes the trail defensible. */
function CorrectiveAction({ reading, onDone }: { reading: TempReading; onDone: () => void }) {
  const [value, setValue] = useState('');
  return (
    <form
      className="mt-2 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (setCorrectiveAction(reading.id, value)) {
          setValue('');
          onDone();
        }
      }}
    >
      <label className="sr-only" htmlFor={`ca-${reading.id}`}>
        Corrective action for this deviation
      </label>
      <input
        id={`ca-${reading.id}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Corrective action…"
        className={cn(FIELD, 'min-w-0 flex-1')}
      />
      <button type="submit" disabled={!value.trim()} className={BTN_PRIMARY}>
        Close
      </button>
    </form>
  );
}
