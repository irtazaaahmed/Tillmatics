'use client';

// Front of House ▸ Floor Plan — Interactive Live Dining Room Map by Zone with Quick Seat, POS Launch & Waitlist Match.

import { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  LayoutGrid,
  Search,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button, EmptyPanel, Modal, useToast } from '@/components/inventory/inventory-ui';
import {
  formatMoney,
  formatTableLabel,
  heldOrderByTable,
  usePosHeldOrders,
  usePosOrders,
  usePosTables,
  type PosTable,
} from '@/lib/pos-store';
import { holdIsLive, todayKey, useReservations, type Reservation } from '@/lib/reservation-store';
import { seatParty, useWaitlist, waitingRows } from '@/lib/waitlist-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

type FloorStatus = 'Occupied' | 'Reserved' | 'Available' | 'Inactive';

interface FloorNode {
  table: PosTable;
  status: FloorStatus;
  checkTotal: number;
  server: string;
  seatedMins: number | null;
  booking: Reservation | null;
}

const STATUS_CARD_STYLE: Record<FloorStatus, string> = {
  Occupied: 'border-gray-900 bg-neutral-950 text-white shadow-sm',
  Reserved: 'border-gray-300 bg-gray-100 text-gray-900 dark:border-neutral-600 dark:bg-neutral-800 dark:text-white',
  Available: 'border-gray-200 bg-white text-gray-900 hover:border-gray-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white dark:hover:border-neutral-500',
  Inactive: 'border-dashed border-gray-200 bg-gray-50/50 text-gray-400 dark:border-neutral-800 dark:bg-neutral-950',
};

function normalizeKey(raw: string | undefined): string {
  const lbl = formatTableLabel(raw);
  return lbl ? lbl.toLowerCase() : (raw ?? '').trim().toLowerCase();
}

