'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { registerExportProvider } from '@/lib/csv-export';
import {
  Armchair,
  Users,
  Clock,
  UtensilsCrossed,
  CheckCircle2,
  MapPin,
  Search,
  Pencil,
  Trash2,
  MoreVertical,
  X,
  AlertTriangle,
  ChevronDown,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import {
  usePosTablesState,
  usePosHeldOrdersState,
  type PosTable,
  type PosHeldOrder,
} from '@/lib/pos-store';
import { formatCurrency } from '@/lib/calculations';

/*
 * TABLES / FLOOR PLAN SCREEN
 *
 * Structured like the admin Categories screen (KPI row → search + grid/list
 * toolbar → cards) and backed by the SAME shared floor-plan store the cashier's
 * dine-in "Choose table" dropdown reads (usePosTables). Creating, renaming,
 * re-seating or deactivating a table here updates the till on its next render.
 *
 * Occupancy is never stored on the table — it is DERIVED from the held-orders
 * store (a table is occupied when a held order is parked against its `name`), so
 * this screen and the cashier can never disagree about what is vacant.
 */

const uid = () => `TBL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/** Re-number a list into a clean 1..n `sortOrder` after any add / removal. */
const renumber = (list: PosTable[]): PosTable[] =>
  list.map((t, i) => ({ ...t, sortOrder: i + 1 }));

function heldMinutes(o: PosHeldOrder): number {
  const created = typeof o.heldAt === 'number' ? (o.heldAt as number) : o.createdAt;
  return Math.max(0, Math.floor((Date.now() - created) / 60000));
}

function ageLabel(mins: number): string {
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m ago` : `${h}h ago`;
}

type FormState = {
  id?: string;
  name: string;
  seats: number;
  area: string;
  isActive: boolean;
};

