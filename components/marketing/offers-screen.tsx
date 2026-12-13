'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Marketing ▸ Deals — Live Performance Register for Till Combo Deals.

import { useMemo, useState } from 'react';
import {
  BadgePercent,
  Calculator,
  ChevronDown,
  PackageX,
  Pizza,
  Search,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { isDealLine, isReportableOrder, orderDayKey } from '@/lib/campaigns-store';
import { RANGES, isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { usePosDeals } from '@/lib/pos-deals';
import { formatMoney, usePosOrders } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

type DealFilter = 'all' | 'sold' | 'never';

interface DealStats {
  qty: number;
  tickets: number;
  revenue: number;
  excluded: number;
  lastDay: string | null;
}

const emptyStats = (): DealStats => ({
  qty: 0,
  tickets: 0,
  revenue: 0,
  excluded: 0,
  lastDay: null,
});

const COL_WIDTHS = [250, 115, 135, 145, 155, 130];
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

export default function OffersScreen({ range = '7d' }: { range?: RangeId }) {
  const deals = usePosDeals();
  const orders = usePosOrders();

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<DealFilter>('all');
  const [filterOpen, setFilterOpen] = useState(false);

  const { inWindow, lifetimeByDeal } = useMemo(() => {
    const windowed = orders.filter(
      (o) => isReportableOrder(o) && isDayInListWindow(orderDayKey(o), range),
    );
    const lifetime: Record<string, DealStats> = {};
    for (const d of deals) lifetime[String(d.id)] = emptyStats();
    for (const o of orders) {
      for (const d of deals) {
        const lines = (o.items ?? []).filter((it) => isDealLine(it, d.name));
        if (lines.length === 0) continue;
        const st = lifetime[String(d.id)];
        const day = orderDayKey(o);
        if (!isReportableOrder(o)) {
          st.excluded += lines.length;
          continue;
        }
        st.tickets += 1;
        for (const line of lines) {
          st.qty += line.quantity || 0;
          st.lastDay = !st.lastDay || day > st.lastDay ? day : st.lastDay;
        }
      }
    }
    return { inWindow: windowed, lifetimeByDeal: lifetime };
  }, [orders, deals, range]);

  const windowStats = useMemo(() => {
    const byDeal: Record<string, DealStats> = {};
    for (const d of deals) byDeal[String(d.id)] = emptyStats();
    for (const o of inWindow) {
      const day = orderDayKey(o);
      for (const d of deals) {
        const lines = (o.items ?? []).filter((it) => isDealLine(it, d.name));
        if (lines.length === 0) continue;
        const st = byDeal[String(d.id)];
        st.tickets += 1;
        for (const line of lines) {
          st.qty += line.quantity || 0;
          st.revenue += line.total ?? (line.price ?? 0) * (line.quantity || 1);
          if (!st.lastDay || day > st.lastDay) st.lastDay = day;
        }
      }
    }
    return byDeal;
  }, [inWindow, deals]);

  const soldInWindow = deals.filter((d) => (windowStats[String(d.id)]?.qty ?? 0) > 0);
  const windowRevenue = soldInWindow.reduce((s, d) => s + windowStats[String(d.id)].revenue, 0);
  const neverSold = deals.filter((d) => (lifetimeByDeal[String(d.id)]?.qty ?? 0) === 0);
  const ticketsWithDeals = new Set(
    inWindow
      .filter((o) => (o.items ?? []).some((it) => it.category === 'deals'))
      .map((o) => o.id),
  ).size;
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deals
      .filter((d) => {
        const w = windowStats[String(d.id)];
        const l = lifetimeByDeal[String(d.id)];
        if (filter === 'sold' && (!w || w.qty === 0)) return false;
        if (filter === 'never' && l && l.qty > 0) return false;
        return !q || d.name.toLowerCase().includes(q);
      })
      .sort(
        (a, b) =>
          (windowStats[String(b.id)]?.revenue ?? 0) - (windowStats[String(a.id)]?.revenue ?? 0),
      );
  }, [deals, windowStats, lifetimeByDeal, filter, search]);

  const footerQty = filtered.reduce((s, d) => s + (windowStats[String(d.id)]?.qty ?? 0), 0);
  const footerRev = filtered.reduce((s, d) => s + (windowStats[String(d.id)]?.revenue ?? 0), 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Deals at Till"
          value={String(deals.length)}
          delta=""
          positive
          hint="Synced live from Catalog ▸ Combos"
          icon={Pizza}
        />
        <StatCard
          label="Sold in Window"
          value={String(soldInWindow.length)}
          delta=""
          positive
          hint={`${ticketsWithDeals}/${inWindow.length} tickets · ${rangeLabel}`}
          icon={BadgePercent}
        />
        <StatCard
          label="Deal Revenue"
          value={rs(windowRevenue)}
          delta=""
          positive
          hint="Charged deal-line totals in window"
          icon={Calculator}
        />
        <StatCard
          label="Never Sold"
          value={String(neverSold.length)}
          delta=""
          positive={neverSold.length === 0}
          hint={
            neverSold.length
              ? `${neverSold.slice(0, 2).map((d) => d.name).join(', ')}${neverSold.length > 2 ? '…' : ''}`
              : 'Every listed deal has sold'
          }
          icon={PackageX}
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
            placeholder="Search combo or deal name..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>
                {filter === 'all'
                  ? 'All Deals'
                  : filter === 'sold'
                  ? 'Sold in Window'
                  : 'Never Sold'}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${filterOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                ['all', 'All Deals'],
                ['sold', 'Sold in Window'],
                ['never', 'Never Sold'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setFilter(k);
                  setFilterOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  filter === k ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Deal</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Till Price</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Sold in Window</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Revenue</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Share</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Last Sold</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No deals match your filter" />
                  </td>
                </tr>
              ) : (
                filtered.map((d) => {
                  const w = windowStats[String(d.id)] ?? emptyStats();
                  const l = lifetimeByDeal[String(d.id)] ?? emptyStats();
                  const pct = windowRevenue > 0 ? Math.round((w.revenue / windowRevenue) * 100) : 0;
                  return (
                    <tr key={d.id} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="truncate font-semibold text-gray-900">{d.name}</p>
                        {l.excluded > 0 && (
                          <p className="text-[10px] text-gray-400">
                            {l.excluded} voided/held excluded
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {rs(d.price)}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">
                        {w.qty > 0 ? `${w.qty} (${w.tickets} tkt)` : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {w.revenue > 0 ? rs(w.revenue) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-100">
                            <div
                              className="h-full rounded-full bg-black"
                              style={{ width: `${Math.max(w.revenue > 0 ? 4 : 0, Math.min(100, pct))}%` }}
                            />
                          </div>
                          <span className="text-[11px] tabular-nums text-gray-500">{pct}%</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle text-gray-500">
                        {l.lastDay ? (
                          l.lastDay
                        ) : (
                          <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                            Never Sold
                          </span>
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
                  <td className="text-gray-900">{footerQty}</td>
                  <td className="text-gray-900">{rs(footerRev)}</td>
                  <td className="text-gray-500">100%</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