function fmtMins(m: number): string {
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/* ---------------------------------- Root ---------------------------------- */

export default function FloorPlanScreen() {
  const tables = usePosTables();
  const heldOrders = usePosHeldOrders();
  const orders = usePosOrders();
  const reservations = useReservations();
  const { parties } = useWaitlist();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [selectedZone, setSelectedZone] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | FloorStatus>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedNode, setSelectedNode] = useState<FloorNode | null>(null);

  const waiting = useMemo(() => waitingRows(parties), [parties]);

  const nodes = useMemo<FloorNode[]>(() => {
    const heldMap = heldOrderByTable(heldOrders);
    const today = todayKey();
    const now = new Date();
    const liveOrders = orders.filter(
      (o) =>
        o.status !== 'CANCELLED' &&
        o.orderType === 'dine-in' &&
        o.kitchenStatus &&
        o.kitchenStatus !== 'closed' &&
        o.kitchenStatus !== 'served',
    );

    return [...tables]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((table) => {
        const key = normalizeKey(table.name);
        const held =
          heldMap.get(table.name) ??
          heldMap.get(formatTableLabel(table.name)) ??
          heldOrders.find((h) => h.orderType === 'dine-in' && normalizeKey(h.tableNumber) === key) ??
          null;
        const live = liveOrders.find((o) => normalizeKey(o.tableNumber) === key) ?? null;
        const booking =
          reservations
            .filter(
              (r) =>
                r.date === today &&
                normalizeKey(r.tableNumber) === key &&
                r.status !== 'Cancelled' &&
                r.status !== 'Completed',
            )
            .sort((a, b) => a.startTime.localeCompare(b.startTime))
            .find((r) => r.status === 'Seated' || holdIsLive(r, now)) ?? null;

        let status: FloorStatus = 'Available';
        if (!table.isActive) status = 'Inactive';
        else if (held || live || booking?.status === 'Seated') status = 'Occupied';
        else if (booking) status = 'Reserved';

        const startedAt = held?.createdAt ?? live?.createdAt ?? null;
        return {
          table,
          status,
          checkTotal: held ? held.total : live ? live.total : 0,
          server: held?.waiterName || live?.waiterName || '—',
          seatedMins: status === 'Occupied' && startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 60_000)) : null,
          booking,
        };
      });
  }, [tables, heldOrders, orders, reservations]);

  const zones = useMemo(() => {
    const set = new Set<string>();
    for (const n of nodes) set.add(n.table.area || 'Main Hall');
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [nodes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return nodes.filter((n) => {
      if (selectedZone !== 'all' && (n.table.area || 'Main Hall') !== selectedZone) return false;
      if (statusFilter !== 'all' && n.status !== statusFilter) return false;
      if (!q) return true;
      return [n.table.name, n.table.area, n.server, n.booking?.guestName ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [nodes, selectedZone, statusFilter, search]);

  const groupedByZone = useMemo(() => {
    const map = new Map<string, FloorNode[]>();
    for (const n of filtered) {
      const z = n.table.area || 'Main Hall';
      const list = map.get(z);
      if (list) list.push(n);
      else map.set(z, [n]);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  const kpis = useMemo(() => {
    const active = nodes.filter((n) => n.table.isActive);
    const occupied = active.filter((n) => n.status === 'Occupied');
    const reserved = active.filter((n) => n.status === 'Reserved');
    const available = active.filter((n) => n.status === 'Available');
    return {
      zones: zones.length,
      occupied: occupied.length,
      reserved: reserved.length,
      available: available.length,
      availableSeats: available.reduce((s, n) => s + n.table.seats, 0),
      waitingCount: waiting.length,
      openValue: occupied.reduce((s, n) => s + n.checkTotal, 0),
    };
  }, [nodes, zones.length, waiting.length]);

  useEffect(() => {
    return registerExportProvider('floor-plan', () => ({
      filename: 'foh-floor-plan-snapshot',
      headers: ['Zone', 'Table', 'Seats', 'Status', 'Server', 'Open Check', 'Reserved Guest'],
      rows: filtered.map((n) => [
        n.table.area || 'Main Hall',
        n.table.name,
        n.table.seats,
        n.status,
        n.server,
        n.checkTotal,
        n.booking ? `${n.booking.guestName} (${n.booking.startTime})` : '',
      ]),
    }));
  }, [filtered]);

  const activeFilters = (selectedZone !== 'all' ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
      <header className="shrink-0 overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-neutral-800 dark:bg-neutral-950">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[.2em] text-gray-400">Front of house</p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-gray-950 dark:text-white">Dining floor</h2>
            <p className="mt-1 text-xs text-gray-500">Your tables, guests and service in one view.</p>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full border border-gray-200 px-3 py-1.5 text-[11px] font-medium text-gray-600 dark:border-neutral-700 dark:text-neutral-300"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Live service</span>
        </div>
        <div className="grid grid-cols-2 border-t border-gray-100 sm:grid-cols-4 dark:border-neutral-800">
          {[
            { label: 'Available', value: kpis.available, hint: kpis.availableSeats + ' seats ready' },
            { label: 'Occupied', value: kpis.occupied, hint: formatMoney(kpis.openValue, true) + ' open checks' },
            { label: 'Reserved', value: kpis.reserved, hint: 'Tables held for guests' },
            { label: 'Waiting', value: kpis.waitingCount, hint: 'Parties in the queue' },
          ].map((item) => (
            <div key={item.label} className="border-r border-gray-100 px-5 py-3 last:border-r-0 dark:border-neutral-800">
              <div className="flex items-center justify-between gap-2"><span className="text-xs text-gray-500">{item.label}</span><span className="text-2xl font-semibold tabular-nums tracking-tight text-gray-950 dark:text-white">{item.value}</span></div>
              <p className="mt-1 truncate text-[11px] text-gray-400">{item.hint}</p>
            </div>
          ))}
        </div>
      </header>

      {/* Row 2: Clean Toolbar with Zone Pills + Compact Filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-2xl border border-gray-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-950">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search floor tables"
            placeholder="Find a table, server or guest..."
            className="h-10 w-full rounded-xl border border-gray-200 bg-gray-50 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400 dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
          />
        </div>

        <div className="hidden items-center gap-3 text-[11px] text-gray-500 md:flex">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-black" /> Occupied
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-gray-400 bg-gray-200" /> Reserved
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-gray-300 bg-white" /> Available
          </span>
        </div>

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
              <span className="text-xs font-semibold text-gray-900">Filter Floor Plan</span>
              {activeFilters > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedZone('all');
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
                <label className="mb-1 block text-[11px] font-medium text-gray-500">Zone</label>
                <select
                  value={selectedZone}
                  onChange={(e) => setSelectedZone(e.target.value)}
                  className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                >
                  <option value="all">All Zones</option>
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-gray-500">Status</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | FloorStatus)}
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

      <nav aria-label="Dining zones" className="inv-no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto">
        {['all', ...zones].map((zone) => (
          <button key={zone} type="button" aria-pressed={selectedZone === zone} onClick={() => setSelectedZone(zone)} className={`shrink-0 rounded-full px-4 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500 ${selectedZone === zone ? 'bg-gray-950 text-white dark:bg-white dark:text-black' : 'bg-white text-gray-500 hover:bg-gray-100 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800'}`}>{zone === 'all' ? 'All zones' : zone}</button>
        ))}
      </nav>

      {/* Row 3: Interactive Zone-Grouped Floor Canvas */}
      <div className="inv-no-scrollbar min-h-0 flex-1 space-y-5 overflow-y-auto rounded-2xl border border-gray-200 bg-gray-50/60 p-4 dark:border-neutral-800 dark:bg-neutral-950">
        {groupedByZone.length === 0 ? (
          <EmptyPanel icon={LayoutGrid} title="No tables match your floor filter" hint="Clear filters or add tables in the Tables tab." />
        ) : (
          groupedByZone.map(([zone, zoneNodes]) => {
            const occ = zoneNodes.filter((n) => n.status === 'Occupied').length;
            const seats = zoneNodes.reduce((s, n) => s + n.table.seats, 0);
            return (
              <section key={zone} className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5 dark:border-neutral-800 dark:bg-neutral-900">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold tracking-tight text-gray-900 dark:text-white">{zone}</h3>
                    <p className="text-[11px] text-gray-500">
                      {occ} / {zoneNodes.length} occupied · {seats} total seats
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {zoneNodes.map((n) => (
                    <button
                      key={n.table.id}
                      type="button"
                      onClick={() => setSelectedNode(n)}
                      className={`group relative flex min-h-36 flex-col justify-between rounded-2xl border p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500 ${STATUS_CARD_STYLE[n.status]}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-bold">{n.table.name}</span>
                        <span
                          className={`inline-flex items-center gap-0.5 text-[11px] font-medium ${
                            n.status === 'Occupied' ? 'text-white/75' : 'text-gray-500'
                          }`}
                        >
                          <Users className="h-3 w-3" />
                          {n.table.seats}
                        </span>
                      </div>

                      <div className="mt-4">
                        <span className={`mb-2 inline-block text-[9px] font-semibold uppercase tracking-widest ${n.status === 'Occupied' ? 'text-white/60' : 'text-gray-400'}`}>{n.status}</span>
                        {n.status === 'Occupied' ? (
                          <>
                            <p className="text-xs font-semibold tabular-nums">
                              {formatMoney(n.checkTotal, true)}
                            </p>
                            <p className="mt-0.5 flex items-center justify-between text-[10px] text-white/70">
                              <span className="truncate">{n.server}</span>
                              {n.seatedMins !== null && (
                                <span className="inline-flex items-center gap-0.5">
                                  <Clock className="h-2.5 w-2.5" />
                                  {fmtMins(n.seatedMins)}
                                </span>
                              )}
                            </p>
                          </>
                        ) : n.booking ? (
                          <>
                            <p className="truncate text-xs font-semibold">{n.booking.guestName}</p>
                            <p className="mt-0.5 text-[10px] text-gray-500">
                              {n.booking.startTime} · {n.booking.partySize}p
                            </p>
                          </>
                        ) : (
                          <p className="text-[11px] text-gray-400">
                            {n.status === 'Inactive' ? 'Out of service' : 'Ready to seat'}
                          </p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            );
          })
        )}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-[11px] text-gray-500 dark:border-neutral-800 dark:bg-neutral-950">
        <span><strong className="font-semibold text-gray-900 dark:text-white">{filtered.length}</strong> of {nodes.length} tables · {selectedZone === 'all' ? 'All dining zones' : selectedZone}</span>
        <div className="flex items-center gap-3">
          {(activeFilters > 0 || search) && <button type="button" onClick={() => { setSearch(''); setSelectedZone('all'); setStatusFilter('all'); }} className="font-medium text-gray-900 underline underline-offset-4 dark:text-white">Reset view</button>}
          <span>Select a table to manage service</span>
        </div>
      </footer>

      {/* Floor Table Action Modal */}
      {selectedNode && (
        <Modal
          open
          onClose={() => setSelectedNode(null)}
          title={`${selectedNode.table.name} · ${selectedNode.table.area || 'Main Hall'}`}
          subtitle={`${selectedNode.table.seats} seats · ${selectedNode.status}`}
          maxWidth="480px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setSelectedNode(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  const tName = selectedNode.table.name;
                  setSelectedNode(null);
                  window.dispatchEvent(new CustomEvent('pos:launch-cashier', { detail: { tableNumber: tName } }));
                }}
              >
                Open Table in POS
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-xs">
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Status</span>
                <span className="font-semibold text-gray-900">{selectedNode.status}</span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Open Check</span>
                <span className="font-semibold tabular-nums text-gray-900">
                  {selectedNode.checkTotal > 0 ? formatMoney(selectedNode.checkTotal, true) : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2">
                <span className="text-gray-500">Server</span>
                <span className="font-medium text-gray-900">{selectedNode.server}</span>
              </div>
            </div>

            {selectedNode.status === 'Available' && waiting.length > 0 && (
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                  Seat From Walk-In Waitlist
                </p>
                <div className="mt-2 space-y-1.5">
                  {waiting
                    .filter((p) => p.partySize <= selectedNode.table.seats)
                    .slice(0, 4)
                    .map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-3 py-2 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-gray-900">{p.name}</p>
                          <p className="text-[10px] text-gray-500">
                            {p.partySize} guests · waiting {fmtMins(Math.max(0, Math.floor((Date.now() - p.queuedAt) / 60_000)))}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const res = seatParty(p.id, selectedNode.table.name);
                            if (res.ok) {
                              push(`Seated ${p.name} at ${selectedNode.table.name}`, 'success');
                              setSelectedNode(null);
                            } else {
                              push(res.error, 'error');
                            }
                          }}
                          className="rounded-md bg-black px-2.5 py-1 text-[11px] font-medium text-white hover:bg-neutral-800"
                        >
                          Seat Here
                        </button>
                      </div>
                    ))}
                  {waiting.filter((p) => p.partySize <= selectedNode.table.seats).length === 0 && (
                    <p className="text-xs text-gray-400">No queued parties fit {selectedNode.table.seats} seats.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
