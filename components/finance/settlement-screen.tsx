'use client';

// Finance ▸ Settlement — Bank Batch Settlement & MDR Variance Register.

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  ChevronDown,
  Landmark,
  Scale,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { DateField } from '@/components/ui/date-field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  useToast,
} from '@/components/inventory/inventory-ui';
import { type RangeId } from '@/lib/dashboard-filters';
import { dayShort, round } from '@/lib/expense-model';
import { bankVolumeOf, expectedCredit, mdrCost, settlementVariance } from '@/lib/finance-settlement';
import {
  deleteSettlement,
  saveSettlement,
  useSettlements,
  type BankSettlement,
} from '@/lib/inventory-store';
import { businessDateOf, formatMoney, usePosOrders } from '@/lib/pos-store';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

const SETTLEMENT_EXCLUDED = new Set(['CANCELLED', 'REVERSED']);

type VarianceFilter = 'all' | 'matched' | 'short' | 'over';

const VARIANCE_OPTIONS: { key: VarianceFilter; label: string }[] = [
  { key: 'all', label: 'All Variances' },
  { key: 'matched', label: 'Matched (0)' },
  { key: 'short', label: 'Short-Paid' },
  { key: 'over', label: 'Over-Paid' },
];

const COL_WIDTHS = [165, 140, 125, 115, 76, 105, 120, 120, 115, 114];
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

function volumeBetween(days: Map<string, number>, from: string, to: string): number {
  let total = 0;
  for (const [day, v] of days) if (day >= from && day <= to) total += v;
  return round(total);
}

interface SettlementRow {
  settlement: BankSettlement;
  volume: number;
  fee: number;
  expected: number;
  variance: number;
}

interface Draft {
  id?: number;
  from: string;
  to: string;
  bank: string;
  reference: string;
  credited: string;
  mdrPct: string;
  note: string;
}

const emptyDraft = (): Draft => ({
  from: new Date().toISOString().slice(0, 10),
  to: new Date().toISOString().slice(0, 10),
  bank: '',
  reference: '',
  credited: '',
  mdrPct: '2',
  note: '',
});

/* ---------------------------------- Root ---------------------------------- */

