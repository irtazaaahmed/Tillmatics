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
import { AlertTriangle, Banknote, Landmark, Pencil, Plus, Scale, SearchX, Trash2 } from 'lucide-react';
import {
  FINANCE_TABLE_CELL,
  FINANCE_TABLE_ROW,
  FinanceEmptyState,
  FinanceMetric,
  FinancePanel,
  FinanceTable,
  FinanceToolbar,
} from '@/components/finance/finance-ui';
import { SearchInput } from '@/components/operations/operations-ui';
import {
  ActionCell,
  ActionIconBtn,
  FieldLabel,
  Input,
  money,
} from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { isDayInListWindow, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { bankVolumeOf, expectedCredit, mdrCost, settlementVariance } from '@/lib/finance-settlement';
import {
  deleteSettlement,
  saveSettlement,
  useSettlements,
  type BankSettlement,
} from '@/lib/inventory-store';
import { businessDateOf, usePosOrders } from '@/lib/pos-store';

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [184, 168, 152, 132, 92, 124, 140, 140, 140, 132, 152];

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

  const periodLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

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
      hint: `${periodLabel} · what the acquirer takes in, cash excluded`,
      icon: Banknote,
    },
    {
      label: 'Declared credits',
      value: money(totals.credited),
      delta: '',
      positive: true,
      hint: `All records · ${rows.length} settlements on record`,
      icon: Landmark,
    },
    {
      label: 'Total variance',
      value: money(totals.variance),
      delta: '',
      positive: Math.abs(totals.variance) < 0.01,
      hint: `All records · ${totals.unexplained} settlement${totals.unexplained === 1 ? '' : 's'} not matching its volume`,
      icon: AlertTriangle,
    },
    {
      label: 'Not yet settled',
      value: money(totals.unsettled),
      delta: '',
      positive: totals.unsettled === 0,
      hint: `${periodLabel} · card/online days no settlement window covers`,
      icon: Scale,
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="grid w-full shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((c) => (
          <FinanceMetric key={c.label} {...c} />
        ))}
      </div>

      <FinanceToolbar>
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search bank, reference or note…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-ring focus:ring-2 focus:ring-ring/15"
        />
        <ActionIconBtn
          label="Declare a bank credit"
          tone="primary"
          onClick={() => {
            setStatus(null);
            setDraft(emptyDraft());
          }}
          className="ml-auto"
        >
          <Plus />
          <span>Declare credit</span>
        </ActionIconBtn>
      </FinanceToolbar>

      {draft && (
        <FinancePanel className="shrink-0" bodyClassName="p-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <FieldLabel>Window from</FieldLabel>
              <Input aria-label="Settlement window start" type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Window to</FieldLabel>
              <Input aria-label="Settlement window end" type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Bank</FieldLabel>
              <Input aria-label="Bank name" value={draft.bank} onChange={(e) => setDraft({ ...draft, bank: e.target.value })} placeholder="e.g. Meezan Bank" className="w-48" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Reference</FieldLabel>
              <Input aria-label="Bank credit reference" value={draft.reference} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} placeholder="e.g. CREDIT-88412" className="w-44" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>Credited (Rs)</FieldLabel>
              <Input aria-label="Amount credited by bank" type="number" min={0} step="0.01" value={draft.credited} onChange={(e) => setDraft({ ...draft, credited: e.target.value })} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <FieldLabel>MDR %</FieldLabel>
              <Input aria-label="Merchant discount rate percentage" type="number" min={0} step="0.01" value={draft.mdrPct} onChange={(e) => setDraft({ ...draft, mdrPct: e.target.value })} className="w-28" />
            </div>
            <div className="flex min-w-[200px] flex-1 flex-col gap-1">
              <FieldLabel>Note</FieldLabel>
              <Input aria-label="Settlement note" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="optional" />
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
          <p className="mt-2 text-[11px] text-muted-foreground">
            Volume for {draft.from} → {draft.to} is {money(volumeBetween(volumeByDay, draft.from, draft.to))}, so the bank should
            credit {money(expectedCredit(volumeBetween(volumeByDay, draft.from, draft.to), Number(draft.mdrPct) || 0))} after a{' '}
            {draft.mdrPct || 0}% discount.
          </p>
        </FinancePanel>
      )}

      {status && (
        <p role="status" className={`shrink-0 text-[12px] ${status.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive'}`}>
          {status.text}
        </p>
      )}

      <FinancePanel
        title="Settlement register"
        subtitle="All declared credits · search filters this table only"
        className="min-h-[280px] flex-1"
        bodyClassName="overflow-hidden"
      >
        <FinanceTable
          columns={[
            { label: 'Window', width: COL_W[0], align: 'left' },
            { label: 'Bank', width: COL_W[1], align: 'left' },
            { label: 'Reference', width: COL_W[2], align: 'left' },
            { label: 'Volume', width: COL_W[3], align: 'right' },
            { label: 'MDR', width: COL_W[4], align: 'right' },
            { label: 'Discount', width: COL_W[5], align: 'right' },
            { label: 'Expected', width: COL_W[6], align: 'right' },
            { label: 'Credited', width: COL_W[7], align: 'right' },
            { label: 'Variance', width: COL_W[8], align: 'right' },
            { label: 'Declared by', width: COL_W[9], align: 'left' },
            { label: 'Actions', width: COL_W[10], align: 'right' },
          ]}
          caption="Declared bank settlements compared with card and online volume"
          ariaLabel="Bank settlement register"
          empty={listed.length === 0}
          className="h-full"
        >
          <tbody>
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <FinanceEmptyState
                      icon={query.trim() !== '' ? SearchX : Landmark}
                      title={query.trim() !== '' ? 'No settlement matches your search' : 'No bank credit declared yet'}
                      description={
                        query.trim() !== ''
                          ? 'Try another bank, reference, note or settlement window, or clear the search to see every declared credit.'
                          : 'Declare what the bank paid in for a window and this table compares it with the card and online volume the till recorded. Nothing is fetched from a bank feed.'
                      }
                      action={
                        query.trim() !== '' ? (
                          <ActionIconBtn label="Clear settlement search" onClick={() => setQuery('')}>
                            <span>Clear search</span>
                          </ActionIconBtn>
                        ) : (
                          <ActionIconBtn
                            label="Declare the first bank credit"
                            tone="primary"
                            onClick={() => {
                              setStatus(null);
                              setDraft(emptyDraft());
                            }}
                          >
                            <Plus />
                            <span>Declare credit</span>
                          </ActionIconBtn>
                        )
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map((r) => (
                  <tr key={r.settlement.id} className={`${FINANCE_TABLE_ROW} text-center even:bg-muted/30`}>
                    <td className={`${FINANCE_TABLE_CELL} text-left`}>
                      <p className="whitespace-nowrap text-[12px] font-medium text-foreground">{windowLabel(r.settlement)}</p>
                      {r.settlement.note && (
                        <p className="truncate text-[11px] leading-tight text-muted-foreground" title={r.settlement.note}>
                          {r.settlement.note}
                        </p>
                      )}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-left`}>
                      <span className="block truncate text-foreground" title={r.settlement.bank}>
                        {r.settlement.bank}
                      </span>
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} truncate text-left font-mono text-[11px] text-muted-foreground`} title={r.settlement.reference}>
                      {r.settlement.reference}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-medium text-foreground`}>{money(r.volume)}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>{r.settlement.mdrPct}%</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-muted-foreground`}>{money(r.fee)}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums text-foreground`}>{money(r.expected)}</td>
                    <td className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-medium text-foreground`}>
                      {money(r.settlement.credited)}
                    </td>
                    <td
                      className={`${FINANCE_TABLE_CELL} text-right tabular-nums font-semibold ${
                        Math.abs(r.variance) < 0.01
                          ? 'text-muted-foreground'
                          : r.variance < 0
                            ? 'text-destructive'
                            : 'text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {Math.abs(r.variance) < 0.01 ? 'matched' : `${r.variance > 0 ? '+' : '−'}${money(Math.abs(r.variance))}`}
                    </td>
                    <td className={`${FINANCE_TABLE_CELL} truncate text-left text-muted-foreground`} title={r.settlement.by}>{r.settlement.by}</td>
                    <td className={FINANCE_TABLE_CELL}>
                      <ActionCell alwaysVisible className="justify-end gap-1 pr-0">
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
                          <Pencil />
                          <span>Edit</span>
                        </ActionIconBtn>
                        <ActionIconBtn label={`Remove the settlement ${r.settlement.reference}`} tone="danger" onClick={() => remove(r.settlement)}>
                          <Trash2 />
                          <span>Delete</span>
                        </ActionIconBtn>
                      </ActionCell>
                    </td>
                  </tr>
                ))
              )}
          </tbody>
        </FinanceTable>
      </FinancePanel>
    </div>
  );
}
