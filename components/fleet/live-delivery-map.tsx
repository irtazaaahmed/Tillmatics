'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Clock,
  MapPinned,
  PackageCheck,
  Phone,
  Truck,
} from 'lucide-react';
import {
  EmptyState,
  Metric,
  Panel,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  businessDateOf,
  formatMoney,
  orderOvertimeMinutes,
  usePosOrders,
  type PosOrder,
} from '@/lib/pos-store';
import { deliveryFeePaisa, isDeliveredTicket } from '@/lib/rider-payout-store';
import { matchZone, useDeliveryZones } from '@/lib/delivery-zones-store';
import { fromPaisa } from '@/lib/expense-claim-store';
import DeliveryMap from '@/components/fleet/delivery-map-lazy';

/**
 * Live delivery board.
 *
 * What this screen is allowed to say comes from real POS fields only:
 * an order is OUT when it is a live delivery ticket with no `completedAt`,
 * LATE when it has been open past Settings ▸ Operations SLA
 * (`orderOvertimeMinutes('delivery')`), and DELIVERED TODAY when it has a
 * `completedAt` inside today's business date. Fees are what the till actually
 * stamped (`deliveryFee`), not a zone's advertised price.
 *
 * What it refuses to say: rider positions. There is no GPS feed anywhere in
 * this app — the old fleet screens simulated movement over seeded riders, and
 * this one does not pretend. The map renders only what the owner configured:
 * their base coordinates and the radius rings they asked for. No base saved →
 * no map, and the board below still works, because the board needs no config.
 *
 * Leaflet is imported lazily (./delivery-map-lazy) for the documented
 * Fast-Refresh container-reuse bug; everything else is plain React.
 */

const minutesSince = (ts: number, now: number) => Math.max(0, Math.round((now - ts) / 60_000));

/** A delivery ticket still on the road: live, undelivered, not cancelled. */
const isOutForDelivery = (o: PosOrder) =>
  o.orderType === 'delivery' &&
  typeof o.completedAt !== 'number' &&
  o.status !== 'CANCELLED' &&
  o.status !== 'REVERSED' &&
  o.status !== 'REFUNDED';

interface BoardRow {
  order: PosOrder;
  openedAt: number;
  minutes: number;
  late: boolean;
  zoneName: string | null;
}

