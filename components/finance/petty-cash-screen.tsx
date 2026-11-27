'use client';

// Finance ▸ Petty Cash — the float in the box, and where it went.
//
// The float is a payment channel, not a second profit and loss. So a payout here
// writes an ordinary Expense line in the same call: the milk appears in the
// expense report exactly once, and this screen answers the other question — how
// much physical cash is sitting in the box right now.
//
// Opening and top-up post nothing, because they move money between the bank and
// the box rather than spending it. A payout's amount is not editable here: the
// expense line it posted is the record of the money, and that line is edited
// where it lives (Finance ▸ Expenses). Deleting a payout takes its expense line
// with it, so a mistyped entry cannot leave an orphan cost behind.

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Plus, Scale, SearchX, Trash2, WalletCards } from 'lucide-react';
import {
  FINANCE_TABLE_CELL,
  FINANCE_TABLE_ROW,
  FinanceEmptyState,
  FinanceMetric,
  FinancePanel,
  FinanceTable,
  FinanceToolbar,
} from '@/components/finance/finance-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import {
  ActionCell,
  ActionIconBtn,
  Badge,
  FieldLabel,
  Input,
  Select,
  money,
} from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { isDayInListWindow, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { pettyTotals } from '@/lib/finance-settlement';
import {
  deletePettyMovement,
  savePettyMovement,
  useExpenseCategories,
  usePettyMovements,
  type PettyMovement,
} from '@/lib/inventory-store';

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [124, 116, 300, 168, 152, 124, 132, 124, 96];

const KIND_BADGE: Record<PettyMovement['kind'], string> = {
  Opening: 'bg-muted text-[10px] font-semibold text-muted-foreground',
  'Top-up': 'bg-indigo-50 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  Payout: 'bg-amber-50 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
};

const dayLabel = (iso: string) => {
  const ms = Date.parse(`${iso}T00:00:00`);
  return Number.isNaN(ms)
    ? iso
    : new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const signed = (m: PettyMovement) => (m.kind === 'Payout' ? -m.amount : m.amount);

/** Float remaining after each movement, oldest first — the running balance line. */
function prefixFloats(rows: PettyMovement[]): number[] {
  const out = rows.map(() => 0);
  for (let i = 0; i < rows.length; i += 1) {
    out[i] = +((i === 0 ? 0 : out[i - 1]) + signed(rows[i])).toFixed(2);
  }
  return out;
}

interface Draft {
  date: string;
  kind: PettyMovement['kind'];
  amount: string;
  description: string;
  category: string;
  vendor: string;
}

export default function PettyCashScreen({ range }: { range: RangeId }) {
  const movements = usePettyMovements();
  const categoryDefs = useExpenseCategories();

  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all');
  const [form, setForm] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const liveCategories = useMemo(
    () => categoryDefs.filter((c) => c.active).map((c) => c.name),
    [categoryDefs],
  );

  /** Oldest first, so each row's "float after" is the box as it stood then. */
  const chronological = useMemo(
    () => [...movements].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id),
    [movements],
  );

  const withBalance = useMemo(
    () => {
      const floats = prefixFloats(chronological);
      return chronological.map((movement, i) => ({ movement, floatAfter: floats[i] }));
    },
    [chronological],
  );

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...withBalance]
      .reverse()
      .filter(({ movement: m }) => {
        if (!isDayInListWindow(m.date, range)) return false;
        if (scope === 'in' && m.kind === 'Payout') return false;
        if (scope === 'out' && m.kind !== 'Payout') return false;
        if (!q) return true;
        return [m.description, m.category, m.vendor].some((v) => (v || '').toLowerCase().includes(q));
      });
  }, [withBalance, query, scope, range]);

  const totals = useMemo(() => {
    const all = pettyTotals(movements);
    const inPeriod = movements.filter((m) => isDayInListWindow(m.date, range));
    const paid = inPeriod.filter((m) => m.kind === 'Payout');
    return {
      balance: all.balance,
      inPeriod: +inPeriod.filter((m) => m.kind !== 'Payout').reduce((t, m) => t + m.amount, 0).toFixed(2),
      outPeriod: +paid.reduce((t, m) => t + m.amount, 0).toFixed(2),
      payoutCount: paid.length,
    };
  }, [movements, range]);

  const isFiltered = query.trim() !== '' || scope !== 'all';
  const periodLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  useEffect(
    () =>
      registerExportProvider('petty-cash', () => ({
        filename: 'petty-cash',
        headers: ['Date', 'Kind', 'Description', 'Category', 'Vendor', 'Amount', 'Float after', 'Logged by', 'Expense line'],
        rows: listed.map(({ movement: m, floatAfter }) => [
          m.date,
          m.kind,
          m.description,
          m.category ?? '',
          m.vendor ?? '',
          m.kind === 'Payout' ? -m.amount : m.amount,
          floatAfter,
          m.by,
          m.expenseId ?? '',
        ]),
      })),
    [listed],
  );

  const openForm = () => {
    setStatus(null);
    setForm({
      date: new Date().toISOString().slice(0, 10),
      kind: 'Payout',
      amount: '',
      description: '',
      category: liveCategories[0] ?? 'Petty cash',
      vendor: '',
    });
  };

  const submit = () => {
    if (!form) return;
    const res = savePettyMovement({
      date: form.date,
      kind: form.kind,
      amount: Number(form.amount),
      description: form.description,
      category: form.kind === 'Payout' ? form.category : undefined,
      vendor: form.kind === 'Payout' ? form.vendor : undefined,
    });
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not log that movement.' });
      return;
    }
    setStatus({
      ok: true,
      text:
        form.kind === 'Payout'
          ? `Payout of ${money(Number(form.amount))} logged — it also posted an expense line, so it is in the P&L once.`
          : `${form.kind} of ${money(Number(form.amount))} logged against the float.`,
    });
    setForm(null);
  };

  const remove = (m: PettyMovement) => {
    const res = deletePettyMovement(m.id);
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not remove that movement.' });
      return;
    }
    setStatus({
      ok: true,
      text:
        m.kind === 'Payout' && m.expenseId != null
          ? `Payout removed, and expense line #${m.expenseId} went with it.`
          : `${m.kind} of ${money(m.amount)} removed from the float.`,
    });
  };

  const kpis = [
    {
      label: 'Float in the box',
      value: money(totals.balance),
      delta: '',
      positive: totals.balance >= 0,
      hint: `All records · ${movements.length} movements on record`,
      icon: Scale,
    },
    {
      label: 'Topped up in period',
      value: money(totals.inPeriod),
      delta: '',
      positive: true,
      hint: `${periodLabel} · opening float and bank top-ups`,
      icon: ArrowDownLeft,
    },
    {
      label: 'Paid out in period',
      value: money(totals.outPeriod),
      delta: '',
      positive: true,
      hint: `${periodLabel} · ${totals.payoutCount} payouts posted as expenses`,
      icon: ArrowUpRight,
    },
    {
      label: 'Float overdrawn',
      value: totals.balance < 0 ? 'Yes' : 'No',
      delta: '',
      positive: totals.balance >= 0,
      hint: 'All records · more paid out than the box was given',
      icon: AlertTriangle,
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="grid w-full shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((c) => (
          <FinanceMetric key={c.label} {...c} />
        ))}
      </div>

      <FinanceToolbar>
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search description, category or vendor…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/15"
        />
        <FilterSelect
          label="Direction"
          hideLabel
          value={scope}
          onChange={setScope}
          selectClassName="w-44 shrink-0"
          options={[
            { value: 'all', label: 'In and out' },
            { value: 'in', label: 'Money in' },
            { value: 'out', label: 'Payouts only' },
          ]}
        />
        <ActionIconBtn label="Log a float movement" tone="primary" onClick={openForm} className="ml-auto">
          <Plus />
          <span>Log movement</span>
        </ActionIconBtn>
      </FinanceToolbar>

      {form && (
        <FinancePanel className="shrink-0" bodyClassName="p-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <FieldLabel>Date</FieldLabel>
              <Input aria-label="Movement date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Kind</FieldLabel>
              <Select
                aria-label="Movement kind"
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value as PettyMovement['kind'] })}
                className="w-36"
              >
                <option value="Payout">Payout</option>
                <option value="Top-up">Top-up</option>
                <option value="Opening">Opening</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Amount</FieldLabel>
              <Input
                type="number"
                aria-label="Movement amount"
                min={0}
                step="0.01"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className="w-32"
              />
            </div>
            <div className="flex min-w-[220px] flex-1 flex-col gap-1">
              <FieldLabel>What it was for</FieldLabel>
              <Input
                aria-label="Movement description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="e.g. Ice for the display case"
              />
            </div>
            {form.kind === 'Payout' && (
              <>
                <div className="flex flex-col gap-1">
                  <FieldLabel>Expense category</FieldLabel>
                  <Select aria-label="Expense category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-52">
                    {liveCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <FieldLabel>Paid to</FieldLabel>
                  <Input aria-label="Paid to" value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="optional" className="w-44" />
                </div>
              </>
            )}
            <div className="flex items-center gap-1.5">
              <ActionIconBtn label="Save this movement" tone="primary" onClick={submit}>
                <span>Save</span>
              </ActionIconBtn>
              <ActionIconBtn
                label="Cancel"
                onClick={() => {
                  setForm(null);
                  setStatus(null);
                }}
              >
                <span>Cancel</span>
              </ActionIconBtn>
            </div>
          </div>
          {form.kind === 'Payout' && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              A payout also writes an expense line, so it reaches the P&L once — not twice.
            </p>
          )}
        </FinancePanel>
      )}

      {status && (
        <p role="status" className={`shrink-0 text-[12px] ${status.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive'}`}>
          {status.text}
        </p>
      )}

      <FinancePanel
        title="Float movements"
        subtitle={`${periodLabel} · running float uses the full movement history`}
        className="min-h-[280px] flex-1"
        bodyClassName="overflow-hidden"
      >
        <FinanceTable
          columns={[
            { label: 'Date', width: COL_W[0], align: 'left' },
            { label: 'Kind', width: COL_W[1], align: 'center' },
            { label: 'Description', width: COL_W[2], align: 'left' },
            { label: 'Category', width: COL_W[3], align: 'left' },
            { label: 'Paid to', width: COL_W[4], align: 'left' },
            { label: 'Amount', width: COL_W[5], align: 'right' },
            { label: 'Float after', width: COL_W[6], align: 'right' },
            { label: 'By', width: COL_W[7], align: 'left' },
            { label: 'Actions', width: COL_W[8], align: 'right' },
          ]}
          caption="Petty cash movements and running float for the selected period"
          ariaLabel="Petty cash movement ledger"
          empty={listed.length === 0}
          className="h-full"
        >
          <tbody>
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <FinanceEmptyState
                      icon={isFiltered ? SearchX : WalletCards}
                      title={isFiltered ? 'No movement matches your filters' : 'No float movements in this period'}
                      description={
                        isFiltered
                          ? 'Try another description, category or vendor, or clear the direction filter to see the full period.'
                          : 'Set the opening float once, top it up from the bank, and log every note that leaves the box. Widen the period in the banner to see earlier movements.'
                      }
                      action={
                        isFiltered ? (
                          <ActionIconBtn
                            label="Clear movement filters"
                            onClick={() => {
                              setQuery('');
                              setScope('all');
                            }}
                          >
                            <span>Clear filters</span>
                          </ActionIconBtn>
                        ) : (
                          <ActionIconBtn label="Log the first float movement" tone="primary" onClick={openForm}>
                            <Plus />
                            <span>Log movement</span>
                          </ActionIconBtn>
                        )
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map(({ movement: m, floatAfter }) => (
                  <tr key={m.id} className={`${FINANCE_TABLE_ROW} text-center even:bg-muted/30`}>
                    <td className={`${FINANCE_TABLE_CELL} whitespace-nowrap text-left text-foreground`}>{dayLabel(m.date)}</td>
                    <td className={FINANCE_TABLE_CELL}>
                      <Badge className={KIND_BADGE[m.kind]}>{m.kind}</Badge>
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-left`}>
                      <span className="block truncate text-foreground" title={m.description}>
                        {m.description}
                      </span>
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} truncate text-left text-muted-foreground`} title={m.category ?? undefined}>
                      {m.category ?? '—'}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} truncate text-left text-muted-foreground`} title={m.vendor ?? undefined}>
                      {m.vendor ?? '—'}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-medium ${m.kind === 'Payout' ? 'text-destructive' : 'text-foreground'}`}>
                      {m.kind === 'Payout' ? '−' : '+'}
                      {money(m.amount)}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-semibold ${floatAfter < 0 ? 'text-destructive' : 'text-foreground'}`}>
                      {money(floatAfter)}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} truncate text-left text-muted-foreground`} title={m.by}>{m.by}</td>
                    <td className={FINANCE_TABLE_CELL}>
                      <ActionCell alwaysVisible className="justify-end gap-1 pr-0">
                        <ActionIconBtn label={`Remove this ${m.kind.toLowerCase()}`} tone="danger" onClick={() => remove(m)}>
                          <Trash2 />
                          <span>Delete</span>
                        </ActionIconBtn>
                      </ActionCell>
                    </td>
                  </tr>
                ))
              )}
          </tbody>
        </FinanceTable>
      </FinancePanel>
    </div>
  );
}
