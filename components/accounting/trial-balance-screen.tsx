'use client';

// Accounting ▸ Trial Balance.
//
// A derived view, recomputed from posted entries on every render: one row per
// account with movement in the window, netted onto its own side. The whole point
// of the screen is the one visible line proving Σdebits === Σcredits — if a
// posting ever broke the balance rule (it cannot through postEntry, but a
// restored backup or a hand-edited store could), this line is where it shows.

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Scale } from 'lucide-react';
import {
  EmptyState,
  Metric,
  Panel,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import { trialBalance, useAccounting } from '@/lib/accounting-store';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney, getOldestOrderAge } from '@/lib/pos-store';
import { CHECKPOINTS, generateDateFilters, type PeriodOption } from '@/lib/date-filters';
import { cn } from '@/lib/utils';

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const tbColumns: TableColumn[] = [
  { label: 'Code', width: 92 },
  { label: 'Account', width: 340 },
  { label: 'Debit', width: 180, align: 'right' },
  { label: 'Credit', width: 180, align: 'right' },
];

export default function TrialBalanceScreen() {
  const { entries } = useAccounting();
  const periods = useMemo(() => generateDateFilters(CHECKPOINTS, getOldestOrderAge()), []);
  const [period, setPeriod] = useState<PeriodOption | null>(null);
  const opt = period ?? periods[periods.length - 1] ?? periods[0];
  const days = useMemo(() => new Set(windowDays(opt.startOffset, opt.endOffset)), [opt]);

  const tb = useMemo(() => trialBalance(entries, days), [entries, days]);
  const diff = tb.debitTotal - tb.creditTotal;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Total debits" value={rs(tb.debitTotal)} hint={`Accounts with movement: ${tb.rows.length}`} icon={Scale} />
        <Metric label="Total credits" value={rs(tb.creditTotal)} hint={opt.label} icon={Scale} />
        <Metric label="Difference" value={rs(Math.abs(diff))} hint="Must be zero in a double-entry ledger" icon={diff === 0 ? CheckCircle2 : AlertTriangle} tone={diff === 0 ? 'good' : 'bad'} />
        <Metric label="Entries read" value={entries.filter((e) => days.has(e.date)).length} hint="Nothing here is stored — the trial balance is recomputed from the journal on every render" icon={CheckCircle2} />
      </div>

      <Panel
        title="Trial balance"
        subtitle="Net movement per account over the selected window."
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
        bodyClassName="flex min-h-0 flex-col"
      >
        <p
          role="status"
          aria-live="polite"
          className={cn(
            'flex shrink-0 items-center gap-2 border-b px-4 py-2.5 text-[12px] font-semibold',
            tb.balanced ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300' : 'border-red-200 bg-red-50/70 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300',
          )}
        >
          {tb.balanced ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />}
          {tb.balanced
            ? `Debits ${rs(tb.debitTotal)} = Credits ${rs(tb.creditTotal)} — the ledger balances for ${opt.label.toLowerCase()}.`
            : `OUT OF BALANCE by ${rs(Math.abs(diff))} — debits ${rs(tb.debitTotal)} against credits ${rs(tb.creditTotal)}. A posted entry is wrong; the journal will say which day.`}
        </p>

        {tb.rows.length === 0 ? (
          <EmptyState
            icon={Scale}
            title="No postings in this window"
            description="The trial balance proves that whatever has been posted balances. Post the first entry from the Journal tab, or widen the period."
          />
        ) : (
          <Table columns={tbColumns} caption="Trial balance by account" ariaLabel="Trial balance">
            {tb.rows.map((r) => (
              <tr key={r.account.code} className={TABLE_ROW}>
                <td className={cn(TABLE_CELL, 'pl-4 font-mono text-[11px] tabular-nums text-muted-foreground')}>{r.account.code}</td>
                <td className={cn(TABLE_CELL, 'font-medium text-foreground')}>{r.account.name}</td>
                <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{r.debit ? rs(r.debit) : <span className="text-muted-foreground">—</span>}</td>
                <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{r.credit ? rs(r.credit) : <span className="text-muted-foreground">—</span>}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-border bg-muted/40">
              <td className={cn(TABLE_CELL, 'pl-4 text-[11px] font-bold uppercase tracking-wide text-muted-foreground')} colSpan={2}>
                Total — sum(debits) {tb.balanced ? '=' : '≠'} sum(credits)
              </td>
              <td className={cn(TABLE_CELL, 'text-right text-[12px] font-bold tabular-nums text-foreground')}>{rs(tb.debitTotal)}</td>
              <td className={cn(TABLE_CELL, 'text-right text-[12px] font-bold tabular-nums text-foreground')}>{rs(tb.creditTotal)}</td>
            </tr>
          </Table>
        )}
      </Panel>
    </div>
  );
}
