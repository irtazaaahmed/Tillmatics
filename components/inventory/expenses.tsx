'use client';

/**
 * Inventory ▸ Expenses — one nav leaf, three sections held in this page's own state.
 *
 *   Overview       the period in four figures, the same period as area/line charts,
 *                  the distribution donut and the compact this-vs-previous table
 *   Ledger & Cash  every traceable cost line with its module, the filters, and the
 *                  cash position: what left the till, what is still owed, what an
 *                  accountant can take away
 *   Audit & Daily  the daily P&L ladder (net sales − COGS − loss − payroll − other −
 *                  tax), the day-by-day table and the audit trail of who changed what
 *
 * The page owns no financial data except the manual lines. Everything else is read back
 * out of the modules that already record it — `pos:orders` for revenue, tax and refunds,
 * `state.transactions` for RECIPE_CONSUMPTION / SALE_CONSUMPTION (COGS) and WASTAGE /
 * STOCK_ADJUSTMENT_OUT / STOCK_COUNT_VARIANCE (loss), the one `Payroll run — …` expense
 * each finalize posts, and `state.expenses` for the manual lines. Purchases stay
 * `inProfit: false`: cash and stock move, profit does not, because the same goods are
 * charged as COGS on the day they are consumed.
 *
 * The arithmetic itself lives in `lib/expense-model.ts`, where a check can cover it.
 */

import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import {
  Area,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  CalendarDays,
  Download,
  FileSpreadsheet,
  HandCoins,
  Landmark,
  Pencil,
  Receipt,
  ScrollText,
  Search,
  Trash2,
  TrendingDown,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ChartTooltip } from '@/components/reports/chart-ui';
import { logActivity, useActivity } from '@/lib/audit-store';
import { canApprove, useSession } from '@/lib/session-store';
import { PAYROLL_EXPENSE_PREFIX, getStaffSnapshot } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { businessDateOf, formatMoney, usePosOrders } from '@/lib/pos-store';
import { creditOf, discountOf, grossOf } from '@/lib/finance-rollup';
import { downloadCsv } from '@/lib/csv-export';
import {
  deleteExpense,
  saveExpense,
  useExpenseCategories,
  useExpenses,
  useSuppliers,
  useTransactions,
  type Expense,
  type ExpenseCategory,
  type ExpenseStatus,
  type InventoryTransaction,
} from '@/lib/inventory-store';
import {
  BLURB,
  CONSUMPTION,
  DONUT_INK,
  LOSS,
  PERIODS,
  PURCHASES,
  SOURCES,
  TABLE_COLS,
  applyLine,
  bucketLabel,
  bucketRows,
  closeDay,
  dayShort,
  daysBetween,
  donutRows,
  emptyDays,
  marginOf,
  monthBounds,
  pctChange,
  periodSpan,
  prevStretch,
  profitLadder,
  round,
  sumLines,
  sumRows,
  isoOf,
  tableMinWidth,
  type DayRow,
  type MoneyLine,
  type Period,
  type TabKey,
} from '@/lib/expense-model';

/* ------------------------------ design tokens ------------------------------ */

/**
 * The module is monochrome, so one ink ladder drives both the DOM (through the classes
 * below) and the SVG (through these literals). `useDark` mirrors what the Settings theme
 * switch and the operating system both do to `<html>`, so a chart never paints black on black.
 */
function useDark(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const read = () => setDark(document.documentElement.classList.contains('dark') || (!document.documentElement.classList.contains('light') && mq.matches));
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    mq.addEventListener('change', read);
    return () => {
      observer.disconnect();
      mq.removeEventListener('change', read);
    };
  }, []);
  return dark;
}

const inkOf = (dark: boolean) => ({
  ink: dark ? '#ffffff' : '#000000',
  mid: dark ? '#a3a3a3' : '#737373',
  soft: dark ? '#d4d4d4' : '#404040',
  grid: dark ? '#262626' : '#eeeeee',
  axis: dark ? '#a3a3a3' : '#737373',
  band: dark ? '#404040' : '#e5e7eb',
});

/** One place for the recurring surfaces, so a dial turns the whole module. */
const PANEL = 'rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-neutral-700 dark:bg-neutral-900';
const CAPTION = 'text-[11px] font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400';
const CELL = 'px-3 py-3.5 text-[12px]';
const TH = 'whitespace-nowrap px-3 py-3.5 text-[12px] font-normal';
const INPUT =
  'min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-[13px] text-gray-900 outline-none transition-colors placeholder:text-gray-400 hover:border-gray-400 focus:border-gray-500 focus:ring-2 focus:ring-gray-900/10 dark:border-neutral-700 dark:bg-neutral-950 dark:text-gray-100 dark:hover:border-neutral-600';
const BTN =
  'cursor-pointer rounded-lg border border-gray-300 bg-white px-4 text-[12px] font-semibold text-gray-700 transition-colors hover:bg-gray-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-gray-200 dark:hover:bg-neutral-800';
const SOLID = 'bg-[#000000] text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-gray-200';

const TABS: { key: TabKey; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { key: 'overview', label: 'Overview', icon: Activity },
  { key: 'ledger', label: 'Ledger & Cash', icon: ScrollText },
  { key: 'audit', label: 'Audit & Daily P&L', icon: FileSpreadsheet },
];

/* -------------------------------- primitives ------------------------------- */

function Card({
  title,
  action,
  note,
  className = '',
  children,
}: {
  title?: string;
  action?: ReactNode;
  note?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`${PANEL} ${className}`}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
          {title && <h3 className={CAPTION}>{title}</h3>}
          {action}
        </div>
      )}
      <div className={`px-4 pb-4 ${title || action ? 'pt-3' : 'pt-4'}`}>{children}</div>
      {note && <p className="border-t border-gray-100 px-4 py-3 text-[11px] leading-relaxed text-gray-500 dark:border-neutral-800 dark:text-gray-400">{note}</p>}
    </section>
  );
}

/** The KPI card. The trend chip goes solid when the figure moved the wrong way. */
function Kpi({
  label,
  value,
  delta,
  better,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string;
  delta: string;
  better: boolean;
  hint: string;
  icon: ComponentType<{ className?: string }>;
}) {
  const down = delta.startsWith('-');
  return (
    <div className={`${PANEL} flex min-h-[120px] flex-col justify-between gap-2 p-4`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400">{label}</p>
        <Icon className="h-4 w-4 shrink-0 text-gray-400 dark:text-gray-500" />
      </div>
      <p className="text-[22px] font-bold leading-none tabular-nums text-gray-900 dark:text-gray-50">{value}</p>
      <div className="flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-1 text-[11px] font-semibold tabular-nums ${better ? 'border border-gray-300 text-gray-600 dark:border-neutral-700 dark:text-gray-300' : SOLID}`}>
          {delta && (down ? <ArrowDownRight className="h-3 w-3" /> : <ArrowUpRight className="h-3 w-3" />)}
          {delta || 'no prior'}
        </span>
        <p className="truncate text-right text-[11px] text-gray-500 dark:text-gray-400">{hint}</p>
      </div>
    </div>
  );
}

/** Cash that moved reads solid; anything still owed or non-cash reads outlined. */
function Chip({ text, solid }: { text: string; solid: boolean }) {
  return (
    <span className={`inline-flex min-w-[70px] justify-center rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-wide ${solid ? SOLID : 'border border-gray-300 bg-white text-gray-700 dark:border-neutral-600 dark:bg-neutral-950 dark:text-gray-200'}`}>
      {text}
    </span>
  );
}

/** The share bar under a P&L line: filled against net sales, no colour needed. */
function Share({ part, whole, ink }: { part: number; whole: number; ink: ReturnType<typeof inkOf> }) {
  const pct = whole > 0 ? Math.min(100, (Math.abs(part) / whole) * 100) : 0;
  return (
    <div className="h-1 w-full overflow-hidden rounded-full" style={{ background: ink.band }}>
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: ink.ink }} />
    </div>
  );
}

