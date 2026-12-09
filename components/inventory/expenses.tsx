'use client';

// Finance ▸ Expenses — Advanced Cost Control, Ledger, Analytics & Daily P&L.
//
// Reads live data from:
//   • `state.expenses`      — manual operating expenses + finalized payroll runs
//   • `state.transactions`  — COGS (recipe/sale consumption), Inventory loss (wastage/adjustments), Procurement receipts
//   • `pos:orders`          — daily net sales, discounts, refunds & tax
//   • `audit-store`         — financial activity trail
// All financial math is shared with `lib/expense-model.ts`.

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
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  HandCoins,
  Receipt,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { registerExportProvider } from '@/lib/csv-export';
import { AXIS_TICK, ChartTooltip, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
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
import { logActivity, useActivity } from '@/lib/audit-store';
import { canApprove, useSession } from '@/lib/session-store';
import { verifyPin } from '@/lib/pin-security';
import { PAYROLL_EXPENSE_PREFIX, getStaffSnapshot } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { businessDateOf, formatMoney, usePosOrders } from '@/lib/pos-store';
import { creditOf, discountOf, grossOf } from '@/lib/finance-rollup';
import {
  computeSupplierBalance,
  deleteExpense,
  saveExpense,
  useExpenseCategories,
  useExpenses,
  useSupplierPayments,
  useSuppliers,
  useTransactions,
  type Expense,
  type ExpenseCategory,
  type ExpenseStatus,
  type InventoryTransaction,
} from '@/lib/inventory-store';
import {
  CONSUMPTION,
  LOSS,
  PURCHASES,
  applyLine,
  closeDay,
  dayShort,
  daysBetween,
  emptyDays,
  isoOf,
  marginOf,
  monthBounds,
  pctChange,
  periodSpan,
  prevStretch,
  profitLadder,
  round,
  sumRows,
  type DayRow,
  type MoneyLine,
  type Period,
} from '@/lib/expense-model';

/* --------------------------------- Helpers -------------------------------- */

type View = 'ledger' | 'analytics' | 'daily' | 'activity';

const VIEW_OPTIONS: { key: View; label: string }[] = [
  { key: 'ledger', label: 'Expense Ledger' },
  { key: 'analytics', label: 'Analytics & P&L' },
  { key: 'daily', label: 'Daily P&L' },
  { key: 'activity', label: 'Activity Trail' },
];

const SOURCE_OPTIONS = ['All', 'Expenses', 'Inventory', 'Procurement', 'Wastage', 'Payroll'] as const;

const ANALYTICS_PERIODS: { key: Period; label: string }[] = [
  { key: 'daily', label: 'Daily (MTD)' },
  { key: 'weekly', label: 'Weekly (MTD)' },
  { key: 'monthly', label: 'Last 12 Months' },
  { key: 'yearly', label: 'Multi-Year' },
];

const DAY_FILTER_OPTIONS = [
  { key: 'all', label: 'All Days' },
  { key: 'active', label: 'Active Days' },
  { key: 'loss', label: 'Loss Days' },
] as const;

const SEVERITY_OPTIONS = [
  { key: 'all', label: 'Any Severity' },
  { key: 'critical', label: 'Critical' },
  { key: 'warning', label: 'Warning' },
  { key: 'success', label: 'Success' },
  { key: 'info', label: 'Info' },
] as const;

const SETTLE_TONE: Record<string, string> = {
  Paid: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  'Cash out': 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  Unpaid: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  Consumed: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/10',
  Adjusted: 'bg-orange-50 text-orange-700 ring-1 ring-inset ring-orange-600/15',
};

const SOURCE_DOT: Record<string, string> = {
  Expenses: 'bg-black',
  Inventory: 'bg-gray-500',
  Procurement: 'bg-blue-600',
  Wastage: 'bg-red-500',
  Payroll: 'bg-violet-600',
};

const SEVERITY_TONE: Record<string, string> = {
  critical: 'bg-red-100 text-red-700',
  warning: 'bg-amber-100 text-amber-700',
  success: 'bg-emerald-100 text-emerald-700',
  info: 'bg-gray-100 text-gray-700',
};

const LEDGER_COL_WIDTHS = [104, 240, 108, 112, 104, 126, 124];
const LEDGER_TABLE_MIN_W = LEDGER_COL_WIDTHS.reduce((a, b) => a + b, 0);

const DAILY_COL_WIDTHS = [125, 105, 92, 84, 105, 92, 92, 100, 84, 108];
const DAILY_TABLE_MIN_W = DAILY_COL_WIDTHS.reduce((a, b) => a + b, 0);

const ACT_COL_WIDTHS = [170, 290, 100, 135, 130];
const ACT_TABLE_MIN_W = ACT_COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

const METHODS = ['Cash', 'Card', 'Bank Transfer', 'Check'] as const;
const STATUSES: ExpenseStatus[] = ['Paid', 'Pending', 'Overdue'];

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

function buildDayRows(
  days: string[],
  liveOrders: ReturnType<typeof usePosOrders>,
  lines: MoneyLine[],
): DayRow[] {
  const map = emptyDays(days);
  for (const o of liveOrders) {
    const day = businessDateOf(o.createdAt);
    const row = map.get(day);
    if (!row) continue;
    row.tickets += 1;
    row.netSales = round(row.netSales + grossOf(o) - discountOf(o) - creditOf(o));
    const taxAmt = typeof o.tax === 'number' ? o.tax : (o.tax?.amount ?? 0);
    row.tax = round(row.tax + taxAmt);
  }
  for (const l of lines) {
    const row = map.get(l.date);
    if (row) applyLine(row, l);
  }
  return days.map((d) => closeDay(map.get(d)!));
}

/* ---------------------------------- Root ---------------------------------- */

export default function Expenses() {
  const session = useSession();
  const orders = usePosOrders();
  const expenses = useExpenses();
  const transactions = useTransactions();
  const categories = useExpenseCategories();
  const suppliers = useSuppliers();
  const payments = useSupplierPayments();
  const activity = useActivity();
  const { push } = useToast();

  const mayWrite = !!session && canApprove(session.role);

  const [view, setView] = useState<View>('ledger');
  const [viewOpen, setViewOpen] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [catFilter, setCatFilter] = useState<string>('All');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [period, setPeriod] = useState<Period>('weekly');
  const [periodOpen, setPeriodOpen] = useState(false);
  const [dayFilter, setDayFilter] = useState<'all' | 'active' | 'loss'>('all');
  const [dayFilterOpen, setDayFilterOpen] = useState(false);
  const [sevFilter, setSevFilter] = useState<string>('all');
  const [sevOpen, setSevOpen] = useState(false);

  // Modals
  const [editTarget, setEditTarget] = useState<Expense | 'new' | null>(null);
  const [inspectLine, setInspectLine] = useState<MoneyLine | null>(null);
  const [inspectDay, setInspectDay] = useState<DayRow | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  useEffect(() => {
    const onNew = () => setEditTarget('new');
    window.addEventListener('pos:new-expense', onNew as EventListener);
    return () => window.removeEventListener('pos:new-expense', onNew as EventListener);
  }, []);

  const now = new Date();
  const thisMonth = monthBounds(now);
  const monthDays = useMemo(() => daysBetween(thisMonth.from, thisMonth.to), [thisMonth.from, thisMonth.to]);
  const liveOrders = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  // Unified cost lines across Inventory, Procurement, Wastage, Payroll, and Manual Expenses
  const lines = useMemo<MoneyLine[]>(() => {
    const out: MoneyLine[] = [];
    const txnDay = (t: InventoryTransaction) => (t.timestamp || '').slice(0, 10);
    for (const t of transactions) {
      const day = txnDay(t);
      const cost = Math.abs(t.totalCost || 0);
      if (!day || !cost) continue;
      if (CONSUMPTION.has(t.type)) {
        out.push({
          id: `txn-${t.id}`,
          date: day,
          description: `${t.itemName} — ${t.reason || 'consumed'}`,
          category: 'Cost of goods sold',
          source: 'Inventory',
          amount: round(cost),
          settle: 'Consumed',
          inProfit: true,
          tillCash: false,
          ref: t.referenceId ?? t.sourceKey ?? `txn:${t.id}`,
        });
      } else if (LOSS.has(t.type)) {
        out.push({
          id: `txn-${t.id}`,
          date: day,
          description: `${t.itemName} — ${t.reason || t.type.toLowerCase().replace(/_/g, ' ')}`,
          category: 'Inventory loss',
          source: t.type === 'WASTAGE' ? 'Wastage' : 'Inventory',
          amount: round(cost),
          settle: 'Adjusted',
          inProfit: true,
          tillCash: false,
          ref: t.referenceId ?? t.sourceKey ?? `txn:${t.id}`,
        });
      } else if (t.type === 'PURCHASE_RECEIPT') {
        out.push({
          id: `txn-${t.id}`,
          date: day,
          description: `Goods received — ${t.itemName}`,
          category: PURCHASES,
          source: 'Procurement',
          amount: round(cost),
          settle: 'Cash out',
          inProfit: false,
          tillCash: false,
          ref: t.referenceId ?? t.sourceKey ?? `txn:${t.id}`,
        });
      }
    }
    for (const e of expenses) {
      const isPayroll = e.category === 'Payroll' || e.description.startsWith(PAYROLL_EXPENSE_PREFIX);
      out.push({
        id: `exp-${e.id}`,
        date: e.date,
        description: e.description,
        category: e.category,
        source: isPayroll ? 'Payroll' : 'Expenses',
        amount: round(e.amount),
        settle: e.status === 'Paid' ? 'Paid' : 'Unpaid',
        inProfit: true,
        tillCash: e.status === 'Paid' && e.paymentMethod === 'Cash',
        ref: e.vendor || e.approvedBy || `exp:${e.id}`,
      });
    }
    return out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.id < b.id ? 1 : -1));
  }, [transactions, expenses]);

  // Month-to-date Daily P&L
  const monthRows = useMemo(
    () => buildDayRows(monthDays, liveOrders, lines).reverse(),
    [monthDays, liveOrders, lines],
  );
  const monthTotals = useMemo(() => sumRows(monthRows), [monthRows]);

  // Analytics period & prior-period comparison
  const analyticsData = useMemo(() => {
    const span = periodSpan(period, thisMonth.from, isoOf(now));
    const curDays = daysBetween(span.from, span.to);
    const prevDays = prevStretch(curDays);

    const curRows = buildDayRows(curDays, liveOrders, lines);
    const prevRows = buildDayRows(prevDays, liveOrders, lines);
    const curTotals = sumRows(curRows);
    const prevTotals = sumRows(prevRows);

    const curLines = lines.filter((l) => l.inProfit && l.date >= span.from && l.date <= span.to);
    const byCat = new Map<string, { total: number; count: number }>();
    for (const l of curLines) {
      const prev = byCat.get(l.category) ?? { total: 0, count: 0 };
      prev.total = round(prev.total + l.amount);
      prev.count += 1;
      byCat.set(l.category, prev);
    }
    const categoriesBreakdown = Array.from(byCat.entries())
      .map(([name, v]) => ({ name, total: v.total, count: v.count }))
      .sort((a, b) => b.total - a.total);

    const chart = curRows.map((r) => ({
      day: dayShort(r.day),
      sales: r.netSales,
      costs: round(r.cogs + r.loss + r.totalOpex),
      net: r.net,
    }));

    const curCost = curTotals.cogs + curTotals.loss + curTotals.totalOpex;
    const prevCost = prevTotals.cogs + prevTotals.loss + prevTotals.totalOpex;

    return {
      curTotals,
      prevTotals,
      opexDelta: pctChange(curCost, prevCost),
      opexImproved: prevCost === 0 || curCost <= prevCost,
      netDelta: pctChange(curTotals.net, prevTotals.net),
      categoriesBreakdown,
      ladder: [
        ...profitLadder(curTotals),
        { label: 'Net profit', sign: '=' as const, value: curTotals.net },
      ],
      chart,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, thisMonth.from, liveOrders, lines]);

  const ledgerCategoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const l of lines) if (l.category) set.add(l.category);
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [lines]);

  // Filtered ledger rows
  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lines.filter((l) => {
      if (sourceFilter !== 'All' && l.source !== sourceFilter) return false;
      if (statusFilter !== 'All' && l.settle !== statusFilter) return false;
      if (catFilter !== 'All' && l.category !== catFilter) return false;
      if (from && l.date < from) return false;
      if (to && l.date > to) return false;
      if (!q) return true;
      return [l.description, l.category, l.source, l.ref, l.settle].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
  }, [lines, sourceFilter, statusFilter, catFilter, from, to, search]);

  const ledgerSummary = useMemo(() => {
    let total = 0;
    let unpaid = 0;
    const unpaidManual: Expense[] = [];
    for (const l of filteredLines) {
      total += l.amount;
      if (l.settle === 'Unpaid') {
        unpaid += l.amount;
        if (l.id.startsWith('exp-')) {
          const e = expenses.find((x) => x.id === Number(l.id.slice(4)));
          if (e && e.status !== 'Paid') unpaidManual.push(e);
        }
      }
    }
    return { total, unpaid, paid: total - unpaid, unpaidManual };
  }, [filteredLines, expenses]);

  const handleBulkMarkPaid = () => {
    if (!mayWrite) {
      push('Manager or Owner access required to settle expenses', 'error');
      return;
    }
    if (ledgerSummary.unpaidManual.length === 0) return;
    for (const exp of ledgerSummary.unpaidManual) {
      saveExpense({
        id: exp.id,
        date: exp.date,
        category: exp.category,
        description: exp.description,
        vendor: exp.vendor,
        amount: exp.amount,
        paymentMethod: exp.paymentMethod,
        supplierId: exp.supplierId,
        approvedBy: exp.approvedBy || session?.name || 'Manager',
        status: 'Paid',
      });
    }
    push(
      `Marked ${ledgerSummary.unpaidManual.length} unpaid expense${ledgerSummary.unpaidManual.length === 1 ? '' : 's'} as Paid (${formatMoney(ledgerSummary.unpaid)})`,
      'success',
    );
  };

  // Filtered Daily P&L rows
  const filteredDays = useMemo(() => {
    const q = search.trim().toLowerCase();
    return monthRows.filter((r) => {
      if (dayFilter === 'active' && r.tickets === 0 && r.totalOpex === 0) return false;
      if (dayFilter === 'loss' && r.net >= 0) return false;
      if (!q) return true;
      return r.day.includes(q) || dayShort(r.day).toLowerCase().includes(q);
    });
  }, [monthRows, dayFilter, search]);

  // Filtered Activity Trail rows
  const staffMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of getStaffSnapshot()) m.set(s.id, fullName(s));
    return m;
  }, []);

  const filteredActivity = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activity
      .filter((a) => a.module === 'finance' || /expense|payroll|refund/i.test(a.action))
      .filter((a) => {
        if (sevFilter !== 'all' && (a.severity ?? 'info') !== sevFilter) return false;
        if (!q) return true;
        return [a.action, a.detail, staffMap.get(a.actorId ?? '') ?? a.actorId].some((v) =>
          (v || '').toLowerCase().includes(q),
        );
      });
  }, [activity, sevFilter, search, staffMap]);

  // Reactive KPI stats
  const stats = useMemo(() => {
    const totalOpex = round(filteredLines.filter((l) => l.inProfit).reduce((s, l) => s + l.amount, 0));
    const paidOut = round(
      filteredLines
        .filter((l) => l.settle === 'Paid' || l.settle === 'Cash out')
        .reduce((s, l) => s + l.amount, 0),
    );
    const unpaidRows = filteredLines.filter((l) => l.settle === 'Unpaid');
    const unpaid = round(unpaidRows.reduce((s, l) => s + l.amount, 0));
    return { totalOpex, paidOut, unpaid, unpaidCount: unpaidRows.length };
  }, [filteredLines]);

  // Context-aware CSV export
  useEffect(
    () =>
      registerExportProvider('fin-expenses', () => {
        if (view === 'daily') {
          return {
            filename: 'daily-pnl',
            headers: ['Date', 'Tickets', 'Net Sales', 'COGS', 'Loss', 'Gross Profit', 'Payroll', 'Other', 'Total Opex', 'Tax', 'Net Profit'],
            rows: filteredDays.map((r) => [
              r.day,
              r.tickets,
              r.netSales,
              r.cogs,
              r.loss,
              r.grossProfit,
              r.payroll,
              r.other,
              r.totalOpex,
              r.tax,
              r.net,
            ]),
          };
        }
        if (view === 'activity') {
          return {
            filename: 'finance-activity-trail',
            headers: ['Event', 'Detail', 'Severity', 'Staff', 'Timestamp'],
            rows: filteredActivity.map((a) => [
              a.action,
              a.detail,
              a.severity ?? 'info',
              staffMap.get(a.actorId ?? '') ?? a.actorId ?? 'System',
              new Date(a.ts).toISOString(),
            ]),
          };
        }
        return {
          filename: 'expenses-ledger',
          headers: ['Date', 'Description', 'Category', 'Source', 'Amount', 'Status', 'Reference'],
          rows: filteredLines.map((l) => [
            l.date,
            l.description,
            l.category,
            l.source,
            l.amount,
            l.settle,
            l.ref,
          ]),
        };
      }),
    [view, filteredLines, filteredDays, filteredActivity, staffMap],
  );

  const handleQuickMarkPaid = (exp: Expense) => {
    if (!mayWrite || !session) {
      push('Manager or Owner access required to settle expenses', 'error');
      return;
    }
    saveExpense({
      ...exp,
      status: 'Paid',
      approvedBy: session.name,
    });
    logActivity(
      'Expense marked paid',
      `${exp.category} · ${formatMoney(exp.amount)} · ${exp.description}`,
      { module: 'finance', severity: 'success' },
    );
    push(`Marked "${exp.description}" as Paid`, 'success');
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Operating Costs"
          value={formatMoney(stats.totalOpex)}
          delta={analyticsData.opexDelta}
          positive={analyticsData.opexImproved}
          hint="COGS + Loss + Payroll + Other"
          icon={Wallet}
        />
        <StatCard
          label="Cash Paid Out"
          value={formatMoney(stats.paidOut)}
          delta=""
          positive
          hint="Settled & cash-out lines"
          icon={HandCoins}
        />
        <StatCard
          label="Unpaid / Overdue"
          value={formatMoney(stats.unpaid)}
          delta=""
          positive={stats.unpaid === 0}
          hint={`${stats.unpaidCount} unpaid bill${stats.unpaidCount === 1 ? '' : 's'}`}
          icon={AlertTriangle}
        />
        <StatCard
          label="Net Profit (MTD)"
          value={formatMoney(monthTotals.net)}
          delta=""
          positive={monthTotals.net >= 0}
          hint={`${marginOf(monthTotals)}% margin on ${formatMoney(monthTotals.netSales)}`}
          icon={TrendingUp}
        />
      </div>

      {/* Unified Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              view === 'ledger'
                ? 'Search description, category, source, status or ref...'
                : view === 'daily'
                  ? 'Search date...'
                  : view === 'activity'
                    ? 'Search financial event or staff...'
                    : 'Search in Analytics...'
            }
            aria-label="Search expenses"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* View Dropdown */}
        <Popover open={viewOpen} onOpenChange={setViewOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Select expense view"
              className="relative w-auto min-w-[10.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {VIEW_OPTIONS.find((v) => v.key === view)?.label ?? 'Expense Ledger'}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            {VIEW_OPTIONS.map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => {
                  setView(v.key);
                  setViewOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  view === v.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        {/* Ledger filters */}
        {view === 'ledger' && (
          <>
            {(() => {
              const activeCount =
                (sourceFilter !== 'All' ? 1 : 0) +
                (statusFilter !== 'All' ? 1 : 0) +
                (catFilter !== 'All' ? 1 : 0) +
                (from ? 1 : 0) +
                (to ? 1 : 0);
              return (
                <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      aria-label="Filter expenses"
                      className={`inline-flex h-[38px] shrink-0 items-center gap-2 rounded-lg border px-3 text-[13px] transition-colors ${
                        activeCount > 0
                          ? 'border-gray-900 bg-gray-900 text-white hover:bg-neutral-800'
                          : 'border-gray-300 bg-white text-gray-900 hover:border-gray-400'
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
                    className="z-[120] w-80 rounded-xl border border-gray-200 bg-white p-3.5 shadow-xl"
                    align="end"
                    side="bottom"
                    sideOffset={6}
                  >
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-900">Filter Ledger</span>
                      {activeCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSourceFilter('All');
                            setStatusFilter('All');
                            setCatFilter('All');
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
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-gray-500">Source</label>
                          <select
                            value={sourceFilter}
                            onChange={(e) => setSourceFilter(e.target.value)}
                            className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                          >
                            {SOURCE_OPTIONS.map((s) => (
                              <option key={s} value={s}>
                                {s === 'All' ? 'All Sources' : s}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-gray-500">Status</label>
                          <select
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value)}
                            className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                          >
                            {(['All', 'Paid', 'Unpaid', 'Cash out', 'Consumed', 'Adjusted'] as const).map((s) => (
                              <option key={s} value={s}>
                                {s === 'All' ? 'All Status' : s}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-gray-500">Category</label>
                        <select
                          value={catFilter}
                          onChange={(e) => setCatFilter(e.target.value)}
                          className="h-9 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs text-gray-900 outline-none focus:border-gray-400"
                        >
                          {ledgerCategoryOptions.map((c) => (
                            <option key={c} value={c}>
                              {c === 'All' ? 'All Categories' : c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-gray-500">Start Date</label>
                          <DateField value={from} onChange={setFrom} placeholder="Start date" ariaLabel="Start date" className="h-9 w-full border-gray-200 text-xs" />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-gray-500">End Date</label>
                          <DateField value={to} onChange={setTo} placeholder="End date" ariaLabel="End date" className="h-9 w-full border-gray-200 text-xs" />
                        </div>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              );
            })()}

            {ledgerSummary.unpaidManual.length > 0 && mayWrite && (
              <button
                type="button"
                onClick={handleBulkMarkPaid}
                className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-lg bg-black px-3 text-xs font-medium text-white shadow-sm transition-colors hover:bg-neutral-800"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Pay {ledgerSummary.unpaidManual.length} Unpaid
              </button>
            )}
          </>
        )}

        {/* Analytics period filter */}
        {view === 'analytics' && (
          <Popover open={periodOpen} onOpenChange={setPeriodOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Select analytics period"
                className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
              >
                {ANALYTICS_PERIODS.find((p) => p.key === period)?.label ?? 'Last 30 Days'}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="end"
              side="bottom"
              sideOffset={4}
            >
              {ANALYTICS_PERIODS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => {
                    setPeriod(p.key);
                    setPeriodOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    period === p.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}

        {/* Daily P&L filter */}
        {view === 'daily' && (
          <Popover open={dayFilterOpen} onOpenChange={setDayFilterOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Filter days"
                className="relative w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
              >
                {DAY_FILTER_OPTIONS.find((o) => o.key === dayFilter)?.label ?? 'All Days'}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="end"
              side="bottom"
              sideOffset={4}
            >
              {DAY_FILTER_OPTIONS.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => {
                    setDayFilter(o.key);
                    setDayFilterOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    dayFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}

        {/* Activity severity filter */}
        {view === 'activity' && (
          <Popover open={sevOpen} onOpenChange={setSevOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Filter severity"
                className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
              >
                {SEVERITY_OPTIONS.find((o) => o.key === sevFilter)?.label ?? 'Any Severity'}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="end"
              side="bottom"
              sideOffset={4}
            >
              {SEVERITY_OPTIONS.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => {
                    setSevFilter(o.key);
                    setSevOpen(false);
                  }}
                  className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    sevFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        )}
      </div>

      {/* Active View */}
      {view === 'ledger' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filteredLines.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: LEDGER_TABLE_MIN_W }}
            >
              <ColGroup widths={LEDGER_COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Date</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Description / Category</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Source</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Amount</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Status</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Reference</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredLines.length === 0 ? (
                  <tr>
                    <td colSpan={LEDGER_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No expense lines found" />
                    </td>
                  </tr>
                ) : (
                  filteredLines.map((l) => {
                    const isManual = l.id.startsWith('exp-') && l.source === 'Expenses';
                    const expObj = isManual ? expenses.find((e) => e.id === Number(l.id.slice(4))) : undefined;
                    return (
                      <tr key={l.id} className="text-center transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 text-left align-middle tabular-nums text-gray-600">
                          {fmtDay(l.date)}
                        </td>
                        <td className="px-3 py-2.5 text-left align-middle">
                          <p className="truncate font-semibold text-gray-900" title={l.description}>
                            {l.description}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] leading-tight text-gray-400">
                            {l.category}
                            {expObj ? ` · ${expObj.paymentMethod}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                            {l.source}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 align-middle tabular-nums">
                          <p className="font-semibold text-gray-900">{formatMoney(l.amount)}</p>
                          {!l.inProfit && (
                            <p className="text-[10px] leading-tight text-gray-400">Stock asset</p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span
                            className={`inline-flex w-[86px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${
                              SETTLE_TONE[l.settle] ?? 'bg-gray-100 text-gray-700'
                            }`}
                          >
                            {l.settle}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-left align-middle">
                          <span className="block truncate font-mono text-[11px] text-gray-500" title={l.ref}>
                            {l.ref}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 align-middle">
                          <div className="flex items-center justify-center gap-0.5">
                            {expObj && expObj.status !== 'Paid' && (
                              <button
                                type="button"
                                title="Mark as Paid"
                                aria-label="Mark expense as paid"
                                onClick={() => handleQuickMarkPaid(expObj)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-50"
                              >
                                <CheckCircle2 className="h-4 w-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Inspect expense details"
                              aria-label="Inspect expense details"
                              onClick={() => setInspectLine(l)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
                            </button>
                            {expObj && (
                              <>
                                <button
                                  type="button"
                                  title="Edit expense"
                                  aria-label="Edit expense"
                                  onClick={() => {
                                    if (!mayWrite) {
                                      push('Manager or Owner access required to edit expenses', 'error');
                                      return;
                                    }
                                    setEditTarget(expObj);
                                  }}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-900 transition-colors hover:bg-gray-100"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete expense"
                                  aria-label="Delete expense"
                                  onClick={() => {
                                    if (!mayWrite) {
                                      push('Manager or Owner access required to delete expenses', 'error');
                                      return;
                                    }
                                    setDeleteId(expObj.id);
                                  }}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-900 transition-colors hover:bg-red-50"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png"
                                    alt=""
                                    aria-hidden="true"
                                    className="h-[15px] w-[15px]"
                                  />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {filteredLines.length > 0 && (
            <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
              <table
                data-erp-table="true"
                className="w-full border-collapse text-[12px]"
                style={{ tableLayout: 'fixed', minWidth: LEDGER_TABLE_MIN_W }}
              >
                <ColGroup widths={LEDGER_COL_WIDTHS} />
                <tfoot className="font-semibold">
                  <tr className="tabular-nums text-gray-900">
                    <td>Total ({filteredLines.length})</td>
                    <td className="text-gray-500">
                      Paid: {formatMoney(ledgerSummary.paid)}
                      {ledgerSummary.unpaid > 0 ? ` · Unpaid: ${formatMoney(ledgerSummary.unpaid)}` : ''}
                    </td>
                    <td />
                    <td className="font-bold text-gray-900">{formatMoney(ledgerSummary.total)}</td>
                    <td />
                    <td />
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      ) : view === 'analytics' ? (
        <div className="grid min-h-0 flex-1 grid-rows-2 gap-4">
          {/* Row 1: Revenue vs Costs Chart + Profit Ladder (equal height with Row 2) */}
          <div className="grid min-h-0 grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Revenue vs Costs Trend Chart */}
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm lg:col-span-6">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-3">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">
                    Revenue vs Operating Costs
                    {analyticsData.chart.length > 1 && (
                      <span className="ml-1.5 inline-block text-[11px] font-medium text-red-600">
                        ({analyticsData.chart[0].day} - {analyticsData.chart[analyticsData.chart.length - 1].day})
                      </span>
                    )}
                  </h3>
                  <p className="text-[11px] font-light text-gray-500">
                    Daily net sales compared against total COGS, loss, payroll, and operating expenses
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[11px] font-semibold text-gray-500">
                  <span className="flex items-center gap-1.5">
                    <span className="h-3 w-2 rounded-full bg-black" />
                    Net Sales
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="relative flex h-3 w-5 items-center">
                      <span className="h-[2px] w-full rounded-full bg-red-600" />
                      <span className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-red-600 bg-white" />
                    </span>
                    Total Costs
                  </span>
                </div>
              </div>
              <div className="min-h-0 flex-1 w-full px-2 pb-2 pt-1 text-black sm:px-4">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <ComposedChart
                    data={analyticsData.chart}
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
                    <YAxis yAxisId="costs" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => (
                        <ChartTooltip
                          {...p}
                          nameMap={{ sales: 'Net Sales', costs: 'Total Costs' }}
                          valueMap={{ sales: formatMoney, costs: formatMoney }}
                        />
                      )}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="sales"
                      fill="currentColor"
                      radius={[3.2256, 3.2256, 0, 0]}
                      maxBarSize={32}
                      activeBar={{ fill: 'currentColor' }}
                    />
                    <Line
                      yAxisId="costs"
                      type="monotone"
                      dataKey="costs"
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

            {/* P&L Profit Ladder */}
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm lg:col-span-6">
              <div className="shrink-0 border-b border-gray-200 px-4 py-3">
                <h3 className="text-sm font-semibold text-gray-900">Profit &amp; Loss Ladder</h3>
                <p className="text-[11px] font-light text-gray-500">
                  {analyticsData.netDelta
                    ? `${analyticsData.netDelta} net profit vs prior period`
                    : 'Step-by-step margin breakdown for selected period'}
                </p>
              </div>
              <div className="flex min-h-0 flex-1 flex-col p-3">
                <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto rounded-lg border border-gray-200 bg-white">
                  {(() => {
                    const steps = analyticsData.ladder.filter((s) => s.sign !== '=');
                    const salesBase = analyticsData.curTotals.netSales;
                    const margin = marginOf(analyticsData.curTotals);
                    const isLoss = analyticsData.curTotals.net < 0;

                    return (
                      <table role="grid" className="h-full w-full table-fixed border-collapse text-[12px]">
                        <thead className="sticky top-0 z-10">
                          <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[11px] text-white/90 shadow-sm">
                            <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">
                              Line Item
                            </th>
                            <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">
                              % of Sales
                            </th>
                            <th className="w-1/3 whitespace-nowrap px-4 py-2.5 text-left font-normal">
                              Amount
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                          {steps.map((step) => {
                            const isSales = step.sign === '+';
                            const hasVal = step.value !== 0;
                            const pct =
                              salesBase > 0
                                ? Math.min(100, Math.round((Math.abs(step.value) / salesBase) * 100))
                                : 0;

                            return (
                              <tr key={step.label} className="transition-colors hover:bg-gray-50/70">
                                <td
                                  className={`border-r border-gray-200 px-4 py-1.5 text-left ${
                                    isSales ? 'font-medium text-gray-900' : 'text-gray-600'
                                  }`}
                                >
                                  {step.label}
                                </td>
                                <td className="border-r border-gray-200 px-4 py-1.5 text-left tabular-nums text-gray-500">
                                  {isSales ? (salesBase > 0 ? '100%' : '0%') : `${pct}%`}
                                </td>
                                <td
                                  className={`px-4 py-1.5 text-left tabular-nums ${
                                    isSales
                                      ? 'font-semibold text-gray-900'
                                      : hasVal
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
                            <td className="border-r border-gray-200 px-4 py-2 text-left text-gray-900">Net Profit</td>
                            <td
                              className={`border-r border-gray-200 px-4 py-2 text-left tabular-nums ${
                                isLoss ? 'text-red-600' : 'text-emerald-600'
                              }`}
                            >
                              {margin}%
                            </td>
                            <td
                              className={`px-4 py-2 text-left tabular-nums ${
                                isLoss ? 'text-red-600' : 'text-gray-900'
                              }`}
                            >
                              {formatMoney(analyticsData.curTotals.net)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    );
                  })()}
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: Category Cost Distribution (exact same height as Row 1) */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
            <div className="shrink-0 border-b border-gray-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-gray-900">Cost Distribution by Category</h3>
              <p className="text-[11px] font-light text-gray-500">
                Ranked operating cost centers for the selected period
              </p>
            </div>
            {analyticsData.categoriesBreakdown.length === 0 ? (
              <div className="flex min-h-0 flex-1 items-center justify-center">
                <EmptyPanel icon={Wallet} title="No operating costs in this period" />
              </div>
            ) : (
              (() => {
                const palette = [
                  '#111827',
                  '#dc2626',
                  '#374151',
                  '#6b7280',
                  '#9ca3af',
                  '#d1d5db',
                  '#4b5563',
                  '#1f2937',
                ];
                const totalAll = analyticsData.categoriesBreakdown.reduce((s, c) => s + c.total, 0);
                const maxCat = Math.max(1, analyticsData.categoriesBreakdown[0]?.total ?? 1);
                return (
                  <div className="flex min-h-0 flex-1 flex-col items-center gap-8 px-8 py-3 md:flex-row">
                    {/* Left: Donut Chart */}
                    <div className="relative h-[250px] w-[250px] shrink-0">
                      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                        <PieChart>
                          <Pie
                            data={analyticsData.categoriesBreakdown}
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
                            {analyticsData.categoriesBreakdown.map((c, idx) => (
                              <Cell key={c.name} fill={palette[idx % palette.length]} />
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
                          {analyticsData.categoriesBreakdown.length} categories
                        </span>
                      </div>
                    </div>

                    {/* Right: Ranked Horizontal Bars */}
                    <div className="inv-no-scrollbar flex max-h-full min-h-0 w-full flex-1 flex-col overflow-y-auto">
                      <div className="my-auto divide-y divide-gray-100">
                        {analyticsData.categoriesBreakdown.map((c, idx) => {
                          const pct = totalAll > 0 ? Math.round((c.total / totalAll) * 100) : 0;
                          const color = palette[idx % palette.length];
                          return (
                            <div
                              key={c.name}
                              className="grid grid-cols-[190px_1fr_56px_100px] items-center gap-6 py-2 text-[12px]"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-sm"
                                  style={{ backgroundColor: color }}
                                />
                                <span className="truncate font-medium text-gray-900">{c.name}</span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${Math.max(4, Math.round((c.total / maxCat) * 100))}%`,
                                    backgroundColor: color,
                                  }}
                                />
                              </div>
                              <span className="text-right text-[11px] tabular-nums text-gray-500">
                                {pct}%
                              </span>
                              <span className="text-right font-semibold tabular-nums text-gray-900">
                                {formatMoney(c.total)}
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
      ) : view === 'daily' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filteredDays.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: DAILY_TABLE_MIN_W }}
            >
              <ColGroup widths={DAILY_COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Day</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Net Sales</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">COGS</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Loss</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Gross Profit</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Payroll</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Other</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Total Opex</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Tax</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredDays.length === 0 ? (
                  <tr>
                    <td colSpan={DAILY_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No days match your filters" />
                    </td>
                  </tr>
                ) : (
                  filteredDays.map((r: DayRow) => (
                    <tr
                      key={r.day}
                      onClick={() => setInspectDay(r)}
                      title="Click to inspect daily P&L lines"
                      className="cursor-pointer text-right tabular-nums transition-colors hover:bg-gray-50"
                    >
                      <td className="px-3 py-2.5 text-left align-middle">
                        <span className="font-medium text-gray-900">{dayShort(r.day)}</span>
                        <span className="ml-2 text-[11px] text-gray-400">{r.tickets} tix</span>
                      </td>
                      <td className="px-3 py-2.5 align-middle text-gray-900">{formatMoney(r.netSales)}</td>
                      <td className="px-3 py-2.5 align-middle text-gray-500">{r.cogs ? formatMoney(r.cogs) : '—'}</td>
                      <td className="px-3 py-2.5 align-middle text-gray-500">{r.loss ? formatMoney(r.loss) : '—'}</td>
                      <td className={`px-3 py-2.5 align-middle font-medium ${r.grossProfit < 0 ? 'text-red-600' : 'text-gray-900'}`}>
                        {formatMoney(r.grossProfit)}
                      </td>
                      <td className="px-3 py-2.5 align-middle text-gray-500">{r.payroll ? formatMoney(r.payroll) : '—'}</td>
                      <td className="px-3 py-2.5 align-middle text-gray-500">{r.other ? formatMoney(r.other) : '—'}</td>
                      <td className="px-3 py-2.5 align-middle text-gray-900">{formatMoney(r.totalOpex)}</td>
                      <td className="px-3 py-2.5 align-middle text-gray-500">{r.tax ? formatMoney(r.tax) : '—'}</td>
                      <td className={`px-3 py-2.5 align-middle font-semibold ${r.net < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                        {formatMoney(r.net)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {filteredDays.length > 0 && (
            <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
              <table
                data-erp-table="true"
                className="w-full border-collapse text-[12px]"
                style={{ tableLayout: 'fixed', minWidth: DAILY_TABLE_MIN_W }}
              >
                <ColGroup widths={DAILY_COL_WIDTHS} />
                <tfoot className="font-semibold">
                  <tr className="tabular-nums text-gray-900">
                    <td>Month Total ({monthTotals.tickets} tix)</td>
                    <td>{formatMoney(monthTotals.netSales)}</td>
                    <td className="text-gray-600">{formatMoney(monthTotals.cogs)}</td>
                    <td className="text-gray-600">{formatMoney(monthTotals.loss)}</td>
                    <td>{formatMoney(monthTotals.grossProfit)}</td>
                    <td className="text-gray-600">{formatMoney(monthTotals.payroll)}</td>
                    <td className="text-gray-600">{formatMoney(monthTotals.other)}</td>
                    <td>{formatMoney(monthTotals.totalOpex)}</td>
                    <td className="text-gray-600">{formatMoney(monthTotals.tax)}</td>
                    <td className={`font-bold ${monthTotals.net < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                      {formatMoney(monthTotals.net)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table
              data-erp-table="true"
              className={`w-full border-collapse text-[12px]${filteredActivity.length === 0 ? ' h-full' : ''}`}
              style={{ tableLayout: 'fixed', minWidth: ACT_TABLE_MIN_W }}
            >
              <ColGroup widths={ACT_COL_WIDTHS} />
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Event</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Detail</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Severity</th>
                  <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Staff</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-normal">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredActivity.length === 0 ? (
                  <tr>
                    <td colSpan={ACT_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No financial events recorded" />
                    </td>
                  </tr>
                ) : (
                  filteredActivity.map((a) => {
                    const sev = a.severity ?? 'info';
                    return (
                      <tr key={a.id} className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 text-left align-middle font-semibold text-gray-900">
                          {a.action}
                        </td>
                        <td className="px-3 py-2.5 text-left align-middle text-gray-600">
                          <span className="block truncate" title={a.detail}>
                            {a.detail}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-center align-middle">
                          <span
                            className={`inline-flex w-[76px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium capitalize ${
                              SEVERITY_TONE[sev] ?? 'bg-gray-100 text-gray-700'
                            }`}
                          >
                            {sev}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-left align-middle text-gray-700">
                          {staffMap.get(a.actorId ?? '') ?? a.actorId ?? 'System'}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle tabular-nums text-gray-500">
                          {new Date(a.ts).toLocaleString('en-GB', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Daily P&L Day Drill-Down Modal */}
      {inspectDay && (
        <Modal
          open
          onClose={() => setInspectDay(null)}
          title={`Daily P&L — ${dayShort(inspectDay.day)}`}
          subtitle={`${inspectDay.day} · ${inspectDay.tickets} order${inspectDay.tickets === 1 ? '' : 's'}`}
          icon={<FileSpreadsheet className="h-5 w-5" />}
          bodyClassName="flex flex-col overflow-hidden"
          footer={
            <button
              type="button"
              onClick={() => setInspectDay(null)}
              className="rounded-md bg-black px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800"
            >
              Close
            </button>
          }
        >
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
            <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard compact label="Net Sales" value={formatMoney(inspectDay.netSales)} delta="" positive />
              <StatCard compact label="Gross Profit" value={formatMoney(inspectDay.grossProfit)} delta="" positive={inspectDay.grossProfit >= 0} />
              <StatCard compact label="Total Opex" value={formatMoney(inspectDay.totalOpex)} delta="" positive />
              <StatCard
                compact
                label="Net Profit"
                value={formatMoney(inspectDay.net)}
                delta=""
                positive={inspectDay.net >= 0}
                valueClassName={inspectDay.net < 0 ? 'text-red-600' : 'text-emerald-700'}
              />
            </div>
            <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto rounded-lg border border-gray-200 bg-white">
              {(() => {
                const dayLines = lines.filter((l) => l.date === inspectDay.day);
                if (dayLines.length === 0) {
                  return (
                    <div className="flex flex-1 items-center justify-center p-8 text-xs text-gray-400">
                      No cost or expense entries logged on {dayShort(inspectDay.day)}.
                    </div>
                  );
                }
                return (
                  <table role="grid" className="w-full border-collapse text-xs">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[11px] text-white/90 shadow-sm">
                        <th className="px-3 py-2 font-medium">Source</th>
                        <th className="px-3 py-2 font-medium">Category</th>
                        <th className="px-3 py-2 font-medium">Description</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 text-right font-medium">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {dayLines.map((l) => (
                        <tr key={l.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2 font-medium text-gray-800">{l.source}</td>
                          <td className="px-3 py-2 text-gray-600">{l.category}</td>
                          <td className="px-3 py-2 text-gray-700">{l.description}</td>
                          <td className="px-3 py-2">
                            <span className={`rounded-sm px-2 py-0.5 text-[10px] font-medium ${SETTLE_TONE[l.settle] ?? 'bg-gray-100 text-gray-700'}`}>
                              {l.settle}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums text-gray-900">
                            {formatMoney(l.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </div>
        </Modal>
      )}

      {/* Expense Inspector Modal */}
      {inspectLine && (
        <ExpenseInspectorModal
          line={inspectLine}
          expense={
            inspectLine.id.startsWith('exp-')
              ? expenses.find((e) => e.id === Number(inspectLine.id.slice(4))) ?? null
              : null
          }
          suppliers={suppliers}
          expenses={expenses}
          payments={payments}
          onClose={() => setInspectLine(null)}
          onMarkPaid={(exp) => {
            handleQuickMarkPaid(exp);
            setInspectLine(null);
          }}
          onEdit={(exp) => {
            setInspectLine(null);
            setEditTarget(exp);
          }}
        />
      )}

      {/* Add / Edit Expense Modal */}
      {editTarget && (
        <ExpenseFormModal
          expense={editTarget === 'new' ? null : editTarget}
          categories={categories.map((c) => c.name)}
          canWrite={mayWrite}
          onClose={() => setEditTarget(null)}
          onSaved={(msg) => {
            push(msg, 'success');
            setEditTarget(null);
          }}
        />
      )}

      {/* Manager PIN Delete Modal */}
      {deleteId !== null && (
        <DeletePinModal
          id={deleteId}
          onClose={() => setDeleteId(null)}
          onDeleted={() => {
            push('Expense deleted from ledger', 'error');
            setDeleteId(null);
          }}
        />
      )}
    </div>
  );
}

/* ---------------------------- Inspector Modal ----------------------------- */

function ExpenseInspectorModal({
  line,
  expense,
  suppliers,
  expenses,
  payments,
  onClose,
  onMarkPaid,
  onEdit,
}: {
  line: MoneyLine;
  expense: Expense | null;
  suppliers: ReturnType<typeof useSuppliers>;
  expenses: Expense[];
  payments: ReturnType<typeof useSupplierPayments>;
  onClose: () => void;
  onMarkPaid: (exp: Expense) => void;
  onEdit: (exp: Expense) => void;
}) {
  const linkedSupplier =
    expense?.supplierId != null ? suppliers.find((s) => s.id === expense.supplierId) ?? null : null;
  const supBalance = linkedSupplier
    ? computeSupplierBalance(suppliers, expenses, payments, linkedSupplier.id)
    : null;

  return (
    <Modal
      open
      onClose={onClose}
      title={line.description}
      subtitle={`${line.category} · ${fmtDay(line.date)} · ${line.source}`}
      icon={<Receipt className="h-5 w-5" />}
      maxWidth="max-w-xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {expense && (
            <Button variant="secondary" onClick={() => onEdit(expense)}>
              Edit
            </Button>
          )}
          {expense && expense.status !== 'Paid' && (
            <Button onClick={() => onMarkPaid(expense)}>
              <CheckCircle2 className="h-4 w-4" />
              Mark Paid
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Amount</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {formatMoney(line.amount)}
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Status</p>
            <span
              className={`mt-1.5 inline-flex items-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${
                SETTLE_TONE[line.settle] ?? 'bg-gray-100 text-gray-700'
              }`}
            >
              {line.settle}
            </span>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">P&amp;L Treatment</p>
            <p className="mt-1 text-[12px] font-semibold text-gray-900">
              {line.inProfit ? 'Operating Cost' : 'Stock Asset / Cash Out'}
            </p>
          </div>
        </div>

        <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white text-[12px]">
          <div className="flex justify-between px-3.5 py-2.5">
            <span className="text-gray-500">Source Module</span>
            <span className="font-medium text-gray-900">{line.source}</span>
          </div>
          <div className="flex justify-between px-3.5 py-2.5">
            <span className="text-gray-500">Reference</span>
            <span className="font-mono text-gray-900">{line.ref}</span>
          </div>
          {expense && (
            <>
              <div className="flex justify-between px-3.5 py-2.5">
                <span className="text-gray-500">Payment Method</span>
                <span className="font-medium text-gray-900">{expense.paymentMethod}</span>
              </div>
              <div className="flex justify-between px-3.5 py-2.5">
                <span className="text-gray-500">Vendor</span>
                <span className="font-medium text-gray-900">{expense.vendor || '—'}</span>
              </div>
              <div className="flex justify-between px-3.5 py-2.5">
                <span className="text-gray-500">Approved By</span>
                <span className="font-medium text-gray-900">{expense.approvedBy || '—'}</span>
              </div>
            </>
          )}
          {linkedSupplier && supBalance && (
            <div className="flex justify-between px-3.5 py-2.5">
              <span className="text-gray-500">Linked Supplier</span>
              <span className="font-medium text-gray-900">
                {linkedSupplier.name}{' '}
                <span className="text-[11px] text-gray-500">
                  (Due {formatMoney(supBalance.outstanding)})
                </span>
              </span>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ----------------------------- Form Modal --------------------------------- */

function ExpenseFormModal({
  expense,
  categories,
  canWrite,
  onClose,
  onSaved,
}: {
  expense: Expense | null;
  categories: string[];
  canWrite: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const suppliers = useSuppliers();
  const session = useSession();

  const [date, setDate] = useState(expense?.date ?? isoOf(new Date()));
  const [amount, setAmount] = useState(expense?.amount ? String(expense.amount) : '');
  const [category, setCategory] = useState<string>(expense?.category ?? categories[0] ?? 'Electricity Bills');
  const [catOpen, setCatOpen] = useState(false);
  const [customCat, setCustomCat] = useState('');
  const [description, setDescription] = useState(expense?.description ?? '');
  const [vendor, setVendor] = useState(expense?.vendor ?? '');
  const [paymentMethod, setPaymentMethod] = useState<Expense['paymentMethod']>(
    expense?.paymentMethod ?? 'Cash',
  );
  const [methodOpen, setMethodOpen] = useState(false);
  const [supplierId, setSupplierId] = useState<number | null>(expense?.supplierId ?? null);
  const [supOpen, setSupOpen] = useState(false);
  const [status, setStatus] = useState<ExpenseStatus>(expense?.status ?? 'Paid');
  const [statusOpen, setStatusOpen] = useState(false);
  const [error, setError] = useState('');

  const handleSave = () => {
    setError('');
    if (!canWrite || !session) {
      setError('Manager or Owner access is required to record expenses.');
      return;
    }
    const parsedAmt = Number(amount);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setError('Enter a valid amount greater than zero.');
      return;
    }
    if (!description.trim()) {
      setError('Description is required.');
      return;
    }
    const finalCat = (customCat.trim() || category) as ExpenseCategory;
    saveExpense({
      id: expense?.id,
      date,
      category: finalCat,
      description: description.trim(),
      vendor: vendor.trim(),
      amount: parsedAmt,
      paymentMethod,
      supplierId,
      status,
      approvedBy: session.name,
    });
    logActivity(
      expense ? 'Expense updated' : 'Expense added',
      `${finalCat} · ${formatMoney(parsedAmt)} · ${date}`,
      { module: 'finance', severity: 'info' },
    );
    onSaved(expense ? 'Expense updated' : 'Expense added to ledger');
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={expense ? 'Edit Expense' : 'Add Expense'}
      subtitle="Manual operating costs · linked unpaid expenses sync automatically to Suppliers"
      icon={<Wallet className="h-5 w-5" />}
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave}>{expense ? 'Save Changes' : 'Add Expense'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>Date *</FieldLabel>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <FieldLabel>Amount *</FieldLabel>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </div>

          <div>
            <FieldLabel>Category *</FieldLabel>
            <Popover open={catOpen} onOpenChange={setCatOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span className="truncate">{category}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[160] max-h-56 w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setCategory(c);
                      setCatOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      category === c ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          <div>
            <FieldLabel>New Category (Optional)</FieldLabel>
            <Input
              value={customCat}
              onChange={(e) => setCustomCat(e.target.value)}
              placeholder="Overrides dropdown if entered"
            />
          </div>

          <div className="sm:col-span-2">
            <FieldLabel>Description *</FieldLabel>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Generator fuel, electricity bill, shop maintenance"
            />
          </div>

          <div>
            <FieldLabel>Vendor</FieldLabel>
            <Input
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              placeholder="e.g. LESCO, PSO Fuel"
            />
          </div>

          <div>
            <FieldLabel>Payment Method</FieldLabel>
            <Popover open={methodOpen} onOpenChange={setMethodOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span>{paymentMethod}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[160] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(m);
                      setMethodOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      paymentMethod === m ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          <div>
            <FieldLabel>Supplier Link (Optional)</FieldLabel>
            <Popover open={supOpen} onOpenChange={setSupOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span className={`truncate ${supplierId ? 'text-gray-900' : 'text-gray-400'}`}>
                    {supplierId ? suppliers.find((s) => s.id === supplierId)?.name ?? 'No supplier' : 'No supplier'}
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
                    setSupplierId(null);
                    setSupOpen(false);
                  }}
                  className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                    supplierId === null ? 'font-semibold text-gray-900' : 'text-gray-600'
                  }`}
                >
                  No supplier
                </button>
                {suppliers.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSupplierId(s.id);
                      setSupOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      supplierId === s.id ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {s.name}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          <div>
            <FieldLabel>Status</FieldLabel>
            <Popover open={statusOpen} onOpenChange={setStatusOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                >
                  <span>{status}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="inv-no-scrollbar z-[160] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                align="start"
                side="bottom"
                sideOffset={4}
              >
                {STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setStatus(st);
                      setStatusOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      status === st ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>
        </div>

        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-[11px] text-gray-600">
          Approved by <span className="font-semibold text-gray-900">{session?.name ?? 'No session'}</span> · written to the financial audit trail.
        </div>

        {error && (
          <p role="alert" className="text-[12px] text-red-600">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/* ----------------------------- Delete PIN Modal --------------------------- */

function DeletePinModal({
  id,
  onClose,
  onDeleted,
}: {
  id: number;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [pin, setPin] = useState('');
  const ok = getStaffSnapshot().some(
    (s) => verifyPin(pin, s.pin) && canApprove(s.role) && s.status === 'active',
  );

  return (
    <Modal
      open
      onClose={onClose}
      title="Delete Expense"
      subtitle="Manager or Owner PIN required to remove a ledger entry"
      icon={<ShieldAlert className="h-5 w-5" />}
      maxWidth="max-w-md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={!ok}
            onClick={() => {
              deleteExpense(id);
              logActivity('Expense deleted', `Line ${id} removed from the ledger`, {
                module: 'finance',
                severity: 'warning',
              });
              onDeleted();
            }}
          >
            Delete Expense
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-[12px] text-gray-600">
          Removing this expense updates the ledger and monthly profit totals immediately. Enter an
          active Manager or Owner PIN to authorize.
        </p>
        <div>
          <FieldLabel>Manager PIN *</FieldLabel>
          <Input
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="Enter PIN"
          />
        </div>
      </div>
    </Modal>
  );
}
