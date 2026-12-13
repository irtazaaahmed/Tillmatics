'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Physical Stock Count.
//
// Staff/manager physically count on-hand stock and compare it with the system's
// expected stock. A count is a point-in-time snapshot: expected quantities are
// frozen when the count is created. Nothing touches stock until a manager
// APPROVES the count — approval books one STOCK_COUNT_VARIANCE transaction per
// non-zero line through the same batch + audit ledger every other movement
// uses (see lib/inventory-store.ts). The existing Stock Adjustment path is
// untouched. This screen only reads/writes the shared store.

import { useEffect, useMemo, useState } from 'react';
import { registerExportProvider } from '@/lib/csv-export';
import {
  ClipboardCheck,
  Plus,
  MapPin,
  Layers,
  ArrowDownRight,
  ArrowUpRight,
  Scale,
  ShieldCheck,
  Settings2,
  TrendingDown,
  TrendingUp,
  Check,
  X,
  Ban,
  Search,
  ChevronDown,
  Eye,
} from 'lucide-react';

import {
  useStockCounts,
  useStockCountSettings,
  useInventoryItems,
  useTransactions,
  createStockCount,
  saveStockCountLines,
  submitStockCount,
  approveStockCount,
  rejectStockCount,
  cancelStockCount,
  updateStockCountMeta,
  updateStockCountSettings,
  computeStockCountStats,
  lineVarianceQty,
  lineVarianceValue,
  isSignificantVariance,
  inventoryLocations,
  ALL_LOCATIONS,
  type StockCount,
  type StockCountLine,
  type StockCountStatus,
  type StockCountScope,
} from '@/lib/inventory-store';
import {
  Button,
  Card,
  SummaryCard,
  Badge,
  Input,
  Textarea,
  Select,
  Modal,
  EmptyPanel,
  Toggle,
  FieldLabel,
  useToast,
  money,
  moneyExact,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import ManagerPinDialog from '@/components/operations/manager-pin-dialog';

const SC_STATUS_OPTIONS: { key: string; label: string }[] = [
  { key: 'all', label: 'All Statuses' },
  { key: 'Draft', label: 'Draft' },
  { key: 'In Progress', label: 'In Progress' },
  { key: 'Submitted', label: 'Submitted' },
  { key: 'Approved', label: 'Approved' },
  { key: 'Rejected', label: 'Rejected' },
  { key: 'Cancelled', label: 'Cancelled' },
];

/* Shared column widths so the fixed header and scrollable body stay aligned,
   matching the Stock Levels screen. */
const SC_COL_WIDTHS = [180, 140, 120, 70, 120, 130, 110, 100];
const SC_TABLE_MIN_WIDTH = SC_COL_WIDTHS.reduce((a, b) => a + b, 0);
function StockCountColGroup() {
  return (
    <colgroup>
      {SC_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

/* --------------------------------- Helpers -------------------------------- */

const STATUS_BADGE: Record<StockCountStatus, string> = {
  Draft: 'bg-gray-100 text-gray-600',
  'In Progress': 'bg-blue-100 text-blue-700',
  Submitted: 'bg-amber-100 text-amber-700',
  Approved: 'bg-emerald-100 text-emerald-700',
  Rejected: 'bg-red-100 text-red-700',
  Cancelled: 'bg-gray-100 text-gray-400',
};

function variancePct(line: Pick<StockCountLine, 'countedQty' | 'expectedQty'>): number {
  const v = line.countedQty - line.expectedQty;
  if (line.expectedQty === 0) return v === 0 ? 0 : 100;
  return +((v / line.expectedQty) * 100).toFixed(1);
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: '2-digit' });
}

function signed(n: number): string {
  return `${n > 0 ? '+' : ''}${n}`;
}

/* -------------------------------- Component ------------------------------- */

export default function StockCountTab() {
  const counts = useStockCounts();
  const settings = useStockCountSettings();
  const { push } = useToast();

  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [locationOpen, setLocationOpen] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const onNew = () => setCreating(true);
    const onThresholds = () => setShowSettings(true);
    window.addEventListener('pos:new-count', onNew as EventListener);
    window.addEventListener('pos:count-thresholds', onThresholds as EventListener);
    return () => {
      window.removeEventListener('pos:new-count', onNew as EventListener);
      window.removeEventListener('pos:count-thresholds', onThresholds as EventListener);
    };
  }, []);

  const open = counts.find((c) => c.id === openId) ?? null;

  const locationOptions = useMemo(() => {
    const set = new Set<string>(inventoryLocations());
    for (const c of counts) if (c.locationId) set.add(c.locationId);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [counts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return counts.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (locationFilter !== 'all' && c.locationId !== locationFilter) return false;
      if (q) {
        const hay = [
          c.countNumber,
          c.locationId,
          c.assignedTo,
          c.createdBy,
          c.notes,
          ...c.lines.map((l) => l.itemName),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [counts, statusFilter, locationFilter, search]);

  const stats = useMemo(() => {
    const pending = filtered.filter((c) => c.status === 'Submitted').length;
    const inProgress = filtered.filter((c) => c.status === 'Draft' || c.status === 'In Progress').length;
    let pendingVariance = 0;
    for (const c of filtered) {
      if (c.status !== 'Submitted') continue;
      pendingVariance += computeStockCountStats(c, settings).totalVarianceValue;
    }
    const approved = filtered.filter((c) => c.status === 'Approved').length;
    return { pending, inProgress, approved, pendingVariance: +pendingVariance.toFixed(2) };
  }, [filtered, settings]);

  useEffect(
    () =>
      registerExportProvider('stock-count', () => ({
        filename: 'stock-counts',
        headers: ['Count No', 'Scope', 'Location', 'Status', 'Lines', 'Net Variance', 'Assigned To', 'Created'],
        rows: filtered.map((c) => {
          const cs = computeStockCountStats(c, settings);
          return [
            c.countNumber,
            c.scope,
            c.locationId,
            c.status,
            cs.lineCount,
            cs.totalVarianceValue,
            c.assignedTo,
            fmtDate(c.createdAt),
          ];
        }),
      })),
    [filtered, settings],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* SUMMARY */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Awaiting Approval" value={String(stats.pending)} delta="" positive={stats.pending === 0} hint="Submitted counts" icon={ShieldCheck} />
        <StatCard label="In Progress" value={String(stats.inProgress)} delta="" positive hint="Draft / counting" icon={ClipboardCheck} />
        <StatCard label="Approved" value={String(stats.approved)} delta="" positive hint="Posted to ledger" icon={Check} />
        <StatCard label="Pending Variance" value={money(stats.pendingVariance)} delta="" positive={stats.pendingVariance >= 0} hint="Net, submitted counts" icon={Scale} />
      </div>

      {/* Toolbar — search first, then Status & Location filter dropdowns */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search count no., item, SKU, location or staff..."
            aria-label="Search stock counts"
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
              {SC_STATUS_OPTIONS.find((o) => o.key === statusFilter)?.label ?? 'All Statuses'}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="z-[120] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg" align="start" side="bottom" sideOffset={4}>
            {SC_STATUS_OPTIONS.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => { setStatusFilter(o.key); setStatusOpen(false); }}
                className={`flex w-full items-center rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${statusFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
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
              {locationFilter === 'all' ? 'All Locations' : locationFilter}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg" align="end" side="bottom" sideOffset={4}>
            <button
              type="button"
              onClick={() => { setLocationFilter('all'); setLocationOpen(false); }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${locationFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
            >
              All Locations
            </button>
            {locationOptions.map((loc) => (
              <button
                key={loc}
                type="button"
                onClick={() => { setLocationFilter(loc); setLocationOpen(false); }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${locationFilter === loc ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
              >
                {loc}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>
        
      </div>

      {/* LIST */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg">
        <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
          {/* Fixed header — the vertical scrollbar below affects only the count rows */}
          <table data-erp-table="true" className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: SC_TABLE_MIN_WIDTH }}>
            <StockCountColGroup />
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[12px] font-normal text-white/90 shadow-sm">
                <th className="px-3 py-3 text-[11px] font-normal">Count</th>
                <th className="px-3 py-3 text-[11px] font-normal">Location</th>
                <th className="px-3 py-3 text-[11px] font-normal">Status</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Lines</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Net Variance</th>
                <th className="px-3 py-3 text-[11px] font-normal">Assigned</th>
                <th className="px-3 py-3 text-[11px] font-normal">Created</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Actions</th>
              </tr>
            </thead>
          </table>
          {/* Scrollable body — vertical scrollbar starts here, below the header */}
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ minWidth: SC_TABLE_MIN_WIDTH }}>
            <table data-erp-table="true" className={`w-full table-fixed border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`} style={{ minWidth: SC_TABLE_MIN_WIDTH }}>
              <StockCountColGroup />
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={SC_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title={counts.length === 0 ? 'No stock counts yet' : 'No counts match your filters'} />
                    </td>
                  </tr>
                )}
                {filtered.map((c) => {
                  const cs = computeStockCountStats(c, settings);
                  return (
                    <tr key={c.id} className="group text-[12px] text-gray-700 transition-colors hover:bg-gray-50">
                      <td className="px-3 py-3 font-normal">
                        <div className="font-mono font-medium text-gray-900">{c.countNumber}</div>
                        <div className="capitalize text-gray-400">
                          {c.scope} count{c.batchLevel ? ' · batch-level' : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-normal text-gray-700">
                        {c.locationId}
                      </td>
                      <td className="px-3 py-3 font-normal">
                        <span className={`inline-flex w-[86px] items-center justify-center rounded-sm px-2.5 py-1 text-[10.5px] font-medium ${STATUS_BADGE[c.status]}`}>
                          {c.status}
                        </span>
                        {cs.significantCount > 0 && (c.status === 'Submitted' || c.status === 'In Progress') && (
                          <span className="ml-1.5 font-semibold text-red-600" title="Significant variances present">
                            {cs.significantCount}!
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-normal tabular-nums text-gray-600">{cs.lineCount}</td>
                      <td
                        className={`px-3 py-3 text-right font-normal tabular-nums ${
                          cs.totalVarianceValue < 0
                            ? 'text-red-600'
                            : cs.totalVarianceValue > 0
                              ? 'text-emerald-600'
                              : 'text-gray-400'
                        }`}
                      >
                        {cs.totalVarianceValue === 0 ? '—' : `${cs.totalVarianceValue > 0 ? '+' : ''}${money(cs.totalVarianceValue)}`}
                      </td>
                      <td className="px-3 py-3 font-normal text-gray-700">{c.assignedTo}</td>
                      <td className="whitespace-nowrap px-3 py-3 font-normal tabular-nums text-gray-500">{fmtDate(c.createdAt)}</td>
                      <td className="px-3 py-3 text-right font-normal">
                        <span className="inline-flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() => setOpenId(c.id)}
                            title={`Open ${c.countNumber}`}
                            aria-label={`Open ${c.countNumber}`}
                            className="rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {creating && (
        <NewCountModal
          onClose={() => setCreating(false)}
          onCreated={(c) => {
            setCreating(false);
            setOpenId(c.id);
            push(`Created ${c.countNumber} with ${c.lines.length} line(s)`, 'success');
          }}
        />
      )}

      {open && <CountDetail count={open} onClose={() => setOpenId(null)} />}

      {showSettings && <ThresholdSettings onClose={() => setShowSettings(false)} />}
    </div>
  );
}

/* ------------------------------ Create wizard ----------------------------- */

function NewCountModal({ onClose, onCreated }: { onClose: () => void; onCreated: (c: StockCount) => void }) {
  const items = useInventoryItems();
  const { push } = useToast();
  const locations = useMemo(() => inventoryLocations(), []);
  const categories = useMemo(() => Array.from(new Set(items.map((i) => i.category))).sort(), [items]);

  const [locationId, setLocationId] = useState<string>(ALL_LOCATIONS);
  const [locationOpen, setLocationOpen] = useState(false);
  const [scope, setScope] = useState<StockCountScope>('full');
  const [pickedCategories, setPickedCategories] = useState<string[]>([]);
  const [pickedItems, setPickedItems] = useState<number[]>([]);
  const [batchLevel, setBatchLevel] = useState(false);
  const [assignedTo, setAssignedTo] = useState('');
  const [notes, setNotes] = useState('');

  // Items covered by the current scope + location (mirrors the store logic) so
  // we can preview how many lines the count will capture before creating it.
  const targetItems = useMemo(() => {
    let list = items.slice();
    if (locationId !== ALL_LOCATIONS) list = list.filter((i) => i.location === locationId);
    if (scope === 'category') {
      const set = new Set(pickedCategories);
      list = list.filter((i) => set.has(i.category));
    } else if (scope === 'items') {
      const set = new Set(pickedItems);
      list = list.filter((i) => set.has(i.id));
    }
    return list;
  }, [items, locationId, scope, pickedCategories, pickedItems]);

  const locationItems = useMemo(
    () => (locationId === ALL_LOCATIONS ? items : items.filter((i) => i.location === locationId)),
    [items, locationId],
  );

  const valid =
    targetItems.length > 0 &&
    (scope !== 'category' || pickedCategories.length > 0) &&
    (scope !== 'items' || pickedItems.length > 0);

  const submit = () => {
    if (!valid) {
      push('Select at least one item to count', 'error');
      return;
    }
    const c = createStockCount({
      locationId,
      scope,
      categories: pickedCategories,
      itemIds: pickedItems,
      batchLevel,
      assignedTo: assignedTo.trim() || undefined,
      notes: notes.trim() || undefined,
    });
    onCreated(c);
  };

  const toggleCat = (c: string) =>
    setPickedCategories((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  const toggleItem = (id: number) =>
    setPickedItems((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <Modal
      open
      onClose={onClose}
      title="New Stock Count"
      subtitle="Capture expected stock and assign a physical count"
      icon={<ClipboardCheck className="h-5 w-5" />}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!valid}>
            Create Count · {targetItems.length} item{targetItems.length === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Location */}
        <div>
          <FieldLabel>Location</FieldLabel>
          <Popover open={locationOpen} onOpenChange={setLocationOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="relative w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
              >
                {locationId}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[140] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="start"
              side="bottom"
              sideOffset={4}
            >
              {[ALL_LOCATIONS, ...locations].map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => {
                    setLocationId(l);
                    setLocationOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                    locationId === l ? 'font-semibold text-gray-900' : 'font-normal text-gray-700'
                  }`}
                >
                  {l}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </div>

        {/* Scope */}
        <div>
          <FieldLabel>Count Scope</FieldLabel>
          <div className="grid grid-cols-3 gap-2">
            {([
              { key: 'full', label: 'Full Count', hint: 'Every item' },
              { key: 'category', label: 'By Category', hint: 'Pick categories' },
              { key: 'items', label: 'Selected Items', hint: 'Pick items' },
            ] as { key: StockCountScope; label: string; hint: string }[]).map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => setScope(o.key)}
                className={`rounded-lg border px-3 py-2.5 text-left transition-all duration-150 ${
                  scope === o.key ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                }`}
              >
                <div className="text-[12px] font-normal">{o.label}</div>
                <div className={`text-[11px] ${scope === o.key ? 'text-gray-300' : 'text-gray-400'}`}>{o.hint}</div>
              </button>
            ))}
          </div>
        </div>

        {scope === 'category' && (
          <div>
            <FieldLabel>Categories</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => {
                const on = pickedCategories.includes(c);
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => toggleCat(c)}
                    className={`rounded-lg border px-3 py-1.5 text-[12px] font-normal transition-colors ${
                      on ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {scope === 'items' && (
          <div>
            <FieldLabel>Items {pickedItems.length > 0 ? `(${pickedItems.length} selected)` : ''}</FieldLabel>
            <div className="inv-no-scrollbar max-h-52 overflow-y-auto rounded-lg border border-gray-200">
              {locationItems.map((i) => {
                const on = pickedItems.includes(i.id);
                return (
                  <label
                    key={i.id}
                    className="flex cursor-pointer items-center justify-between gap-3 border-b border-gray-100 px-3 py-2 text-[12px] last:border-0 hover:bg-gray-50"
                  >
                    <span className="flex items-center gap-2">
                      <input type="checkbox" checked={on} onChange={() => toggleItem(i.id)} className="h-4 w-4 accent-black" />
                      <span className="font-normal text-gray-800">{i.name}</span>
                      <span className="text-[11px] text-gray-400">{i.category}</span>
                    </span>
                    <span className="tabular-nums text-[12px] text-gray-500">
                      {i.currentStock} {i.unit}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Batch-level */}
        <div className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2.5">
          <div>
            <div className="flex items-center gap-1.5 text-[12px] font-normal text-gray-800">
              <Layers className="h-4 w-4 text-gray-400" />
              Batch-level count
            </div>
            <div className="text-[11px] text-gray-400">Count each open lot separately instead of one line per item</div>
          </div>
          <Toggle checked={batchLevel} onChange={setBatchLevel} label="Batch-level count" />
        </div>

        {/* Meta */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>Assigned To</FieldLabel>
            <Input value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} placeholder="Staff member" />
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

/* ------------------------------- Detail view ------------------------------ */

type Draft = Record<string, { countedQty: string; reason: string; notes: string }>;

function lineKey(l: Pick<StockCountLine, 'itemId' | 'batchId'>): string {
  return `${l.itemId}:${l.batchId ?? 'x'}`;
}

function CountDetail({ count, onClose }: { count: StockCount; onClose: () => void }) {
  const settings = useStockCountSettings();
  const transactions = useTransactions();
  const { push } = useToast();

  const editable = count.status === 'Draft' || count.status === 'In Progress';
  const [tab, setTab] = useState<'lines' | 'report' | 'audit'>('lines');
  const [pin, setPin] = useState<null | 'approve' | 'reject'>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Local editing buffer for counted quantities / reasons.
  const [draft, setDraft] = useState<Draft>(() => {
    const d: Draft = {};
    for (const l of count.lines) {
      d[lineKey(l)] = { countedQty: String(l.countedQty), reason: l.reason, notes: l.notes };
    }
    return d;
  });

  // Effective (draft-aware) line values for live variance while editing.
  const effLines = useMemo(
    () =>
      count.lines.map((l) => {
        const d = draft[lineKey(l)];
        const countedQty = editable && d ? Number(d.countedQty === '' ? l.expectedQty : d.countedQty) : l.countedQty;
        return { ...l, countedQty: Number.isFinite(countedQty) ? countedQty : l.expectedQty, reason: d?.reason ?? l.reason };
      }),
    [count.lines, draft, editable],
  );

  const stats = useMemo(
    () => computeStockCountStats({ ...count, lines: effLines }, settings),
    [count, effLines, settings],
  );

  const auditRows = useMemo(
    () => transactions.filter((t) => t.type === 'STOCK_COUNT_VARIANCE' && t.referenceId === count.countNumber),
    [transactions, count.countNumber],
  );

  const persist = () => {
    saveStockCountLines(
      count.id,
      count.lines.map((l) => {
        const d = draft[lineKey(l)];
        return {
          itemId: l.itemId,
          batchId: l.batchId,
          countedQty: Number(d?.countedQty === '' || d?.countedQty == null ? l.expectedQty : d.countedQty),
          reason: d?.reason ?? l.reason,
          notes: d?.notes ?? l.notes,
        };
      }),
    );
  };

  const onSave = () => {
    persist();
    push('Counts saved', 'success');
  };

  const onSubmit = () => {
    persist();
    submitStockCount(count.id);
    push(`${count.countNumber} submitted for approval`, 'success');
    setTab('report');
  };

  const setDraftField = (key: string, field: 'countedQty' | 'reason' | 'notes', value: string) =>
    setDraft((prev) => ({ ...prev, [key]: { ...prev[key], [field]: value } }));

  const footer = (() => {
    if (editable) {
      return (
        <>
          <Button
            variant="secondary"
            onClick={() => {
              cancelStockCount(count.id);
              push('Count cancelled', 'info');
              onClose();
            }}
          >
            <Ban className="h-4 w-4" />
            Cancel Count
          </Button>
          <Button variant="secondary" onClick={onSave}>
            Save
          </Button>
          <Button onClick={onSubmit}>Submit for Approval</Button>
        </>
      );
    }
    if (count.status === 'Submitted') {
      return (
        <>
          <Button variant="danger" onClick={() => setPin('reject')}>
            <X className="h-4 w-4" />
            Reject
          </Button>
          <Button onClick={() => setPin('approve')}>
            <ShieldCheck className="h-4 w-4" />
            Approve &amp; Post
          </Button>
        </>
      );
    }
    return (
      <Button variant="secondary" onClick={onClose}>
        Close
      </Button>
    );
  })();

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={count.countNumber}
        subtitle={`${count.locationId} · ${count.scope} count${count.batchLevel ? ' · batch-level' : ''}`}
        icon={<ClipboardCheck className="h-5 w-5" />}
        bodyClassName="overflow-hidden flex flex-col p-0"
        footer={footer}
      >
        <div className="flex flex-col overflow-hidden">
          {/* Meta strip */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-gray-100 px-6 py-3 text-[13px]">
            <Meta label="Status" value={<Badge className={STATUS_BADGE[count.status]}>{count.status}</Badge>} />
            <Meta label="Created by" value={count.createdBy} />
            <Meta label="Assigned" value={count.assignedTo} />
            <Meta label="Created" value={fmtDate(count.createdAt)} />
            {count.completedAt && <Meta label="Submitted" value={fmtDate(count.completedAt)} />}
            {count.approvedBy && <Meta label="Approved by" value={`${count.approvedBy} · ${fmtDate(count.approvedAt)}`} />}
          </div>

          {/* Sub-tabs */}
          <div className="flex gap-1 border-b border-gray-100 px-6">
            {([
              { k: 'lines', label: 'Count Lines' },
              { k: 'report', label: 'Variance Report' },
              { k: 'audit', label: `Audit (${auditRows.length})` },
            ] as { k: typeof tab; label: string }[]).map((t) => (
              <button
                key={t.k}
                onClick={() => setTab(t.k)}
                className={`border-b-2 px-3 py-2.5 text-[13px] font-normal transition-colors ${
                  tab === t.k ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-400 hover:text-gray-600'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto px-6 py-4">
            {tab === 'lines' && (
              <LinesTable
                lines={effLines}
                editable={editable}
                settings={settings}
                draft={draft}
                onField={setDraftField}
                lineKeyOf={lineKey}
              />
            )}
            {tab === 'report' && <VarianceReport stats={stats} />}
            {tab === 'audit' && <AuditHistory rows={auditRows} />}
          </div>
        </div>
      </Modal>

      <ManagerPinDialog
        open={pin !== null}
        title={pin === 'approve' ? 'Approve Stock Count' : 'Reject Stock Count'}
        subtitle={
          pin === 'approve'
            ? `Posting ${stats.significantCount} significant variance(s) to the ledger`
            : 'Manager authorization required to reject'
        }
        onApprove={() => {
          if (pin === 'approve') {
            approveStockCount(count.id);
            push(`${count.countNumber} approved — variances posted to ledger`, 'success');
          } else {
            rejectStockCount(count.id, 'Manager', rejectReason.trim());
            push(`${count.countNumber} rejected`, 'info');
          }
          setPin(null);
          onClose();
        }}
        onCancel={() => setPin(null)}
      />

      {/* Reject reason capture is folded into the detail body when submitted. */}
      {pin === 'reject' && (
        <div className="fixed bottom-24 left-1/2 z-[70] -translate-x-1/2">
          <div className="w-80 rounded-xl border border-gray-200 bg-white p-3 shadow-lg">
            <FieldLabel>Reason for rejection</FieldLabel>
            <Textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Why is this count being rejected?" />
          </div>
        </div>
      )}
    </>
  );
}

function Meta({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="text-[13px] font-normal uppercase tracking-wide text-gray-400">{label}</span>
      <span className="font-normal text-gray-700">{value}</span>
    </span>
  );
}

/* ------------------------------- Lines table ------------------------------ */

function LinesTable({
  lines,
  editable,
  settings,
  draft,
  onField,
  lineKeyOf,
}: {
  lines: StockCountLine[];
  editable: boolean;
  settings: ReturnType<typeof useStockCountSettings>;
  draft: Draft;
  onField: (key: string, field: 'countedQty' | 'reason' | 'notes', value: string) => void;
  lineKeyOf: (l: Pick<StockCountLine, 'itemId' | 'batchId'>) => string;
}) {
  return (
    <div className="inv-no-scrollbar overflow-x-auto">
      <table data-erp-table="true" className="w-full min-w-[860px] border-collapse text-left">
        <thead>
          <tr className="bg-gray-900 text-[13px] text-gray-300">
            <th className="text-[11px] px-3 py-2.5 font-normal">Item</th>
            <th className="text-[11px] px-3 py-2.5 font-normal">Batch</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">Expected</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">Counted</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">Variance</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">Var %</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">Value</th>
            <th className="text-[11px] px-3 py-2.5 font-normal">Reason</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {lines.length === 0 && (
            <tr>
              <td colSpan={8} className="px-3 py-0 align-middle">
                <EmptyPanel row title="No lines in this count" />
              </td>
            </tr>
          )}
          {lines.map((l) => {
            const key = lineKeyOf(l);
            const vq = lineVarianceQty(l);
            const vv = lineVarianceValue(l);
            const pct = variancePct(l);
            const significant = isSignificantVariance(l, settings);
            return (
              <tr key={key} className={`text-[13px] ${significant ? 'bg-red-50/40' : ''}`}>
                <td className="text-[13px] font-normal px-3 py-2">
                  <div className="font-normal text-gray-900">{l.itemName}</div>
                  <div className="text-[13px] text-gray-400">{l.category}</div>
                </td>
                <td className="text-[13px] font-normal px-3 py-2">
                  {l.batchNo ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-1.5 py-0.5 font-mono text-[13px] text-gray-600">
                      <Layers className="h-3 w-3 text-gray-400" />
                      {l.batchNo}
                    </span>
                  ) : (
                    <span className="text-gray-300">—</span>
                  )}
                </td>
                <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-500">
                  {l.expectedQty} {l.unit}
                </td>
                <td className="text-[13px] font-normal px-3 py-2 text-right">
                  {editable ? (
                    <input
                      type="number"
                      step="any"
                      value={draft[key]?.countedQty ?? String(l.countedQty)}
                      onChange={(e) => onField(key, 'countedQty', e.target.value)}
                      className="w-24 rounded-lg border border-gray-200 px-2 py-1 text-right text-[13px] tabular-nums focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/5"
                      aria-label={`Counted quantity for ${l.itemName}`}
                    />
                  ) : (
                    <span className="tabular-nums text-gray-900">
                      {l.countedQty} {l.unit}
                    </span>
                  )}
                </td>
                <td
                  className={`text-[13px] font-normal px-3 py-2 text-right tabular-nums ${ vq < 0 ? 'text-red-600' : vq > 0 ? 'text-emerald-600' : 'text-gray-400' }`}
                >
                  {vq === 0 ? '—' : `${signed(vq)} ${l.unit}`}
                </td>
                <td className={`text-[13px] font-normal px-3 py-2 text-right tabular-nums ${vq < 0 ? 'text-red-500' : vq > 0 ? 'text-emerald-500' : 'text-gray-400'}`}>
                  {vq === 0 ? '—' : `${signed(pct)}%`}
                </td>
                <td
                  className={`text-[13px] font-normal px-3 py-2 text-right tabular-nums ${ vv < 0 ? 'text-red-600' : vv > 0 ? 'text-emerald-600' : 'text-gray-400' }`}
                >
                  {vv === 0 ? '—' : moneyExact(Math.abs(vv))}
                </td>
                <td className="text-[13px] font-normal px-3 py-2">
                  {editable ? (
                    <input
                      type="text"
                      value={draft[key]?.reason ?? l.reason}
                      onChange={(e) => onField(key, 'reason', e.target.value)}
                      placeholder={significant ? 'Reason required' : 'Optional'}
                      className={`w-40 rounded-lg border px-2 py-1 text-[13px] focus:outline-none focus:ring-2 focus:ring-gray-900/5 ${
                        significant && !(draft[key]?.reason ?? l.reason) ? 'border-red-300' : 'border-gray-200 focus:border-gray-400'
                      }`}
                      aria-label={`Variance reason for ${l.itemName}`}
                    />
                  ) : (
                    <span className="text-gray-600">{l.reason || '—'}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ----------------------------- Variance report ---------------------------- */

function VarianceReport({ stats }: { stats: ReturnType<typeof computeStockCountStats> }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard
          label="Net Variance"
          value={`${stats.totalVarianceValue > 0 ? '+' : ''}${money(stats.totalVarianceValue)}`}
          hint="counted − expected"
          danger={stats.totalVarianceValue < 0}
          icon={Scale}
        />
        <SummaryCard label="Shortage Value" value={money(stats.shortageValue)} hint={`${stats.shortageQty} units short`} danger icon={ArrowDownRight} />
        <SummaryCard label="Surplus Value" value={money(stats.surplusValue)} hint={`${stats.surplusQty} units over`} icon={ArrowUpRight} />
        <SummaryCard label="Significant" value={stats.significantCount} hint="lines over threshold" icon={ShieldCheck} />
      </div>

      <Card className="overflow-hidden">
        <div className="border-b border-gray-100 px-4 py-3 text-[13px] font-normal text-gray-900">Top Variance Items</div>
        <table data-erp-table="true" className="w-full border-collapse text-left">
          <thead>
            <tr className="text-[13px] text-gray-400">
              <th className="text-[11px] px-4 py-2 font-normal">Item</th>
              <th className="text-[11px] px-4 py-2 text-right font-normal">Variance</th>
              <th className="text-[11px] px-4 py-2 text-right font-normal">Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {stats.topVariances.length === 0 && (
              <tr>
                <td colSpan={3} className="px-3 py-0 align-middle">
                  <EmptyPanel row title="No variances" />
                </td>
              </tr>
            )}
            {stats.topVariances.map((l) => {
              const vq = lineVarianceQty(l);
              const vv = lineVarianceValue(l);
              return (
                <tr key={`${l.itemId}:${l.batchId ?? 'x'}`} className="text-[13px]">
                  <td className="text-[13px] font-normal px-4 py-2">
                    <span className="font-normal text-gray-900">{l.itemName}</span>
                    {l.batchNo && <span className="ml-2 font-mono text-[13px] text-gray-400">{l.batchNo}</span>}
                  </td>
                  <td className={`text-[13px] font-normal px-4 py-2 text-right tabular-nums ${vq < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                    <span className="inline-flex items-center gap-1">
                      {vq < 0 ? <TrendingDown className="h-3.5 w-3.5" /> : <TrendingUp className="h-3.5 w-3.5" />}
                      {signed(vq)} {l.unit}
                    </span>
                  </td>
                  <td className={`text-[13px] font-normal px-4 py-2 text-right tabular-nums ${vv < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                    {moneyExact(Math.abs(vv))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

/* ------------------------------ Audit history ----------------------------- */

function AuditHistory({ rows }: { rows: ReturnType<typeof useTransactions> }) {
  return (
    <div className="inv-no-scrollbar overflow-x-auto">
      <table data-erp-table="true" className="w-full min-w-[720px] border-collapse text-left">
        <thead>
          <tr className="bg-gray-900 text-[13px] text-gray-300">
            <th className="text-[11px] px-3 py-2.5 font-normal">Item</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">Qty</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">Before</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">After</th>
            <th className="text-[11px] px-3 py-2.5 text-right font-normal">Value</th>
            <th className="text-[11px] px-3 py-2.5 font-normal">User</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} className="px-3 py-0 align-middle">
                <EmptyPanel row title="No ledger entries yet" />
              </td>
            </tr>
          )}
          {rows.map((t) => (
            <tr key={t.id} className="text-[13px] text-gray-700">
              <td className="text-[13px] font-normal px-3 py-2 text-gray-900">{t.itemName}</td>
              <td className={`text-[13px] font-normal px-3 py-2 text-right tabular-nums ${t.quantity < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                {signed(t.quantity)} {t.unit}
              </td>
              <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-400">{t.previousBalance}</td>
              <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-700">{t.newBalance}</td>
              <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-900">{t.totalCost > 0 ? money(t.totalCost) : '—'}</td>
              <td className="text-[13px] font-normal px-3 py-2 text-gray-500">{t.userId}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* --------------------------- Threshold settings --------------------------- */

function ThresholdSettings({ onClose }: { onClose: () => void }) {
  const settings = useStockCountSettings();
  const { push } = useToast();
  const [value, setValue] = useState(String(settings.varianceValueThreshold));
  const [qty, setQty] = useState(String(settings.varianceQtyThreshold));

  const save = () => {
    updateStockCountSettings({
      varianceValueThreshold: Math.max(0, Number(value) || 0),
      varianceQtyThreshold: Math.max(0, Number(qty) || 0),
    });
    push('Variance thresholds updated', 'success');
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Variance Thresholds"
      subtitle="Flag significant variances for manager scrutiny"
      icon={<Settings2 className="h-5 w-5" />}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save}>Save Thresholds</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <FieldLabel>Variance Value Threshold (Rs)</FieldLabel>
          <Input type="number" min={0} value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        <div>
          <FieldLabel>Variance Quantity Threshold</FieldLabel>
          <Input type="number" min={0} step="any" value={qty} onChange={(e) => setQty(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
