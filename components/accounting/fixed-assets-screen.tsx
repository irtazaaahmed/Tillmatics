'use client';

// Accounting ▸ Fixed Assets — the capital-asset register.
//
// What the venue has capitalised: name, acquisition date, cost, and which real
// account in the chart of accounts it belongs to. Nothing seeds — the owner
// adds assets; until then this is an honest empty register.
//
// Two honesty rules this screen will not bend:
//  1. Depreciation is a PROJECTION. The ledger holds no depreciation postings
//     (deliberately — see lib/accounting-store.ts), so every "projected book
//     value" here is a straight-line assumption the OWNER declared (rate via
//     useful life, basis date, method) and it is labelled as such, kept apart
//     from the cost figures that are actually recorded. It never flows into
//     the balance sheet as posted money.
//  2. This is not the maintenance register. rms:equipment (the Equipment tab)
//     tracks serials, servicing and HACCP calibration for the same physical
//     units. One asset may link to one equipment record BY ITS REAL ID — cost
//     lives here, service history lives there, and the same oven is never
//     described with two costs.

import { useMemo, useState } from 'react';
import { AlertTriangle, Building2, CalendarClock, CircleDollarSign, HardDrive, Link2, Link2Off, Plus, Wrench } from 'lucide-react';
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
  type TableColumn,
} from '@/components/shared/module-ui';
import { addFixedAsset, projectAsset, projectRegister, setFixedAssetActive, useFixedAssets } from '@/lib/fixed-asset-store';
import { toPaisa, useAccounting } from '@/lib/accounting-store';
import { todayIsoDate, useEquipment } from '@/lib/equipment-store';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney, getOldestOrderAge } from '@/lib/pos-store';
import { CHECKPOINTS, generateDateFilters, type PeriodOption } from '@/lib/date-filters';
import { cn } from '@/lib/utils';

const rs = (paisa: number) => formatMoney(paisa / 100, true);

/** Typed rupees → integer paisa. A non-number stays a refusal, never a zero. */
const parsePaisa = (v: string): number | null => {
  const n = Number.parseFloat(v.replace(/,/g, ''));
  return Number.isFinite(n) ? toPaisa(n) : null;
};

const assetColumns: TableColumn[] = [
  { label: 'Asset', width: 280 },
  { label: 'Acquired', width: 116 },
  { label: 'Cost on record', width: 150, align: 'right' },
  { label: 'Ledger account', width: 200 },
  { label: 'Equipment link', width: 200 },
  { label: 'Projected book value', width: 190, align: 'right' },
  { label: '', width: 84, srLabel: 'Retire or restore the asset' },
];

