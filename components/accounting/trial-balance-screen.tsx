'use client';

// Accounting ▸ Trial Balance — Derived Double-Entry Verification Register.

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Scale, Search } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { trialBalance, useAccounting } from '@/lib/accounting-store';
import { RANGE_OPTIONS, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const COL_WIDTHS = [110, 320, 130, 160, 160];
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

export default function TrialBalanceScreen({ range = '7d' }: { range?: RangeId }) {
  const { entries } = useAccounting();
  const [search, setSearch] = useState('');

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => new Set(windowDays(startOffset, endOffset)), [startOffset, endOffset]);

  const tb = useMemo(() => trialBalance(entries, days), [entries, days]);
  const diff = tb.debitTotal - tb.creditTotal;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tb.rows;
    return tb.rows.filter((r) =>
      [r.account.code, r.account.name, r.account.type].some((v) => v.toLowerCase().includes(q)),
    );
  }, [tb.rows, search]);

  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Debits"
          value={rs(tb.debitTotal)}
          delta=""
          positive
          hint={`${tb.rows.length} accounts with movement`}
          icon={Scale}
        />
        <StatCard
          label="Total Credits"
          value={rs(tb.creditTotal)}
          delta=""
          positive
          hint={rangeLabel}
          icon={Scale}
        />
        <StatCard
          label="Difference"
          value={rs(Math.abs(diff))}
          delta=""
          positive={diff === 0}
          hint={diff === 0 ? 'Ledger is in exact balance' : 'Out of balance — inspect journal'}
          icon={diff === 0 ? CheckCircle2 : AlertTriangle}
        />
        <StatCard
          label="Journal Entries"
          value={String(entries.length)}
          delta=""
          positive
          hint="Recomputed live on every render"
          icon={CheckCircle2}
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
            placeholder="Search account code, name, or type..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Code</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Account</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Type</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Debit</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No posted movements yet" />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const net = r.debit - r.credit;
                  const dr = net > 0 ? net : 0;
                  const cr = net < 0 ? -net : 0;
                  return (
                    <tr
                      key={r.account.code}
                      onClick={() =>
                        window.dispatchEvent(
                          new CustomEvent('pos:acc-open-ledger', { detail: { accountCode: r.account.code } }),
                        )
                      }
                      title="Open General Ledger for this account"
                      className="cursor-pointer transition-colors hover:bg-gray-50"
                    >
                      <td className="px-3 py-2.5 align-middle font-mono text-[11px] font-semibold text-gray-900">
                        {r.account.code}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-medium text-gray-900">
                        {r.account.name}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                          {r.account.type}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {dr > 0 ? rs(dr) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                        {cr > 0 ? rs(cr) : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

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
                <td className={diff === 0 ? 'text-emerald-700' : 'text-red-600'}>
                  {diff === 0 ? 'Balanced' : `Variance ${rs(Math.abs(diff))}`}
                </td>
                <td />
                <td className="text-gray-900">{rs(tb.debitTotal)}</td>
                <td className="text-right text-gray-900">{rs(tb.creditTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
