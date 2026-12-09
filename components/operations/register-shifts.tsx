'use client';

// Finance ▸ Cash-up — Register Shift Sessions, Cash Movements, Blind Count & Z-Report Reconciliation.

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Banknote,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  Lock,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Wallet,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  addMovement,
  CASH_DENOMINATIONS,
  closeShift,
  denominationTotal,
  expectedCashOf,
  movementTotals,
  openShift,
  reconcileShift,
  salesForShift,
  useRegisterShifts,
  type DenominationCount,
  type MovementType,
  type RegisterShift,
  type ShiftStatus,
} from '@/lib/shift-store';
import { formatMoney, usePosOrders, usePosShiftDefinitions } from '@/lib/pos-store';
import { useStaff } from '@/lib/staff-store';
import { canApprove, useSession } from '@/lib/session-store';
import { fullName } from '@/components/staff/staff-data';
import { round } from '@/lib/expense-model';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

type StatusFilter = 'ALL' | ShiftStatus;
type VarianceFilter = 'all' | 'variance' | 'exact';
type CashupView = 'shifts' | 'cashiers';

const STATUS_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: 'ALL', label: 'All Shifts' },
  { key: 'OPEN', label: 'Open' },
  { key: 'CLOSED', label: 'Closed' },
  { key: 'RECONCILED', label: 'Reconciled' },
];

const VARIANCE_OPTIONS: { key: VarianceFilter; label: string }[] = [
  { key: 'all', label: 'All Variances' },
  { key: 'variance', label: 'Over / Short Only' },
  { key: 'exact', label: 'Exact Match' },
];

const CASHIER_COL_WIDTHS = [200, 95, 130, 130, 120, 130, 130];
const CASHIER_TABLE_MIN_W = CASHIER_COL_WIDTHS.reduce((a, b) => a + b, 0);

const STATUS_LABEL: Record<ShiftStatus, string> = {
  OPEN: 'Open',
  CLOSED: 'Closed',
  RECONCILED: 'Reconciled',
};

const STATUS_TONE: Record<ShiftStatus, string> = {
  OPEN: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  CLOSED: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  RECONCILED: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
};

const COL_WIDTHS = [110, 145, 130, 115, 115, 115, 115, 110, 105, 96];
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

export const formatRs = (n: number) => formatMoney(Math.round(Math.abs(n)));

const fmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
const fmtTime = (ts: number) =>
  new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/* ---------------------------------- Root ---------------------------------- */