export default function Tables() {
  const [tables, setTables] = usePosTablesState();
  const [heldOrders, setHeldOrders] = usePosHeldOrdersState();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PosTable | null>(null);
  const [deleting, setDeleting] = useState<PosTable | null>(null);

  const [query, setQuery] = useState('');
  const [areaFilter, setAreaFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'occupied' | 'vacant'>('all');
  const [areaDropdownOpen, setAreaDropdownOpen] = useState(false);
  const [statusDropdownOpen, setStatusDropdownOpen] = useState(false);
  const areaFilterRef = useRef<HTMLDivElement | null>(null);
  const statusFilterRef = useRef<HTMLDivElement | null>(null);
  const [view] = useState<'grid' | 'list'>('list');

  // Close the detached filter dropdowns when clicking outside of them.
  useEffect(() => {
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (areaFilterRef.current && !areaFilterRef.current.contains(target)) {
        setAreaDropdownOpen(false);
      }
      if (statusFilterRef.current && !statusFilterRef.current.contains(target)) {
        setStatusDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Occupancy map keyed by table name, derived live from parked held orders.
  const orderByTable = useMemo(() => {
    const map = new Map<string, PosHeldOrder>();
    for (const o of heldOrders) {
      if (o.tableNumber) map.set(o.tableNumber as string, o);
    }
    return map;
  }, [heldOrders]);

  const ordered = useMemo(() => {
    const sorted = tables.slice().sort((a, b) => a.sortOrder - b.sortOrder);
    const q = query.trim().toLowerCase();
    return sorted.filter((t) => {
      if (q && !(t.name.toLowerCase().includes(q) || t.area.toLowerCase().includes(q))) {
        return false;
      }
      if (areaFilter !== 'all' && t.area !== areaFilter) return false;
      const occupied = orderByTable.has(t.name);
      if (statusFilter === 'active' && !t.isActive) return false;
      if (statusFilter === 'occupied' && !occupied) return false;
      if (statusFilter === 'vacant' && (occupied || !t.isActive)) return false;
      return true;
    });
  }, [tables, query, areaFilter, statusFilter, orderByTable]);

  // The banner's Export writes the rows the area / status / search filters leave
  // visible. "Occupied for" is whole MINUTES (the row prints mm:ss, which no
  // spreadsheet can sort) measured from the same `order.createdAt` the row uses,
  // and Ticket is the raw number the label formats with a hardcoded "Rs".
  useEffect(
    () =>
      registerExportProvider('tables', () => ({
        filename: 'tables',
        headers: ['Table', 'Area', 'Seats', 'Status', 'Occupied for (min)', 'Ticket'],
        rows: ordered.map((t) => {
          const order = orderByTable.get(t.name);
          const status = !t.isActive ? 'Inactive' : order ? 'Occupied' : 'Vacant';
          const minutes = order && order.createdAt ? Math.round((Date.now() - order.createdAt) / 60000) : '';
          return [
            t.name,
            t.area,
            t.seats,
            status,
            minutes,
            order ? (order.total ?? 0) : '',
          ];
        }),
      })),
    [ordered, orderByTable],
  );

  const stats = useMemo(() => {
    const total = tables.length;
    const active = tables.filter((t) => t.isActive).length;
    const seats = tables.reduce((s, t) => s + t.seats, 0);
    const occupied = tables.filter((t) => orderByTable.has(t.name)).length;
    return { total, active, seats, occupied, vacant: active - occupied };
  }, [tables, orderByTable]);

  const kpis = [
    { label: 'Tables', value: String(stats.total), delta: '', positive: true, hint: `${stats.seats} seats total`, icon: Armchair },
    { label: 'Active', value: String(stats.active), delta: '', positive: true, hint: 'Bookable at the till', icon: CheckCircle2 },
    { label: 'Occupied', value: String(stats.occupied), delta: '', positive: false, hint: 'In service now', icon: UtensilsCrossed },
    { label: 'Vacant', value: String(stats.vacant), delta: '', positive: true, hint: 'Ready to seat', icon: Users },
  ];

  /* --------------------------------- Actions ------------------------------- */

  const openNew = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (t: PosTable) => {
    setEditing(t);
    setFormOpen(true);
  };

  // The "Add Table" action lives in the admin panel header and fires a
  // `pos:new-table` event, mirroring how Categories opens its create form.
  useEffect(() => {
    const onNew = () => openNew();
    window.addEventListener('pos:new-table', onNew as EventListener);
    return () => window.removeEventListener('pos:new-table', onNew as EventListener);
  }, []);

  const toggleActive = (id: string) =>
    setTables((prev) =>
      prev.map((t) => {
        if (t.id !== id) return t;
        // A table that is occupied at the till (a held order is parked against it)
        // cannot be pulled off the floor — deactivating it would drop it from the
        // cashier's "Choose table" list while a live ticket still references it.
        // Reactivating an inactive table is always allowed.
        if (t.isActive && orderByTable.has(t.name)) return t;
        return { ...t, isActive: !t.isActive };
      }),
    );

  const saveForm = (form: FormState) => {
    if (form.id) {
      const nextName = form.name.trim();
      const prevName = tables.find((t) => t.id === form.id)?.name;
      const wasOccupied = prevName ? orderByTable.has(prevName) : false;
      // Occupancy is keyed by the table NAME across the shared store, so a rename
      // must cascade to any held order parked against the old name — otherwise the
      // cashier's live ticket would be orphaned and the table would read vacant.
      if (prevName && prevName !== nextName && wasOccupied) {
        setHeldOrders((prev) =>
          prev.map((o) =>
            o.tableNumber === prevName ? { ...o, tableNumber: nextName } : o,
          ),
        );
      }
      setTables((prev) =>
        prev.map((t) =>
          t.id === form.id
            ? {
                ...t,
                name: nextName,
                seats: form.seats,
                area: form.area.trim() || 'Main Hall',
                // An occupied table can never be saved as inactive — a live ticket
                // at the till still depends on it being bookable.
                isActive: wasOccupied ? true : form.isActive,
              }
            : t,
        ),
      );
    } else {
      setTables((prev) => [
        ...prev,
        {
          id: uid(),
          name: form.name.trim(),
          seats: form.seats,
          area: form.area.trim() || 'Main Hall',
          isActive: form.isActive,
          sortOrder: prev.length + 1,
        },
      ]);
    }
    setFormOpen(false);
  };

  const confirmDelete = () => {
    if (!deleting) return;
    setTables((prev) =>
      renumber(prev.filter((t) => t.id !== deleting.id).sort((a, b) => a.sortOrder - b.sortOrder)),
    );
    setDeleting(null);
  };

  // Existing areas power the form's datalist and drive the grouped grid view.
  const areas = useMemo(
    () => Array.from(new Set(tables.map((t) => t.area))),
    [tables],
  );

  /* ---------------------------------- View --------------------------------- */

return (
  <div className="flex flex-col flex-1 gap-5">
    <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
    {/* KPIs */}
    <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
      {kpis.map((c) => (
        <StatCard key={c.label} {...c} />
      ))}
    </div>

    {/* Toolbar */}
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tables or areas..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <div className="relative" ref={areaFilterRef}>
          <button
            type="button"
            onClick={() => {
              setAreaDropdownOpen((o) => !o);
              setStatusDropdownOpen(false);
            }}
            aria-label="Filter by area"
            aria-haspopup="listbox"
            aria-expanded={areaDropdownOpen}
            className="w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
          >
            {areaFilter === 'all' ? 'All areas' : areaFilter}
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          </button>
          {areaDropdownOpen && (
            <div className="scrollbar-hide absolute left-0 right-0 top-full z-50 mt-1 max-h-60 min-w-[9rem] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {[{ value: 'all', label: 'All areas' }, ...areas.map((a) => ({ value: a, label: a }))].map(
                (opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setAreaFilter(opt.value);
                      setAreaDropdownOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                      areaFilter === opt.value ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ),
              )}
            </div>
          )}
        </div>

        <div className="relative" ref={statusFilterRef}>
          <button
            type="button"
            onClick={() => {
              setStatusDropdownOpen((o) => !o);
              setAreaDropdownOpen(false);
            }}
            aria-label="Filter by status"
            aria-haspopup="listbox"
            aria-expanded={statusDropdownOpen}
            className="w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
          >
            {statusFilter === 'all'
              ? 'All statuses'
              : statusFilter.charAt(0).toUpperCase() + statusFilter.slice(1)}
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          </button>
          {statusDropdownOpen && (
            <div className="scrollbar-hide absolute left-0 right-0 top-full z-50 mt-1 max-h-60 min-w-[9rem] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {([
                { value: 'all', label: 'All statuses' },
                { value: 'active', label: 'Active' },
                { value: 'occupied', label: 'Occupied' },
                { value: 'vacant', label: 'Vacant' },
              ] as const).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(opt.value);
                    setStatusDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    statusFilter === opt.value ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      </div>

{ordered.length === 0 ? (
         <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white py-16 text-center flex-1">
           <Armchair className="h-8 w-8 text-gray-300" />
           <p className="text-sm font-semibold text-gray-900">No tables found</p>
           <p className="text-xs text-gray-400">
             {query ? 'Try a different search.' : 'Add your first table to build the floor plan.'}
           </p>
         </div>
) : view === 'grid' ? (
         <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 flex-1">
           {ordered.map((t) => (
             <TableGridCard
               key={t.id}
               table={t}
               order={orderByTable.get(t.name)}
               onEdit={() => openEdit(t)}
               onDelete={() => setDeleting(t)}
               onToggle={() => toggleActive(t.id)}
             />
           ))}
         </div>
       ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table className="w-full min-w-[760px] border-collapse text-[12px]">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-white/90 shadow-sm">
                  <th className="px-3 py-3 text-[12px] font-normal">Table</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Area</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Seats</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Status</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Occupied For</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Ticket</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Actions</th>
                </tr>
              </thead>
              <tbody>
                {ordered.map((t) => (
                  <TableListRow
                    key={t.id}
                    table={t}
                    order={orderByTable.get(t.name)}
                    onEdit={() => openEdit(t)}
                    onDelete={() => setDeleting(t)}
                    onToggle={() => toggleActive(t.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {formOpen && (
        <TableForm
          editing={editing}
          areas={areas}
          onCancel={() => setFormOpen(false)}
          onSave={saveForm}
        />
      )}

      {deleting && (
        <DeleteDialog
          table={deleting}
          occupied={orderByTable.has(deleting.name)}
          onCancel={() => setDeleting(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

/* ---------------------------------- Toggle -------------------------------- */

function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
  disabledHint,
  onDark = false,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
  disabledHint?: string;
  onDark?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      disabled={disabled}
      title={disabled ? disabledHint : undefined}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
        disabled ? 'cursor-not-allowed opacity-50' : ''
      } ${checked ? (onDark ? 'bg-white' : 'bg-black') : onDark ? 'bg-gray-400' : 'bg-gray-300'}`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full shadow transition-transform ${
          onDark ? 'bg-black' : 'bg-white'
        } ${checked ? 'translate-x-4' : 'translate-x-0.5'}`}
      />
    </button>
  );
}

/* --------------------------------- Status --------------------------------- */

function StatusBadge({ occupied, inactive }: { occupied: boolean; inactive: boolean }) {
  if (inactive) {
    return (
      <span className="inline-flex w-20 items-center justify-center rounded-sm bg-gray-100 px-2 py-1 text-[10px] font-bold uppercase text-gray-500">
        Inactive
      </span>
    );
  }
  return (
    <span
      className={`inline-flex w-20 items-center justify-center rounded-sm px-2 py-1 text-[10px] font-bold uppercase text-white ${
        occupied ? 'bg-red-600' : 'bg-emerald-600'
      }`}
    >
      {occupied ? 'Occupied' : 'Vacant'}
    </span>
  );
}

/* ------------------------------ Grid card --------------------------------- */

function TableGridCard({
  table,
  order,
  onEdit,
  onDelete,
  onToggle,
}: {
  table: PosTable;
  order?: PosHeldOrder;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const occupied = Boolean(order);
  const items = order?.orderItems?.length ?? 0;

  return (
    <div
      className={`group relative flex flex-col rounded-xl border bg-white p-4 shadow-sm transition-all hover:shadow-md ${
        !table.isActive ? 'border-gray-200 opacity-60' : occupied ? 'border-red-200' : 'border-emerald-200'
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-11 w-11 items-center justify-center rounded-lg text-sm font-bold text-white ${
              !table.isActive ? 'bg-gray-400' : occupied ? 'bg-red-600' : 'bg-gray-900'
            }`}
          >
            {(table.name.match(/\d+/)?.[0] ?? table.name.slice(0, 2)).padStart(2, '0')}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-gray-900">{table.name}</p>
            <p className="inline-flex items-center gap-1 text-[11px] text-gray-400">
              <Users className="h-3 w-3" />
              {table.seats} seats
            </p>
          </div>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            aria-label={`Options for ${table.name}`}
            onClick={() => setMenuOpen((v) => !v)}
            className="rounded-md p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" aria-hidden onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 z-20 mt-1 w-40 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100"
                >
                  <Pencil className="h-4 w-4" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 transition-colors hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Meta row */}
      <div className="mt-3 flex items-center justify-between">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-500">
          <MapPin className="h-3 w-3 text-gray-400" />
          {table.area}
        </span>
        <StatusBadge occupied={occupied} inactive={!table.isActive} />
      </div>

      {/* Body: occupied ticket or vacant footer */}
      {occupied && order ? (
        <div className="mt-3 flex flex-col gap-1.5 border-t border-gray-100 pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-gray-500">{order.invoiceLabel || 'Held ticket'}</span>
            <span className="inline-flex items-center gap-1 text-gray-400">
              <Clock className="h-3 w-3" />
              {ageLabel(heldMinutes(order))}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-500">
              {items} {items === 1 ? 'item' : 'items'}
            </span>
            <span className="text-sm font-bold text-gray-900 tabular-nums">{formatCurrency(order.total ?? 0)}</span>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex items-center justify-between border-t border-gray-100 pt-3">
          <span className="text-[11px] text-gray-400">
            {table.isActive ? 'Ready to seat' : 'Hidden from till'}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase text-gray-400">Active</span>
          <Toggle
            checked={table.isActive}
            onChange={onToggle}
            label={`Toggle ${table.name}`}
            disabled={occupied}
            disabledHint="Table is occupied — close the ticket before deactivating"
          />
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ List row ---------------------------------- */

/**
 * Live "how long has this table been occupied" readout, wearing the same `mm:ss`
 * timer the Live Orders board uses — which also means the same 1s tick, since
 * seconds rendered on a 30s heartbeat would sit frozen then jump.
 */
function OccupiedFor({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const diffSec = Math.max(0, Math.floor((now - since) / 1000));
  const label = `${Math.floor(diffSec / 60)}:${String(diffSec % 60).padStart(2, '0')}`;

  return (
    <span className="inline-flex items-center justify-center tabular-nums text-gray-700">
      {label}
    </span>
  );
}

function TableListRow({
  table,
  order,
  onEdit,
  onDelete,
  onToggle,
}: {
  table: PosTable;
  order?: PosHeldOrder;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: () => void;
}) {
  const occupied = Boolean(order);

  return (
    <tr className="group border-b border-gray-100 text-center transition-colors hover:bg-gray-50">
      <td className="px-3 py-3 text-[12px]">
        <div className="flex items-center justify-center gap-2.5">
          <span className="font-normal text-gray-900">{table.name}</span>
        </div>
      </td>
      <td className="px-3 py-3 text-center text-[12px] text-gray-600">{table.area}</td>
      <td className="px-3 py-3 text-center text-[12px] tabular-nums text-gray-700">{table.seats}</td>
      <td className="px-3 py-3 text-center text-[12px]">
        <StatusBadge occupied={occupied} inactive={!table.isActive} />
      </td>
      <td className="px-3 py-3 text-center text-[12px] tabular-nums text-gray-700">
        {occupied && order ? (
          <OccupiedFor since={order.createdAt} />
        ) : (
          <span className="text-gray-300">—</span>
        )}
      </td>
      <td className="px-3 py-3 text-center text-[12px] tabular-nums">
        {occupied && order ? (
          <span className="font-semibold text-gray-900">{formatCurrency(order.total ?? 0)}</span>
        ) : (
          <span className="text-gray-300">—</span>
        )}
      </td>
      <td className="px-3 py-3 text-[12px]">
        <div className="flex items-center justify-center gap-2">
          <Toggle
            checked={table.isActive}
            onChange={onToggle}
            label={`Toggle ${table.name}`}
            disabled={occupied}
            disabledHint="Table is occupied — close the ticket before deactivating"
          />
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${table.name}`}
            title="Edit"
            className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
          >
            <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Delete ${table.name}`}
            title="Delete"
            className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50"
          >
            <img
              src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png"
              alt=""
              aria-hidden="true"
              className="h-[15px] w-[15px]"
            />
          </button>
        </div>
      </td>
    </tr>
  );
}

/* --------------------------------- Form ----------------------------------- */

function TableForm({
  editing,
  areas,
  onCancel,
  onSave,
}: {
  editing: PosTable | null;
  areas: string[];
  onCancel: () => void;
  onSave: (form: FormState) => void;
}) {
  const [form, setForm] = useState<FormState>({
    id: editing?.id,
    name: editing?.name ?? '',
    seats: editing?.seats ?? 0,
    area: editing?.area ?? (areas[0] ?? 'Main Hall'),
    isActive: editing?.isActive ?? true,
  });

  const valid = form.name.trim().length > 0 && form.seats > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between bg-black px-5 py-4">
          <h2 className="text-base font-bold text-white">{editing ? 'Edit Table' : 'New Table'}</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="rounded-md p-1 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-col gap-4 px-5 py-5">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="tbl-name" className="text-xs font-semibold text-gray-700">
                Table name
              </label>
              <input
                id="tbl-name"
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Table name"
                className="rounded-lg border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none focus:border-gray-400"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="tbl-seats" className="text-xs font-semibold text-gray-700">
                Seats
              </label>
              <input
                id="tbl-seats"
                type="text"
                inputMode="numeric"
                value={form.seats ? String(form.seats).padStart(2, '0') : ''}
                onChange={(e) => setForm((f) => ({ ...f, seats: Number(e.target.value.replace(/\D/g, '')) || 0 }))}
                placeholder="Enter number of seats"
                className="rounded-lg border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none focus:border-gray-400"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="tbl-area" className="text-xs font-semibold text-gray-700">
                Area
              </label>
              <input
                id="tbl-area"
                type="text"
                list="tbl-areas"
                value={form.area}
                onChange={(e) => setForm((f) => ({ ...f, area: e.target.value }))}
                placeholder="Area"
                className="rounded-lg border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none focus:border-gray-400"
              />
            </div>
            <datalist id="tbl-areas">
              {areas.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-black bg-black px-3 py-2.5">
            <div>
              <p className="text-xs font-semibold text-white">Active</p>
              <p className="text-[11px] text-gray-300">Show this table in the cashier dropdown.</p>
            </div>
            <Toggle
              checked={form.isActive}
              onChange={() => setForm((f) => ({ ...f, isActive: !f.isActive }))}
              label="Toggle active"
              onDark
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-4">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid}
            onClick={() => valid && onSave(form)}
            className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {editing ? 'Save Changes' : 'Create Table'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Delete dialog ----------------------------- */

function DeleteDialog({
  table,
  occupied,
  onCancel,
  onConfirm,
}: {
  table: PosTable;
  occupied: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex flex-col items-center gap-3 px-6 py-6 text-center">
          <div className={`flex h-11 w-11 items-center justify-center rounded-full ${occupied ? 'bg-amber-50 text-amber-600' : 'bg-red-50 text-red-600'}`}>
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h2 className="text-base font-bold text-gray-900">
            {occupied ? 'Table is occupied' : `Delete ${table.name}?`}
          </h2>
          <p className="text-sm text-gray-500">
            {occupied ? (
              <>
                {table.name} has an active held order parked against it. Settle or move that ticket
                before removing the table.
              </>
            ) : (
              <>This removes {table.name} from the floor plan and the cashier dropdown. This cannot be undone.</>
            )}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-4">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100"
          >
            {occupied ? 'Close' : 'Cancel'}
          </button>
          {!occupied && (
            <button
              type="button"
              onClick={onConfirm}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
