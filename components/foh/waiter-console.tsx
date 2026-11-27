'use client';

/**
 * Waiter Console — the floor-service board, rebuilt on the real stores.
 *
 * The previous version was a fixture demo: a hardcoded WAITERS roster with
 * star ratings, a "Tip pool (today)" figure, attentiveness scores,
 * server↔section assignment and per-server revenue. Every one of those metrics
 * was DELETED, not reformatted, because no persisted field backs them —
 * `PosOrder` carries no server id and no tip field, so there is no
 * ticket→person link to aggregate and nothing to pool. The fixtures are gone;
 * this screen reads, on every render, only:
 *
 *   • `pos:tables`        — table / area / seats (usePosTables)
 *   • `pos:held-orders`   — parked tickets; occupancy comes from the SHARED
 *                           `heldOrderByTable` rule, the exact call
 *                           components/foh/tables.tsx makes, so the two views
 *                           cannot disagree about what is open on a table.
 *   • `pos:orders`        — unsettled dine-in tickets: totals, item lines,
 *                           `waiterName` / item `notes` where the till wrote
 *                           them, and `createdAt` for the ticket's real age.
 *   • `pos:kds-item-done` — the kitchen's per-item ticks (read-only; same map
 *                           the KDS writes via lib/kds-item-done helpers).
 *   • `pos:business-settings` — the dine-in over-time SLA, through the store's
 *                           own `orderOvertimeMs()`.
 *
 * Not shown, because not stored: cover counts (no ticket records guests),
 * tips (no tip field), per-waiter performance (no server id). The UI says so
 * in one plain sentence instead of rendering a number.
 *
 * No timers and no simulated movement: ticket age is derived from the record's
 * own `createdAt` / `heldAt` and refreshes whenever any store notifies.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  CheckCheck,
  ClipboardList,
  Clock3,
  Hourglass,
  Search,
  ShieldAlert,
  StickyNote,
  UtensilsCrossed,
} from 'lucide-react';
import {
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  businessDateOf,
  formatMoney,
  formatTableLabel,
  heldOrderByTable,
  orderOvertimeMs,
  usePosHeldOrders,
  usePosOrders,
  usePosTables,
  type PosHeldOrder,
  type PosOrder,
  type PosTable,
} from '@/lib/pos-store';
import {
  KDS_ITEM_DONE_KEY,
  itemDoneKey,
  parseItemDoneMap,
} from '@/lib/kds-item-done';
import { cn } from '@/lib/utils';

/* ------------------------------- helpers (pure) ------------------------------ */

const minsSince = (ts: number, now: number): number => Math.max(0, Math.floor((now - ts) / 60_000));

