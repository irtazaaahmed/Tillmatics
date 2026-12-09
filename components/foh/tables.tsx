'use client';

// Front of House ▸ Tables — Live Dining Room Table Directory, Occupancy, Held Checks & Table Management.

import { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  LayoutGrid,
  Plus,
  Search,
  SlidersHorizontal,
  Table2,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  formatMoney,
  formatTableLabel,
  heldOrderByTable,
  usePosHeldOrders,
  usePosOrders,
  usePosTablesState,
  type PosHeldOrder,
  type PosOrder,
  type PosTable,
} from '@/lib/pos-store';
import { holdIsLive, todayKey, useReservations, type Reservation } from '@/lib/reservation-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

type TableLiveStatus = 'Occupied' | 'Reserved' | 'Available' | 'Inactive';

const AREAS = ['Main Hall', 'Patio', 'VIP Lounge', 'Terrace', 'Bar', 'Private Room'];

const STATUS_TONE: Record<TableLiveStatus, string> = {
  Occupied: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Reserved: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/15',
  Available: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  Inactive: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-500/15',
};

const COL_WIDTHS = [140, 125, 85, 115, 165, 125, 115, 105];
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

function normalizeTableKey(raw: string | undefined): string {
  const lbl = formatTableLabel(raw);
  return lbl ? lbl.toLowerCase() : (raw ?? '').trim().toLowerCase();
}

function minsElapsed(ts: number): number {
  return Math.max(0, Math.floor((Date.now() - ts) / 60_000));
}

