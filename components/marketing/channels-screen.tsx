'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Marketing ▸ Channels — Live Performance Breakdown Across Dine-In, Takeaway & Delivery.

import { useMemo, useState } from 'react';
import {
  ChevronDown,
  Landmark,
  ReceiptText,
  Search,
  Store,
  Truck,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { isReportableOrder, orderDayKey } from '@/lib/campaigns-store';
import { orderDiscountAmount } from '@/lib/commissions-store';
import { RANGES, isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { formatMoney, usePosOrders, type PosOrder } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

type Channel = PosOrder['orderType'];

const CHANNELS: { id: Channel; label: string }[] = [
  { id: 'dine-in', label: 'Dine-In' },
  { id: 'takeaway', label: 'Takeaway' },
  { id: 'delivery', label: 'Delivery' },
];

interface ChannelAgg {
  orders: number;
  revenue: number;
  discount: number;
  tax: number;
  cash: number;
  card: number;
  online: number;
  credit: number;
  creditPaid: number;
}

const zeroAgg = (): ChannelAgg => ({
  orders: 0,
  revenue: 0,
  discount: 0,
  tax: 0,
  cash: 0,
  card: 0,
  online: 0,
  credit: 0,
  creditPaid: 0,
});

function aggOf(orders: PosOrder[]): ChannelAgg {
  const a = zeroAgg();
  for (const o of orders) {
    a.orders += 1;
    a.revenue += o.total ?? 0;
    a.discount += orderDiscountAmount(o);
    if (o.tax && typeof o.tax.amount === 'number') a.tax += o.tax.amount;
    a.cash += o.cash || 0;
    a.card += o.card || 0;
    a.online += o.online || 0;
    a.credit += o.credit || 0;
    a.creditPaid += o.paidCredit || 0;
  }
  return a;
}

const COL_WIDTHS = [145, 85, 130, 115, 115, 110, 220, 130];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

const TERM_COLS = [260, 120, 160, 140, 180];
const TERM_MIN_W = TERM_COLS.reduce((a, b) => a + b, 0);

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

export default function ChannelsScreen({ range = '7d' }: { range?: RangeId }) {
  const orders = usePosOrders();
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'channels' | 'terminals'>('channels');
  const [viewOpen, setViewOpen] = useState(false);

  const inWindow = useMemo(
    () => orders.filter((o) => isReportableOrder(o) && isDayInListWindow(orderDayKey(o), range)),
    [orders, range],
  );

  const aggs = useMemo(() => {
    const map = new Map<Channel, ChannelAgg>();
    for (const c of CHANNELS) {
      map.set(c.id, aggOf(inWindow.filter((o) => o.orderType === c.id)));
    }
    return map;
  }, [inWindow]);

  const total = useMemo(() => aggOf(inWindow), [inWindow]);
  const busiest = CHANNELS.map((c) => ({ c, a: aggs.get(c.id)! })).sort(
    (x, y) => y.a.revenue - x.a.revenue,
  )[0];
  const creditOutstanding = Math.max(0, total.credit - total.creditPaid);
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  const terminalRows = useMemo(() => {
    const stamped = new Map<string, { name: string; orders: number; revenue: number }>();
    let unstampedOrders = 0;
    let unstampedRev = 0;
    for (const o of inWindow) {
      const t = (o as { terminal?: unknown }).terminal;
      if (typeof t === 'string' && t.trim()) {
        const cur = stamped.get(t) ?? { name: t, orders: 0, revenue: 0 };
        cur.orders += 1;
        cur.revenue += o.total ?? 0;
        stamped.set(t, cur);
      } else {
        unstampedOrders += 1;
        unstampedRev += o.total ?? 0;
      }
    }
    const list = [...stamped.values()].sort((a, b) => b.revenue - a.revenue);
    if (unstampedOrders > 0) {
      list.push({ name: 'Unstamped Terminal', orders: unstampedOrders, revenue: unstampedRev });
    }
    const q = search.trim().toLowerCase();
    return q ? list.filter((x) => x.name.toLowerCase().includes(q)) : list;
  }, [inWindow, search]);

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? CHANNELS.filter((c) => c.label.toLowerCase().includes(q)) : CHANNELS;
  }, [search]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Channel Revenue"
          value={rs(total.revenue)}
          delta=""
          positive
          hint={`${total.orders} reportable tickets · ${rangeLabel}`}
          icon={Store}
        />
        <StatCard
          label="Top Channel"
          value={busiest && busiest.a.revenue > 0 ? busiest.c.label : '—'}
          delta=""
          positive
          hint={
            busiest && busiest.a.revenue > 0
              ? `${rs(busiest.a.revenue)} (${Math.round((busiest.a.revenue / Math.max(1, total.revenue)) * 100)}%)`
              : 'No reportable sales in window'
          }
          icon={Truck}
        />
        <StatCard
          label="Discounts & Tax"
          value={rs(total.discount)}
          delta=""
          positive
          hint={`GST collected: ${rs(total.tax)}`}
          icon={ReceiptText}
        />
        <StatCard
          label="Unpaid Credit"
          value={rs(creditOutstanding)}
          delta=""
          positive={creditOutstanding === 0}
          hint={`Total credit issued: ${rs(total.credit)}`}
          icon={Landmark}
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
            placeholder={view === 'channels' ? 'Filter channel...' : 'Search terminal name...'}
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{view === 'channels' ? 'Order Channels' : 'By Terminal'}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`}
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
                ['channels', 'Order Channels'],
                ['terminals', 'By Terminal'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setView(k);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  view === k ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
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
        {view === 'channels' ? (
          <>
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table
                data-erp-table="true"
                className="w-full border-collapse text-[12px]"
                style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
              >
                <ColGroup widths={COL_WIDTHS} />
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Channel</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Tickets</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Revenue</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Avg Ticket</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Discounts</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">GST</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Payment Mix</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredChannels.map((c) => {
                    const a = aggs.get(c.id) ?? zeroAgg();
                    const avg = a.orders > 0 ? a.revenue / a.orders : 0;
                    const pct = total.revenue > 0 ? Math.round((a.revenue / total.revenue) * 100) : 0;
                    return (
                      <tr key={c.id} className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle">
                          <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                            {c.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                          {a.orders}
                        </td>
                        <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                          {rs(a.revenue)}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                          {rs(avg)}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                          {a.discount > 0 ? rs(a.discount) : '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                          {a.tax > 0 ? rs(a.tax) : '—'}
                        </td>
                        <td className="px-3 py-2.5 align-middle truncate text-[11px] text-gray-500">
                          Cash {rs(a.cash)} · Card {rs(a.card)} · Online {rs(a.online)}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                          {pct}%
                        </td>
                      </tr>
                    );
                  })}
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
                    <td className="text-gray-900">Total ({filteredChannels.length})</td>
                    <td className="text-gray-900">{total.orders}</td>
                    <td className="text-gray-900">{rs(total.revenue)}</td>
                    <td className="text-gray-600">
                      {rs(total.orders > 0 ? total.revenue / total.orders : 0)}
                    </td>
                    <td className="text-gray-900">{rs(total.discount)}</td>
                    <td className="text-gray-900">{rs(total.tax)}</td>
                    <td />
                    <td className="text-right text-gray-900">100%</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        ) : (
          <>
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table
                data-erp-table="true"
                className={`w-full border-collapse text-[12px]${terminalRows.length === 0 ? ' h-full' : ''}`}
                style={{ tableLayout: 'fixed', minWidth: TERM_MIN_W }}
              >
                <ColGroup widths={TERM_COLS} />
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Terminal</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Tickets</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Revenue</th>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Avg Ticket</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {terminalRows.length === 0 ? (
                    <tr>
                      <td colSpan={TERM_COLS.length} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No terminal sales in this window" />
                      </td>
                    </tr>
                  ) : (
                    terminalRows.map((t) => {
                      const pct = total.revenue > 0 ? Math.round((t.revenue / total.revenue) * 100) : 0;
                      return (
                        <tr key={t.name} className="transition-colors hover:bg-gray-50">
                          <td className="px-3 py-2.5 align-middle font-semibold text-gray-900">
                            {t.name}
                          </td>
                          <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                            {t.orders}
                          </td>
                          <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                            {rs(t.revenue)}
                          </td>
                          <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                            {rs(t.orders > 0 ? t.revenue / t.orders : 0)}
                          </td>
                          <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                            {pct}%
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {terminalRows.length > 0 && (
              <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
                <table
                  data-erp-table="true"
                  className="w-full border-collapse text-[12px]"
                  style={{ tableLayout: 'fixed', minWidth: TERM_MIN_W }}
                >
                  <ColGroup widths={TERM_COLS} />
                  <tfoot className="font-semibold">
                    <tr className="tabular-nums">
                      <td className="text-gray-900">Total ({terminalRows.length})</td>
                      <td className="text-gray-900">{total.orders}</td>
                      <td className="text-gray-900">{rs(total.revenue)}</td>
                      <td />
                      <td className="text-right text-gray-900">100%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
