'use client';

// Accounting ▸ Chart of Accounts.
//
// The fixture screen: the seeded PKR-restaurant chart, the venue's own accounts
// added beneath it, cost-centre names, and period close/reopen. Every balance
// shown is DERIVED from posted journal entries for all time — this screen stores
// no number. It says plainly at the top that no transactions are seeded, because
// that distinction is the whole point of the module.

import { useMemo, useState } from 'react';
import { Lock, CircleCheck, Layers3, Plus } from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  FIELD,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  EmptyState,
  type TableColumn,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
} from '@/components/shared/module-ui';
import {
  addAccount,
  addCostCentre,
  closePeriod,
  reopenPeriod,
  trialBalance,
  useAccounting,
  type AccountType,
} from '@/lib/accounting-store';
import { formatMoney } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const TYPE_LABEL: Record<AccountType, string> = {
  asset: 'Asset',
  liability: 'Liability',
  revenue: 'Revenue',
  expense: 'Expense',
};

const treeColumns: TableColumn[] = [
  { label: 'Code', width: 84 },
  { label: 'Account', width: 320 },
  { label: 'Type', width: 110 },
  { label: 'Debits', width: 140, align: 'right' },
  { label: 'Credits', width: 140, align: 'right' },
  { label: 'Net', width: 140, align: 'right' },
];

