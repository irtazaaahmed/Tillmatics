'use client';

/**
 * REPORTS — Waste.
 *
 * Every row here is a wastage log the floor actually wrote (`inventory-store`'s
 * `useWastage`) inside the chosen window. Cost is the `costImpact` the entry
 * recorded at write-off time; comps (Staff Meal/Comp) are carried on their own
 * lines and never summed into wastage cost — the exact exclusion
 * `wastageSummary` already enforces, reused rather than re-derived. Supplier
 * charge-backs are shown because the log stores a real `claim` object, not an
 * assumption.
 *
 * What was deleted rather than invented: an avoidable-vs-unavoidable split (the
 * form records a reason, never whether it was preventable), waste-per-cover
 * (covers are not stored against the wastage or linked to it), a freshness
 * score, and any cost estimate for entries logged without one.
 */

import { useMemo, useState } from 'react';
import { usePosOrders } from '@/lib/pos-store';
import { useExpenses, useSuppliers, useWastage } from '@/lib/inventory-store';
import { changeVs, wastageByDay, wastageByItem, wastageSummary } from '@/lib/report-queries';
import { rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { cn } from '@/lib/utils';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_INK,
  CHART_SERIES,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
} from '@/components/reports/chart-ui';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/* table-fixed widths — see the note in financial-report.tsx. */
const REASON_COL_W = 200;
const ITEM_COL_W = 240;
const NUM_COL_W = 92;
const MONEY_COL_W = 128;
const TABLE_MIN_W = ITEM_COL_W + NUM_COL_W * 2 + MONEY_COL_W * 2 + 110;

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

const money = (n: number) => (n ? currency(n) : <span className="text-gray-300">—</span>);

