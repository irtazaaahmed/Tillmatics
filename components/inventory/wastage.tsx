'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Inventory ▸ Wastage — rebuilt cleanly from scratch.
//
// Tracks inventory spoilage, damage, spillage, overproduction, and staff comps
// with FIFO batch drawdown, supplier credit claims, expiring-soon watchlist,
// and cost breakdown reporting.

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ChartColumn,
  ChevronDown,
  ClipboardList,
  Layers,
  Search,
  Trash2,
  Utensils,
} from 'lucide-react';
import { registerExportProvider } from '@/lib/csv-export';
import { actorName } from '@/lib/session-store';
import { StatCard } from '@/components/reports/report-ui';
import { WasteVariancePanel } from '@/components/shared/decision-panels';
import { DateField } from '@/components/ui/date-field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  NumberStepper,
  Textarea,
  money,
  moneyExact,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  COMP_REASON,
  WASTAGE_REASONS,
  computeSupplierBalance,
  daysUntil,
  deleteWastage,
  logWastage,
  orderBatchesFifo,
  previewWastageDraw,
  useBatches,
  useExpenses,
  useInventoryItems,
  useSupplierPayments,
  useSuppliers,
  useWastage,
  type InventoryItem,
  type ItemBatch,
  type WastageLog,
  type WastageReason,
} from '@/lib/inventory-store';

/* --------------------------------- Helpers -------------------------------- */

type View = 'log' | 'expiring' | 'report';

const VIEWS: { key: View; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'log', label: 'Wastage Log', icon: ClipboardList },
  { key: 'expiring', label: 'Expiring Soon', icon: CalendarClock },
  { key: 'report', label: 'Report', icon: ChartColumn },
];

const REASON_TONE: Record<string, string> = {
  Expired: 'bg-red-100 text-red-700',
  Damaged: 'bg-orange-100 text-orange-700',
  Spillage: 'bg-amber-100 text-amber-700',
  Overproduction: 'bg-blue-100 text-blue-700',
  'Theft/Loss': 'bg-purple-100 text-purple-700',
  'Staff Meal/Comp': 'bg-cyan-100 text-cyan-700',
  Other: 'bg-gray-100 text-gray-700',
};

const LOG_COL_WIDTHS = [205, 105, 120, 92, 110, 120, 118, 165, 68];
const LOG_TABLE_MIN_W = LOG_COL_WIDTHS.reduce((a, b) => a + b, 0);

const EXP_COL_WIDTHS = [220, 130, 110, 108, 92, 110, 115, 105];
const EXP_TABLE_MIN_W = EXP_COL_WIDTHS.reduce((a, b) => a + b, 0);

