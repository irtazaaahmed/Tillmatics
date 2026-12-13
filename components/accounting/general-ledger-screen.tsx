'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Accounting ▸ General Ledger — Per-Account Running Balance Ledger.

import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  FileBarChart,
  Scale,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { ledgerRows, useAccounting } from '@/lib/accounting-store';
import { RANGE_OPTIONS, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { dayShort } from '@/lib/expense-model';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const COL_WIDTHS = [115, 240, 180, 130, 125, 125, 140];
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

export default function GeneralLedgerScreen({
  range = '7d',
  initialAccountCode = '',
}: {
  range?: RangeId;
  initialAccountCode?: string;
}) {
  const { entries, accounts, costCentres } = useAccounting();
  const leaves = useMemo(() => accounts.filter((a) => !a.isHeader), [accounts]);

  const [accountCode, setAccountCode] = useState(initialAccountCode);
  const [accountOpen, setAccountOpen] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (initialAccountCode) setAccountCode(initialAccountCode);
  }, [initialAccountCode]);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => new Set(windowDays(startOffset, endOffset)), [startOffset, endOffset]);

  const activeCode = accountCode || leaves[0]?.code || '';
  const account = leaves.find((a) => a.code === activeCode);

  const activeRows = useMemo(
    () => ledgerRows(entries, activeCode, days),
    [entries, activeCode, days],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return activeRows;
    return activeRows.filter((r) =>
      [r.entry.memo, r.line.memo ?? '', r.entry.source, r.entry.date].some((v) =>
        v.toLowerCase().includes(q),
      ),
    );
  }, [activeRows, search]);

  const debit = filtered.reduce((s, r) => s + r.line.debit, 0);
  const credit = filtered.reduce((s, r) => s + r.line.credit, 0);
  const closing = filtered.length > 0 ? filtered[filtered.length - 1].running : 0;
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';
  const centreName = (id: string | null) =>
    id ? costCentres.find((c) => c.id === id)?.name ?? id : null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Movements"
          value={String(filtered.length)}
          delta=""
          positive
          hint={account ? `${account.code} ${account.name}` : 'Select an account'}
          icon={FileBarChart}
        />
        <StatCard
          label="Debited"
          value={rs(debit)}
          delta=""
          positive
          hint={`Sum of debits · ${rangeLabel}`}
          icon={TrendingUp}
        />
        <StatCard
          label="Credited"
          value={rs(credit)}
          delta=""
          positive
          hint="Sum of credits in view"
          icon={TrendingDown}
        />
        <StatCard
          label="Closing Balance"
          value={rs(closing)}
          delta=""
          positive={closing >= 0}
          hint="Running balance in normal side"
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
            placeholder="Search entry memo, line memo, or date..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Account Selector Dropdown */}
        <SubtabFilters>
<Popover open={accountOpen} onOpenChange={setAccountOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span className="max-w-[220px] truncate">
                {account ? `${account.code} — ${account.name}` : 'Select Account'}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${accountOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] max-h-64 w-72 overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {leaves.map((a) => (
              <button
                key={a.code}
                type="button"
                onClick={() => {
                  setAccountCode(a.code);
                  setAccountOpen(false);
                }}
                className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  activeCode === a.code ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                <span className="font-mono text-[11px] text-gray-400">{a.code}</span>
                <span className="truncate">{a.name}</span>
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Date</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Entry</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Line Memo</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Source</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Debit</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Credit</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Running</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No ledger movements for this account" />
                  </td>
                </tr>
              ) : (
                filtered.map((r, idx) => {
                  const centre = centreName(r.line.costCentreId ?? null);
                  return (
                    <tr key={`${r.entry.id}-${idx}`} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="font-medium text-gray-900">{dayShort(r.entry.date)}</p>
                        <p className="text-[10px] leading-tight text-gray-400">{r.entry.date}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <p className="truncate font-semibold text-gray-900" title={r.entry.memo}>
                          {r.entry.memo}
                        </p>
                        {centre && <p className="text-[10px] text-gray-400">Centre: {centre}</p>}
                      </td>
                      <td className="px-3 py-2.5 align-middle truncate text-gray-600">
                        {r.line.memo || '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                          {r.entry.source.replace('-', ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">
                        {r.line.debit > 0 ? rs(r.line.debit) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">
                        {r.line.credit > 0 ? rs(r.line.credit) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                        {rs(r.running)}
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
                  <td />
                  <td />
                  <td className="text-gray-900">{rs(debit)}</td>
                  <td className="text-gray-900">{rs(credit)}</td>
                  <td className="text-right text-gray-900">{rs(closing)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
