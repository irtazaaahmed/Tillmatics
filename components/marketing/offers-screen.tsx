'use client';

/**
 * Marketing ▸ Offers — the performance register for the till's deal list.
 *
 * There is no `rms:offers` store, deliberately: the real deal list already lives
 * in `pos:deals` (owned and edited by Catalog ▸ Combos) and the real sales live
 * in `pos:orders`. A second "offers" entity would be a second copy to keep in
 * sync. Every number here is computed at render time from those two stores:
 *   · sold / revenue = deal lines on reportable tickets (the till stamps them
 *     `category: 'deals'` with the deal name and the price charged),
 *   · last sold / never sold = the same scan over the FULL order history,
 *     independent of the window selector.
 * No conversion rates, no "views", no uplift attribution — the order records
 * carry nothing that could honestly support those, so they are not shown.
 */

import { useMemo, useState } from 'react';
import { BadgePercent, Calculator, History, PackageX, Pizza } from 'lucide-react';
import {
  BTN_GHOST,
  EmptyState,
  FIELD,
  Meter,
  Metric,
  Panel,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import { isDealLine, isReportableOrder, orderDayKey } from '@/lib/campaigns-store';
import { RANGES, isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { usePosDeals } from '@/lib/pos-deals';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

interface DealStats {
  qty: number;
  tickets: number;
  revenue: number;
  /** Deal lines sitting on voided/held tickets — shown, never hidden. */
  excluded: number;
  lastDay: string | null;
}

const emptyStats = (): DealStats => ({ qty: 0, tickets: 0, revenue: 0, excluded: 0, lastDay: null });

const COLUMNS: TableColumn[] = [
  { label: 'Deal', width: 260 },
  { label: 'Till price', width: 110, align: 'right' },
  { label: 'Sold in window', width: 170, align: 'right', srLabel: 'Units sold on reportable tickets in the selected window' },
  { label: 'Revenue in window', width: 150, align: 'right' },
  { label: 'Share of deal revenue', width: 180 },
  { label: 'Ever sold', width: 150, align: 'right', srLabel: 'Last sale across full history, independent of the window' },
];

export default function OffersScreen() {
  const deals = usePosDeals();
  const orders = usePosOrders();
  const [rangeId, setRangeId] = useState<RangeId>(RANGES[0]?.id ?? '');

  const { inWindow, lifetimeByDeal } = useMemo(() => {
    const windowed = orders.filter((o) => isReportableOrder(o) && isDayInListWindow(orderDayKey(o), rangeId));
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
  }, [orders, deals, rangeId]);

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

  const soldInWindow = deals.filter((d) => windowStats[String(d.id)]?.qty > 0);
  const windowRevenue = soldInWindow.reduce((s, d) => s + windowStats[String(d.id)].revenue, 0);
  const neverSold = deals.filter((d) => (lifetimeByDeal[String(d.id)]?.qty ?? 0) === 0);
  const ticketsWithDeals = new Set(inWindow.filter((o) => (o.items ?? []).some((it) => it.category === 'deals')).map((o) => o.id)).size;
  const windowTicketCount = inWindow.length;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Deals at the till" value={deals.length} hint="The live Catalog ▸ Combos list — edited there, read here" icon={Pizza} />
        <Metric
          label="Sold in window"
          value={soldInWindow.length}
          hint={`of ${deals.length} deals, across ${ticketsWithDeals} ticket${ticketsWithDeals === 1 ? '' : 's'} carrying a deal (${windowTicketCount} reportable ticket${windowTicketCount === 1 ? '' : 's'} in window)`}
          icon={BadgePercent}
          tone={soldInWindow.length ? 'good' : 'neutral'}
        />
        <Metric label="Deal revenue in window" value={formatMoney(windowRevenue)} hint="Sum of deal-line totals at the prices actually charged" icon={Calculator} />
        <Metric
          label="Never sold"
          value={neverSold.length}
          hint={neverSold.length ? `No deal line for: ${neverSold.map((d) => d.name).slice(0, 3).join(', ')}${neverSold.length > 3 ? '…' : ''} — since day one` : 'Every listed deal has sold at least once'}
          icon={PackageX}
          tone={neverSold.length ? 'warn' : 'good'}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <Toolbar className="shrink-0">
          <label className="text-[11px] font-semibold text-muted-foreground" htmlFor="offer-range">Window</label>
          <select id="offer-range" className={FIELD} value={rangeId} onChange={(e) => setRangeId(e.target.value)}>
            {RANGES.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
          <span className="text-[11px] text-muted-foreground">
            “Sold / revenue” follow the window; “Ever sold” reads the whole history — the window never hides a deal that sold outside it.
          </span>
        </Toolbar>

        <Panel
          className="min-h-0 flex-1"
          title="Deal performance"
          subtitle="Every row is the deal's own lines on real tickets this window: cancelled, refunded, reversed and held tickets are excluded, and their lines are counted out loud in the notes."
          action={<span className="text-[11px] text-muted-foreground">Prices and combos live in Catalog ▸ Combos</span>}
        >
          {deals.length === 0 ? (
            <EmptyState
              icon={Pizza}
              title="No deals at the till yet"
              description="This screen reads the live combo list from Catalog ▸ Combos — create a deal there (name, price, the items inside it) and it appears here. Nothing is pre-seeded, because a made-up deal would report made-up sales."
            />
          ) : windowRevenue === 0 && soldInWindow.length === 0 ? (
            <EmptyState
              icon={History}
              title="No deal sales in this window"
              description={`${deals.length} deal${deals.length === 1 ? '' : 's'} ${deals.length === 1 ? 'is' : 'are'} at the till, but none appeared on a reportable ticket in the selected window. Widen the window, or sell them — the moment a deal crosses the till it lands in this table.`}
              action={<BtnWiden onPick={() => setRangeId(RANGES[RANGES.length - 1]?.id ?? rangeId)} />}
            />
          ) : (
            <Table columns={COLUMNS} caption="Deal sales computed from till tickets in the selected window" ariaLabel="Offers" empty={soldInWindow.length === 0}>
              {deals
                .slice()
                .sort((a, b) => (windowStats[String(b.id)]?.revenue ?? 0) - (windowStats[String(a.id)]?.revenue ?? 0))
                .map((d) => {
                  const st = windowStats[String(d.id)] ?? emptyStats();
                  const life = lifetimeByDeal[String(d.id)] ?? emptyStats();
                  const share = windowRevenue > 0 ? (st.revenue / windowRevenue) * 100 : 0;
                  return (
                    <tr key={d.id} className={cn(TABLE_ROW, st.qty === 0 && 'opacity-60')}>
                      <td className={TABLE_CELL}>
                        <p className="truncate font-semibold text-foreground" title={d.description || d.name}>{d.name}</p>
                        <p className="mt-0.5 text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">
                          {d.code} · {d.items?.length ?? 0} item{d.items?.length === 1 ? '' : 's'} inside
                        </p>
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>{formatMoney(d.price)}</td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>
                        <p>{st.qty} sold</p>
                        <p className="text-[10.5px] text-muted-foreground">{st.tickets} ticket{st.tickets === 1 ? '' : 's'}</p>
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>
                        {formatMoney(st.revenue)}
                        {life.excluded > 0 && (
                          <p className="text-[10.5px] text-muted-foreground" title="Deal lines on cancelled/refunded/reversed tickets — excluded from every figure here">
                            {life.excluded} line{life.excluded === 1 ? '' : 's'} on voided tickets skipped
                          </p>
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        <div className="flex items-center gap-2">
                          <Meter value={share} max={100} tone={share >= 33 ? 'emerald' : 'indigo'} className="min-w-[70px] flex-1" />
                          <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{share.toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums')}>
                        {life.lastDay ? (
                          <span className="text-foreground" title={`${life.qty} sold since day one`}>{life.lastDay}</span>
                        ) : (
                          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">never sold</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </Table>
          )}
        </Panel>
      </div>
    </div>
  );
}

/** Tiny helper so the empty-state action stays a house BTN_GHOST. */
function BtnWiden({ onPick }: { onPick: () => void }) {
  return (
    <button type="button" className={BTN_GHOST} onClick={onPick}>
      Show the full history window
    </button>
  );
}
