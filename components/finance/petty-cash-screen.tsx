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
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Scale, Trash2 } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import {
  ActionCell,
  ActionHeaderLabel,
  ActionIconBtn,
  Badge,
  FieldLabel,
  Input,
  Select,
  money,
} from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { pettyTotals } from '@/lib/finance-settlement';
import {
  deletePettyMovement,
  savePettyMovement,
  useExpenseCategories,
  usePettyMovements,
  type PettyMovement,
} from '@/lib/inventory-store';

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [124, 116, 300, 168, 152, 124, 132, 124, 56];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

const KIND_BADGE: Record<PettyMovement['kind'], string> = {
  Opening: 'bg-gray-100 text-gray-600',
  'Top-up': 'bg-blue-100 text-blue-700',
  Payout: 'bg-amber-100 text-amber-700',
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
      hint: `${movements.length} movements on record`,
      icon: Scale,
    },
    {
      label: 'Topped up in period',
      value: money(totals.inPeriod),
      delta: '',
      positive: true,
      hint: 'opening float and bank top-ups',
      icon: ArrowDownLeft,
    },
    {
      label: 'Paid out in period',
      value: money(totals.outPeriod),
      delta: '',
      positive: true,
      hint: `${totals.payoutCount} payouts, all posted as expenses`,
      icon: ArrowUpRight,
    },
    {
      label: 'Float overdrawn',
      value: totals.balance < 0 ? 'yes' : 'no',
      delta: '',
      positive: totals.balance >= 0,
      hint: 'more paid out than the box was given',
      icon: AlertTriangle,
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search description, category or vendor…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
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
        <ActionIconBtn label="Log a float movement" tone="primary" onClick={openForm}>
          <span>Log movement</span>
        </ActionIconBtn>
      </div>

      {form && (
        <div className="shrink-0 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <FieldLabel>Date</FieldLabel>
              <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Kind</FieldLabel>
              <Select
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
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="e.g. Ice for the display case"
              />
            </div>
            {form.kind === 'Payout' && (
              <>
                <div className="flex flex-col gap-1">
                  <FieldLabel>Expense category</FieldLabel>
                  <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-52">
                    {liveCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <FieldLabel>Paid to</FieldLabel>
                  <Input value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="optional" className="w-44" />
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
            <p className="mt-2 text-[11px] text-gray-500">
              A payout also writes an expense line, so it reaches the P&L once — not twice.
            </p>
          )}
        </div>
      )}

      {status && (
        <p role="status" className={`shrink-0 text-[12px] ${status.ok ? 'text-emerald-700' : 'text-red-600'}`}>
          {status.text}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            className={`w-full border-collapse text-[12px]${listed.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <colgroup>
              {COL_W.map((w, i) => (
                <col key={i} style={{ width: `${w}px` }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Date</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Kind</th>
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Description</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Category</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Paid to</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Amount</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Float after</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">By</th>
                <th className="whitespace-nowrap px-3 py-3 text-right text-[12px] font-normal">
                  <ActionHeaderLabel className="text-white/90" />
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <LiveEmptyState
                      filtered={isFiltered}
                      title="No float movements in this period"
                      filteredTitle="No movement matches your filters"
                      body={
                        <>
                          Set the opening float once, top it up from the bank, and log every note that
                          leaves the box.
                          <br />
                          Widen the period in the banner, or clear the filters.
                        </>
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map(({ movement: m, floatAfter }) => (
                  <tr key={m.id} className="group text-center transition-colors hover:bg-gray-50">
                    <td className="px-3 py-1.5 text-left align-middle text-gray-900">{dayLabel(m.date)}</td>
                    <td className="px-3 py-1.5 align-middle">
                      <Badge className={KIND_BADGE[m.kind]}>{m.kind}</Badge>
                    </td>
                    <td className="px-3 py-1.5 text-left align-middle">
                      <span className="block truncate text-gray-900" title={m.description}>
                        {m.description}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 align-middle text-gray-700">{m.category ?? '—'}</td>
                    <td className="px-3 py-1.5 align-middle text-gray-700">{m.vendor ?? '—'}</td>
                    <td className={`px-3 py-1.5 align-middle tabular-nums ${m.kind === 'Payout' ? 'text-red-600' : 'text-emerald-700'}`}>
                      {m.kind === 'Payout' ? '−' : '+'}
                      {money(m.amount)}
                    </td>
                    <td className="px-3 py-1.5 align-middle tabular-nums font-semibold text-gray-900">
                      {money(floatAfter)}
                    </td>
                    <td className="px-3 py-1.5 align-middle text-gray-500">{m.by}</td>
                    <td className="px-1 py-1.5 align-middle">
                      <ActionCell>
                        <ActionIconBtn label={`Remove this ${m.kind.toLowerCase()}`} tone="danger" onClick={() => remove(m)}>
                          <Trash2 />
                        </ActionIconBtn>
                      </ActionCell>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
