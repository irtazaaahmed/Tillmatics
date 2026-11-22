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
import { AlertTriangle, Layers3, Pencil, Scale, Trash2 } from 'lucide-react';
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
const COL_W = [300, 116, 96, 148, 96, 88];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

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
          placeholder="Search a category…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <FilterSelect
          label="Status"
          hideLabel
          value={scope}
          onChange={setScope}
          selectClassName="w-44 shrink-0"
          options={[
            { value: 'all', label: 'All categories' },
            { value: 'active', label: 'Live only' },
            { value: 'retired', label: 'Retired only' },
            { value: 'used', label: 'Spent against' },
          ]}
        />
        <div className="flex items-end gap-2">
          <div className="flex flex-col gap-1">
            <FieldLabel>New category</FieldLabel>
            <Input
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) addCategory();
              }}
              placeholder="e.g. Uniform Laundering"
              className="w-56"
            />
          </div>
          <ActionIconBtn label="Add this category" tone="primary" onClick={addCategory} disabled={!adding.trim()}>
            <span>Add</span>
          </ActionIconBtn>
        </div>
      </div>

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
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Category</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Lines</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Spend in period</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Share</th>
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
                      title="No categories on the picker"
                      filteredTitle="No category matches your filters"
                      body={
                        <>
                          The list starts from the built-in categories; add one above to extend it.
                          <br />
                          Clear the filters to see retired names too.
                        </>
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map((r) => {
                  const isRenaming = renaming === r.name;
                  return (
                    <Fragment key={r.name}>
                    <tr className={`group text-center transition-colors ${isRenaming ? 'bg-gray-50' : 'hover:bg-gray-50'}`}>
                      <td className="px-3 py-1.5 text-left align-middle">
                        <p className={`truncate text-[12px] ${r.active ? 'text-gray-900' : 'text-gray-400 line-through'}`} title={r.name}>
                          {r.name}
                        </p>
                        {r.allTime > 0 && (
                          <p className="text-[11px] leading-tight text-gray-400">{money(r.allTime)} all time</p>
                        )}
                      </td>
                      <td className="px-3 py-1.5 align-middle">
                        <Badge className={r.active ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}>
                          {r.active ? 'Active' : 'Retired'}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">{r.lines || '—'}</td>
                      <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">
                        {r.spend ? money(r.spend) : '—'}
                      </td>
                      <td className="px-3 py-1.5 align-middle tabular-nums text-gray-500">
                        {r.allTime > 0 ? `${r.share}%` : '—'}
                      </td>
                      <td className="px-1 py-1.5 align-middle">
                        <ActionCell>
                          <ActionIconBtn
                            label={`Rename ${r.name} and move its expense lines`}
                            onClick={() => (isRenaming ? setRenaming(null) : startRename(r.name))}
                          >
                            <Pencil />
                          </ActionIconBtn>
                          <ActionIconBtn
                            label={r.active ? `Retire ${r.name}` : `Put ${r.name} back on the picker`}
                            tone={r.active ? 'danger' : 'success'}
                            onClick={() => toggleActive(r)}
                          >
                            <Trash2 />
                          </ActionIconBtn>
                        </ActionCell>
                      </td>
                    </tr>
                    {isRenaming && (
                      <tr className="bg-gray-50">
                        <td colSpan={COL_W.length} className="px-4 py-3 text-left align-top">
                          <div className="flex flex-wrap items-end gap-3">
                            <div className="flex min-w-[260px] flex-1 flex-col gap-1">
                              <FieldLabel>New name for “{r.name}”</FieldLabel>
                              <Input
                                value={draftName}
                                onChange={(e) => setDraftName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitRename(r.name);
                                }}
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
                          <p className="mt-2 text-[11px] text-gray-500">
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
          </table>
        </div>
      </div>
    </div>
  );
}