export default function SettlementScreen({ range: _range }: { range: RangeId }) {
  const settlements = useSettlements();
  const orders = usePosOrders();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [bankFilter, setBankFilter] = useState('All');
  const [bankOpen, setBankOpen] = useState(false);
  const [varFilter, setVarFilter] = useState<VarianceFilter>('all');
  const [varOpen, setVarOpen] = useState(false);
  const [inspectRow, setInspectRow] = useState<SettlementRow | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);

  useEffect(() => {
    const onNew = () => {
      setDraft(emptyDraft());
      setFormErr(null);
    };
    window.addEventListener('pos:new-settlement', onNew as EventListener);
    return () => window.removeEventListener('pos:new-settlement', onNew as EventListener);
  }, []);

  const volumeByDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of orders) {
      if (SETTLEMENT_EXCLUDED.has(o.status)) continue;
      const day = businessDateOf(o.createdAt);
      map.set(day, round((map.get(day) ?? 0) + bankVolumeOf(o)));
    }
    return map;
  }, [orders]);

  const rows = useMemo<SettlementRow[]>(
    () =>
      settlements
        .map((s) => {
          const volume = volumeBetween(volumeByDay, s.from, s.to);
          return {
            settlement: s,
            volume,
            fee: mdrCost(volume, s.mdrPct),
            expected: expectedCredit(volume, s.mdrPct),
            variance: settlementVariance(s.credited, volume, s.mdrPct),
          };
        })
        .sort((a, b) => b.settlement.from.localeCompare(a.settlement.from) || b.settlement.id - a.settlement.id),
    [settlements, volumeByDay],
  );

  const bankOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of settlements) if (s.bank) set.add(s.bank);
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [settlements]);

  // Detect card/online POS sales dates not covered by any settlement batch
  const unsettledGap = useMemo(() => {
    const uncovered: { day: string; volume: number }[] = [];
    for (const [day, vol] of volumeByDay) {
      if (vol <= 0) continue;
      const covered = settlements.some((s) => day >= s.from && day <= s.to);
      if (!covered) uncovered.push({ day, volume: vol });
    }
    uncovered.sort((a, b) => a.day.localeCompare(b.day));
    if (uncovered.length === 0) return null;
    const totalVolume = round(uncovered.reduce((s, d) => s + d.volume, 0));
    return {
      days: uncovered.length,
      from: uncovered[0].day,
      to: uncovered[uncovered.length - 1].day,
      volume: totalVolume,
    };
  }, [volumeByDay, settlements]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      const { settlement: s, variance } = r;
      if (bankFilter !== 'All' && s.bank !== bankFilter) return false;
      if (varFilter === 'matched' && variance !== 0) return false;
      if (varFilter === 'short' && variance >= 0) return false;
      if (varFilter === 'over' && variance <= 0) return false;
      if (!q) return true;
      return [s.bank, s.reference, s.note ?? '', s.from, s.to].some((v) => v.toLowerCase().includes(q));
    });
  }, [rows, bankFilter, varFilter, search]);

  useEffect(() => {
    return registerExportProvider('bank-settlement', () => ({
      filename: 'bank-settlements-reconciliation',
      headers: ['From', 'To', 'Bank', 'Reference', 'Volume', 'MDR %', 'MDR Fee', 'Expected Credit', 'Credited', 'Variance', 'Note'],
      rows: filtered.map(({ settlement: s, volume, fee, expected, variance }) => [
        s.from,
        s.to,
        s.bank,
        s.reference,
        volume,
        `${s.mdrPct}%`,
        fee,
        expected,
        s.credited,
        variance,
        s.note ?? '',
      ]),
    }));
  }, [filtered]);

  const inspectDailyBreakdown = useMemo(() => {
    if (!inspectRow) return [];
    const { from, to } = inspectRow.settlement;
    const out: { day: string; volume: number }[] = [];
    for (const [day, vol] of volumeByDay) {
      if (day >= from && day <= to && vol > 0) out.push({ day, volume: vol });
    }
    return out.sort((a, b) => a.day.localeCompare(b.day));
  }, [inspectRow, volumeByDay]);

  const totals = useMemo(
    () => ({
      volume: round(filtered.reduce((s, r) => s + r.volume, 0)),
      fee: round(filtered.reduce((s, r) => s + r.fee, 0)),
      expected: round(filtered.reduce((s, r) => s + r.expected, 0)),
      credited: round(filtered.reduce((s, r) => s + r.settlement.credited, 0)),
      variance: round(filtered.reduce((s, r) => s + r.variance, 0)),
    }),
    [filtered],
  );

  // Live preview inside modal
  const draftPreview = useMemo(() => {
    if (!draft) return null;
    const vol = volumeBetween(volumeByDay, draft.from, draft.to);
    const mdr = Math.max(0, Number(draft.mdrPct) || 0);
    const cred = Math.max(0, Number(draft.credited) || 0);
    return {
      volume: vol,
      fee: mdrCost(vol, mdr),
      expected: expectedCredit(vol, mdr),
      variance: settlementVariance(cred, vol, mdr),
    };
  }, [draft, volumeByDay]);

  const handleSave = () => {
    if (!draft) return;
    if (!draft.bank.trim()) {
      setFormErr('Bank name is required.');
      return;
    }
    if (!draft.reference.trim()) {
      setFormErr('Batch reference is required.');
      return;
    }
    const credited = Number(draft.credited);
    if (!Number.isFinite(credited) || credited < 0) {
      setFormErr('Enter a valid credited amount.');
      return;
    }
    const mdrPct = Number(draft.mdrPct);
    if (!Number.isFinite(mdrPct) || mdrPct < 0) {
      setFormErr('Enter a valid MDR percentage.');
      return;
    }
    const res = saveSettlement({
      id: draft.id,
      from: draft.from,
      to: draft.to,
      bank: draft.bank.trim(),
      reference: draft.reference.trim(),
      credited: round(credited),
      mdrPct: round(mdrPct),
      note: draft.note.trim() || undefined,
    });
    if (!res.ok) {
      setFormErr(res.reason ?? 'Could not save settlement.');
      return;
    }
    push(draft.id ? 'Updated bank settlement' : 'Recorded bank settlement');
    setDraft(null);
  };

  const handleDelete = (s: BankSettlement) => {
    const res = deleteSettlement(s.id);
    if (!res.ok) {
      push(res.reason ?? 'Could not delete settlement.');
      return;
    }
    push(`Deleted settlement for ${s.bank}`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Card & Online Volume"
          value={formatMoney(totals.volume)}
          delta=""
          positive
          hint={`${rows.length} settlement batch${rows.length === 1 ? '' : 'es'} declared`}
          icon={Banknote}
        />
        <StatCard
          label="Expected Credit"
          value={formatMoney(totals.expected)}
          delta=""
          positive
          hint={`After ${formatMoney(totals.fee)} MDR fees`}
          icon={Scale}
        />
        <StatCard
          label="Declared Credited"
          value={formatMoney(totals.credited)}
          delta=""
          positive
          hint="Confirmed bank credits"
          icon={Landmark}
        />
        <StatCard
          label="Net Variance"
          value={`${totals.variance > 0 ? '+' : ''}${formatMoney(totals.variance)}`}
          delta=""
          positive={totals.variance >= 0}
          hint={totals.variance < 0 ? 'Bank short-paid vs expected' : 'Reconciled with till volume'}
          icon={AlertTriangle}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bank, batch reference, date, or note..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {(() => {
          const activeCount = (bankFilter !== 'All' ? 1 : 0) + (varFilter !== 'all' ? 1 : 0);
          return (
            <Popover open={bankOpen} onOpenChange={setBankOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    activeCount > 0
                      ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                      : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Filters</span>
                  {activeCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10px] font-semibold">
                      {activeCount}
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
                  <span className="text-xs font-semibold text-gray-900">Filter Settlements</span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setBankFilter('All');
                        setVarFilter('all');
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Bank / Acquirer</label>
                    <select
                      value={bankFilter}
                      onChange={(e) => setBankFilter(e.target.value)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {bankOptions.map((b) => (
                        <option key={b} value={b}>
                          {b === 'All' ? 'All Banks' : b}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Variance Status</label>
                    <select
                      value={varFilter}
                      onChange={(e) => setVarFilter(e.target.value as VarianceFilter)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {VARIANCE_OPTIONS.map((v) => (
                        <option key={v.key} value={v.key}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          );
        })()}

        {unsettledGap && (
          <button
            type="button"
            onClick={() => {
              const exp = expectedCredit(unsettledGap.volume, 2);
              setDraft({
                from: unsettledGap.from,
                to: unsettledGap.to,
                bank: settlements[0]?.bank ?? '',
                reference: `STL-${unsettledGap.to.replace(/-/g, '')}`,
                credited: String(exp),
                mdrPct: '2',
                note: `Auto-filled from ${unsettledGap.days} unsettled day${unsettledGap.days === 1 ? '' : 's'}`,
              });
              setFormErr(null);
            }}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-black px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
          >
            <Landmark className="h-3.5 w-3.5" />
            Settle Unreconciled ({unsettledGap.days}d · {formatMoney(unsettledGap.volume)})
          </button>
        )}
      </div>

      {/* Row 3: Clean ERP Table with Pinned Bottom Total */}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Window</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Bank</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Reference</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Volume</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">MDR</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Fee</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Expected</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Credited</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Variance</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No bank settlements recorded" />
                  </td>
                </tr>
              ) : (
                filtered.map(({ settlement: s, volume, fee, expected, variance }) => (
                  <tr key={s.id} className="transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2.5 align-middle">
                      <p className="font-medium text-gray-900">
                        {dayShort(s.from)} – {dayShort(s.to)}
                      </p>
                      <p className="text-[10px] leading-tight text-gray-400">{s.from}</p>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-semibold text-gray-900" title={s.bank}>
                        {s.bank}
                      </p>
                      {s.note && <p className="truncate text-[10px] text-gray-400">{s.note}</p>}
                    </td>
                    <td className="px-3 py-2.5 align-middle font-mono text-[11px] text-gray-600">
                      {s.reference || '—'}
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{formatMoney(volume)}</td>
                    <td className="px-3 py-2.5 align-middle">
                      <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-gray-700 ring-1 ring-inset ring-gray-500/15">
                        {s.mdrPct}%
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle tabular-nums text-gray-500">{formatMoney(fee)}</td>
                    <td className="px-3 py-2.5 align-middle font-medium tabular-nums text-gray-900">
                      {formatMoney(expected)}
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {formatMoney(s.credited)}
                    </td>
                    <td
                      className={`px-3 py-2.5 align-middle font-semibold tabular-nums ${
                        variance < 0 ? 'text-red-600' : variance > 0 ? 'text-emerald-700' : 'text-gray-600'
                      }`}
                    >
                      {variance > 0 ? '+' : ''}
                      {formatMoney(variance)}
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setInspectRow({ settlement: s, volume, fee, expected, variance })}
                          title="Inspect batch breakdown"
                          aria-label={`Inspect settlement ${s.reference || s.bank}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <img src="/link.png" alt="Inspect" className="h-4 w-4 object-contain" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDraft({
                              id: s.id,
                              from: s.from,
                              to: s.to,
                              bank: s.bank,
                              reference: s.reference,
                              credited: String(s.credited),
                              mdrPct: String(s.mdrPct),
                              note: s.note ?? '',
                            });
                            setFormErr(null);
                          }}
                          title="Edit settlement"
                          aria-label={`Edit settlement ${s.reference || s.bank}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <img src="/icons/edit.png" alt="Edit" className="h-4 w-4 object-contain" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(s)}
                          title="Delete settlement"
                          aria-label={`Delete settlement ${s.reference || s.bank}`}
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
                  <td />
                  <td className="text-gray-700">{formatMoney(totals.volume)}</td>
                  <td />
                  <td className="text-gray-500">{formatMoney(totals.fee)}</td>
                  <td className="text-gray-900">{formatMoney(totals.expected)}</td>
                  <td className="text-gray-900">{formatMoney(totals.credited)}</td>
                  <td className={totals.variance < 0 ? 'text-red-600' : 'text-emerald-700'}>
                    {totals.variance > 0 ? '+' : ''}
                    {formatMoney(totals.variance)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Batch Drill-Down Inspector Modal */}
      {inspectRow && (
        <Modal
          open
          onClose={() => setInspectRow(null)}
          title={`Settlement Batch · ${inspectRow.settlement.reference || inspectRow.settlement.bank}`}
          subtitle={`${inspectRow.settlement.bank} · ${dayShort(inspectRow.settlement.from)} – ${dayShort(inspectRow.settlement.to)}`}
          bodyClassName="flex flex-col overflow-hidden"
          footer={
            <Button onClick={() => setInspectRow(null)}>Close</Button>
          }
        >
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
            <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard compact label="Card/Online Vol" value={formatMoney(inspectRow.volume)} delta="" positive />
              <StatCard compact label={`MDR (${inspectRow.settlement.mdrPct}%)`} value={formatMoney(inspectRow.fee)} delta="" positive />
              <StatCard compact label="Credited" value={formatMoney(inspectRow.settlement.credited)} delta="" positive />
              <StatCard
                compact
                label="Variance"
                value={`${inspectRow.variance > 0 ? '+' : ''}${formatMoney(inspectRow.variance)}`}
                delta=""
                positive={inspectRow.variance >= 0}
                valueClassName={inspectRow.variance < 0 ? 'text-red-600' : 'text-emerald-700'}
              />
            </div>

            <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto rounded-lg border border-gray-200 bg-white">
              {inspectDailyBreakdown.length === 0 ? (
                <div className="flex flex-1 items-center justify-center p-8 text-xs text-gray-400">
                  No card or online POS orders found in this settlement window ({inspectRow.settlement.from} to {inspectRow.settlement.to}).
                </div>
              ) : (
                <table role="grid" className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[11px] text-white/90 shadow-sm">
                      <th className="px-3 py-2 font-medium">Business Date</th>
                      <th className="px-3 py-2 text-right font-medium">Card &amp; Online Volume</th>
                      <th className="px-3 py-2 text-right font-medium">Est. MDR ({inspectRow.settlement.mdrPct}%)</th>
                      <th className="px-3 py-2 text-right font-medium">Expected Net</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {inspectDailyBreakdown.map((d) => {
                      const dFee = mdrCost(d.volume, inspectRow.settlement.mdrPct);
                      return (
                        <tr key={d.day} className="hover:bg-gray-50">
                          <td className="px-3 py-2 font-medium text-gray-800">{dayShort(d.day)} ({d.day})</td>
                          <td className="px-3 py-2 text-right tabular-nums text-gray-900">{formatMoney(d.volume)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-gray-500">{formatMoney(dFee)}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                            {formatMoney(round(d.volume - dFee))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* Record / Edit Settlement Modal */}
      {draft && (
        <Modal
          open={!!draft}
          onClose={() => setDraft(null)}
          title={draft.id ? 'Edit Bank Settlement' : 'Record Bank Settlement'}
          subtitle="Compare bank batch credit against card & online till volume"
          maxWidth="max-w-lg"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{draft.id ? 'Save Changes' : 'Record Settlement'}</Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <FieldLabel>From Date *</FieldLabel>
                <DateField
                  value={draft.from}
                  onChange={(v) => setDraft((d) => (d ? { ...d, from: v } : d))}
                  placeholder="Start date"
                  ariaLabel="From date"
                />
              </div>
              <div>
                <FieldLabel>To Date *</FieldLabel>
                <DateField
                  value={draft.to}
                  onChange={(v) => setDraft((d) => (d ? { ...d, to: v } : d))}
                  placeholder="End date"
                  ariaLabel="To date"
                />
              </div>
              <div>
                <FieldLabel>Bank / Acquirer *</FieldLabel>
                <Input
                  value={draft.bank}
                  onChange={(e) => {
                    setDraft((d) => (d ? { ...d, bank: e.target.value } : d));
                    setFormErr(null);
                  }}
                  placeholder="e.g. HBL Merchant, Meezan POS"
                />
              </div>
              <div>
                <FieldLabel>Batch Reference *</FieldLabel>
                <Input
                  value={draft.reference}
                  onChange={(e) => {
                    setDraft((d) => (d ? { ...d, reference: e.target.value } : d));
                    setFormErr(null);
                  }}
                  placeholder="e.g. STL-2026-014"
                />
              </div>
              <div>
                <FieldLabel>Credited Amount *</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  value={draft.credited}
                  onChange={(e) => {
                    setDraft((d) => (d ? { ...d, credited: e.target.value } : d));
                    setFormErr(null);
                  }}
                  placeholder="0"
                />
              </div>
              <div>
                <FieldLabel>MDR Fee (%)</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  step="0.1"
                  value={draft.mdrPct}
                  onChange={(e) => setDraft((d) => (d ? { ...d, mdrPct: e.target.value } : d))}
                  placeholder="2"
                />
              </div>
              <div className="sm:col-span-2">
                <FieldLabel>Note (Optional)</FieldLabel>
                <Input
                  value={draft.note}
                  onChange={(e) => setDraft((d) => (d ? { ...d, note: e.target.value } : d))}
                  placeholder="Optional settlement remark"
                />
              </div>
            </div>

            {draftPreview && (
              <div className="grid grid-cols-3 gap-2.5 rounded-lg border border-gray-200 bg-gray-50/80 p-3 text-xs">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Volume</p>
                  <p className="mt-0.5 font-bold tabular-nums text-gray-900">{formatMoney(draftPreview.volume)}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Expected</p>
                  <p className="mt-0.5 font-bold tabular-nums text-gray-900">{formatMoney(draftPreview.expected)}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Variance</p>
                  <p
                    className={`mt-0.5 font-bold tabular-nums ${
                      draftPreview.variance < 0 ? 'text-red-600' : 'text-emerald-700'
                    }`}
                  >
                    {draftPreview.variance > 0 ? '+' : ''}
                    {formatMoney(draftPreview.variance)}
                  </p>
                </div>
              </div>
            )}

            {formErr && <p className="text-xs font-medium text-red-600">{formErr}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
