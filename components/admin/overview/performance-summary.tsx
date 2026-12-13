'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTransactions } from '@/lib/inventory-store';
import { canApprove, useSession } from '@/lib/session-store';
import { businessDateOf, formatMoney, type PosOrder } from '@/lib/pos-store';
import { givenBackOf, type FinanceDayRow } from '@/lib/finance-rollup';
import { customerMix } from '@/lib/overview-metrics';
import { localDayOf } from '@/lib/report-queries';
import { CONSUMPTION, LOSS, pctChange } from '@/lib/expense-model';
import { OverviewTabLink, CardFrame, OverviewStat, formatKpiMoney } from './shell';

type Totals = Omit<FinanceDayRow, 'day'>;
const TARGET_KEY = 'pos:overview-daily-sales-target';

export function PerformanceSummary({ orders, days, previousDays, totals, previous }: {
  orders: PosOrder[]; days: string[]; previousDays: string[];
  totals: Totals; previous: Totals;
}) {
  const transactions = useTransactions();
  const session = useSession();
  const maySetTarget = Boolean(session && canApprove(session.role));
  const [target, setTarget] = useState(0);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const read = () => {
      try {
        const value = Number(localStorage.getItem(TARGET_KEY));
        setTarget(Number.isFinite(value) && value > 0 ? value : 0);
      } catch { /* Storage can be disabled. */ }
    };
    read();
    window.addEventListener('storage', read);
    return () => window.removeEventListener('storage', read);
  }, []);
  const data = useMemo(() => {
    const window = new Set(days);
    const priorWindow = new Set(previousDays);
    const current = orders.filter((o) => o.status !== 'CANCELLED' && window.has(businessDateOf(o.createdAt)));
    const prior = orders.filter((o) => o.status !== 'CANCELLED' && priorWindow.has(businessDateOf(o.createdAt)));
    const profit = (tickets: PosOrder[], period: string[], expenses: number) => {
      const dates = new Set(period);
      const stockCost = transactions.reduce((sum, txn) => {
        if (!dates.has(localDayOf(txn.timestamp) ?? '') || (!CONSUMPTION.has(txn.type) && !LOSS.has(txn.type))) return sum;
        return sum + Math.abs(txn.totalCost || 0);
      }, 0);
      return tickets.reduce((sum, o) => sum + (o.subtotal || o.total || 0) - (o.discount?.amount || 0) - givenBackOf(o), 0)
        - stockCost - expenses;
    };
    const outstanding = current.map((o) => {
      if (o.status !== 'UNPAID' && o.status !== 'PARTIAL') return 0;
      return Math.max(0, o.total - (o.cash || 0) - (o.card || 0) - (o.online || 0) - (o.paidCredit || 0));
    });
    return {
      profit: profit(current, days, totals.expenses),
      priorProfit: profit(prior, previousDays, previous.expenses),
      due: outstanding.reduce((sum, amount) => sum + amount, 0),
      dueCount: outstanding.filter((amount) => amount > 0).length,
      mix: customerMix(orders, window),
    };
  }, [orders, days, previousDays, totals, previous, transactions]);
  const periodTarget = target * days.length;
  const progress = periodTarget ? totals.gross / periodTarget * 100 : 0;
  const cardClass = 'col-span-12 @3xl:col-span-6 @6xl:col-span-4 h-[200px] [&>[data-slot=card-content]]:min-h-0 [&>[data-slot=card-content]]:overflow-auto';

  return (
    <div className="grid grid-cols-12" style={{ rowGap: 16, columnGap: 12 }}>
      <CardFrame title={<OverviewTabLink tab="fin-revenue">Net profit</OverviewTabLink>} sub="Based on recorded costs" className={cardClass} bodyClassName="px-4 py-3 [&_.overview-stat]:min-h-[112px] [&_.overview-stat]:justify-center [&_.overview-stat]:gap-3.5 [&_.overview-stat_p]:mt-0">
        <OverviewStat
          label="Net profit"
          value={formatKpiMoney(data.profit)}
          valueClassName={data.profit < 0 ? 'text-red-600 dark:text-red-400' : data.profit > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground'}
          hint="Sales less discounts, returns and costs"
        />
      </CardFrame>
      <CardFrame title={<OverviewTabLink tab="receivables">Outstanding payments</OverviewTabLink>} sub="Selected period" className={cardClass} bodyClassName="px-4 py-3 [&_.overview-stat]:min-h-[112px] [&_.overview-stat]:justify-center [&_.overview-stat]:gap-3.5 [&_.overview-stat_p]:mt-0">
        <OverviewStat label="Still to collect" value={formatKpiMoney(data.due)} hint={`${data.dueCount} unpaid or partially paid tickets`} />
      </CardFrame>
      <CardFrame title={<OverviewTabLink tab="customers">Customer summary</OverviewTabLink>} sub="Tickets by customer history" className={cardClass} bodyClassName="px-4 py-3 [&_.overview-stat]:min-h-[112px] [&_.overview-stat]:justify-center [&_.overview-stat]:gap-3.5 [&_.overview-stat_p]:mt-0">
        <div className="grid grid-cols-1 gap-2 @sm/overview-card:grid-cols-3 [&>div]:border [&>div]:border-border [&>div]:bg-card [&>div]:p-3">
          <OverviewStat label="New" value={String(data.mix.newTickets)} hint="First seen in period" />
          <OverviewStat label="Returning" value={String(data.mix.returningTickets)} hint="Seen before period" />
          <OverviewStat label="Unidentified" value={String(data.mix.unidentified)} hint="No phone recorded" />
        </div>
      </CardFrame>
      <CardFrame title="Sales target" sub="Daily target × selected days" className="col-span-12 @3xl:col-span-6 @6xl:col-span-5 h-[224px] [&>[data-slot=card-content]]:min-h-0 [&>[data-slot=card-content]]:overflow-auto">
        {editing ? (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (!maySetTarget) return;
            const value = Number(draft);
            if (!Number.isFinite(value) || value <= 0) { setError('Enter an amount greater than zero.'); return; }
            try {
              localStorage.setItem(TARGET_KEY, String(value));
              setTarget(value);
              setEditing(false);
              setError('');
            } catch { setError('The target could not be saved.'); }
          }}>
            <label className="grid min-w-0 max-w-full gap-1 text-xs">Daily sales target
              <input type="number" min="0.01" step="0.01" required value={draft} onChange={(event) => setDraft(event.target.value)} className="min-w-0 w-full rounded-md border border-input bg-background px-2 py-1.5" />
            </label>
            <button className="rounded-md border border-border px-3 py-1.5 text-xs" type="submit">Save</button>
            <button className="px-2 py-1.5 text-xs" type="button" onClick={() => { setEditing(false); setError(''); }}>Cancel</button>
            {error && <p role="alert" className="w-full text-xs text-destructive">{error}</p>}
          </form>
        ) : (
          <div className="flex min-h-[112px] flex-col justify-center rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-lg font-semibold tabular-nums">{target ? `${Math.round(progress)}% reached` : 'Target not set'}</p>
              {maySetTarget && <button type="button" className="rounded-md border border-border px-3 py-1.5 text-xs" onClick={() => { setDraft(target ? String(target) : ''); setEditing(true); }}>Set target</button>}
            </div>
            {target > 0 && <>
              <div role="progressbar" aria-label="Sales target progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(progress))} className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-foreground" style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} />
              </div>
              <p className="mt-2 text-xs tabular-nums text-muted-foreground">{formatMoney(totals.gross)} of {formatMoney(periodTarget)} · {days.length} days</p>
            </>}
          </div>
        )}
      </CardFrame>
      <CardFrame title={<OverviewTabLink tab="analytics">Period comparison</OverviewTabLink>} sub="Versus previous equal period" className="col-span-12 @3xl:col-span-12 @6xl:col-span-7 h-[224px] [&>[data-slot=card-content]]:min-h-0 [&>[data-slot=card-content]]:overflow-auto" bodyClassName="flex flex-1 px-4 py-3">
        <dl className="grid flex-1 auto-rows-fr overflow-hidden rounded-lg border border-border text-xs">
          {[
            { name: 'Sales', value: totals.gross, before: previous.gross, money: true },
            { name: 'Orders', value: totals.tickets, before: previous.tickets, money: false },
            { name: 'Net profit', value: data.profit, before: data.priorProfit, money: true },
          ].map((row) => (
            <div key={row.name} className="grid grid-cols-3 items-stretch divide-x divide-border border-b border-border text-left last:border-b-0 [&>dt]:flex [&>dt]:items-center [&>dt]:justify-start [&>dt]:px-2 @sm/overview-card:[&>dt]:px-4 [&>dt]:py-2 [&>dd]:flex [&>dd]:items-center [&>dd]:justify-start [&>dd]:px-2 @sm/overview-card:[&>dd]:px-4 [&>dd]:py-2">
              <dt>{row.name}</dt>
              <dd className="font-semibold tabular-nums">{row.money ? formatKpiMoney(row.value) : row.value}</dd>
              <dd className="tabular-nums text-muted-foreground" title={`Previous: ${row.money ? formatMoney(row.before) : row.before}`}>{pctChange(row.value, row.before) || (row.value === 0 ? 'No change' : 'No prior baseline')}</dd>
            </div>
          ))}
        </dl>
      </CardFrame>
    </div>
  );
}