function LogColGroup() {
  return (
    <colgroup>
      {LOG_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

function ExpColGroup() {
  return (
    <colgroup>
      {EXP_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

function shiftDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (!y || !m || !d) return iso;
  return `${String(d).padStart(2, '0')} ${months[m - 1]} ${y}`;
}

function expiryUrgency(days: number): { label: string; tone: string; dayTone: string } {
  if (days < 0) return { label: 'Expired', tone: 'bg-red-100 text-red-700', dayTone: 'font-semibold text-red-600' };
  if (days <= 2) return { label: '0–2 Days', tone: 'bg-red-100 text-red-700', dayTone: 'font-semibold text-red-600' };
  if (days <= 7) return { label: '3–7 Days', tone: 'bg-amber-100 text-amber-700', dayTone: 'font-semibold text-amber-700' };
  return { label: '8–14 Days', tone: 'bg-gray-100 text-gray-700', dayTone: 'text-gray-700' };
}

interface Prefill {
  itemId: number;
  batchId?: number;
  reason?: WastageReason;
}

/* ---------------------------------- Root ---------------------------------- */

export default function Wastage({
  hideLogButton = false,
  fillHeight = false,
}: {
  hideLogButton?: boolean;
  fillHeight?: boolean;
} = {}) {
  void hideLogButton;
  const logs = useWastage();
  const batches = useBatches();
  const items = useInventoryItems();

  const [view, setView] = useState<View>('log');
  const [modal, setModal] = useState<Prefill | 'new' | null>(null);
  const [showVariance, setShowVariance] = useState(false);

  useEffect(() => {
    const onLog = () => setModal('new');
    const onVariance = () => setShowVariance(true);
    window.addEventListener('pos:log-wastage', onLog as EventListener);
    window.addEventListener('pos:wastage-variance', onVariance as EventListener);
    return () => {
      window.removeEventListener('pos:log-wastage', onLog as EventListener);
      window.removeEventListener('pos:wastage-variance', onVariance as EventListener);
    };
  }, []);

  const stats = useMemo(() => {
    const wastageCost = logs.filter((w) => !w.comped).reduce((s, w) => s + w.costImpact, 0);
    const compCost = logs.filter((w) => w.comped).reduce((s, w) => s + w.costImpact, 0);
    const expiringSoon = batches.filter(
      (b) => b.qtyRemaining > 0 && b.expiryDate && daysUntil(b.expiryDate) <= 7,
    ).length;
    return {
      wastageCost: +wastageCost.toFixed(2),
      compCost: +compCost.toFixed(2),
      expiringSoon,
      incidents: logs.length,
    };
  }, [logs, batches]);

  return (
    <div className={`flex flex-col gap-5 ${fillHeight ? 'h-full min-h-0' : 'h-full min-h-0'}`}>
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Wastage Cost"
          value={money(stats.wastageCost)}
          delta=""
          positive={stats.wastageCost === 0}
          hint="Excludes staff meals / comps"
          icon={Trash2}
        />
        <StatCard
          label="Staff Meal / Comp"
          value={money(stats.compCost)}
          delta=""
          positive
          hint="Tracked separately"
          icon={Utensils}
        />
        <StatCard
          label="Incidents"
          value={String(stats.incidents)}
          delta=""
          positive
          hint="Entries logged"
          icon={AlertTriangle}
        />
        <StatCard
          label="Expiring ≤7 Days"
          value={String(stats.expiringSoon)}
          delta=""
          positive={stats.expiringSoon === 0}
          hint="Open batches at risk"
          icon={CalendarClock}
        />
      </div>

      {/* View Switcher */}
      <div className="flex shrink-0 items-center gap-1.5">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setView(v.key)}
            aria-pressed={view === v.key}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
              view === v.key
                ? 'border-black bg-black text-white shadow-sm'
                : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-100 hover:text-gray-900'
            }`}
          >
            <v.icon className="h-3.5 w-3.5" />
            {v.label}
          </button>
        ))}
      </div>

      {/* Active View */}
      {view === 'log' ? (
        <LogView logs={logs} batches={batches} />
      ) : view === 'expiring' ? (
        <ExpiringView batches={batches} items={items} onLog={setModal} />
      ) : (
        <ReportView logs={logs} />
      )}

      {/* Log Wastage Modal */}
      {modal && (
        <WastageModal
          prefill={modal === 'new' ? undefined : modal}
          onClose={() => setModal(null)}
        />
      )}

      {/* Variance & Audit Modal */}
      {showVariance && (
        <Modal
          open
          onClose={() => setShowVariance(false)}
          title="Theoretical vs Actual Variance"
          subtitle="Compares recipe consumption against stock count adjustments and logged wastage"
          maxWidth="max-w-4xl"
          footer={
            <Button variant="secondary" onClick={() => setShowVariance(false)}>
              Close
            </Button>
          }
        >
          <WasteVariancePanel />
        </Modal>
      )}
    </div>
  );
}

/* ================================ Log View ================================ */

function LogView({ logs, batches }: { logs: WastageLog[]; batches: ItemBatch[] }) {
  const { push } = useToast();
  const [search, setSearch] = useState('');
  const [reasonFilter, setReasonFilter] = useState('All');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((w) => {
      if (reasonFilter !== 'All' && w.reason !== reasonFilter) return false;
      if (from && w.date < from) return false;
      if (to && w.date > to) return false;
      if (!q) return true;
      return [w.itemName, w.category, w.reason, w.reportedBy, w.notes].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
  }, [logs, reasonFilter, from, to, search]);

  useEffect(
    () =>
      registerExportProvider('wastage', () => ({
        filename: 'wastage',
        headers: ['Item', 'Category', 'Date', 'Batch', 'Qty', 'Unit', 'Cost Impact', 'Reason', 'Reported By', 'Note', 'Comped'],
        rows: filtered.map((w) => {
          const batch = w.consumed.length
            ? w.consumed.map((c) => `#${c.batchId}`).join(' ')
            : batches
                .filter((b) => b.itemId === w.itemId)
                .map((b) => b.batchNo)
                .join(', ');
          return [
            w.itemName,
            w.category,
            w.date,
            batch,
            w.qtyWasted,
            w.unit,
            w.costImpact,
            w.reason,
            w.reportedBy,
            w.notes,
            w.comped ? 'Yes' : 'No',
          ];
        }),
      })),
    [filtered, batches],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {/* Search & Filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search item, category, staff or note..."
            aria-label="Search wastage log"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={reasonOpen} onOpenChange={setReasonOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by reason"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {reasonFilter === 'All' ? 'All Reasons' : reasonFilter}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            {['All', ...WASTAGE_REASONS].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setReasonFilter(r);
                  setReasonOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  reasonFilter === r ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {r === 'All' ? 'All Reasons' : r}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<div className="flex items-center gap-1.5">
          <DateField value={from} onChange={setFrom} placeholder="Start date" ariaLabel="Start date" className="h-[38px] w-40 border-gray-300 text-[13px]" />
          <span className="text-xs text-gray-400">to</span>
          <DateField value={to} onChange={setTo} placeholder="End date" ariaLabel="End date" className="h-[38px] w-40 border-gray-300 text-[13px]" />
        </div>
</SubtabFilters>

        
      </div>

      {/* Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: LOG_TABLE_MIN_W }}
          >
            <LogColGroup />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Item</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Date</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Batch</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Qty</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Cost Impact</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Reason</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Reported By</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Note</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={LOG_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No wastage entries found" />
                  </td>
                </tr>
              ) : (
                filtered.map((w) => {
                  const batchText = w.consumed.length
                    ? w.consumed.map((c) => `#${c.batchId}`).join(', ')
                    : batches
                        .filter((b) => b.itemId === w.itemId)
                        .slice(0, 2)
                        .map((b) => b.batchNo)
                        .join(', ') || '—';

                  return (
                    <tr key={w.id} className="text-center transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2 text-left align-middle">
                        <p className="truncate font-semibold text-gray-900" title={w.itemName}>
                          {w.itemName}
                        </p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">{w.category}</p>
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums text-gray-600">{fmtDate(w.date)}</td>
                      <td className="px-3 py-2 align-middle">
                        <span className="block truncate font-mono text-[11px] text-gray-600" title={batchText}>
                          {batchText}
                        </span>
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums whitespace-nowrap text-gray-900">
                        {w.qtyWasted}
                        <span className="ml-1 text-[11px] text-gray-400">{w.unit}</span>
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums font-medium text-gray-900">
                        {money(w.costImpact)}
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <span
                          className={`inline-flex w-[100px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${
                            REASON_TONE[w.reason] ?? 'bg-gray-100 text-gray-700'
                          }`}
                        >
                          {w.reason === 'Staff Meal/Comp'
                            ? 'Staff Meal'
                            : w.reason === 'Overproduction'
                              ? 'Overprod.'
                              : w.reason}
                        </span>
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <span className="block truncate text-gray-700">{w.reportedBy}</span>
                      </td>
                      <td className="px-3 py-2 text-left align-middle">
                        <span className="block truncate text-gray-500" title={w.notes || undefined}>
                          {w.notes || '—'}
                        </span>
                      </td>
                      <td className="px-2 py-2 align-middle">
                        <div className="flex items-center justify-center">
                          <button
                            type="button"
                            onClick={() => {
                              deleteWastage(w.id);
                              push('Wastage entry deleted', 'error');
                            }}
                            title="Delete wastage entry"
                            aria-label="Delete wastage entry"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-900 transition-colors hover:bg-red-50"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                          </button>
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
    </div>
  );
}

/* ============================= Expiring View ============================== */

function ExpiringView({
  batches,
  items,
  onLog,
}: {
  batches: ItemBatch[];
  items: InventoryItem[];
  onLog: (p: Prefill) => void;
}) {
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const rows = useMemo(
    () =>
      orderBatchesFifo(
        batches.filter((b) => b.qtyRemaining > 0 && b.expiryDate && daysUntil(b.expiryDate) <= 14),
      ),
    [batches],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
      <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
        <table
          data-erp-table="true"
          className={`w-full border-collapse text-[12px]${rows.length === 0 ? ' h-full' : ''}`}
          style={{ tableLayout: 'fixed', minWidth: EXP_TABLE_MIN_W }}
        >
          <ExpColGroup />
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
              <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Item</th>
              <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Batch</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Expiry</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Urgency</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Days Left</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Qty Remaining</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">At-Risk Value</th>
              <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={EXP_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                  <EmptyPanel row title="Nothing expiring in the next 14 days" />
                </td>
              </tr>
            ) : (
              rows.map((b) => {
                const item = itemById.get(b.itemId);
                const d = daysUntil(b.expiryDate as string);
                const urg = expiryUrgency(d);
                return (
                  <tr key={b.id} className="text-center transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2 text-left align-middle">
                      <p className="truncate font-semibold text-gray-900">{item?.name ?? `Item #${b.itemId}`}</p>
                      <p className="truncate text-[11px] leading-tight text-gray-400">
                        {item ? `${item.sku} · ${item.category}` : 'Catalog item removed'}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-left align-middle font-mono text-[12px] text-gray-700">
                      {b.batchNo}
                    </td>
                    <td className="px-3 py-2 align-middle tabular-nums text-gray-700">
                      {fmtDate(b.expiryDate)}
                    </td>
                    <td className="px-3 py-2 align-middle">
                      <span
                        className={`inline-flex w-[86px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${urg.tone}`}
                      >
                        {urg.label}
                      </span>
                    </td>
                    <td className={`px-3 py-2 align-middle tabular-nums ${urg.dayTone}`}>
                      {d < 0 ? `${Math.abs(d)}d ago` : `${d}d`}
                    </td>
                    <td className="px-3 py-2 align-middle tabular-nums whitespace-nowrap text-gray-900">
                      {b.qtyRemaining}
                      <span className="ml-1 text-[11px] text-gray-400">{item?.unit ?? ''}</span>
                    </td>
                    <td className="px-3 py-2 align-middle tabular-nums font-medium text-gray-900">
                      {money(b.qtyRemaining * b.unitCost)}
                    </td>
                    <td className="px-2 py-2 align-middle">
                      <button
                        type="button"
                        onClick={() =>
                          onLog({
                            itemId: b.itemId,
                            batchId: b.id,
                            reason: d < 0 ? 'Expired' : undefined,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-800 transition-colors hover:border-black hover:bg-black hover:text-white"
                      >
                        <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        Waste
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* =============================== Report View ============================== */

function ReportView({ logs }: { logs: WastageLog[] }) {
  const [from, setFrom] = useState(() => shiftDate(-30));
  const [to, setTo] = useState(() => shiftDate(0));

  const inRange = useMemo(
    () => logs.filter((w) => (!from || w.date >= from) && (!to || w.date <= to)),
    [logs, from, to],
  );

  const report = useMemo(() => {
    const wastage = inRange.filter((w) => !w.comped);
    const comps = inRange.filter((w) => w.comped);
    const wastageTotal = wastage.reduce((s, w) => s + w.costImpact, 0);
    const compTotal = comps.reduce((s, w) => s + w.costImpact, 0);

    const byReason = new Map<string, number>();
    wastage.forEach((w) => byReason.set(w.reason, (byReason.get(w.reason) ?? 0) + w.costImpact));
    const byItem = new Map<string, number>();
    wastage.forEach((w) => byItem.set(w.itemName, (byItem.get(w.itemName) ?? 0) + w.costImpact));

    const sortDesc = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
    return { wastageTotal, compTotal, byReason: sortDesc(byReason), byItem: sortDesc(byItem) };
  }, [inRange]);

  const reasonMax = Math.max(1, ...report.byReason.map(([, v]) => v));
  const itemMax = Math.max(1, ...report.byItem.map(([, v]) => v));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto inv-no-scrollbar">
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Date Range</span>
        <div className="flex items-center gap-1.5">
          <DateField value={from} onChange={setFrom} placeholder="From" ariaLabel="Report from" className="h-[38px] w-40 border-gray-300 text-[13px]" />
          <span className="text-xs text-gray-400">to</span>
          <DateField value={to} onChange={setTo} placeholder="To" ariaLabel="Report to" className="h-[38px] w-40 border-gray-300 text-[13px]" />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-4 text-[13px]">
          <span className="text-gray-500">
            Wastage: <span className="font-semibold tabular-nums text-red-600">{moneyExact(report.wastageTotal)}</span>
          </span>
          <span className="text-gray-500">
            Staff Meal / Comp: <span className="font-semibold tabular-nums text-gray-900">{moneyExact(report.compTotal)}</span>
          </span>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        <BreakdownCard
          title="Wastage Cost by Reason"
          subtitle="Excludes Staff Meal / Comp entries"
          icon={Layers}
          rows={report.byReason}
          max={reasonMax}
          total={report.wastageTotal}
        />
        <BreakdownCard
          title="Wastage Cost by Item"
          subtitle="Highest cost-impact items in selected range"
          icon={AlertTriangle}
          rows={report.byItem}
          max={itemMax}
          total={report.wastageTotal}
        />
      </div>
    </div>
  );
}

function BreakdownCard({
  title,
  subtitle,
  icon: Icon,
  rows,
  max,
  total,
}: {
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  rows: [string, number][];
  max: number;
  total: number;
}) {
  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-200 px-4 py-3">
        <h3 className="text-[14px] font-medium text-gray-900">{title}</h3>
        <p className="text-[11px] font-light text-gray-500">{subtitle}</p>
      </div>
      {rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-10">
          <EmptyPanel icon={Icon} title="No wastage in this range" />
        </div>
      ) : (
        <div className="inv-no-scrollbar flex-1 space-y-3 overflow-y-auto p-4">
          {rows.map(([label, value]) => {
            const pct = total > 0 ? Math.round((value / total) * 100) : 0;
            return (
              <div key={label} className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="truncate font-medium text-gray-900">{label}</span>
                  <span className="shrink-0 tabular-nums text-gray-900">
                    {money(value)} <span className="text-[11px] text-gray-400">({pct}%)</span>
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                  <div
                    className="h-full rounded-full bg-black transition-all"
                    style={{ width: `${Math.max(2, Math.round((value / max) * 100))}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* =============================== Log Modal ================================ */

function WastageModal({ prefill, onClose }: { prefill?: Prefill; onClose: () => void }) {
  const items = useInventoryItems();
  const batches = useBatches();
  const suppliers = useSuppliers();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  const { push } = useToast();

  const [itemId, setItemId] = useState<number>(prefill?.itemId ?? items[0]?.id ?? 0);
  const [itemOpen, setItemOpen] = useState(false);
  const [batchId, setBatchId] = useState<number>(prefill?.batchId ?? 0);
  const [batchOpen, setBatchOpen] = useState(false);
  const [qty, setQty] = useState<number>(1);
  const [reason, setReason] = useState<WastageReason>(prefill?.reason ?? 'Expired');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reportedBy, setReportedBy] = useState(actorName());
  const [notes, setNotes] = useState('');
  const [claimFromSupplier, setClaimFromSupplier] = useState(false);
  const [clientRef] = useState(() => `wst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const item = items.find((i) => i.id === itemId);
  const openBatches = useMemo(
    () => orderBatchesFifo(batches.filter((b) => b.itemId === itemId && b.qtyRemaining > 0)),
    [batches, itemId],
  );
  const available = Math.max(
    openBatches.reduce((s, b) => s + b.qtyRemaining, 0),
    item?.currentStock ?? 0,
  );
  const preview = previewWastageDraw(itemId, qty, batchId || undefined);
  const overStock = preview.shortBy > 0;
  const comped = reason === COMP_REASON;

  const claimSupplier = item?.preferredSupplierId
    ? suppliers.find((s) => s.id === item.preferredSupplierId)
    : undefined;
  const claimEligible = !comped && (reason === 'Damaged' || reason === 'Expired') && !!claimSupplier;
  const claimCap = claimSupplier
    ? computeSupplierBalance(suppliers, expenses, payments, claimSupplier.id).outstanding
    : 0;
  const willClaim = claimEligible && claimFromSupplier;
  const claimAmount = willClaim ? Math.min(preview.costImpact, claimCap) : 0;

  const batchLabel = (b: ItemBatch) =>
    `${b.batchNo} · exp ${b.expiryDate ?? '—'} · ${b.qtyRemaining} ${item?.unit ?? ''} @ ${moneyExact(b.unitCost)}`;

  const handleSave = () => {
    logWastage({
      itemId,
      batchId: batchId || undefined,
      qtyWasted: qty,
      reason,
      reportedBy: reportedBy.trim() || actorName(),
      notes: notes.trim(),
      claimSupplierId: willClaim ? claimSupplier!.id : undefined,
      clientRef,
    });
    push(
      willClaim && claimAmount > 0
        ? `Wastage logged — ${moneyExact(claimAmount)} claimed from ${claimSupplier!.name}`
        : comped
          ? `Comp recorded — ${item?.name}`
          : `Wastage logged — ${item?.name}`,
      'success',
    );
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Log Wastage / Expiry"
      subtitle="Deducts stock via FIFO and records cost impact"
      maxWidth="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={!item || qty <= 0 || available <= 0 || overStock}>
            Save Entry
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* Stock Item */}
          <div>
            <FieldLabel>Stock Item</FieldLabel>
            <Popover open={itemOpen} onOpenChange={setItemOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Select stock item"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span className="truncate">
                    {item ? `${item.name} (${item.currentStock} ${item.unit})` : 'Select item'}
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[160] max-h-60 w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {items.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => {
                      setItemId(i.id);
                      setBatchId(0);
                      setItemOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      itemId === i.id ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    <span className="truncate">{i.name}</span>
                    <span className="shrink-0 tabular-nums text-gray-400">
                      {i.currentStock} {i.unit}
                    </span>
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          {/* Qty Wasted */}
          <div>
            <FieldLabel>
              Qty Wasted {item ? `(max ${+available.toFixed(2)} ${item.unit})` : ''}
            </FieldLabel>
            <NumberStepper value={qty} onChange={setQty} min={0} max={available} step={0.5} />
            {overStock && (
              <p className="mt-1 text-[11px] font-medium text-red-600">Cannot exceed available stock.</p>
            )}
            {available <= 0 && (
              <p className="mt-1 text-[11px] font-medium text-red-600">No open stock for this item.</p>
            )}
          </div>
        </div>

        {/* Batch Selector (when multiple batches exist) */}
        {openBatches.length > 1 && (
          <div>
            <FieldLabel>Batch</FieldLabel>
            <Popover open={batchOpen} onOpenChange={setBatchOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Select batch"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span className="truncate">
                    {batchId === 0
                      ? 'Auto — FIFO (oldest first)'
                      : batchLabel(openBatches.find((b) => b.id === batchId) ?? openBatches[0])}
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
                    setBatchId(0);
                    setBatchOpen(false);
                  }}
                  className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                    batchId === 0 ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  Auto — FIFO (oldest first)
                </button>
                {openBatches.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setBatchId(b.id);
                      setBatchOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      batchId === b.id ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {batchLabel(b)}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* Reason */}
          <div>
            <FieldLabel>Reason</FieldLabel>
            <Popover open={reasonOpen} onOpenChange={setReasonOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Select reason"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span>{reason}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[160] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {WASTAGE_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      setReason(r);
                      setReasonOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      reason === r ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          {/* Reported By */}
          <div>
            <FieldLabel>Reported By</FieldLabel>
            <Input value={reportedBy} onChange={(e) => setReportedBy(e.target.value)} />
          </div>
        </div>

        {/* Cost Preview Strip */}
        <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-[12px]">
          <span className="text-gray-600">
            {comped ? 'Estimated Comp Value (excluded from wastage)' : 'Estimated FIFO Cost Impact'}
          </span>
          <span className="font-semibold tabular-nums text-gray-900">
            {moneyExact(preview.costImpact)}
          </span>
        </div>

        {/* Supplier Claim Option */}
        {claimEligible && (
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <input
              type="checkbox"
              checked={claimFromSupplier}
              onChange={(e) => setClaimFromSupplier(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-black"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-[12px] font-semibold text-amber-900">
                Claim cost back from {claimSupplier!.name}
              </span>
              <span className="text-[11px] text-amber-800">
                {claimCap <= 0
                  ? 'Nothing currently owed to this supplier — no credit can be applied.'
                  : willClaim
                    ? `Credits ${moneyExact(claimAmount)} against payable${claimAmount < preview.costImpact ? ` (capped at ${moneyExact(claimCap)} owed)` : ''}.`
                    : `Reduces supplier payable by the wastage cost (up to ${moneyExact(claimCap)} owed).`}
              </span>
            </span>
          </label>
        )}

        {/* Notes */}
        <div>
          <FieldLabel>Notes</FieldLabel>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional context (e.g. chiller door left open, dropped tray)..."
            rows={2}
          />
        </div>
      </div>
    </Modal>
  );
}
