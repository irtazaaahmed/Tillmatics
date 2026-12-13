'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Accounting ▸ Cost Centres — Department / Cost-Centre Rollup & Label Management.

import { useEffect, useMemo, useState } from 'react';
import { AlertCircle,
  Building2,
  ChevronDown,
  LayoutGrid,
  RotateCcw,
  Search } from 'lucide-react';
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
import {
  addCostCentre,
  costCentreRollup,
  setCostCentreActive,
  useAccounting,
} from '@/lib/accounting-store';
import { RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (paisa: number) => formatMoney(paisa / 100, true);

type ScopeFilter = 'all' | 'active' | 'retired';

const SCOPE_OPTIONS: { key: ScopeFilter; label: string }[] = [
  { key: 'all', label: 'All Centres' },
  { key: 'active', label: 'Active Only' },
  { key: 'retired', label: 'Retired Only' },
];

const COL_WIDTHS = [220, 100, 90, 135, 135, 135, 130, 68];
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

export default function CostCentresScreen({ range = '7d' }: { range?: RangeId }) {
  const { entries, costCentres } = useAccounting();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [scopeOpen, setScopeOpen] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  useEffect(() => {
    const onNew = () => {
      setDraftName('');
      setFormErr(null);
      setAddOpen(true);
    };
    window.addEventListener('pos:acc-new-centre', onNew as EventListener);
    return () => window.removeEventListener('pos:acc-new-centre', onNew as EventListener);
  }, []);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => new Set(windowDays(startOffset, endOffset)), [startOffset, endOffset]);

  const rollup = useMemo(() => costCentreRollup(entries, days), [entries, days]);

  const rollupMap = useMemo(() => new Map(rollup.map((r) => [r.id, r])), [rollup]);
  const unallocated = rollupMap.get('unallocated');

  const combinedRows = useMemo(() => {
    const list = costCentres.map((c) => {
      const r = rollupMap.get(c.id);
      const debit = r?.debit ?? 0;
      const credit = r?.credit ?? 0;
      return {
        id: c.id,
        name: c.name,
        active: c.active,
        isSystem: false,
        lines: r?.lines ?? 0,
        debit,
        credit,
        net: debit - credit,
      };
    });
    if (unallocated && unallocated.lines > 0) {
      list.push({
        id: 'unallocated',
        name: 'Unallocated',
        active: true,
        isSystem: true,
        lines: unallocated.lines,
        debit: unallocated.debit,
        credit: unallocated.credit,
        net: unallocated.debit - unallocated.credit,
      });
    }
    return list;
  }, [costCentres, rollupMap, unallocated]);

  const maxNet = Math.max(1, ...combinedRows.map((r) => Math.abs(r.net)));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return combinedRows.filter((r) => {
      if (scope === 'active' && !r.active) return false;
      if (scope === 'retired' && r.active) return false;
      return !q || r.name.toLowerCase().includes(q);
    });
  }, [combinedRows, scope, search]);

  const taggedLines = rollup.reduce((s, r) => (r.id === 'unallocated' ? s : s + r.lines), 0);
  const totalLines = rollup.reduce((s, r) => s + r.lines, 0);
  const heaviest = combinedRows
    .filter((r) => !r.isSystem)
    .reduce((best, r) => (r.net > (best?.net ?? 0) ? r : best), combinedRows[0]);

  const totals = useMemo(
    () => ({
      lines: filtered.reduce((s, r) => s + r.lines, 0),
      debit: filtered.reduce((s, r) => s + r.debit, 0),
      credit: filtered.reduce((s, r) => s + r.credit, 0),
      net: filtered.reduce((s, r) => s + r.net, 0),
    }),
    [filtered],
  );

  const handleAdd = () => {
    const out = addCostCentre(draftName.trim());
    if (!out.ok) {
      setFormErr(out.error ?? 'Could not add cost centre.');
      return;
    }
    push(`Added cost centre "${draftName.trim()}"`);
    setAddOpen(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Centres"
          value={String(costCentres.filter((c) => c.active).length)}
          delta=""
          positive
          hint={`${costCentres.length} defined in total`}
          icon={LayoutGrid}
        />
        <StatCard
          label="Tagged Lines"
          value={`${taggedLines}/${totalLines}`}
          delta=""
          positive={!totalLines || taggedLines > 0}
          hint="Journal lines tagged to a centre"
          icon={Building2}
        />
        <StatCard
          label="Unallocated"
          value={rs(unallocated ? unallocated.debit - unallocated.credit : 0)}
          delta=""
          positive={!unallocated?.lines}
          hint={`${unallocated?.lines ?? 0} lines without a centre tag`}
          icon={AlertCircle}
        />
        <StatCard
          label="Heaviest Centre"
          value={heaviest && heaviest.net > 0 ? heaviest.name : '—'}
          delta=""
          positive
          hint={heaviest && heaviest.net > 0 ? `${rs(heaviest.net)} net debits` : 'No centre debits posted yet'}
          icon={LayoutGrid}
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
            placeholder="Search cost centre..."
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Cost Centre</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Lines</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Debited</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Credited</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Net Cost</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Share</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No cost centres match your filter" />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const pct = Math.min(100, Math.round((Math.abs(r.net) / maxNet) * 100));
                  return (
                    <tr key={r.id} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`block truncate font-semibold ${
                            r.active ? 'text-gray-900' : 'text-gray-400 line-through'
                          }`}
                        >
                          {r.name}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                            r.isSystem
                              ? 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20'
                              : r.active
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                              : 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15'
                          }`}
                        >
                          {r.isSystem ? 'Untagged' : r.active ? 'Active' : 'Retired'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {r.lines || '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {r.debit > 0 ? rs(r.debit) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {r.credit > 0 ? rs(r.credit) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {r.net !== 0 ? rs(r.net) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        {r.net !== 0 ? (
                          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-gray-100">
                            <div
                              className={`h-full rounded-full ${r.isSystem ? 'bg-amber-500' : 'bg-black'}`}
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        {!r.isSystem && (
                          <button
                            type="button"
                            onClick={() => {
                              setCostCentreActive(r.id, !r.active);
                              push(r.active ? `Retired "${r.name}"` : `Restored "${r.name}"`);
                            }}
                            title={r.active ? 'Retire centre' : 'Restore centre'}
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
                        )}
                      </td>
                    </tr>
                  );
                })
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
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td className="text-gray-700">{totals.lines}</td>
                  <td className="text-gray-900">{rs(totals.debit)}</td>
                  <td className="text-gray-900">{rs(totals.credit)}</td>
                  <td className="text-gray-900">{rs(totals.net)}</td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Add Cost Centre Modal */}
      {addOpen && (
        <Modal
          open={addOpen}
          onClose={() => setAddOpen(false)}
          title="Add Cost Centre"
          subtitle="Create a department label for tagging journal expense lines"
          maxWidth="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleAdd}>Add Centre</Button>
            </>
          }
        >
          <div className="space-y-3">
            <div>
              <FieldLabel>Cost Centre Name *</FieldLabel>
              <Input
                value={draftName}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  setFormErr(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleAdd();
                }}
                placeholder="e.g. Bakery, Catering, Cloud Kitchen"
                autoFocus
              />
            </div>
            {formErr && <p className="text-xs font-medium text-red-600">{formErr}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
