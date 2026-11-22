'use client';

import { useEffect, useMemo, useState } from 'react';
import { registerExportProvider } from '@/lib/csv-export';
import { LiveEmptyState } from '@/components/operations/live-orders';
import {
  Trash2,
  Search,
  CalendarClock,
  AlertTriangle,
  ClipboardList,
  ChartColumn,
  Layers,
  ChevronDown,
  CalendarDays,
  Package,
} from 'lucide-react';
import {
  useWastage,
  useInventoryItems,
  useBatches,
  useSuppliers,
  logWastage,
  deleteWastage,
  previewWastageDraw,
  orderBatchesFifo,
  daysUntil,
  WASTAGE_REASONS,
  COMP_REASON,
  type WastageLog,
  type WastageReason,
  type ItemBatch,
  type InventoryItem,
} from '@/lib/inventory-store';
import { actorName } from '@/lib/session-store';
import {
  Badge,
  Button,
  Card,
  EmptyPanel,
  FieldLabel,
  Input,
  MiniBar,
  Modal,
  NumberStepper,
  Select,
  Textarea,
  WASTAGE_BADGE,
  CATEGORY_BADGE,
  money,
  moneyExact,
  useToast,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

type View = 'log' | 'expiring' | 'report';

const VIEWS: { key: View; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'log', label: 'Wastage Log', icon: ClipboardList },
  { key: 'expiring', label: 'Expiring Soon', icon: CalendarClock },
  { key: 'report', label: 'Report', icon: ChartColumn },
];

/* -------------------------------- helpers --------------------------------- */

