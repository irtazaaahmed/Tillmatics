'use client';

// Finance ▸ Settlement — what the bank paid in, against what it should have.
//
// There is no bank feed in this app and none is invented here. The owner declares
// the credit the bank actually made for a window; the volume, the merchant
// discount and the expected credit are computed from the card and online tenders
// those orders really carry. The variance is the number that matters: negative
// means the bank short-paid, positive means a credit arrived the till cannot
// account for.
//
// Cash never appears here. It is already in the drawer and settles through the
// register shift, not through a bank batch.

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Banknote, Landmark, Scale, Trash2 } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { SearchInput } from '@/components/operations/operations-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import {
  ActionCell,
  ActionHeaderLabel,
  ActionIconBtn,
  FieldLabel,
  Input,
  money,
} from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { bankVolumeOf, expectedCredit, mdrCost, settlementVariance } from '@/lib/finance-settlement';
import {
  deleteSettlement,
  saveSettlement,
  useSettlements,
  type BankSettlement,
} from '@/lib/inventory-store';
import { businessDateOf, usePosOrders } from '@/lib/pos-store';

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [184, 168, 152, 132, 92, 124, 140, 140, 140, 132, 56];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

const dayLabel = (iso: string) => {
  const ms = Date.parse(`${iso}T00:00:00`);
  return Number.isNaN(ms)
    ? iso
    : new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const windowLabel = (s: BankSettlement) => `${dayLabel(s.from)} → ${dayLabel(s.to)}`;

/** Tenders that settle through a bank: card and online. Cash is excluded by design. */
const SETTLEMENT_EXCLUDED = new Set(['CANCELLED', 'REVERSED']);

/** Card/online volume falling inside an inclusive ISO day window. */
function volumeBetween(days: Map<string, number>, from: string, to: string): number {
  let total = 0;
  for (const [day, v] of days) if (day >= from && day <= to) total += v;
  return +total.toFixed(2);
}

/** One declared settlement with the volume, fee, expected credit and variance derived from live orders. */
interface Row {
  settlement: BankSettlement;
  volume: number;
  fee: number;
  expected: number;
  variance: number;
}

interface Draft {
  from: string;
  to: string;
  bank: string;
  reference: string;
  credited: string;
  mdrPct: string;
  note: string;
  id?: number;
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

export default function SettlementScreen({ range }: { range: RangeId }) {
  const settlements = useSettlements();
  const orders = usePosOrders();

  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  /** Card/online volume per business day, newest window first. */
  const volumeByDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of orders) {
      if (SETTLEMENT_EXCLUDED.has(o.status)) continue;
      const day = businessDateOf(o.createdAt);
      map.set(day, +((map.get(day) ?? 0) + bankVolumeOf(o)).toFixed(2));
    }
    return map;
  }, [orders]);

  const rows = useMemo<Row[]>(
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
    // volumeByDay is rebuilt from orders, so it is the real dependency here.
    [settlements, volumeByDay],
  );

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(({ settlement: s }) =>
      [s.bank, s.reference, s.note ?? '', windowLabel(s)].some((v) => v.toLowerCase().includes(q)),
    );
  }, [rows, query]);

  const totals = useMemo(() => {
    const periodVolume = +[...volumeByDay.entries()]
      .filter(([day]) => isDayInListWindow(day, range))
      .reduce((t, [, v]) => t + v, 0)
      .toFixed(2);
    const covered = new Set<string>();
    for (const s of settlements) {
      for (const day of volumeByDay.keys()) if (day >= s.from && day <= s.to) covered.add(day);
    }
    const unsettled = +[...volumeByDay.entries()]
      .filter(([day, v]) => v > 0 && !covered.has(day) && isDayInListWindow(day, range))
      .reduce((t, [, v]) => t + v, 0)
      .toFixed(2);
    const credited = rows.reduce((t, r) => t + r.settlement.credited, 0);
    const variance = +rows.reduce((t, r) => t + r.variance, 0).toFixed(2);
    return { periodVolume, unsettled, credited, variance, unexplained: rows.filter((r) => Math.abs(r.variance) > 0.009).length };
  }, [rows, settlements, volumeByDay, range]);

  useEffect(
    () =>
      registerExportProvider('bank-settlement', () => ({
        filename: 'bank-settlement',
        headers: [
          'Window',
          'Bank',
          'Reference',
          'Card + online volume',
          'MDR %',
          'Merchant discount',
          'Expected credit',
          'Credited',
          'Variance',
          'Declared by',
          'Note',
        ],
        rows: listed.map((r) => [
          `${r.settlement.from} to ${r.settlement.to}`,
          r.settlement.bank,
          r.settlement.reference,
          r.volume,
          r.settlement.mdrPct,
          r.fee,
          r.expected,
          r.settlement.credited,
          r.variance,
          r.settlement.by,
          r.settlement.note ?? '',
        ]),
      })),
    [listed],
  );

  const submit = () => {
    if (!draft) return;
    const res = saveSettlement({
      id: draft.id,
      from: draft.from,
      to: draft.to,
      bank: draft.bank,
      reference: draft.reference,
      credited: Number(draft.credited),
      mdrPct: Number(draft.mdrPct),
      note: draft.note,
    });
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not save this settlement.' });
      return;
    }
    setStatus({
      ok: true,
      text: draft.id
        ? 'Settlement corrected — the variance below is recomputed from live tender data.'
        : `Settlement ${draft.reference.trim()} declared against ${money(volumeBetween(volumeByDay, draft.from, draft.to))} of card and online volume.`,
    });
    setDraft(null);
  };

  const remove = (s: BankSettlement) => {
    const res = deleteSettlement(s.id);
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not remove that settlement.' });
      return;
    }
    setStatus({ ok: true, text: `Settlement ${s.reference} removed.` });
  };

  const kpis = [
    {
      label: 'Card + online in period',
      value: money(totals.periodVolume),
      delta: '',
      positive: true,
      hint: 'what the acquirer takes in — cash excluded',
      icon: Banknote,
    },
    {
      label: 'Declared credits',
      value: money(totals.credited),
      delta: '',
      positive: true,
      hint: `${rows.length} settlements on record`,
      icon: Landmark,
    },
    {
      label: 'Total variance',
      value: money(totals.variance),
      delta: '',
      positive: Math.abs(totals.variance) < 0.01,
      hint: `${totals.unexplained} settlement${totals.unexplained === 1 ? '' : 's'} not matching its volume`,
      icon: AlertTriangle,
    },
    {
      label: 'Not yet settled',
      value: money(totals.unsettled),
      delta: '',
      positive: totals.unsettled === 0,
      hint: 'card/online days no settlement window covers',
      icon: Scale,
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search bank, reference or note…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <ActionIconBtn
          label="Declare a bank credit"
          tone="primary"
          onClick={() => {
            setStatus(null);
            setDraft(emptyDraft());
          }}
        >
          <span>Declare credit</span>
        </ActionIconBtn>
      </div>

      {draft && (
        <div className="shrink-0 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <FieldLabel>Window from</FieldLabel>
              <Input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Window to</FieldLabel>
              <Input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Bank</FieldLabel>
              <Input value={draft.bank} onChange={(e) => setDraft({ ...draft, bank: e.target.value })} placeholder="e.g. Meezan Bank" className="w-48" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Reference</FieldLabel>
              <Input value={draft.reference} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} placeholder="e.g. CREDIT-88412" className="w-44" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Credited (Rs)</FieldLabel>
              <Input type="number" min={0} step="0.01" value={draft.credited} onChange={(e) => setDraft({ ...draft, credited: e.target.value })} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>MDR %</FieldLabel>
              <Input type="number" min={0} step="0.01" value={draft.mdrPct} onChange={(e) => setDraft({ ...draft, mdrPct: e.target.value })} className="w-28" />
            </div>
            <div className="flex min-w-[200px] flex-1 flex-col gap-1">
              <FieldLabel>Note</FieldLabel>
              <Input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="optional" />
            </div>
            <div className="flex items-center gap-1.5">
              <ActionIconBtn label="Save this settlement" tone="primary" onClick={submit}>
                <span>Save</span>
              </ActionIconBtn>
              <ActionIconBtn
                label="Cancel"
                onClick={() => {
                  setDraft(null);
                  setStatus(null);
                }}
              >
                <span>Cancel</span>
              </ActionIconBtn>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-gray-500">
            Volume for {draft.from} → {draft.to} is {money(volumeBetween(volumeByDay, draft.from, draft.to))}, so the bank should
            credit {money(expectedCredit(volumeBetween(volumeByDay, draft.from, draft.to), Number(draft.mdrPct) || 0))} after a{' '}
            {draft.mdrPct || 0}% discount.
          </p>
        </div>
      )}

      {status && (
        <p role="status" className={`shrink-0 text-[12px] ${status.ok ? 'text-emerald-700' : 'text-red-600'}`}>
          {status.text}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            className={`w-full border-collapse text-[12px]${listed.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <colgroup>
              {COL_W.map((w, i) => (
                <col key={i} style={{ width: `${w}px` }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Window</th>
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Bank</th>
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Reference</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Volume</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">MDR</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Discount</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Expected</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Credited</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Variance</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Declared by</th>
                <th className="whitespace-nowrap px-3 py-3 text-right text-[12px] font-normal">
                  <ActionHeaderLabel className="text-white/90" />
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <LiveEmptyState
                      filtered={query.trim() !== ''}
                      title="No bank credit declared yet"
                      filteredTitle="No settlement matches your search"
                      body={
                        <>
                          Declare what the bank paid in for a window and this table tells you how far that
                          sits from the card and online volume the till recorded.
                          <br />
                          Nothing here is fetched from a bank feed — it is your declaration against your own
                          sales.
                        </>
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map((r) => (
                  <tr key={r.settlement.id} className="group text-center transition-colors hover:bg-gray-50">
                    <td className="px-3 py-1.5 text-left align-middle">
                      <p className="whitespace-nowrap text-[12px] text-gray-900">{windowLabel(r.settlement)}</p>
                      {r.settlement.note && (
                        <p className="truncate text-[11px] leading-tight text-gray-400" title={r.settlement.note}>
                          {r.settlement.note}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-left align-middle">
                      <span className="block truncate text-gray-900" title={r.settlement.bank}>
                        {r.settlement.bank}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-left align-middle font-mono text-[11px] text-gray-700">
                      {r.settlement.reference}
                    </td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">{money(r.volume)}</td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-500">{r.settlement.mdrPct}%</td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">{money(r.fee)}</td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">{money(r.expected)}</td>
                    <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">
                      {money(r.settlement.credited)}
                    </td>
                    <td
                      className={`px-3 py-1.5 align-middle tabular-nums font-semibold ${
                        Math.abs(r.variance) < 0.01
                          ? 'text-gray-400'
                          : r.variance < 0
                            ? 'text-red-600'
                            : 'text-emerald-700'
                      }`}
                    >
                      {Math.abs(r.variance) < 0.01 ? 'matched' : `${r.variance > 0 ? '+' : '−'}${money(Math.abs(r.variance))}`}
                    </td>
                    <td className="px-3 py-1.5 align-middle text-gray-500">{r.settlement.by}</td>
                    <td className="px-1 py-1.5 align-middle">
                      <ActionCell>
                        <ActionIconBtn
                          label={`Correct the settlement ${r.settlement.reference}`}
                          onClick={() => {
                            setStatus(null);
                            setDraft({
                              id: r.settlement.id,
                              from: r.settlement.from,
                              to: r.settlement.to,
                              bank: r.settlement.bank,
                              reference: r.settlement.reference,
                              credited: String(r.settlement.credited),
                              mdrPct: String(r.settlement.mdrPct),
                              note: r.settlement.note ?? '',
                            });
                          }}
                        >
                          <span>Edit</span>
                        </ActionIconBtn>
                        <ActionIconBtn label={`Remove the settlement ${r.settlement.reference}`} tone="danger" onClick={() => remove(r.settlement)}>
                          <Trash2 />
                        </ActionIconBtn>
                      </ActionCell>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
