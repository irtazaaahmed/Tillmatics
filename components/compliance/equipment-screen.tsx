'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';
import { Input } from '@/components/ui/input';

/**
 * Equipment — the asset and servicing register.
 *
 * One row per physical unit: where it is, when it was last serviced, when the
 * next service is due, and which HACCP control points it backs. A probe whose
 * calibration is overdue makes its control point's readings unreliable, and the
 * screen says so in words, not colours.
 */

import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, ShieldCheck, Thermometer, Wrench } from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  FIELD,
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
  ASSET_CATEGORIES, DUE_SOON_DAYS, addAsset, isProbeCalibrationOverdue, recordService,
  serviceDueDate, serviceState, setAssetStatus, todayIsoDate, updateAsset, useEquipment, validateAsset,
  type Asset, type AssetCategory, type AssetStatus, type ServiceState,
} from '@/lib/equipment-store';
import { useHaccp } from '@/lib/haccp-store';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { useSession } from '@/lib/session-store';
import { cn } from '@/lib/utils';

const SERVICE_UI: Record<ServiceState, { tone: 'good' | 'warn' | 'bad' | 'idle'; label: string }> = {
  ok: { tone: 'good', label: 'Scheduled' },
  'due-soon': { tone: 'warn', label: 'Due soon' },
  overdue: { tone: 'bad', label: 'Overdue' },
  unscheduled: { tone: 'idle', label: 'No service plan' },
};
const STATUS_TONE: Record<AssetStatus, 'good' | 'warn' | 'bad' | 'idle'> = {
  operational: 'good',
  faulty: 'bad',
  'out-of-service': 'warn',
  decommissioned: 'idle',
};

const fmtDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString();

interface Draft {
  name: string;
  category: AssetCategory;
  location: string;
  serial: string;
  vendor: string;
  installedOn: string;
  lastServicedOn: string;
  interval: string;
  calibrationRequired: boolean;
  linkedCcpIds: string[];
  status: AssetStatus;
  notes: string;
}
const BLANK: Draft = {
  name: '', category: 'cooking', location: '', serial: '', vendor: '', installedOn: '',
  lastServicedOn: '', interval: '', calibrationRequired: false, linkedCcpIds: [],
  status: 'operational', notes: '',
};

/** The store keeps kebab ids; the till shows words. */
const humanLabel = (s: string) => s.replace(/-/g, ' ').replace(/^./, (m) => m.toUpperCase());
const draftFrom = (a: Asset): Draft => ({
  name: a.name, category: a.category, location: a.location, serial: a.serial, vendor: a.vendor,
  installedOn: a.installedOn ?? '', lastServicedOn: a.lastServicedOn ?? '',
  interval: a.serviceIntervalDays === null ? '' : String(a.serviceIntervalDays),
  calibrationRequired: a.calibrationRequired, linkedCcpIds: a.linkedCcpIds, status: a.status, notes: a.notes,
});

type Feedback = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

const lbl = 'mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground';