function Empty({
  filtered,
  title,
  filteredTitle,
  body,
  filteredBody,
  icon: Icon,
}: {
  filtered: boolean;
  title: string;
  filteredTitle: string;
  body: string;
  filteredBody: string;
  icon: ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center py-14 text-center">
      <div className="mb-3 mt-2 flex h-14 w-14 items-center justify-center rounded-lg bg-gray-100 dark:bg-neutral-800">
        <Icon className="h-6 w-6 text-gray-500 dark:text-gray-400" />
      </div>
      <h3 className="mb-2 text-[15px] font-bold text-gray-900 dark:text-gray-50">{filtered ? filteredTitle : title}</h3>
      <p className="max-w-md text-[13px] leading-relaxed text-gray-500 dark:text-gray-400">{filtered ? filteredBody : body}</p>
    </div>
  );
}

function ColGroup({ widths }: { widths: readonly number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

/** Matte black header band — never the literal `bg-black` class, which the global
 *  `.inv-tables thead tr.bg-black` rule repaints with a gradient. */
const HEAD_ROW = 'border-b border-gray-200 bg-[#000000] text-[12px] text-white dark:border-neutral-700';

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative min-w-[200px] flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={`${INPUT} w-full pl-9`} />
      {value && (
        <button type="button" aria-label={`Clear ${placeholder}`} onClick={() => onChange('')} className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-md p-1.5 text-gray-400 hover:bg-gray-100 dark:hover:bg-neutral-800">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

function FilterSelect({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: { value: string; label: string }[] }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${INPUT} cursor-pointer`}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/* ------------------------------- the screen -------------------------------- */

export default function Expenses() {
  /** The sidebar addresses this screen as one leaf; the three sections are the page's own state. */
  const [tab, setTab] = useState<TabKey>('overview');
  const dark = useDark();
  const ink = useMemo(() => inkOf(dark), [dark]);
  const tick = useMemo(() => ({ fill: ink.axis, fontSize: 11, fontWeight: 500 }), [ink]);

  const session = useSession();
  const orders = usePosOrders();
  const expenses = useExpenses();
  const transactions = useTransactions();
  const activity = useActivity();
  /** Reading is any admin session; writing and deleting need a manager or owner. */
  const mayWrite = !!session && canApprove(session.role);

  const now = new Date();
  const today = isoOf(now);
  const thisMonth = monthBounds(now);

  /* --------------------------- windows and day rows -------------------------- */

  /** The calendar month in progress: what the Daily P&L prints, day by day. */
  const monthDays = useMemo(() => daysBetween(thisMonth.from, thisMonth.to), [thisMonth.from, thisMonth.to]);
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const lines = useMemo<MoneyLine[]>(() => {
    const out: MoneyLine[] = [];
    const txnDay = (t: InventoryTransaction) => (t.timestamp || '').slice(0, 10);
    for (const t of transactions) {
      const day = txnDay(t);
      const cost = Math.abs(t.totalCost || 0);
      if (!day || !cost) continue;
      if (CONSUMPTION.has(t.type)) {
        out.push({ id: `txn-${t.id}`, date: day, description: `${t.itemName} — ${t.reason || 'consumed'}`, category: 'Cost of goods sold', source: 'Inventory', amount: round(cost), settle: 'Consumed', inProfit: true, tillCash: false, ref: t.referenceId ?? t.sourceKey ?? `txn:${t.id}` });
      } else if (LOSS.has(t.type)) {
        out.push({ id: `txn-${t.id}`, date: day, description: `${t.itemName} — ${t.reason || t.type.toLowerCase().replace(/_/g, ' ')}`, category: 'Inventory loss', source: t.type === 'WASTAGE' ? 'Wastage' : 'Inventory', amount: round(cost), settle: 'Adjusted', inProfit: true, tillCash: false, ref: t.referenceId ?? `txn:${t.id}` });
      } else if (t.type === 'PURCHASE_RECEIPT') {
        out.push({ id: `txn-${t.id}`, date: day, description: `Goods received — ${t.itemName}`, category: PURCHASES, source: 'Procurement', amount: round(cost), settle: 'Cash out', inProfit: false, tillCash: false, ref: t.referenceId ?? `txn:${t.id}` });
      }
    }
    for (const e of expenses) {
      const isPayroll = e.description.startsWith(PAYROLL_EXPENSE_PREFIX);
      out.push({
        id: `exp-${e.id}`,
        date: e.date,
        description: e.description,
        category: e.category,
        source: isPayroll ? 'Payroll' : 'Expenses',
        amount: round(e.amount),
        settle: e.status === 'Paid' ? 'Paid' : 'Unpaid',
        inProfit: true,
        // Only a manual line tendered cash empties the drawer; a run is posted on transfer.
        tillCash: !isPayroll && e.paymentMethod === 'Cash',
        ref: `expense:${e.id}`,
      });
    }
    for (const o of live) {
      const back = (o.refundAmount || 0) + (o.reversalAmount || 0);
      if (back <= 0) continue;
      out.push({ id: `ref-${o.orderNumber}`, date: businessDateOf(o.createdAt), description: `Refund / reversal on order #${o.orderNumber}`, category: 'Refunds', source: 'Cashier', amount: round(back), settle: 'Paid', inProfit: false, tillCash: false, ref: `order:${o.orderNumber}` });
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [transactions, expenses, live]);

  /** Fold one stretch of days into the per-day rows every figure on this page reads. */
  const fold = useMemo(
    () => (dayList: string[]) => {
      const map = emptyDays(dayList);
      for (const o of live) {
        const row = map.get(businessDateOf(o.createdAt));
        if (!row) continue;
        row.gross += grossOf(o);
        row.discounts += discountOf(o);
        row.refunds += (o.refundAmount || 0) + (o.reversalAmount || 0);
        row.cash += o.cash || 0;
        row.card += o.card || 0;
        row.online += o.online || 0;
        row.onAccount += creditOf(o);
        row.tax += o.tax?.amount || 0;
        row.tickets += 1;
      }
      for (const l of lines) {
        const row = map.get(l.date);
        if (row) applyLine(row, l);
      }
      return [...map.values()].map(closeDay);
    },
    [live, lines],
  );

  const monthRows = useMemo(() => fold(monthDays), [fold, monthDays]);
  const monthTotals = useMemo(() => sumRows(monthRows), [monthRows]);
  const monthPrevDays = useMemo(() => prevStretch(monthDays), [monthDays]);
  const monthPrevTotals = useMemo(() => sumRows(fold(monthPrevDays)), [fold, monthPrevDays]);

  /* --------------------------------- period --------------------------------- */

  /** The pill toggle drives the whole Overview tab: totals, charts, table and its CSV. */
  const [period, setPeriod] = useState<Period>('daily');
  const span = useMemo(() => periodSpan(period, thisMonth.from, today), [period, thisMonth.from, today]);
  const periodDays = useMemo(() => daysBetween(span.from, span.to), [span.from, span.to]);
  const periodIn = useMemo(() => new Set(periodDays), [periodDays]);
  const periodRows = useMemo(() => fold(periodDays), [fold, periodDays]);
  const periodTotals = useMemo(() => sumRows(periodRows), [periodRows]);
  const periodPrevDays = useMemo(() => prevStretch(periodDays), [periodDays]);
  const periodPrevIn = useMemo(() => new Set(periodPrevDays), [periodPrevDays]);
  const periodPrevTotals = useMemo(() => sumRows(fold(periodPrevDays)), [fold, periodPrevDays]);
  const buckets = useMemo(() => bucketRows(periodRows, period), [periodRows, period]);

  /** Revenue − Net is Expenses by construction, so the three series always reconcile. */
  const series = useMemo(
    () =>
      buckets.map((r) => ({
        label: bucketLabel(r.day, period),
        Revenue: Math.round(r.netSales),
        Expenses: Math.round(r.netSales - r.net),
        'Net Profit': Math.round(r.net),
        Margin: r.netSales ? +((r.net / r.netSales) * 100).toFixed(1) : 0,
      })),
    [buckets, period],
  );

  const distribution = useMemo(() => donutRows(lines, periodIn), [lines, periodIn]);
  const distributionTotal = useMemo(() => round(distribution.reduce((a, r) => a + r.value, 0)), [distribution]);

  /* --------------------------------- figures -------------------------------- */

  const totalExpenses = round(periodTotals.cogs + periodTotals.loss + periodTotals.totalOpex + periodTotals.tax);
  const prevTotalExpenses = round(periodPrevTotals.cogs + periodPrevTotals.loss + periodPrevTotals.totalOpex + periodPrevTotals.tax);
  const costBase = round(periodTotals.cogs + periodTotals.loss);
  const tillOut = useMemo(() => sumLines(lines, periodIn, (l) => l.tillCash), [lines, periodIn]);
  const prevTillOut = useMemo(() => sumLines(lines, periodPrevIn, (l) => l.tillCash), [lines, periodPrevIn]);
  const margin = marginOf(periodTotals);
  const prevMargin = marginOf(periodPrevTotals);

  /** Per-day shape the Audit tab needs: best, worst, quiet, volatile. */
  const dayStats = useMemo(() => {
    const withData = monthRows.filter((r) => r.gross || r.cogs || r.loss || r.other || r.payroll);
    const byNetSales = [...monthRows].sort((a, b) => b.netSales - a.netSales);
    const byNet = [...monthRows].sort((a, b) => a.net - b.net);
    return {
      activeDays: withData.length,
      lossDays: monthRows.filter((r) => r.net < 0).length,
      salesDays: monthRows.filter((r) => r.tickets > 0).length,
      best: byNetSales[0]?.netSales ? byNetSales[0] : undefined,
      worst: byNet[0],
      costShare: monthTotals.netSales ? ((monthTotals.cogs + monthTotals.loss) / monthTotals.netSales) * 100 : 0,
    };
  }, [monthRows, monthTotals]);

  /** Net sales split by channel, for the summary export. */
  const byChannel = useMemo(() => {
    const acc: Record<string, number> = { 'dine-in': 0, takeaway: 0, delivery: 0 };
    for (const o of live) {
      if (!periodIn.has(businessDateOf(o.createdAt))) continue;
      acc[o.orderType] = round((acc[o.orderType] ?? 0) + grossOf(o) - discountOf(o));
    }
    return acc;
  }, [live, periodIn]);

  /* ------------------------------ the ledger ------------------------------- */

  const [query, setQuery] = useState('');
  const [fCategory, setFCategory] = useState('all');
  const [fSource, setFSource] = useState('all');
  const [fSettle, setFSettle] = useState('all');
  const [fromDate, setFromDate] = useState(thisMonth.from);
  const [toDate, setToDate] = useState(thisMonth.to);
  const [minAmount, setMinAmount] = useState('');
  const [sortKey, setSortKey] = useState<'date' | 'amount'>('date');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [edit, setEdit] = useState<Expense | 'new' | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [pin, setPin] = useState('');
  const [dayQuery, setDayQuery] = useState('');
  const [dayFilter, setDayFilter] = useState('all');
  const [actQuery, setActQuery] = useState('');
  const [actFilter, setActFilter] = useState('all');

  /** The managed picklist, plus any name already on a line, so history never
   *  loses its own label — including a category retired in Finance ▸ Categories. */
  const categoryDefs = useExpenseCategories();
  const categories = useMemo(() => {
    const set = new Set<string>(categoryDefs.filter((c) => c.active).map((c) => c.name));
    for (const l of lines) set.add(l.category);
    return [...set].sort();
  }, [lines, categoryDefs]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const min = Number(minAmount) || 0;
    const rows = lines.filter(
      (l) =>
        (!fromDate || l.date >= fromDate) &&
        (!toDate || l.date <= toDate) &&
        l.amount >= min &&
        (fCategory === 'all' || l.category === fCategory) &&
        (fSource === 'all' || l.source === fSource) &&
        (fSettle === 'all' || l.settle === fSettle) &&
        (!q || l.description.toLowerCase().includes(q) || l.ref.toLowerCase().includes(q)),
    );
    rows.sort((a, b) => {
      const v = sortKey === 'amount' ? a.amount - b.amount : a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
      return sortDir === 'desc' ? -v : v;
    });
    return rows;
  }, [lines, fromDate, toDate, minAmount, query, fCategory, fSource, fSettle, sortKey, sortDir]);

  const ledgerCounted = round(shown.filter((l) => l.inProfit).reduce((s, l) => s + l.amount, 0));
  const ledgerExcluded = round(shown.filter((l) => !l.inProfit).reduce((s, l) => s + l.amount, 0));
  const ledgerTillOut = round(shown.filter((l) => l.tillCash).reduce((s, l) => s + l.amount, 0));
  const ledgerPurchases = round(shown.filter((l) => l.category === PURCHASES).reduce((s, l) => s + l.amount, 0));
  const owed = round(shown.filter((l) => l.settle === 'Unpaid').reduce((s, l) => s + l.amount, 0));

  /** The tender sums follow the ledger's own From/To, not the calendar month, so the cash
   *  card and the table above it always describe the same range. */
  const ledgerRange = useMemo(() => (fromDate && toDate ? daysBetween(fromDate, toDate) : []), [fromDate, toDate]);
  const ledgerTotals = useMemo(() => sumRows(fold(ledgerRange)), [fold, ledgerRange]);

  const resetLedger = () => {
    setQuery('');
    setFCategory('all');
    setFSource('all');
    setFSettle('all');
    setMinAmount('');
    setFromDate(thisMonth.from);
    setToDate(thisMonth.to);
  };

  /** Accounts payable by vendor, largest first — what the ledger's unpaid lines owe. */
  const payable = useMemo(() => {
    const map = new Map<string, { vendor: string; amount: number; lines: number; oldest: string }>();
    for (const l of shown) {
      if (l.settle !== 'Unpaid') continue;
      const vendor = (l.id.startsWith('exp-') && expenses.find((e) => e.id === Number(l.id.slice(4)))?.vendor) || l.source;
      const row = map.get(vendor) ?? { vendor, amount: 0, lines: 0, oldest: l.date };
      row.amount = round(row.amount + l.amount);
      row.lines += 1;
      if (l.date < row.oldest) row.oldest = l.date;
      map.set(vendor, row);
    }
    return [...map.values()].sort((a, b) => b.amount - a.amount);
  }, [shown, expenses]);

  // Anything off the month default is a filter, so Reset and the empty copy stay honest.
  const ledgerFiltered =
    query.trim() !== '' ||
    fCategory !== 'all' ||
    fSource !== 'all' ||
    fSettle !== 'all' ||
    minAmount !== '' ||
    fromDate !== thisMonth.from ||
    toDate !== thisMonth.to;

  // The banner owns the "Add expense" button, on the sub-tab whose table lists the manual
  // lines it creates. It fires `pos:add-expense`; the write gate stays here, beside the store.
  useEffect(() => {
    const onAdd = () => {
      if (mayWrite) setEdit('new');
    };
    window.addEventListener('pos:add-expense', onAdd as EventListener);
    return () => window.removeEventListener('pos:add-expense', onAdd as EventListener);
  }, [mayWrite]);

  /* ------------------------------- band rows -------------------------------- */

  /** The period's figures against the stretch before it — the Overview table, and its CSV. */
  const summaryRows: { label: string; now: number; before: number }[] = [
    { label: 'Net sales', now: periodTotals.netSales, before: periodPrevTotals.netSales },
    { label: 'COGS', now: periodTotals.cogs, before: periodPrevTotals.cogs },
    { label: 'Inventory loss', now: periodTotals.loss, before: periodPrevTotals.loss },
    { label: 'Gross profit', now: periodTotals.grossProfit, before: periodPrevTotals.grossProfit },
    { label: 'Payroll', now: periodTotals.payroll, before: periodPrevTotals.payroll },
    { label: 'Other expenses', now: periodTotals.other, before: periodPrevTotals.other },
    { label: 'Tax', now: periodTotals.tax, before: periodPrevTotals.tax },
    { label: 'Net profit', now: periodTotals.net, before: periodPrevTotals.net },
  ];

  const dayShown = [...monthRows].reverse().filter((r) => {
    const q = dayQuery.trim().toLowerCase();
    return (dayFilter === 'all' || (dayFilter === 'sales' ? r.tickets > 0 : r.net < 0)) && (!q || `${dayShort(r.day)} ${r.day}`.toLowerCase().includes(q));
  });

  /** Financial events, counted and searchable — the same trail the Audit Log tab holds. */
  const actStats = useMemo(() => {
    const scoped = activity.filter((a) => /expense|payroll|refund/i.test(`${a.action} ${a.detail}`));
    const q = actQuery.trim().toLowerCase();
    const rows = scoped.filter((a) => (!q || `${a.action} ${a.detail} ${a.severity ?? ''}`.toLowerCase().includes(q)) && (actFilter === 'all' || a.severity === actFilter));
    return {
      total: scoped.length,
      writes: scoped.filter((a) => /added|updated|deleted/i.test(a.action)).length,
      flagged: scoped.filter((a) => a.severity === 'warning' || a.severity === 'critical').length,
      rows,
      filtered: q.length > 0 || actFilter !== 'all',
    };
  }, [activity, actQuery, actFilter]);

  /** Category totals follow the ledger's own filters, so the CSV matches the table. */
  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of shown) {
      if (!l.inProfit) continue;
      map.set(l.category, round((map.get(l.category) ?? 0) + l.amount));
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [shown]);

  const staffName = (id: string) => {
    const member = getStaffSnapshot().find((s) => s.id === id);
    return member ? fullName(member) : 'System';
  };

  /* --------------------------------- reports -------------------------------- */

  const txnInRange = (t: InventoryTransaction) => {
    const day = t.timestamp.slice(0, 10);
    return day >= fromDate && (!toDate || day <= toDate);
  };

  const reports: { label: string; run: () => void }[] = [
    {
      label: 'Daily P&L',
      run: () =>
        downloadCsv(
          'daily-profit-loss',
          ['Date', 'Net sales', 'COGS', 'Inventory loss', 'Gross profit', 'Payroll', 'Other expenses', 'Total operating', 'Tax', 'Net profit'],
          monthRows.map((r) => [r.day, r.netSales, r.cogs, r.loss, r.grossProfit, r.payroll, r.other, r.totalOpex, r.tax, r.net]),
        ),
    },
    {
      label: 'Financial summary',
      run: () =>
        downloadCsv('financial-summary', ['Metric', `${span.from} to ${span.to}`, 'Previous window'], [
          ...summaryRows.map((r) => [r.label, r.now, r.before]),
          ['Margin %', margin.toFixed(1), prevMargin.toFixed(1)],
          ['Cash out of the till', tillOut, ''],
          ['Dine-in net sales', byChannel['dine-in'] ?? 0, ''],
          ['Takeaway net sales', byChannel.takeaway ?? 0, ''],
          ['Delivery net sales', byChannel.delivery ?? 0, ''],
        ]),
    },
    {
      label: 'Expense ledger',
      run: () =>
        downloadCsv(
          'expense-ledger',
          ['Date', 'Description', 'Category', 'Source module', 'Amount', 'Payment status', 'Reference', 'Counts in profit', 'Left the till'],
          shown.map((l) => [l.date, l.description, l.category, l.source, l.amount, l.settle, l.ref, l.inProfit ? 'yes' : 'no', l.tillCash ? 'yes' : 'no']),
        ),
    },
    { label: 'Category totals', run: () => downloadCsv('expense-by-category', ['Category', 'Amount'], byCategory) },
    {
      label: 'Consumption (COGS)',
      run: () =>
        downloadCsv(
          'inventory-consumption',
          ['Date', 'Item', 'Qty', 'Unit', 'Unit cost', 'Cost', 'Order ref'],
          transactions.filter((t) => CONSUMPTION.has(t.type) && txnInRange(t)).map((t) => [t.timestamp.slice(0, 10), t.itemName, t.quantity, t.unit, t.unitCost, t.totalCost, t.referenceId ?? '']),
        ),
    },
    {
      label: 'Payroll expense',
      run: () =>
        downloadCsv(
          'payroll-expense',
          ['Date', 'Description', 'Amount', 'Status', 'Approved by'],
          expenses.filter((e) => e.description.startsWith(PAYROLL_EXPENSE_PREFIX) && e.date >= fromDate && (!toDate || e.date <= toDate)).map((e) => [e.date, e.description, e.amount, e.status, e.approvedBy]),
        ),
    },
    {
      label: 'Manual expenses',
      run: () =>
        downloadCsv(
          'manual-expenses',
          ['Date', 'Category', 'Description', 'Vendor', 'Amount', 'Method', 'Status', 'Approved by'],
          expenses.filter((e) => !e.description.startsWith(PAYROLL_EXPENSE_PREFIX) && e.date >= fromDate && (!toDate || e.date <= toDate)).map((e) => [e.date, e.category, e.description, e.vendor, e.amount, e.paymentMethod, e.status, e.approvedBy]),
        ),
    },
    {
      label: 'Accounts payable',
      run: () => downloadCsv('accounts-payable', ['Vendor', 'Owed', 'Open lines', 'Oldest'], payable.map((p) => [p.vendor, p.amount, p.lines, p.oldest])),
    },
  ];

  const runReport = (label: string) => reports.find((r) => r.label === label)?.run();

  /** The one-click accountant view: the pack every close needs, in one click. */
  const accountantPack = () => {
    for (const label of ['Financial summary', 'Daily P&L', 'Expense ledger', 'Accounts payable']) runReport(label);
  };

  if (!session) {
    return (
      <div className={`${PANEL} flex min-h-[40vh] items-center justify-center p-6 text-center text-[13px] text-gray-500 dark:text-gray-400`}>
        No signed-in session — the financial ledger is only readable from inside the admin panel.
      </div>
    );
  }

  const windowLabel =
    period === 'daily'
      ? `${dayShort(span.from)} – ${dayShort(span.to)}`
      : period === 'weekly'
        ? `${buckets.length} weeks to ${dayShort(span.to)}`
        : period === 'monthly'
          ? `${buckets.length} months to ${dayShort(span.to)}`
          : `${buckets.length} years to ${span.to.slice(0, 4)}`;

  const sortHead = (key: 'date' | 'amount', label: string) => (
    <th className={TH} aria-sort={sortKey === key ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none'}>
      <button
        type="button"
        onClick={() => {
          setSortKey(key);
          setSortDir((d) => (sortKey === key && d === 'desc' ? 'asc' : 'desc'));
        }}
        className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-1 text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
      >
        {label}
        {sortKey === key ? (sortDir === 'desc' ? '↓' : '↑') : ''}
      </button>
    </th>
  );

  const donutPalette = DONUT_INK[dark ? 'dark' : 'light'];

  return (
    <div className="flex flex-col gap-4">
      {/* ── the switch ─────────────────────────────────────────────────────────── */}
      <nav role="tablist" aria-label="Expenses sections" className={`${PANEL} flex flex-wrap gap-1 p-1.5`}>
        {TABS.map((t) => {
          const on = t.key === tab;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`exp-tab-${t.key}`}
              aria-selected={on}
              aria-controls="expenses-panel"
              onClick={() => setTab(t.key)}
              className={`inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-[13px] font-bold transition-colors ${on ? SOLID : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-neutral-800'}`}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </nav>

      {/* ── the caption, read from BLURB for the active tab ───────────────────────── */}
      <p className="-mt-2 px-1 text-[13px] leading-relaxed text-gray-600 dark:text-gray-300">{BLURB[tab]}</p>

      {/* ── only the active panel mounts, so a chart never measures zero ──────────── */}
      <div role="tabpanel" id="expenses-panel" aria-labelledby={`exp-tab-${tab}`} className="flex flex-col gap-4">
        {tab === 'overview' && (
          <>
            <div className={`${PANEL} flex flex-wrap items-center justify-between gap-3 p-3`}>
              <p className={CAPTION}>{windowLabel}</p>
              <div role="group" aria-label="Chart period" className="inline-flex flex-wrap rounded-full border border-gray-200 bg-gray-50 p-1 dark:border-neutral-700 dark:bg-neutral-950">
                {PERIODS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    aria-pressed={period === p.value}
                    onClick={() => setPeriod(p.value)}
                    className={`min-h-10 cursor-pointer rounded-full px-4 text-[13px] font-semibold transition-colors ${period === p.value ? SOLID : 'text-gray-600 hover:bg-white dark:text-gray-300 dark:hover:bg-neutral-800'}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid w-full grid-cols-2 gap-3 xl:grid-cols-4">
              <Kpi
                label="Total expenses"
                value={formatMoney(totalExpenses)}
                delta={pctChange(totalExpenses, prevTotalExpenses)}
                better={totalExpenses <= prevTotalExpenses}
                hint="COGS + loss + payroll + other + tax"
                icon={TrendingDown}
              />
              <Kpi
                label="Net vs COGS"
                value={formatMoney(periodTotals.grossProfit)}
                delta={pctChange(periodTotals.grossProfit, periodPrevTotals.grossProfit)}
                better={periodTotals.grossProfit >= periodPrevTotals.grossProfit}
                hint={`${formatMoney(costBase)} cost on ${formatMoney(periodTotals.netSales)} sales`}
                icon={Boxes}
              />
              <Kpi label="Payroll" value={formatMoney(periodTotals.payroll)} delta={pctChange(periodTotals.payroll, periodPrevTotals.payroll)} better={periodTotals.payroll <= periodPrevTotals.payroll} hint="The one line each payroll run posts" icon={Users} />
              <Kpi label="Cash out" value={formatMoney(tillOut)} delta={pctChange(tillOut, prevTillOut)} better={tillOut <= prevTillOut} hint="Manual lines tendered cash" icon={Wallet} />
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <Card title="Revenue, cost and profit" className="xl:col-span-2">
                {series.length === 0 || series.every((r) => !r.Revenue && !r.Expenses) ? (
                  <Empty filtered={false} title="Nothing sold or spent in this period" filteredTitle="Nothing sold or spent in this period" body="Settled tickets and posted costs draw these areas." filteredBody="Settled tickets and posted costs draw these areas." icon={Activity} />
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <ComposedChart data={series}>
                      <defs>
                        <linearGradient id="expFillRevenue" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={ink.ink} stopOpacity={0.18} />
                          <stop offset="100%" stopColor={ink.ink} stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="expFillExpenses" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={ink.mid} stopOpacity={0.2} />
                          <stop offset="100%" stopColor={ink.mid} stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={ink.grid} vertical={false} />
                      <XAxis dataKey="label" tick={tick} tickLine={false} axisLine={{ stroke: ink.grid }} interval="preserveStartEnd" minTickGap={16} />
                      <YAxis tick={tick} tickLine={false} axisLine={false} width={72} tickFormatter={(v: number) => v.toLocaleString('en-US')} />
                      <Tooltip cursor={{ stroke: ink.mid, strokeWidth: 1, strokeDasharray: '4 4' }} content={(p) => <ChartTooltip {...p} valueMap={{ Revenue: formatMoney, Expenses: formatMoney, 'Net Profit': formatMoney }} />} />
                      <Legend wrapperStyle={{ fontSize: 11, color: ink.axis }} />
                      <ReferenceLine y={0} stroke={ink.mid} strokeDasharray="4 4" />
                      <Area type="monotone" dataKey="Revenue" stroke={ink.ink} strokeWidth={2} fill="url(#expFillRevenue)" dot={false} activeDot={{ r: 4 }} />
                      <Area type="monotone" dataKey="Expenses" stroke={ink.mid} strokeWidth={2} fill="url(#expFillExpenses)" dot={false} activeDot={{ r: 4 }} />
                      <Line type="monotone" dataKey="Net Profit" stroke={ink.soft} strokeWidth={2} strokeDasharray="6 3" dot={false} activeDot={{ r: 4 }} />
                    </ComposedChart>
                  </ResponsiveContainer>
                )}
              </Card>

              <Card title="Net profit & margin" note={`Period margin ${margin.toFixed(1)}% · previous ${prevMargin.toFixed(1)}%`}>
                {series.some((r) => r['Net Profit'] || r.Margin) ? (
                  <ResponsiveContainer width="100%" height={232}>
                    <LineChart data={series}>
                      <CartesianGrid stroke={ink.grid} vertical={false} />
                      <XAxis dataKey="label" tick={{ ...tick, fontSize: 10 }} tickLine={false} axisLine={{ stroke: ink.grid }} interval="preserveStartEnd" minTickGap={16} />
                      <YAxis yAxisId="money" tick={{ ...tick, fontSize: 10 }} tickLine={false} axisLine={false} width={54} />
                      <YAxis yAxisId="pct" orientation="right" tick={{ ...tick, fontSize: 10 }} tickLine={false} axisLine={false} width={38} unit="%" />
                      <Tooltip cursor={{ stroke: ink.mid, strokeWidth: 1, strokeDasharray: '4 4' }} content={(p) => <ChartTooltip {...p} valueMap={{ 'Net Profit': formatMoney, Margin: (v: number) => `${v.toFixed(1)}%` }} />} />
                      <Legend wrapperStyle={{ fontSize: 11, color: ink.axis }} />
                      <ReferenceLine yAxisId="money" y={0} stroke={ink.mid} strokeDasharray="4 4" />
                      <Line yAxisId="money" type="monotone" dataKey="Net Profit" stroke={ink.ink} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                      <Line yAxisId="pct" type="monotone" dataKey="Margin" stroke={ink.mid} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4 }} />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <Empty filtered={false} title="No profit to plot yet" filteredTitle="No profit to plot yet" body="The line needs a bucket with sales or costs on it." filteredBody="The line needs a bucket with sales or costs on it." icon={Activity} />
                )}
              </Card>

              <Card title="Where the cost went">
                {distribution.length === 0 ? (
                  <Empty filtered={false} title="Nothing spent in this period" filteredTitle="Nothing spent in this period" body="Consumption, payroll and manual lines all land here." filteredBody="Consumption, payroll and manual lines all land here." icon={TrendingDown} />
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="relative">
                      <ResponsiveContainer width="100%" height={200}>
                        <PieChart>
                          <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ value: formatMoney }} />} />
                          <Pie data={distribution} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="88%" paddingAngle={1} stroke={dark ? '#171717' : '#ffffff'} strokeWidth={2}>
                            {distribution.map((d, i) => (
                              <Cell key={d.name} fill={donutPalette[i % donutPalette.length]} />
                            ))}
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                        <span className={CAPTION}>Total</span>
                        <span className="text-[15px] font-semibold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(distributionTotal)}</span>
                      </div>
                    </div>
                    <ul className="flex flex-col gap-1.5 text-[12px]">
                      {distribution.map((d, i) => (
                        <li key={d.name} className="flex items-center gap-2">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: donutPalette[i % donutPalette.length] }} />
                          <span className="min-w-0 flex-1 truncate text-gray-600 dark:text-gray-300">{d.name}</span>
                          <span className="w-12 text-right tabular-nums text-gray-400">{((d.value / distributionTotal) * 100).toFixed(1)}%</span>
                          <span className="w-28 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(d.value)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>

              <Card title="This period against the one before" className="xl:col-span-2">
                <div className="inv-no-scrollbar max-h-[60vh] overflow-auto rounded-xl border border-gray-200 dark:border-neutral-700">
                  <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: tableMinWidth('summary') }}>
                    <ColGroup widths={TABLE_COLS.summary} />
                    <thead className="sticky top-0 z-20">
                      <tr className={HEAD_ROW}>
                        <th className={`${TH} text-left`}>Metric</th>
                        <th className={`${TH} text-center`}>This period</th>
                        <th className={`${TH} text-center`}>Previous</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summaryRows.map((r) => (
                        <tr key={r.label} className="group border-b border-gray-100 transition-colors last:border-0 dark:border-neutral-800">
                          <td className={`${CELL} text-left font-semibold text-gray-900 dark:text-gray-100`}>{r.label}</td>
                          <td className={`${CELL} text-center tabular-nums text-gray-900 dark:text-gray-50`}>{formatMoney(r.now)}</td>
                          <td className={`${CELL} text-center tabular-nums text-gray-500 dark:text-gray-400`}>
                            {formatMoney(r.before)}
                            {r.before ? <span className="ml-2 text-[11px] text-gray-400">{pctChange(r.now, r.before)}</span> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </>
        )}

        {tab === 'ledger' && (
          <>
            <div className="grid w-full grid-cols-2 gap-3 xl:grid-cols-4">
              <Kpi label="Lines shown" value={String(shown.length)} delta="" better={shown.length > 0} hint={`of ${lines.length} traced cost lines`} icon={Receipt} />
              <Kpi label="Counted in profit" value={formatMoney(ledgerCounted)} delta="" better={ledgerCounted <= totalExpenses} hint="What these filters leave" icon={TrendingDown} />
              <Kpi label="Not in profit" value={formatMoney(ledgerExcluded)} delta="" better hint="Purchases and refunds" icon={Boxes} />
              <Kpi label="Still owed" value={formatMoney(owed)} delta="" better={owed === 0} hint={`${payable.length} vendor${payable.length === 1 ? '' : 's'}`} icon={HandCoins} />
            </div>

            <Card
              title="Master ledger"
              action={
                <button type="button" onClick={() => runReport('Expense ledger')} className={`${BTN} inline-flex min-h-10 items-center gap-1.5 px-3`}>
                  <Download className="h-3.5 w-3.5" /> Export what is filtered
                </button>
              }
            >
              <div className="flex flex-wrap items-center gap-3">
                <SearchBox value={query} onChange={setQuery} placeholder="Search description or reference…" />
                <FilterSelect value={fCategory} onChange={setFCategory} label="Filter by category" options={[{ value: 'all', label: 'All categories' }, ...categories.map((c) => ({ value: c, label: c }))]} />
                <FilterSelect value={fSource} onChange={setFSource} label="Filter by source module" options={[{ value: 'all', label: 'All modules' }, ...SOURCES.map((s) => ({ value: s, label: s }))]} />
                <FilterSelect value={fSettle} onChange={setFSettle} label="Filter by payment status" options={[{ value: 'all', label: 'Any status' }, ...['Paid', 'Unpaid', 'Consumed', 'Adjusted', 'Cash out'].map((s) => ({ value: s, label: s }))]} />
                <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  From
                  <input type="date" aria-label="Ledger from date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={INPUT} />
                </label>
                <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  To
                  <input type="date" aria-label="Ledger to date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={INPUT} />
                </label>
                <label className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  Min Rs
                  <input type="number" min={0} inputMode="numeric" aria-label="Minimum amount" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} placeholder="0" className={`${INPUT} w-28 tabular-nums`} />
                </label>
                {ledgerFiltered && (
                  <button type="button" onClick={resetLedger} className={`${BTN} inline-flex min-h-11 items-center gap-1.5`}>
                    <X className="h-3.5 w-3.5" /> Reset filters
                  </button>
                )}
              </div>

              <div className="inv-no-scrollbar mt-3 max-h-[60vh] overflow-auto rounded-xl border border-gray-200 dark:border-neutral-700">
                <table className={`w-full table-fixed border-collapse text-[12px]${shown.length === 0 ? ' h-full' : ''}`} style={{ minWidth: tableMinWidth('ledger') }}>
                  <ColGroup widths={TABLE_COLS.ledger} />
                  <thead className="sticky top-0 z-20">
                    <tr className={HEAD_ROW}>
                      {sortHead('date', 'Date')}
                      <th className={`${TH} text-center`}>Expense description</th>
                      <th className={`${TH} text-center`}>Category</th>
                      <th className={`${TH} text-center`}>Source module</th>
                      {sortHead('amount', 'Amount')}
                      <th className={`${TH} text-center`}>Payment</th>
                      <th className={`${TH} text-center`}>Reference</th>
                      <th className={`${TH} text-center`}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((l) => {
                      const manual = l.id.startsWith('exp-');
                      return (
                        <tr key={l.id} className="group border-b border-gray-100 transition-colors last:border-0 dark:border-neutral-800">
                          <td className={`${CELL} text-left text-gray-500 dark:text-gray-400`}>{l.date}</td>
                          <td className={`${CELL} text-center text-gray-900 dark:text-gray-50`}>{l.description}</td>
                          <td className={`${CELL} text-center text-gray-600 dark:text-gray-300`}>{l.category}</td>
                          <td className={`${CELL} text-center text-gray-600 dark:text-gray-300`}>{l.source}</td>
                          <td className={`${CELL} text-center font-semibold tabular-nums ${l.inProfit ? 'text-gray-900 dark:text-gray-50' : 'text-gray-400 dark:text-gray-500'}`}>{formatMoney(l.amount)}</td>
                          <td className={`${CELL} text-center`}>
                            <Chip text={l.settle} solid={l.settle === 'Paid' || l.settle === 'Cash out'} />
                          </td>
                          <td className="px-3 py-3.5 text-center font-mono text-[11px] text-gray-400 dark:text-gray-500">{l.ref}</td>
                          <td className="px-3 py-3.5 text-center">
                            {manual ? (
                              <div className="flex items-center justify-center gap-1">
                                <button type="button" title="Edit" aria-label="Edit this expense" onClick={() => mayWrite && setEdit(expenses.find((e) => e.id === Number(l.id.slice(4))) ?? 'new')} className="cursor-pointer rounded-md p-2 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-neutral-800">
                                  <Pencil className="h-4 w-4" />
                                </button>
                                <button type="button" title="Delete" aria-label="Delete this expense" onClick={() => { if (mayWrite) { setConfirmId(Number(l.id.slice(4))); setPin(''); } }} className="cursor-pointer rounded-md p-2 text-gray-500 hover:bg-neutral-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-neutral-800 dark:hover:text-gray-100">
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            ) : (
                              <span className="block text-center text-[11px] text-gray-300 dark:text-gray-600">auto</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {shown.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-3 py-0 align-middle">
                          <Empty filtered={ledgerFiltered} title="No costs recorded in this range" filteredTitle="No lines match these filters" body="Sales consumption, payroll and manual lines all appear here automatically." filteredBody="Clear the search, widen the dates or choose All." icon={Receipt} />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
              <Card title="What left the till" note="Purchases move cash and stock, never profit. The same goods are charged again as COGS on the day they are consumed, and the ledger's sourceKey guard is what stops either being written twice.">
                <ul className="flex flex-col gap-2 text-[12px]">
                  <li className="flex items-baseline justify-between gap-2">
                    <span className="text-gray-600 dark:text-gray-300">Cash expenses paid</span>
                    <span className="text-[16px] font-bold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(ledgerTillOut)}</span>
                  </li>
                  <li className="flex items-baseline justify-between gap-2 border-t border-gray-100 pt-2 dark:border-neutral-800">
                    <span className="text-gray-600 dark:text-gray-300">Goods received (asset out)</span>
                    <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(ledgerPurchases)}</span>
                  </li>
                  <li className="flex items-baseline justify-between gap-2">
                    <span className="text-gray-600 dark:text-gray-300">Collected at the till</span>
                    <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(ledgerTotals.cash)}</span>
                  </li>
                  <li className="flex items-baseline justify-between gap-2">
                    <span className="text-gray-600 dark:text-gray-300">Card + online</span>
                    <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(round(ledgerTotals.card + ledgerTotals.online))}</span>
                  </li>
                  <li className="flex items-baseline justify-between gap-2 border-t border-gray-100 pt-2 dark:border-neutral-800">
                    <span className="text-gray-600 dark:text-gray-300">On account (collected later)</span>
                    <span className="font-semibold tabular-nums text-gray-500 dark:text-gray-400">{formatMoney(ledgerTotals.onAccount)}</span>
                  </li>
                </ul>
              </Card>

              <Card title="What's still owed (accounts payable)" note="Every expense line not marked Paid, whatever the payment method. Cash out of the drawer is only part of it.">
                {payable.length === 0 ? (
                  <Empty filtered={false} title="Nothing outstanding" filteredTitle="Nothing outstanding" body="Every expense line in this range is settled." filteredBody="Every expense line in this range is settled." icon={HandCoins} />
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <p className="text-[22px] font-bold leading-none tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(owed)}</p>
                    <ul className="flex flex-col gap-2 text-[12px]">
                      {payable.slice(0, 6).map((p) => (
                        <li key={p.vendor} className="flex flex-col gap-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-200">{p.vendor}</span>
                            <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(p.amount)}</span>
                          </div>
                          <Share part={p.amount} whole={owed} ink={ink} />
                          <p className="text-[11px] text-gray-400 dark:text-gray-500">
                            {p.lines} open line{p.lines === 1 ? '' : 's'} · oldest {p.oldest}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>

              <Card title="Accountant export" note="Each button downloads one CSV, which opens straight in Excel. PDF is the browser's print-to-file of this page.">
                <div className="flex flex-col gap-3">
                  <button type="button" onClick={accountantPack} className={`inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg text-[13px] font-bold ${SOLID}`}>
                    <Landmark className="h-4 w-4" /> Accountant pack (4 files)
                  </button>
                  <div className="flex flex-wrap gap-2">
                    {reports.map((r) => (
                      <button key={r.label} type="button" onClick={r.run} className={`${BTN} inline-flex min-h-10 items-center gap-1.5 px-3`}>
                        <FileSpreadsheet className="h-3.5 w-3.5" /> {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              </Card>
            </div>
          </>
        )}

        {tab === 'audit' && (
          <>
            <Card title="Daily P&L for the month in progress" note={`${monthDays.length} days counted · ${dayStats.activeDays} with sales or costs · the stretch before closed at ${formatMoney(monthPrevTotals.net)}`}>
              <div className="flex flex-col gap-2.5">
                {profitLadder(monthTotals).map((row) => (
                  <div key={row.label} className="grid grid-cols-[14px_minmax(110px,1fr)_minmax(0,2fr)_110px] items-center gap-3 text-[13px]">
                    <span className="text-center font-bold text-gray-400 dark:text-gray-500">{row.sign}</span>
                    <span className="text-gray-700 dark:text-gray-200">{row.label}</span>
                    <Share part={row.value} whole={monthTotals.netSales} ink={ink} />
                    <span className="text-right font-semibold tabular-nums text-gray-900 dark:text-gray-50">{formatMoney(row.value)}</span>
                  </div>
                ))}
                <div className="mt-1 grid grid-cols-[14px_minmax(110px,1fr)_minmax(0,2fr)_110px] items-center gap-3 border-t border-gray-200 pt-3 text-[15px] dark:border-neutral-700">
                  <span className="text-center font-bold text-gray-900 dark:text-gray-100">=</span>
                  <span className="font-bold text-gray-900 dark:text-gray-50">{monthTotals.net < 0 ? 'Net loss' : 'Net profit'}</span>
                  <span className="text-[12px] text-gray-500 dark:text-gray-400">margin {marginOf(monthTotals).toFixed(1)}% of net sales</span>
                  <span className={`text-right font-bold tabular-nums text-gray-900 dark:text-gray-50 ${monthTotals.net < 0 ? 'underline decoration-1 underline-offset-2' : ''}`}>{formatMoney(monthTotals.net)}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-2">
                  <Chip text={`Gross ${formatMoney(monthTotals.grossProfit)}`} solid />
                  <Chip text={`Operating ${formatMoney(monthTotals.netOperating)}`} solid={false} />
                  <Chip text={`Margin ${marginOf(monthTotals).toFixed(1)}%`} solid={marginOf(monthTotals) >= 0} />
                </div>
              </div>
            </Card>

            <div className="grid w-full grid-cols-2 gap-3 xl:grid-cols-4">
              <Kpi label="Days counted" value={String(monthDays.length)} delta="" better={dayStats.salesDays > 0} hint={`${dayStats.salesDays} with sales · ${monthTotals.tickets} tickets`} icon={CalendarDays} />
              <Kpi label="Best day" value={dayStats.best ? formatMoney(dayStats.best.netSales) : '—'} delta="" better={!!dayStats.best} hint={dayStats.best ? `${dayShort(dayStats.best.day)} · ${dayStats.best.tickets} tickets` : 'No sales yet'} icon={ArrowUpRight} />
              <Kpi label="Days at a loss" value={String(dayStats.lossDays)} delta="" better={dayStats.lossDays === 0} hint={dayStats.worst && dayStats.worst.net < 0 ? `worst ${formatMoney(dayStats.worst.net)} on ${dayShort(dayStats.worst.day)}` : 'Every day covered its costs'} icon={TrendingDown} />
              <Kpi label="Cost share of sales" value={`${dayStats.costShare.toFixed(1)}%`} delta="" better={dayStats.costShare <= 60} hint="COGS + loss ÷ net sales" icon={Boxes} />
            </div>

            <Card title="Profit and loss, day by day">
              <div className="flex flex-wrap items-center gap-3">
                <SearchBox value={dayQuery} onChange={setDayQuery} placeholder="Search a day…" />
                <FilterSelect value={dayFilter} onChange={setDayFilter} label="Filter days by result" options={[{ value: 'all', label: 'All days' }, { value: 'sales', label: 'Days with sales' }, { value: 'loss', label: 'Days at a loss' }]} />
              </div>
              <div className="inv-no-scrollbar mt-3 max-h-[60vh] overflow-auto rounded-xl border border-gray-200 dark:border-neutral-700">
                <table className={`w-full table-fixed border-collapse text-[12px]${dayShown.length === 0 ? ' h-full' : ''}`} style={{ minWidth: tableMinWidth('daily') }}>
                  <ColGroup widths={TABLE_COLS.daily} />
                  <thead className="sticky top-0 z-20">
                    <tr className={HEAD_ROW}>
                      {['Date', 'Net sales', 'COGS', 'Loss', 'Gross profit', 'Payroll', 'Other', 'Total opex', 'Tax', 'Net'].map((h) => (
                        <th key={h} className={`${TH} ${h === 'Date' ? 'text-left' : 'text-center'}`}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {dayShown.map((r: DayRow) => (
                      <tr key={r.day} className="group border-b border-gray-100 text-center tabular-nums transition-colors last:border-0 dark:border-neutral-800">
                        <td className={`${CELL} text-left text-gray-900 dark:text-gray-50`}>
                          {dayShort(r.day)}
                          <span className="ml-2 text-[11px] text-gray-400 dark:text-gray-500">{r.tickets} tix</span>
                        </td>
                        <td className={CELL}>{formatMoney(r.netSales)}</td>
                        <td className={`${CELL} text-gray-600 dark:text-gray-300`}>{r.cogs ? formatMoney(r.cogs) : '—'}</td>
                        <td className={`${CELL} text-gray-600 dark:text-gray-300`}>{r.loss ? formatMoney(r.loss) : '—'}</td>
                        <td className={`${CELL} ${r.grossProfit < 0 ? 'font-bold underline decoration-1 underline-offset-2' : ''}`}>{formatMoney(r.grossProfit)}</td>
                        <td className={`${CELL} text-gray-600 dark:text-gray-300`}>{r.payroll ? formatMoney(r.payroll) : '—'}</td>
                        <td className={`${CELL} text-gray-600 dark:text-gray-300`}>{r.other ? formatMoney(r.other) : '—'}</td>
                        <td className={CELL}>{formatMoney(r.totalOpex)}</td>
                        <td className={`${CELL} text-gray-600 dark:text-gray-300`}>{r.tax ? formatMoney(r.tax) : '—'}</td>
                        <td className={`${CELL} font-bold ${r.net < 0 ? 'underline decoration-1 underline-offset-2' : ''}`}>{formatMoney(r.net)}</td>
                      </tr>
                    ))}
                    {dayShown.length === 0 && (
                      <tr>
                        <td colSpan={10} className="px-3 py-0 align-middle">
                          <Empty filtered={dayQuery.trim() !== '' || dayFilter !== 'all'} title="Nothing was sold or spent on these days" filteredTitle="No days match these filters" body="Punch a ticket on the till or post a cost and its day appears here." filteredBody="Clear the search or choose All days." icon={FileSpreadsheet} />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="grid w-full grid-cols-2 gap-3 xl:grid-cols-4">
              <Kpi label="Financial events" value={String(actStats.total)} delta="" better={actStats.total > 0} hint="Expense, payroll and refund writes" icon={Activity} />
              <Kpi label="Adds · edits · deletes" value={String(actStats.writes)} delta="" better={actStats.writes > 0} hint="Ledger changes in the trail" icon={Pencil} />
              <Kpi label="Flagged" value={String(actStats.flagged)} delta="" better={actStats.flagged === 0} hint="Warning or critical severity" icon={AlertTriangle} />
              <Kpi label="Listed" value={String(actStats.rows.length)} delta="" better={actStats.rows.length > 0} hint={actStats.filtered ? 'After the search and filter' : 'The whole financial trail'} icon={Receipt} />
            </div>

            <Card title="Activity trail">
              <div className="flex flex-wrap items-center gap-3">
                <SearchBox value={actQuery} onChange={setActQuery} placeholder="Search an event or its detail…" />
                <FilterSelect value={actFilter} onChange={setActFilter} label="Filter events by severity" options={[{ value: 'all', label: 'Any severity' }, { value: 'critical', label: 'Critical' }, { value: 'warning', label: 'Warning' }, { value: 'success', label: 'Success' }, { value: 'info', label: 'Info' }]} />
              </div>
              <div className="inv-no-scrollbar mt-3 max-h-[60vh] overflow-auto rounded-xl border border-gray-200 dark:border-neutral-700">
                <table className={`w-full table-fixed border-collapse text-[12px]${actStats.rows.length === 0 ? ' h-full' : ''}`} style={{ minWidth: tableMinWidth('activity') }}>
                  <ColGroup widths={TABLE_COLS.activity} />
                  <thead className="sticky top-0 z-20">
                    <tr className={HEAD_ROW}>
                      {['Event', 'Detail', 'Severity', 'Staff', 'When'].map((h) => (
                        <th key={h} className={`${TH} ${h === 'Event' ? 'text-left' : 'text-center'}`}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {actStats.rows.map((a) => (
                      <tr key={a.id} className="group border-b border-gray-100 transition-colors last:border-0 dark:border-neutral-800">
                        <td className={`${CELL} text-left font-semibold text-gray-900 dark:text-gray-50`}>{a.action}</td>
                        <td className={`${CELL} text-center text-gray-600 dark:text-gray-300`}>{a.detail}</td>
                        <td className={`${CELL} text-center`}>
                          <Chip text={a.severity ?? 'info'} solid={a.severity === 'critical' || a.severity === 'warning'} />
                        </td>
                        <td className={`${CELL} text-center text-gray-600 dark:text-gray-300`}>{staffName(a.actorId)}</td>
                        <td className={`${CELL} text-center tabular-nums text-gray-500 dark:text-gray-400`}>{new Date(a.ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                      </tr>
                    ))}
                    {actStats.rows.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-3 py-0 align-middle">
                          <Empty filtered={actStats.filtered} title="No financial events recorded yet" filteredTitle="No events match these filters" body="Expense, payroll and refund writes appear here." filteredBody="Clear the search or choose Any severity." icon={Activity} />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </div>

      {edit && <ExpenseModal expense={edit === 'new' ? null : edit} onClose={() => setEdit(null)} canWrite={mayWrite} categories={categories} />}
      {confirmId !== null && <DeletePin id={confirmId} pin={pin} setPin={setPin} onDone={() => { setConfirmId(null); setPin(''); }} onCancel={() => { setConfirmId(null); setPin(''); }} />}
    </div>
  );
}

/* ------------------------------- manual entry ------------------------------- */

const METHODS = ['Cash', 'Card', 'Bank Transfer', 'Check'] as const;
const STATUSES: ExpenseStatus[] = ['Paid', 'Pending', 'Overdue'];
const FIELD = 'min-h-11 rounded-lg border border-gray-300 bg-white px-3 text-[13px] text-gray-900 outline-none focus:border-gray-500 dark:border-neutral-700 dark:bg-neutral-950 dark:text-gray-100';
const LABEL = 'text-[11px] font-semibold text-gray-600 dark:text-gray-300';

function Required({ children }: { children: ReactNode }) {
  return (
    <span className={LABEL}>
      {children}
      <span className="text-destructive"> *</span>
    </span>
  );
}

function ExpenseModal({ expense, onClose, canWrite, categories }: { expense: Expense | null; onClose: () => void; canWrite: boolean; categories: string[] }) {
  const suppliers = useSuppliers();
  const session = useSession();
  const [form, setForm] = useState({
    date: expense?.date ?? isoOf(new Date()),
    category: (expense?.category ?? 'Electricity Bills') as ExpenseCategory,
    custom: '',
    description: expense?.description ?? '',
    vendor: expense?.vendor ?? '',
    amount: expense?.amount ?? 0,
    paymentMethod: expense?.paymentMethod ?? ('Cash' as Expense['paymentMethod']),
    supplierId: expense?.supplierId ?? null,
    status: expense?.status ?? ('Paid' as ExpenseStatus),
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((p) => ({ ...p, [k]: v }));
  const category = (form.custom.trim() || form.category) as ExpenseCategory;
  const valid = canWrite && form.description.trim().length > 0 && form.amount > 0 && !!session;

  const save = () => {
    if (!valid || !session) return;
    saveExpense({
      id: expense?.id,
      date: form.date,
      category,
      description: form.description.trim(),
      vendor: form.vendor.trim(),
      amount: form.amount,
      paymentMethod: form.paymentMethod,
      supplierId: form.supplierId,
      status: form.status,
      // Read from the live session — never typed.
      approvedBy: session.name,
    });
    logActivity(expense ? 'Expense updated' : 'Expense added', `${category} · ${formatMoney(form.amount)} · ${form.date}`, { module: 'finance', severity: 'info' });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl dark:bg-neutral-900">
        <div className="bg-[#000000] px-5 py-4 dark:bg-neutral-950">
          <h3 className="text-[15px] font-bold text-white">{expense ? 'Edit expense' : 'Add manual expense'}</h3>
          <p className="text-[11px] text-white/60">Only costs no module already records belong here.</p>
        </div>
        <div className="inv-no-scrollbar flex flex-1 flex-col gap-3 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <Required>Date</Required>
              <input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} className={FIELD} />
            </label>
            <label className="flex flex-col gap-1">
              <Required>Amount</Required>
              <input type="number" min={0} step="0.01" value={form.amount} onChange={(e) => set('amount', Number(e.target.value))} className={`${FIELD} tabular-nums`} />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <Required>Category</Required>
            <select value={form.category} onChange={(e) => set('category', e.target.value as ExpenseCategory)} className={FIELD}>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>New category (optional)</span>
            <input value={form.custom} onChange={(e) => set('custom', e.target.value)} placeholder="Overrides the list; becomes selectable once saved" className={FIELD} />
          </label>
          <label className="flex flex-col gap-1">
            <Required>Description</Required>
            <input value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Generator fuel, July" className={FIELD} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Vendor</span>
              <input value={form.vendor} onChange={(e) => set('vendor', e.target.value)} className={FIELD} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Payment method</span>
              <select value={form.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value as Expense['paymentMethod'])} className={FIELD}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Supplier (optional)</span>
              <select value={form.supplierId ?? ''} onChange={(e) => set('supplierId', e.target.value ? Number(e.target.value) : null)} className={FIELD}>
                <option value="">No supplier</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Status</span>
              <select value={form.status} onChange={(e) => set('status', e.target.value as ExpenseStatus)} className={FIELD}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
            </label>
          </div>
          <p className="rounded-lg bg-gray-50 px-3 py-2 text-[11px] leading-relaxed text-gray-500 dark:bg-neutral-950 dark:text-gray-400">
            A supplier link makes an unpaid line a debit on that supplier&apos;s account — the balance views already read it. Receipt files are not stored by this app, so the paper trail stays outside the till.
          </p>
          <div className="rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-500 dark:bg-neutral-950 dark:text-gray-400">
            Approved by <span className="font-semibold text-gray-700 dark:text-gray-200">{session?.name ?? 'no session'}</span> · {session?.accessLevel ?? '—'} · written to the audit trail
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-4 dark:border-neutral-800">
          <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-gray-300 px-4 text-[13px] font-semibold text-gray-600 hover:bg-gray-50 dark:border-neutral-700 dark:text-gray-300 dark:hover:bg-neutral-800">Cancel</button>
          <button type="button" onClick={save} disabled={!valid} className={`min-h-11 rounded-lg px-4 text-[13px] font-semibold disabled:opacity-40 ${SOLID}`}>{expense ? 'Save changes' : 'Add expense'}</button>
        </div>
      </div>
    </div>
  );
}

/** Deleting a recorded cost needs a live manager PIN, not a typed approver. */
function DeletePin({ id, pin, setPin, onDone, onCancel }: { id: number; pin: string; setPin: (v: string) => void; onDone: () => void; onCancel: () => void }) {
  const ok = getStaffSnapshot().some((s) => s.pin === pin && canApprove(s.role) && s.status === 'active');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl dark:bg-neutral-900">
        <h3 className="text-[15px] font-bold text-gray-900 dark:text-gray-50">Delete this expense?</h3>
        <p className="mt-1 text-[12px] leading-relaxed text-gray-500 dark:text-gray-400">The line leaves the ledger and every profit figure that used it. A manager or owner PIN from the live staff list is required.</p>
        <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Manager PIN" className={`${FIELD} mt-3 w-full`} />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="min-h-11 rounded-lg border border-gray-300 px-4 text-[13px] font-semibold text-gray-600 hover:bg-gray-50 dark:border-neutral-700 dark:text-gray-300 dark:hover:bg-neutral-800">Cancel</button>
          <button
            type="button"
            disabled={!ok}
            onClick={() => {
              deleteExpense(id);
              logActivity('Expense deleted', `Line ${id} removed from the ledger`, { module: 'finance', severity: 'warning' });
              onDone();
            }}
            className="min-h-11 rounded-lg bg-destructive px-4 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-40"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
