'use client';

// Finance ▸ Petty Cash — Float Register, Top-ups & Expense-Linked Payouts.

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  Scale,
  Search,
  SlidersHorizontal,
  WalletCards,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DateField } from '@/components/ui/date-field';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  useToast,
} from '@/components/inventory/inventory-ui';
import { isDayInListWindow, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { dayShort, round } from '@/lib/expense-model';
import { pettyTotals } from '@/lib/finance-settlement';
import {
  deletePettyMovement,
  savePettyMovement,
  useExpenseCategories,
  usePettyMovements,
  type PettyMovement,
} from '@/lib/inventory-store';
import { formatMoney } from '@/lib/pos-store';
import { useSession } from '@/lib/session-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

type ScopeFilter = 'all' | 'in' | 'out';
type PettyView = 'movements' | 'categories';

const SCOPE_OPTIONS: { key: ScopeFilter; label: string }[] = [
  { key: 'all', label: 'All Movements' },
  { key: 'in', label: 'Opening & Top-ups' },
  { key: 'out', label: 'Payouts Only' },
];

const CAT_COL_WIDTHS = [240, 110, 145, 210];
const CAT_TABLE_MIN_W = CAT_COL_WIDTHS.reduce((a, b) => a + b, 0);

const KIND_TONE: Record<PettyMovement['kind'], string> = {
  Opening: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  'Top-up': 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  Payout: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
};

const COL_WIDTHS = [115, 110, 230, 145, 130, 120, 125, 68];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

const signed = (m: PettyMovement) => (m.kind === 'Payout' ? -m.amount : m.amount);

function prefixFloats(rows: PettyMovement[]): number[] {
  const out = rows.map(() => 0);
  for (let i = 0; i < rows.length; i += 1) {
    out[i] = round((i === 0 ? 0 : out[i - 1]) + signed(rows[i]));
  }
  return out;
}

/* ---------------------------------- Root ---------------------------------- */

export default function PettyCashScreen({ range }: { range: RangeId }) {
  const movements = usePettyMovements();
  const categoryDefs = useExpenseCategories();
  const session = useSession();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [view, setView] = useState<PettyView>('movements');
  const [viewOpen, setViewOpen] = useState(false);
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [catFilter, setCatFilter] = useState<string>('All');
  const [catOpen, setCatOpen] = useState(false);

  // Box count / float reconciliation modal
  const [countModalOpen, setCountModalOpen] = useState(false);
  const [physicalCount, setPhysicalCount] = useState('');
  const [countNote, setCountNote] = useState('');

  // Confirm delete modal
  const [deleteTarget, setDeleteTarget] = useState<PettyMovement | null>(null);

  // Add movement modal
  const [adding, setAdding] = useState(false);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [kind, setKind] = useState<PettyMovement['kind']>('Payout');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Miscellaneous Expenses');
  const [vendor, setVendor] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const liveCategories = useMemo(
    () => categoryDefs.filter((c) => c.active).map((c) => c.name),
    [categoryDefs],
  );

  useEffect(() => {
    const onNew = () => {
      setDate(new Date().toISOString().slice(0, 10));
      setKind('Payout');
      setAmount('');
      setDescription('');
      setCategory(liveCategories[0] ?? 'Miscellaneous Expenses');
      setVendor('');
      setFormErr(null);
      setAdding(true);
    };
    window.addEventListener('pos:new-petty-movement', onNew as EventListener);
    return () => window.removeEventListener('pos:new-petty-movement', onNew as EventListener);
  }, [liveCategories]);

  const chronological = useMemo(
    () => [...movements].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id),
    [movements],
  );

  const withBalance = useMemo(() => {
    const floats = prefixFloats(chronological);
    return chronological.map((movement, i) => ({ movement, floatAfter: floats[i] }));
  }, [chronological]);

  const periodMovements = useMemo(
    () => withBalance.filter(({ movement: m }) => isDayInListWindow(m.date, range)),
    [withBalance, range],
  );
  // The selected period is the period: an empty window shows the empty state rather
  // than silently substituting all-time movements under a period-labelled board.
  const activeSet = periodMovements;

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const m of movements) if (m.category) set.add(m.category);
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [movements]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...activeSet]
      .reverse()
      .filter(({ movement: m }) => {
        if (scope === 'in' && m.kind === 'Payout') return false;
        if (scope === 'out' && m.kind !== 'Payout') return false;
        if (catFilter !== 'All' && (m.category ?? '') !== catFilter) return false;
        if (!q) return true;
        return [m.description, m.category ?? '', m.vendor ?? '', m.kind, m.date].some((v) =>
          v.toLowerCase().includes(q),
        );
      });
  }, [activeSet, scope, catFilter, search]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; count: number; total: number }>();
    let grand = 0;
    for (const { movement: m } of activeSet) {
      if (m.kind !== 'Payout') continue;
      const name = m.category || 'Uncategorized';
      const cur = map.get(name) ?? { name, count: 0, total: 0 };
      cur.count += 1;
      cur.total = round(cur.total + m.amount);
      grand = round(grand + m.amount);
      map.set(name, cur);
    }
    const q = search.trim().toLowerCase();
    return [...map.values()]
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .map((c) => ({ ...c, share: grand > 0 ? +((c.total / grand) * 100).toFixed(1) : 0 }))
      .sort((a, b) => b.total - a.total);
  }, [activeSet, search]);

  const summary = useMemo(() => pettyTotals(movements), [movements]);
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  useEffect(() => {
    return registerExportProvider('petty-cash', () => ({
      filename: `petty-cash-${range}`,
      headers: ['Date', 'Type', 'Description', 'Category', 'Vendor', 'Recorded By', 'Amount', 'Float After'],
      rows: filtered.map(({ movement: m, floatAfter }) => [
        m.date,
        m.kind,
        m.description,
        m.category ?? '',
        m.vendor ?? '',
        m.by,
        m.kind === 'Payout' ? -m.amount : m.amount,
        floatAfter,
      ]),
    }));
  }, [filtered, range]);

  const handlePostBoxAdjustment = () => {
    const counted = Number(physicalCount);
    if (!Number.isFinite(counted) || counted < 0) {
      push('Enter a valid physical cash count.');
      return;
    }
    const diff = round(counted - summary.balance);
    if (diff === 0) {
      push('Petty cash box is balanced — no adjustment needed.', 'success');
      setCountModalOpen(false);
      return;
    }
    const res = savePettyMovement({
      date: new Date().toISOString().slice(0, 10),
      kind: diff > 0 ? 'Top-up' : 'Payout',
      amount: Math.abs(diff),
      description: countNote.trim() || `Box count reconciliation (${diff > 0 ? 'overage' : 'shortage'})`,
      category: diff < 0 ? 'Miscellaneous Expenses' : undefined,
      vendor: 'Petty Cash Audit',
    });
    if (!res.ok) {
      push(res.reason ?? 'Could not post reconciliation adjustment.');
      return;
    }
    push(`Posted ${formatMoney(Math.abs(diff))} ${diff > 0 ? 'overage top-up' : 'shortage payout'} to reconcile box`, 'success');
    setCountModalOpen(false);
    setPhysicalCount('');
    setCountNote('');
  };

  const handleSave = () => {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setFormErr('Enter a positive amount.');
      return;
    }
    if (!description.trim()) {
      setFormErr('Description is required.');
      return;
    }
    const res = savePettyMovement({
      date,
      kind,
      amount: round(num),
      description: description.trim(),
      category: kind === 'Payout' ? category : undefined,
      vendor: vendor.trim() || undefined,
    });
    if (!res.ok) {
      setFormErr(res.reason ?? 'Could not save petty cash movement.');
      return;
    }
    push(
      kind === 'Payout'
        ? `Logged ${formatMoney(num)} payout (synced to Expenses)`
        : `Recorded ${formatMoney(num)} ${kind.toLowerCase()}`,
    );
    setAdding(false);
  };

  const handleDelete = (m: PettyMovement) => {
    const res = deletePettyMovement(m.id);
    if (!res.ok) {
      push(res.reason ?? 'Could not delete movement.');
      return;
    }
    push(`Removed "${m.description}" from petty cash`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Current Box Float"
          value={formatMoney(summary.balance)}
          delta=""
          positive={summary.balance >= 0}
          hint="Physical cash remaining in box"
          icon={WalletCards}
        />
        <StatCard
          label="Total Cash In"
          value={formatMoney(summary.in)}
          delta=""
          positive
          hint="Opening float & box top-ups"
          icon={ArrowDownLeft}
        />
        <StatCard
          label="Total Payouts"
          value={formatMoney(summary.out)}
          delta=""
          positive
          hint="Auto-posted to Expense Ledger"
          icon={ArrowUpRight}
        />
        <StatCard
          label="Movements Logged"
          value={String(movements.length)}
          delta=""
          positive
          hint={`${periodMovements.length} in ${rangeLabel.toLowerCase()}`}
          icon={Scale}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search description, category, or vendor..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{view === 'categories' ? 'Category Spend' : 'Movements'}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                { key: 'movements', label: 'Movements' },
                { key: 'categories', label: 'Category Spend' },
              ] as const
            ).map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => {
                  setView(v.key);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  view === v.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        {view === 'movements' && (() => {
          const activeCount = (scope !== 'all' ? 1 : 0) + (catFilter !== 'All' ? 1 : 0);
          return (
            <Popover open={scopeOpen} onOpenChange={setScopeOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    activeCount > 0
                      ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                      : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Filters</span>
                  {activeCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-semibold">
                      {activeCount}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={6}
                className="z-[120] w-64 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-900">Filter Movements</span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setScope('all');
                        setCatFilter('All');
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Movement Type</label>
                    <select
                      value={scope}
                      onChange={(e) => setScope(e.target.value as ScopeFilter)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {SCOPE_OPTIONS.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Category</label>
                    <select
                      value={catFilter}
                      onChange={(e) => setCatFilter(e.target.value)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {categoryOptions.map((c) => (
                        <option key={c} value={c}>
                          {c === 'All' ? 'All Categories' : c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          );
        })()}

        <button
          type="button"
          onClick={() => {
            setPhysicalCount(String(summary.balance));
            setCountNote('');
            setCountModalOpen(true);
          }}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300 hover:bg-gray-50"
        >
          <Scale className="h-3.5 w-3.5 text-gray-500" />
          Count Box
        </button>
      </div>

      {/* Row 3: Clean ERP Table with Pinned Bottom Balance */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        {view === 'categories' ? (
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${categoryBreakdown.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: CAT_TABLE_MIN_W }}
            >
              <ColGroup widths={CAT_COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Category</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Payouts</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Total Spend</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {categoryBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={CAT_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No petty cash payouts yet" />
                    </td>
                  </tr>
                ) : (
                  categoryBreakdown.map((c) => (
                    <tr key={c.name} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle font-semibold text-gray-900">{c.name}</td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{c.count}</td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {formatMoney(c.total)}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-gray-100">
                            <div
                              className="h-full rounded-full bg-black"
                              style={{ width: `${Math.max(4, Math.min(100, c.share))}%` }}
                            />
                          </div>
                          <span className="text-[11px] tabular-nums text-gray-500">{c.share}%</span>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
        <>
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Date</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Type</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Description</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Category</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Vendor</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Amount</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Float After</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={movements.length === 0 ? 'No petty cash movements' : `No movements in ${rangeLabel.toLowerCase()}`} />
                  </td>
                </tr>
              ) : (
                filtered.map(({ movement: m, floatAfter }) => (
                  <tr key={m.id} className="transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2.5 align-middle">
                      <p className="font-medium text-gray-900">{dayShort(m.date)}</p>
                      <p className="text-[10px] leading-tight text-gray-400">{m.date}</p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${KIND_TONE[m.kind]}`}
                      >
                        {m.kind}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-semibold text-gray-900" title={m.description}>
                        {m.description}
                      </p>
                      <p className="text-[10px] text-gray-400">By {m.by}</p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      {m.category ? (
                        <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                          {m.category}
                        </span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-middle truncate text-gray-600">{m.vendor || '—'}</td>
                    <td
                      className={`px-3 py-2.5 align-middle font-semibold tabular-nums ${
                        m.kind === 'Payout' ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {m.kind === 'Payout' ? `−${formatMoney(m.amount)}` : `+${formatMoney(m.amount)}`}
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {formatMoney(floatAfter)}
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(m)}
                        title="Delete movement"
                        aria-label={`Delete ${m.description}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-50"
                      >
                        <img src="/delete.png" alt="Delete" className="h-4 w-4 object-contain" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > 0 && (
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Balance ({filtered.length})</td>
                  <td />
                  <td />
                  <td />
                  <td />
                  <td className="text-gray-700">Payouts {formatMoney(summary.out)}</td>
                  <td className="text-gray-900">{formatMoney(summary.balance)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        </>
        )}
      </div>

      {/* Physical Box Count & Reconciliation Modal */}
      {countModalOpen && (
        <Modal
          open={countModalOpen}
          onClose={() => setCountModalOpen(false)}
          title="Petty Cash Box Count"
          subtitle="Count physical cash in the box against the system float and post an adjustment if needed"
          maxWidth="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setCountModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handlePostBoxAdjustment}>Reconcile Box</Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <StatCard compact label="System Float" value={formatMoney(summary.balance)} delta="" positive={summary.balance >= 0} />
              <StatCard
                compact
                label="Variance"
                value={(() => {
                  const n = Number(physicalCount);
                  if (!Number.isFinite(n)) return '—';
                  const d = round(n - summary.balance);
                  return `${d > 0 ? '+' : ''}${formatMoney(d)}`;
                })()}
                delta=""
                positive={!Number.isFinite(Number(physicalCount)) || round(Number(physicalCount) - summary.balance) >= 0}
                valueClassName={
                  Number.isFinite(Number(physicalCount)) && round(Number(physicalCount) - summary.balance) < 0
                    ? 'text-red-600'
                    : 'text-emerald-700'
                }
              />
            </div>
            <div>
              <FieldLabel>Physical Cash Counted *</FieldLabel>
              <Input
                type="number"
                min="0"
                value={physicalCount}
                onChange={(e) => setPhysicalCount(e.target.value)}
                placeholder="0"
              />
            </div>
            <div>
              <FieldLabel>Audit Note (Optional)</FieldLabel>
              <Input
                value={countNote}
                onChange={(e) => setCountNote(e.target.value)}
                placeholder="e.g. Weekly manager box count"
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Confirm Delete Movement Modal */}
      {deleteTarget && (
        <Modal
          open
          onClose={() => setDeleteTarget(null)}
          title="Delete Petty Cash Movement"
          subtitle={`${deleteTarget.kind} · ${formatMoney(deleteTarget.amount)}`}
          maxWidth="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  handleDelete(deleteTarget);
                  setDeleteTarget(null);
                }}
              >
                Delete Movement
              </Button>
            </>
          }
        >
          <p className="text-sm text-gray-600">
            Remove <span className="font-semibold text-gray-900">{deleteTarget.description}</span> ({dayShort(deleteTarget.date)}) from the petty cash register? Running float balances will recalculate automatically.
          </p>
        </Modal>
      )}

      {/* Add Petty Cash Movement Modal */}
      {adding && (
        <Modal
          open={adding}
          onClose={() => setAdding(false)}
          title="Add Petty Cash Movement"
          subtitle="Payouts automatically create a matching line in the Expense Ledger"
          maxWidth="max-w-lg"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>Save Movement</Button>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <FieldLabel>Date *</FieldLabel>
              <DateField value={date} onChange={setDate} placeholder="Pick date" ariaLabel="Movement date" />
            </div>
            <div>
              <FieldLabel>Movement Type *</FieldLabel>
              <Select value={kind} onChange={(e) => setKind(e.target.value as PettyMovement['kind'])}>
                <option value="Payout">Payout (Cash Out)</option>
                <option value="Top-up">Top-up (Cash In)</option>
                <option value="Opening">Opening Float</option>
              </Select>
            </div>
            <div>
              <FieldLabel>Amount *</FieldLabel>
              <Input
                type="number"
                min="1"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setFormErr(null);
                }}
                placeholder="0"
              />
            </div>
            {kind === 'Payout' ? (
              <div>
                <FieldLabel>Expense Category</FieldLabel>
                <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                  {(liveCategories.length ? liveCategories : ['Miscellaneous Expenses']).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
            ) : (
              <div>
                <FieldLabel>Source / Reference</FieldLabel>
                <Input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="e.g. Bank withdrawal" />
              </div>
            )}
            <div className="sm:col-span-2">
              <FieldLabel>Description *</FieldLabel>
              <Input
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setFormErr(null);
                }}
                placeholder="e.g. Milk & fresh herbs, float replenishment"
              />
            </div>
            {kind === 'Payout' && (
              <div className="sm:col-span-2">
                <FieldLabel>Vendor (Optional)</FieldLabel>
                <Input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="e.g. Local Mart" />
              </div>
            )}
            {formErr && <p className="text-xs font-medium text-red-600 sm:col-span-2">{formErr}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