export default function LiveDeliveryMapScreen() {
  const orders = usePosOrders();
  const { base, zones } = useDeliveryZones();
  // Elapsed-time columns go stale silently, so the board re-derives "now" on a
  // 30 s tick. The SLA threshold itself is read live from BusinessSettings.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const slaMs = orderOvertimeMinutes('delivery') * 60_000;

  const { outRows, lateCount, deliveredToday, deliveredTodayFeePaisa } = useMemo(() => {
    const rows: BoardRow[] = [];
    let late = 0;
    for (const o of orders) {
      if (!isOutForDelivery(o)) continue;
      const minutes = minutesSince(o.createdAt, now);
      const isLate = now - o.createdAt > slaMs;
      if (isLate) late += 1;
      rows.push({ order: o, openedAt: o.createdAt, minutes, late: isLate, zoneName: matchZone(String(o.deliveryAddress ?? ''), zones)?.name ?? null });
    }
    rows.sort((a, b) => a.openedAt - b.openedAt);
    const today = businessDateOf(now);
    let count = 0;
    let fee = 0;
    for (const o of orders) {
      if (!isDeliveredTicket(o) || typeof o.completedAt !== 'number') continue;
      if (businessDateOf(o.completedAt) !== today) continue;
      count += 1;
      fee += deliveryFeePaisa(o);
    }
    return { outRows: rows, lateCount: late, deliveredToday: count, deliveredTodayFeePaisa: fee };
  }, [orders, zones, now, slaMs]);

  const activeZones = zones.filter((z) => z.active);
  const ringless = activeZones.filter((z) => z.radiusKm === null).length;

  const columns: TableColumn[] = [
    { label: 'Ticket', width: 110 },
    { label: 'Rider (typed at till)', width: 150 },
    { label: 'Address', width: 260 },
    { label: 'Phone', width: 130 },
    { label: 'Zone', width: 140 },
    { label: 'On road', width: 110, align: 'right' },
    { label: 'Fee charged', width: 110, align: 'right' },
    { label: 'Status', width: 110 },
  ];

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric
          label="Out for delivery"
          value={outRows.length}
          hint="Live delivery tickets with no delivery mark yet. Cancelled, reversed and refunded tickets never count."
          icon={Truck}
        />
        <Metric
          label="Past SLA"
          value={lateCount}
          tone={lateCount > 0 ? 'bad' : 'good'}
          hint={`Open longer than the ${orderOvertimeMinutes('delivery')}-minute delivery SLA from Settings ▸ Operations.`}
          icon={Clock}
        />
        <Metric
          label="Delivered today"
          value={deliveredToday}
          hint="Delivery tickets marked delivered on today's business date."
          icon={PackageCheck}
          tone="good"
        />
        <Metric
          label="Fees on today's drops"
          value={formatMoney(fromPaisa(deliveredTodayFeePaisa))}
          hint="Sum of the fee the till actually stamped on those drops — not a zone price list."
          icon={Banknote}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel
          title="On the road"
          subtitle="Every undelivered delivery ticket, oldest first. Rider names are the cashier's free text from the till — the app has no dispatch feed to verify them against."
        >
          {outRows.length === 0 ? (
            <EmptyState
              icon={Truck}
              title="Nothing on the road"
              description="No live delivery ticket is waiting for a delivery mark right now. This board fills itself the moment one is punched at the till."
            />
          ) : (
            <Table columns={columns} caption="Delivery tickets currently on the road" ariaLabel="Delivery tickets currently on the road">
              {outRows.map((r) => (
                    <tr key={r.order.id ?? `${r.order.orderNumber}-${r.order.createdAt}`} className={TABLE_ROW}>
                      <td className={`${TABLE_CELL} font-semibold tabular-nums`}>
                        #{r.order.orderNumber}
                        {r.order.tokenNumber ? (
                          <span className="ml-1 text-[10px] font-normal text-muted-foreground">T{r.order.tokenNumber}</span>
                        ) : null}
                      </td>
                      <td className={TABLE_CELL}>
                        {r.order.riderName?.trim() ? (
                          r.order.riderName.trim()
                        ) : (
                          <span className="text-muted-foreground">not named at till</span>
                        )}
                      </td>
                      <td className={`${TABLE_CELL} max-w-[260px]`}>
                        {r.order.deliveryAddress?.trim() ? (
                          <span className="line-clamp-2">{r.order.deliveryAddress.trim()}</span>
                        ) : (
                          <span className="text-muted-foreground">no address stored</span>
                        )}
                      </td>
                      <td className={`${TABLE_CELL} tabular-nums`}>
                        {r.order.deliveryPhone?.trim() ? (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="h-3 w-3 shrink-0 text-muted-foreground" />
                            {r.order.deliveryPhone.trim()}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        {r.zoneName ? (
                          <StatusChip tone="idle" label={r.zoneName} />
                        ) : (
                          <span className="text-[11px] text-muted-foreground">outside zones</span>
                        )}
                      </td>
                      <td className={`${TABLE_CELL} tabular-nums`}>{r.minutes}m</td>
                      <td className={`${TABLE_CELL} tabular-nums`}>{formatMoney(fromPaisa(deliveryFeePaisa(r.order)))}</td>
                      <td className={TABLE_CELL}>
                        {r.late ? (
                          <StatusChip tone="bad" label={`Past SLA · ${minutesSince(r.order.createdAt, now)}m`} />
                        ) : (
                          <StatusChip tone="good" label="On road" />
                        )}
                      </td>
                    </tr>
                  ))}
              </Table>
          )}
        </Panel>

        <Panel
          title="Where it is happening"
          subtitle="The map shows only what you configured: your kitchen base and the zone rings you gave a radius to. Rider pins are not shown — nothing in this app reports positions, and a moving dot would be theatre."
        >
          {base ? (
            <div className="flex h-full flex-col gap-2 p-3">
              <div className="h-[380px]">
                {/* Lazy wrapper (delivery-map-lazy.tsx) keeps Leaflet out of SSR and
                    off the Fast-Refresh remount trap. */}
                <DeliveryMap base={base} zones={activeZones} className="h-full" />
              </div>
              {ringless > 0 && (
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {ringless} active {ringless === 1 ? 'zone has' : 'zones have'} no map radius, so no ring
                  is drawn for {ringless === 1 ? 'it' : 'them'} — an invented circle would claim a service
                  boundary nobody set. Add a radius under Fleet ▸ Zones &amp; fees to draw one.
                </p>
              )}
            </div>
          ) : (
            <EmptyState
              icon={MapPinned}
              title="No base location set"
              description={
                <>
                  A map needs a real centre. This app will not open on demo coordinates the way the old
                  fleet screen did — set the kitchen's latitude and longitude under{' '}
                  <span className="font-semibold text-foreground">Fleet ▸ Zones &amp; fees</span> and the map
                  appears here. The board beside it already works: it needs no configuration, only orders.
                </>
              }
            />
          )}
        </Panel>
      </div>
    </div>
  );
}