export default function FixedAssetsScreen() {
  const { assets } = useFixedAssets();
  const { accounts } = useAccounting();
  const { assets: equipmentAssets } = useEquipment();

  const periods = useMemo(() => generateDateFilters(CHECKPOINTS, getOldestOrderAge()), []);
  const [period, setPeriod] = useState<PeriodOption | null>(null);
  const opt = period ?? periods[periods.length - 1] ?? periods[0];
  const days = useMemo(() => new Set(windowDays(opt.startOffset, opt.endOffset)), [opt]);
  // Projection as-of date: the newest day of the selected window, like the balance sheet.
  const asOf = days.size ? [...days].sort()[days.size - 1] : todayIsoDate();

  const register = useMemo(() => projectRegister(assets, asOf), [assets, asOf]);
  const acquiredInWindow = assets.filter((a) => days.has(a.acquiredOn));
  const accountByCode = useMemo(() => new Map(accounts.map((a) => [a.code, a])), [accounts]);
  const equipmentById = useMemo(() => new Map(equipmentAssets.map((a) => [a.id, a])), [equipmentAssets]);
  const assetLeaves = accounts.filter((a) => !a.isHeader && a.type === 'asset');

  const [form, setForm] = useState({
    name: '', acquiredOn: '', cost: '', accountId: '', equipmentId: '', note: '',
    depreciate: false, lifeYears: '', residual: '',
  });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const costPaisa = parsePaisa(form.cost);
    if (costPaisa === null || costPaisa <= 0) {
      setFeedback({ kind: 'bad', text: 'Enter the cost you actually paid, in rupees — a whole paisa amount above zero.' });
      return;
    }
    const residualPaisa = form.depreciate ? (parsePaisa(form.residual || '0') ?? 0) : 0;
    const out = addFixedAsset({
      name: form.name,
      acquiredOn: form.acquiredOn,
      costPaisa,
      accountId: form.accountId,
      equipmentId: form.equipmentId || null,
      note: form.note,
      depreciation: form.depreciate
        ? {
            method: 'straight-line',
            usefulLifeYears: Number.parseInt(form.lifeYears, 10),
            residualPaisa,
            from: form.acquiredOn,
          }
        : null,
    });
    if (!out.ok) {
      setFeedback({ kind: 'bad', text: out.error ?? 'Could not register that asset.' });
      return;
    }
    setFeedback({ kind: 'ok', text: `${form.name.trim()} added to the register — cost ${rs(costPaisa)} against account ${form.accountId}.` });
    setForm({ name: '', acquiredOn: '', cost: '', accountId: '', equipmentId: '', note: '', depreciate: false, lifeYears: '', residual: '' });
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Registered assets" value={register.count} hint={`${assets.length - register.count} retired · acquired in ${opt.label.toLowerCase()}: ${acquiredInWindow.length} · nothing is seeded`} icon={Building2} />
        <Metric label="Cost on record" value={register.count ? rs(register.costPaisa) : '—'} hint="Sum of stated acquisition costs in this register — recorded money, not an estimate" icon={CircleDollarSign} />
        <Metric
          label="Projected depreciation"
          value={register.withPlanCount ? rs(register.projectedAccumulatedPaisa) : '—'}
          hint={`PROJECTION only — straight line as of ${asOf}, from owner-declared plans on ${register.withPlanCount} of ${register.count} active assets. Never posted to the journal`}
          icon={CalendarClock}
          tone="warn"
        />
        <Metric
          label="Projected book value"
          value={register.count ? rs(register.projectedBookPaisa) : '—'}
          hint={`Cost less the projection. ${register.noPlanCount} active ${register.noPlanCount === 1 ? 'asset has' : 'assets have'} no declared plan — their cost stands, unadjusted`}
          icon={HardDrive}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Panel
          title="Capital-asset register"
          subtitle="Costs and ledger accounts as the owner stated them. Book values are labelled projections and stay out of the balance sheet."
          action={
            <div role="group" aria-label="Period" className="flex rounded-lg border border-border p-0.5">
              {periods.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p)}
                  aria-pressed={opt.id === p.id}
                  className={cn('rounded-md px-2.5 py-1 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none', opt.id === p.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground')}
                >
                  {p.label}
                </button>
              ))}
            </div>
          }
          className="min-h-0 flex-1"
        >
          {assets.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No capital assets registered yet"
              description="This register starts empty — nothing here is demo data. Add the first asset with the form beside this list: its name, what it cost, and which account on the chart it belongs to."
            />
          ) : (
            <Table columns={assetColumns} caption="Fixed assets with projected book values as stated" ariaLabel="Fixed assets">
              {assets.map((a) => {
                const account = accountByCode.get(a.accountId);
                const equipment = a.equipmentId ? equipmentById.get(a.equipmentId) : undefined;
                const proj = a.active ? projectAsset(a, asOf) : null;
                return (
                  <tr key={a.id} className={cn(TABLE_ROW, !a.active && 'opacity-60')}>
                    <td className={cn(TABLE_CELL, 'pl-4')}>
                      <span className="block truncate font-medium text-foreground">{a.name}</span>
                      {a.note && <span className="block truncate text-[11px] text-muted-foreground">{a.note}</span>}
                    </td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>{a.acquiredOn}</td>
                    <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums text-foreground')}>{rs(a.costPaisa)}</td>
                    <td className={cn(TABLE_CELL, 'text-muted-foreground')}>
                      <span className="font-mono text-[11px]">{a.accountId}</span> {account?.name ?? '(account removed)'}
                    </td>
                    <td className={TABLE_CELL}>
                      {a.equipmentId ? (
                        equipment ? (
                          <StatusChip tone="good" label={`Linked — ${equipment.name}`} icon={Link2} />
                        ) : (
                          <StatusChip tone="warn" label="Link lost — no such equipment record" icon={AlertTriangle} />
                        )
                      ) : (
                        <StatusChip tone="idle" label="Not linked" icon={Link2Off} />
                      )}
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>
                      {!a.active ? (
                        <span className="text-[11px] text-muted-foreground">Retired</span>
                      ) : proj ? (
                        <span>
                          <span className="block font-semibold text-foreground">{rs(proj.bookValuePaisa)}</span>
                          <span className="block text-[10.5px] italic text-amber-700 dark:text-amber-300">
                            projection · less {rs(proj.accumulatedPaisa)} · {proj.monthsElapsed}/{proj.totalMonths} mo elapsed
                          </span>
                        </span>
                      ) : (
                        <span className="text-[11px] italic text-muted-foreground">No plan — cost stands</span>
                      )}
                    </td>
                    <td className={cn(TABLE_CELL, 'text-center')}>
                      <button type="button" onClick={() => setFixedAssetActive(a.id, !a.active)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>
                        {a.active ? 'Retire' : 'Restore'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Panel>

        <Scroll className="flex min-h-0 flex-col gap-3">
          <Panel title="Register an asset" subtitle="Only fields this app can stand behind: name, day bought, cost, and a real leaf account from the chart.">
            <form onSubmit={submit} className="flex flex-col gap-3 p-4">
              <div>
                <label htmlFor="fa-name" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Asset name</label>
                <input id="fa-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Commercial oven" className={cn(FIELD, 'w-full')} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="fa-date" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Acquired on</label>
                  <input id="fa-date" type="date" value={form.acquiredOn} max={todayIsoDate()} onChange={(e) => setForm((f) => ({ ...f, acquiredOn: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div>
                  <label htmlFor="fa-cost" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Cost (rupees)</label>
                  <input id="fa-cost" inputMode="decimal" value={form.cost} onChange={(e) => setForm((f) => ({ ...f, cost: e.target.value }))} placeholder="185000" className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
              </div>
              <div>
                <label htmlFor="fa-account" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Ledger account</label>
                <select id="fa-account" value={form.accountId} onChange={(e) => setForm((f) => ({ ...f, accountId: e.target.value }))} className={cn(FIELD, 'w-full')}>
                  <option value="">Choose an asset account…</option>
                  {assetLeaves.map((a) => (
                    <option key={a.code} value={a.code}>{a.code} — {a.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fa-equipment" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Equipment register link</label>
                <select id="fa-equipment" value={form.equipmentId} onChange={(e) => setForm((f) => ({ ...f, equipmentId: e.target.value }))} className={cn(FIELD, 'w-full')}>
                  <option value="">Not a serviced unit — no link</option>
                  {equipmentAssets.map((eq) => (
                    <option key={eq.id} value={eq.id}>{eq.name} · {eq.location}{eq.serial ? ` · ${eq.serial}` : ''}</option>
                  ))}
                </select>
              </div>
              <label htmlFor="fa-depr" className="flex items-center gap-2 text-[12px] text-foreground">
                <input id="fa-depr" type="checkbox" checked={form.depreciate} onChange={(e) => setForm((f) => ({ ...f, depreciate: e.target.checked }))} className="h-3.5 w-3.5 rounded border-border" />
                Declare a straight-line depreciation plan (projection only)
              </label>
              {form.depreciate && (
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-dashed border-border p-3">
                  <div>
                    <label htmlFor="fa-life" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Useful life (years)</label>
                    <input id="fa-life" inputMode="numeric" value={form.lifeYears} onChange={(e) => setForm((f) => ({ ...f, lifeYears: e.target.value }))} placeholder="5" className={cn(FIELD, 'w-full tabular-nums')} />
                  </div>
                  <div>
                    <label htmlFor="fa-residual" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Residual (rupees)</label>
                    <input id="fa-residual" inputMode="decimal" value={form.residual} onChange={(e) => setForm((f) => ({ ...f, residual: e.target.value }))} placeholder="0" className={cn(FIELD, 'w-full tabular-nums')} />
                  </div>
                  <p className="col-span-2 mt-1 text-[10.5px] leading-relaxed text-muted-foreground">
                    Basis date: the acquisition day above. Straight line is the only method this register projects.
                  </p>
                </div>
              )}
              <div>
                <label htmlFor="fa-note" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Note (optional)</label>
                <input id="fa-note" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="Where it sits, who sold it" className={cn(FIELD, 'w-full')} />
              </div>
              <button type="submit" disabled={!form.name.trim() || !form.acquiredOn || !form.cost.trim() || !form.accountId} className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Register asset
              </button>
              <p role="status" aria-live="polite" className="min-h-[16px] text-[11px] leading-relaxed">
                {feedback && (
                  <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>{feedback.text}</span>
                )}
              </p>
            </form>
          </Panel>

          <Panel title="What this is, and is not" className="shrink-0">
            <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-relaxed text-muted-foreground">
              <p><span className="font-semibold text-foreground">Cost on record</span> is what the owner stated at purchase. It is register data, not journal data: buying an asset on an old day that was never posted leaves no ledger entry, and this screen will not invent one. To move money in the ledger, post it from the Journal tab — the chart already has account <span className="font-mono text-[11px]">1400 Fixed Assets</span> for it.</p>
              <p><span className="font-semibold text-foreground">Book values are projections</span>, straight line from your declared life and residual, as of the selected window's last day. The ledger holds no depreciation postings and no period-close history, so no accounting system has agreed to these numbers — that is why the balance sheet ignores them.</p>
              <p><span className="font-semibold text-foreground">The Equipment tab</span> (<span className="font-mono text-[11px]">rms:equipment</span>) is the maintenance/HACCP register — serials, service intervals, calibration. This one is the accounting register — cost and ledger account. Linking a record here to one there is by its real id and keeps the same oven described once per concern; an unlinkable or missing record shows as a lost link, never silently dropped. <Wrench className="inline h-3 w-3" aria-hidden="true" /></p>
            </div>
          </Panel>
        </Scroll>
      </div>
    </div>
  );
}
