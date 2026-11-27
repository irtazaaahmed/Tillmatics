'use client';

// Finance ▸ Categories — the managed expense picklist.
//
// The list used to be a compile-time array, so a category could only be changed
// by editing source, and a typo'd one stayed selectable forever. This tab owns
// the same list as data: add one, rename one, retire one.
//
// Renaming rewrites every expense line carrying the old name, which is why the
// rename is the one action here that changes history — and why merging two
// categories into an existing name is refused rather than silently done.
// Retiring hides a category from the picker but keeps it on the lines already
// written, so the P&L never loses a label it was built with.

import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Layers3, Pencil, RotateCcw, Scale, SearchX, Trash2 } from 'lucide-react';
import {
  FINANCE_TABLE_CELL,
  FINANCE_TABLE_ROW,
  FinanceEmptyState,
  FinanceMeter,
  FinanceMetric,
  FinancePanel,
  FinanceTable,
  FinanceToolbar,
} from '@/components/finance/finance-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import {
  ActionCell,
  ActionHeaderLabel,
  ActionIconBtn,
  Badge,
  FieldLabel,
  Input,
  money,
} from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import {
  saveExpenseCategory,
  setExpenseCategoryActive,
  useExpenseCategories,
  useExpenses,
  type ExpenseCategoryDef,
} from '@/lib/inventory-store';

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [280, 104, 80, 144, 132, 88];

interface Row {
  name: string;
  active: boolean;
  lines: number;
  spend: number;
  allTime: number;
  share: number;
}

