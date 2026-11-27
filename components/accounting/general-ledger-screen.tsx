'use client';

// Accounting ▸ General Ledger.
//
// One account's movements over the selected window, oldest first, with a running
// balance in the account's normal direction. Entirely derived from posted journal
// entries at render time — there is no stored balance anywhere to drift.

import { useMemo, useState } from 'react';
import { FileBarChart, TrendingDown, TrendingUp } from 'lucide-react';
import {
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Scroll,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import { ledgerRows, useAccounting } from '@/lib/accounting-store';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney, getOldestOrderAge } from '@/lib/pos-store';
import { CHECKPOINTS, generateDateFilters, type PeriodOption } from '@/lib/date-filters';
import { cn } from '@/lib/utils';

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const ledgerColumns: TableColumn[] = [
  { label: 'Day', width: 116 },
  { label: 'Entry', width: 280 },
  { label: 'Line memo', width: 220 },
  { label: 'Source', width: 170 },
  { label: 'Debit', width: 132, align: 'right' },
  { label: 'Credit', width: 132, align: 'right' },
  { label: 'Running', width: 148, align: 'right' },
];

export default function GeneralLedgerScreen() {
  const { entries, accounts, costCentres } = useAccounting();
  const leaves = useMemo(() => accounts.filter((a) => !a.isHeader), [accounts]);

  const periods = useMemo(() => generateDateFilters(CHECKPOINTS, getOldestOrderAge()), []);
  const [period, setPeriod] = useState<PeriodOption | null>(null);
  const opt = period ?? periods[periods.length - 1] ?? periods[0];
  const days = useMemo(() => new Set(windowDays(opt.startOffset, opt.endOffset)), [opt]);

  const [accountCode, setAccountCode] = useState<string>('');
  const activeCode = accountCode || leaves[0]?.code || '';
  const account = leaves.find((a) => a.code === activeCode);

  const rows = useMemo(() => ledgerRows(entries, activeCode, days), [entries, activeCode, days]);
  const debit = rows.reduce((s, r) => s + r.line.debit, 0);
  const credit = rows.reduce((s, r) => s + r.line.credit, 0);
  const centreName = (id: string | null) => (id ? costCentres.find((c) => c.id === id)?.name ?? id : null);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Movements" value={rows.length} hint={`${account ? `${account.code} ${account.name}` : 'no account'} · ${opt.label}`} icon={FileBarChart} />
        <Metric label="Debited" value={rs(debit)} hint="Sum of debit lines in the window" icon={TrendingUp} />
        <Metric label="Credited" value={rs(credit)} hint="Sum of credit lines in the window" icon={TrendingDown} />
        <Metric
          label="Closing balance"
          value={rows.length ? rs(rows[rows.length - 1].running) : '—'}
          hint={rows.length ? 'Window movement only — no balance is carried or stored' : 'Nothing posted in this window'}
          icon={FileBarChart}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel
          title={account ? `${account.code} — ${account.name}` : 'General ledger'}
          subtitle="Derived live from posted entries for the selected window; nothing is cached."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="gl-account" className="sr-only">Account</label>
              <select id="gl-account" value={activeCode} onChange={(e) => setAccountCode(e.target.value)} className={cn(FIELD, 'max-w-[220px]')}>
                {leaves.map((a) => (
                  <option key={a.code} value={a.code}>{a.code} — {a.name}</option>
                ))}
              </select>
              <div role="group" aria-label="Period" className="flex rounded-lg border border-border p-0.5">
                {periods.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPeriod(p)}
                    aria-pressed={opt.id === p.id}
                    className={cn('rounded-md px-2 py-1 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none', opt.id === p.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground')}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          }
          className="min-h-0 flex-1"
        >
          {rows.length === 0 ? (
            <EmptyState
              icon={FileBarChart}
              title={`No movements on ${account?.name ?? 'this account'} in this window`}
              description="Pick another account on the right, widen the period, or post the first entry from the Journal tab."
            />
          ) : (
            <Table columns={ledgerColumns} caption={`Ledger for ${account?.name ?? activeCode}`} ariaLabel="General ledger">
              {rows.map((r) => (
                <tr key={`${r.entry.id}`} className={TABLE_ROW}>
                  <td className={cn(TABLE_CELL, 'pl-4 tabular-nums text-foreground')} title={new Date(r.entry.createdAt).toLocaleString()}>{r.entry.date}</td>
                  <td className={cn(TABLE_CELL, 'truncate text-foreground')} title={r.entry.memo}>{r.entry.memo}</td>
                  <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>
                    {r.line.memo || '—'}
                    {centreName(r.line.costCentreId) && <span className="ml-1 text-[10px] text-muted-foreground">· {centreName(r.line.costCentreId)}</span>}
                  </td>
                  <td className={cn(TABLE_CELL, 'font-mono text-[10.5px] text-muted-foreground')} title={r.line.costCentreId ? `centre ${r.line.costCentreId}` : undefined}>
                    {r.entry.sourceRef ?? 'manual'}
                  </td>
                  <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{r.line.debit ? rs(r.line.debit) : '—'}</td>
                  <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{r.line.credit ? rs(r.line.credit) : '—'}</td>
                  <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums text-foreground')}>{rs(r.running)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Panel>

        <Panel title="Accounts" subtitle="Click to read that ledger. Figures are window movement, not stored balances.">
          <Scroll className="flex-1 p-2">
            {leaves.map((a) => {
              const hit = entries.filter((e) => days.has(e.date)).some((e) => e.lines.some((l) => l.accountId === a.code));
              return (
                <button
                  key={a.code}
                  type="button"
                  onClick={() => setAccountCode(a.code)}
                  className={cn(
                    'mb-1 flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors motion-reduce:transition-none last:mb-0',
                    a.code === activeCode ? 'border-indigo-400 bg-indigo-50/60 dark:border-indigo-700 dark:bg-indigo-950/40' : 'border-border hover:bg-muted/50',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-medium text-foreground">{a.name}</span>
                    <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">{a.code}</span>
                  </span>
                  {hit && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" aria-hidden="true" />}
                </button>
              );
            })}
          </Scroll>
        </Panel>
      </div>
    </div>
  );
}
