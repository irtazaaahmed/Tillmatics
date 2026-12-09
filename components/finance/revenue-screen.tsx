'use client';

// Finance ▸ Revenue — Daily Revenue Ledger, Analytics & Tender Mix, Channel Breakdown.
//
// Reads live data from `pos-store`, `inventory-store` (expenses), and `reservation-store`,
// using the exact same `lib/finance-rollup.ts` arithmetic as Overview.

import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  ChevronDown,
  ReceiptText,
  Scale,
  Search,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { AXIS_TICK, ChartTooltip, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
import { StatCard } from '@/components/reports/report-ui';
import { DateField } from '@/components/ui/date-field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button, EmptyPanel, Modal } from '@/components/inventory/inventory-ui';
import { RANGE_OPTIONS, RANGES, type RangeId } from '@/lib/dashboard-filters';
import { dayShort, pctChange, round } from '@/lib/expense-model';
import { registerExportProvider } from '@/lib/csv-export';
import { rollupByDay, sumRows, windowDays, type FinanceDayRow } from '@/lib/finance-rollup';
import { useExpenses } from '@/lib/inventory-store';
import { businessDateOf, formatMoney, usePosOrders, type PosOrder } from '@/lib/pos-store';
import { useReservations } from '@/lib/reservation-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';

/* -------------------------------- Constants ------------------------------- */

type View = 'ledger' | 'analytics' | 'channels';
type SortMode = 'desc' | 'asc' | 'highest' | 'active';

const VIEW_OPTIONS: { key: View; label: string }[] = [
  { key: 'ledger', label: 'Daily Ledger' },
  { key: 'analytics', label: 'Analytics & Mix' },
  { key: 'channels', label: 'Channels' },
];

const SORT_OPTIONS: { key: SortMode; label: string }[] = [
  { key: 'desc', label: 'Newest First' },
  { key: 'asc', label: 'Oldest First' },
  { key: 'highest', label: 'Highest Gross' },
  { key: 'active', label: 'Active Days Only' },
];

const LEDGER_COLS = [140, 90, 130, 115, 130, 120, 125, 130, 68];
const LEDGER_MIN_W = LEDGER_COLS.reduce((a, b) => a + b, 0);

const CHANNEL_COLS = [180, 100, 130, 140, 120, 140];
const CHANNEL_MIN_W = CHANNEL_COLS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

function fmtDay(iso: string): string {
  if (!iso) return '—';
  const ms = Date.parse(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function goToTab(tab: string) {
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
}

/* ---------------------------------- Root ---------------------------------- */

export default function RevenueScreen({ range }: { range: RangeId }) {
  const orders = usePosOrders();
  const expenses = useExpenses();
  const reservations = useReservations();

  const [view, setView] = useState<View>('ledger');
  const [viewOpen, setViewOpen] = useState(false);

  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortMode>('desc');
  const [sortOpen, setSortOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const [inspectDay, setInspectDay] = useState<FinanceDayRow | null>(null);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => windowDays(startOffset, endOffset), [startOffset, endOffset]);
  const prevDays = useMemo(
    () => windowDays(startOffset + days.length, endOffset + days.length),
    [startOffset, endOffset, days.length],
  );

  const liveOrders = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const rows = useMemo(
    () => rollupByDay(days, liveOrders, expenses, PAYROLL_EXPENSE_PREFIX),
    [days, liveOrders, expenses],
  );
  const totals = useMemo(() => sumRows(rows), [rows]);

  const previous = useMemo(
    () => sumRows(rollupByDay(prevDays, liveOrders, expenses, PAYROLL_EXPENSE_PREFIX)),
    [prevDays, liveOrders, expenses],
  );

  const inWindow = useMemo(() => new Set(days), [days]);

  // Filtered & sorted ledger rows
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (from && r.day < from) return false;
      if (to && r.day > to) return false;
      if (sort === 'active' && r.tickets === 0 && r.expenses === 0) return false;
      if (!q) return true;
      return r.day.includes(q) || dayShort(r.day).toLowerCase().includes(q) || fmtDay(r.day).toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (sort === 'asc') return a.day.localeCompare(b.day);
      if (sort === 'highest') return b.gross - a.gross || b.day.localeCompare(a.day);
      return b.day.localeCompare(a.day);
    });
  }, [rows, search, sort, from, to]);

  const filteredTotals = useMemo(() => sumRows(filteredRows), [filteredRows]);

  // Register context-aware CSV export for Revenue
  useEffect(() => {
    return registerExportProvider('fin-revenue', () => ({
      filename: `revenue-${view}-${range}`,
      headers: ['Day', 'Tickets', 'Gross Sales', 'Discounts', 'Collected', 'On Account', 'Expenses', 'Payroll', 'Net After Costs'],
      rows: filteredRows.map((r) => [
        r.day,
        r.tickets,
        r.gross,
        r.discounts,
        r.collected,
        r.onAccount,
        r.expenses,
        r.payroll,
        r.net,
      ]),
    }));
  }, [filteredRows, view, range]);

  // Day breakdown for Inspector modal (tender + channel split + avg ticket + cancelled leakage)
  const inspectDetail = useMemo(() => {
    if (!inspectDay) return null;
    const dayOrders = orders.filter((o) => businessDateOf(o.createdAt) === inspectDay.day);
    const active = dayOrders.filter((o) => o.status !== 'CANCELLED');
    const cancelled = dayOrders.filter((o) => o.status === 'CANCELLED');
    const cancelledVal = cancelled.reduce((s, o) => s + (o.total || 0), 0);
    const avgTicket = active.length > 0 ? round(inspectDay.gross / active.length) : 0;

    let cash = 0;
    let card = 0;
    let online = 0;
    let credit = 0;
    const channels: Record<string, { count: number; total: number }> = {
      'dine-in': { count: 0, total: 0 },
      takeaway: { count: 0, total: 0 },
      delivery: { count: 0, total: 0 },
    };
    for (const o of active) {
      const ch = o.orderType === 'takeaway' ? 'takeaway' : o.orderType === 'delivery' ? 'delivery' : 'dine-in';
      channels[ch].count += 1;
      channels[ch].total += o.total || 0;
      const cr = o.status === 'UNPAID' ? o.total || 0 : o.credit || 0;
      credit += cr;
      const paid = Math.max(0, (o.total || 0) - cr);
      if (o.paymentMethod === 'card') card += paid;
      else if (o.paymentMethod === 'online') online += paid;
      else cash += paid;
    }
    return { avgTicket, cancelledCount: cancelled.length, cancelledVal, cash, card, online, credit, channels };
  }, [inspectDay, orders]);

  // Tender mix for Analytics & Mix view
  const tenderMix = useMemo(() => {
    const inRange = liveOrders.filter((o) => inWindow.has(businessDateOf(o.createdAt)));
    let cash = 0;
    let card = 0;
    let online = 0;
    let onAccount = 0;
    for (const o of inRange) {
      if (o.status === 'UNPAID' || o.credit > 0) {
        onAccount += o.credit || o.total || 0;
        const paid = Math.max(0, (o.total || 0) - (o.credit || 0));
        if (paid > 0) cash += paid;
      } else if (o.paymentMethod === 'card') {
        card += o.total || 0;
      } else if (o.paymentMethod === 'online') {
        online += o.total || 0;
      } else if (o.paymentMethod === 'split') {
        const half = round((o.total || 0) / 2);
        cash += half;
        card += round((o.total || 0) - half);
      } else {
        cash += o.total || 0;
      }
    }
    return [
      { name: 'Cash', total: round(cash) },
      { name: 'Card', total: round(card) },
      { name: 'Online', total: round(online) },
      { name: 'On Account', total: round(onAccount) },
    ]
      .filter((t) => t.total > 0)
      .sort((a, b) => b.total - a.total);
  }, [liveOrders, inWindow]);

  // Channel breakdown + daily series (Dine-In, Takeaway, Delivery, Reservation)
  const channelRows = useMemo(() => {
    const inRange = liveOrders.filter((o) => inWindow.has(businessDateOf(o.createdAt)));
    const sortedDays = [...days].sort((a, b) => a.localeCompare(b));
    const keys: { key: PosOrder['orderType']; label: string }[] = [
      { key: 'dine-in', label: 'Dine-In' },
      { key: 'takeaway', label: 'Takeaway' },
      { key: 'delivery', label: 'Delivery' },
    ];

    const map = new Map<string, { tickets: number; gross: number; collected: number }>();
    const byTypeDay = new Map<string, Map<string, { gross: number; tickets: number }>>();
    for (const { key } of keys) byTypeDay.set(key, new Map());

    for (const o of inRange) {
      const slot = map.get(o.orderType) ?? { tickets: 0, gross: 0, collected: 0 };
      slot.tickets += 1;
      slot.gross = round(slot.gross + (o.total || 0));
      slot.collected = round(slot.collected + Math.max(0, (o.total || 0) - (o.credit || 0)));
      map.set(o.orderType, slot);

      const dKey = businessDateOf(o.createdAt);
      const dayMap = byTypeDay.get(o.orderType);
      if (dayMap) {
        const cur = dayMap.get(dKey) ?? { gross: 0, tickets: 0 };
        cur.gross = round(cur.gross + (o.total || 0));
        cur.tickets += 1;
        dayMap.set(dKey, cur);
      }
    }

    const activeRes = reservations.filter((r) => r.status !== 'Cancelled' && inWindow.has(r.date));
    const resKeys = new Set(activeRes.map((r) => `${r.date}|${r.tableNumber}`));
    const resDayMap = new Map<string, { gross: number; tickets: number }>();
    for (const r of activeRes) {
      const cur = resDayMap.get(r.date) ?? { gross: 0, tickets: 0 };
      cur.tickets += 1;
      resDayMap.set(r.date, cur);
    }
    let resGross = 0;
    let resCollected = 0;
    for (const o of inRange) {
      const dKey = businessDateOf(o.createdAt);
      if (o.orderType === 'dine-in' && o.tableNumber && resKeys.has(`${dKey}|${o.tableNumber}`)) {
        resGross = round(resGross + (o.total || 0));
        resCollected = round(resCollected + Math.max(0, (o.total || 0) - (o.credit || 0)));
        const cur = resDayMap.get(dKey) ?? { gross: 0, tickets: 0 };
        cur.gross = round(cur.gross + (o.total || 0));
        resDayMap.set(dKey, cur);
      }
    }

    const totalGross = inRange.reduce((s, o) => s + (o.total || 0), 0);
    const q = search.trim().toLowerCase();

    const all = [
      ...keys.map(({ key, label }) => {
        const s = map.get(key) ?? { tickets: 0, gross: 0, collected: 0 };
        const dayMap = byTypeDay.get(key)!;
        return {
          key: key as string,
          label,
          unit: s.tickets === 1 ? 'ticket' : 'tickets',
          tickets: s.tickets,
          avg: s.tickets > 0 ? round(s.gross / s.tickets) : 0,
          gross: s.gross,
          share: totalGross > 0 ? Math.round((s.gross / totalGross) * 100) : 0,
          collected: s.collected,
          daily: sortedDays.map((d) => {
            const pt = dayMap.get(d);
            return { day: dayShort(d), gross: Math.round(pt?.gross ?? 0), tickets: pt?.tickets ?? 0 };
          }),
        };
      }),
      {
        key: 'reservation',
        label: 'Reservation',
        unit: activeRes.length === 1 ? 'booking' : 'bookings',
        tickets: activeRes.length,
        avg: activeRes.length > 0 ? round(resGross / activeRes.length) : 0,
        gross: resGross,
        share: totalGross > 0 ? Math.round((resGross / totalGross) * 100) : 0,
        collected: resCollected,
        daily: sortedDays.map((d) => {
          const pt = resDayMap.get(d);
          return { day: dayShort(d), gross: Math.round(pt?.gross ?? 0), tickets: pt?.tickets ?? 0 };
        }),
      },
    ];

    return q ? all.filter((c) => c.label.toLowerCase().includes(q)) : all;
  }, [liveOrders, inWindow, days, reservations, search]);

  const chartRows = useMemo(
    () =>
      [...rows]
        .sort((a, b) => a.day.localeCompare(b.day))
        .map((r) => ({
          day: dayShort(r.day),
          iso: r.day,
          gross: Math.round(r.gross),
          net: Math.round(r.net),
        })),
    [rows],
  );

  const payrollTotal = rows.reduce((s, r) => s + r.payroll, 0);
  const collectionRate = totals.gross > 0 ? Math.round((totals.collected / totals.gross) * 100) : 0;
  const netMargin = totals.gross > 0 ? Math.round((totals.net / totals.gross) * 100) : 0;
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  const summarySteps = useMemo(
    () => [
      { label: 'Gross Sales', value: totals.gross, isBase: true },
      { label: 'Discounts', value: totals.discounts, isBase: false },
      { label: 'On Account', value: totals.onAccount, isBase: false },
      { label: 'Collected', value: totals.collected, isBase: true },
      { label: 'Payroll', value: payrollTotal, isBase: false },
      { label: 'Operating Expenses', value: Math.max(0, round(totals.expenses - payrollTotal)), isBase: false },
    ],
    [totals, payrollTotal],
  );

  const hasFilters = !!(search || from || to || sort !== 'desc');

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Gross Sales"
          value={formatMoney(totals.gross)}
          delta={pctChange(totals.gross, previous.gross)}
          positive={totals.gross >= previous.gross}
          hint={`${totals.tickets} tickets · ${rangeLabel}`}
          icon={TrendingUp}
        />
        <StatCard
          label="Collected"
          value={formatMoney(totals.collected)}
          delta={pctChange(totals.collected, previous.collected)}
          positive={totals.collected >= previous.collected}
          hint={`${collectionRate}% of gross taken at till`}
          icon={Wallet}
        />
        <StatCard
          label="On Account"
          value={formatMoney(totals.onAccount)}
          delta={pctChange(totals.onAccount, previous.onAccount)}
          positive={totals.onAccount <= previous.onAccount}
          hint="Billed out on customer credit"
          icon={Scale}
        />
        <StatCard
          label="Net After Costs"
          value={formatMoney(totals.net)}
          delta={pctChange(totals.net, previous.net)}
          positive={totals.net >= previous.net}
          hint={`${netMargin}% net margin · payroll ${formatMoney(payrollTotal)}`}
          icon={ReceiptText}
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
            placeholder={
              view === 'channels'
                ? 'Search channel (Dine-In, Takeaway, Delivery, Reservation)...'
                : 'Search day or date...'
            }
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* View Switcher Dropdown */}
        <Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{VIEW_OPTIONS.find((v) => v.key === view)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {VIEW_OPTIONS.map((v) => (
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

        {view === 'ledger' && (() => {
          const activeCount = (sort !== 'desc' ? 1 : 0) + (from ? 1 : 0) + (to ? 1 : 0);
          return (
            <Popover open={sortOpen} onOpenChange={setSortOpen}>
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
                className="z-[120] w-72 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-900">Filter &amp; Sort</span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSort('desc');
                        setFrom('');
                        setTo('');
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Sort Order</label>
                    <select
                      value={sort}
                      onChange={(e) => setSort(e.target.value as SortMode)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      <option value="desc">Newest First</option>
                      <option value="asc">Oldest First</option>
                      <option value="highest">Highest Gross</option>
                      <option value="active">Active Days Only</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">From</label>
                      <DateField value={from} onChange={setFrom} placeholder="From" ariaLabel="From date" className="h-9 w-full border-gray-200 text-xs" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-gray-500">To</label>
                      <DateField value={to} onChange={setTo} placeholder="To" ariaLabel="To date" className="h-9 w-full border-gray-200 text-xs" />
                    </div>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          );
        })()}
      </div>

      {/* Row 3: Active View */}
      {view === 'ledger' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filteredRows.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: LEDGER_MIN_W }}
            >
              <ColGroup widths={LEDGER_COLS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Day</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Tickets</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Gross Sales</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Discounts</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Collected</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">On Account</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Expenses</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Net After Costs</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={LEDGER_COLS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No matching days" />
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((r) => (
                    <tr key={r.day} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="font-semibold text-gray-900">{dayShort(r.day)}</p>
                        <p className="text-[10px] leading-tight text-gray-400">{r.day}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{r.tickets}</td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {formatMoney(r.gross)}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-500">
                        {r.discounts ? `−${formatMoney(r.discounts)}` : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-medium tabular-nums text-gray-900">
                        {formatMoney(r.collected)}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums">
                        {r.onAccount > 0 ? (
                          <span className="inline-flex items-center justify-center rounded-sm bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">
                            {formatMoney(r.onAccount)}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-600">
                        {r.expenses ? formatMoney(r.expenses) : '—'}
                      </td>
                      <td
                        className={`px-3 py-2.5 align-middle font-semibold tabular-nums ${
                          r.net < 0 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {formatMoney(r.net)}
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        <button
                          type="button"
                          onClick={() => setInspectDay(r)}
                          aria-label={`Inspect ${r.day}`}
                          title="Inspect day breakdown"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <img src="/link.png" alt="Inspect" className="h-4 w-4 object-contain" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {filteredRows.length > 0 && (
            <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
              <table
                data-erp-table="true"
                className="w-full border-collapse text-[12px]"
                style={{ tableLayout: 'fixed', minWidth: LEDGER_MIN_W }}
              >
                <ColGroup widths={LEDGER_COLS} />
                <tfoot className="font-semibold">
                  <tr className="tabular-nums">
                    <td className="text-gray-900">Period Total</td>
                    <td className="text-gray-700">{filteredTotals.tickets}</td>
                    <td className="text-gray-900">{formatMoney(filteredTotals.gross)}</td>
                    <td className="text-gray-500">
                      {filteredTotals.discounts ? `−${formatMoney(filteredTotals.discounts)}` : '—'}
                    </td>
                    <td className="text-gray-900">{formatMoney(filteredTotals.collected)}</td>
                    <td className="text-amber-700">
                      {filteredTotals.onAccount ? formatMoney(filteredTotals.onAccount) : '—'}
                    </td>
                    <td className="text-gray-700">{formatMoney(filteredTotals.expenses)}</td>
                    <td className={`font-bold ${filteredTotals.net < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                      {formatMoney(filteredTotals.net)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      ) : view === 'analytics' ? (
        <div className="grid min-h-0 flex-1 grid-rows-2 gap-4">
          {/* Row 1: Revenue vs Net Chart + Revenue Summary Table (50/50 split) */}
          <div className="grid min-h-0 grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Revenue vs Net Trend (Financial Overview style) */}
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm lg:col-span-6">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 pt-4 pb-3">
                <div className="flex flex-col">
                  <h3 className="text-sm font-semibold leading-5 text-gray-900">
                    Revenue vs Net Trend
                    {chartRows.length > 1 && (
                      <span className="ml-1.5 inline-block text-[11px] font-medium text-red-600">
                        ({chartRows[0].day} - {chartRows[chartRows.length - 1].day})
                      </span>
                    )}
                  </h3>
                  <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
                    Daily gross sales compared against net collected after costs
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[11px] font-semibold text-gray-500">
                  <span className="flex items-center gap-1.5">
                    <span className="h-3 w-2 rounded-full bg-black" />
                    Gross Sales
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="relative flex h-3 w-5 items-center">
                      <span className="h-[2px] w-full rounded-full bg-red-600" />
                      <span className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-red-600 bg-white" />
                    </span>
                    Net After Costs
                  </span>
                </div>
              </div>
              <div className="min-h-0 flex-1 w-full px-2 pb-2 pt-1 text-black sm:px-4">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <ComposedChart
                    data={chartRows}
                    margin={{ top: 12, right: 8, left: 8, bottom: 0 }}
                    barCategoryGap="16%"
                  >
                    <CartesianGrid
                      yAxisId="left"
                      strokeDasharray="3 5"
                      stroke="currentColor"
                      className="text-gray-100"
                      vertical={false}
                      syncWithTicks
                    />
                    <XAxis
                      dataKey="day"
                      tick={{ ...AXIS_TICK, fontWeight: 400 }}
                      axisLine={false}
                      tickLine={false}
                      dy={8}
                      interval="equidistantPreserveStart"
                      minTickGap={0}
                    />
                    <YAxis yAxisId="left" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                    <YAxis yAxisId="net" hide width={0} domain={['auto', 'auto']} padding={{ top: 6, bottom: 8 }} />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => (
                        <ChartTooltip
                          {...p}
                          nameMap={{ gross: 'Gross Sales', net: 'Net After Costs' }}
                          valueMap={{ gross: formatMoney, net: formatMoney }}
                        />
                      )}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="gross"
                      fill="currentColor"
                      radius={[3.2256, 3.2256, 0, 0]}
                      maxBarSize={32}
                      activeBar={{ fill: 'currentColor' }}
                    />
                    <Line
                      yAxisId="net"
                      type="monotone"
                      dataKey="net"
                      stroke="#dc2626"
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      dot={{ r: 3.5, fill: '#ffffff', stroke: '#dc2626', strokeWidth: 2 }}
                      activeDot={{ r: 5, fill: '#ffffff', stroke: '#dc2626', strokeWidth: 2 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Revenue & Collection Summary Table (detached gridded table) */}
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm lg:col-span-6">
              <div className="flex shrink-0 flex-col border-b border-gray-200 px-4 pt-4 pb-3">
                <h3 className="text-sm font-semibold leading-5 text-gray-900">Revenue &amp; Collection Summary</h3>
                <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
                  Step-by-step gross sales to net profit breakdown for {rangeLabel.toLowerCase()}
                </p>
              </div>
              <div className="flex min-h-0 flex-1 flex-col p-3">
                <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto rounded-lg border border-gray-200 bg-white">
                  <table role="grid" className="h-full w-full table-fixed border-collapse text-[12px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[11px] text-white/90 shadow-sm">
                        <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">Metric</th>
                        <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">% of Gross</th>
                        <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {summarySteps.map((step) => {
                        const pct =
                          totals.gross > 0
                            ? Math.min(100, Math.round((Math.abs(step.value) / totals.gross) * 100))
                            : 0;
                        return (
                          <tr key={step.label} className="transition-colors hover:bg-gray-50/70">
                            <td
                              className={`border-r border-gray-200 px-4 py-1.5 text-left ${
                                step.isBase ? 'font-medium text-gray-900' : 'text-gray-600'
                              }`}
                            >
                              {step.label}
                            </td>
                            <td className="border-r border-gray-200 px-4 py-1.5 text-left tabular-nums text-gray-500">
                              {pct}%
                            </td>
                            <td
                              className={`px-4 py-1.5 text-left tabular-nums ${
                                step.isBase
                                  ? 'font-semibold text-gray-900'
                                  : step.value > 0
                                  ? 'font-medium text-gray-900'
                                  : 'text-gray-500'
                              }`}
                            >
                              {formatMoney(step.value)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="sticky bottom-0 z-10 border-t border-gray-200 bg-gray-50 font-semibold">
                      <tr>
                        <td className="border-r border-gray-200 px-4 py-2 text-left text-gray-900">Net After Costs</td>
                        <td
                          className={`border-r border-gray-200 px-4 py-2 text-left tabular-nums ${
                            totals.net < 0 ? 'text-red-600' : 'text-emerald-600'
                          }`}
                        >
                          {netMargin}%
                        </td>
                        <td
                          className={`px-4 py-2 text-left tabular-nums ${
                            totals.net < 0 ? 'text-red-600' : 'text-gray-900'
                          }`}
                        >
                          {formatMoney(totals.net)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: Tender & Collection Mix (same height as Row 1, unified single container) */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
            <div className="flex shrink-0 flex-col border-b border-gray-200 px-4 pt-4 pb-3">
              <h3 className="text-sm font-semibold leading-5 text-gray-900">Tender &amp; Collection Mix</h3>
              <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
                Breakdown of till collections across Cash, Card, Online, and On Account
              </p>
            </div>
            {tenderMix.length === 0 ? (
              <div className="flex min-h-0 flex-1 items-center justify-center">
                <EmptyPanel icon={Wallet} title="No collections in this period" />
              </div>
            ) : (
              (() => {
                const palette = ['#111827', '#dc2626', '#374151', '#9ca3af'];
                const totalAll = tenderMix.reduce((s, t) => s + t.total, 0);
                const maxVal = Math.max(1, tenderMix[0]?.total ?? 1);
                return (
                  <div className="flex min-h-0 flex-1 flex-col items-center gap-8 px-8 py-3 md:flex-row">
                    {/* Left: Donut Chart */}
                    <div className="relative h-[250px] w-[250px] shrink-0">
                      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                        <PieChart>
                          <Pie
                            data={tenderMix}
                            dataKey="total"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius="62%"
                            outerRadius="92%"
                            paddingAngle={3}
                            cornerRadius={4}
                            strokeWidth={0}
                          >
                            {tenderMix.map((t, idx) => (
                              <Cell key={t.name} fill={palette[idx % palette.length]} />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#111827',
                              border: 'none',
                              borderRadius: 'var(--radius-sm)',
                              color: '#ffffff',
                              fontSize: '12px',
                              padding: '8px 12px',
                            }}
                            formatter={(val) => formatMoney(Number(val ?? 0))}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-gray-400">
                          Total
                        </span>
                        <span className="text-[17px] font-semibold tabular-nums text-gray-900">
                          {formatMoney(totalAll)}
                        </span>
                        <span className="text-[11px] text-gray-400">
                          {tenderMix.length} methods
                        </span>
                      </div>
                    </div>

                    {/* Right: Ranked Horizontal Bars */}
                    <div className="inv-no-scrollbar flex max-h-full min-h-0 w-full flex-1 flex-col overflow-y-auto">
                      <div className="my-auto divide-y divide-gray-100">
                        {tenderMix.map((t, idx) => {
                          const pct = totalAll > 0 ? Math.round((t.total / totalAll) * 100) : 0;
                          const color = palette[idx % palette.length];
                          return (
                            <div
                              key={t.name}
                              className="grid grid-cols-[190px_1fr_56px_100px] items-center gap-6 py-2.5 text-[12px]"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-sm"
                                  style={{ backgroundColor: color }}
                                />
                                <span className="truncate font-medium text-gray-900">{t.name}</span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${Math.max(4, Math.round((t.total / maxVal) * 100))}%`,
                                    backgroundColor: color,
                                  }}
                                />
                              </div>
                              <span className="text-right text-[11px] tabular-nums text-gray-500">
                                {pct}%
                              </span>
                              <span className="text-right font-semibold tabular-nums text-gray-900">
                                {formatMoney(t.total)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        </div>
      ) : (
        /* 4 Channel Charts (2×2 equal-height grid: Dine-In, Takeaway, Delivery, Reservation) */
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-2 md:grid-rows-2">
          {channelRows.map((c) => {
            const hasData = c.daily.some((d) => d.gross > 0 || d.tickets > 0);
            return (
              <div
                key={c.key}
                className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm"
              >
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 pt-4 pb-3">
                  <div className="flex flex-col">
                    <h3 className="text-sm font-semibold leading-5 text-gray-900">
                      {c.label}
                      {c.daily.length > 1 && (
                        <span className="ml-1.5 inline-block text-[11px] font-medium text-red-600">
                          ({c.daily[0].day} - {c.daily[c.daily.length - 1].day})
                        </span>
                      )}
                    </h3>
                    <p className="text-[11px] font-light leading-[16.5px] text-gray-500">
                      {formatMoney(c.gross)} ({c.share}%) · {c.tickets} {c.unit} · Avg {formatMoney(c.avg)}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-[11px] font-semibold text-gray-500">
                    <span className="flex items-center gap-1.5">
                      <span className="h-3 w-2 rounded-full bg-black" />
                      Sales
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="relative flex h-3 w-5 items-center">
                        <span className="h-[2px] w-full rounded-full bg-red-600" />
                        <span className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-red-600 bg-white" />
                      </span>
                      {c.key === 'reservation' ? 'Bookings' : 'Tickets'}
                    </span>
                  </div>
                </div>
                <div className="min-h-0 flex-1 w-full px-2 pb-2 pt-1 text-black sm:px-4">
                  {!hasData ? (
                    <div className="flex h-full items-center justify-center text-xs text-gray-400">
                      No {c.label.toLowerCase()} sales in this period
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                      <ComposedChart
                        data={c.daily}
                        margin={{ top: 12, right: 8, left: 8, bottom: 0 }}
                        barCategoryGap="16%"
                      >
                        <CartesianGrid
                          yAxisId="left"
                          strokeDasharray="3 5"
                          stroke="currentColor"
                          className="text-gray-100"
                          vertical={false}
                          syncWithTicks
                        />
                        <XAxis
                          dataKey="day"
                          tick={{ ...AXIS_TICK, fontWeight: 400 }}
                          axisLine={false}
                          tickLine={false}
                          dy={8}
                          interval="equidistantPreserveStart"
                          minTickGap={0}
                        />
                        <YAxis yAxisId="left" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                        <YAxis yAxisId="tickets" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                        <Tooltip
                          cursor={TOOLTIP_CURSOR}
                          content={(p) => (
                            <ChartTooltip
                              {...p}
                              nameMap={{ gross: 'Gross Sales', tickets: c.key === 'reservation' ? 'Bookings' : 'Tickets' }}
                              valueMap={{ gross: formatMoney, tickets: (v) => String(v) }}
                            />
                          )}
                        />
                        <Bar
                          yAxisId="left"
                          dataKey="gross"
                          fill="currentColor"
                          radius={[3.2256, 3.2256, 0, 0]}
                          maxBarSize={28}
                          activeBar={{ fill: 'currentColor' }}
                        />
                        <Line
                          yAxisId="tickets"
                          type="monotone"
                          dataKey="tickets"
                          stroke="#dc2626"
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          dot={{ r: 3.5, fill: '#ffffff', stroke: '#dc2626', strokeWidth: 2 }}
                          activeDot={{ r: 5, fill: '#ffffff', stroke: '#dc2626', strokeWidth: 2 }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Day Revenue Inspector Modal */}
      {inspectDay && (
        <Modal
          open={!!inspectDay}
          onClose={() => setInspectDay(null)}
          title={`Revenue · ${fmtDay(inspectDay.day)}`}
          subtitle={`${inspectDay.tickets} tickets recorded on ${inspectDay.day}`}
          maxWidth="max-w-lg"
          footer={
            <>
              <Button variant="secondary" onClick={() => setInspectDay(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  setInspectDay(null);
                  goToTab('order-history');
                }}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                Order History
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard compact label="Gross Sales" value={formatMoney(inspectDay.gross)} delta="" positive />
              <StatCard compact label="Avg Ticket" value={formatMoney(inspectDetail?.avgTicket ?? 0)} delta="" positive />
              <StatCard
                compact
                label="Void / Cancelled"
                value={inspectDetail?.cancelledCount ? `${inspectDetail.cancelledCount} (${formatMoney(inspectDetail.cancelledVal)})` : '0'}
                delta=""
                positive={(inspectDetail?.cancelledCount ?? 0) === 0}
              />
              <StatCard
                compact
                label="Net After Costs"
                value={formatMoney(inspectDay.net)}
                delta=""
                positive={inspectDay.net >= 0}
                valueClassName={inspectDay.net < 0 ? 'text-red-600' : 'text-emerald-700'}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="overflow-hidden rounded-lg border border-gray-200">
                <div className="border-b border-gray-100 bg-gray-50/70 px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                  Day P&L & Collection
                </div>
                <div className="divide-y divide-gray-100 text-[12px]">
                  {[
                    { label: 'Tickets', val: String(inspectDay.tickets) },
                    { label: 'Discounts', val: inspectDay.discounts ? `−${formatMoney(inspectDay.discounts)}` : formatMoney(0) },
                    { label: 'Collected at Till', val: formatMoney(inspectDay.collected) },
                    { label: 'On Account (Credit)', val: formatMoney(inspectDay.onAccount) },
                    { label: 'Operating Expenses', val: formatMoney(inspectDay.expenses) },
                    { label: 'Payroll Slice', val: formatMoney(inspectDay.payroll) },
                  ].map((item) => (
                    <div key={item.label} className="flex items-center justify-between px-3.5 py-2">
                      <span className="text-gray-600">{item.label}</span>
                      <span className="font-semibold tabular-nums text-gray-900">{item.val}</span>
                    </div>
                  ))}
                </div>
              </div>

              {inspectDetail && (
                <div className="space-y-3">
                  <div className="overflow-hidden rounded-lg border border-gray-200">
                    <div className="border-b border-gray-100 bg-gray-50/70 px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                      Tender Split
                    </div>
                    <div className="divide-y divide-gray-100 text-[12px]">
                      {[
                        { label: 'Cash', val: inspectDetail.cash },
                        { label: 'Card', val: inspectDetail.card },
                        { label: 'Online', val: inspectDetail.online },
                        { label: 'On Account', val: inspectDetail.credit },
                      ].map((t) => (
                        <div key={t.label} className="flex items-center justify-between px-3.5 py-2">
                          <span className="text-gray-600">{t.label}</span>
                          <span className="font-semibold tabular-nums text-gray-900">{formatMoney(t.val)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="overflow-hidden rounded-lg border border-gray-200">
                    <div className="border-b border-gray-100 bg-gray-50/70 px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                      Channel Split
                    </div>
                    <div className="divide-y divide-gray-100 text-[12px]">
                      {[
                        { label: 'Dine-In', data: inspectDetail.channels['dine-in'] },
                        { label: 'Takeaway', data: inspectDetail.channels.takeaway },
                        { label: 'Delivery', data: inspectDetail.channels.delivery },
                      ].map((ch) => (
                        <div key={ch.label} className="flex items-center justify-between px-3.5 py-2">
                          <span className="text-gray-600">
                            {ch.label} <span className="text-gray-400">({ch.data.count})</span>
                          </span>
                          <span className="font-semibold tabular-nums text-gray-900">{formatMoney(ch.data.total)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