/** Same label shape the Tables screen uses, so the two read alike. */
function ageLabel(mins: number): string {
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const DEAD = new Set(['CANCELLED', 'REVERSED', 'REFUNDED']);

/** A dine-in ticket the kitchen/floor still owes: not dead, not completed. */
function isOpenDineIn(o: PosOrder): boolean {
  return (
    o.orderType === 'dine-in' &&
    !DEAD.has(o.status) &&
    typeof o.createdAt === 'number' &&
    o.completedAt === undefined &&
    o.kitchenStatus !== 'served' &&
    o.kitchenStatus !== 'closed'
  );
}

const notesOf = (items: PosOrder['items']): string[] =>
  items.map((it) => (it.notes ?? '').trim()).filter(Boolean);

/** The row identity the KDS keys its ticks on. */
const ticketRef = (o: PosOrder) => ({ orderNumber: o.orderNumber, createdAt: o.createdAt });

/** A board row: one active table plus whatever ticket genuinely sits on it. */
interface BoardRow {
  table: PosTable;
  held?: PosHeldOrder;
  live?: PosOrder;
  status: 'held' | 'open' | 'vacant';
  /** Minutes the ticket has been open, from its OWN record timestamp. */
  mins: number;
  itemCount: number;
  ticked: number | null;
  notes: string[];
  total: number | null;
  waiter: string;
  ticketLabel: string;
}

/* ---------------------------------- screen ---------------------------------- */

export default function WaiterConsole() {
  const tables = usePosTables();
  const heldOrders = usePosHeldOrders();
  const orders = usePosOrders();

  // The KDS writes its ticks straight to localStorage; a same-tab write fires
  // no `storage` event, so the map is re-read on every render (pos stores emit
  // on every order/held change, and the tick counts ride along) and on
  // cross-tab storage events. ponytail: JSON.parse per render; the map only
  // holds outstanding ticks, so it is tiny — ceiling is per-shift tickets.
  const [, bump] = useState(0);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KDS_ITEM_DONE_KEY) bump((n) => n + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const itemDone =
    typeof window === 'undefined'
      ? {}
      : parseItemDoneMap(window.localStorage.getItem(KDS_ITEM_DONE_KEY));

  const [query, setQuery] = useState('');
  const [areaFilter, setAreaFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'held' | 'open' | 'vacant'>('all');

  // Occupancy: the SHARED rule, the same call components/foh/tables.tsx makes.
  const orderByTable = useMemo(() => heldOrderByTable(heldOrders), [heldOrders]);

  const openTickets = useMemo(() => orders.filter(isOpenDineIn), [orders]);
  const openByTable = useMemo(() => {
    const m = new Map<string, PosOrder>();
    for (const o of openTickets) {
      if (!o.tableNumber) continue;
      const prev = m.get(o.tableNumber);
      // Oldest open ticket wins the row; age must not hide behind a newer one.
      if (!prev || o.createdAt < prev.createdAt) m.set(o.tableNumber, o);
    }
    return m;
  }, [openTickets]);

  const now = Date.now();
  const dineSlaMs = orderOvertimeMs('dine-in');

  const areas = useMemo(() => {
    const set = new Set<string>();
    for (const t of tables) if (t.area) set.add(t.area);
    return Array.from(set).sort();
  }, [tables]);

  const rows = useMemo<BoardRow[]>(() => {
    const q = query.trim().toLowerCase();
    return tables
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .filter((t) => t.isActive)
      .map<BoardRow>((table) => {
        const held = orderByTable.get(table.name);
        const live = openByTable.get(table.name);
        const status: BoardRow['status'] = held ? 'held' : live ? 'open' : 'vacant';
        // Age comes from the ticket's own persisted timestamp — heldAt (or
        // createdAt) for a parked ticket, createdAt for a live one. Nothing is
        // inferred; a vacant table has no age at all.
        const ageFrom = held
          ? typeof held.heldAt === 'number'
            ? held.heldAt
            : held.createdAt
          : live?.createdAt;
        const ticket = live ?? (held ? ({ items: held.orderItems } as PosOrder) : null);
        return {
          table,
          held,
          live,
          status,
          mins: typeof ageFrom === 'number' ? minsSince(ageFrom, now) : 0,
          itemCount: ticket ? ticket.items.length : 0,
          ticked: live ? live.items.reduce((n, _it, idx) => n + (itemDone[itemDoneKey(ticketRef(live), idx)] ? 1 : 0), 0) : null,
          notes: ticket ? notesOf(ticket.items) : [],
          total: live ? live.total : held ? held.total : null,
          waiter: (live?.waiterName ?? held?.waiterName ?? '').trim(),
          ticketLabel: live
            ? `BP-${String(live.orderNumber).padStart(5, '0')}${live.tokenNumber ? ` · T${live.tokenNumber}` : ''}`
            : held
              ? held.invoiceLabel
              : '',
        };
      })
      .filter((r) => {
        if (areaFilter !== 'all' && r.table.area !== areaFilter) return false;
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (
          q &&
          !(
            r.table.name.toLowerCase().includes(q) ||
            r.table.area.toLowerCase().includes(q) ||
            r.ticketLabel.toLowerCase().includes(q) ||
            r.waiter.toLowerCase().includes(q)
          )
        )
          return false;
        return true;
      });
    // `itemDone` is re-parsed per render; the memo follows the store snapshots.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tables, orderByTable, openByTable, query, areaFilter, statusFilter]);

  // ---- Metrics. Each is a count over the rows the stores actually contain. ----
  const heldCount = heldOrders.length;
  const occupiedCount = rows.reduce((n, r) => n + (orderByTable.has(r.table.name) ? 1 : 0), 0);
  const openCount = openTickets.length;
  const overCount = openTickets.filter((o) => now - o.createdAt > dineSlaMs).length;
  const todayBiz = businessDateOf(now);
  const servedToday = orders.filter(
    (o) =>
      o.orderType === 'dine-in' &&
      !DEAD.has(o.status) &&
      typeof o.completedAt === 'number' &&
      businessDateOf(o.completedAt) === todayBiz,
  ).length;
  const notesQueue = rows.filter((r) => r.notes.length > 0 && r.status !== 'vacant');
  const overRows = rows.filter((r) => r.status === 'open' && r.mins * 60_000 > dineSlaMs);

  const columns: TableColumn[] = [
    { label: 'Table', width: 150 },
    { label: 'Seats', width: 64, align: 'center' },
    { label: 'Status', width: 116 },
    { label: 'Ticket', width: 150 },
    { label: 'Open for', width: 92, align: 'right' },
    { label: 'Kitchen ticks', width: 118, align: 'center' },
    { label: 'Notes', width: 74, align: 'center' },
    { label: 'Ticket value', width: 124, align: 'right' },
    { label: 'Server on ticket', width: 140 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Tables occupied"
          value={occupiedCount}
          hint={`of ${tables.filter((t) => t.isActive).length} active tables — same heldOrderByTable rule the Tables screen uses`}
          icon={Armchair}
          tone={occupiedCount ? 'warn' : 'neutral'}
        />
        <Metric
          label="Held tickets"
          value={heldCount}
          hint="Parked on the till right now (pos:held-orders)"
          icon={ClipboardList}
          tone={heldCount ? 'warn' : 'neutral'}
        />
        <Metric
          label="Open on floor"
          value={openCount}
          hint="Unsettled dine-in tickets, not yet served or completed"
          icon={UtensilsCrossed}
          tone={openCount ? 'neutral' : 'good'}
        />
        <Metric
          label="Past dine-in SLA"
          value={overCount}
          hint={`SLA ${Math.round(dineSlaMs / 60_000)} min from Settings ▸ Order buzzer, measured from createdAt`}
          icon={AlertTriangle}
          tone={overCount ? 'bad' : 'good'}
        />
      </div>

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-foreground">Every figure is read live from the POS stores</strong> — parked tickets,
          unsettled dine-in orders, the kitchen&apos;s per-item ticks and the ticket&apos;s own timestamps. The till
          records no cover count, no tips and no server id on a ticket, so this board shows{' '}
          <strong className="text-foreground">tickets and kitchen progress</strong>, never per-waiter performance.
        </p>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                aria-label="Search tables, tickets or server names"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Table, ticket, server…"
                className={cn(FIELD, 'w-52 pl-7')}
              />
            </div>
            <label className="sr-only" htmlFor="wc-area">Floor area filter</label>
            <select id="wc-area" value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)} className={FIELD}>
              <option value="all">All areas</option>
              {areas.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
            <div role="group" aria-label="Status filter" className="flex rounded-lg border border-border p-0.5">
              {(
                [
                  ['all', 'All'],
                  ['held', 'Held'],
                  ['open', 'Open'],
                  ['vacant', 'Vacant'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStatusFilter(id)}
                  aria-pressed={statusFilter === id}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                    statusFilter === id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="ml-auto text-[11px] text-muted-foreground">
              {tables.filter((t) => t.isActive).length} active tables in {tables.length ? `${new Set(tables.map((t) => t.area)).size}` : '0'} areas
            </p>
          </Toolbar>

          <Panel
            title="Floor board"
            subtitle="One row per active table. Occupancy is derived from parked tickets — it is never stored on the table, so this board and the Tables screen read the same map."
            className="min-h-0 flex-1"
          >
            {tables.filter((t) => t.isActive).length === 0 ? (
              <EmptyState
                icon={Armchair}
                title="No tables on the floor plan yet"
                description="This board renders pos:tables, pos:held-orders and pos:orders. Configure the floor under Tables ▸ Floor plan and parked tickets will appear here — nothing is seeded, an empty floor is shown as empty."
              />
            ) : (
              <Table columns={columns} caption="Live floor-service board" ariaLabel="Floor board">
                {rows.map((r) => {
                  const over = r.status === 'open' && r.mins * 60_000 > dineSlaMs;
                  return (
                    <tr key={r.table.id} className={cn(TABLE_ROW, r.status === 'vacant' && 'opacity-70')}>
                      <td className={cn(TABLE_CELL, 'font-semibold text-foreground')}>
                        <span className="block truncate">{formatTableLabel(r.table.name) || r.table.name}</span>
                        <span className="mt-0.5 block truncate text-[10.5px] font-normal text-muted-foreground">{r.table.area}</span>
                      </td>
                      <td className={cn(TABLE_CELL, 'text-center tabular-nums text-muted-foreground')}>{r.table.seats}</td>
                      <td className={TABLE_CELL}>
                        {r.status === 'held' ? (
                          <StatusChip tone="warn" label="Held" icon={ClipboardList} />
                        ) : r.status === 'open' ? (
                          over ? (
                            <StatusChip tone="bad" label="Past SLA" icon={AlertTriangle} />
                          ) : (
                            <StatusChip tone="good" label="Open" icon={UtensilsCrossed} />
                          )
                        ) : (
                          <StatusChip tone="idle" label="Vacant" />
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'truncate tabular-nums text-foreground')} title={r.ticketLabel}>
                        {r.ticketLabel || <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums', over ? 'font-bold text-red-600 dark:text-red-400' : 'text-muted-foreground')}>
                        {r.status === 'vacant' ? '—' : ageLabel(r.mins)}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-center tabular-nums text-foreground')}>
                        {r.ticked === null ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <span title={`${r.ticked} of ${r.itemCount} kitchen lines ticked on pos:kds-item-done`}>
                            {r.ticked}/{r.itemCount}
                          </span>
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-center tabular-nums')}>
                        {r.notes.length ? (
                          <span className="text-amber-600 dark:text-amber-400" title={r.notes.join(' · ')}>{r.notes.length}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>
                        {r.total === null ? <span className="font-normal text-muted-foreground">—</span> : formatMoney(r.total)}
                      </td>
                      <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>
                        {r.waiter || <span title="The till did not record a server on this ticket">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel
            title="Served today"
            subtitle={`Dine-in tickets with a completedAt stamp on business day ${todayBiz}.`}
          >
            <div className="flex items-center gap-3 px-4 py-4">
              <p className="text-[26px] font-bold tabular-nums leading-none text-foreground">{servedToday}</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {servedToday
                  ? 'Completed from the Live Orders board or the till — a count of tickets, not of waiters: no server id is stored, so served tickets cannot be split per person.'
                  : 'No dine-in ticket has been completed on this business day yet. That is an empty board, not a performance figure.'}
              </p>
            </div>
          </Panel>

          <Panel title="Held tickets" subtitle="pos:held-orders, parked first. Age from the ticket's own heldAt/createdAt.">
            {heldCount === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                Nothing is parked on the till right now.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {heldOrders
                  .slice()
                  .sort((a, b) => (typeof a.heldAt === 'number' ? a.heldAt : a.createdAt) - (typeof b.heldAt === 'number' ? b.heldAt : b.createdAt))
                  .map((h) => {
                    const mins = minsSince(typeof h.heldAt === 'number' ? h.heldAt : h.createdAt, now);
                    return (
                      <div key={h.id} className="rounded-lg border border-border bg-background/60 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[12px] font-semibold text-foreground">
                              {formatTableLabel(h.tableNumber) || h.type || 'No table'}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              {h.invoiceLabel}
                              {h.waiterName ? ` · ${h.waiterName}` : ''}
                              {h.heldBy ? ` · held by ${h.heldBy}` : ''}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-[12px] font-bold tabular-nums text-foreground">{formatMoney(h.total)}</p>
                            <p className="mt-0.5 text-[10.5px] tabular-nums text-muted-foreground">
                              <Clock3 className="mr-0.5 inline h-3 w-3 align-[-2px]" aria-hidden="true" />
                              {ageLabel(mins)}
                            </p>
                          </div>
                        </div>
                        <p className="mt-1 text-[10.5px] tabular-nums text-muted-foreground">
                          {h.orderItems.length} line{h.orderItems.length === 1 ? '' : 's'}
                          {notesOf(h.orderItems).length ? ` · ${notesOf(h.orderItems).length} note${notesOf(h.orderItems).length === 1 ? '' : 's'}` : ''}
                        </p>
                      </div>
                    );
                  })}
              </div>
            )}
          </Panel>

          <Panel
            title="Past SLA"
            subtitle={`Open dine-in tickets older than the ${Math.round(dineSlaMs / 60_000)}-min SLA saved in Settings ▸ Order buzzer.`}
          >
            {overRows.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No open ticket is past the till&apos;s dine-in SLA.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {overRows.map((r) => (
                  <div key={r.table.id} className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50/60 p-3 dark:border-red-900 dark:bg-red-950/40">
                    <div className="min-w-0">
                      <p className="truncate text-[12px] font-semibold text-foreground">{formatTableLabel(r.table.name)}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{r.ticketLabel}</p>
                    </div>
                    <StatusChip tone="bad" label={ageLabel(r.mins)} icon={Hourglass} />
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Notes on open tickets" subtitle="Item notes exactly as punched — nothing is summarised away.">
            {notesQueue.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No open or held ticket carries an item note right now.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {notesQueue.map((r) => (
                  <div key={r.table.id} className="rounded-lg border border-border bg-background/60 p-3">
                    <p className="text-[11.5px] font-semibold text-foreground">
                      {formatTableLabel(r.table.name) || r.ticketLabel}
                      <span className="ml-1.5 font-normal text-muted-foreground">· {r.ticketLabel}</span>
                    </p>
                    <ul className="mt-1 flex flex-col gap-0.5">
                      {r.notes.map((n, i) => (
                        <li key={i} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                          <StickyNote className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 break-words">{n}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </Scroll>
      </div>

      <p role="status" aria-live="polite" className="min-h-[16px] shrink-0 text-[11px] leading-relaxed text-muted-foreground">
        <CheckCheck className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
        Showing {rows.length} of {tables.filter((t) => t.isActive).length} active tables —{' '}
        {rows.filter((r) => r.status === 'held').length} held, {rows.filter((r) => r.status === 'open').length} open,{' '}
        {overCount} past the {Math.round(dineSlaMs / 60_000)}-min SLA. The app records no covers per ticket, so guest
        counts are shown nowhere on this screen.
      </p>
    </div>
  );
}