/** Shared column widths so the fixed header and scrollable body stay aligned. */
function WastageCols() {
  const widths = ['18%', '10%', '9%', '8%', '12%', '13%', '12%', '10%', '8%'];
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
function shift(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return iso(d);
}

/** Parse a yyyy-mm-dd string into a local-time Date (no timezone drift). */
function isoToDate(value: string): Date | undefined {
  if (!value) return undefined;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

/** Format a local Date back to a yyyy-mm-dd string. */
function dateToISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Format a yyyy-mm-dd string as "12 Aug 2025" with an abbreviated month. */
function fmtDate(iso: string): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (!y || !m || !d) return iso;
  return `${d} ${months[m - 1]} ${y}`;
}

/** Calendar-backed date field exchanging plain yyyy-mm-dd strings — mirrors the Add Stock Item form. */
function DateField({
  value,
  onChange,
  placeholder = 'Pick a date',
  ariaLabel,
}: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = isoToDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={`flex h-10 w-44 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-black/10 ${selected ? 'text-gray-900' : 'text-gray-400'}`}
        >
          <span className="tabular-nums">
            {selected ? selected.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : placeholder}
          </span>
          <CalendarDays className="h-4 w-4 shrink-0 text-gray-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="z-[120] w-auto overflow-hidden rounded-3xl border-black bg-black p-0 shadow-2xl" align="start" alignOffset={-66} side="bottom">
        <Calendar
          mode="single"
          className="rounded-3xl border !border-black !bg-black p-4 pr-[calc(1rem+10px)] pl-[calc(1rem+10px)] text-white [--cell-size:--spacing(7)] [&_.rdp-caption_label]:font-semibold [&_.rdp-caption_label]:text-white [&_.rdp-day_button]:text-white [&_.rdp-day_button:hover]:!bg-white/10 [&_.rdp-weekday]:text-white/40 [&_thead]:hidden [&_.rdp-weekdays]:!hidden [&_.rdp-month]:gap-2 [&_.rdp-month_grid]:-mt-2 [&_button]:text-white [&_[data-selected-single=true]]:!bg-white [&_[data-selected-single=true]]:!text-black [&_[data-today=true]]:!bg-white/10 [&_[data-today=true]]:!text-white"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => {
            onChange(date ? dateToISO(date) : '');
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Prefill payload used to open the log modal targeting a specific batch. */
interface Prefill {
  itemId: number;
  batchId?: number;
  reason?: WastageReason;
}

/* ================================== root ================================== */

export default function Wastage({ hideLogButton = false, fillHeight = false }: { hideLogButton?: boolean; fillHeight?: boolean } = {}) {
  const logs = useWastage();
  const batches = useBatches();
  const items = useInventoryItems();
  const [view, setView] = useState<View>('log');
  const [modal, setModal] = useState<Prefill | 'new' | null>(null);

  // Allow an external toolbar (e.g. the admin panel top bar) to open the
  // "Log Wastage" modal via a custom event, keeping a single source of truth.
  useEffect(() => {
    const onLog = () => setModal('new');
    window.addEventListener('pos:log-wastage', onLog as EventListener);
    return () => window.removeEventListener('pos:log-wastage', onLog as EventListener);
  }, []);

  const stats = useMemo(() => {
    const wastageCost = logs.filter((w) => !w.comped).reduce((s, w) => s + w.costImpact, 0);
    const compCost = logs.filter((w) => w.comped).reduce((s, w) => s + w.costImpact, 0);
    const expiringSoon = batches.filter(
      (b) => b.qtyRemaining > 0 && b.expiryDate && daysUntil(b.expiryDate) <= 7,
    ).length;
    return { wastageCost, compCost, expiringSoon, incidents: logs.length };
  }, [logs, batches]);

  return (
    <div className={`flex flex-col gap-5 ${fillHeight ? 'h-full min-h-0' : ''}`}>
      <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Wastage Cost" value={money(stats.wastageCost)} delta="" positive={false} hint="Excludes staff meals / comps" />
        <StatCard label="Staff Meal / Comp" value={money(stats.compCost)} delta="" positive hint="Tracked separately" />
        <StatCard label="Incidents" value={String(stats.incidents)} delta="" positive hint="Entries logged" />
        <StatCard label="Expiring ≤ 7 days" value={String(stats.expiringSoon)} delta="" positive={stats.expiringSoon === 0} hint="Open batches at risk" />
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setView(v.key)}
            aria-pressed={view === v.key}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] transition-colors ${
              view === v.key
                ? 'border-black bg-black text-white shadow-sm'
                : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-100 hover:text-gray-900'
            }`}
          >
            <v.icon className="h-3.5 w-3.5" />
            {v.label}
          </button>
        ))}
      </div>

      {view === 'log' ? (
        <LogView logs={logs} fillHeight={fillHeight} />
      ) : view === 'expiring' ? (
        <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto">
          <ExpiringView batches={batches} items={items} onLog={setModal} />
        </div>
      ) : (
        <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto">
          <ReportView logs={logs} />
        </div>
      )}

      {modal && (
        <WastageModal
          prefill={modal === 'new' ? undefined : modal}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

/* ================================ log view ================================ */

/** Solid-fill variant of the reason badge colors, used only in the Log table. */
const WASTAGE_BADGE_SOLID: Record<string, string> = {
  Expired: 'bg-red-600 text-white',
  Damaged: 'bg-orange-600 text-white',
  Spillage: 'bg-amber-600 text-white',
  Overproduction: 'bg-blue-600 text-white',
  'Theft/Loss': 'bg-purple-600 text-white',
  'Staff Meal/Comp': 'bg-cyan-600 text-white',
  Other: 'bg-gray-600 text-white',
};

function LogView({ logs, fillHeight = false }: { logs: WastageLog[]; fillHeight?: boolean }) {
  const toast = useToast();
  const batches = useBatches();
  const [reason, setReason] = useState('All');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter(
      (w) =>
        (reason === 'All' || w.reason === reason) &&
        (!from || w.date >= from) &&
        (!to || w.date <= to) &&
        (!q || w.itemName.toLowerCase().includes(q)),
    );
  }, [logs, reason, from, to, query]);

  // The banner's Export writes the rows the Start date / End date panel leaves
  // visible. Money is the raw number and the screen's `—` placeholders become
  // empty cells, so the file stays summable and filterable.
  useEffect(
    () =>
      registerExportProvider('wastage', () => ({
        filename: 'wastage',
        headers: ['Item', 'Category', 'Date', 'Batch', 'Qty', 'Unit', 'Cost Impact', 'Reason', 'Reported By', 'Note', 'Comped'],
        rows: filtered.map((w) => {
          const batch = w.consumed.length
            ? w.consumed.map((c) => `#${c.batchId}`).join(' ')
            : batches.filter((b) => b.itemId === w.itemId).map((b) => b.batchNo).join(', ');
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, batches],
  );

  const totals = useMemo(() => {
    const wastage = filtered.filter((w) => !w.comped).reduce((s, w) => s + w.costImpact, 0);
    const comp = filtered.filter((w) => w.comped).reduce((s, w) => s + w.costImpact, 0);
    return { wastage, comp };
  }, [filtered]);

  return (
    <div className={`flex flex-col gap-3 ${fillHeight ? 'min-h-0 flex-1' : ''}`}>
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search item..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <Popover open={reasonOpen} onOpenChange={setReasonOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by reason"
              className="relative w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
            >
              {reason === 'All' ? 'All Reasons' : reason}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="z-[120] w-44 overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg" align="start" side="bottom" sideOffset={4}>
            {['All', ...WASTAGE_REASONS].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setReason(r);
                  setReasonOpen(false);
                }}
                className={`flex w-full items-center rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${reason === r ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
              >
                {r === 'All' ? 'All Reasons' : r}
              </button>
            ))}
          </PopoverContent>
        </Popover>
        <div className="flex items-center gap-1.5">
          <DateField value={from} onChange={setFrom} placeholder="Start date" ariaLabel="Start date" />
          <span className="text-xs text-gray-400">to</span>
          <DateField value={to} onChange={setTo} placeholder="End date" ariaLabel="End date" />
        </div>
      </div>

      <Card className={`overflow-hidden ${fillHeight ? 'flex min-h-0 flex-1 flex-col' : ''}`}>
        <div className={`inv-no-scrollbar overflow-x-auto ${fillHeight ? 'flex min-h-0 flex-1 flex-col overflow-y-hidden' : ''}`}>
          {/* Fixed header — the vertical scrollbar below affects only the rows */}
          <table className="w-full min-w-[680px] table-fixed border-collapse text-[12px]">
            <WastageCols />
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                {['Item', 'Date', 'Batch', 'Qty', 'Cost Impact', 'Reason', 'Reported By', 'Note', 'Action'].map((h) => (
                  <th key={h} className="text-[12px] whitespace-nowrap px-3 py-3 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
          </table>
          {/* Scrollable body — vertical scrollbar starts here, below the header */}
          <div className={`inv-no-scrollbar min-w-[680px] overflow-x-hidden overflow-y-auto ${fillHeight ? 'min-h-0 flex-1' : 'h-[480px]'}`}>
            <table className={`w-full min-w-[680px] table-fixed border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}>
              <WastageCols />
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-0 align-middle">
                      <LiveEmptyState filtered={false} title="No wastage found" body="Wastage logged with Log Wastage appears here." glyph={<img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="w-6 h-6 brightness-0" />} />
                    </td>
                  </tr>
                )}
                {filtered.map((w) => (
                  <tr key={w.id} className="group border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50">
                    <td className="text-[12px] font-normal px-3 py-3">
                      <div className="flex items-center gap-3 pl-4">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${CATEGORY_BADGE}`}>
                          <Package className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 text-left">
                          <div className="truncate font-normal text-gray-900">{w.itemName}</div>
                          <div className="truncate text-[12px] text-gray-400">{w.category}</div>
                        </div>
                      </div>
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-500">{fmtDate(w.date)}</td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-500">
                      {(() => {
                        if (w.consumed.length) return w.consumed.map((c) => `#${c.batchId}`).join(', ')
                        // Seed / legacy rows carry no FIFO breakdown — fall back to the
                        // item's known batch numbers so the column still shows a batch.
                        const itemBatches = batches.filter((b) => b.itemId === w.itemId)
                        return itemBatches.length ? itemBatches.map((b) => b.batchNo).join(', ') : '—'
                      })()}
                    </td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center tabular-nums text-gray-900">{w.qtyWasted} <span className="font-normal text-gray-400">{w.unit}</span></td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center tabular-nums text-gray-900">{money(w.costImpact)}</td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center"><Badge className={`w-28 justify-center py-1 text-[12px] ${WASTAGE_BADGE_SOLID[w.reason]}`}>{w.reason === 'Staff Meal/Comp' ? 'Staff Meal' : w.reason === 'Overproduction' ? 'Overprod.' : w.reason}</Badge></td>
                    <td className="text-[12px] font-normal px-3 py-3 text-center"><Badge className={`w-24 justify-center !py-1 text-[12px] ${CATEGORY_BADGE}`}>{w.reportedBy}</Badge></td>
                    <td className="text-[12px] font-normal px-3 py-3 max-w-[180px] truncate text-center text-gray-400" title={w.notes}>{w.notes || '—'}</td>
                    <td className="text-[12px] font-normal px-3 py-3">
                      <div className="flex items-center justify-center gap-0.5">
                        <button
                          aria-label="Delete"
                          onClick={() => { deleteWastage(w.id); toast.push('Wastage entry deleted', 'error'); }}
                          className="px-1.5 py-1.5 rounded-[7px] text-red-600 cursor-pointer"
                        >
                          <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="Delete" className="h-[15px] w-[15px]" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ============================= expiring view ============================== */

