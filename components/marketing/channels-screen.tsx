'use client';

/**
 * Marketing ▸ Channels — how the three order types the till records
 * (dine-in / takeaway / delivery) actually performed.
 *
 * There is no `rms:channels` store: a channel is not a record, it is a field
 * (`orderType`) already on every `pos:orders` ticket. Duplicating it would be a
 * second copy of the drawer that can drift from the first. Every figure is
 * derived at render time from reportable tickets (cancelled / reversed /
 * refunded / held mirrors excluded) inside the selected window, and the footer
 * row sums the table exactly.
 *
 * Terminal and cashier splits are shown ONLY from fields the till really
 * stamped (`o.terminal`, `o.cashier`). Live Orders paints a hashed counter name
 * for display on unstamped tickets — this screen never repeats that guess, and
 * counts the unstamped tickets out loud instead.
 */

import { useMemo, useState } from 'react';
import { Landmark, MonitorSmartphone, ReceiptText, Store, Truck, UserRound } from 'lucide-react';
import {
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
import { isReportableOrder, orderDayKey } from '@/lib/campaigns-store';
import { orderDiscountAmount } from '@/lib/commissions-store';
import { RANGES, isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { formatMoney, listTerminals, usePosOrders, type PosOrder } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

type Channel = PosOrder['orderType'];
const CHANNELS: { id: Channel; label: string; icon: typeof Store }[] = [
  { id: 'dine-in', label: 'Dine-in', icon: Store },
  { id: 'takeaway', label: 'Takeaway', icon: ReceiptText },
  { id: 'delivery', label: 'Delivery', icon: Truck },
];

interface ChannelAgg {
  orders: number;
  revenue: number;
  discount: number;
  tax: number;
  taxStamped: number;
  cash: number;
  card: number;
  online: number;
  credit: number;
  creditPaid: number;
}

const zeroAgg = (): ChannelAgg => ({
  orders: 0, revenue: 0, discount: 0, tax: 0, taxStamped: 0,
  cash: 0, card: 0, online: 0, credit: 0, creditPaid: 0,
});

const sum = (orders: PosOrder[], pick: (o: PosOrder) => number): number =>
  orders.reduce((s, o) => s + (pick(o) || 0), 0);

function aggOf(orders: PosOrder[]): ChannelAgg {
  const a = zeroAgg();
  for (const o of orders) {
    a.orders += 1;
    a.revenue += o.total ?? 0;
    a.discount += orderDiscountAmount(o);
    if (o.tax && typeof o.tax.amount === 'number') {
      a.tax += o.tax.amount;
      a.taxStamped += 1;
    }
    a.cash += o.cash || 0;
    a.card += o.card || 0;
    a.online += o.online || 0;
    a.credit += o.credit || 0;
    a.creditPaid += o.paidCredit || 0;
  }
  return a;
}

const COLUMNS: TableColumn[] = [
  { label: 'Channel', width: 160 },
  { label: 'Tickets', width: 90, align: 'right' },
  { label: 'Revenue', width: 130, align: 'right' },
  { label: 'Avg ticket', width: 120, align: 'right' },
  { label: 'Discounts given', width: 130, align: 'right' },
  { label: 'GST', width: 110, align: 'right' },
  { label: 'Payment mix (cash / card / online / credit)', width: 300 },
  { label: 'Share of revenue', width: 140 },
];

export default function ChannelsScreen() {
  const orders = usePosOrders();
  const terminals = useMemo(() => listTerminals(true), []);
  const [rangeId, setRangeId] = useState<RangeId>(RANGES[0]?.id ?? '');

  const inWindow = useMemo(
    () => orders.filter((o) => isReportableOrder(o) && isDayInListWindow(orderDayKey(o), rangeId)),
    [orders, rangeId],
  );

  const byChannel = useMemo(() => {
    const map = new Map<Channel, PosOrder[]>();
    for (const c of CHANNELS) map.set(c.id, []);
    for (const o of inWindow) map.get(o.orderType)?.push(o);
    return map;
  }, [inWindow]);

  const aggs = useMemo(() => {
    const map = new Map<Channel, ChannelAgg>();
    for (const c of CHANNELS) map.set(c.id, aggOf(byChannel.get(c.id) ?? []));
    return map;
  }, [byChannel]);

  const total = useMemo(() => aggOf(inWindow), [inWindow]);
  const busiest = CHANNELS
    .map((c) => ({ c, a: aggs.get(c.id)! }))
    .sort((x, y) => y.a.revenue - x.a.revenue)[0];
  const creditOutstanding = Math.max(0, total.credit - total.creditPaid);
  const noTaxStamped = total.taxStamped === 0;

  const terminalSplit = useMemo(() => {
    const stamped = new Map<string, { orders: number; revenue: number }>();
    let unstamped = 0;
    for (const o of inWindow) {
      const t = (o as { terminal?: unknown }).terminal;
      if (typeof t === 'string' && t.trim()) {
        const cur = stamped.get(t) ?? { orders: 0, revenue: 0 };
        cur.orders += 1;
        cur.revenue += o.total ?? 0;
        stamped.set(t, cur);
      } else {
        unstamped += 1;
      }
    }
    const labelOf = (raw: string) => {
      const hit = terminals.find((x) => x.id === raw || x.label === raw);
      return hit ? hit.label : raw;
    };
    return { rows: [...stamped.entries()].sort((a, b) => b[1].revenue - a[1].revenue), unstamped };
  }, [inWindow, terminals]);

  const cashierSplit = useMemo(() => {
    const named = new Map<string, { orders: number; revenue: number }>();
    let unstamped = 0;
    for (const o of inWindow) {
      if (typeof o.cashier === 'string' && o.cashier.trim()) {
        const cur = named.get(o.cashier) ?? { orders: 0, revenue: 0 };
        cur.orders += 1;
        cur.revenue += o.total ?? 0;
        named.set(o.cashier, cur);
      } else {
        unstamped += 1;
      }
    }
    return { rows: [...named.entries()].sort((a, b) => b[1].revenue - a[1].revenue), unstamped };
  }, [inWindow]);

  const fmt = (n: number) => formatMoney(n);
  const mix = (a: ChannelAgg) =>
    `cash ${fmt(a.cash)} · card ${fmt(a.card)} · online ${fmt(a.online)} · credit ${fmt(a.credit)}`;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Revenue in window" value={fmt(total.revenue)} hint={`${total.orders} reportable ticket${total.orders === 1 ? '' : 's'} across the three order types the till records`} icon={Landmark} />
        <Metric label="Tickets" value={total.orders} hint={`Avg ${fmt(total.orders ? total.revenue / total.orders : 0)} per ticket`} icon={ReceiptText} />
        <Metric
          label="Busiest channel"
          value={total.orders ? busiest.c.label : '—'}
          hint={total.orders ? `${fmt(busiest.a.revenue)} — ${total.revenue > 0 ? ((busiest.a.revenue / total.revenue) * 100).toFixed(0) : 0}% of window revenue` : 'No tickets in this window yet'}
          icon={busiest.c.icon}
          tone={total.orders ? 'good' : 'neutral'}
        />
        <Metric
          label="Credit not yet paid"
          value={fmt(creditOutstanding)}
          hint={creditOutstanding > 0 ? 'Running bills on the books — settle them from the CRM credit ledger' : 'Nothing outstanding on credit in these tickets'}
          icon={UserRound}
          tone={creditOutstanding > 0 ? 'warn' : 'good'}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <Toolbar className="shrink-0">
          <label className="text-[11px] font-semibold text-muted-foreground" htmlFor="ch-range">Window</label>
          <select id="ch-range" className={FIELD} value={rangeId} onChange={(e) => setRangeId(e.target.value)}>
            {RANGES.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
          <span className="text-[11px] text-muted-foreground">
            Cancelled, reversed, refunded and held-ticket mirrors are excluded; the footer sums the rows exactly.
          </span>
        </Toolbar>

        <Panel
          className="min-h-0 flex-1"
          title="Channel performance"
          subtitle="Derived live from `pos:orders` — a channel is the ticket's own orderType, never a separate record."
        >
          {inWindow.length === 0 ? (
            <EmptyState
              icon={Store}
              title="No sales in this window"
              description="Nothing crossed the till in the selected window yet. Widen the window above, or ring up the first order at the cashier — this table builds itself from real tickets, so it stays empty until there are any."
            />
          ) : (
            <Table columns={COLUMNS} caption="Per-channel sales derived from reportable tickets in the window" ariaLabel="Channels" empty={false}>
              {CHANNELS.map((c) => {
                const a = aggs.get(c.id)!;
                const share = total.revenue > 0 ? (a.revenue / total.revenue) * 100 : 0;
                return (
                  <tr key={c.id} className={cn(TABLE_ROW, a.orders === 0 && 'opacity-60')}>
                    <td className={TABLE_CELL}>
                      <span className="flex items-center gap-2 font-semibold text-foreground">
                        <c.icon className="h-4 w-4 shrink-0 text-muted-foreground" /> {c.label}
                      </span>
                    </td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>{a.orders}</td>
                    <td className={cn(TABLE_CELL, 'tabular-nums font-semibold text-foreground')}>{fmt(a.revenue)}</td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>{a.orders ? fmt(a.revenue / a.orders) : '—'}</td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>{fmt(a.discount)}</td>
                    <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>
                      {noTaxStamped ? <span className="text-[11px] text-muted-foreground" title="No ticket in this window carries a stamped GST amount — the rate has never been set at checkout">not stamped</span> : fmt(a.tax)}
                    </td>
                    <td className={cn(TABLE_CELL, 'text-[11px] tabular-nums text-muted-foreground')} title={mix(a)}>
                      {a.orders === 0 ? '—' : `${fmt(a.cash)} / ${fmt(a.card)} / ${fmt(a.online)} / ${fmt(a.credit)}`}
                      {a.credit - a.creditPaid > 0 && (
                        <span className="ml-1 font-semibold text-amber-700 dark:text-amber-300">({fmt(Math.max(0, a.credit - a.creditPaid))} unpaid)</span>
                      )}
                    </td>
                    <td className={TABLE_CELL}>
                      <div className="flex items-center gap-2">
                        <Meter value={share} max={100} tone="indigo" className="min-w-[60px] flex-1" />
                        <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{share.toFixed(0)}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t-2 border-border bg-muted/40">
                <td className={cn(TABLE_CELL, 'font-bold text-foreground')}>Total</td>
                <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>{total.orders}</td>
                <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>{fmt(total.revenue)}</td>
                <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{total.orders ? fmt(total.revenue / total.orders) : '—'}</td>
                <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{fmt(total.discount)}</td>
                <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{noTaxStamped ? '—' : fmt(total.tax)}</td>
                <td className={cn(TABLE_CELL, 'text-[11px] tabular-nums text-muted-foreground')}>
                  cash {fmt(total.cash)} · card {fmt(total.card)} · online {fmt(total.online)} · credit {fmt(total.credit)}
                </td>
                <td className={cn(TABLE_CELL, 'text-right text-[11px] tabular-nums text-muted-foreground')}>100%</td>
              </tr>
            </Table>
          )}
        </Panel>

        <div className="grid shrink-0 gap-3 md:grid-cols-2">
          <Panel
            title="By terminal"
            subtitle="Only tickets whose terminal stamp the till actually wrote are split here — the Live Orders board's hashed display name is not a record and is never used."
            bodyClassName="p-4"
          >
            {terminalSplit.rows.length === 0 ? (
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {inWindow.length === 0
                  ? 'No tickets in this window.'
                  : `None of the ${inWindow.length} ticket${inWindow.length === 1 ? '' : 's'} in this window carry a terminal stamp, so there is no honest split to show. The single seeded till writes them once terminal stamping is in use.`}
              </p>
            ) : (
              <ul className="space-y-2 text-[12px] tabular-nums">
                {terminalSplit.rows.map(([raw, a]) => (
                  <li key={raw} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                      <MonitorSmartphone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{rawLabel(raw, terminals)}</span>
                    </span>
                    <span className="shrink-0 text-muted-foreground">{a.orders} · {fmt(a.revenue)}</span>
                  </li>
                ))}
                {terminalSplit.unstamped > 0 && (
                  <li className="text-[11px] text-muted-foreground">
                    + {terminalSplit.unstamped} ticket{terminalSplit.unstamped === 1 ? '' : 's'} with no terminal stamp — included in the totals above, not in this split.
                  </li>
                )}
              </ul>
            )}
          </Panel>
          <Panel
            title="By cashier"
            subtitle="The display name the till stamped at checkout. Orders rung up before cashier stamping existed are counted as unnamed, not guessed."
            bodyClassName="p-4"
          >
            {cashierSplit.rows.length === 0 ? (
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {inWindow.length === 0
                  ? 'No tickets in this window.'
                  : `No ticket in this window carries a cashier stamp yet — the till writes it from the signed-in session, and it appears here automatically.`}
              </p>
            ) : (
              <ul className="space-y-2 text-[12px] tabular-nums">
                {cashierSplit.rows.map(([name, a]) => (
                  <li key={name} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                      <UserRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{name}</span>
                    </span>
                    <span className="shrink-0 text-muted-foreground">{a.orders} · {fmt(a.revenue)}</span>
                  </li>
                ))}
                {cashierSplit.unstamped > 0 && (
                  <li className="text-[11px] text-muted-foreground">
                    + {cashierSplit.unstamped} ticket{cashierSplit.unstamped === 1 ? '' : 's'} with no cashier stamp — included in the totals above, not in this split.
                  </li>
                )}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

const rawLabel = (raw: string, terminals: { id: string; label: string }[]) => {
  const hit = terminals.find((x) => x.id === raw || x.label === raw);
  return hit ? hit.label : raw;
};
