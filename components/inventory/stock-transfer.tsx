'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Stock Transfer (Multi-Location) — rebuilt cleanly from scratch.
//
// Workflow: Draft -> Pending -> Approved -> In Transit -> Completed (or Cancelled).
// Completion posts one TRANSFER_OUT (source) and one TRANSFER_IN (destination)
// per line through the shared inventory store, preserving net-zero on-hand totals.

import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight,
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronDown,
  Minus,
  PackageCheck,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Truck,
  Warehouse } from 'lucide-react';
import {
  useStockTransfers,
  useInventoryLocations,
  useInventoryItems,
  createStockTransfer,
  submitStockTransfer,
  approveStockTransfer,
  dispatchStockTransfer,
  completeStockTransfer,
  cancelStockTransfer,
  saveLocation,
  setLocationActive,
  itemStockAtLocation,
  LOCATION_TYPES,
  type StockTransfer,
  type TransferStatus,
  type CreateTransferLineInput,
  type LocationType,
} from '@/lib/inventory-store';
import { registerExportProvider } from '@/lib/csv-export';
import {
  Button,
  Card,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Toggle,
  money,
  moneyExact,
  useToast,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import ManagerPinDialog from '@/components/operations/manager-pin-dialog';

/* --------------------------------- Helpers -------------------------------- */

const STATUS_OPTIONS: { key: string; label: string }[] = [
  { key: 'all', label: 'All Statuses' },
  { key: 'Draft', label: 'Draft' },
  { key: 'Pending', label: 'Pending' },
  { key: 'Approved', label: 'Approved' },
  { key: 'In Transit', label: 'In Transit' },
  { key: 'Completed', label: 'Completed' },
  { key: 'Cancelled', label: 'Cancelled' },
];

const STATUS_BADGE: Record<TransferStatus, string> = {
  Draft: 'bg-gray-100 text-gray-600',
  Pending: 'bg-amber-100 text-amber-700',
  Approved: 'bg-blue-100 text-blue-700',
  'In Transit': 'bg-violet-100 text-violet-700',
  Completed: 'bg-emerald-100 text-emerald-700',
  Cancelled: 'bg-gray-100 text-gray-400',
};

const TRF_COL_WIDTHS = [155, 250, 115, 75, 115, 140, 110, 80];
const TRF_TABLE_MIN_W = TRF_COL_WIDTHS.reduce((a, b) => a + b, 0);

function TransferColGroup() {
  return (
    <colgroup>
      {TRF_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: '2-digit' });
}

function transferQty(t: StockTransfer): number {
  return +t.lines.reduce((s, l) => s + l.qty, 0).toFixed(2);
}

function transferValue(t: StockTransfer): number {
  return +t.lines.reduce((s, l) => s + l.qty * l.unitCost, 0).toFixed(2);
}

/* ---------------------------------- Root ---------------------------------- */

export default function StockTransferTab() {
  const transfers = useStockTransfers();
  const locations = useInventoryLocations();
  const { push } = useToast();

  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [showLocations, setShowLocations] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [locationOpen, setLocationOpen] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const onNew = () => setCreating(true);
    const onLocs = () => setShowLocations(true);
    window.addEventListener('pos:new-transfer', onNew as EventListener);
    window.addEventListener('pos:transfer-locations', onLocs as EventListener);
    return () => {
      window.removeEventListener('pos:new-transfer', onNew as EventListener);
      window.removeEventListener('pos:transfer-locations', onLocs as EventListener);
    };
  }, []);

  const locName = useMemo(() => {
    const map = new Map(locations.map((l) => [l.id, l.name]));
    return (id: string) => map.get(id) ?? id;
  }, [locations]);

  const open = transfers.find((t) => t.id === openId) ?? null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transfers.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (
        locationFilter !== 'all' &&
        t.sourceLocationId !== locationFilter &&
        t.destinationLocationId !== locationFilter
      ) {
        return false;
      }
      if (q) {
        const hay = [
          t.transferNumber,
          locName(t.sourceLocationId),
          locName(t.destinationLocationId),
          t.requestedBy,
          t.reason,
          t.notes,
          ...t.lines.map((l) => l.itemName),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transfers, statusFilter, locationFilter, search, locName]);

  const stats = useMemo(() => {
    const pending = filtered.filter((t) => t.status === 'Pending').length;
    const inTransit = filtered.filter((t) => t.status === 'In Transit').length;
    const completed = filtered.filter((t) => t.status === 'Completed').length;
    const activeValue = filtered
      .filter((t) => t.status === 'Pending' || t.status === 'Approved' || t.status === 'In Transit')
      .reduce((s, t) => s + transferValue(t), 0);
    return { pending, inTransit, completed, activeValue: +activeValue.toFixed(2) };
  }, [filtered]);

  useEffect(
    () =>
      registerExportProvider('stock-transfer', () => ({
        filename: 'stock-transfers',
        headers: ['Transfer No', 'From', 'To', 'Status', 'Lines', 'Qty', 'Value', 'Requested By', 'Created'],
        rows: filtered.map((t) => [
          t.transferNumber,
          locName(t.sourceLocationId),
          locName(t.destinationLocationId),
          t.status,
          t.lines.length,
          transferQty(t),
          transferValue(t),
          t.requestedBy,
          fmtDate(t.createdAt),
        ]),
      })),
    [filtered, locName],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Pending Approval"
          value={String(stats.pending)}
          delta=""
          positive={stats.pending === 0}
          hint="Awaiting authorization"
          icon={ShieldCheck}
        />
        <StatCard
          label="In Transit"
          value={String(stats.inTransit)}
          delta=""
          positive
          hint="Dispatched between stores"
          icon={Truck}
        />
        <StatCard
          label="Completed"
          value={String(stats.completed)}
          delta=""
          positive
          hint="Posted to ledger"
          icon={PackageCheck}
        />
        <StatCard
          label="Active Value"
          value={money(stats.activeValue)}
          delta=""
          positive
          hint="Pending, approved & in transit"
          icon={ArrowLeftRight}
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
            placeholder="Search transfer no., item, location or staff..."
            aria-label="Search stock transfers"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by status"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {STATUS_OPTIONS.find((o) => o.key === statusFilter)?.label ?? 'All Statuses'}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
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
<Popover open={locationOpen} onOpenChange={setLocationOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by location"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {locationFilter === 'all' ? 'All Locations' : locName(locationFilter)}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="end"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setLocationFilter('all');
                setLocationOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                locationFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              All Locations
            </button>
            {locations.map((loc) => (
              <button
                key={loc.id}
                type="button"
                onClick={() => {
                  setLocationFilter(loc.id);
                  setLocationOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  locationFilter === loc.id ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {loc.name}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        
      </div>

      {/* Fixed-height ERP Table */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg">
        <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
          <table
            data-erp-table="true"
            className="w-full table-fixed border-collapse text-[12px]"
            style={{ minWidth: TRF_TABLE_MIN_W }}
          >
            <TransferColGroup />
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[12px] font-normal text-white/90 shadow-sm">
                <th className="px-3 py-3 text-[11px] font-normal">Transfer</th>
                <th className="px-3 py-3 text-[11px] font-normal">Route</th>
                <th className="px-3 py-3 text-[11px] font-normal">Status</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Lines</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Value</th>
                <th className="px-3 py-3 text-[11px] font-normal">Requested By</th>
                <th className="px-3 py-3 text-[11px] font-normal">Created</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Actions</th>
              </tr>
            </thead>
          </table>
          <div
            className="inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            style={{ minWidth: TRF_TABLE_MIN_W }}
          >
            <table
              data-erp-table="true"
              className={`w-full table-fixed border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
              style={{ minWidth: TRF_TABLE_MIN_W }}
            >
              <TransferColGroup />
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={TRF_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title={transfers.length === 0 ? 'No stock transfers yet' : 'No transfers match your filters'} />
                    </td>
                  </tr>
                )}
                {filtered.map((t) => (
                  <tr key={t.id} className="group text-[12px] text-gray-700 transition-colors hover:bg-gray-50">
                    <td className="px-3 py-3 font-normal">
                      <div className="font-mono font-medium text-gray-900">{t.transferNumber}</div>
                      {t.reason && (
                        <div className="truncate text-gray-400" title={t.reason}>
                          {t.reason}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-normal text-gray-800">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="truncate">{locName(t.sourceLocationId)}</span>
                        <ArrowRight className="h-3 w-3 shrink-0 text-gray-400" />
                        <span className="truncate font-medium text-gray-900">{locName(t.destinationLocationId)}</span>
                      </span>
                    </td>
                    <td className="px-3 py-3 font-normal">
                      <span
                        className={`inline-flex w-[86px] items-center justify-center rounded-sm px-2.5 py-1 text-[10.5px] font-medium ${STATUS_BADGE[t.status]}`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-normal tabular-nums text-gray-600">
                      {t.lines.length}
                    </td>
                    <td className="px-3 py-3 text-right font-normal tabular-nums text-gray-900">
                      {money(transferValue(t))}
                    </td>
                    <td className="truncate px-3 py-3 font-normal text-gray-700">{t.requestedBy}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-normal tabular-nums text-gray-500">
                      {fmtDate(t.createdAt)}
                    </td>
                    <td className="px-3 py-3 text-right font-normal">
                      <span className="inline-flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => setOpenId(t.id)}
                          title={`Open ${t.transferNumber}`}
                          aria-label={`Open ${t.transferNumber}`}
                          className="rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {creating && (
        <NewTransferModal
          onClose={() => setCreating(false)}
          onCreated={(t) => {
            setCreating(false);
            setOpenId(t.id);
            push(`Created ${t.transferNumber} (${t.lines.length} line${t.lines.length === 1 ? '' : 's'})`, 'success');
          }}
        />
      )}

      {open && <TransferDetailModal transfer={open} locName={locName} onClose={() => setOpenId(null)} />}

      {showLocations && <LocationsModal onClose={() => setShowLocations(false)} />}
    </div>
  );
}

/* ----------------------------- New Transfer Modal ------------------------- */

function NewTransferModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (t: StockTransfer) => void;
}) {
  const locations = useInventoryLocations().filter((l) => l.active);
  const items = useInventoryItems();
  const transfers = useStockTransfers();
  const { push } = useToast();

  const [sourceId, setSourceId] = useState<string>(locations[0]?.id ?? '');
  const [destId, setDestId] = useState<string>(locations[1]?.id ?? locations[0]?.id ?? '');
  const [sourceOpen, setSourceOpen] = useState(false);
  const [destOpen, setDestOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [lines, setLines] = useState<{ itemId: number; qty: number }[]>([]);

  const locName = (id: string) => locations.find((l) => l.id === id)?.name ?? 'Select location';

  const availableItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return items
      .map((it) => ({ item: it, available: sourceId ? itemStockAtLocation(it, sourceId, transfers) : 0 }))
      .filter(({ item, available }) => {
        if (available <= 0) return false;
        if (lines.some((l) => l.itemId === item.id)) return false;
        if (!q) return true;
        return item.name.toLowerCase().includes(q) || (item.sku || '').toLowerCase().includes(q);
      })
      .slice(0, 6);
  }, [items, sourceId, transfers, itemSearch, lines]);

  const handleSourceChange = (nextId: string) => {
    setSourceId(nextId);
    setSourceOpen(false);
    setLines([]);
    if (nextId === destId) {
      const alt = locations.find((l) => l.id !== nextId);
      if (alt) setDestId(alt.id);
    }
  };

  const addLine = (itemId: number) => {
    setLines((prev) => [...prev, { itemId, qty: 1 }]);
    setItemSearch('');
  };

  const setQty = (itemId: number, max: number, next: number) => {
    const clamped = Math.max(0, Math.min(max, +next.toFixed(2)));
    setLines((prev) => prev.map((l) => (l.itemId === itemId ? { ...l, qty: clamped } : l)));
  };

  const totalValue = lines.reduce((sum, l) => {
    const it = items.find((i) => i.id === l.itemId);
    return sum + (it ? l.qty * it.unitCost : 0);
  }, 0);

  const valid =
    !!sourceId &&
    !!destId &&
    sourceId !== destId &&
    lines.length > 0 &&
    lines.every((l) => l.qty > 0);

  const handleCreate = (andSubmit: boolean) => {
    if (!valid) return;
    const payload: CreateTransferLineInput[] = lines
      .filter((l) => l.qty > 0)
      .map((l) => ({ itemId: l.itemId, batchId: null, qty: l.qty }));
    const created = createStockTransfer({
      sourceLocationId: sourceId,
      destinationLocationId: destId,
      reason: reason.trim(),
      notes: notes.trim(),
      lines: payload,
    });
    if (!created) {
      push('Could not create transfer — verify source stock and locations.', 'error');
      return;
    }
    if (andSubmit) submitStockTransfer(created.id);
    onCreated(created);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="New Stock Transfer"
      subtitle="Move available inventory between storage locations"
      icon={<ArrowLeftRight className="h-5 w-5" />}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[12px] tabular-nums text-gray-500">
            {lines.length} item{lines.length === 1 ? '' : 's'} · <strong className="text-gray-900">{money(totalValue)}</strong>
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="secondary" onClick={() => handleCreate(false)} disabled={!valid}>
              Save Draft
            </Button>
            <Button onClick={() => handleCreate(true)} disabled={!valid}>
              Create &amp; Submit
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Route */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>From Location</FieldLabel>
            <Popover open={sourceOpen} onOpenChange={setSourceOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  {locName(sourceId)}
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[140] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {locations.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => handleSourceChange(l.id)}
                    className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                      sourceId === l.id ? 'font-semibold text-gray-900' : 'font-normal text-gray-700'
                    }`}
                  >
                    {l.name}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          <div>
            <FieldLabel>To Location</FieldLabel>
            <Popover open={destOpen} onOpenChange={setDestOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  {locName(destId)}
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[140] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {locations
                  .filter((l) => l.id !== sourceId)
                  .map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        setDestId(l.id);
                        setDestOpen(false);
                      }}
                      className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                        destId === l.id ? 'font-semibold text-gray-900' : 'font-normal text-gray-700'
                      }`}
                    >
                      {l.name}
                    </button>
                  ))}
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Item Picker */}
        <div>
          <FieldLabel>Add Items from {locName(sourceId)}</FieldLabel>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
              placeholder="Search available items at source location..."
              className="pl-9"
            />
            {itemSearch.trim() !== '' && availableItems.length > 0 && (
              <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg">
                {availableItems.map(({ item, available }) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => addLine(item.id)}
                    className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100"
                  >
                    <span className="truncate font-normal text-gray-900">
                      {item.name}
                      <span className="ml-1.5 font-mono text-[11px] text-gray-400">{item.sku}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-[11px] text-gray-500">
                      {available} {item.unit} avail
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Selected lines */}
        {lines.length > 0 && (
          <div className="inv-no-scrollbar max-h-48 overflow-y-auto rounded-lg border border-gray-200 divide-y divide-gray-100">
            {lines.map((l) => {
              const it = items.find((i) => i.id === l.itemId);
              if (!it) return null;
              const avail = itemStockAtLocation(it, sourceId, transfers);
              return (
                <div key={l.itemId} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-gray-900">{it.name}</div>
                    <div className="text-[11px] text-gray-400 tabular-nums">
                      Max {avail} {it.unit} · {money(it.unitCost)}/{it.unit}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="flex h-8 items-center overflow-hidden rounded-lg border border-gray-200 bg-white">
                      <button
                        type="button"
                        onClick={() => setQty(l.itemId, avail, l.qty - 1)}
                        className="flex h-full w-7 items-center justify-center border-r border-gray-200 text-gray-600 hover:bg-gray-50"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={avail}
                        step="any"
                        value={l.qty}
                        onChange={(e) => setQty(l.itemId, avail, Number(e.target.value) || 0)}
                        className="h-full w-14 bg-transparent text-center text-[12px] tabular-nums text-gray-900 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        onClick={() => setQty(l.itemId, avail, l.qty + 1)}
                        className="flex h-full w-7 items-center justify-center border-l border-gray-200 text-gray-600 hover:bg-gray-50"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((x) => x.itemId !== l.itemId))}
                      aria-label={`Remove ${it.name}`}
                      className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900"
                    >
                      <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Reason & Notes */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>Reason</FieldLabel>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Station restock" />
          </div>
          <div>
            <FieldLabel>Notes</FieldLabel>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------------------- Transfer Detail Modal ----------------------- */

function TransferDetailModal({
  transfer,
  locName,
  onClose,
}: {
  transfer: StockTransfer;
  locName: (id: string) => string;
  onClose: () => void;
}) {
  const { push } = useToast();
  const [pinApprove, setPinApprove] = useState(false);

  const canCancel = transfer.status !== 'Completed' && transfer.status !== 'Cancelled';

  const handleComplete = () => {
    const ok = completeStockTransfer(transfer.id);
    if (!ok) {
      push('Insufficient stock at source location to complete this transfer.', 'error');
      return;
    }
    push(`${transfer.transferNumber} completed & posted to ledger.`, 'success');
    onClose();
  };

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={transfer.transferNumber}
        subtitle={`${locName(transfer.sourceLocationId)} → ${locName(transfer.destinationLocationId)}`}
        icon={<ArrowLeftRight className="h-5 w-5" />}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div>
              {canCancel && (
                <Button
                  variant="danger"
                  onClick={() => {
                    cancelStockTransfer(transfer.id);
                    push(`${transfer.transferNumber} cancelled.`);
                    onClose();
                  }}
                >
                  <Ban className="h-3.5 w-3.5" />
                  Cancel Transfer
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
              {transfer.status === 'Draft' && (
                <Button
                  onClick={() => {
                    submitStockTransfer(transfer.id);
                    push(`${transfer.transferNumber} submitted for approval.`, 'success');
                  }}
                >
                  <Send className="h-3.5 w-3.5" />
                  Submit
                </Button>
              )}
              {transfer.status === 'Pending' && (
                <Button onClick={() => setPinApprove(true)}>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Approve
                </Button>
              )}
              {transfer.status === 'Approved' && (
                <Button
                  onClick={() => {
                    dispatchStockTransfer(transfer.id);
                    push(`${transfer.transferNumber} marked In Transit.`, 'success');
                  }}
                >
                  <Truck className="h-3.5 w-3.5" />
                  Dispatch
                </Button>
              )}
              {(transfer.status === 'In Transit' || transfer.status === 'Approved') && (
                <Button onClick={handleComplete}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Receive &amp; Complete
                </Button>
              )}
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {/* Route & Status Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50/70 px-3.5 py-2.5 text-[12px]">
            <div className="flex items-center gap-2">
              <span className="font-medium text-gray-700">{locName(transfer.sourceLocationId)}</span>
              <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
              <span className="font-semibold text-gray-900">{locName(transfer.destinationLocationId)}</span>
            </div>
            <span
              className={`inline-flex w-[86px] items-center justify-center rounded-sm px-2.5 py-1 text-[10.5px] font-medium ${STATUS_BADGE[transfer.status]}`}
            >
              {transfer.status}
            </span>
          </div>

          {/* Meta grid */}
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-gray-200 bg-white p-3 text-[12px] sm:grid-cols-4">
            <div>
              <FieldLabel>Requested By</FieldLabel>
              <p className="text-gray-900">{transfer.requestedBy}</p>
            </div>
            <div>
              <FieldLabel>Created</FieldLabel>
              <p className="tabular-nums text-gray-900">{fmtDate(transfer.createdAt)}</p>
            </div>
            <div>
              <FieldLabel>Approved By</FieldLabel>
              <p className="text-gray-900">{transfer.approvedBy ?? '—'}</p>
            </div>
            <div>
              <FieldLabel>Total Value</FieldLabel>
              <p className="font-semibold tabular-nums text-gray-900">{money(transferValue(transfer))}</p>
            </div>
          </div>

          {/* Line Items */}
          <div className="overflow-hidden rounded-lg border border-gray-200">
            <table data-erp-table="true" className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="bg-black text-left text-[11px] font-normal text-white">
                  <th className="px-3 py-2.5 font-normal">Item</th>
                  <th className="px-3 py-2.5 text-right font-normal">Qty</th>
                  <th className="px-3 py-2.5 text-right font-normal">Unit Cost</th>
                  <th className="px-3 py-2.5 text-right font-normal">Line Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {transfer.lines.map((l, idx) => (
                  <tr key={`${l.itemId}-${idx}`} className="text-[12px]">
                    <td className="px-3 py-2.5 text-gray-900">
                      {l.itemName}
                      {l.batchNo && <span className="ml-2 font-mono text-[11px] text-gray-400">{l.batchNo}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">
                      {l.qty} {l.unit}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-600">{moneyExact(l.unitCost)}</td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-gray-900">
                      {money(l.qty * l.unitCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {(transfer.reason || transfer.notes) && (
            <div className="rounded-lg border border-gray-200 bg-gray-50/50 p-3 text-[12px] text-gray-600">
              {transfer.reason && (
                <div>
                  <span className="font-medium text-gray-800">Reason:</span> {transfer.reason}
                </div>
              )}
              {transfer.notes && (
                <div className={transfer.reason ? 'mt-1' : ''}>
                  <span className="font-medium text-gray-800">Notes:</span> {transfer.notes}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      <ManagerPinDialog
        open={pinApprove}
        title="Approve Stock Transfer"
        subtitle={`Authorize ${transfer.transferNumber} (${locName(transfer.sourceLocationId)} → ${locName(transfer.destinationLocationId)})`}
        onApprove={() => {
          approveStockTransfer(transfer.id);
          setPinApprove(false);
          push(`${transfer.transferNumber} approved.`, 'success');
        }}
        onCancel={() => setPinApprove(false)}
      />
    </>
  );
}

/* ----------------------------- Locations Modal ---------------------------- */

function LocationsModal({ onClose }: { onClose: () => void }) {
  const locations = useInventoryLocations();
  const { push } = useToast();
  const [name, setName] = useState('');
  const [type, setType] = useState<LocationType>(LOCATION_TYPES[0]);
  const [typeOpen, setTypeOpen] = useState(false);

  const add = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const code = trimmed
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 4) || 'LOC';
    saveLocation({ name: trimmed, code, type, active: true, description: '' });
    push(`Saved location "${trimmed}"`, 'success');
    setName('');
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Storage Locations"
      subtitle="Manage warehouses, chillers, and prep stations"
      icon={<Warehouse className="h-5 w-5" />}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_150px_auto] sm:items-end">
          <div>
            <FieldLabel>Location Name</FieldLabel>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cold Room B" />
          </div>
          <div>
            <FieldLabel>Type</FieldLabel>
            <Popover open={typeOpen} onOpenChange={setTypeOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative w-full rounded-lg border border-gray-200 bg-white py-2 pl-3 pr-8 text-left text-[12px] font-normal text-gray-900 outline-none hover:border-gray-300"
                >
                  {type}
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[140] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {LOCATION_TYPES.map((lt) => (
                  <button
                    key={lt}
                    type="button"
                    onClick={() => {
                      setType(lt);
                      setTypeOpen(false);
                    }}
                    className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-1.5 text-left text-[12px] hover:bg-gray-100 ${
                      type === lt ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {lt}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>
          <Button onClick={add} disabled={!name.trim()}>
            <Plus className="h-3.5 w-3.5" />
            Add
          </Button>
        </div>

        <div className="inv-no-scrollbar max-h-64 overflow-y-auto rounded-lg border border-gray-200 divide-y divide-gray-100">
          {locations.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-[12px]">
              <div>
                <div className="font-medium text-gray-900">
                  {l.name}{' '}
                  <span className="ml-1 font-mono text-[11px] text-gray-400">{l.code}</span>
                </div>
                <div className="text-[11px] text-gray-400">{l.type}</div>
              </div>
              <Toggle
                checked={l.active}
                onChange={(v) => setLocationActive(l.id, v)}
                label={`Toggle ${l.name}`}
              />
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