function fmtElapsed(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

interface EnrichedTable {
  table: PosTable;
  status: TableLiveStatus;
  held: PosHeldOrder | null;
  liveOrder: PosOrder | null;
  activeCheckTotal: number;
  serverName: string;
  seatedMins: number | null;
  nextBooking: Reservation | null;
  todayTurns: number;
  todayRevenue: number;
}

/* ---------------------------------- Root ---------------------------------- */

export default function Tables() {
  const [tables, setTables] = usePosTablesState();
  const heldOrders = usePosHeldOrders();
  const orders = usePosOrders();
  const reservations = useReservations();
  const { push } = useToast();

  const [view, setView] = useState<'directory' | 'cards'>('directory');
  const [viewOpen, setViewOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TableLiveStatus>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Add / Edit Table Modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<PosTable | null>(null);
  const [name, setName] = useState('');
  const [seats, setSeats] = useState('4');
  const [area, setArea] = useState('Main Hall');
  const [isActive, setIsActive] = useState(true);
  const [formErr, setFormErr] = useState<string | null>(null);

  // Inspect Table Modal
  const [inspectRow, setInspectRow] = useState<EnrichedTable | null>(null);

  // Delete Confirm Modal
  const [deleteTarget, setDeleteTarget] = useState<PosTable | null>(null);

  const openNew = () => {
    setEditing(null);
    const nextNum = tables.length + 1;
    setName(`Table ${String(nextNum).padStart(2, '0')}`);
    setSeats('4');
    setArea('Main Hall');
    setIsActive(true);
    setFormErr(null);
    setEditorOpen(true);
  };

  const openEdit = (t: PosTable) => {
    setEditing(t);
    setName(t.name);
    setSeats(String(t.seats));
    setArea(t.area || 'Main Hall');
    setIsActive(t.isActive);
    setFormErr(null);
    setEditorOpen(true);
  };

  useEffect(() => {
    const onNew = () => openNew();
    window.addEventListener('pos:new-table', onNew as EventListener);
    return () => window.removeEventListener('pos:new-table', onNew as EventListener);
  }, [tables.length]);

  const areaOptions = useMemo(() => {
    const set = new Set<string>(AREAS);
    for (const t of tables) if (t.area) set.add(t.area);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tables]);

  const enriched = useMemo<EnrichedTable[]>(() => {
    const heldMap = heldOrderByTable(heldOrders);
    const today = todayKey();
    const now = new Date();

    const todayOrders = orders.filter((o) => {
      if (o.status === 'CANCELLED' || o.orderType !== 'dine-in') return false;
      if (!Number.isFinite(o.createdAt)) return false;
      return new Date(o.createdAt).toISOString().slice(0, 10) === today;
    });

    return [...tables]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((table) => {
        const key = normalizeTableKey(table.name);
        const held =
          heldMap.get(table.name) ??
          heldMap.get(formatTableLabel(table.name)) ??
          heldOrders.find((h) => h.orderType === 'dine-in' && normalizeTableKey(h.tableNumber) === key) ??
          null;

        const matchingToday = todayOrders.filter((o) => normalizeTableKey(o.tableNumber) === key);
        const liveOrder =
          matchingToday.find(
            (o) => o.kitchenStatus && o.kitchenStatus !== 'closed' && o.kitchenStatus !== 'served',
          ) ?? null;

        const tableBookings = reservations
          .filter((r) => r.date === today && normalizeTableKey(r.tableNumber) === key && r.status !== 'Cancelled' && r.status !== 'Completed')
          .sort((a, b) => a.startTime.localeCompare(b.startTime));

        const liveBooking = tableBookings.find((r) => r.status === 'Seated' || holdIsLive(r, now)) ?? null;
        const nextBooking = liveBooking ?? tableBookings[0] ?? null;

        let status: TableLiveStatus = 'Available';
        if (!table.isActive) status = 'Inactive';
        else if (held || liveOrder || liveBooking?.status === 'Seated') status = 'Occupied';
        else if (liveBooking) status = 'Reserved';

        const activeCheckTotal = held ? held.total : liveOrder ? liveOrder.total : 0;
        const serverName = held?.waiterName || liveOrder?.waiterName || '—';
        const startedAt = held?.createdAt ?? liveOrder?.createdAt ?? null;
        const seatedMins = status === 'Occupied' && startedAt ? minsElapsed(startedAt) : null;

        return {
          table,
          status,
          held,
          liveOrder,
          activeCheckTotal,
          serverName,
          seatedMins,
          nextBooking,
          todayTurns: matchingToday.length,
          todayRevenue: matchingToday.reduce((s, o) => s + (o.total || 0), 0),
        };
      });
  }, [tables, heldOrders, orders, reservations]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((r) => {
      if (areaFilter !== 'all' && r.table.area !== areaFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return [r.table.name, r.table.area, r.status, r.serverName, r.nextBooking?.guestName ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [enriched, areaFilter, statusFilter, search]);

  const kpis = useMemo(() => {
    const active = enriched.filter((r) => r.table.isActive);
    const occupied = active.filter((r) => r.status === 'Occupied');
    const reserved = active.filter((r) => r.status === 'Reserved');
    const totalSeats = active.reduce((s, r) => s + r.table.seats, 0);
    const occupiedSeats = occupied.reduce((s, r) => s + r.table.seats, 0);
    const activeChecks = enriched.reduce((s, r) => s + r.activeCheckTotal, 0);
    const todayRev = enriched.reduce((s, r) => s + r.todayRevenue, 0);
    const occPct = active.length > 0 ? Math.round((occupied.length / active.length) * 100) : 0;
    return {
      total: active.length,
      occupied: occupied.length,
      reserved: reserved.length,
      available: active.length - occupied.length - reserved.length,
      totalSeats,
      occupiedSeats,
      activeChecks,
      todayRev,
      occPct,
    };
  }, [enriched]);

  useEffect(() => {
    return registerExportProvider('tables', () => ({
      filename: 'foh-tables',
      headers: ['Table', 'Area', 'Seats', 'Status', 'Active Check', 'Server', 'Today Turns', 'Today Revenue'],
      rows: filtered.map((r) => [
        r.table.name,
        r.table.area,
        r.table.seats,
        r.status,
        r.activeCheckTotal,
        r.serverName,
        r.todayTurns,
        r.todayRevenue,
      ]),
    }));
  }, [filtered]);

  const handleSave = () => {
    const trimmed = name.trim();
    const seatNum = Math.floor(Number(seats));
    if (!trimmed) {
      setFormErr('Table name is required.');
      return;
    }
    if (!Number.isFinite(seatNum) || seatNum < 1 || seatNum > 40) {
      setFormErr('Seats must be between 1 and 40.');
      return;
    }
    const dup = tables.find(
      (t) => t.id !== editing?.id && normalizeTableKey(t.name) === normalizeTableKey(trimmed),
    );
    if (dup) {
      setFormErr(`A table named "${dup.name}" already exists.`);
      return;
    }
    setTables((prev) => {
      if (editing) {
        return prev.map((t) =>
          t.id === editing.id
            ? { ...t, name: trimmed, seats: seatNum, area: area.trim() || 'Main Hall', isActive }
            : t,
        );
      }
      const nextSort = prev.reduce((m, t) => Math.max(m, t.sortOrder), 0) + 1;
      return [
        ...prev,
        {
          id: `tbl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: trimmed,
          seats: seatNum,
          area: area.trim() || 'Main Hall',
          isActive,
          sortOrder: nextSort,
        },
      ];
    });
    push(editing ? `Updated ${trimmed}` : `Added ${trimmed} (${seatNum} seats)`, 'success');
    setEditorOpen(false);
  };

  const handleToggleActive = (t: PosTable) => {
    setTables((prev) => prev.map((x) => (x.id === t.id ? { ...x, isActive: !x.isActive } : x)));
    push(`${t.name} marked ${t.isActive ? 'inactive' : 'active'}`, 'success');
  };

  const handleDelete = (t: PosTable) => {
    setTables((prev) => prev.filter((x) => x.id !== t.id));
    push(`Removed ${t.name}`, 'success');
    setDeleteTarget(null);
  };

  const launchPosForTable = (tableName: string) => {
    window.dispatchEvent(new CustomEvent('pos:launch-cashier', { detail: { tableNumber: tableName } }));
  };

  const activeFilters = (areaFilter !== 'all' ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Live Occupancy"
          value={`${kpis.occupied} / ${kpis.total}`}
          delta=""
          positive
          hint={`${kpis.occPct}% occupied · ${kpis.available} available · ${kpis.reserved} reserved`}
          icon={Table2}
        />
        <StatCard
          label="Dining Capacity"
          value={`${kpis.occupiedSeats} / ${kpis.totalSeats}`}
          delta=""
          positive
          hint="Active seats across dining zones"
          icon={Users}
        />
        <StatCard
          label="Open Checks"
          value={formatMoney(kpis.activeChecks, true)}
          delta=""
          positive
          hint="Live dine-in bills currently seated"
          icon={UtensilsCrossed}
        />
        <StatCard
          label="Today Dine-In Sales"
          value={formatMoney(kpis.todayRev, true)}
          delta=""
          positive
          hint={`${enriched.reduce((s, r) => s + r.todayTurns, 0)} table turns today`}
          icon={CheckCircle2}
        />
      </div>

      {/* Row 2: Clean Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search table, zone, server, or reserved guest..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{view === 'cards' ? 'Live Grid' : 'Table Directory'}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                { key: 'directory', label: 'Table Directory' },
                { key: 'cards', label: 'Live Grid' },
              ] as const
            ).map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => {
                  setView(v.key);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  view === v.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                activeFilters > 0
                  ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                  : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Filters</span>
              {activeFilters > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-semibold">
                  {activeFilters}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={6}
            className="z-[120] w-64 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-900">Filter Tables</span>
              {activeFilters > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setAreaFilter('all');
                    setStatusFilter('all');
                  }}
                  className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                >
                  Clear all
                </button>
              )}
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-gray-500">Dining Area</label>
                <select
                  value={areaFilter}
                  onChange={(e) => setAreaFilter(e.target.value)}
                  className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                >
                  <option value="all">All Areas</option>
                  {areaOptions.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-gray-500">Live Status</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | TableLiveStatus)}
                  className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                >
                  <option value="all">All Statuses</option>
                  <option value="Available">Available</option>
                  <option value="Occupied">Occupied</option>
                  <option value="Reserved">Reserved</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* Row 3: Active View */}
      {view === 'cards' ? (
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          {filtered.length === 0 ? (
            <EmptyPanel icon={Table2} title="No tables match your filters" hint="Try clearing filters or add a new table." />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filtered.map((r) => (
                <div
                  key={r.table.id}
                  onClick={() => setInspectRow(r)}
                  className={`cursor-pointer rounded-xl border p-4 transition-all hover:shadow-sm ${
                    r.status === 'Occupied'
                      ? 'border-gray-900 bg-gray-50/70'
                      : r.status === 'Inactive'
                        ? 'border-gray-200 bg-gray-50/40 opacity-65'
                        : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">{r.table.name}</p>
                      <p className="text-[11px] text-gray-500">
                        {r.table.area} · {r.table.seats} seats
                      </p>
                    </div>
                    <span className={`rounded-sm px-2 py-0.5 text-[10px] font-medium ${STATUS_TONE[r.status]}`}>
                      {r.status}
                    </span>
                  </div>
                  <div className="mt-3 space-y-1 border-t border-gray-100 pt-2.5 text-xs">
                    {r.status === 'Occupied' ? (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-gray-500">Open Check</span>
                          <span className="font-semibold tabular-nums text-gray-900">
                            {formatMoney(r.activeCheckTotal, true)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-gray-500">
                          <span>Server: {r.serverName}</span>
                          <span>{r.seatedMins !== null ? fmtElapsed(r.seatedMins) : 'Live'}</span>
                        </div>
                      </>
                    ) : r.nextBooking ? (
                      <div className="flex items-center justify-between text-[11px] text-gray-600">
                        <span className="truncate">{r.nextBooking.guestName} ({r.nextBooking.partySize}p)</span>
                        <span className="shrink-0 font-medium">{r.nextBooking.startTime}</span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-[11px] text-gray-400">
                        <span>Ready for seating</span>
                        <span>{r.todayTurns} turns today</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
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
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Table</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Dining Area</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Seats</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Current Session / Booking</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Open Check</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Today Revenue</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No dining tables found" />
                    </td>
                  </tr>
                ) : (
                  filtered.map((r) => (
                    <tr
                      key={r.table.id}
                      onClick={() => setInspectRow(r)}
                      className="cursor-pointer transition-colors hover:bg-gray-50"
                    >
                      <td className="px-3 py-2.5 align-middle">
                        <p className="font-semibold text-gray-900">{r.table.name}</p>
                        <p className="text-[10px] text-gray-400">{r.todayTurns} turns today</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle text-gray-700">{r.table.area}</td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{r.table.seats}</td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[r.status]}`}>
                          {r.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        {r.status === 'Occupied' ? (
                          <div>
                            <p className="truncate font-medium text-gray-900">Server: {r.serverName}</p>
                            <p className="text-[10px] text-gray-400">
                              {r.seatedMins !== null ? `Seated ${fmtElapsed(r.seatedMins)}` : 'Active ticket'}
                            </p>
                          </div>
                        ) : r.nextBooking ? (
                          <div>
                            <p className="truncate font-medium text-gray-900">{r.nextBooking.guestName}</p>
                            <p className="text-[10px] text-gray-400">
                              {r.nextBooking.startTime} · {r.nextBooking.partySize} guests
                            </p>
                          </div>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {r.activeCheckTotal > 0 ? formatMoney(r.activeCheckTotal, true) : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {r.todayRevenue > 0 ? formatMoney(r.todayRevenue, true) : '—'}
                      </td>
                      <td
                        className="px-3 py-2.5 text-right align-middle"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(r.table)}
                            title="Edit table"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100"
                          >
                            <img src="/icons/edit.png" alt="Edit" className="h-4 w-4 object-contain" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r.table)}
                            title="Delete table"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-50"
                          >
                            <img src="/delete.png" alt="Delete" className="h-4 w-4 object-contain" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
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
                    <td className="text-gray-900">{filtered.reduce((s, r) => s + r.table.seats, 0)}</td>
                    <td />
                    <td />
                    <td className="text-gray-900">
                      {formatMoney(filtered.reduce((s, r) => s + r.activeCheckTotal, 0), true)}
                    </td>
                    <td className="text-gray-900">
                      {formatMoney(filtered.reduce((s, r) => s + r.todayRevenue, 0), true)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Inspect Table Modal */}
      {inspectRow && (
        <Modal
          open
          onClose={() => setInspectRow(null)}
          title={`${inspectRow.table.name} — ${inspectRow.table.area}`}
          subtitle={`${inspectRow.table.seats} seats · ${inspectRow.status}`}
          maxWidth="520px"
          footer={
            <>
              <Button variant="secondary" onClick={() => handleToggleActive(inspectRow.table)}>
                {inspectRow.table.isActive ? 'Mark Inactive' : 'Activate'}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  const t = inspectRow.table;
                  setInspectRow(null);
                  openEdit(t);
                }}
              >
                Edit Table
              </Button>
              <Button
                onClick={() => {
                  const tName = inspectRow.table.name;
                  setInspectRow(null);
                  launchPosForTable(tName);
                }}
              >
                Open in POS
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <StatCard compact label="Open Check" value={formatMoney(inspectRow.activeCheckTotal, true)} delta="" positive />
              <StatCard compact label="Today Turns" value={String(inspectRow.todayTurns)} delta="" positive />
              <StatCard compact label="Today Sales" value={formatMoney(inspectRow.todayRevenue, true)} delta="" positive />
            </div>
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-xs">
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Status</span>
                <span className="font-semibold text-gray-900">{inspectRow.status}</span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Assigned Server</span>
                <span className="font-medium text-gray-900">{inspectRow.serverName}</span>
              </div>
              {inspectRow.seatedMins !== null && (
                <div className="flex items-center justify-between px-3.5 py-2">
                  <span className="text-gray-500">Seated Duration</span>
                  <span className="font-medium text-gray-900">{fmtElapsed(inspectRow.seatedMins)}</span>
                </div>
              )}
              {inspectRow.nextBooking && (
                <div className="flex items-center justify-between px-3.5 py-2">
                  <span className="text-gray-500">Upcoming Booking</span>
                  <span className="font-medium text-gray-900">
                    {inspectRow.nextBooking.guestName} · {inspectRow.nextBooking.startTime} ({inspectRow.nextBooking.partySize}p)
                  </span>
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* Add / Edit Table Modal */}
      {editorOpen && (
        <Modal
          open={editorOpen}
          onClose={() => setEditorOpen(false)}
          title={editing ? `Edit ${editing.name}` : 'Add Dining Table'}
          subtitle="Tables appear immediately in the Floor Plan, Reservations, and POS Dine-In picker"
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editing ? 'Save Changes' : 'Add Table'}</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Table Name *</FieldLabel>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Table 01" />
              </div>
              <div>
                <FieldLabel>Seats *</FieldLabel>
                <Input type="number" min="1" max="40" value={seats} onChange={(e) => setSeats(e.target.value)} />
              </div>
            </div>
            <div>
              <FieldLabel>Dining Area / Zone</FieldLabel>
              <Select value={area} onChange={(e) => setArea(e.target.value)}>
                {areaOptions.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </Select>
            </div>
            <label className="flex items-center gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
              Table is active and available for seating
            </label>
          </div>
        </Modal>
      )}

      {/* Confirm Delete Modal */}
      {deleteTarget && (
        <Modal
          open
          onClose={() => setDeleteTarget(null)}
          title={`Delete ${deleteTarget.name}`}
          subtitle={`${deleteTarget.area} · ${deleteTarget.seats} seats`}
          maxWidth="420px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => handleDelete(deleteTarget)}>
                Delete Table
              </Button>
            </>
          }
        >
          <p className="text-xs text-gray-600">
            Remove <strong className="text-gray-900">{deleteTarget.name}</strong> from your floor configuration? Existing order history will remain intact.
          </p>
        </Modal>
      )}
    </div>
  );
}