function AssetForm({
  editing,
  ccpOptions,
  onDone,
}: {
  editing: Asset | null;
  ccpOptions: { id: string; name: string; location: string }[];
  onDone: (fb: Feedback, clearEditing?: boolean) => void;
}) {
  // Remounted via key when `editing` changes, so seeding once from the asset is correct.
  const [draft, setDraft] = useState<Draft>(() => (editing ? draftFrom(editing) : BLANK));
  const [showCalibration, setShowCalibration] = useState(() => !!editing?.calibrationRequired);
  const form = draft;
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      ...form,
      serviceIntervalDays: form.interval.trim() === '' ? null : Number.parseInt(form.interval, 10),
    };
    const problems = validateAsset(payload);
    if (problems.length) return onDone({ kind: 'bad', text: problems.join(' ') });
    if (editing) {
      updateAsset(editing.id, {
        name: form.name.trim(), category: form.category, location: form.location.trim(),
        serial: form.serial.trim(), vendor: form.vendor.trim(),
        installedOn: form.installedOn || null, lastServicedOn: form.lastServicedOn || null,
        serviceIntervalDays: payload.serviceIntervalDays, calibrationRequired: form.calibrationRequired,
        linkedCcpIds: form.linkedCcpIds, status: form.status, notes: form.notes.trim(),
      });
      onDone({ kind: 'ok', text: `${form.name.trim()} updated.` }, true);
    } else {
      addAsset(payload);
      onDone({ kind: 'ok', text: `${form.name.trim()} added to the register.` });
      setDraft(BLANK);
      setShowCalibration(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 p-4">
      <div>
        <label htmlFor="eq-name" className={lbl}>Asset name</label>
        <input id="eq-name" value={form.name} onChange={(e) => set({ name: e.target.value })}
          placeholder="e.g. Walk-in Chiller 2" className={cn(FIELD, 'w-full')} autoComplete="off" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="eq-category" className={lbl}>Category</label>
          <select id="eq-category" value={form.category} onChange={(e) => set({ category: e.target.value as AssetCategory })} className={cn(FIELD, 'w-full')}>
            {ASSET_CATEGORIES.map((c) => <option key={c} value={c}>{humanLabel(c)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="eq-location" className={lbl}>Location</label>
          <input id="eq-location" value={form.location} onChange={(e) => set({ location: e.target.value })}
            placeholder="Main Kitchen" className={cn(FIELD, 'w-full')} autoComplete="off" />
        </div>
        <div>
          <label htmlFor="eq-interval" className={lbl}>Service interval (days)</label>
          <input id="eq-interval" value={form.interval} onChange={(e) => set({ interval: e.target.value })}
            inputMode="numeric" placeholder="blank = none" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
        </div>
        <div>
          <label htmlFor="eq-serial" className={lbl}>Serial number</label>
          <input id="eq-serial" value={form.serial} onChange={(e) => set({ serial: e.target.value })}
            className={cn(FIELD, 'w-full')} autoComplete="off" />
        </div>
        <div>
          <label htmlFor="eq-installed" className={lbl}>Installed on</label>
          <Input id="eq-installed" type="date" value={form.installedOn} onChange={(e) => set({ installedOn: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} />
        </div>
        <div>
          <label htmlFor="eq-serviced" className={lbl}>Last serviced</label>
          <Input id="eq-serviced" type="date" value={form.lastServicedOn} onChange={(e) => set({ lastServicedOn: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-[12px] text-foreground">
        <input type="checkbox" className="h-3.5 w-3.5 accent-indigo-600" aria-expanded={showCalibration}
          checked={showCalibration || form.calibrationRequired}
          onChange={(e) => { setShowCalibration(e.target.checked); set({ calibrationRequired: e.target.checked }); }} />
        Measuring instrument — needs calibration
      </label>
      {showCalibration && (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3">
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            A probe whose calibration is overdue makes every reading it backed unreliable. Link it to the
            control points it measures so the consequence is visible on both screens.
          </p>
          {ccpOptions.length > 0 && (
            <fieldset>
              <legend className={lbl}>Backs control points</legend>
              <div className="flex flex-col gap-1">
                {ccpOptions.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-[12px] text-foreground">
                    <input type="checkbox" className="h-3.5 w-3.5 accent-indigo-600" checked={form.linkedCcpIds.includes(p.id)}
                      onChange={(e) => set({
                        linkedCcpIds: e.target.checked ? [...form.linkedCcpIds, p.id] : form.linkedCcpIds.filter((x) => x !== p.id),
                      })} />
                    {p.name} <span className="text-muted-foreground">· {p.location}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>
      )}
      <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
        <Wrench className="h-3.5 w-3.5" aria-hidden="true" /> {editing ? 'Save changes' : 'Add asset'}
      </button>
    </form>
  );
}

const COLUMNS: TableColumn[] = [
  { label: 'Asset', width: 200 },
  { label: 'Location', width: 110 },
  { label: 'Serial', width: 110 },
  { label: 'Interval', width: 80, align: 'right' },
  { label: 'Last serviced', width: 104 },
  { label: 'Next due', width: 128 },
  { label: 'Control points', width: 150 },
  { label: 'Actions', width: 178 },
];

export default function EquipmentScreen() {
  const { assets } = useEquipment();
  const { points } = useHaccp();
  const session = useSession();
  const [now] = useState(() => new Date());
  const [category, setCategory] = useState<'all' | AssetCategory>('all');
  const [status, setStatus] = useState<'all' | AssetStatus>('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Asset | null>(null);
  const [servicing, setServicing] = useState<{ id: string; date: string } | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const pointName = (id: string) => points.find((p) => p.id === id)?.name ?? id;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((a) =>
      (category === 'all' || a.category === category) &&
      (status === 'all' || a.status === status) &&
      (!q || a.name.toLowerCase().includes(q) || a.serial.toLowerCase().includes(q) || a.location.toLowerCase().includes(q)),
    );
  }, [assets, category, status, query]);

  const overdue = assets.filter((a) => serviceState(a, now) === 'overdue');
  const dueSoon = assets.filter((a) => serviceState(a, now) === 'due-soon');
  const staleProbes = assets.filter((a) => isProbeCalibrationOverdue(a, now));
  const faults = assets.filter((a) => a.status === 'faulty' || a.status === 'out-of-service');
  const atRiskPoints = points.filter(
    (p) => p.active && assets.some((a) => a.linkedCcpIds.includes(p.id) && isProbeCalibrationOverdue(a, now)),
  );

  function confirmService(a: Asset) {
    if (!servicing) return;
    if (recordService(a.id, servicing.date, session?.staffId ?? 'system')) {
      setFeedback({
        kind: a.calibrationRequired ? 'warn' : 'ok',
        text: a.calibrationRequired
          ? `${a.name} calibrated on ${fmtDate(servicing.date)}. Keep certificates on file for the instrument and its control points.`
          : `${a.name} serviced on ${fmtDate(servicing.date)}. Next due date recalculated.`,
      });
    }
    setServicing(null);
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Registered assets" value={assets.length} hint={`${assets.filter((a) => a.status !== 'decommissioned').length} still in service`} icon={Wrench} />
        <Metric label="Service overdue" value={overdue.length} hint={overdue.length ? 'Book the engineer — dates passed' : 'Nothing past its service date'} icon={AlertTriangle} tone={overdue.length ? 'bad' : 'good'} />
        <Metric label={`Due within ${DUE_SOON_DAYS} days`} value={dueSoon.length} hint="Vendor slots fill up; plan ahead" icon={CalendarClock} tone={dueSoon.length ? 'warn' : 'good'} />
        <Metric label="Probes awaiting calibration" value={staleProbes.length} hint={staleProbes.length ? 'Their control point readings are unreliable' : 'Every linked instrument is current'} icon={Thermometer} tone={staleProbes.length ? 'bad' : 'good'} />
      </div>

      <Toolbar>
        <label className="sr-only" htmlFor="eq-f-query">Search assets</label>
        <input id="eq-f-query" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, serial or location…" className={cn(FIELD, 'w-56')} />
        <SubtabFilters>
        <label className="sr-only" htmlFor="eq-f-category">Filter by category</label>
        <select id="eq-f-category" value={category} onChange={(e) => setCategory(e.target.value as typeof category)} className={FIELD}>
          <option value="all">All categories</option>
          {ASSET_CATEGORIES.map((c) => <option key={c} value={c}>{humanLabel(c)}</option>)}
        </select>
        <label className="sr-only" htmlFor="eq-f-status">Filter by status</label>
        <select id="eq-f-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={FIELD}>
          <option value="all">All statuses</option>
          <option value="operational">Operational</option>
          <option value="faulty">Faulty</option>
          <option value="out-of-service">Out of service</option>
          <option value="decommissioned">Decommissioned</option>
        </select>
        </SubtabFilters>
        <p role="status" aria-live="polite" className="ml-auto min-h-[16px] max-w-[420px] truncate text-[11px]">
          {feedback && (
            <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : feedback.kind === 'warn' ? 'text-amber-700 dark:text-amber-300' : 'text-red-700 dark:text-red-300'}>
              {feedback.text}
            </span>
          )}
        </p>
      </Toolbar>

      <div className="grid min-h-0 flex-1 gap-3 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <Panel
          title="Asset register"
          subtitle="Every physical unit, its service plan and what it backs."
          className="min-h-0"
          bodyClassName="flex flex-col"
        >
          <Table columns={COLUMNS} caption="Kitchen assets and their service status" ariaLabel="Asset register" empty={assets.length === 0}>
            {visible.length === 0 && (
              <tr className={TABLE_ROW}>
                <td colSpan={COLUMNS.length} className="px-3 py-0 align-middle">
                  <EmptyPanel row title={assets.length === 0 ? 'No assets registered yet' : 'No asset matches these filters.'} />
                </td>
              </tr>
            )}
              {visible.map((a) => {
                const ss = serviceState(a, now);
                const due = serviceDueDate(a);
                return (
                  <tr key={a.id} className={cn(TABLE_ROW, 'group')}>
                    <td className={cn(TABLE_CELL, 'flex items-center gap-3')}>
                      <Rail tone={STATUS_TONE[a.status]} />
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-semibold text-foreground">{a.name}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                          {humanLabel(a.category)}
                          <StatusChip tone={STATUS_TONE[a.status]} label={humanLabel(a.status)} />
                        </p>
                      </div>
                    </td>
                    <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{a.location || '—'}</td>
                    <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{a.serial || '—'}</td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{a.serviceIntervalDays === null ? '—' : `${a.serviceIntervalDays}d`}</td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>{a.lastServicedOn ? fmtDate(a.lastServicedOn) : 'never'}</td>
                    <td className={TABLE_CELL}>
                      <div title={due ? `Next service due ${new Date(`${due}T00:00:00`).toLocaleString()}` : 'No service scheduled for this asset'}>
                        <StatusChip tone={SERVICE_UI[ss].tone} label={SERVICE_UI[ss].label} />
                        {due && <p className="mt-1 text-[10.5px] tabular-nums text-muted-foreground">{fmtDate(due)}</p>}
                      </div>
                    </td>
                    <td className={cn(TABLE_CELL, 'text-[11px]')}>
                      {a.linkedCcpIds.length === 0
                        ? <span className="text-muted-foreground">—</span>
                        : a.linkedCcpIds.map((id) => (
                            <span key={id} className={cn('block truncate', a.calibrationRequired && ss === 'overdue' ? 'font-semibold text-red-700 dark:text-red-300' : 'text-foreground')}>
                              {pointName(id)}
                            </span>
                          ))}
                    </td>
                    <td className={cn(TABLE_CELL, 'whitespace-nowrap')}>
                      {servicing?.id === a.id ? (
                        <span className="flex items-center gap-1.5">
                          <label className="sr-only" htmlFor={`eq-svc-${a.id}`}>Service date for {a.name}</label>
                          <Input id={`eq-svc-${a.id}`} type="date" value={servicing.date} max={todayIsoDate()}
                            onChange={(e) => setServicing({ id: a.id, date: e.target.value })} className={cn(FIELD, 'w-[124px]')} />
                          <button type="button" onClick={() => confirmService(a)} disabled={!servicing.date} className={BTN_PRIMARY}>Save</button>
                          <button type="button" onClick={() => setServicing(null)} className={BTN_GHOST}>Cancel</button>
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 motion-safe:transition-opacity motion-reduce:transition-none">
                          <button type="button" onClick={() => setServicing({ id: a.id, date: todayIsoDate() })} className={BTN_GHOST}>Record service</button>
                          <button type="button" onClick={() => { setEditing(a); setServicing(null); }} className={BTN_GHOST}>Edit</button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </Table>
        </Panel>

        <Scroll className="flex min-h-0 flex-col gap-3">
          <Panel
            title={editing ? `Edit — ${editing.name}` : 'Add an asset'}
            subtitle="Location, serial and service interval. Calibration options open below the tick box."
            action={editing && <button type="button" onClick={() => setEditing(null)} className={BTN_GHOST}>Cancel</button>}
          >
            <AssetForm
              key={editing?.id ?? 'new'}
              editing={editing}
              ccpOptions={points.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, location: p.location }))}
              onDone={(fb, clearEditing) => { setFeedback(fb); if (clearEditing) setEditing(null); }}
            />
          </Panel>

          <Panel title="Faults and control points at risk"
            subtitle="An uncalibrated probe or a faulty unit undermines the HACCP record built on it."
            className="min-h-[180px]">
            <div className="flex flex-col gap-2 p-3">
              {assets.length === 0 && <p className="text-[11px] text-muted-foreground">Nothing to report until assets are registered.</p>}
              {assets.length > 0 && faults.length === 0 && staleProbes.length === 0 && (
                <p className="flex items-center gap-2 text-[12px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" /> No faults open and every instrument is calibrated.
                </p>
              )}
              {faults.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[12px] font-semibold text-foreground">{a.name}</p>
                    <p className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{humanLabel(a.status)} · {a.location || 'unlocated'}</p>
                  </div>
                  <button type="button" onClick={() => { setAssetStatus(a.id, 'operational'); setFeedback({ kind: 'ok', text: `${a.name} returned to service.`}); }} className={BTN_GHOST}>Return to service</button>
                </div>
              ))}
              {atRiskPoints.map((p) => (
                <div key={p.id} className="rounded-lg border border-red-200 bg-red-50/60 px-3 py-2 dark:border-red-900/60 dark:bg-red-950/30">
                  <p className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" /> {p.name}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    Its linked probe is past its calibration date. Temperature readings logged against this control
                    point since the due date cannot be substantiated at inspection — recalibrate before the next check.
                  </p>
                </div>
              ))}
            </div>
          </Panel>
        </Scroll>
      </div>
    </div>
  );
}
