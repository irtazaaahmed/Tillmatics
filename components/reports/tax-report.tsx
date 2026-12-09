'use client';

/**
 * REPORTS — Tax.
 *
 * Built from the GST the till actually stamped on each order (`PosOrder.tax`,
 * written by `lib/tax-rollup` at checkout), grouped by business date. Nothing
 * here is derived from today's configured rate — a filing reports what was
 * collected. Cancelled/reversed tickets are excluded by the same rule the
 * Finance ▸ Taxes screen uses, so the two can never disagree.
 *
 * There is NO live FBR connection in this build. This screen never claims a
 * return was submitted or accepted; the e-invoice panel reports only the local
 * register's real state, matching components/compliance/einvoice-screen.tsx.
 * No filing numbers are ever invented.
 */

import { useMemo, useState } from 'react';
import { Landmark, Percent, Receipt, Scale, ShieldCheck, Wallet } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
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
import { businessDateOf, getBusinessSettings, usePosOrders } from '@/lib/pos-store';
import { taxRowsByDay, taxTotalsOf } from '@/lib/tax-rollup';
import { windowDays } from '@/lib/finance-rollup';
import { changeVs, taxRateRows } from '@/lib/report-queries';
import { useEInvoice } from '@/lib/einvoice-store';

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

const DAY_MS = 86_400_000;

