'use client';

// Accounting ▸ P&L.
//
// Revenue accounts minus expense accounts for the selected window, computed from
// posted journal entries at render time. Same period ladder as every other
// report (lib/date-filters + the window the Financial tab rolls up), so the two
// screens read the same days. This is NOT the Financials tab: Financials is
// operational cash (collected less spent); this is the accounting profit, and it
// only knows about what has actually been posted to the journal.

import { useMemo, useState } from 'react';
import { Percent, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import {
  EmptyState,
  Meter,
  Metric,
  Panel,
  Scroll,
  type TableColumn,
  Table,
  TABLE_CELL,
  TABLE_ROW,
} from '@/components/shared/module-ui';
import { profitLoss, useAccounting, type BalanceRow } from '@/lib/accounting-store';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney, getOldestOrderAge } from '@/lib/pos-store';
import { CHECKPOINTS, generateDateFilters, type PeriodOption } from '@/lib/date-filters';
import { cn } from '@/lib/utils';

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const plColumns: TableColumn[] = [
  { label: 'Code', width: 92 },
  { label: 'Account', width: 300 },
  { label: 'Amount', width: 180, align: 'right' },
  { label: 'Share', width: 140 },
];

function Section({
  title,
  rows,
  amountOf,
  total,
  tone,
}: {
  title: string;
  rows: BalanceRow[];
  amountOf: (r: BalanceRow) => number;
  total: number;
  tone: 'good' | 'bad';
}) {
  return (
    <div className="mb-4 last:mb-0">
      <p className="mb-1 px-1 text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground">{title}</p>
      {rows.length === 0 ? (
        <p className="px-1 text-[11.5px] italic text-muted-foreground">Nothing posted to {title.toLowerCase()} accounts in this window.</p>
      ) : (
        <Table columns={plColumns} caption={`${title} accounts for the period`} ariaLabel={title}>
          {rows.map((r) => {
            const amount = amountOf(r);
            return (
              <tr key={r.account.code} className={TABLE_ROW}>
                <td className={cn(TABLE_CELL, 'pl-4 font-mono text-[11px] tabular-nums text-muted-foreground')}>{r.account.code}</td>
                <td className={cn(TABLE_CELL, 'font-medium text-foreground')}>{r.account.name}</td>
                <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{rs(amount)}</td>
                <td className={TABLE_CELL}>
                  <Meter value={total > 0 ? (amount / total) * 100 : 0} tone={tone === 'good' ? 'emerald' : 'amber'} />
                </td>
              </tr>
            );
          })}
          <tr className="border-t-2 border-border bg-muted/40">
            <td className={cn(TABLE_CELL, 'pl-4 text-[11px] font-bold uppercase tracking-wide text-muted-foreground')} colSpan={2}>{title} total</td>
            <td className={cn(TABLE_CELL, 'text-right text-[12px] font-bold tabular-nums text-foreground')} colSpan={2}>{rs(total)}</td>
          </tr>
        </Table>
      )}
    </div>
  );
}

export default function ProfitLossScreen() {
  const { entries } = useAccounting();
  const periods = useMemo(() => generateDateFilters(CHECKPOINTS, getOldestOrderAge()), []);
  const [period, setPeriod] = useState<PeriodOption | null>(null);
  const opt = period ?? periods[periods.length - 1] ?? periods[0];
  const days = useMemo(() => new Set(windowDays(opt.startOffset, opt.endOffset)), [opt]);

  const pl = useMemo(() => profitLoss(entries, days), [entries, days]);
  const margin = pl.revenueTotal > 0 ? Math.round((pl.net / pl.revenueTotal) * 1000) / 10 : null;
  const posted = entries.filter((e) => days.has(e.date)).length;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Revenue" value={rs(pl.revenueTotal)} hint="Credits to revenue accounts, net of any debit movements" icon={TrendingUp} tone="good" />
        <Metric label="Expenses" value={rs(pl.expenseTotal)} hint="Debits to cost and expense accounts (5000–7999)" icon={TrendingDown} tone="warn" />
        <Metric label="Net profit" value={rs(pl.net)} hint={pl.net >= 0 ? 'Revenue less expenses for the window' : 'The window costs more than it earns'} icon={Wallet} tone={pl.net >= 0 ? 'good' : 'bad'} />
        <Metric label="Margin" value={margin === null ? '—' : `${margin}%`} hint={`${posted} posted ${posted === 1 ? 'entry' : 'entries'} in this window`} icon={Percent} tone={margin !== null && margin < 0 ? 'bad' : 'neutral'} />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel
          title="Profit & loss"
          subtitle="Derived from posted journal entries only — the ledger never caches this, so it cannot drift."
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
          className="min-h-0"
          bodyClassName="flex min-h-0 flex-col"
        >
          {posted === 0 ? (
            <EmptyState
              icon={Wallet}
              title="No journal postings in this window"
              description="A P&L built from nothing would be fiction. Import the settled days from the Journal tab, then this prints revenue less expenses for real."
            />
          ) : (
            <Scroll className="flex-1 p-3">
              <Section
                title="Revenue"
                rows={pl.revenueRows}
                amountOf={(r) => r.credit - r.debit}
                total={pl.revenueTotal}
                tone="good"
              />
              <Section
                title="Expenses"
                rows={pl.expenseRows}
                amountOf={(r) => r.debit - r.credit}
                total={pl.expenseTotal}
                tone="bad"
              />
              <div className="mt-2 flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-3">
                <p className="text-[12px] font-bold uppercase tracking-[0.08em] text-muted-foreground">Net {pl.net >= 0 ? 'profit' : 'loss'}</p>
                <p className={cn('text-[16px] font-bold tabular-nums', pl.net >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300')}>{rs(pl.net)}</p>
              </div>
            </Scroll>
          )}
        </Panel>

        <Panel title="What this is, and is not" className="shrink-0">
          <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-relaxed text-muted-foreground">
            <p><span className="font-semibold text-foreground">Revenue</span> is every credit to a revenue-type account (4000s), net of refund-like debits against them. <span className="font-semibold text-foreground">Expenses</span> is every debit to a cost or expense account (5000–7000s).</p>
            <p>It differs from the Financials tab on purpose: Financials counts cash collected less cash spent, while this counts what has been <span className="font-semibold text-foreground">posted</span> to the journal. A day never imported shows here as zero, and that is the honest answer.</p>
            <p>Balance-sheet items (drawings, retained profit) and depreciation would extend this the same way — derived from posted entries — and arrive with their own screens.</p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
