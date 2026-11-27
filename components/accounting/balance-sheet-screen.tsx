'use client';

// Accounting ▸ Balance Sheet.
//
// A derived view, same as its siblings: no store, no new data. Positions are the
// net movement of every posted entry dated on or before the newest day of the
// selected window; the equity side is the trading result split exactly where the
// P&L screen computes it — carried-forward (posted before the window) versus the
// window's own current-period result. The accounting equation is printed as a
// real check: Assets = Liabilities + Equity, and any difference shows by exact
// paisa instead of being rounded away.
//
// What is NOT here, deliberately (see the header of lib/accounting-store.ts):
// no opening balances, no depreciation postings, no accruals. The chart has no
// capital/drawings accounts, so equity is purely the cumulative posted result —
// that is what this ledger can stand behind. With nothing posted, the screen
// says so; it never renders a sheet of zeros pretending to be a position.

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Landmark, Scale } from 'lucide-react';
import {
  EmptyState,
  Metric,
  Panel,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import { balanceSheet, useAccounting } from '@/lib/accounting-store';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney, getOldestOrderAge } from '@/lib/pos-store';
import { CHECKPOINTS, generateDateFilters, type PeriodOption } from '@/lib/date-filters';
import { cn } from '@/lib/utils';

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const bsColumns: TableColumn[] = [
  { label: 'Code', width: 92 },
  { label: 'Account', width: 340 },
  { label: 'Amount', width: 180, align: 'right' },
];

function SectionHead({ label }: { label: string }) {
  return (
    <tr className="border-y border-border bg-muted/60">
      <td colSpan={3} className={cn(TABLE_CELL, 'pl-4 text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground')}>
        {label}
      </td>
    </tr>
  );
}

function MemoRow({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <tr className={cn(TABLE_ROW, 'bg-muted/20')}>
      <td className={cn(TABLE_CELL, 'pl-4 font-mono text-[11px] text-muted-foreground')}>—</td>
      <td className={cn(TABLE_CELL, strong ? 'font-bold text-foreground' : 'font-medium text-foreground')}>{label}</td>
      <td className={cn(TABLE_CELL, 'text-right tabular-nums', strong ? 'font-bold text-foreground' : 'text-foreground')}>{rs(value)}</td>
    </tr>
  );
}

