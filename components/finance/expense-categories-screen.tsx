'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Finance ▸ Categories — Managed Expense Categories Register.
//
// Add, rename (migrating existing expense lines safely), or retire/restore
// expense categories without breaking historical P&L reporting.

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle,
  ChevronDown,
  Layers3,
  RotateCcw,
  Scale,
  Search,
  TrendingUp } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  useToast,
} from '@/components/inventory/inventory-ui';
import { isDayInListWindow, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { round } from '@/lib/expense-model';
import {
  saveExpenseCategory,
  setExpenseCategoryActive,
  useExpenseCategories,
  useExpenses,
  type ExpenseCategoryDef,
} from '@/lib/inventory-store';
import { formatMoney } from '@/lib/pos-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

type ScopeFilter = 'all' | 'active' | 'retired' | 'used';

const SCOPE_OPTIONS: { key: ScopeFilter; label: string }[] = [
  { key: 'all', label: 'All Categories' },
  { key: 'active', label: 'Active Only' },
  { key: 'retired', label: 'Retired Only' },
  { key: 'used', label: 'With Spend' },
];

interface CategoryRow {
  name: string;
  active: boolean;
  lines: number;
  spend: number;
  allTime: number;
  avgEntry: number;
  share: number;
}

const COL_WIDTHS = [240, 110, 84, 126, 134, 134, 114];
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

/* ---------------------------------- Root ---------------------------------- */

export default function ExpenseCategoriesScreen({ range }: { range: RangeId }) {
  const defs = useExpenseCategories();
  const expenses = useExpenses();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [scopeOpen, setScopeOpen] = useState(false);

  // Add / Rename / Inspect modal state
  const [editorMode, setEditorMode] = useState<'add' | 'rename' | null>(null);
  const [previousName, setPreviousName] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [inspectCat, setInspectCat] = useState<CategoryRow | null>(null);

  useEffect(() => {
    const onNew = () => {
      setEditorMode('add');
      setPreviousName(null);
      setDraftName('');
      setFormError(null);
    };
    window.addEventListener('pos:new-expense-category', onNew as EventListener);
    return () => window.removeEventListener('pos:new-expense-category', onNew as EventListener);
  }, []);

  const byName = useMemo(() => {
    const map = new Map<string, { lines: number; spend: number; allTime: number }>();
    for (const e of expenses) {
      const key = String(e.category);
      const hit = map.get(key) ?? { lines: 0, spend: 0, allTime: 0 };
      hit.lines += 1;
      hit.allTime = round(hit.allTime + e.amount);
      if (isDayInListWindow(e.date, range)) hit.spend = round(hit.spend + e.amount);
      map.set(key, hit);
    }
    return map;
  }, [expenses, range]);

  const rows = useMemo<CategoryRow[]>(() => {
    const totalAllTime = [...byName.values()].reduce((t, v) => t + v.allTime, 0) || 1;
    const known = new Set(defs.map((d) => d.name));
    const list: ExpenseCategoryDef[] = [
      ...defs,
      ...[...byName.keys()].filter((n) => !known.has(n)).map((name) => ({ name, active: true })),
    ];
    return list
      .map((d) => {
        const v = byName.get(d.name) ?? { lines: 0, spend: 0, allTime: 0 };
        return {
          name: d.name,
          active: d.active,
          lines: v.lines,
          spend: v.spend,
          allTime: v.allTime,
          avgEntry: v.lines > 0 ? round(v.allTime / v.lines) : 0,
          share: v.allTime > 0 ? +((v.allTime / totalAllTime) * 100).toFixed(1) : 0,
        };
      })
      .sort((a, b) => b.allTime - a.allTime || a.name.localeCompare(b.name));
  }, [defs, byName]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (scope === 'active' && !r.active) return false;
      if (scope === 'retired' && r.active) return false;
      if (scope === 'used' && r.lines === 0) return false;
      return !q || r.name.toLowerCase().includes(q);
    });
  }, [rows, scope, search]);

  const kpis = useMemo(() => {
    const active = rows.filter((r) => r.active).length;
    const retired = rows.length - active;
    const periodSpend = round(rows.reduce((t, r) => t + r.spend, 0));
    const top = rows[0];
    const unused = rows.filter((r) => r.active && r.lines === 0).length;
    return { active, retired, periodSpend, top, unused };
  }, [rows]);

  const filteredTotals = useMemo(
    () => ({
      lines: filtered.reduce((s, r) => s + r.lines, 0),
      spend: round(filtered.reduce((s, r) => s + r.spend, 0)),
      allTime: round(filtered.reduce((s, r) => s + r.allTime, 0)),
    }),
    [filtered],
  );

  useEffect(() => {
    return registerExportProvider('fin-categories', () => ({
      filename: `expense-categories-${range}`,
      headers: ['Category', 'Status', 'Entries', 'Period Spend', 'All-Time Spend', 'Avg / Entry', 'Share %'],
      rows: filtered.map((r) => [
        r.name,
        r.active ? 'Active' : 'Retired',
        r.lines,
        r.spend,
        r.allTime,
        r.avgEntry,
        `${r.share}%`,
      ]),
    }));
  }, [filtered, range]);

  const inspectDetails = useMemo(() => {
    if (!inspectCat) return null;
    const catExpenses = expenses
      .filter((e) => String(e.category) === inspectCat.name)
      .sort((a, b) => b.date.localeCompare(a.date));
    const vendorMap = new Map<string, { count: number; total: number }>();
    for (const e of catExpenses) {
      const v = (e.vendor || 'General / Unspecified').trim();
      const cur = vendorMap.get(v) ?? { count: 0, total: 0 };
      cur.count += 1;
      cur.total = round(cur.total + e.amount);
      vendorMap.set(v, cur);
    }
    const vendors = [...vendorMap.entries()]
      .map(([name, s]) => ({ name, ...s }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);
    return { catExpenses, vendors };
  }, [inspectCat, expenses]);

  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  const openRename = (r: CategoryRow) => {
    setEditorMode('rename');
    setPreviousName(r.name);
    setDraftName(r.name);
    setFormError(null);
  };

  const closeEditor = () => {
    setEditorMode(null);
    setPreviousName(null);
    setDraftName('');
    setFormError(null);
  };

  const handleSave = () => {
    const trimmed = draftName.trim();
    if (!trimmed) {
      setFormError('Category name is required.');
      return;
    }
    const res = saveExpenseCategory(
      editorMode === 'rename' && previousName
        ? { name: trimmed, previousName }
        : { name: trimmed },
    );
    if (!res.ok) {
      setFormError(res.reason ?? 'Could not save category.');
      return;
    }
    push(
      editorMode === 'rename' && previousName
        ? `Renamed "${previousName}" to "${trimmed}"`
        : `Added "${trimmed}" category`,
    );
    closeEditor();
  };

  const handleToggleActive = (r: CategoryRow) => {
    const res = setExpenseCategoryActive(r.name, !r.active);
    if (!res.ok) {
      push(res.reason ?? 'Could not update category status.');
      return;
    }
    push(
      r.active
        ? `Retired "${r.name}" (historical lines kept)`
        : `Restored "${r.name}" to active picklist`,
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Categories"
          value={String(kpis.active)}
          delta=""
          positive
          hint={`${kpis.retired} retired · ${rows.length} total`}
          icon={Layers3}
        />
        <StatCard
          label="Period Spend"
          value={formatMoney(kpis.periodSpend)}
          delta=""
          positive
          hint={`${expenses.length} expense lines · ${rangeLabel}`}
          icon={Scale}
        />
        <StatCard
          label="Top Category"
          value={kpis.top && kpis.top.allTime > 0 ? kpis.top.name : '—'}
          delta=""
          positive
          hint={
            kpis.top && kpis.top.allTime > 0
              ? `${formatMoney(kpis.top.allTime)} · ${kpis.top.share}% of spend`
              : 'No spend posted yet'
          }
          icon={TrendingUp}
        />
        <StatCard
          label="Unused Categories"
          value={String(kpis.unused)}
          delta=""
          positive={kpis.unused === 0}
          hint="Active categories with zero spend"
          icon={AlertTriangle}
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
            placeholder="Search expense category..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={scopeOpen} onOpenChange={setScopeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{SCOPE_OPTIONS.find((s) => s.key === scope)?.label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${scopeOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {SCOPE_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setScope(s.key);
                  setScopeOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  scope === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>
      </div>

      {/* Row 3: Clean ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Category</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Entries</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Period Spend</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">All-Time Spend</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Share</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No categories match your filters" />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.name} className="transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`block truncate font-semibold ${
                          r.active ? 'text-gray-900' : 'text-gray-400 line-through'
                        }`}
                        title={r.name}
                      >
                        {r.name}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                          r.active
                            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                            : 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15'
                        }`}
                      >
                        {r.active ? 'Active' : 'Retired'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                      {r.lines || '—'}
                    </td>
                    <td className="px-3 py-2.5 align-middle font-medium tabular-nums text-gray-900">
                      {r.spend > 0 ? formatMoney(r.spend) : '—'}
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums">
                      <p className="font-semibold text-gray-900">
                        {r.allTime > 0 ? formatMoney(r.allTime) : '—'}
                      </p>
                      {r.avgEntry > 0 && (
                        <p className="text-[10px] leading-tight text-gray-400">
                          Avg {formatMoney(r.avgEntry)}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      {r.allTime > 0 ? (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-100">
                            <div
                              className="h-full rounded-full bg-black"
                              style={{ width: `${Math.max(4, Math.min(100, r.share))}%` }}
                            />
                          </div>
                          <span className="text-[11px] tabular-nums text-gray-500">{r.share}%</span>
                        </div>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setInspectCat(r)}
                          title={`Inspect ${r.name}`}
                          aria-label={`Inspect ${r.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <img src="/link.png" alt="Inspect" className="h-4 w-4 object-contain" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openRename(r)}
                          title={`Rename ${r.name}`}
                          aria-label={`Rename ${r.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <img src="/icons/edit.png" alt="Edit" className="h-[15px] w-[15px] object-contain" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(r)}
                          title={r.active ? `Retire ${r.name}` : `Restore ${r.name}`}
                          aria-label={r.active ? `Retire ${r.name}` : `Restore ${r.name}`}
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                            r.active
                              ? 'text-red-600 hover:bg-red-50'
                              : 'text-emerald-700 hover:bg-emerald-50'
                          }`}
                        >
                          {r.active ? (
                            <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px] object-contain" />
                          ) : (
                            <RotateCcw className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pinned Bottom Total Bar */}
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
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td className="text-gray-700">{filteredTotals.lines}</td>
                  <td className="text-gray-900">{formatMoney(filteredTotals.spend)}</td>
                  <td className="text-gray-900">{formatMoney(filteredTotals.allTime)}</td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Category Drill-Down Inspector Modal */}
      {inspectCat && inspectDetails && (
        <Modal
          open
          onClose={() => setInspectCat(null)}
          title={inspectCat.name}
          subtitle={`${inspectCat.active ? 'Active' : 'Retired'} · ${inspectCat.lines} expense entr${inspectCat.lines === 1 ? 'y' : 'ies'}`}
          bodyClassName="flex flex-col overflow-hidden"
          footer={
            <Button onClick={() => setInspectCat(null)}>Close</Button>
          }
        >
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
            <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard compact label="Period Spend" value={formatMoney(inspectCat.spend)} delta="" positive />
              <StatCard compact label="All-Time Spend" value={formatMoney(inspectCat.allTime)} delta="" positive />
              <StatCard compact label="Avg / Entry" value={formatMoney(inspectCat.avgEntry)} delta="" positive />
              <StatCard compact label="Spend Share" value={`${inspectCat.share}%`} delta="" positive />
            </div>

            {inspectDetails.vendors.length > 0 && (
              <div className="shrink-0 rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">Top Vendors</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {inspectDetails.vendors.map((v) => (
                    <div
                      key={v.name}
                      className="inline-flex items-center gap-2 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs"
                    >
                      <span className="font-medium text-gray-800">{v.name}</span>
                      <span className="tabular-nums text-gray-500">
                        {formatMoney(v.total)} ({v.count})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto rounded-lg border border-gray-200 bg-white">
              {inspectDetails.catExpenses.length === 0 ? (
                <div className="flex flex-1 items-center justify-center p-8 text-xs text-gray-400">
                  No expenses logged under {inspectCat.name} yet.
                </div>
              ) : (
                <table role="grid" data-erp-table="true" className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[11px] text-white/90 shadow-sm">
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Description</th>
                      <th className="px-3 py-2 font-medium">Vendor</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {inspectDetails.catExpenses.slice(0, 50).map((e) => (
                      <tr key={e.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2 text-gray-500">{e.date}</td>
                        <td className="px-3 py-2 font-medium text-gray-800">{e.description}</td>
                        <td className="px-3 py-2 text-gray-600">{e.vendor || '—'}</td>
                        <td className="px-3 py-2">
                          <span className="rounded-sm bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-700">
                            {e.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                          {formatMoney(e.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* Add / Rename Category Modal */}
      {editorMode && (
        <Modal
          open={!!editorMode}
          onClose={closeEditor}
          title={editorMode === 'rename' ? 'Rename Category' : 'Add Expense Category'}
          subtitle={
            editorMode === 'rename'
              ? 'All existing expense entries will automatically update to the new name.'
              : 'Create a new category for the expense ledger and P&L breakdown.'
          }
          maxWidth="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={closeEditor}>
                Cancel
              </Button>
              <Button onClick={handleSave}>
                {editorMode === 'rename' ? 'Save Name' : 'Add Category'}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <div>
              <FieldLabel>Category Name *</FieldLabel>
              <Input
                value={draftName}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  if (formError) setFormError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleSave();
                }}
                placeholder="e.g. Uniform Laundering, Kitchen Equipment"
                autoFocus
              />
            </div>
            {formError && <p className="text-xs font-medium text-red-600">{formError}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
