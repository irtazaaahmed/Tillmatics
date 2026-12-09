'use client';

// Accounting ▸ Profit & Loss — Derived Revenue & Expense Statement.

import { useMemo, useState } from 'react';
import { Percent, Search, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { profitLoss, useAccounting, type BalanceRow } from '@/lib/accounting-store';
import { RANGE_OPTIONS, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const COL_WIDTHS = [86, 220, 120, 120];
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

export default function ProfitLossScreen({ range = '7d' }: { range?: RangeId }) {
  const { entries } = useAccounting();
  const [search, setSearch] = useState('');

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => new Set(windowDays(startOffset, endOffset)), [startOffset, endOffset]);

  const pl = useMemo(() => profitLoss(entries, days), [entries, days]);

  const q = search.trim().toLowerCase();
  const revRows = useMemo(
    () =>
      q
        ? pl.revenueRows.filter((r) =>
            [r.account.code, r.account.name].some((v) => v.toLowerCase().includes(q)),
          )
        : pl.revenueRows,
    [pl.revenueRows, q],
  );
  const expRows = useMemo(
    () =>
      q
        ? pl.expenseRows.filter((r) =>
            [r.account.code, r.account.name].some((v) => v.toLowerCase().includes(q)),
          )
        : pl.expenseRows,
    [pl.expenseRows, q],
  );

  const margin = pl.revenueTotal > 0 ? Math.round((pl.net / pl.revenueTotal) * 100) : 0;
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  const renderPanel = (
    title: string,
    sub: string,
    rows: BalanceRow[],
    amountOf: (r: BalanceRow) => number,
    total: number,
    barColor: string,
  ) => (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
      <div className="flex shrink-0 flex-col border-b border-gray-200 px-4 pt-4 pb-3">
        <h3 className="text-sm font-semibold leading-5 text-gray-900">{title}</h3>
        <p className="text-[11px] font-light leading-[16.5px] text-gray-500">{sub}</p>
      </div>
      <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
        <table
          data-erp-table="true"
          className={`w-full border-collapse text-[12px]${rows.length === 0 ? ' h-full' : ''}`}
          style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
        >
          <ColGroup widths={COL_WIDTHS} />
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
              <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Code</th>
              <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Account</th>
              <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Share</th>
              <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                  <EmptyPanel row title={`No ${title.toLowerCase()} posted`} />
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const amt = amountOf(r);
                const pct = total > 0 ? Math.round((amt / total) * 100) : 0;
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
                    <td className="px-3 py-2.5 align-middle truncate font-medium text-gray-900">
                      {r.account.name}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-gray-100">
                          <div
                            className={`h-full rounded-full ${barColor}`}
                            style={{ width: `${Math.max(amt > 0 ? 4 : 0, Math.min(100, pct))}%` }}
                          />
                        </div>
                        <span className="text-[11px] tabular-nums text-gray-500">{pct}%</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                      {rs(amt)}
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
              <td className="text-gray-900">Total</td>
              <td className="text-gray-500">{rows.length} accounts</td>
              <td />
              <td className="text-right text-gray-900">{rs(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Revenue"
          value={rs(pl.revenueTotal)}
          delta=""
          positive
          hint={`${pl.revenueRows.length} accounts · ${rangeLabel}`}
          icon={TrendingUp}
        />
        <StatCard
          label="Total Expenses"
          value={rs(pl.expenseTotal)}
          delta=""
          positive={pl.expenseTotal <= pl.revenueTotal}
          hint={`${pl.expenseRows.length} accounts posted`}
          icon={TrendingDown}
        />
        <StatCard
          label="Net Profit"
          value={rs(pl.net)}
          delta=""
          positive={pl.net >= 0}
          hint="Posted revenue minus posted expenses"
          icon={Wallet}
        />
        <StatCard
          label="Net Margin"
          value={`${margin}%`}
          delta=""
          positive={margin >= 0}
          hint="Accounting net profit margin"
          icon={Percent}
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
            placeholder="Search revenue or expense account..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
      </div>

      {/* Row 3: 50/50 Revenue & Expense Panels */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        {renderPanel(
          'Revenue Accounts',
          'Credit balances posted to revenue accounts',
          revRows,
          (r) => r.credit - r.debit,
          pl.revenueTotal,
          'bg-black',
        )}
        {renderPanel(
          'Expense Accounts',
          'Debit balances posted to expense accounts',
          expRows,
          (r) => r.debit - r.credit,
          pl.expenseTotal,
          'bg-red-600',
        )}
      </div>
    </div>
  );
}