export default function BalanceSheetScreen() {
  const { entries } = useAccounting();
  const periods = useMemo(() => generateDateFilters(CHECKPOINTS, getOldestOrderAge()), []);
  const [period, setPeriod] = useState<PeriodOption | null>(null);
  const opt = period ?? periods[periods.length - 1] ?? periods[0];
  const days = useMemo(() => new Set(windowDays(opt.startOffset, opt.endOffset)), [opt]);

  const bs = useMemo(() => balanceSheet(entries, days), [entries, days]);
  const equity = bs.retainedForward + bs.currentResult;
  const hasPostings = entries.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Total assets" value={hasPostings ? rs(bs.assets) : '—'} hint={`Net debit balances of asset accounts (1000s) as of ${bs.cutoff ?? '—'}`} icon={Landmark} />
        <Metric label="Total liabilities" value={hasPostings ? rs(bs.liabilities) : '—'} hint="Net credit balances of liability accounts (2000s)" icon={Scale} />
        <Metric
          label="Equity + result"
          value={hasPostings ? rs(equity) : '—'}
          hint={`Carried forward ${rs(bs.retainedForward)} + this window ${rs(bs.currentResult)} — derived from posted entries, no opening balances exist`}
          icon={CheckCircle2}
          tone={equity < 0 ? 'warn' : 'neutral'}
        />
        <Metric
          label="Difference"
          value={hasPostings ? rs(Math.abs(bs.difference)) : '—'}
          hint="Assets − (Liabilities + Equity). Must be zero in a balanced ledger"
          icon={bs.difference === 0 ? CheckCircle2 : AlertTriangle}
          tone={!hasPostings ? 'neutral' : bs.difference === 0 ? 'good' : 'bad'}
        />
      </div>

      <Panel
        title="Balance sheet"
        subtitle="Positions as of the newest day of the selected window, derived from posted journal entries only — nothing here is stored, so it cannot drift from the trial balance."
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
        {!hasPostings ? (
          <EmptyState
            icon={Scale}
            title="The ledger has no postings yet"
            description="A balance sheet of zeros would read like a real financial position, and it would be fiction. Post or import entries from the Journal tab — takings days, expenses, supplier payments — and this statement derives itself from them."
          />
        ) : !bs.hasPostings ? (
          <EmptyState
            icon={Scale}
            title={`Nothing posted on or before ${bs.cutoff ?? 'this window'}`}
            description="The journal has entries, but none dated inside or before the selected window. Widen the period, or post from the Journal tab's import bridge."
          />
        ) : (
          <>
            <p
              role="status"
              aria-live="polite"
              className={cn(
                'flex shrink-0 items-center gap-2 border-b px-4 py-2.5 text-[12px] font-semibold',
                bs.difference === 0 ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300' : 'border-red-200 bg-red-50/70 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300',
              )}
            >
              {bs.difference === 0 ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />}
              {bs.difference === 0
                ? `Assets ${rs(bs.assets)} = Liabilities ${rs(bs.liabilities)} + Equity ${rs(equity)} — the ledger balances as of ${bs.cutoff}.`
                : `OUT OF BALANCE by ${rs(Math.abs(bs.difference))} (${Math.abs(bs.difference)} paisa) — assets ${rs(bs.assets)} against liabilities ${rs(bs.liabilities)} plus equity ${rs(equity)}. A posted entry is wrong; the trial balance will name the account.`}
            </p>

            <Table columns={bsColumns} caption={`Balance sheet as of ${bs.cutoff}`} ariaLabel="Balance sheet">
              <SectionHead label="Assets" />
              {bs.assetRows.length === 0 ? (
                <MemoRow label="No asset account has any posted movement" value={0} />
              ) : (
                bs.assetRows.map((r) => (
                  <tr key={r.account.code} className={TABLE_ROW}>
                    <td className={cn(TABLE_CELL, 'pl-4 font-mono text-[11px] tabular-nums text-muted-foreground')}>{r.account.code}</td>
                    <td className={cn(TABLE_CELL, 'font-medium text-foreground')}>{r.account.name}</td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{rs(r.debit - r.credit)}</td>
                  </tr>
                ))
              )}
              <MemoRow label="Total assets" value={bs.assets} strong />

              <SectionHead label="Liabilities" />
              {bs.liabilityRows.length === 0 ? (
                <MemoRow label="No liability account has any posted movement" value={0} />
              ) : (
                bs.liabilityRows.map((r) => (
                  <tr key={r.account.code} className={TABLE_ROW}>
                    <td className={cn(TABLE_CELL, 'pl-4 font-mono text-[11px] tabular-nums text-muted-foreground')}>{r.account.code}</td>
                    <td className={cn(TABLE_CELL, 'font-medium text-foreground')}>{r.account.name}</td>
                    <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{rs(r.credit - r.debit)}</td>
                  </tr>
                ))
              )}
              <MemoRow label="Total liabilities" value={bs.liabilities} strong />

              <SectionHead label="Equity — the posted trading result" />
              <MemoRow label={`Result carried in from before ${bs.windowStart ?? 'the ledger'}`} value={bs.retainedForward} />
              <MemoRow label={`Current-period result (${opt.label.toLowerCase()})`} value={bs.currentResult} />
              <MemoRow label="Total equity" value={equity} strong />

              <tr className="border-t-2 border-border bg-muted/40">
                <td className={cn(TABLE_CELL, 'pl-4 text-[11px] font-bold uppercase tracking-wide text-muted-foreground')} colSpan={2}>
                  Liabilities + Equity {bs.difference === 0 ? '=' : '≠'} Assets
                </td>
                <td className={cn(TABLE_CELL, 'text-right text-[12px] font-bold tabular-nums text-foreground')}>{rs(bs.liabilities + equity)}</td>
              </tr>
            </Table>
          </>
        )}
      </Panel>
    </div>
  );
}
