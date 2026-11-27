'use client';

// Overview band: the menu-engineering quadrant plot.
//
// Popularity (units sold in the banner window) against contribution margin (realized
// price minus what one plate costs today), split at the medians. The arithmetic and the
// verdict words live in lib/menu-engineering.ts, because the Catalog ▸ Menu table prints
// the same labels and the two must not drift.

import { useMemo } from 'react';
import {
  CartesianGrid,
  ReferenceArea,
  ReferenceLine,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, type ChartConfig } from '@/components/ui/chart';
import { AXIS_TICK, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { usePosCatalogProducts } from '@/lib/pos-products';
import { useBatches, useInventoryItems, useRecipes } from '@/lib/inventory-store';
import { ordersInRange } from '@/lib/pos-analytics';
import { RANGES, type RangeId } from '@/lib/dashboard-filters';
import {
  MENU_VERDICTS,
  MENU_VERDICT_ORDER,
  computeMenuEngineering,
  menuPresentation,
  type MenuRow,
} from '@/lib/menu-engineering';

// The band is the house card height (300.7px); this is the plot inside it.
const CHART_H = 'h-[220px]';

function TipLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-6">
      <span className="text-gray-500">{label}</span>
      <span className="font-bold tabular-nums text-gray-900">{value}</span>
    </div>
  );
}

// The house `ChartTooltip` reads a series name and a value; on a quadrant plot the
// only thing worth saying is which item this dot is, so this one prints the row.
function DotTip({ active, payload }: { active?: boolean; payload?: { payload?: MenuRow }[] }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="min-w-[11rem] rounded-lg border border-gray-200/80 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm">
      <p className="mb-1.5 border-b border-gray-100 pb-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-900">
        {row.name}
        {row.variant ? ` · ${row.variant}` : ''}
      </p>
      <div className="flex flex-col gap-1 text-xs">
        <TipLine label="Units sold" value={row.units.toLocaleString()} />
        <TipLine label="Revenue" value={formatMoney(row.revenue)} />
        <TipLine label="Contribution" value={formatMoney(row.margin)} />
        <TipLine label="Verdict" value={menuPresentation(row).label} />
      </div>
    </div>
  );
}

export default function MenuQuadrantsCard({ range, className = 'col-span-12 xl:col-span-4' }: { range: RangeId; className?: string }) {
  const orders = usePosOrders();
  const products = usePosCatalogProducts();
  const recipes = useRecipes();
  const items = useInventoryItems();
  const batches = useBatches();

  const report = useMemo(
    () =>
      computeMenuEngineering(ordersInRange(orders, range), { products, recipes, items, batches }),
    [orders, range, products, recipes, items, batches],
  );

  const plotted = useMemo(() => report.rows.filter((r) => r.verdict !== null), [report]);

  const domains = useMemo(() => {
    if (plotted.length === 0) return null;
    const units = plotted.map((r) => r.units);
    const margins = plotted.map((r) => r.margin);
    const lo = Math.min(...margins, 0);
    const hi = Math.max(...margins, 1);
    // A dot on the axis edge reads as clipped, so the plot gets a little air —
    // but only below zero when something actually IS below zero.
    const pad = (hi - lo) * 0.08 || 1;
    return {
      maxUnits: Math.ceil(Math.max(...units, 1) * 1.04),
      minMargin: lo < 0 ? lo - pad : 0,
      maxMargin: hi + pad,
    };
  }, [plotted]);

  const series = useMemo(
    () =>
      MENU_VERDICT_ORDER.map((v) => ({
        verdict: v,
        points: plotted.filter((r) => r.verdict === v),
      })).filter((s) => s.points.length > 0),
    [plotted],
  );

  const chartConfig = useMemo(
    () =>
      Object.fromEntries(
        MENU_VERDICT_ORDER.map((v) => [v, { label: MENU_VERDICTS[v].label, color: MENU_VERDICTS[v].dot }]),
      ) as ChartConfig,
    [],
  );

  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? '';

  // The row decides its own height: the two cards beside this one size to their content, so a
  // pinned 300.7px here used to leave the menu tier visibly unlevel.
  return (
    <Card className={`h-full gap-0 pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">
            Menu Quadrants
          </CardTitle>
          <span className="text-[11px] text-gray-400">
            {plotted.length} scored item{plotted.length === 1 ? '' : 's'} · {rangeLabel} · cross at{' '}
            {report.medians.units.toLocaleString()} units and {formatMoney(report.medians.margin)}
          </span>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 items-center px-4 py-2">
        {!domains ? (
          <p className={`flex items-center justify-center text-[12px] text-gray-400 ${CHART_H}`}>
            Nothing recorded in this period.
          </p>
        ) : (
          <ChartContainer config={chartConfig} className={`${CHART_H} w-full`}>
            <ScatterChart margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#eeeeee" />
              <XAxis
                type="number"
                dataKey="units"
                name="Units sold"
                domain={[0, domains.maxUnits]}
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ ...AXIS_TICK, fontSize: 11 }}
              />
              <YAxis
                type="number"
                dataKey="margin"
                name="Contribution"
                domain={[domains.minMargin, domains.maxMargin]}
                width={72}
                tickLine={false}
                axisLine={false}
                tick={{ ...AXIS_TICK, fontSize: 11 }}
                tickFormatter={(v: number) => formatMoney(v)}
              />
              <ReferenceArea
                x1={report.medians.units}
                x2={domains.maxUnits}
                y1={report.medians.margin}
                y2={domains.maxMargin}
                fill={MENU_VERDICTS.star.dot}
                fillOpacity={0.05}
                label={{ value: 'Star', position: 'insideTopRight', fill: '#10b981', fontSize: 11 }}
              />
              <ReferenceArea
                x1={0}
                x2={report.medians.units}
                y1={report.medians.margin}
                y2={domains.maxMargin}
                fill={MENU_VERDICTS.puzzle.dot}
                fillOpacity={0.05}
                label={{ value: 'Puzzle', position: 'insideTopLeft', fill: '#b45309', fontSize: 11 }}
              />
              <ReferenceArea
                x1={report.medians.units}
                x2={domains.maxUnits}
                y1={domains.minMargin}
                y2={report.medians.margin}
                fill={MENU_VERDICTS.plowhorse.dot}
                fillOpacity={0.04}
                label={{ value: 'Plowhorse', position: 'insideBottomRight', fill: '#404040', fontSize: 11 }}
              />
              <ReferenceArea
                x1={0}
                x2={report.medians.units}
                y1={domains.minMargin}
                y2={report.medians.margin}
                fill={MENU_VERDICTS.dog.dot}
                fillOpacity={0.05}
                label={{ value: 'Dog', position: 'insideBottomLeft', fill: '#dc2626', fontSize: 11 }}
              />
              <ReferenceLine x={report.medians.units} stroke="#a3a3a3" strokeDasharray="4 4" />
              <ReferenceLine y={report.medians.margin} stroke="#a3a3a3" strokeDasharray="4 4" />
              <Tooltip cursor={TOOLTIP_CURSOR} content={<DotTip />} />
              {series.map((s) => (
                <Scatter
                  key={s.verdict}
                  name={MENU_VERDICTS[s.verdict].label}
                  data={s.points}
                  fill={MENU_VERDICTS[s.verdict].dot}
                  fillOpacity={0.85}
                />
              ))}
            </ScatterChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
