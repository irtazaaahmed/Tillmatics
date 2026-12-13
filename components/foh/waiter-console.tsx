'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// FOH ▸ Waiter Console — rebuilt cleanly from scratch.
//
// Live floor-service board backed directly by `pos:tables`, `pos:held-orders`,
// `pos:orders`, `pos:kds-item-done`, `pos:business-settings`, and `staff-store`.
// Supports live SLA tracking, KDS readiness progress, server assignment, and
// marking dine-in tickets served.

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  CheckCircle2,
  ChevronDown,
  Search,
  StickyNote,
  UtensilsCrossed,
} from 'lucide-react';
import { registerExportProvider } from '@/lib/csv-export';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Modal,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  businessDateOf,
  formatMoney,
  formatTableLabel,
  heldOrderByTable,
  orderOvertimeMs,
  setHeldOrders,
  setOrderKitchenStatus,
  setOrders,
  usePosHeldOrders,
  usePosOrders,
  usePosTables,
  type PosHeldOrder,
  type PosOrder,
  type PosTable,
} from '@/lib/pos-store';
import { KDS_ITEM_DONE_KEY, itemDoneKey, parseItemDoneMap } from '@/lib/kds-item-done';
import { useStaff } from '@/lib/staff-store';

/* --------------------------------- Helpers -------------------------------- */

type RowStatus = 'over' | 'held' | 'open' | 'vacant';

const STATUS_OPTIONS = [
  { key: 'all', label: 'All Tables' },
  { key: 'open', label: 'Open' },
  { key: 'held', label: 'Held' },
  { key: 'over', label: 'Past Target' },
  { key: 'vacant', label: 'Vacant' },
] as const;

const STATUS_TONE: Record<RowStatus, { label: string; badge: string }> = {
  over: { label: 'Past Target', badge: 'bg-red-100 text-red-700' },
  held: { label: 'Held', badge: 'bg-amber-100 text-amber-700' },
  open: { label: 'Open', badge: 'bg-emerald-100 text-emerald-700' },
  vacant: { label: 'Vacant', badge: 'bg-gray-100 text-gray-600' },
};

const WAITER_COL_WIDTHS = [185, 108, 150, 128, 100, 88, 130, 110, 72];
const WAITER_TABLE_MIN_W = WAITER_COL_WIDTHS.reduce((a, b) => a + b, 0);