const BUCKETS: { key: string; label: string; test: (d: number) => boolean; tone: 'red' | 'amber' | 'gray' }[] = [
  { key: 'expired', label: 'Already expired', test: (d) => d < 0, tone: 'red' },
  { key: 'critical', label: 'Expiring in 0–2 days', test: (d) => d >= 0 && d <= 2, tone: 'red' },
  { key: 'soon', label: 'Expiring in 3���7 days', test: (d) => d >= 3 && d <= 7, tone: 'amber' },
  { key: 'watch', label: 'Expiring in 8–14 days', test: (d) => d >= 8 && d <= 14, tone: 'gray' },
];

const TONE_STYLES: Record<'red' | 'amber' | 'gray', { dot: string; text: string; chip: string }> = {
  red: { dot: 'bg-red-500', text: 'text-red-600', chip: 'bg-red-100 text-red-700' },
  amber: { dot: 'bg-amber-500', text: 'text-amber-600', chip: 'bg-amber-100 text-amber-700' },
  gray: { dot: 'bg-gray-400', text: 'text-gray-500', chip: 'bg-gray-100 text-gray-600' },
};

function ExpiringView({
  batches,
  items,
  onLog,
}: {
  batches: ItemBatch[];
  items: InventoryItem[];
  onLog: (p: Prefill) => void;
}) {
  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const dated = useMemo(
    () =>
      orderBatchesFifo(
        batches.filter((b) => b.qtyRemaining > 0 && b.expiryDate && daysUntil(b.expiryDate) <= 14),
      ),
    [batches],
  );

  const grouped = useMemo(
    () =>
      BUCKETS.map((bucket) => ({
        ...bucket,
        rows: dated.filter((b) => bucket.test(daysUntil(b.expiryDate as string))),
      })).filter((g) => g.rows.length > 0),
    [dated],
  );

  if (grouped.length === 0) {
    return (
      <Card>
        <EmptyPanel icon={CalendarClock} title="Nothing expiring in the next 14 days" tone="emerald" />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {grouped.map((group) => {
        const tone = TONE_STYLES[group.tone];
        const groupValue = group.rows.reduce((s, b) => s + b.qtyRemaining * b.unitCost, 0);
        return (
          <Card key={group.key} className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${tone.dot}`} />
                <h3 className="text-[13px] font-normal text-gray-900">{group.label}</h3>
                <Badge className={tone.chip}>{group.rows.length}</Badge>
              </div>
              <span className="text-[13px] text-gray-400">At-risk value: <span className={`font-normal ${tone.text}`}>{money(groupValue)}</span></span>
            </div>
            <div className="inv-no-scrollbar overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-gray-100 bg-gray-50 text-left text-[12px] text-gray-500">
                    {['Item', 'Batch', 'Expiry', 'Days Left', 'Qty Remaining', 'At-Risk Value', ''].map((h) => (
                      <th key={h} className="text-[12px] whitespace-nowrap px-3 py-2 font-normal">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map((b) => {
                    const item = itemMap.get(b.itemId);
                    const d = daysUntil(b.expiryDate as string);
                    return (
                      <tr key={b.id} className="group border-b border-gray-100 last:border-0 hover:bg-gray-50/60">
                        <td className="text-[12px] font-normal px-3 py-2 text-gray-900">{item?.name ?? `#${b.itemId}`}</td>
                        <td className="text-[12px] font-normal px-3 py-2 font-mono text-gray-500">{b.batchNo}</td>
                        <td className="text-[12px] font-normal px-3 py-2 text-gray-500">{b.expiryDate}</td>
                        <td className={`text-[12px] font-normal px-3 py-2 tabular-nums ${tone.text}`}>{d < 0 ? `${Math.abs(d)}d ago` : `${d}d`}</td>
                        <td className="text-[12px] font-normal px-3 py-2 tabular-nums text-gray-900">{b.qtyRemaining} <span className="text-gray-400">{item?.unit}</span></td>
                        <td className="text-[12px] font-normal px-3 py-2 tabular-nums text-gray-900">{money(b.qtyRemaining * b.unitCost)}</td>
                        <td className="text-[12px] font-normal px-3 py-2">
                          <div className="flex justify-end opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                            <Button
                              variant="secondary"
                              className="px-2 py-1"
                              onClick={() => onLog({ itemId: b.itemId, batchId: b.id, reason: d < 0 ? 'Expired' : undefined })}
                            >
                              <Trash2 className="h-3 w-3" />
                              Waste
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

/* =============================== report view ============================== */

function ReportView({ logs }: { logs: WastageLog[] }) {
  const [from, setFrom] = useState(() => shift(-30));
  const [to, setTo] = useState(() => shift(0));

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
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">Date Range</span>
        <div className="flex items-center gap-1.5">
          <DateField value={from} onChange={setFrom} placeholder="From" ariaLabel="Report from" />
          <span className="text-xs text-gray-400">to</span>
          <DateField value={to} onChange={setTo} placeholder="To" ariaLabel="Report to" />
        </div>
        <div className="ml-auto flex items-center gap-4 text-sm">
          <span className="text-gray-500">Wastage cost: <span className="font-bold text-red-600">{moneyExact(report.wastageTotal)}</span></span>
          <span className="text-gray-500">Staff meal / comp: <span className="font-bold text-cyan-600">{moneyExact(report.compTotal)}</span></span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Breakdown title="Wastage Cost by Reason" icon={Layers} rows={report.byReason} max={reasonMax} total={report.wastageTotal} />
        <Breakdown title="Wastage Cost by Item" icon={AlertTriangle} rows={report.byItem} max={itemMax} total={report.wastageTotal} />
      </div>
      <p className="text-xs text-gray-400">
        Totals exclude “{COMP_REASON}” entries, which are reported separately above.
      </p>
    </div>
  );
}

function Breakdown({
  title,
  icon: Icon,
  rows,
  max,
  total,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  rows: [string, number][];
  max: number;
  total: number;
}) {
  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
        <Icon className="h-4 w-4 text-gray-400" />
        <h3 className="text-sm font-bold text-gray-900">{title}</h3>
      </div>
      {rows.length === 0 ? (
        <EmptyPanel icon={Icon} title="No wastage in this range" />
      ) : (
        <div className="flex flex-col gap-3 p-4">
          {rows.map(([label, value]) => (
            <div key={label} className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-gray-700">{label}</span>
                <span className="tabular-nums text-gray-900">
                  {money(value)} <span className="text-xs text-gray-400">({total ? Math.round((value / total) * 100) : 0}%)</span>
                </span>
              </div>
              <MiniBar value={value} max={max} />
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* =============================== log modal ================================ */

function WastageModal({ prefill, onClose }: { prefill?: Prefill; onClose: () => void }) {
  const items = useInventoryItems();
  const batches = useBatches();
  const suppliers = useSuppliers();
  const toast = useToast();

  const [itemId, setItemId] = useState<number>(prefill?.itemId ?? items[0]?.id ?? 0);
  const [batchId, setBatchId] = useState<number>(prefill?.batchId ?? 0); // 0 = auto FIFO
  const [qty, setQty] = useState<number>(1);
  const [reason, setReason] = useState<WastageReason>(prefill?.reason ?? 'Expired');
  const [reportedBy, setReportedBy] = useState(actorName());
  const [notes, setNotes] = useState('');
  const [batchOpen, setBatchOpen] = useState(false);
  const [modalReasonOpen, setModalReasonOpen] = useState(false);
  const [claimFromSupplier, setClaimFromSupplier] = useState(false);
  // Idempotency key for this modal-open: a double-click on Save can only
  // produce one wastage entry (the store dedupes on this ref).
  const [clientRef] = useState(() => `wst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const item = items.find((i) => i.id === itemId);
  const openBatches = useMemo(
    () => orderBatchesFifo(batches.filter((b) => b.itemId === itemId && b.qtyRemaining > 0)),
    [batches, itemId],
  );
  // Match the inventory item's on-hand quantity when opening stock has not yet
  // been materialized into a batch; the store will create that batch on save.
  const available = Math.max(
    openBatches.reduce((s, b) => s + b.qtyRemaining, 0),
    item?.currentStock ?? 0,
  );
  const preview = previewWastageDraw(itemId, qty, batchId || undefined);
  const overStock = preview.shortBy > 0;
  const comped = reason === COMP_REASON;

  // A supplier claim only makes sense when the loss is attributable to the
  // supplier (damaged or short-dated goods) and the item has a preferred
  // supplier to charge it back to. The credit is capped at what is still owed.
  const claimSupplier = item?.preferredSupplierId
    ? suppliers.find((s) => s.id === item.preferredSupplierId)
    : undefined;
  const claimEligible = !comped && (reason === 'Damaged' || reason === 'Expired') && !!claimSupplier;
  const claimCap = claimSupplier ? Math.max(0, claimSupplier.outstanding) : 0;
  const willClaim = claimEligible && claimFromSupplier;
  const claimAmount = willClaim ? Math.min(preview.costImpact, claimCap) : 0;

  const batchLabel = (b: ItemBatch) =>
    `${b.batchNo} · exp ${b.expiryDate ?? '—'} · ${b.qtyRemaining} ${item?.unit ?? ''} @ ${moneyExact(b.unitCost)}`;

  const save = () => {
    logWastage({
      itemId,
      batchId: batchId || undefined,
      qtyWasted: qty,
      reason,
      reportedBy,
      notes,
      claimSupplierId: willClaim ? claimSupplier!.id : undefined,
      clientRef,
    });
    toast.push(
      willClaim && claimAmount > 0
        ? `Wastage logged — ${moneyExact(claimAmount)} claimed from ${claimSupplier!.name}`
        : comped
          ? `Comp recorded — ${item?.name}`
          : `Wastage logged — ${item?.name}`,
    );
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Log Wastage / Expiry"
      maxWidth="max-w-md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!item || qty <= 0 || available <= 0 || overStock}>Save Entry</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="-mt-2 grid grid-cols-2 gap-3">
          <div>
            <FieldLabel>Stock Item</FieldLabel>
            <Select
              value={itemId}
              onChange={(e) => {
                setItemId(Number(e.target.value));
                setBatchId(0);
              }}
            >
              {items.map((i) => (
                <option key={i.id} value={i.id}>{i.name} ({i.currentStock} {i.unit})</option>
              ))}
            </Select>
          </div>

          <div>
            <FieldLabel>Qty Wasted {item ? `(max ${+available.toFixed(2)} ${item.unit})` : ''}</FieldLabel>
            <NumberStepper value={qty} onChange={setQty} min={0} max={available} step={0.5} />
            {overStock && <p className="mt-1 text-xs font-semibold text-red-500">Cannot exceed available stock.</p>}
            {available <= 0 && <p className="mt-1 text-xs font-semibold text-red-500">No open stock for this item.</p>}
          </div>
        </div>

        {openBatches.length > 1 && (
          <div>
            <FieldLabel>Batch</FieldLabel>
            <Popover open={batchOpen} onOpenChange={setBatchOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Select batch"
                  className="relative w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-semibold text-gray-900 outline-none transition-colors focus:border-gray-400"
                >
                  <span className="block truncate">{batchId === 0 ? 'Auto — FIFO (oldest first)' : batchLabel(openBatches.find((b) => b.id === batchId) ?? openBatches[0])}</span>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="z-[120] w-[var(--radix-popover-trigger-width)] min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg" align="start" side="bottom" sideOffset={4}>
                <button
                  type="button"
                  onClick={() => {
                    setBatchId(0);
                    setBatchOpen(false);
                  }}
                  className={`flex w-full items-center rounded-md px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${batchId === 0 ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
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
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${batchId === b.id ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
                  >
                    {batchLabel(b)}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
            <p className="mt-1 text-xs text-gray-400">
              {openBatches.length} open batches. Stock is drawn down oldest-first unless you pick one.
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <FieldLabel>Reason</FieldLabel>
            <Popover open={modalReasonOpen} onOpenChange={setModalReasonOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Select reason"
                  className="relative w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-semibold text-gray-900 outline-none transition-colors focus:border-gray-400"
                >
                  <span className="block truncate">{reason}</span>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="z-[120] w-[var(--radix-popover-trigger-width)] min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg" align="start" side="bottom" sideOffset={4}>
                {WASTAGE_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      setReason(r);
                      setModalReasonOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${reason === r ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
                  >
                    {r}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>
          <div><FieldLabel>Reported By</FieldLabel><Input value={reportedBy} onChange={(e) => setReportedBy(e.target.value)} /></div>
        </div>
        {comped && <p className="-mt-2 text-xs font-semibold text-cyan-600">Excluded from the wastage cost total (tracked separately).</p>}

        {claimEligible && (
          <label className="-mt-1 flex cursor-pointer items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <input
              type="checkbox"
              checked={claimFromSupplier}
              onChange={(e) => setClaimFromSupplier(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-amber-600"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-[12px] font-semibold text-amber-900">Claim cost back from {claimSupplier!.name}</span>
              <span className="text-xs text-amber-700">
                {claimCap <= 0
                  ? `Nothing currently owed to this supplier — no credit can be applied.`
                  : willClaim
                    ? `Credits ${moneyExact(claimAmount)} against their outstanding payable${claimAmount < preview.costImpact ? ` (capped at ${moneyExact(claimCap)} owed)` : ''}.`
                    : `Reduces their outstanding payable by the wastage cost (up to ${moneyExact(claimCap)} owed).`}
              </span>
            </span>
          </label>
        )}

        <div><FieldLabel>Note</FieldLabel><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional..." /></div>

        {item && qty > 0 && !overStock && preview.consumed.length > 0 && (
          <div className={`rounded-xl p-3 ${comped ? 'bg-cyan-50' : 'bg-red-50'}`}>
            <FieldLabel>FIFO Draw-down</FieldLabel>
            <ul className="mb-2 flex flex-col gap-1">
              {preview.consumed.map((c) => {
                const b = openBatches.find((x) => x.id === c.batchId);
                return (
                  <li key={c.batchId} className="flex items-center justify-between text-xs text-gray-600">
                    <span className="font-mono">{b?.batchNo ?? `#${c.batchId}`}</span>
                    <span className="tabular-nums">{c.qty} {item.unit} × {moneyExact(c.unitCost)} = <span className="font-semibold">{moneyExact(c.qty * c.unitCost)}</span></span>
                  </li>
                );
              })}
            </ul>
            <div className="flex items-center justify-between border-t border-gray-200/70 pt-2">
              <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">Cost Impact</span>
              <span className={`text-lg font-bold ${comped ? 'text-cyan-600' : 'text-red-600'}`}>{moneyExact(preview.costImpact)}</span>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
