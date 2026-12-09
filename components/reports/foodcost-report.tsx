'use client';

/**
 * REPORTS — Food Cost.
 *
 * The honest version of "food cost": the inventory ledger knows the cost of a
 * sale's stock draw ONLY where the sold line resolves to something the till can
 * deduct — an active recipe (or same-named Purchasable stock item) for the
 * dish, which is exactly the chain `applySaleDeduction` walks. Every draw that
 * deduction books is already a RECIPE_CONSUMPTION/SALE_CONSUMPTION transaction
 * carrying its real FIFO cost, so the headline number is `movementRows`-summed
 * ledger cost, not a plate-cost estimate applied to all sales.
 *
 * Data sources: `pos:orders` line items, the inventory ledger (`useTransactions`
 * / `useRecipes` / `useInventoryItems` / `useBatches`), `useWastage`, and the
 * tested `computeMenuEngineering` rollup for the dish detail — the same maths
 * the Catalog ▸ Menu screen and the Items tab use, so no two reports disagree.
 *
 * What was deleted rather than invented: a whole-sales COGS percentage (most
 * lines book no draw, and scaling the mapped ratio to all revenue would be
 * fabrication), a theoretical-vs-booked variance (the ledger buckets by calendar
 * day, sales by business day, and nothing stored reconciles the two), and any
 * cost figure for unmapped lines — they appear as their own revenue row instead.
 */

import { useMemo, useState } from 'react';
import { businessDateOf, usePosOrders } from '@/lib/pos-store';
import { usePosCatalogProducts } from '@/lib/pos-products';
import {
  recipeFor,
  useBatches,
  useInventoryItems,
  useRecipes,
  useTransactions,
  useWastage,
} from '@/lib/inventory-store';
import { MENU_COST_NOTE, computeMenuEngineering } from '@/lib/menu-engineering';
import { bucketForLine, changeVs, foodCostSplit, movementRows, normLineName, wastageSummary, type LineBucket } from '@/lib/report-queries';
import { windowDays } from '@/lib/finance-rollup';
import { cn } from '@/lib/utils';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_MID,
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
const DISH_COL_W = 240;
const CAT_COL_W = 120;
const UNITS_COL_W = 88;
const MONEY_COL_W = 124;
const BASIS_COL_W = 148;
const DRAW_COL_W = 148;
const SPLIT_MIN_W = DISH_COL_W + UNITS_COL_W * 2 + MONEY_COL_W * 2 + 120 + DRAW_COL_W;

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

const money = (n: number) => (n ? currency(n) : <span className="text-gray-300">—</span>);