function WaiterColGroup() {
  return (
    <colgroup>
      {WAITER_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

const DEAD = new Set(['CANCELLED', 'REVERSED', 'REFUNDED']);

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

const minsSince = (ts: number, now: number): number =>
  Math.max(0, Math.floor((now - ts) / 60_000));

function ageLabel(mins: number): string {
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const notesOf = (items: PosOrder['items']): string[] =>
  items.map((it) => (it.notes ?? '').trim()).filter(Boolean);

const ticketRef = (o: PosOrder) => ({ orderNumber: o.orderNumber, createdAt: o.createdAt });

interface BoardRow {
  table: PosTable;
  held?: PosHeldOrder;
  live?: PosOrder;
  status: RowStatus;
  mins: number;
  itemCount: number;
  ticked: number | null;
  notes: string[];
  total: number | null;
  waiter: string;
  ticketLabel: string;
}

/* ---------------------------------- Root ---------------------------------- */

export default function WaiterConsole() {
  const tables = usePosTables();
  const heldOrders = usePosHeldOrders();
  const orders = usePosOrders();
  const staff = useStaff();
  const { push } = useToast();

  const readKitchenProgress = () => {
    if (typeof window === 'undefined') return {};
    try {
      return parseItemDoneMap(window.localStorage.getItem(KDS_ITEM_DONE_KEY));
    } catch {
      return {};
    }
  };

  const [itemDone, setItemDone] = useState<Record<string, boolean>>(readKitchenProgress);
  const [now, setNow] = useState(() => Date.now());
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('all');
  const [areaOpen, setAreaOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | RowStatus>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [openTableId, setOpenTableId] = useState<string | null>(null);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === KDS_ITEM_DONE_KEY || event.key === null) {
        setItemDone(readKitchenProgress());
      }
    };
    window.addEventListener('storage', onStorage);
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.removeEventListener('storage', onStorage);
      clearInterval(timer);
    };
  }, []);

  const orderByTable = useMemo(() => heldOrderByTable(heldOrders), [heldOrders]);
  const openTickets = useMemo(() => orders.filter(isOpenDineIn), [orders]);

  const openByTable = useMemo(() => {
    const m = new Map<string, PosOrder>();
    for (const o of openTickets) {
      if (!o.tableNumber) continue;
      const prev = m.get(o.tableNumber);
      if (!prev || o.createdAt < prev.createdAt) m.set(o.tableNumber, o);
    }
    return m;
  }, [openTickets]);

  const dineSlaMs = orderOvertimeMs('dine-in');

  const areas = useMemo(() => {
    const set = new Set<string>();
    for (const t of tables) if (t.isActive && t.area) set.add(t.area);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tables]);

  const allRows = useMemo<BoardRow[]>(() => {
    return tables
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .filter((t) => t.isActive)
      .map<BoardRow>((table) => {
        const held = orderByTable.get(table.name);
        const live = openByTable.get(table.name);
        const ageFrom = held
          ? typeof held.heldAt === 'number'
            ? held.heldAt
            : held.createdAt
          : live?.createdAt;
        const mins = typeof ageFrom === 'number' ? minsSince(ageFrom, now) : 0;
        const isOver = Boolean(live && !held && mins * 60_000 > dineSlaMs);
        const status: RowStatus = held
          ? 'held'
          : isOver
            ? 'over'
            : live
              ? 'open'
              : 'vacant';
        const ticketItems = live ? live.items : held ? held.orderItems : [];
        return {
          table,
          held,
          live,
          status,
          mins,
          itemCount: ticketItems.length,
          ticked: live
            ? live.items.reduce(
                (n, _it, idx) => n + (itemDone[itemDoneKey(ticketRef(live), idx)] ? 1 : 0),
                0,
              )
            : null,
          notes: notesOf(ticketItems),
          total: live ? live.total : held ? held.total : null,
          waiter: (live?.waiterName ?? held?.waiterName ?? '').trim(),
          ticketLabel: live
            ? `BP-${String(live.orderNumber).padStart(5, '0')}${live.tokenNumber ? ` · T${live.tokenNumber}` : ''}`
            : held
              ? held.invoiceLabel
              : '',
        };
      });
  }, [tables, orderByTable, openByTable, itemDone, now, dineSlaMs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((r) => {
      if (areaFilter !== 'all' && r.table.area !== areaFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return [
        r.table.name,
        formatTableLabel(r.table.name),
        r.table.area,
        r.ticketLabel,
        r.waiter,
        ...r.notes,
      ].some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [allRows, areaFilter, statusFilter, search]);

  const stats = useMemo(() => {
    const activeTotal = filtered.length;
    const heldCount = filtered.filter((r) => r.status === 'held').length;
    const openCount = filtered.filter((r) => r.status === 'open' || r.status === 'over').length;
    const overCount = filtered.filter((r) => r.status === 'over').length;
    const occupied = heldCount + openCount;
    const withNotes = filtered.filter((r) => r.notes.length > 0 && r.status !== 'vacant').length;
    const todayBiz = businessDateOf(now);
    const servedToday = orders.filter(
      (o) =>
        o.orderType === 'dine-in' &&
        !DEAD.has(o.status) &&
        typeof o.completedAt === 'number' &&
        businessDateOf(o.completedAt) === todayBiz,
    ).length;
    return { activeTotal, occupied, heldCount, openCount, overCount, withNotes, servedToday };
  }, [filtered, orders, now]);

  useEffect(
    () =>
      registerExportProvider('waiter-console', () => ({
        filename: 'waiter-floor-board',
        headers: ['Table', 'Area', 'Seats', 'Status', 'Ticket', 'Items', 'Kitchen Ready', 'Open For', 'Server', 'Total', 'Notes'],
        rows: filtered.map((r) => [
          formatTableLabel(r.table.name) || r.table.name,
          r.table.area || 'Main floor',
          r.table.seats,
          STATUS_TONE[r.status].label,
          r.ticketLabel,
          r.itemCount,
          r.ticked === null ? '' : `${r.ticked}/${r.itemCount}`,
          r.status === 'vacant' ? '' : ageLabel(r.mins),
          r.waiter || '',
          r.total ?? '',
          r.notes.join(' | '),
        ]),
      })),
    [filtered],
  );

  const serverChoices = useMemo(() => {
    const activeStaff = staff
      .filter((s) => s.status === 'active')
      .map((s) => `${s.firstName} ${s.lastName}`.trim())
      .filter(Boolean);
    return Array.from(new Set(activeStaff)).sort((a, b) => a.localeCompare(b));
  }, [staff]);

  const activeRow = allRows.find((r) => r.table.id === openTableId) ?? null;

  const handleAssignWaiter = (row: BoardRow, waiterName: string) => {
    const clean = waiterName.trim();
    if (row.live) {
      setOrders((prev) =>
        prev.map((o) =>
          o.orderNumber === row.live!.orderNumber && o.createdAt === row.live!.createdAt
            ? { ...o, waiterName: clean || undefined }
            : o,
        ),
      );
    }
    if (row.held) {
      setHeldOrders((prev) =>
        prev.map((h) =>
          h.id === row.held!.id ? { ...h, waiterName: clean || undefined } : h,
        ),
      );
    }
    push(
      clean
        ? `Assigned ${clean} to ${formatTableLabel(row.table.name) || row.table.name}`
        : `Cleared server on ${formatTableLabel(row.table.name) || row.table.name}`,
      'success',
    );
  };

  const handleMarkServed = (row: BoardRow) => {
    if (!row.live) return;
    setOrderKitchenStatus(row.live.orderNumber, row.live.createdAt, 'served');
    push(`${row.ticketLabel} marked as served`, 'success');
    setOpenTableId(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Occupied Tables"
          value={`${stats.occupied} / ${stats.activeTotal}`}
          delta=""
          positive
          hint={`${stats.heldCount} held · ${stats.openCount} live dine-in`}
          icon={Armchair}
        />
        <StatCard
          label="Open on Floor"
          value={String(stats.openCount)}
          delta=""
          positive
          hint="Dine-in tickets awaiting service"
          icon={UtensilsCrossed}
        />
        <StatCard
          label="Past SLA Target"
          value={String(stats.overCount)}
          delta=""
          positive={stats.overCount === 0}
          hint={`Over ${Math.round(dineSlaMs / 60_000)}m dine-in target`}
          icon={AlertTriangle}
        />
        <StatCard
          label="Served Today"
          value={String(stats.servedToday)}
          delta=""
          positive
          hint={`${stats.withNotes} table${stats.withNotes === 1 ? '' : 's'} with service notes`}
          icon={CheckCircle2}
        />
      </div>

      {/* Search & Filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search table, area, ticket, server or note..."
            aria-label="Search floor tables"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Area filter */}
        <SubtabFilters>
<Popover open={areaOpen} onOpenChange={setAreaOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by floor area"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {areaFilter === 'all' ? 'All Areas' : areaFilter}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] max-h-64 w-auto min-w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setAreaFilter('all');
                setAreaOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                areaFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              All Areas
            </button>
            {areas.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => {
                  setAreaFilter(a);
                  setAreaOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  areaFilter === a ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {a}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by status"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {STATUS_OPTIONS.find((o) => o.key === statusFilter)?.label ?? 'All Tables'}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="end"
            side="bottom"
            sideOffset={4}
          >
            {STATUS_OPTIONS.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => {
                  setStatusFilter(o.key);
                  setStatusOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  statusFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {o.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        {/* Status filter */}
        
      </div>

      {/* Floor Service Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: WAITER_TABLE_MIN_W }}
          >
            <WaiterColGroup />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Table / Area</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Ticket</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Kitchen</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Notes</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Open For</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Server</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Total</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={WAITER_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel
                      row
                      title={
                        allRows.length === 0
                          ? 'No active tables configured'
                          : 'No tables match your filters'
                      }
                    />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const tone = STATUS_TONE[r.status];
                  const hasTicket = r.status !== 'vacant';
                  return (
                    <tr
                      key={r.table.id}
                      className={`text-center transition-colors ${
                        r.status === 'over' ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-gray-50'
                      }`}
                    >
                      <td className="px-3 py-2.5 text-left align-middle">
                        <p className="truncate font-semibold text-gray-900">
                          {formatTableLabel(r.table.name) || r.table.name}
                        </p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">
                          {r.table.area || 'Main floor'} · {r.table.seats} seats
                        </p>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex w-[90px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${tone.badge}`}
                        >
                          {tone.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        {hasTicket ? (
                          <div>
                            <p className="truncate font-mono text-[12px] text-gray-900" title={r.ticketLabel}>
                              {r.ticketLabel}
                            </p>
                            <p className="text-[11px] leading-tight text-gray-400">
                              {r.itemCount} item{r.itemCount === 1 ? '' : 's'}
                            </p>
                          </div>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums">
                        {!hasTicket ? (
                          <span className="text-gray-400">—</span>
                        ) : r.ticked === null ? (
                          <span className="text-[11px] text-amber-700">Parked at till</span>
                        ) : (
                          <span
                            className={`inline-flex items-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${
                              r.ticked === r.itemCount && r.itemCount > 0
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-gray-100 text-gray-700'
                            }`}
                          >
                            {r.ticked}/{r.itemCount} ready
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        {r.notes.length > 0 ? (
                          <span
                            title={r.notes.join(' · ')}
                            className="inline-flex items-center gap-1 rounded-sm bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700"
                          >
                            <StickyNote className="h-3 w-3" />
                            {r.notes.length}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td
                        className={`px-3 py-2.5 align-middle tabular-nums ${
                          r.status === 'over' ? 'font-semibold text-red-600' : 'text-gray-700'
                        }`}
                      >
                        {hasTicket ? ageLabel(r.mins) : <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className="block truncate text-gray-700">
                          {hasTicket ? r.waiter || 'Unassigned' : <span className="text-gray-400">—</span>}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums font-medium text-gray-900">
                        {r.total === null ? <span className="text-gray-400">—</span> : formatMoney(r.total)}
                      </td>
                      <td className="px-2 py-2.5 align-middle">
                        <div className="flex items-center justify-center">
                          {hasTicket ? (
                            <button
                              type="button"
                              onClick={() => setOpenTableId(r.table.id)}
                              title={`Inspect ticket on ${formatTableLabel(r.table.name) || r.table.name}`}
                              aria-label={`Inspect ticket on ${formatTableLabel(r.table.name) || r.table.name}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-gray-700 transition-colors hover:border-gray-200 hover:bg-gray-100"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
                            </button>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Table Ticket Detail Modal */}
      {activeRow && activeRow.status !== 'vacant' && (
        <TableTicketModal
          row={activeRow}
          itemDone={itemDone}
          serverChoices={serverChoices}
          onClose={() => setOpenTableId(null)}
          onAssignWaiter={(name) => handleAssignWaiter(activeRow, name)}
          onMarkServed={() => handleMarkServed(activeRow)}
        />
      )}
    </div>
  );
}

/* ---------------------------- Ticket Detail Modal ------------------------- */

function TableTicketModal({
  row,
  itemDone,
  serverChoices,
  onClose,
  onAssignWaiter,
  onMarkServed,
}: {
  row: BoardRow;
  itemDone: Record<string, boolean>;
  serverChoices: string[];
  onClose: () => void;
  onAssignWaiter: (waiterName: string) => void;
  onMarkServed: () => void;
}) {
  const [serverOpen, setServerOpen] = useState(false);
  const ticketItems = row.live ? row.live.items : row.held ? row.held.orderItems : [];
  const tone = STATUS_TONE[row.status];

  return (
    <Modal
      open
      onClose={onClose}
      title={`${formatTableLabel(row.table.name) || row.table.name} · ${row.ticketLabel}`}
      subtitle={`${row.table.area || 'Main floor'} · ${row.table.seats} seats`}
      icon={<UtensilsCrossed className="h-5 w-5" />}
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {row.live && (
            <Button onClick={onMarkServed}>
              <CheckCircle2 className="h-4 w-4" />
              Mark Served
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        {/* Snapshot */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Status</p>
            <span className={`mt-1.5 inline-flex items-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${tone.badge}`}>
              {tone.label}
            </span>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Open For</p>
            <p className={`mt-1 text-base font-semibold tabular-nums ${row.status === 'over' ? 'text-red-600' : 'text-gray-900'}`}>
              {ageLabel(row.mins)}
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Kitchen</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {row.ticked === null ? 'Held' : `${row.ticked}/${row.itemCount}`}
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Ticket Total</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {row.total === null ? '—' : formatMoney(row.total)}
            </p>
          </div>
        </div>

        {/* Assigned Server */}
        <div>
          <FieldLabel>Assigned Server</FieldLabel>
          <Popover open={serverOpen} onOpenChange={setServerOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
              >
                <span className={row.waiter ? 'text-gray-900' : 'text-gray-400'}>
                  {row.waiter || 'Unassigned'}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[160] max-h-56 w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="start"
              side="bottom"
              sideOffset={4}
            >
              <button
                type="button"
                onClick={() => {
                  onAssignWaiter('');
                  setServerOpen(false);
                }}
                className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  !row.waiter ? 'font-semibold text-gray-900' : 'text-gray-600'
                }`}
              >
                Unassigned
              </button>
              {serverChoices.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    onAssignWaiter(name);
                    setServerOpen(false);
                  }}
                  className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                    row.waiter === name ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {name}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </div>

        {/* Ticket Items */}
        <div className="space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Order Items ({ticketItems.length})
          </p>
          <div className="inv-no-scrollbar max-h-60 overflow-y-auto rounded-lg border border-gray-200">
            <table data-erp-table="true" className="w-full border-collapse text-[12px]">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-white/90">
                  <th className="px-3 py-2.5 text-left font-normal">Item</th>
                  <th className="px-3 py-2.5 text-center font-normal">Qty</th>
                  <th className="px-3 py-2.5 text-center font-normal">Kitchen</th>
                  <th className="px-3 py-2.5 text-right font-normal">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {ticketItems.map((it, idx) => {
                  const done = row.live ? Boolean(itemDone[itemDoneKey(ticketRef(row.live), idx)]) : false;
                  const note = (it.notes ?? '').trim();
                  return (
                    <tr key={`${it.id}-${idx}`}>
                      <td className="px-3 py-2 text-left">
                        <p className="font-medium text-gray-900">{it.name}</p>
                        {note && (
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-700">
                            <StickyNote className="h-3 w-3 shrink-0" />
                            <span>{note}</span>
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center tabular-nums text-gray-700">
                        {it.quantity}
                      </td>
                      <td className="px-3 py-2 text-center">
                        {row.live ? (
                          <span
                            className={`inline-flex w-[72px] items-center justify-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${
                              done ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-600'
                            }`}
                          >
                            {done ? 'Ready' : 'Preparing'}
                          </span>
                        ) : (
                          <span className="text-[11px] text-amber-700">Held</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-gray-900">
                        {formatMoney(it.price * it.quantity)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  );
}