export default function ExpenseCategoriesScreen({ range }: { range: RangeId }) {
  const defs = useExpenseCategories();
  const expenses = useExpenses();

  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [adding, setAdding] = useState('');
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const byName = useMemo(() => {
    const map = new Map<string, { lines: number; spend: number; allTime: number }>();
    for (const e of expenses) {
      const key = String(e.category);
      const hit = map.get(key) ?? { lines: 0, spend: 0, allTime: 0 };
      hit.lines += 1;
      hit.allTime += e.amount;
      if (isDayInListWindow(e.date, range)) hit.spend += e.amount;
      map.set(key, hit);
    }
    return map;
  }, [expenses, range]);

  const rows = useMemo<Row[]>(() => {
    const total = [...byName.values()].reduce((t, v) => t + v.allTime, 0) || 1;
    const known = new Set(defs.map((d) => d.name));
    const list: ExpenseCategoryDef[] = [
      ...defs,
      // A name on a line that is not in the picklist (typed at the expense form,
      // or left behind by a rename elsewhere) still has to be visible here.
      ...[...byName.keys()].filter((n) => !known.has(n)).map((name) => ({ name, active: true })),
    ];
    return list
      .map((d) => {
        const v = byName.get(d.name) ?? { lines: 0, spend: 0, allTime: 0 };
        return {
          name: d.name,
          active: d.active,
          lines: v.lines,
          spend: +v.spend.toFixed(2),
          allTime: +v.allTime.toFixed(2),
          share: +((v.allTime / total) * 100).toFixed(1),
        };
      })
      .sort((a, b) => b.allTime - a.allTime || a.name.localeCompare(b.name));
  }, [defs, byName]);

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (scope === 'active' && !r.active) return false;
      if (scope === 'retired' && r.active) return false;
      if (scope === 'used' && r.lines === 0) return false;
      return !q || r.name.toLowerCase().includes(q);
    });
  }, [rows, scope, query]);

  const totals = useMemo(() => {
    const active = rows.filter((r) => r.active).length;
    const retired = rows.length - active;
    const spend = rows.reduce((t, r) => t + r.spend, 0);
    const top = rows[0];
    return { active, retired, spend, top };
  }, [rows]);

  const isFiltered = query.trim() !== '' || scope !== 'all';

  useEffect(
    () =>
      registerExportProvider('fin-categories', () => ({
        filename: 'fin-categories',
        headers: ['Category', 'Status', 'Expense lines', 'Spend in period', 'Spend all time', 'Share of all spend %'],
        rows: listed.map((r) => [
          r.name,
          r.active ? 'Active' : 'Retired',
          r.lines,
          r.spend,
          r.allTime,
          r.share,
        ]),
      })),
    [listed],
  );

  const startRename = (name: string) => {
    setRenaming(name);
    setDraftName(name);
    setStatus(null);
  };

  const commitRename = (previousName: string) => {
    const res = saveExpenseCategory({ name: draftName, previousName });
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not rename that category.' });
      return;
    }
    setStatus({ ok: true, text: `Renamed ${previousName} to ${draftName.trim()} — the lines moved with it.` });
    setRenaming(null);
    setDraftName('');
  };

  const addCategory = () => {
    const res = saveExpenseCategory({ name: adding });
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not add that category.' });
      return;
    }
    setStatus({ ok: true, text: `${adding.trim()} added to the picker.` });
    setAdding('');
  };

  const toggleActive = (r: Row) => {
    const res = setExpenseCategoryActive(r.name, !r.active);
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not change that category.' });
      return;
    }
    setStatus({
      ok: true,
      text: r.active
        ? `${r.name} retired — hidden from the picker, still on its ${r.lines} line${r.lines === 1 ? '' : 's'}.`
        : `${r.name} is selectable again.`,
    });
  };

  const kpis = [
    {
      label: 'Categories live',
      value: String(totals.active),
      delta: '',
      positive: true,
      hint: `${totals.retired} retired, ${rows.length} on record`,
      icon: Layers3,
    },
    {
      label: 'Spend in period',
      value: money(totals.spend),
      delta: '',
      positive: true,
      hint: `${expenses.length} expense lines all time`,
      icon: Scale,
    },
    {
      label: 'Biggest category',
      value: totals.top && totals.top.allTime > 0 ? totals.top.name : '—',
      delta: '',
      positive: true,
      hint: totals.top && totals.top.allTime > 0 ? `${totals.top.share}% of all spend` : 'nothing spent yet',
      icon: AlertTriangle,
    },
    {
      label: 'Unused categories',
      value: String(rows.filter((r) => r.lines === 0).length),
      delta: '',
      positive: rows.filter((r) => r.lines === 0).length === 0,
      hint: 'on the picker, never spent against',
      icon: Trash2,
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
          placeholder="Search a category…"
          className="min-w-[200px] flex-1 [&_svg]:text-muted-foreground"
          inputClassName="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
        />
        <FilterSelect
          label="Status"
          hideLabel
          value={scope}
          onChange={setScope}
          selectClassName="w-44 shrink-0 [&>button]:border-border [&>button]:bg-background [&>button]:text-foreground [&>button]:focus:border-indigo-500 [&>button]:focus:ring-2 [&>button]:focus:ring-indigo-500/15 [&_svg]:text-muted-foreground [&>div]:border-border [&>div]:bg-card [&>div_button]:text-foreground [&>div_button]:hover:bg-muted"
          options={[
            { value: 'all', label: 'All categories' },
            { value: 'active', label: 'Live only' },
            { value: 'retired', label: 'Retired only' },
            { value: 'used', label: 'Spent against' },
          ]}
        />
        <div className="ml-auto flex items-end gap-2">
          <div className="flex flex-col gap-1">
            <FieldLabel className="text-muted-foreground">New category</FieldLabel>
            <Input
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) addCategory();
              }}
              placeholder="e.g. Uniform Laundering"
              aria-label="New expense category name"
              className="w-56 border-border bg-background text-foreground placeholder:text-muted-foreground focus:border-indigo-500 focus:ring-indigo-500/15"
            />
          </div>
          <ActionIconBtn label="Add this category" tone="primary" onClick={addCategory} disabled={!adding.trim()}>
            <span>Add</span>
          </ActionIconBtn>
        </div>
      </FinanceToolbar>

      {status && (
        <p role="status" className={`shrink-0 text-[12px] font-medium ${status.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'}`}>
          {status.text}
        </p>
      )}

      <FinancePanel
        title="Expense categories"
        action={<span className="text-[10px] font-semibold tabular-nums text-muted-foreground">{listed.length} of {rows.length} shown</span>}
        className="min-h-[280px] flex-1"
        bodyClassName="overflow-hidden"
      >
        <FinanceTable
          columns={[
            { label: 'Category', width: COL_W[0], align: 'left' },
            { label: 'Status', width: COL_W[1], align: 'left' },
            { label: 'Lines', width: COL_W[2], align: 'right' },
            { label: 'Spend in period', width: COL_W[3], align: 'right' },
            { label: 'Share', width: COL_W[4], align: 'right' },
            { label: <ActionHeaderLabel />, width: COL_W[5], align: 'right', srLabel: 'Actions' },
          ]}
          caption="Expense categories, usage and share of all-time spend"
          ariaLabel="Expense category list"
          empty={listed.length === 0}
          className="h-full"
        >
          <tbody>
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <FinanceEmptyState
                      icon={isFiltered ? SearchX : Layers3}
                      title={isFiltered ? 'No category matches your filters' : 'No categories on the picker'}
                      description={
                        isFiltered
                          ? 'Try another category name or clear the status filter to see the full picker.'
                          : 'The list starts from the built-in categories; add one above to extend it.'
                      }
                      action={isFiltered ? <button type="button" onClick={() => { setQuery(''); setScope('all'); }} className="rounded-lg bg-foreground px-4 py-2 text-xs font-semibold text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">Clear filters</button> : undefined}
                    />
                  </td>
                </tr>
              ) : (
                listed.map((r) => {
                  const isRenaming = renaming === r.name;
                  return (
                    <Fragment key={r.name}>
                      <tr className={`${FINANCE_TABLE_ROW} ${isRenaming ? 'bg-muted' : 'even:bg-muted/30'}`}>
                        <td className={`${FINANCE_TABLE_CELL} text-left`}>
                          <p className={`truncate font-medium ${r.active ? 'text-foreground' : 'text-muted-foreground line-through'}`} title={r.name}>
                            {r.name}
                          </p>
                          {r.allTime > 0 && (
                            <p className="text-[10px] leading-tight tabular-nums text-muted-foreground">{money(r.allTime)} all time</p>
                          )}
                        </td>
                        <td className={FINANCE_TABLE_CELL}>
                          <Badge className={r.active ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}>
                            {r.active ? 'Active' : 'Retired'}
                          </Badge>
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums ${r.lines ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {r.lines || '—'}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right font-medium tabular-nums ${r.spend ? 'text-foreground' : 'text-muted-foreground'}`}>
                          {r.spend ? money(r.spend) : '—'}
                        </td>
                        <td className={`${FINANCE_TABLE_CELL} text-right`}>
                          {r.allTime > 0 ? (
                            <div className="flex items-center justify-end gap-2">
                              <span className="w-9 text-right tabular-nums text-muted-foreground">{r.share}%</span>
                              <FinanceMeter value={r.share} className="w-14" />
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-1 py-2.5 align-middle">
                          <ActionCell alwaysVisible>
                            <ActionIconBtn
                              label={`Rename ${r.name} and move its expense lines`}
                              aria-expanded={isRenaming}
                              aria-controls={`category-rename-${r.name}`}
                              className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                              onClick={() => (isRenaming ? setRenaming(null) : startRename(r.name))}
                            >
                              <Pencil />
                            </ActionIconBtn>
                            <ActionIconBtn
                              label={r.active ? `Retire ${r.name}` : `Put ${r.name} back on the picker`}
                              tone={r.active ? 'danger' : 'success'}
                              className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                              onClick={() => toggleActive(r)}
                            >
                              {r.active ? <Trash2 /> : <RotateCcw />}
                            </ActionIconBtn>
                          </ActionCell>
                        </td>
                      </tr>
                      {isRenaming && (
                        <tr id={`category-rename-${r.name}`} className="bg-muted/40">
                          <td colSpan={COL_W.length} className="px-4 py-3 text-left align-top">
                            <div className="flex flex-wrap items-end gap-3">
                              <div className="flex min-w-[260px] flex-1 flex-col gap-1">
                                <FieldLabel className="text-muted-foreground">New name for “{r.name}”</FieldLabel>
                                <Input
                                  value={draftName}
                                  aria-label={`New name for ${r.name}`}
                                  onChange={(e) => setDraftName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitRename(r.name);
                                  }}
                                  className="border-border bg-background text-foreground focus:border-indigo-500 focus:ring-indigo-500/15"
                                />
                              </div>
                              <div className="flex items-center gap-1.5">
                                <ActionIconBtn label="Rename the category" tone="primary" onClick={() => commitRename(r.name)}>
                                  <span>Rename</span>
                                </ActionIconBtn>
                                <ActionIconBtn label="Cancel" onClick={() => setRenaming(null)}>
                                  <span>Cancel</span>
                                </ActionIconBtn>
                              </div>
                            </div>
                            <p className="mt-2 text-[11px] text-muted-foreground">
                              Renaming moves all {r.lines} expense line{r.lines === 1 ? '' : 's'} carrying “{r.name}”.
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
          </tbody>
        </FinanceTable>
      </FinancePanel>
    </div>
  );
}