export default function WasteReport({ period = '7d' }: { period?: PeriodId }) {
  const liveLogs = useWastage();
  const suppliers = useSuppliers();
  const liveOrders = usePosOrders();
  const expenses = useExpenses();

  const [range, setRange] = useState<PeriodId>(period);
  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);
  const prevDays = useMemo(() => {
    const span = days.length;
    return windowDays(opt.startOffset + span, opt.endOffset + span);
  }, [days.length, opt.startOffset, opt.endOffset]);

  // The window is empty when no wastage entry falls inside it — the page then
  // says so instead of printing zero write-offs.
  const empty = useMemo(() => !liveLogs.some((l) => daySet.has(l.date)), [liveLogs, daySet]);

  const waste = useMemo(() => wastageSummary(liveLogs, daySet), [liveLogs, daySet]);
  const prevWaste = useMemo(() => wastageSummary(liveLogs, new Set(prevDays)), [liveLogs, prevDays]);
  const byDay = useMemo(() => wastageByDay(liveLogs, days), [liveLogs, days]);
  const byItem = useMemo(() => wastageByItem(liveLogs, daySet), [liveLogs, daySet]);

  /* net sales denominator — the Summary tab's basis: gross less discounts, before GST */
  const fin = useMemo(() => {
    const live = liveOrders.filter((o) => o.status !== 'CANCELLED');
    return sumRows(rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX));
  }, [liveOrders, expenses, days]);
  const netSales = fin.gross - fin.discounts;
  const wastePct = netSales > 0 ? (waste.cost / netSales) * 100 : null;

  const claimed = useMemo(
    () =>
      liveLogs
        .filter((l) => daySet.has(l.date) && l.claim)
        .map((l) => ({ log: l, supplier: suppliers.find((s) => s.id === l.claim!.supplierId) })),
    [liveLogs, suppliers, daySet],
  );
  const claimSum = claimed.reduce((s, c) => s + (c.log.claim?.amount ?? 0), 0);

  const costChange = changeVs(waste.cost, prevWaste.cost);

  const kpis = [
    {
      label: 'Wastage cost',
      value: waste.cost ? currency(waste.cost) : '—',
      delta: costChange.delta,
      positive: costChange.pct === null || costChange.pct <= 0,
      hint: 'As written on each entry',
    },
    {
      label: 'Entries logged',
      value: `${waste.entries}`,
      delta: `${days.length ? Math.round((waste.entries / days.length) * 10) / 10 : 0}/day`,
      positive: true,
      hint: 'Comps logged on this form',
    },
    {
      label: 'Waste % of net sales',
      value: wastePct === null ? '—' : `${Math.round(wastePct * 10) / 10}%`,
      delta: netSales ? 'booked sales' : 'no sales',
      positive: wastePct !== null && wastePct <= 5,
      hint: netSales ? `${currency(waste.cost)} vs ${currency(netSales)} net sales` : 'no sales to weigh against',
    },
    {
      label: 'Comped out',
      value: waste.comped ? currency(waste.comped) : '—',
      delta: 'kept separate',
      positive: true,
      hint: 'Never summed into wastage cost',
    },
    {
      label: 'Charged to suppliers',
      value: claimSum ? currency(claimSum) : '—',
      delta: `${claimed.length} claim${claimed.length === 1 ? '' : 's'}`,
      positive: true,
      hint: 'Credited against payables',
    },
    {
      label: 'Items written off',
      value: `${byItem.length}`,
      delta: `${byItem.filter((r) => r.cost > 0).length} with cost`,
      positive: true,
      hint: 'Distinct stock names logged',
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>
      </div>

      <ReportControls
        description="Everything the floor wrote off, at the cost each entry recorded — by day, by reason, by item, with supplier charge-backs where one was raised."
        period={range}
        onPeriodChange={setRange}
      />

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once wastage is logged in this window, the write-off breakdown appears here.
          </p>
        </div>
      ) : (
        <>
      <Panel title="Written off, day by day" subtitle={`${opt.label} · comps plotted apart; quiet days stay visible as gaps`}>
        {empty ? (
          <p className="py-10 text-center text-sm text-gray-400">Nothing was written off in this window.</p>
        ) : (
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byDay.map((d) => ({ ...d, label: dayLabel(d.day) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={GRID_STROKE} vertical={false} />
                <XAxis dataKey="label" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ cost: 'Wastage', comped: 'Comps (separate)' }} valueMap={{ cost: currency, comped: currency }} />} />
                <Bar dataKey="cost" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={28} name="Wastage" />
                <Bar dataKey="comped" fill={CHART_SERIES[3]} radius={[4, 4, 0, 0]} maxBarSize={28} name="Comps (separate)" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Panel title="By reason" subtitle="the reason the entry was filed under — as chosen on the floor, not reclassified here">
            <div className="min-h-0 overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
              <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]">
                <colgroup>
                  <col style={{ width: REASON_COL_W }} />
                  <col style={{ width: MONEY_COL_W }} />
                  <col />
                </colgroup>
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="px-3 py-3 text-left font-normal">Reason</th>
                    <th className="px-3 py-3 text-right font-normal">Cost</th>
                    <th className="px-3 py-3 text-right font-normal">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {waste.reasons.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-3 py-0 align-middle">
                        <EmptyPanel row title={empty ? 'No entries in this window.' : 'All entries were comps.'} />
                      </td>
                    </tr>
                  ) : (
                  waste.reasons.map((r) => (
                    <tr key={r.reason} className="group transition-colors hover:bg-gray-100">
                      <td className="px-3 py-3 text-left font-medium text-gray-900">{r.reason}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-700">{money(r.cost)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-500">
                        {waste.cost ? `${Math.round((r.cost / waste.cost) * 100)}%` : '—'}
                      </td>
                    </tr>
                  ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-gray-300 bg-gray-50">
                    <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Wastage cost</td>
                    <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(waste.cost)}</td>
                    <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-600">100%</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          {!!waste.comped && (
            <p className="mt-3 text-[11px] leading-4 text-gray-400">
              Plus {currency(waste.comped)} logged as Staff Meal/Comp — a different kind of give-away, excluded above exactly as the
              wastage ledger excludes it.
            </p>
          )}
        </Panel>

        <Panel title="Claims raised on suppliers" subtitle="charge-backs stored on the wastage entries — credited against that supplier's payable">
            <div className="min-h-0 max-h-[380px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
              <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]">
                <colgroup>
                  <col style={{ width: 110 }} />
                  <col style={{ width: ITEM_COL_W }} />
                  <col />
                  <col style={{ width: MONEY_COL_W }} />
                </colgroup>
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="px-3 py-3 text-left font-normal">Date</th>
                    <th className="px-3 py-3 text-left font-normal">Item</th>
                    <th className="px-3 py-3 text-left font-normal">Supplier</th>
                    <th className="px-3 py-3 text-right font-normal">Claim</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {claimed.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No supplier was charged back for anything written off in this window." />
                      </td>
                    </tr>
                  ) : (
                  claimed.map(({ log, supplier }) => (
                    <tr key={log.id} className="group transition-colors hover:bg-gray-100">
                      <td className="px-3 py-3 text-left text-gray-700">{dayLabel(log.date)}</td>
                      <td className="truncate px-3 py-3 text-left text-gray-900" title={log.itemName}>{log.itemName}</td>
                      <td className="px-3 py-3 text-left text-gray-700">
                        {supplier?.name ?? <span className="text-gray-400">supplier no longer on file</span>}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-900">{currency(log.claim?.amount ?? 0)}</td>
                    </tr>
                  ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-gray-300 bg-gray-50">
                    <td colSpan={3} className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Total claimed</td>
                    <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(claimSum)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
        </Panel>
      </div>

      <Panel title="By item" subtitle="windowed wastage grouped by the stock name the entry carried — cost and comps on the same row, summed apart">
          <div className="min-h-0 max-h-[480px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
            <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_W }}>
              <colgroup>
                <col style={{ width: ITEM_COL_W }} />
                <col style={{ width: NUM_COL_W }} />
                <col style={{ width: 110 }} />
                <col style={{ width: NUM_COL_W }} />
                <col style={{ width: MONEY_COL_W }} />
                <col style={{ width: MONEY_COL_W }} />
              </colgroup>
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="px-3 py-3 text-left font-normal">Item</th>
                  <th className="px-3 py-3 text-right font-normal">Qty</th>
                  <th className="px-3 py-3 text-left font-normal">Unit</th>
                  <th className="px-3 py-3 text-center font-normal">Entries</th>
                  <th className="px-3 py-3 text-right font-normal">Wastage cost</th>
                  <th className="px-3 py-3 text-right font-normal">Comped</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {byItem.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="Nothing was written off in this window." />
                    </td>
                  </tr>
                ) : (
                byItem.map((r) => (
                  <tr key={r.itemName} className="group transition-colors hover:bg-gray-100">
                    <td className="truncate px-3 py-3 text-left font-medium text-gray-900" title={r.itemName}>{r.itemName}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-700">{r.qty}</td>
                    <td className="px-3 py-3 text-left text-gray-500">{r.unit}</td>
                    <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.entries}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-900">{money(r.cost)}</td>
                    <td className={cn('px-3 py-3 text-right tabular-nums', r.comped ? 'text-gray-500' : 'text-gray-300')}>
                      {r.comped ? currency(r.comped) : '—'}
                    </td>
                  </tr>
                ))
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-300 bg-gray-50">
                  <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Total</td>
                  <td colSpan={2} />
                  <td className="px-3 py-3 text-center text-[12px] font-bold tabular-nums text-gray-900">{byItem.reduce((s, r) => s + r.entries, 0)}</td>
                  <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(byItem.reduce((s, r) => s + r.cost, 0))}</td>
                  <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-600">{currency(byItem.reduce((s, r) => s + r.comped, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        <p className="mt-3 text-[11px] leading-4 text-gray-400">
          The by-item costs foot to the headline wastage cost, and the day chart sums to it too — three cuts of the same logged entries,
          no fourth source. Qty is the quantity written on the entry in its own unit; mixing units across items in a total would be
          meaningless, so quantities are never summed between rows.
        </p>
      </Panel>
        </>
      )}
    </div>
  );
}