export default function FoodCostReport({ period = '7d' }: { period?: PeriodId }) {
  const orders = usePosOrders();
  const products = usePosCatalogProducts();
  const recipes = useRecipes();
  const items = useInventoryItems();
  const batches = useBatches();
  const transactions = useTransactions();
  const wastageLogs = useWastage();

  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const [range, setRange] = useState<PeriodId>(period);

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);
  const prevDays = useMemo(() => {
    const span = days.length;
    return windowDays(opt.startOffset + span, opt.endOffset + span);
  }, [days.length, opt.startOffset, opt.endOffset]);

  const windowOrders = useMemo(() => live.filter((o) => daySet.has(businessDateOf(o.createdAt))), [live, daySet]);
  const prevWindowOrders = useMemo(() => {
    const prevSet = new Set(prevDays);
    return live.filter((o) => prevSet.has(businessDateOf(o.createdAt)));
  }, [live, prevDays]);

  /* ---- the ledger: what stock actually moved, at booked cost ---- */

  const movement = useMemo(() => movementRows(transactions, days), [transactions, days]);
  const prevMovement = useMemo(() => movementRows(transactions, prevDays), [transactions, prevDays]);

  // The window is empty when no sold line and no ledger movement is booked in
  // it — the page then says so instead of printing a zero ratio.
  const empty =
    !windowOrders.some((o) => (o.items ?? []).some((l) => normLineName(l.name))) &&
    movement.every((m) => m.consumed === 0 && m.received === 0);

  const purchasableNames = useMemo(
    () => new Set(items.filter((i) => i.itemType === 'Purchasable').map((i) => normLineName(i.name))),
    [items],
  );

  /** The recipe/stock test `bucketForLine` needs, handed over as a predicate so the
   *  rule itself stays in `lib/report-queries` where the Overview reads it too. */
  const isMappedLine = useMemo(
    () => (key: string, variant?: string) => Boolean(recipeFor(recipes, key, variant)) || purchasableNames.has(key),
    [recipes, purchasableNames],
  );

  /* ---- coverage split: every sold line bucketed by whether a draw books ---- */

  const splitLines = useMemo(
    () =>
      windowOrders
        .flatMap((o) => o.items ?? [])
        .filter((l) => normLineName(l.name))
        .map((l) => ({
          revenue: l.total ?? (l.price || 0) * (l.quantity || 0),
          units: l.quantity || 0,
          bucket: bucketForLine(l, isMappedLine),
        })),
    [windowOrders, isMappedLine],
  );

  /* ---- the ledger: what stock actually moved, at booked cost ---- */

  const bookedDraw = useMemo(() => movement.reduce((s, m) => s + m.consumed, 0), [movement]);
  const prevDraw = useMemo(() => prevMovement.reduce((s, m) => s + m.consumed, 0), [prevMovement]);
  const received = useMemo(() => movement.reduce((s, m) => s + m.received, 0), [movement]);
  const splitWithCost = useMemo(() => foodCostSplit(splitLines, bookedDraw), [splitLines, bookedDraw]);

  const waste = useMemo(() => wastageSummary(wastageLogs, daySet), [wastageLogs, daySet]);
  const prevWaste = useMemo(() => wastageSummary(wastageLogs, new Set(prevDays)), [wastageLogs, prevDays]);

  const drawChange = changeVs(bookedDraw, prevDraw);
  const wasteChange = changeVs(waste.cost, prevWaste.cost);

  /* ---- dish detail, through the tested menu-engineering rollup ---- */

  const menu = useMemo(
    () => computeMenuEngineering(windowOrders, { products, recipes, items, batches }),
    [windowOrders, products, recipes, items, batches],
  );
  const soldRows = useMemo(() => [...menu.rows].sort((a, b) => b.revenue - a.revenue).filter((r) => r.sold), [menu]);

  /* per-dish draw status, from the same line-level buckets as the split. */
  const drawByKey = useMemo(() => {
    const map = new Map<string, Set<LineBucket>>();
    for (const o of windowOrders) {
      for (const l of o.items ?? []) {
        const name = normLineName(l.name ?? '');
        if (!name) continue;
        const key = `${name}|${normLineName(l.variant ?? '')}`;
        const set = map.get(key) ?? new Set<LineBucket>();
        set.add(bucketForLine(l, isMappedLine));
        map.set(key, set);
      }
    }
    return map;
  }, [windowOrders, isMappedLine]);

  const pctText = splitWithCost.pct === null ? null : `${Math.round(splitWithCost.pct * 10) / 10}%`;
  const unmappedShare = splitWithCost.totalRevenue
    ? Math.round((splitWithCost.unmappedRevenue / splitWithCost.totalRevenue) * 100)
    : 0;
  const mappedShare = splitWithCost.totalRevenue
    ? Math.round((splitWithCost.mappedRevenue / splitWithCost.totalRevenue) * 100)
    : 0;

  const kpis = [
    {
      label: 'Booked draw',
      value: bookedDraw ? currency(bookedDraw) : '—',
      delta: drawChange.delta,
      // A bigger draw than last window is spending, not winning.
      positive: drawChange.pct === null || drawChange.pct <= 0,
      hint: 'FIFO cost booked at sale time',
    },
    {
      label: 'Mapped sales',
      value: currency(splitWithCost.mappedRevenue),
      delta: `${mappedShare}% of item revenue`,
      positive: true,
      hint: `${splitWithCost.mappedLines} line${splitWithCost.mappedLines === 1 ? '' : 's'} booking a stock draw`,
    },
    {
      label: 'Food cost %',
      value: pctText ?? '—',
      delta: pctText ? `draw ÷ mapped sales` : 'no mapped sales',
      positive: splitWithCost.pct !== null && splitWithCost.pct <= 35,
      hint: pctText ? `${currency(bookedDraw)} drawn against ${currency(splitWithCost.mappedRevenue)}` : 'needs mapped revenue in window',
    },
    {
      label: 'Unmapped sales',
      value: currency(splitWithCost.unmappedRevenue),
      delta: `${unmappedShare}% of item revenue`,
      positive: unmappedShare === 0,
      hint: 'No draw booked — cost stays out',
    },
    {
      label: 'Goods received',
      value: received ? currency(received) : '—',
      delta: `${movement.filter((m) => m.received > 0).length} day${movement.filter((m) => m.received > 0).length === 1 ? '' : 's'} of receipts`,
      positive: true,
      hint: 'Purchase receipts valued at stored lot cost',
    },
    {
      label: 'Wastage write-off',
      value: waste.cost ? currency(waste.cost) : '—',
      delta: wasteChange.delta,
      positive: wasteChange.pct === null || wasteChange.pct <= 0,
      hint: `${waste.entries} entries${waste.comped ? ` · ${currency(waste.comped)} comps apart` : ''}`,
    },
  ];

  const splitRows = [
    { key: 'mapped', label: 'Mapped lines', sub: 'recipe or same-named stock item', row: splitWithCost.mappedRevenue, units: splitWithCost.mappedUnits, lines: splitWithCost.mappedLines },
    { key: 'deal', label: 'Deal lines', sub: 'deducted per component', row: splitWithCost.dealRevenue, units: splitWithCost.dealUnits, lines: splitWithCost.dealLines },
    { key: 'unmapped', label: 'Unmapped lines', sub: 'no stock draw is booked', row: splitWithCost.unmappedRevenue, units: splitWithCost.unmappedUnits, lines: splitWithCost.unmappedLines },
  ];

  const nothingSold = splitWithCost.totalRevenue === 0;
  const noMovement = bookedDraw === 0 && received === 0;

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
        description="What the kitchen actually drew off the shelf, at the cost the ledger booked — plus an explicit statement of which sales the ledger can see."
        period={range}
        onPeriodChange={setRange}
      />

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once dishes are sold or stock moves in this window, the food-cost picture appears here.
          </p>
        </div>
      ) : (
        <>
      <Panel
        title="What the ratio covers"
        subtitle={`${opt.label} · every sold line, bucketed by whether the till books a stock draw for it`}
      >
        <div className="min-h-0 overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
          <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: SPLIT_MIN_W }}>
            <colgroup>
              <col style={{ width: DISH_COL_W }} />
              <col style={{ width: UNITS_COL_W }} />
              <col style={{ width: UNITS_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
              <col style={{ width: 120 }} />
              <col style={{ width: DRAW_COL_W }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left font-normal">Coverage</th>
                <th className="px-3 py-3 text-center font-normal">Lines</th>
                <th className="px-3 py-3 text-center font-normal">Units</th>
                <th className="px-3 py-3 text-right font-normal">Revenue</th>
                <th className="px-3 py-3 text-right font-normal">Share</th>
                <th className="px-3 py-3 text-left font-normal">Cost visible here?</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {nothingSold ? (
                <tr>
                  <td colSpan={6} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="Nothing was sold in this window, so there is no food cost to report" />
                  </td>
                </tr>
              ) : (
                splitRows.map((r) => (
                  <tr key={r.key} className="group transition-colors hover:bg-gray-100">
                    <td className="px-3 py-3 text-left">
                      <div className="font-medium text-gray-900">{r.label}</div>
                      <div className="text-[11px] text-gray-400">{r.sub}</div>
                    </td>
                    <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.lines}</td>
                    <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.units}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-900">{money(r.row)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-gray-500">
                      {splitWithCost.totalRevenue ? `${Math.round((r.row / splitWithCost.totalRevenue) * 100)}%` : '—'}
                    </td>
                    <td className="px-3 py-3 text-left text-[11px]">
                      {r.key === 'mapped' ? (
                        <span className="text-emerald-700">Yes — summed as the booked draw</span>
                      ) : r.key === 'deal' ? (
                        <span className="text-gray-500">Only via its component lines</span>
                      ) : (
                        <span className="text-amber-700">No — never estimated into the ratio</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-300 bg-gray-50">
                <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Total item revenue</td>
                <td className="px-3 py-3 text-center text-[12px] font-bold tabular-nums text-gray-900">
                  {splitWithCost.mappedLines + splitWithCost.dealLines + splitWithCost.unmappedLines}
                </td>
                <td className="px-3 py-3 text-center text-[12px] font-bold tabular-nums text-gray-900">
                  {splitWithCost.mappedUnits + splitWithCost.dealUnits + splitWithCost.unmappedUnits}
                </td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(splitWithCost.totalRevenue)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-600">100%</td>
                <td className="px-3 py-3 text-left text-[11px] text-gray-500">
                  Booked draw {currency(bookedDraw)} = {pctText ?? '—'} of mapped
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-4 text-gray-400">
          A sale books a stock draw only when its line resolves the way <span className="font-mono">applySaleDeduction</span> resolves it —
          an active recipe for the name (at its variant) or a same-named Purchasable stock item. Lines above that match nothing leave no
          trace in the inventory ledger, so their cost is stated as absent, never inferred. Deal revenue sits in its own row because a deal
          deducts stock component-by-component, not at line level.
        </p>
      </Panel>

      <Panel
        title="Stock movement"
        subtitle="Cost booked into and out of the inventory ledger · ledger days are calendar days (transaction timestamps)"
      >
        {noMovement ? (
          <p className="py-10 text-center text-sm text-gray-400">No stock was received or drawn in this window.</p>
        ) : (
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={movement.map((m) => ({ ...m, label: dayLabel(m.day) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={GRID_STROKE} vertical={false} />
                <XAxis dataKey="label" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ received: 'Received', consumed: 'Drawn (booked)' }} valueMap={{ received: currency, consumed: currency }} />} />
                <Bar dataKey="received" fill={CHART_SERIES[3]} radius={[4, 4, 0, 0]} maxBarSize={28} name="Received" />
                <Line type="monotone" dataKey="consumed" stroke={CHART_MID} strokeWidth={2} dot={{ r: 3, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }} name="Drawn (booked)" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-3 text-[11px] leading-4 text-gray-400">
          Two clocks: movement rows are stamped by transaction timestamp (calendar day) while the sales above bucket on the till&apos;s
          business day. On late-night trading the two can place the same rupee on adjacent rows — that is a known boundary, not a mismatch
          to fix here.
        </p>
      </Panel>

      <Panel
        title="Dishes sold"
        subtitle="Same rollup as Catalog ▸ Menu and the Items tab · plate cost is what the dish would cost now, the draw KPI is what was booked then"
      >
        <div className="min-h-0 max-h-[520px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
          <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: 980 }}>
            <colgroup>
              <col style={{ width: DISH_COL_W }} />
              <col style={{ width: CAT_COL_W }} />
              <col style={{ width: UNITS_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
              <col style={{ width: MONEY_COL_W }} />
              <col style={{ width: BASIS_COL_W }} />
              <col style={{ width: DRAW_COL_W }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left font-normal">Dish</th>
                <th className="px-3 py-3 text-left font-normal">Category</th>
                <th className="px-3 py-3 text-center font-normal">Units</th>
                <th className="px-3 py-3 text-right font-normal">Revenue</th>
                <th className="px-3 py-3 text-right font-normal">Plate cost now</th>
                <th className="px-3 py-3 text-left font-normal">Costed from</th>
                <th className="px-3 py-3 text-left font-normal">Stock draw</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {soldRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No dishes were sold in this window" />
                  </td>
                </tr>
              ) : (
                soldRows.map((r) => {
                  const buckets = drawByKey.get(r.key) ?? new Set<LineBucket>();
                  const draws = buckets.has('mapped');
                  const deal = buckets.has('deal');
                  return (
                    <tr key={r.key} className="group transition-colors hover:bg-gray-100">
                      <td className="px-3 py-3 text-left">
                        <div className="font-medium text-gray-900">{r.name}</div>
                        {r.variant && <div className="text-[11px] text-gray-400">{r.variant}</div>}
                      </td>
                      <td className="px-3 py-3 text-left text-gray-500">{r.category || <span className="text-gray-300">—</span>}</td>
                      <td className="px-3 py-3 text-center tabular-nums text-gray-700">{r.units}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-900">{money(r.revenue)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-gray-700">
                        {r.costSource === 'none' ? <span className="text-gray-300">—</span> : currency(r.plateCost)}
                      </td>
                      <td className="px-3 py-3 text-left text-[11px] text-gray-500">{MENU_COST_NOTE[r.costSource]}</td>
                      <td className="px-3 py-3 text-left text-[11px]">
                        {draws ? (
                          <span className="text-emerald-700">Books a draw</span>
                        ) : deal ? (
                          <span className="text-gray-500">Per component</span>
                        ) : (
                          <span className="text-amber-700">No draw booked</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-300 bg-gray-50">
                <td className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wide text-gray-600">Sold in window</td>
                <td />
                <td className="px-3 py-3 text-center text-[12px] font-bold tabular-nums text-gray-900">{menu.totals.units}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-900">{currency(menu.totals.revenue)}</td>
                <td className="px-3 py-3 text-right text-[12px] font-bold tabular-nums text-gray-600">
                  {menu.totals.cost ? currency(menu.totals.cost) : <span className="text-gray-300">—</span>}
                </td>
                <td className="px-3 py-3 text-left text-[11px] text-gray-500">
                  plate cost, {menu.rows.filter((r) => r.costSource === 'recipe').length} of {soldRows.length} from recipes
                </td>
                <td className="px-3 py-3 text-left text-[11px] text-gray-500">
                  mapped {mappedShare}% · deals {splitWithCost.dealRevenue ? `${Math.round((splitWithCost.dealRevenue / splitWithCost.totalRevenue) * 100)}%` : '0%'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-4 text-gray-400">
          &quot;Plate cost now&quot; prices one plate at today&apos;s next FIFO lot (or the product cost card) — it answers &quot;what would it
          cost if we made it now&quot;. &quot;Booked draw&quot; is the cost recorded when each sale actually went through. They differ as lots
          are consumed and re-priced; neither is an estimate of the other, which is why the headline ratio uses only the booked figure.
          {menu.totals.uncostedRevenue > 0 && ` ${currency(menu.totals.uncostedRevenue)} of sold revenue had no cost on file at all.`}
        </p>
      </Panel>
        </>
      )}
    </div>
  );
}