export default function TaxReport({ period = '7d' }: { period?: PeriodId }) {
  const orders = usePosOrders();
  const settings = getBusinessSettings();
  const { records, settings: fbr } = useEInvoice();

  // Same exclusion tax-rollup applies to stamped rows — this is the real ledger.
  const live = useMemo(
    () => orders.filter((o) => o.status !== 'CANCELLED' && o.status !== 'REVERSED'),
    [orders],
  );

  const [range, setRange] = useState<PeriodId>(period);

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);

  // The window is empty when no settled ticket falls inside it — the page then
  // says so instead of printing a zero filing.
  const emptyWindow = useMemo(
    () => !live.some((o) => daySet.has(businessDateOf(o.createdAt))),
    [live, daySet],
  );

  // One pass over the stamped orders; the window filter and the previous-period
  // comparison both read these same rows, so every figure on screen has one owner.
  const allRows = useMemo(
    () => taxRowsByDay(orders, (o) => businessDateOf(o.createdAt)),
    [orders],
  );
  const rows = useMemo(() => allRows.filter((r) => daySet.has(r.date)), [allRows, daySet]);
  const totals = useMemo(() => taxTotalsOf(rows), [rows]);

  const previous = useMemo(() => {
    const prev = new Set(
      days.map((d) => new Date(Date.parse(`${d}T00:00:00Z`) - days.length * DAY_MS).toISOString().slice(0, 10)),
    );
    return taxTotalsOf(allRows.filter((r) => prev.has(r.date)));
  }, [allRows, days]);

  const windowOrders = useMemo(
    () => orders.filter((o) => daySet.has(businessDateOf(o.createdAt))),
    [orders, daySet],
  );
  const rates = useMemo(() => taxRateRows(windowOrders), [windowOrders]);
  const byRate = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rates) map.set(r.rateLabel, (map.get(r.rateLabel) ?? 0) + r.tax);
    return Array.from(map, ([name, value]) => ({ name, value })).filter((d) => d.value > 0);
  }, [rates]);

  const chartData = useMemo(
    () => rows.slice().reverse().map((r) => ({ label: dayLabel(r.date), date: r.date, tax: r.taxCollected })),
    [rows],
  );

  const taxChange = changeVs(totals.taxCollected, previous.taxCollected);
  const baseChange = changeVs(totals.taxableBase, previous.taxableBase);
  const queued = records.filter((r) => r.status === 'queued' || r.status === 'retrying').length;
  const fbrConfigured = !!fbr.pin && !!fbr.stn;

  const kpis = [
    { label: 'Tax Collected', value: currency(totals.taxCollected), delta: taxChange.delta, positive: (taxChange.pct ?? 0) >= 0, hint: 'GST stamped on settled orders', icon: Landmark },
    { label: 'Taxable Sales', value: currency(totals.taxableBase), delta: baseChange.delta, positive: (baseChange.pct ?? 0) >= 0, hint: 'Subtotal, delivery excluded', icon: Wallet },
    { label: 'Effective Rate', value: `${totals.effectiveRatePct}%`, delta: 'blended', positive: true, hint: `Configured now: ${settings.taxRatePct}%`, icon: Percent },
    { label: 'No Tax Charged', value: String(totals.untaxedOrders), delta: `${totals.orders ? Math.round((totals.untaxedOrders / totals.orders) * 100) : 0}% of tickets`, positive: totals.untaxedOrders === 0, hint: 'Sold at 0% or pre-rate', icon: ShieldCheck },
    { label: 'Rates in Use', value: String(new Set(rates.map((r) => r.rateLabel)).size), delta: 'window', positive: true, hint: 'Tax bands seen on orders', icon: Receipt },
    { label: 'E-invoice Register', value: String(records.length), delta: fbrConfigured ? `${queued} queued` : 'local only', positive: fbrConfigured, hint: 'Records stay on this till', icon: Scale },
  ];

  const empty = totals.orders === 0;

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
        description="The GST the till stamped on settled orders in the window you pick — grouped by business date, with the FBR field shapes built from those stamped totals."
        period={range}
        onPeriodChange={setRange}
      />

      {settings.taxRatePct <= 0 && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[12px] text-amber-900">
          No GST rate is configured, so orders carry no tax stamp. Set one in Admin ▸ Settings ▸ Taxes;
          sales from the next order onwards will appear here.
        </p>
      )}

      {emptyWindow ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once GST is stamped on settled orders in this window, the tax breakdown appears here.
          </p>
        </div>
      ) : (
        <>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel
          title="Tax Collected by Day"
          subtitle={`${opt.label} · GST stamped, per business date`}
          bare
        >
          {empty ? (
            <p className="py-10 text-center text-sm text-gray-400">
              No settled orders in this window. Tax appears here once sales are rung up.
            </p>
          ) : (
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                  <XAxis dataKey="label" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                  <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={48} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                  <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ tax: 'Tax' }} valueMap={{ tax: currency }} />} />
                  <Bar dataKey="tax" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel title="Tax by Rate" subtitle="Share of collected tax per stamped rate band" bare>
          {byRate.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-400">
              No tax was stamped on orders in this window.
            </p>
          ) : (
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <PieChart>
                  <Pie data={byRate} dataKey="value" nameKey="name" outerRadius={92} paddingAngle={3} cornerRadius={4} stroke="#fff" strokeWidth={2}>
                    {byRate.map((entry, i) => (
                      <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ value: currency }} />} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Tax Breakdown"
        subtitle="Taxable base and tax per stamped rate band, split by order channel"
      >
          <div className="-mx-1 overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[560px] border-collapse text-sm [&_td]:text-center [&_th]:text-center">
              <thead>
                <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                  <th className="px-3 py-2.5">Rate</th>
                  <th className="px-3 py-2.5">Channel</th>
                  <th className="px-3 py-2.5 text-right">Orders</th>
                  <th className="px-3 py-2.5 text-right">Taxable</th>
                  <th className="px-3 py-2.5 text-right">Tax</th>
                </tr>
              </thead>
              <tbody>
                {rates.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="Nothing to break down — no orders fell in this window." />
                    </td>
                  </tr>
                ) : (
                  rates.map((r) => (
                    <tr key={`${r.rateLabel}-${r.category}`} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2.5 text-left font-semibold text-gray-900">{r.rateLabel}</td>
                      <td className="px-3 py-2.5 text-gray-500">{r.category}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.orders}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{currency(r.taxable)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{r.tax ? currency(r.tax) : <span className="text-gray-300">—</span>}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                  <td className="px-3 py-3 text-left" colSpan={2}>Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.orders}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{currency(totals.taxableBase)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{currency(totals.taxCollected)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        <p className="mt-3 text-[11px] text-gray-400">
          Base = discounted item subtotal; delivery is excluded, matching the checkout math in
          lib/tax-rollup. Cancelled and reversed tickets carry no tax and are excluded.
          <span className="font-semibold text-gray-500"> Nothing here has been filed with the FBR</span> —
          this build has no live submission link; the e-invoice register on the compliance screen tracks
          local records only.
        </p>
      </Panel>
        </>
      )}
    </div>
  );
}
