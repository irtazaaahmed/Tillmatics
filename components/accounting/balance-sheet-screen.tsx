'use client';

// Accounting ▸ Balance Sheet — Derived Assets vs Liabilities & Equity Position.

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Landmark, Scale, Search } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { balanceSheet, useAccounting } from '@/lib/accounting-store';
import { RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const COL_WIDTHS = [90, 260, 150];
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

export default function BalanceSheetScreen({ range = '7d' }: { range?: RangeId }) {
  const { entries } = useAccounting();
  const [search, setSearch] = useState('');

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => new Set(windowDays(startOffset, endOffset)), [startOffset, endOffset]);

  const bs = useMemo(() => balanceSheet(entries, days), [entries, days]);
  const equity = bs.retainedForward + bs.currentResult;
  const liabPlusEquity = bs.liabilities + equity;
  const diff = bs.assets - liabPlusEquity;

  const q = search.trim().toLowerCase();
  const assetRows = useMemo(
    () =>
      q
        ? bs.assetRows.filter((r) =>
            [r.account.code, r.account.name].some((v) => v.toLowerCase().includes(q)),
          )
        : bs.assetRows,
    [bs.assetRows, q],
  );
  const liabRows = useMemo(
    () =>
      q
        ? bs.liabilityRows.filter((r) =>
            [r.account.code, r.account.name].some((v) => v.toLowerCase().includes(q)),
          )
        : bs.liabilityRows,
    [bs.liabilityRows, q],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Assets"
          value={rs(bs.assets)}
          delta=""
          positive
          hint={`${bs.assetRows.length} asset account${bs.assetRows.length === 1 ? '' : 's'} · As of ${bs.cutoff ?? 'today'}`}
          icon={Landmark}
        />
        <StatCard
          label="Total Liabilities"
          value={rs(bs.liabilities)}
          delta=""
          positive={bs.liabilities === 0}
          hint={`${bs.liabilityRows.length} liability account${bs.liabilityRows.length === 1 ? '' : 's'}`}
          icon={Scale}
        />
        <StatCard
          label="Total Equity"
          value={rs(equity)}
          delta=""
          positive={equity >= 0}
          hint={`Retained ${rs(bs.retainedForward)} · Current ${rs(bs.currentResult)}`}
          icon={Scale}
        />
        <StatCard
          label="Equation Check"
          value={diff === 0 ? 'Balanced' : rs(Math.abs(diff))}
          delta=""
          positive={diff === 0}
          hint="Assets = Liabilities + Equity"
          icon={diff === 0 ? CheckCircle2 : AlertTriangle}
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
            placeholder="Search asset or liability account..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
      </div>

      {/* Row 3: 50/50 Assets vs Liabilities & Equity Panels */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: Assets */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="flex shrink-0 flex-col border-b border-gray-200 px-4 pt-4 pb-3">
            <h3 className="text-sm font-semibold leading-5 text-gray-900">Assets</h3>
            <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
              Cumulative posted asset balances as of {bs.cutoff ?? 'today'}
            </p>
          </div>
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${assetRows.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Code</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Account</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {assetRows.length === 0 ? (
                  <tr>
                    <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No asset balances posted" />
                    </td>
                  </tr>
                ) : (
                  assetRows.map((r) => (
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
                      <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                        {rs(r.debit - r.credit)}
                      </td>
                    </tr>
                  ))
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
                  <td className="text-gray-900">Total</td>
                  <td className="text-gray-500">Assets</td>
                  <td className="text-right text-gray-900">{rs(bs.assets)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Right: Liabilities & Equity */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="flex shrink-0 flex-col border-b border-gray-200 px-4 pt-4 pb-3">
            <h3 className="text-sm font-semibold leading-5 text-gray-900">Liabilities &amp; Equity</h3>
            <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
              Posted liabilities plus retained and current-period equity
            </p>
          </div>
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Code</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Account</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {liabRows.map((r) => (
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
                    <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                      {rs(r.credit - r.debit)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-gray-50/50">
                  <td className="px-3 py-2.5 align-middle font-mono text-[11px] text-gray-400">EQ-1</td>
                  <td className="px-3 py-2.5 align-middle font-medium text-gray-700">
                    Retained Earnings (Carried Forward)
                  </td>
                  <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                    {rs(bs.retainedForward)}
                  </td>
                </tr>
                <tr className="bg-gray-50/50">
                  <td className="px-3 py-2.5 align-middle font-mono text-[11px] text-gray-400">EQ-2</td>
                  <td className="px-3 py-2.5 align-middle font-medium text-gray-700">
                    Current Period Net Result
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right align-middle font-semibold tabular-nums ${
                      bs.currentResult < 0 ? 'text-red-600' : 'text-emerald-700'
                    }`}
                  >
                    {rs(bs.currentResult)}
                  </td>
                </tr>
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
                  <td className="text-gray-900">Total</td>
                  <td className="text-gray-500">Liabilities + Equity</td>
                  <td className="text-right text-gray-900">{rs(liabPlusEquity)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
