'use client';

// Accounting ▸ Cost Centres.
//
// A cost centre is a label on a journal LINE (kitchen, bar, delivery, admin,
// maintenance) so the venue can see which part of the business costs what. This
// screen is the label list plus a per-centre rollup of posted lines — no
// allocations are invented anywhere. A line with no centre lands under
// "Unallocated", which is honest and actionable: it tells you which postings
// still need tagging, instead of silently dropping them.

import { useMemo, useState } from 'react';
import { AlertCircle, Building2, LayoutGrid, Plus } from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Meter,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import { addCostCentre, costCentreRollup, setCostCentreActive, useAccounting } from '@/lib/accounting-store';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney, getOldestOrderAge } from '@/lib/pos-store';
import { CHECKPOINTS, generateDateFilters, type PeriodOption } from '@/lib/date-filters';
import { cn } from '@/lib/utils';

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const rollupColumns: TableColumn[] = [
  { label: 'Centre', width: 240 },
  { label: 'Lines', width: 84, align: 'right' },
  { label: 'Debited', width: 160, align: 'right' },
  { label: 'Credited', width: 160, align: 'right' },
  { label: 'Net cost', width: 160, align: 'right' },
  { label: 'Share', width: 140 },
];

export default function CostCentresScreen() {
  const { entries, costCentres } = useAccounting();
  const periods = useMemo(() => generateDateFilters(CHECKPOINTS, getOldestOrderAge()), []);
  const [period, setPeriod] = useState<PeriodOption | null>(null);
  const opt = period ?? periods[periods.length - 1] ?? periods[0];
  const days = useMemo(() => new Set(windowDays(opt.startOffset, opt.endOffset)), [opt]);

  const rows = useMemo(() => costCentreRollup(entries, days), [entries, days]);
  const unallocated = rows.find((r) => r.id === 'unallocated');
  const centres = rows.filter((r) => r.id !== 'unallocated');
  const biggest = centres.reduce((best, r) => (r.debit - r.credit > (best?.debit ?? 0) - (best?.credit ?? 0) ? r : best), centres[0]);
  const maxNet = Math.max(1, ...rows.map((r) => Math.abs(r.debit - r.credit)));
  const taggedLines = rows.reduce((s, r) => (r.id === 'unallocated' ? s : s + r.lines), 0);
  const totalLines = rows.reduce((s, r) => s + r.lines, 0);

  const [name, setName] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Centres" value={costCentres.filter((c) => c.active).length} hint={`${costCentres.length} defined in total`} icon={LayoutGrid} />
        <Metric label="Tagged lines" value={`${taggedLines}/${totalLines}`} hint="A posting is only as attributable as its centre tag" icon={Building2} tone={totalLines && !taggedLines ? 'warn' : 'neutral'} />
        <Metric label="Unallocated" value={rs(unallocated ? unallocated.debit - unallocated.credit : 0)} hint={`${unallocated?.lines ?? 0} lines carry no centre — tag them with the journal, do not spread them`} icon={AlertCircle} tone={unallocated?.lines ? 'warn' : 'good'} />
        <Metric
          label="Heaviest centre"
          value={biggest && biggest.debit - biggest.credit > 0 ? biggest.name : '—'}
          hint={biggest && biggest.debit - biggest.credit > 0 ? `${rs(biggest.debit - biggest.credit)} net debits in the window` : 'No net cost posted to any centre yet'}
          icon={LayoutGrid}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Panel
          title="Cost per centre"
          subtitle="Straight sums of posted journal lines by centre tag for the selected window. Nothing is allocated, apportioned or guessed."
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
          {totalLines === 0 ? (
            <EmptyState
              icon={LayoutGrid}
              title="No postings in this window"
              description="Centres become useful the day money is posted against them. Import or post entries from the Journal tab, tagging lines here as you go."
            />
          ) : (
            <Table columns={rollupColumns} caption="Cost centre rollup of posted journal lines" ariaLabel="Cost centre rollup">
              {rows.map((r) => {
                const net = r.debit - r.credit;
                const isUnallocated = r.id === 'unallocated';
                return (
                  <tr key={r.id} className={cn(TABLE_ROW, isUnallocated && 'bg-amber-50/40 dark:bg-amber-950/20')}>
                    <td className={cn(TABLE_CELL, 'pl-4 font-medium text-foreground')}>
                      <span className="flex items-center gap-2">
                        {r.name}
                        {isUnallocated && r.lines > 0 && <StatusChip tone="warn" label="Needs tagging" />}
                      </span>
                    </td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{r.lines}</td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{r.debit ? rs(r.debit) : '—'}</td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{r.credit ? rs(r.credit) : '—'}</td>
                    <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums', net > 0 ? 'text-foreground' : 'text-muted-foreground')}>{rs(net)}</td>
                    <td className={TABLE_CELL}>
                      <Meter value={(Math.abs(net) / maxNet) * 100} tone={isUnallocated ? 'amber' : 'indigo'} />
                    </td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Panel>

        <Scroll className="flex min-h-0 flex-col gap-3">
          <Panel title="The list" subtitle="Labels only — retired centres keep their history in the rollup above.">
            <div className="flex flex-col gap-2 p-3">
              {costCentres.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-medium text-foreground">{c.name}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">{c.id}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <StatusChip tone={c.active ? 'good' : 'idle'} label={c.active ? 'Active' : 'Retired'} />
                    <button type="button" onClick={() => setCostCentreActive(c.id, !c.active)} className={cn(BTN_GHOST, 'h-7 text-[11px]')}>
                      {c.active ? 'Retire' : 'Restore'}
                    </button>
                  </span>
                </div>
              ))}
              <form
                className="mt-1 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const out = addCostCentre(name);
                  if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'Could not add that centre.' });
                  setFeedback({ kind: 'ok', text: `Cost centre "${name.trim()}" added.` });
                  setName('');
                }}
              >
                <label htmlFor="cc-new" className="sr-only">New cost centre name</label>
                <input id="cc-new" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Courtyard seating" className={cn(FIELD, 'min-w-0 flex-1')} />
                <button type="submit" disabled={!name.trim()} className={BTN_PRIMARY}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add
                </button>
              </form>
              <p role="status" aria-live="polite" className="min-h-[16px] text-[11px] leading-relaxed">
                {feedback && (
                  <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>{feedback.text}</span>
                )}
              </p>
            </div>
          </Panel>

          <Panel title="How lines get a centre" className="shrink-0">
            <p className="p-4 text-[11.5px] leading-relaxed text-muted-foreground">
              The posting bridge does not tag centres — the operational stores do not know which part of the business an order or a bill belonged to, and guessing would be an invented allocation.
              Tag lines when you post them manually from the Journal tab, and re-tag is not possible: corrections are mirroring entries, same as the rest of the ledger.
            </p>
          </Panel>
        </Scroll>
      </div>
    </div>
  );
}