export default function ChartOfAccountsScreen() {
  const { accounts, entries, closedPeriods, costCentres } = useAccounting();
  const [form, setForm] = useState({ code: '', name: '', type: 'expense' as AccountType, isHeader: false, parentCode: '' });
  const [centreName, setCentreName] = useState('');
  const [month, setMonth] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // All-time movement per account, derived fresh on every render — a stored
  // balance here would be a second version of money, which is what broke every
  // other "accounting" attempt at a till.
  const tb = useMemo(() => trialBalance(entries, null), [entries]);
  const byCode = useMemo(() => new Map(tb.rows.map((r) => [r.account.code, r])), [tb]);
  const leaves = accounts.filter((a) => !a.isHeader).length;

  function submitAccount(e: React.FormEvent) {
    e.preventDefault();
    const out = addAccount({
      code: form.code,
      name: form.name,
      type: form.type,
      isHeader: form.isHeader,
      parentCode: form.isHeader ? null : form.parentCode || null,
    });
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'Could not add that account.' });
    setFeedback({ kind: 'ok', text: `${form.code} ${form.name.trim()} added to the chart.` });
    setForm({ code: '', name: '', type: 'expense', isHeader: false, parentCode: '' });
  }

  const label = (kind: 'ok' | 'bad') =>
    kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300';

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Posting accounts" value={leaves} hint={`${accounts.length - leaves} group headers structure the chart`} icon={Layers3} />
        <Metric label="Journal entries" value={entries.length} hint="Posted by the venue or imported from operations — none are seeded" icon={Lock} />
        <Metric label="Total debits" value={rs(tb.debitTotal)} hint="All time, derived from posted lines" icon={CircleCheck} tone={tb.balanced ? 'good' : 'bad'} />
        <Metric label="Total credits" value={rs(tb.creditTotal)} hint={tb.balanced ? 'Debits equal credits to the paisa' : 'Out of balance — a posted entry is wrong'} icon={CircleCheck} tone={tb.balanced ? 'good' : 'bad'} />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Panel
          title="Chart of accounts"
          subtitle="The chart is a fixture — seeded because every PKR restaurant needs these accounts. Entries and balances are never seeded; they only come from postings."
          className="min-h-0 flex-1"
        >
          {accounts.length === 0 ? (
            <EmptyState icon={Layers3} title="No accounts" description="Add the first account with the form beside this list." />
          ) : (
            <Table columns={treeColumns} caption="Chart of accounts with all-time movements" ariaLabel="Chart of accounts">
              {[...accounts]
                .sort((a, b) => (a.code < b.code ? -1 : 1))
                .map((a) => {
                  const row = byCode.get(a.code);
                  const net = (row?.debit ?? 0) - (row?.credit ?? 0);
                  if (a.isHeader) {
                    return (
                      <tr key={a.code} className={cn(TABLE_ROW, 'bg-muted/40')}>
                        <td className={cn(TABLE_CELL, 'pl-4 font-mono text-[11px] font-bold tabular-nums text-muted-foreground')}>{a.code}</td>
                        <td className={cn(TABLE_CELL, 'font-bold uppercase tracking-[0.06em] text-foreground')}>{a.name}</td>
                        <td className={TABLE_CELL}><StatusChip tone="idle" label={TYPE_LABEL[a.type]} /></td>
                        <td colSpan={3} className={cn(TABLE_CELL, 'text-[11px] italic text-muted-foreground')}>Header — postings go to the accounts beneath it</td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={a.code} className={TABLE_ROW}>
                      <td className={cn(TABLE_CELL, 'pl-4 font-mono text-[11px] tabular-nums text-muted-foreground')}>{a.code}</td>
                      <td className={cn(TABLE_CELL, 'font-medium text-foreground')}>{a.name}</td>
                      <td className={cn(TABLE_CELL, 'text-[11px] text-muted-foreground')}>{TYPE_LABEL[a.type]}</td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{row?.debit ? rs(row.debit) : <span className="text-muted-foreground">—</span>}</td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{row?.credit ? rs(row.credit) : <span className="text-muted-foreground">—</span>}</td>
                      <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums', net < 0 ? 'text-amber-700 dark:text-amber-300' : 'text-foreground')}>
                        {row ? rs(net) : <span className="text-muted-foreground">—</span>}
                      </td>
                    </tr>
                  );
                })}
            </Table>
          )}
        </Panel>

        <Scroll className="flex min-h-0 flex-col gap-3">
          <Panel title="Add an account" subtitle="Venue-specific accounts slot under the seeded group headers.">
            <form onSubmit={submitAccount} className="flex flex-col gap-3 p-4">
              <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-2">
                <div>
                  <label htmlFor="coa-code" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Code</label>
                  <input id="coa-code" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="6600" className={cn(FIELD, 'w-full tabular-nums')} inputMode="numeric" />
                </div>
                <div>
                  <label htmlFor="coa-name" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Name</label>
                  <input id="coa-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Bin / sanitation" className={cn(FIELD, 'w-full')} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="coa-type" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Type</label>
                  <select id="coa-type" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as AccountType }))} className={cn(FIELD, 'w-full')}>
                    {(Object.keys(TYPE_LABEL) as AccountType[]).map((t) => (
                      <option key={t} value={t}>{TYPE_LABEL[t]}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="coa-parent" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Group header</label>
                  <select id="coa-parent" value={form.parentCode} disabled={form.isHeader} onChange={(e) => setForm((f) => ({ ...f, parentCode: e.target.value }))} className={cn(FIELD, 'w-full')}>
                    <option value="">No parent</option>
                    {accounts.filter((a) => a.isHeader).map((a) => (
                      <option key={a.code} value={a.code}>{a.code} — {a.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <label htmlFor="coa-header" className="flex items-center gap-2 text-[12px] text-foreground">
                <input id="coa-header" type="checkbox" checked={form.isHeader} onChange={(e) => setForm((f) => ({ ...f, isHeader: e.target.checked }))} className="h-3.5 w-3.5 rounded border-border" />
                This is a group header (takes no postings)
              </label>
              <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add account
              </button>
            </form>
          </Panel>

          <Panel title="Cost centres" subtitle="Labels for who a cost belongs to — the rollup lives on the Cost Centres screen.">
            <div className="flex flex-col gap-3 p-4">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const out = addCostCentre(centreName);
                  if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'Could not add that centre.' });
                  setFeedback({ kind: 'ok', text: `Cost centre "${centreName.trim()}" added.` });
                  setCentreName('');
                }}
              >
                <label htmlFor="coa-centre" className="sr-only">New cost centre name</label>
                <input id="coa-centre" value={centreName} onChange={(e) => setCentreName(e.target.value)} placeholder="e.g. Courtyard" className={cn(FIELD, 'min-w-0 flex-1')} />
                <button type="submit" disabled={!centreName.trim()} className={BTN_PRIMARY}>Add</button>
              </form>
              <ul className="flex flex-wrap gap-1.5">
                {costCentres.map((c) => (
                  <li key={c.id}>
                    <StatusChip tone={c.active ? 'good' : 'idle'} label={c.name} />
                  </li>
                ))}
              </ul>
            </div>
          </Panel>

          <Panel title="Closed periods" subtitle="Nothing posts into a closed month — exactly what the Journal screen will refuse.">
            <div className="flex flex-col gap-3 p-4">
              {closedPeriods.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {closedPeriods.map((m) => (
                    <li key={m} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 py-0.5 pl-2.5 pr-1 text-[11px] font-semibold tabular-nums text-foreground">
                      {m}
                      <button type="button" onClick={() => reopenPeriod(m)} className={cn(BTN_GHOST, 'h-6 px-2 text-[10px]')} aria-label={`Reopen ${m}`}>
                        Reopen
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-muted-foreground">No period is closed. Every posted month stays open to corrections.</p>
              )}
              <Toolbar>
                <label htmlFor="coa-month" className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Close month</label>
                <input id="coa-month" value={month} onChange={(e) => setMonth(e.target.value)} placeholder="2026-11" className={cn(FIELD, 'w-28 tabular-nums')} />
                <button
                  type="button"
                  className={BTN_GHOST}
                  onClick={() => {
                    const out = closePeriod(month);
                    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'Could not close that period.' });
                    setFeedback({ kind: 'ok', text: `${month} is closed — the journal will refuse postings dated inside it.` });
                    setMonth('');
                  }}
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Close
                </button>
              </Toolbar>
            </div>
          </Panel>

          <p role="status" aria-live="polite" className="min-h-[16px] px-1 text-[11px] leading-relaxed">
            {feedback && <span className={label(feedback.kind)}>{feedback.text}</span>}
          </p>
        </Scroll>
      </div>
    </div>
  );
}