export default function RegisterShifts() {
  const shifts = useRegisterShifts();
  const orders = usePosOrders();
  const defs = usePosShiftDefinitions();
  const staff = useStaff();
  const session = useSession();
  const { push } = useToast();

  const canManage = !session || canApprove(session.role);

  const [search, setSearch] = useState('');
  const [view, setView] = useState<CashupView>('shifts');
  const [viewOpen, setViewOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [statusOpen, setStatusOpen] = useState(false);
  const [varianceFilter, setVarianceFilter] = useState<VarianceFilter>('all');
  const [varianceOpen, setVarianceOpen] = useState(false);

  const [openModal, setOpenModal] = useState(false);
  const [moveModal, setMoveModal] = useState<RegisterShift | null>(null);
  const [closeModal, setCloseModal] = useState<RegisterShift | null>(null);
  const [inspectShift, setInspectShift] = useState<RegisterShift | null>(null);

  const activeShift = useMemo(() => shifts.find((s) => s.status === 'OPEN') ?? null, [shifts]);

  // Listen to header actions from admin-panel
  useEffect(() => {
    const onOpen = () => {
      if (activeShift) {
        setInspectShift(activeShift);
      } else {
        setOpenModal(true);
      }
    };
    const onMove = () => {
      if (activeShift) setMoveModal(activeShift);
      else push('Open a register shift first to record a cash movement.');
    };
    const onClose = () => {
      if (activeShift) setCloseModal(activeShift);
      else push('No open shift to close.');
    };
    window.addEventListener('pos:cashup-open', onOpen as EventListener);
    window.addEventListener('pos:cashup-movement', onMove as EventListener);
    window.addEventListener('pos:cashup-close', onClose as EventListener);
    return () => {
      window.removeEventListener('pos:cashup-open', onOpen as EventListener);
      window.removeEventListener('pos:cashup-movement', onMove as EventListener);
      window.removeEventListener('pos:cashup-close', onClose as EventListener);
    };
  }, [activeShift, push]);

  const enriched = useMemo(() => {
    return shifts.map((s) => {
      const liveSales = s.status === 'OPEN' ? salesForShift(orders, s) : null;
      const cashSales = s.status === 'OPEN' ? liveSales!.cash : (s.cashSales ?? 0);
      const grossSales = s.status === 'OPEN' ? liveSales!.gross : (s.grossSales ?? 0);
      const cardSales = s.status === 'OPEN' ? liveSales!.card : (s.cardSales ?? 0);
      const onlineSales = s.status === 'OPEN' ? liveSales!.online : (s.onlineSales ?? 0);
      const orderCount = s.status === 'OPEN' ? liveSales!.orderCount : (s.orderCount ?? 0);
      const expected =
        s.status === 'OPEN'
          ? expectedCashOf(s.openingFloat, cashSales, s.movements)
          : (s.expectedCash ?? expectedCashOf(s.openingFloat, cashSales, s.movements));
      const counted = s.status === 'OPEN' ? null : (s.countedCash ?? 0);
      const variance = s.status === 'OPEN' ? null : (s.variance ?? (counted! - expected));
      return {
        shift: s,
        cashSales: round(cashSales),
        grossSales: round(grossSales),
        cardSales: round(cardSales),
        onlineSales: round(onlineSales),
        orderCount,
        expected: round(expected),
        counted: counted !== null ? round(counted) : null,
        variance: variance !== null ? round(variance) : null,
      };
    });
  }, [shifts, orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ shift: s, variance }) => {
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (varianceFilter === 'variance' && (variance === null || variance === 0)) return false;
      if (varianceFilter === 'exact' && (variance === null || variance !== 0)) return false;
      if (!q) return true;
      return [s.number, s.cashierName ?? s.cashier, s.period, s.status].some((v) =>
        String(v ?? '').toLowerCase().includes(q),
      );
    });
  }, [enriched, statusFilter, varianceFilter, search]);

  const cashierSummary = useMemo(() => {
    const map = new Map<
      string,
      { name: string; shifts: number; closed: number; cashSales: number; expected: number; variance: number; discrepancyShifts: number }
    >();
    const q = search.trim().toLowerCase();
    for (const r of enriched) {
      const name = r.shift.cashierName ?? r.shift.cashier ?? 'Unknown';
      const cur = map.get(name) ?? {
        name,
        shifts: 0,
        closed: 0,
        cashSales: 0,
        expected: 0,
        variance: 0,
        discrepancyShifts: 0,
      };
      cur.shifts += 1;
      cur.cashSales = round(cur.cashSales + r.cashSales);
      cur.expected = round(cur.expected + r.expected);
      if (r.variance !== null) {
        cur.closed += 1;
        cur.variance = round(cur.variance + r.variance);
        if (r.variance !== 0) cur.discrepancyShifts += 1;
      }
      map.set(name, cur);
    }
    return [...map.values()]
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance) || b.shifts - a.shifts);
  }, [enriched, search]);

  useEffect(() => {
    return registerExportProvider('register-cashup', () => {
      if (view === 'cashiers') {
        return {
          filename: 'cashup-cashier-variance',
          headers: ['Cashier', 'Shifts', 'Cash Sales', 'Expected Cash', 'Discrepancy Shifts', 'Cumulative Variance', 'Avg Variance'],
          rows: cashierSummary.map((c) => [
            c.name,
            c.shifts,
            c.cashSales,
            c.expected,
            c.discrepancyShifts,
            c.variance,
            c.closed > 0 ? round(c.variance / c.closed) : 0,
          ]),
        };
      }
      return {
        filename: 'register-cashup-shifts',
        headers: ['Shift #', 'Opened', 'Cashier', 'Window', 'Opening Float', 'Cash Sales', 'Card Sales', 'Online Sales', 'Expected', 'Counted', 'Variance', 'Status'],
        rows: filtered.map((r) => [
          r.shift.number,
          new Date(r.shift.openedAt).toISOString().slice(0, 16).replace('T', ' '),
          r.shift.cashierName ?? r.shift.cashier,
          r.shift.period,
          r.shift.openingFloat,
          r.cashSales,
          r.cardSales,
          r.onlineSales,
          r.expected,
          r.counted ?? '',
          r.variance ?? '',
          STATUS_LABEL[r.shift.status],
        ]),
      };
    });
  }, [filtered, cashierSummary, view]);

  const kpis = useMemo(() => {
    const activeRow = enriched.find((r) => r.shift.status === 'OPEN');
    const totalGross = round(enriched.reduce((s, r) => s + r.grossSales, 0));
    const totalExpected = activeRow
      ? activeRow.expected
      : round(enriched.reduce((s, r) => s + r.expected, 0));
    const totalVariance = round(
      enriched.reduce((s, r) => s + (r.variance ?? 0), 0),
    );
    const pendingRec = enriched.filter((r) => r.shift.status === 'CLOSED').length;
    return { activeRow, totalGross, totalExpected, totalVariance, pendingRec };
  }, [enriched]);

  const filteredTotals = useMemo(
    () => ({
      opening: round(filtered.reduce((s, r) => s + r.shift.openingFloat, 0)),
      cashSales: round(filtered.reduce((s, r) => s + r.cashSales, 0)),
      expected: round(filtered.reduce((s, r) => s + r.expected, 0)),
      counted: round(filtered.reduce((s, r) => s + (r.counted ?? 0), 0)),
      variance: round(filtered.reduce((s, r) => s + (r.variance ?? 0), 0)),
    }),
    [filtered],
  );

  // Keep inspected shift fresh after actions
  const inspectedRow = useMemo(
    () => (inspectShift ? enriched.find((r) => r.shift.id === inspectShift.id) ?? null : null),
    [inspectShift, enriched],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Register Status"
          value={kpis.activeRow ? `Open · ${kpis.activeRow.shift.number}` : 'Closed'}
          delta=""
          positive={!!kpis.activeRow}
          hint={
            kpis.activeRow
              ? `${kpis.activeRow.shift.cashierName ?? kpis.activeRow.shift.cashier} · ${kpis.activeRow.shift.period}`
              : 'Click + Open Shift to start till'
          }
          icon={Wallet}
        />
        <StatCard
          label={kpis.activeRow ? 'Live Expected Cash' : 'Total Expected Cash'}
          value={formatMoney(kpis.totalExpected)}
          delta=""
          positive
          hint={kpis.activeRow ? 'Opening float + cash sales ± moves' : `${shifts.length} shifts recorded`}
          icon={Banknote}
        />
        <StatCard
          label="Register Gross Sales"
          value={formatMoney(kpis.totalGross)}
          delta=""
          positive
          hint={`${kpis.pendingRec} closed shift${kpis.pendingRec === 1 ? '' : 's'} awaiting reconcile`}
          icon={CircleDollarSign}
        />
        <StatCard
          label="Cumulative Variance"
          value={`${kpis.totalVariance > 0 ? '+' : ''}${formatMoney(kpis.totalVariance)}`}
          delta=""
          positive={kpis.totalVariance === 0}
          hint={kpis.totalVariance === 0 ? 'Drawer balanced' : 'Counted minus expected across closed shifts'}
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
            placeholder="Search shift #, cashier, or shift window..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{view === 'cashiers' ? 'Cashier Variance' : 'Shift Ledger'}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${viewOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                { key: 'shifts', label: 'Shift Ledger' },
                { key: 'cashiers', label: 'Cashier Variance' },
              ] as const
            ).map((v) => (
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

        {view === 'shifts' && (() => {
          const activeCount = (statusFilter !== 'ALL' ? 1 : 0) + (varianceFilter !== 'all' ? 1 : 0);
          return (
            <Popover open={statusOpen} onOpenChange={setStatusOpen}>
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
                  <span className="text-xs font-semibold text-gray-900">Filter Shifts</span>
                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter('ALL');
                        setVarianceFilter('all');
                      }}
                      className="text-[11px] font-medium text-gray-500 hover:text-gray-900"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Shift Status</label>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                      className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-gray-500">Variance</label>
                    <select
                      value={varianceFilter}
                      onChange={(e) => setVarianceFilter(e.target.value as VarianceFilter)}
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
      </div>

      {/* Row 3: Clean ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        {view === 'cashiers' ? (
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${cashierSummary.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: CASHIER_TABLE_MIN_W }}
            >
              <ColGroup widths={CASHIER_COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Cashier</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Shifts</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Cash Sales</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Expected Cash</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Over/Short Shifts</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Cumulative Variance</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Avg Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {cashierSummary.length === 0 ? (
                  <tr>
                    <td colSpan={CASHIER_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No cashier variance data" />
                    </td>
                  </tr>
                ) : (
                  cashierSummary.map((c) => {
                    const avg = c.closed > 0 ? round(c.variance / c.closed) : 0;
                    return (
                      <tr key={c.name} className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle font-semibold text-gray-900">{c.name}</td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{c.shifts}</td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">{formatMoney(c.cashSales)}</td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">{formatMoney(c.expected)}</td>
                        <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                          {c.discrepancyShifts} / {c.closed}
                        </td>
                        <td
                          className={`px-3 py-2.5 align-middle font-semibold tabular-nums ${
                            c.variance < 0 ? 'text-red-600' : c.variance > 0 ? 'text-emerald-700' : 'text-gray-600'
                          }`}
                        >
                          {c.variance > 0 ? '+' : ''}
                          {formatMoney(c.variance)}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle tabular-nums text-gray-700">
                          {avg > 0 ? '+' : ''}
                          {formatMoney(avg)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
        <>
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Shift</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Cashier</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Window</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Opening Float</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Cash Sales</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Expected</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Counted</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Variance</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No register shifts found" />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const s = r.shift;
                  return (
                    <tr key={s.id} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="font-mono text-[11px] font-semibold text-gray-900">{s.number}</p>
                        <p className="text-[10px] leading-tight text-gray-400">{fmtDate(s.openedAt)}</p>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <p className="truncate font-semibold text-gray-900">{s.cashierName ?? s.cashier}</p>
                        <p className="text-[10px] leading-tight text-gray-400">
                          {fmtTime(s.openedAt)}
                          {s.closedAt ? ` – ${fmtTime(s.closedAt)}` : ' – Live'}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                          {s.period}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {formatMoney(s.openingFloat)}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-900">
                        {formatMoney(r.cashSales)}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-medium tabular-nums text-gray-900">
                        {formatMoney(r.expected)}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {r.counted !== null ? formatMoney(r.counted) : '—'}
                      </td>
                      <td
                        className={`px-3 py-2.5 align-middle font-semibold tabular-nums ${
                          r.variance === null
                            ? 'text-gray-400'
                            : r.variance < 0
                            ? 'text-red-600'
                            : r.variance > 0
                            ? 'text-emerald-700'
                            : 'text-gray-600'
                        }`}
                      >
                        {r.variance === null
                          ? '—'
                          : `${r.variance > 0 ? '+' : ''}${formatMoney(r.variance)}`}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATUS_TONE[s.status]}`}
                        >
                          {STATUS_LABEL[s.status]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        <div className="inline-flex items-center justify-end gap-1">
                          {s.status === 'CLOSED' && canManage && (
                            <button
                              type="button"
                              onClick={() => {
                                reconcileShift(s.id, session?.staffId, session?.name ?? 'Manager');
                                push(`Reconciled & locked shift ${s.number}`);
                              }}
                              title="Quick reconcile & lock shift"
                              aria-label={`Reconcile shift ${s.number}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-50"
                            >
                              <ShieldCheck className="h-4 w-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setInspectShift(s)}
                            aria-label={`Inspect shift ${s.number}`}
                            title="View Z-report & actions"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                          >
                            <img src="/link.png" alt="Inspect" className="h-4 w-4 object-contain" />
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
                  <td className="text-gray-700">{formatMoney(filteredTotals.opening)}</td>
                  <td className="text-gray-900">{formatMoney(filteredTotals.cashSales)}</td>
                  <td className="text-gray-900">{formatMoney(filteredTotals.expected)}</td>
                  <td className="text-gray-700">{formatMoney(filteredTotals.counted)}</td>
                  <td
                    className={
                      filteredTotals.variance < 0
                        ? 'text-red-600'
                        : filteredTotals.variance > 0
                        ? 'text-emerald-700'
                        : 'text-gray-700'
                    }
                  >
                    {filteredTotals.variance > 0 ? '+' : ''}
                    {formatMoney(filteredTotals.variance)}
                  </td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        </>
        )}
      </div>

      {/* Open Shift Modal */}
      {openModal && (
        <OpenShiftModal
          defs={defs.map((d) => d.name)}
          staff={staff.filter((m) => m.status === 'active').map((m) => ({ id: m.id, name: fullName(m) }))}
          defaultCashierId={session?.staffId ?? staff[0]?.id ?? 'admin'}
          defaultCashierName={session?.name ?? (staff[0] ? fullName(staff[0]) : 'Manager')}
          onClose={() => setOpenModal(false)}
          onSubmit={(data) => {
            openShift({
              period: data.period,
              openingFloat: data.openingFloat,
              cashierId: data.cashierId,
              cashierName: data.cashierName,
              note: data.note,
            });
            push(`Opened register shift (${data.period})`);
            setOpenModal(false);
          }}
        />
      )}

      {/* Cash Movement Modal */}
      {moveModal && (
        <CashMovementModal
          shift={moveModal}
          onClose={() => setMoveModal(null)}
          onSubmit={(type, amount, reason) => {
            addMovement(moveModal.id, {
              type,
              amount,
              reason,
              byId: session?.staffId,
              byName: session?.name ?? 'Manager',
            });
            push(`Recorded ${type} of ${formatMoney(amount)}`);
            setMoveModal(null);
          }}
        />
      )}

      {/* Close & Blind Count Modal */}
      {closeModal && (
        <CloseShiftModal
          shift={closeModal}
          sales={salesForShift(orders, closeModal)}
          onClose={() => setCloseModal(null)}
          onSubmit={(counted, note, denoms, usedDenoms) => {
            const s = salesForShift(orders, closeModal);
            closeShift(closeModal.id, s, counted, note, {
              closedById: session?.staffId,
              denominations: usedDenoms ? denoms : undefined,
              countedFromDenoms: usedDenoms,
            });
            push(`Closed shift ${closeModal.number}`);
            setCloseModal(null);
          }}
        />
      )}

      {/* Shift Z-Report & Reconcile Modal */}
      {inspectedRow && (
        <Modal
          open={!!inspectedRow}
          onClose={() => setInspectShift(null)}
          title={`Z-Report · ${inspectedRow.shift.number}`}
          subtitle={`${inspectedRow.shift.cashierName ?? inspectedRow.shift.cashier} · ${inspectedRow.shift.period} · ${STATUS_LABEL[inspectedRow.shift.status]}`}
          maxWidth="max-w-xl"
          footer={
            <>
              <Button variant="secondary" onClick={() => setInspectShift(null)}>
                Close
              </Button>
              {inspectedRow.shift.status === 'OPEN' && (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const s = inspectedRow.shift;
                      setInspectShift(null);
                      setMoveModal(s);
                    }}
                  >
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                    Cash Movement
                  </Button>
                  <Button
                    onClick={() => {
                      const s = inspectedRow.shift;
                      setInspectShift(null);
                      setCloseModal(s);
                    }}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Close Shift
                  </Button>
                </>
              )}
              {inspectedRow.shift.status === 'CLOSED' && canManage && (
                <Button
                  onClick={() => {
                    reconcileShift(inspectedRow.shift.id, session?.staffId, session?.name ?? 'Manager');
                    push(`Reconciled & locked shift ${inspectedRow.shift.number}`);
                  }}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Reconcile &amp; Lock
                </Button>
              )}
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Expected Cash</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {formatMoney(inspectedRow.expected)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Counted</p>
                <p className="mt-1 text-base font-bold tabular-nums text-gray-900">
                  {inspectedRow.counted !== null ? formatMoney(inspectedRow.counted) : 'Live'}
                </p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Variance</p>
                <p
                  className={`mt-1 text-base font-bold tabular-nums ${
                    inspectedRow.variance === null
                      ? 'text-gray-400'
                      : inspectedRow.variance < 0
                      ? 'text-red-600'
                      : inspectedRow.variance > 0
                      ? 'text-emerald-700'
                      : 'text-gray-900'
                  }`}
                >
                  {inspectedRow.variance === null
                    ? '—'
                    : `${inspectedRow.variance > 0 ? '+' : ''}${formatMoney(inspectedRow.variance)}`}
                </p>
              </div>
            </div>

            {(() => {
              const mv = movementTotals(inspectedRow.shift.movements);
              return (
                <div className="overflow-hidden rounded-lg border border-gray-200">
                  <div className="divide-y divide-gray-100 text-[12px]">
                    {[
                      { label: 'Opening Float', val: formatMoney(inspectedRow.shift.openingFloat) },
                      { label: `Cash Sales (${inspectedRow.orderCount} orders)`, val: formatMoney(inspectedRow.cashSales) },
                      { label: 'Card Sales', val: formatMoney(inspectedRow.cardSales) },
                      { label: 'Online Sales', val: formatMoney(inspectedRow.onlineSales) },
                      { label: 'Cash Drops & Payouts', val: `−${formatMoney(mv.drops + mv.payouts)}` },
                      { label: 'Cash Top-ups', val: `+${formatMoney(mv.cashIns)}` },
                    ].map((row) => (
                      <div key={row.label} className="flex items-center justify-between px-4 py-2">
                        <span className="text-gray-500">{row.label}</span>
                        <span className="font-semibold tabular-nums text-gray-900">{row.val}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {inspectedRow.shift.denominations && Object.values(inspectedRow.shift.denominations).some((v) => v > 0) && (
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                  Denomination Tally ({formatMoney(denominationTotal(inspectedRow.shift.denominations))})
                </p>
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-gray-200 bg-gray-50/50 p-3 text-xs sm:grid-cols-4">
                  {CASH_DENOMINATIONS.filter((d) => (inspectedRow.shift.denominations?.[d.key] ?? 0) > 0).map((d) => {
                    const qty = inspectedRow.shift.denominations?.[d.key] ?? 0;
                    return (
                      <div key={d.key} className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-2.5 py-1.5">
                        <span className="text-gray-500">{d.label} × {qty}</span>
                        <span className="font-semibold tabular-nums text-gray-900">{formatMoney(qty * d.value)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {(inspectedRow.shift.closeNote || inspectedRow.shift.reconciledByName) && (
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3.5 py-2.5 text-xs text-gray-700 space-y-1">
                {inspectedRow.shift.closeNote && (
                  <p>
                    <span className="font-semibold text-gray-900">Close Note:</span> {inspectedRow.shift.closeNote}
                  </p>
                )}
                {inspectedRow.shift.reconciledByName && (
                  <p className="text-gray-500">
                    Reconciled &amp; locked by <span className="font-medium text-gray-900">{inspectedRow.shift.reconciledByName}</span>
                    {inspectedRow.shift.reconciledAt ? ` on ${fmtDate(inspectedRow.shift.reconciledAt)} ${fmtTime(inspectedRow.shift.reconciledAt)}` : ''}
                  </p>
                )}
              </div>
            )}

            {inspectedRow.shift.movements.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                  Drawer Movements ({inspectedRow.shift.movements.length})
                </p>
                <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-[12px]">
                  {inspectedRow.shift.movements.map((m) => (
                    <div key={m.id} className="flex items-center justify-between px-3.5 py-2">
                      <div>
                        <span className="font-medium capitalize text-gray-900">{m.type}</span>
                        <span className="ml-2 text-gray-500">{m.reason}</span>
                      </div>
                      <span className="font-semibold tabular-nums text-gray-900">{formatMoney(m.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

/* --------------------------------- Modals --------------------------------- */

function OpenShiftModal({
  defs,
  staff,
  defaultCashierId,
  defaultCashierName,
  onClose,
  onSubmit,
}: {
  defs: string[];
  staff: { id: string; name: string }[];
  defaultCashierId: string;
  defaultCashierName: string;
  onClose: () => void;
  onSubmit: (data: { period: string; openingFloat: number; cashierId: string; cashierName: string; note: string }) => void;
}) {
  const periods = defs.length > 0 ? defs : ['Morning', 'Evening', 'Night'];
  const [period, setPeriod] = useState(periods[0]);
  const [openingFloat, setOpeningFloat] = useState('5000');
  const [cashierId, setCashierId] = useState(defaultCashierId);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const handleSave = () => {
    const val = Number(openingFloat);
    if (!Number.isFinite(val) || val < 0) {
      setErr('Enter a valid opening float.');
      return;
    }
    const person = staff.find((s) => s.id === cashierId);
    onSubmit({
      period,
      openingFloat: round(val),
      cashierId,
      cashierName: person?.name ?? defaultCashierName,
      note: note.trim(),
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Open Register Shift"
      subtitle="Start a new till session with an opening cash float"
      maxWidth="max-w-md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave}>Open Shift</Button>
        </>
      }
    >
      <div className="space-y-3.5">
        <div>
          <FieldLabel>Shift Window</FieldLabel>
          <Select value={period} onChange={(e) => setPeriod(e.target.value)}>
            {periods.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </div>
        {staff.length > 0 && (
          <div>
            <FieldLabel>Cashier</FieldLabel>
            <Select value={cashierId} onChange={(e) => setCashierId(e.target.value)}>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div>
          <FieldLabel>Opening Float *</FieldLabel>
          <Input
            type="number"
            min="0"
            step="100"
            value={openingFloat}
            onChange={(e) => {
              setOpeningFloat(e.target.value);
              setErr(null);
            }}
            placeholder="5000"
          />
        </div>
        <div>
          <FieldLabel>Note (Optional)</FieldLabel>
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Verified note count" />
        </div>
        {err && <p className="text-xs font-medium text-red-600">{err}</p>}
      </div>
    </Modal>
  );
}

function CashMovementModal({
  shift,
  onClose,
  onSubmit,
}: {
  shift: RegisterShift;
  onClose: () => void;
  onSubmit: (type: MovementType, amount: number, reason: string) => void;
}) {
  const [type, setType] = useState<MovementType>('drop');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const handleSave = () => {
    const val = Number(amount);
    if (!Number.isFinite(val) || val <= 0) {
      setErr('Enter a positive amount.');
      return;
    }
    if (!reason.trim()) {
      setErr('Provide a brief reason for this drawer movement.');
      return;
    }
    onSubmit(type, round(val), reason.trim());
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Cash Movement · ${shift.number}`}
      subtitle="Log a cash drop, drawer payout, or float top-up"
      maxWidth="max-w-md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave}>Save Movement</Button>
        </>
      }
    >
      <div className="space-y-3.5">
        <div>
          <FieldLabel>Movement Type</FieldLabel>
          <Select value={type} onChange={(e) => setType(e.target.value as MovementType)}>
            <option value="drop">Safe Drop (Cash Out)</option>
            <option value="payout">Drawer Payout (Cash Out)</option>
            <option value="cash-in">Float Top-up (Cash In)</option>
          </Select>
        </div>
        <div>
          <FieldLabel>Amount *</FieldLabel>
          <Input
            type="number"
            min="1"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setErr(null);
            }}
            placeholder="0"
          />
        </div>
        <div>
          <FieldLabel>Reason *</FieldLabel>
          <Input
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setErr(null);
            }}
            placeholder="e.g. Safe drop mid-shift, ice purchase"
          />
        </div>
        {err && <p className="text-xs font-medium text-red-600">{err}</p>}
      </div>
    </Modal>
  );
}

function CloseShiftModal({
  shift,
  sales,
  onClose,
  onSubmit,
}: {
  shift: RegisterShift;
  sales: ReturnType<typeof salesForShift>;
  onClose: () => void;
  onSubmit: (counted: number, note: string, denoms: DenominationCount, usedDenoms: boolean) => void;
}) {
  const [counted, setCounted] = useState('');
  const [denoms, setDenoms] = useState<DenominationCount>({});
  const [useDenoms, setUseDenoms] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const expected = expectedCashOf(shift.openingFloat, sales.cash, shift.movements);
  const effectiveCounted = useDenoms ? denominationTotal(denoms) : Number(counted || 0);
  const variance = round(effectiveCounted - expected);

  const handleSave = () => {
    if (!useDenoms && counted.trim() === '') {
      setErr('Enter the counted cash in the drawer.');
      return;
    }
    if (variance !== 0 && !note.trim()) {
      setErr('A note is required when closing with a cash variance.');
      return;
    }
    onSubmit(round(effectiveCounted), note.trim(), denoms, useDenoms);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Close Shift · ${shift.number}`}
      subtitle="Enter blind drawer count to generate the Z-report"
      maxWidth="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave}>
            <CheckCircle2 className="h-3.5 w-3.5" />
            Close &amp; Generate Z-Report
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-xs">
          <span className="text-gray-600">Count Mode</span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setUseDenoms(false)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                !useDenoms ? 'bg-black text-white' : 'bg-white text-gray-700 border border-gray-200'
              }`}
            >
              Direct Amount
            </button>
            <button
              type="button"
              onClick={() => setUseDenoms(true)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                useDenoms ? 'bg-black text-white' : 'bg-white text-gray-700 border border-gray-200'
              }`}
            >
              Note Tally
            </button>
          </div>
        </div>

        {!useDenoms ? (
          <div>
            <FieldLabel>Counted Cash *</FieldLabel>
            <Input
              type="number"
              min="0"
              value={counted}
              onChange={(e) => {
                setCounted(e.target.value);
                setErr(null);
              }}
              placeholder="Enter physical cash counted"
            />
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {CASH_DENOMINATIONS.map((d) => (
              <div key={d.key} className="rounded-lg border border-gray-200 p-2">
                <p className="text-[10px] font-semibold text-gray-500">{d.label}</p>
                <Input
                  type="number"
                  min="0"
                  value={denoms[d.key] ?? ''}
                  onChange={(e) =>
                    setDenoms((prev) => ({ ...prev, [d.key]: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  placeholder="0"
                  className="mt-1 h-8 text-xs"
                />
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 rounded-lg border border-gray-200 bg-gray-50/70 p-3 text-xs">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Expected</p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-gray-900">{formatMoney(expected)}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Variance</p>
            <p
              className={`mt-0.5 text-sm font-bold tabular-nums ${
                variance < 0 ? 'text-red-600' : variance > 0 ? 'text-emerald-700' : 'text-gray-900'
              }`}
            >
              {variance > 0 ? '+' : ''}
              {formatMoney(variance)}
            </p>
          </div>
        </div>

        <div>
          <FieldLabel>Closing Note {variance !== 0 ? '*' : '(Optional)'}</FieldLabel>
          <Input
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setErr(null);
            }}
            placeholder={variance !== 0 ? 'Explain cash variance...' : 'Optional handover notes'}
          />
        </div>
        {err && <p className="text-xs font-medium text-red-600">{err}</p>}
      </div>
    </Modal>
  );
}
