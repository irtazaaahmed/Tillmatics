'use client';

/**
 * Admin Overview Dashboard — the live "mission-control" home screen.
 *
 * Strict black / white / gray monochrome, with desaturated semantic accents
 * (soft green = paid/success, dusty amber = partial/pending, cool red =
 * unpaid/alert). Every number is derived in real time from the shared POS
 * store the cashier writes to (orders, notifications, held orders, counters).
 * Auto-refreshes on a 30s cycle synced with the terminal heartbeats, with a
 * manual refresh + last-sync timestamp.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
  Bell,
  Bike,
  CheckCircle2,
  ChevronRight,
  ConciergeBell,
  DollarSign,
  Eye,
  Inbox,
  LogOut,
  Megaphone,
  Monitor,
  Package,
  PauseCircle,
  Percent,
  Plus,
  Printer,
  RotateCcw,
  ShoppingBag,
  Store,
  Timer,
  Undo2,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { CHART_SERIES } from '@/components/reports/chart-ui';
import { relativeTime } from '@/lib/pos-analytics';
import { reverseSaleDeduction, useInventoryItems } from '@/lib/inventory-store';
import { actorName } from '@/lib/session-store';
import { useCustomers, useFeedback, useComplaints } from '@/lib/crm-store';
import { StatCard } from '@/components/reports/report-ui';
import { type RangeId } from '@/lib/dashboard-filters';
import {
  usePosOrders,
  usePosNotifications,
  usePosHeldOrders,
  usePosCounters,
  usePosTables,
  setOrders,
  setNotifications,
  setCounters,
  setHeldOrders,
  deriveTerminalStatus,
  type PosOrder,
  type PosNotification,
  type PosHeldOrder,
  type PosCounter,
} from '@/lib/pos-store';

/* ------------------------------- Formatting ------------------------------- */

const DAY_MS = 86_400_000;

const currency = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const compact = (v: number, s: string) => `Rs ${sign}${v.toFixed(1).replace(/\.0$/, '')}${s}`;
  if (abs >= 1e9) return compact(abs / 1e9, 'B');
  if (abs >= 1e6) return compact(abs / 1e6, 'M');
  if (abs >= 1e3) return compact(abs / 1e3, 'K');
  return `Rs ${sign}${abs.toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
};

const money = (n: number) =>
  `Rs ${n < 0 ? '-' : ''}${Math.abs(n).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;

const orderTime = (o: PosOrder): number =>
  typeof o.createdAt === 'number' && o.createdAt > 0 ? o.createdAt : Date.parse(o.timestamp) || 0;

const paidAmount = (o: PosOrder) => (o.cash || 0) + (o.online || 0) + (o.card || 0);
const itemCount = (o: PosOrder) => o.items.reduce((s, it) => s + (it.quantity || 0), 0);
const orderLabel = (o: PosOrder) => `ORD-${String(o.orderNumber).padStart(5, '0')}`;

const hourLabel = (h: number) => {
  const period = h < 12 ? 'a' : 'p';
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}${period}`;
};

const titleCase = (s: string) =>
  s.replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());

type Delta = { label: string; positive: boolean; neutral?: boolean };

const localDelta = (cur: number, prev: number): Delta => {
  if (prev === 0 && cur === 0) return { label: '0%', positive: true, neutral: true };
  if (prev === 0) return { label: 'New', positive: true };
  const pct = ((cur - prev) / prev) * 100;
  return { label: `${Math.abs(pct).toFixed(1)}%`, positive: pct >= 0 };
};

const NEUTRAL: Delta = { label: '—', positive: true, neutral: true };

const TYPE_LABEL: Record<PosOrder['orderType'], string> = {
  'dine-in': 'Dine-in',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

const TYPE_ICON: Record<PosOrder['orderType'], typeof UtensilsCrossed> = {
  'dine-in': UtensilsCrossed,
  takeaway: ShoppingBag,
  delivery: Bike,
};

const METHOD_LABEL: Record<PosOrder['paymentMethod'], string> = {
  cash: 'Cash',
  card: 'Card',
  online: 'Online',
  split: 'Split',
};

/* --------------------------- Semantic tone helpers ------------------------- */

const STATUS_BADGE: Record<string, string> = {
  PAID: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  PARTIAL: 'bg-amber-50 text-amber-700 border border-amber-200',
  UNPAID: 'bg-red-50 text-red-700 border border-red-200',
  CANCELLED: 'bg-gray-100 text-gray-500 border border-gray-200',
};

function notifTone(n: PosNotification): 'green' | 'amber' | 'red' | 'gray' {
  const s = n.meta?.status;
  if (s === 'PAID') return 'green';
  if (s === 'PARTIAL') return 'amber';
  if (s === 'UNPAID') return 'red';
  const t = `${n.type} ${n.title}`.toLowerCase();
  if (/(refund|revers|cancel|alert|offline|fail)/.test(t)) return 'red';
  if (/(paid|success|complete|open)/.test(t)) return 'green';
  if (/(hold|held|partial|pending|await)/.test(t)) return 'amber';
  return 'gray';
}

const TONE_DOT: Record<string, string> = {
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  gray: 'bg-gray-400',
};

/** Tone pills for the module band — same palette the screens use. */
const TONE_PILL: Record<string, string> = {
  green: 'border border-emerald-200 bg-emerald-50 text-emerald-700',
  amber: 'border border-amber-200 bg-amber-50 text-amber-700',
  red: 'border border-red-200 bg-red-50 text-red-700',
  gray: 'border border-gray-200 bg-gray-100 text-gray-500',
};

const TONE_BAR: Record<string, string> = {
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  gray: 'bg-gray-300',
};

/* -------------------------- Operator-console tokens ------------------------ */

/** KDS ticket aging — the same green → amber → red logic the boards use. */
const ticketTone = (ageMs: number): 'green' | 'amber' | 'red' => {
  const m = ageMs / 60_000;
  return m < 5 ? 'green' : m <= 10 ? 'amber' : 'red';
};

/** Age readout colour for the ticket timers (text only — no console bars). */
const AGE_TEXT: Record<string, string> = {
  green: 'text-emerald-600',
  amber: 'text-amber-600',
  red: 'text-red-600',
  gray: 'text-gray-400',
};

const AGE_LABEL: Record<string, string> = {
  green: 'ON TIME',
  amber: 'WATCH',
  red: 'LATE',
  gray: 'SETTLED',
};

/** Chart axis tick — modern dashboards use quiet sans ticks, not mono. */
const TICK = { fill: '#a1a1aa', fontSize: 11 } as const;

/** Hairline grid: horizontal only, solid, barely-there. No dashes. */
const GRID = { vertical: false, stroke: '#f4f4f5' } as const;

/** Hover cursors — solid, never dashed. */
const CURSOR_LINE = { stroke: '#e4e4e7', strokeWidth: 1 } as const;
const CURSOR_BAND = { fill: 'rgba(0,0,0,0.03)' } as const;

/** Series palette — one accent + neutral comparison, like modern SaaS charts. */
const ACCENT = '#2563eb';
const NEUTRAL_SERIES = '#d4d4d8';
const TRACK = '#f4f4f5';

/** Channel donut palette — matches the tone dots used across the app. */
const CHANNEL_COLOR: Record<string, string> = {
  'dine-in': '#3b82f6',
  takeaway: '#10b981',
  delivery: '#f59e0b',
};

const fmtAge = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const WEEKDAY = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: 'short' });

/* --------------------------------- Buckets -------------------------------- */

const startOfToday = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** N-slot hourly buckets ending at the current hour, oldest → newest. */
function last12h<T>(items: T[], ts: (x: T) => number, val: (x: T) => number, now: number): number[] {
  const curHour = new Date(now).setMinutes(0, 0, 0);
  const slots = new Array(12).fill(0) as number[];
  for (const it of items) {
    const diff = curHour - new Date(ts(it)).setMinutes(0, 0, 0);
    const idx = 11 - Math.round(diff / 3_600_000);
    if (idx >= 0 && idx < 12) slots[idx] += val(it);
  }
  return slots;
}

/* -------------------------------- Skeleton -------------------------------- */

const Shimmer = ({ className = '' }: { className?: string }) => (
  <div className={`animate-pulse rounded-lg bg-gray-100 ${className}`} />
);

/* -------------------------------- Panel ----------------------------------- */

function Panel({
  title,
  subtitle,
  children,
  className = '',
  headerRight,
  bodyClass = '',
}: {
  title: string;
  subtitle?: string;
  icon?: typeof DollarSign;
  children: React.ReactNode;
  className?: string;
  headerRight?: React.ReactNode;
  bodyClass?: string;
}) {
  // Modern card shell — same language as the StatCard KPI tiles above:
  // rounded-xl, hairline border, soft shadow, sentence-case title, no divider.
  return (
    <section
      className={`flex min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm ${className}`}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <h3 className="truncate text-[13px] font-bold text-gray-900">{title}</h3>
          {subtitle && <p className="mt-0.5 truncate text-xs text-gray-500">{subtitle}</p>}
        </div>
        {headerRight}
      </div>
      <div className={`min-h-0 flex-1 ${bodyClass}`}>{children}</div>
    </section>
  );
}

function EmptyState({ label, icon: Icon = Inbox }: { label: string; icon?: typeof Inbox }) {
  return (
    <div className="flex h-full min-h-[120px] w-full flex-col items-center justify-center gap-2.5 p-6 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-gray-50">
        <Icon className="h-5 w-5 text-gray-300" />
      </span>
      <p className="text-xs font-medium text-gray-400">{label}</p>
    </div>
  );
}

/** Header link — jump straight into the module screen that owns the data. */
function PanelLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 text-xs font-semibold text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900"
    >
      {label}
      <ChevronRight className="h-3.5 w-3.5" />
    </button>
  );
}

/** Compact metric tile used inside the module band panels. */
function MiniStat({ label, value, tone = 'gray' }: { label: string; value: string; tone?: string }) {
  const toneClass: Record<string, string> =
    { red: 'text-red-600', amber: 'text-amber-600', green: 'text-emerald-600', gray: 'text-gray-900' } as const;
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2.5">
      <p className="truncate text-[11px] font-medium text-gray-500">{label}</p>
      <p className={`mt-0.5 text-lg font-bold tabular-nums ${toneClass[tone] ?? 'text-gray-900'}`}>{value}</p>
    </div>
  );
}

/* ================================ MAIN ==================================== */

export default function OverviewDashboard(_props: { range?: RangeId }) {
  const [mounted, setMounted] = useState(false);
  const [syncAt, setSyncAt] = useState(() => Date.now());
  const [, forceTick] = useState(0);

  // Live store reads.
  const orders = usePosOrders();
  const notifications = usePosNotifications();
  const heldOrders = usePosHeldOrders();
  const counters = usePosCounters();

  // Module-band reads — the same stores the FOH / Inventory / CRM screens write.
  const tables = usePosTables();
  const inventoryItems = useInventoryItems();
  const customers = useCustomers();
  const complaints = useComplaints();
  const feedback = useFeedback();

  // 30s auto-refresh cycle synced with the terminal heartbeat.
  useEffect(() => {
    setMounted(true);
    const id = setInterval(() => {
      setSyncAt(Date.now());
      forceTick((n) => n + 1);
    }, 30_000);
    return () => clearInterval(id);
  }, []);

  const refresh = useCallback(() => {
    setSyncAt(Date.now());
    forceTick((n) => n + 1);
  }, []);

  const now = syncAt;
  const todayStart = startOfToday(now);
  const yesterdayStart = todayStart - DAY_MS;
  const weekStart = todayStart - 6 * DAY_MS;

  /* ------------------------------ KPI ribbon ----------------------------- */

  const live = useMemo(
    () => orders.filter((o) => o.status !== 'CANCELLED' && o.status !== 'REVERSED' && o.status !== 'REFUNDED'),
    [orders],
  );

  const kpi = useMemo(() => {
    const todays = live.filter((o) => orderTime(o) >= todayStart);
    const yCutoff = now - DAY_MS;
    const ydaySoFar = live.filter((o) => {
      const t = orderTime(o);
      return t >= yesterdayStart && t < todayStart && t <= yCutoff;
    });

    const settled = todays.filter((o) => o.status === 'PAID' || o.status === 'PARTIAL');
    const settledY = ydaySoFar.filter((o) => o.status === 'PAID' || o.status === 'PARTIAL');

    const sales = settled.reduce((s, o) => s + (o.total || 0), 0);
    const salesY = settledY.reduce((s, o) => s + (o.total || 0), 0);
    const count = settled.length;
    const countY = settledY.length;
    const aov = count ? sales / count : 0;
    const aovY = countY ? salesY / countY : 0;

    const pending = todays
      .filter((o) => o.status === 'UNPAID' || o.status === 'PARTIAL')
      .reduce((s, o) => s + Math.max(0, (o.total || 0) - paidAmount(o)), 0);
    const pendingY = ydaySoFar
      .filter((o) => o.status === 'UNPAID' || o.status === 'PARTIAL')
      .reduce((s, o) => s + Math.max(0, (o.total || 0) - paidAmount(o)), 0);

    const activeTerminals = counters.filter(
      (c) => c.isActive && deriveTerminalStatus(c, now) !== 'Offline',
    ).length;
    const totalTerminals = counters.filter((c) => c.isActive).length;

    const openCount = todays.filter((o) => o.status === 'UNPAID' || o.status === 'PARTIAL').length;
    const heldCount = heldOrders.length;

    // Sparklines (last 12h).
    const salesSpark = last12h(settled, orderTime, (o) => o.total || 0, now);
    const ordersSpark = last12h(settled, orderTime, () => 1, now);
    const pendingSpark = last12h(
      todays.filter((o) => o.status === 'UNPAID' || o.status === 'PARTIAL'),
      orderTime,
      (o) => Math.max(0, (o.total || 0) - paidAmount(o)),
      now,
    );

    return [
      {
        key: 'sales',
        label: 'Total Sales Today',
        value: currency(sales),
        delta: localDelta(sales, salesY),
        spark: salesSpark,
        icon: DollarSign,
      },
      {
        key: 'orders',
        label: 'Orders Completed',
        value: count.toLocaleString(),
        delta: localDelta(count, countY),
        spark: ordersSpark,
        icon: ShoppingBag,
      },
      {
        key: 'aov',
        label: 'Average Order Value',
        value: money(aov),
        delta: localDelta(aov, aovY),
        spark: salesSpark,
        icon: RotateCcw,
      },
      {
        key: 'terminals',
        label: 'Active Terminals',
        value: `${activeTerminals} / ${totalTerminals}`,
        delta: NEUTRAL,
        spark: ordersSpark,
        icon: Monitor,
      },
      {
        key: 'pending',
        label: 'Pending / Unpaid',
        value: currency(pending),
        delta: localDelta(pending, pendingY),
        spark: pendingSpark,
        invertDelta: true,
        icon: AlertTriangle,
      },
      {
        key: 'queue',
        label: 'Live Queue',
        value: String(openCount),
        delta: NEUTRAL,
        spark: ordersSpark,
        icon: Timer,
      },
      {
        key: 'held',
        label: 'Held Tickets',
        value: String(heldCount),
        delta: NEUTRAL,
        spark: pendingSpark,
        icon: PauseCircle,
      },
    ];
  }, [live, counters, heldOrders, now, todayStart, yesterdayStart]);

  /* --------------------------- Live sales chart -------------------------- */

  const currentHour = new Date(now).getHours();

  const salesSeries = useMemo(() => {
    const build = (from: number, to: number) => {
      const rev = new Array(24).fill(0) as number[];
      const cnt = new Array(24).fill(0) as number[];
      const cat: Record<number, Record<string, number>> = {};
      for (const o of live) {
        const t = orderTime(o);
        if (t < from || t >= to) continue;
        const h = new Date(t).getHours();
        rev[h] += o.total || 0;
        cnt[h] += 1;
        cat[h] = cat[h] || {};
        for (const it of o.items) {
          const c = titleCase(it.category || 'Other');
          cat[h][c] = (cat[h][c] || 0) + (it.total || 0);
        }
      }
      return { rev, cnt, cat };
    };
    const today = build(todayStart, now + 1);
    const yday = build(yesterdayStart, todayStart);
    return Array.from({ length: 24 }, (_, h) => {
      const topCat =
        Object.entries(today.cat[h] || {}).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '—';
      return {
        hour: hourLabel(h),
        h,
        today: h <= currentHour ? today.rev[h] : null,
        yesterday: yday.rev[h],
        orders: today.cnt[h],
        topCat,
      };
    });
  }, [live, todayStart, yesterdayStart, now, currentHour]);

  const hasSalesData = salesSeries.some((d) => (d.today ?? 0) > 0 || d.yesterday > 0);

  /* ------------------------- Recent orders pipeline ---------------------- */

  const pipeline = useMemo(
    () => [...orders].sort((a, b) => orderTime(b) - orderTime(a)).slice(0, 15),
    [orders],
  );

  // Slide-in flash for freshly-arrived orders.
  const [flashIds, setFlashIds] = useState<Set<string>>(new Set());
  const seenRef = useRef<Set<string> | null>(null);
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    const ids = pipeline.map((o) => `${o.orderNumber}-${orderTime(o)}`);
    if (seenRef.current === null) {
      seenRef.current = new Set(ids);
      return;
    }
    const fresh = ids.filter((id) => !seenRef.current!.has(id));
    if (fresh.length) {
      seenRef.current = new Set(ids);
      setFlashIds((prev) => new Set([...prev, ...fresh]));
      const newest = pipeline[0];
      if (newest) setAnnounce(`New order ${orderLabel(newest)} received, ${money(newest.total || 0)}`);
      const timers = fresh.map((id) =>
        setTimeout(() => setFlashIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        }), 3000),
      );
      return () => timers.forEach(clearTimeout);
    }
    seenRef.current = new Set(ids);
  }, [pipeline]);

  /* ------------------------------ Terminals ------------------------------ */

  const [drawerTerminal, setDrawerTerminal] = useState<PosCounter | null>(null);

  const terminalActivity = useCallback(
    (c: PosCounter): string => {
      const status = deriveTerminalStatus(c, now);
      if (status === 'Offline') return 'Offline';
      const held = heldOrders.find((h) => (h.heldBy as string) === c.assignedCashier);
      if (held) return 'Held order active';
      if (status === 'In Use') {
        const recent = orders.find(
          (o) => now - orderTime(o) < 120_000 && o.status !== 'CANCELLED',
        );
        if (recent) return 'Payment screen';
        const openHeld = heldOrders.find((h) => h.assignedCashier === c.assignedCashier);
        if (openHeld) return `Building order · ${(openHeld.orderItems || []).length} items`;
        return 'Building order';
      }
      return 'Idle';
    },
    [now, heldOrders, orders],
  );

  /* ---------------------------- Breakdown -------------------------------- */

  const [breakdownRange, setBreakdownRange] = useState<'today' | 'yesterday' | 'week'>('today');
  const [selectedCat, setSelectedCat] = useState<string | null>(null);

  const breakdownOrders = useMemo(() => {
    if (breakdownRange === 'today') return live.filter((o) => orderTime(o) >= todayStart);
    if (breakdownRange === 'yesterday')
      return live.filter((o) => orderTime(o) >= yesterdayStart && o.createdAt < todayStart);
    return live.filter((o) => orderTime(o) >= weekStart);
  }, [live, breakdownRange, todayStart, yesterdayStart, weekStart]);

  const categoryData = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of breakdownOrders)
      for (const it of o.items) {
        const c = titleCase(it.category || 'Other');
        map.set(c, (map.get(c) || 0) + (it.total || 0));
      }
    return [...map.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  }, [breakdownOrders]);

  const categoryTotal = categoryData.reduce((s, c) => s + c.value, 0);

  const topProducts = useMemo(() => {
    const map = new Map<string, { qty: number; revenue: number; category: string }>();
    for (const o of breakdownOrders)
      for (const it of o.items) {
        const cat = titleCase(it.category || 'Other');
        if (selectedCat && cat !== selectedCat) continue;
        const cur = map.get(it.name) ?? { qty: 0, revenue: 0, category: cat };
        cur.qty += it.quantity || 0;
        cur.revenue += it.total || 0;
        map.set(it.name, cur);
      }
    return [...map.entries()]
      .map(([name, v]) => ({ name, ...v }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 8);
  }, [breakdownOrders, selectedCat]);

  const topMaxQty = Math.max(...topProducts.map((p) => p.qty), 1);

  /* ---------------------- Console boards (derived) ------------------------ */

  // Last 7 days revenue from real settled orders — today highlighted.
  const weekBars = useMemo(() => {
    const days: { day: string; total: number; isToday: boolean }[] = [];
    for (let i = 6; i >= 0; i--) {
      const start = startOfToday(now - i * DAY_MS);
      const total = live
        .filter(
          (o) =>
            (o.status === 'PAID' || o.status === 'PARTIAL') &&
            orderTime(o) >= start &&
            orderTime(o) < start + DAY_MS,
        )
        .reduce((s, o) => s + (o.total || 0), 0);
      days.push({ day: WEEKDAY(start), total, isToday: i === 0 });
    }
    return days;
  }, [live, now]);

  // Order channel split — share of today's orders by type.
  const channelSplit = useMemo(() => {
    const counts: Partial<Record<PosOrder['orderType'], number>> = {};
    for (const o of live) counts[o.orderType] = (counts[o.orderType] || 0) + 1;
    const total = live.length || 1;
    return (Object.keys(TYPE_LABEL) as PosOrder['orderType'][])
      .map((t) => ({
        type: t,
        label: TYPE_LABEL[t],
        count: counts[t] || 0,
        pct: Math.round(((counts[t] || 0) / total) * 100),
      }))
      .sort((a, b) => b.count - a.count);
  }, [live]);

  /* ------------------- Module band boards (derived) ---------------------- */

  // Held tickets — oldest first, aged with the same green → amber → red logic.
  const heldBoard = useMemo(
    () =>
      [...heldOrders]
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
        .slice(0, 25)
        .map((h) => {
          const ageMs = Math.max(0, now - (h.createdAt || now));
          return {
            id: h.id,
            label: h.invoiceLabel,
            type: h.type || TYPE_LABEL[h.orderType] || 'Order',
            items: (h.orderItems || []).reduce((s, it) => s + (it.quantity || 0), 0),
            total: h.total || 0,
            ageMs,
            tone: ticketTone(ageMs),
            who: h.waiterName || h.riderName || h.customerName || 'Walk-in',
            held: h,
          };
        }),
    [heldOrders, now],
  );

  // Riders — delivery tickets grouped by the rider carried over from the till.
  const riderBoard = useMemo(() => {
    const map = new Map<string, { name: string; open: number; value: number; oldest: number }>();
    for (const o of live) {
      if (o.orderType !== 'delivery') continue;
      const name = (typeof o.riderName === 'string' && o.riderName.trim()) || 'Unassigned';
      const cur = map.get(name) ?? { name, open: 0, value: 0, oldest: 0 };
      if (o.status !== 'PAID') {
        cur.open += 1;
        cur.oldest = Math.max(cur.oldest, now - orderTime(o));
      }
      cur.value += o.total || 0;
      map.set(name, cur);
    }
    return [...map.values()]
      .sort((a, b) => b.open - a.open || b.value - a.value)
      .slice(0, 8)
      .map((r) => ({ ...r, tone: r.open === 0 ? 'gray' : r.oldest > 0 ? ticketTone(r.oldest) : 'green' }));
  }, [live, now]);

  // Floor — dine-in tickets grouped by waiter, plus live table occupancy.
  const floorBoard = useMemo(() => {
    const map = new Map<string, { name: string; tables: Set<string>; open: number; value: number }>();
    for (const o of live) {
      if (o.orderType !== 'dine-in') continue;
      const name = (typeof o.waiterName === 'string' && o.waiterName.trim()) || 'Unassigned';
      const cur = map.get(name) ?? { name, tables: new Set<string>(), open: 0, value: 0 };
      if (o.tableNumber) cur.tables.add(o.tableNumber);
      if (o.status !== 'PAID') cur.open += 1;
      cur.value += o.total || 0;
      map.set(name, cur);
    }
    return [...map.values()]
      .sort((a, b) => b.open - a.open || b.value - a.value)
      .slice(0, 7)
      .map((w) => ({ name: w.name, tables: w.tables.size, open: w.open, value: w.value }));
  }, [live]);

  const activeTableCount = useMemo(() => tables.filter((t) => t.isActive).length, [tables]);

  // Stock — anything the inventory module has flagged as not In Stock.
  const stockAlerts = useMemo(() => {
    const rank: Record<string, number> = { 'Out of Stock': 0, Expired: 1, 'Low Stock': 2 };
    return [...inventoryItems]
      .filter((i) => i.status !== 'In Stock')
      .sort(
        (a, b) =>
          (rank[a.status] ?? 3) - (rank[b.status] ?? 3) ||
          (a.available ?? a.currentStock) - (b.available ?? b.currentStock),
      )
      .slice(0, 8)
      .map((i) => {
        const on = i.available ?? i.currentStock;
        const pct = i.reorderPoint > 0 ? Math.min(100, Math.round((on / i.reorderPoint) * 100)) : 0;
        return {
          id: i.id,
          name: i.name,
          sku: i.sku,
          unit: i.unit,
          on,
          reorder: i.reorderPoint,
          pct,
          tone: (i.status === 'Out of Stock' || i.status === 'Expired' ? 'red' : 'amber') as string,
        };
      });
  }, [inventoryItems]);

  const stockAlertCount = useMemo(
    () => inventoryItems.filter((i) => i.status !== 'In Stock').length,
    [inventoryItems],
  );

  // Customers — CRM roll-up, top spenders and service pressure.
  const crmBoard = useMemo(() => {
    const rated = feedback.filter((f) => f.rating > 0);
    const avgRating = rated.length ? rated.reduce((s, f) => s + f.rating, 0) / rated.length : 0;
    const openComplaints = complaints.filter((c) => {
      const s = (c.status || '').toLowerCase();
      return s !== 'resolved' && s !== 'closed';
    });
    const critical = openComplaints.filter(
      (c) => c.priority === 'Critical' || c.priority === 'High',
    ).length;
    return {
      total: customers.length,
      active: customers.filter((c) => c.status === 'Active').length,
      vip: customers.filter((c) => c.segment === 'VIP').length,
      spend: customers.reduce((s, c) => s + (c.totalSpent || 0), 0),
      avgRating,
      openComplaints: openComplaints.length,
      critical,
      tone: critical > 0 ? 'red' : openComplaints.length > 0 ? 'amber' : 'green',
      top: [...customers].sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0)).slice(0, 4),
    };
  }, [customers, feedback, complaints]);

  /* --------------------------- Order actions ----------------------------- */

  const [viewOrder, setViewOrder] = useState<PosOrder | null>(null);
  const [confirm, setConfirm] = useState<{ order: PosOrder; kind: 'reverse' | 'refund' } | null>(null);

  const pushNotification = useCallback((n: Omit<PosNotification, 'id' | 'timestamp' | 'read'>) => {
    setNotifications((prev) => [
      { id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, timestamp: Date.now(), read: false, ...n },
      ...prev,
    ]);
  }, []);

  const doReverse = useCallback(
    (order: PosOrder) => {
      // REVERSAL RETURNS STOCK — same rule the cashier and Order History follow:
      // a reversed order un-does its sale, so the recipe ingredients it consumed
      // go back into the exact FIFO batches they were drawn from. This path was
      // previously flipping the status only, which left the stock permanently
      // deducted for orders reversed from Overview.
      //
      // The sale-deduction ledger is keyed by the order's stable id
      // (`ORD-00042`), which the cashier derives from the order number, so it is
      // rebuilt the same way here. `reverseSaleDeduction` is a no-op when no
      // deduction is on record (unpaid ticket, seeded order), and it clears the
      // record it consumes, so a double-reverse can never double-restore.
      const deductionOrderId =
        (order as PosOrder & { id?: string }).id ??
        `ORD-${String(order.orderNumber).padStart(5, '0')}`;
      reverseSaleDeduction(deductionOrderId, actorName());

      const key = `${order.orderNumber}-${orderTime(order)}`;
      setOrders((prev) =>
        prev.map((o) =>
          `${o.orderNumber}-${orderTime(o)}` === key
            ? { ...o, status: 'CANCELLED', cancelReason: 'Reversed from Overview', cancelledAt: Date.now() }
            : o,
        ),
      );
      pushNotification({
        type: 'reversed',
        title: 'Order reversed',
        message: `${orderLabel(order)} was reversed by the manager.`,
        invoiceLabel: orderLabel(order),
      });
    },
    [pushNotification],
  );

  const doRefund = useCallback((order: PosOrder) => {
    (window as unknown as { __posRefundPrefill?: { label: string } }).__posRefundPrefill = {
      label: orderLabel(order),
    };
    window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: 'refunds' } }));
  }, []);

  const printReceipt = useCallback(() => {
    if (typeof window !== 'undefined') window.print();
  }, []);

  /* ---------------------------- Held strip ------------------------------- */

  const resumeHeld = useCallback((h: PosHeldOrder) => {
    (window as unknown as { __posResumeOrder?: unknown }).__posResumeOrder = h;
    window.dispatchEvent(new CustomEvent('pos:resume-order', { detail: h }));
    window.dispatchEvent(new CustomEvent('pos:launch-cashier'));
    setHeldOrders((prev) => prev.filter((o) => o.id !== h.id));
  }, []);

  /* ------------------------- Quick actions cluster ----------------------- */

  const [fabOpen, setFabOpen] = useState(false);
  const [eodOpen, setEodOpen] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);

  const navigate = (tab: string) => window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));

  /* -------------------------------- Render ------------------------------- */

  if (!mounted) return <DashboardSkeleton />;

  return (
    <div className="flex flex-col gap-4 pb-24">
      {/* aria-live announcements for incoming orders */}
      <div aria-live="polite" className="sr-only">
        {announce}
      </div>

      {/* KPI strip — same StatCard styling as the Catalog → Categories page */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
        {kpi.map((c) => {
          const positive = c.invertDelta ? !c.delta.positive : c.delta.positive;
          return (
            <StatCard
              key={c.key}
              label={c.label}
              value={c.value}
              delta={c.delta.neutral ? '' : c.delta.label}
              positive={positive}
              hint={c.delta.neutral ? 'live now' : 'vs yesterday'}
              icon={c.icon}
            />
          );
        })}
      </div>

      {/* Bento grid — ONE 12-column grid, asymmetric rows on purpose
          (8/4 → 4/5/3 → 3/6/3 → 4/4/4): the varied spans are what make it
          read designed rather than tiled. Every panel in a row shares the
          same height via xl:h-[…] and fills it (flex-1 + min-h-0). */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-12">
        <Panel
          title="Sales by hour"
          className="xl:col-span-8 xl:h-[352px]"
          bodyClass="flex min-h-0 flex-col p-3 xl:px-5 xl:pb-5"
          headerRight={
            <span className="flex items-center gap-3 text-[11px] font-medium text-gray-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ background: ACCENT }} />
                Today
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ background: NEUTRAL_SERIES }} />
                Yesterday
              </span>
            </span>
          }
        >
          <div className="h-[260px] min-h-0 w-full px-2 pb-1 xl:h-auto xl:flex-1 xl:px-0 xl:pb-0">
            {!hasSalesData ? (
              <EmptyState label="No sales punched yet today" icon={DollarSign} />
            ) : (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <AreaChart data={salesSeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="liveSalesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={ACCENT} stopOpacity={0.18} />
                      <stop offset="60%" stopColor={ACCENT} stopOpacity={0.04} />
                      <stop offset="100%" stopColor={ACCENT} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid {...GRID} />
                  <XAxis
                    dataKey="hour"
                    tick={TICK}
                    axisLine={false}
                    tickLine={false}
                    interval={2}
                    dy={6}
                    tickMargin={4}
                  />
                  <YAxis
                    tick={TICK}
                    axisLine={false}
                    tickLine={false}
                    width={44}
                    tickMargin={6}
                    tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`}
                  />
                  <Tooltip cursor={CURSOR_LINE} content={<SalesTooltip />} />
                  {/* Comparison series: same shape, quieter neutral stroke — no dashes. */}
                  <Area
                    type="monotone"
                    dataKey="yesterday"
                    stroke={NEUTRAL_SERIES}
                    strokeWidth={1.5}
                    fill="none"
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="today"
                    stroke={ACCENT}
                    strokeWidth={2.5}
                    fill="url(#liveSalesFill)"
                    connectNulls
                    dot={(p: Record<string, unknown>) => (
                      <CurrentHourDot key={`d-${p.index}`} {...p} currentHour={currentHour} />
                    )}
                    activeDot={{ r: 4, fill: ACCENT, stroke: '#fff', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Panel>

        <Panel
          title="Notifications"
          className="xl:col-span-4 xl:h-[352px]"
          bodyClass="flex min-h-0 flex-col p-2"
          headerRight={
            notifications.some((n) => !n.read) ? (
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                {notifications.filter((n) => !n.read).length} new
              </span>
            ) : (
              <span className="text-xs font-medium text-gray-400">All read</span>
            )
          }
        >
          {notifications.length === 0 ? (
            <EmptyState label="No notifications" icon={Bell} />
          ) : (
            <ul className="min-h-0 divide-y divide-gray-50 overflow-y-auto px-2 pb-1 xl:flex-1">
              {notifications.slice(0, 20).map((n) => (
                <li key={n.id} className="flex items-start gap-3 rounded-lg px-2.5 py-2.5 hover:bg-gray-50">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${TONE_DOT[notifTone(n)]}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-gray-900">{n.title}</p>
                      <span className="shrink-0 text-[11px] tabular-nums text-gray-400">{relativeTime(n.timestamp)}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-gray-500">{n.message}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Last 7 days"
          className="xl:col-span-4 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col p-3 xl:px-5 xl:pb-5"
          headerRight={<span className="text-xs font-medium text-gray-400">In Rs</span>}
        >
          {weekBars.every((d) => d.total === 0) ? (
            <EmptyState label="No sales in the last 7 days" icon={DollarSign} />
          ) : (
            <div className="h-[190px] min-h-0 w-full px-2 pb-1 xl:h-auto xl:flex-1 xl:px-0 xl:pb-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <BarChart data={weekBars} margin={{ top: 10, right: 8, left: 0, bottom: 0 }} barCategoryGap="28%">
                  <CartesianGrid {...GRID} />
                  <XAxis dataKey="day" tick={TICK} axisLine={false} tickLine={false} dy={6} tickMargin={4} />
                  <YAxis
                    tick={TICK}
                    axisLine={false}
                    tickLine={false}
                    width={44}
                    tickMargin={6}
                    tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}k`}
                  />
                  <Tooltip cursor={CURSOR_BAND} content={<SalesTooltip />} />
                  {/* Track behind each bar + rounded caps: the modern bar look. */}
                  <Bar
                    dataKey="total"
                    radius={[6, 6, 0, 0]}
                    background={{ fill: TRACK, radius: 6 }}
                    animationDuration={700}
                  >
                    {weekBars.map((d) => (
                      <Cell key={d.day} fill={d.isToday ? ACCENT : NEUTRAL_SERIES} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel
          title="Live order queue"
          className="xl:col-span-5 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col"
          headerRight={<span className="text-xs font-medium text-gray-400">{pipeline.length} recent</span>}
        >
          {pipeline.length === 0 ? (
            <EmptyState label="No orders yet — punch one on the POS" icon={ShoppingBag} />
          ) : (
            <ul className="min-h-0 divide-y divide-gray-50 overflow-y-auto xl:flex-1">
              {pipeline.map((o) => {
                const id = `${o.orderNumber}-${orderTime(o)}`;
                const Icon = TYPE_ICON[o.orderType];
                const summary = o.items[0]
                  ? `${o.items[0].name}${o.items.length > 1 ? ` +${o.items.length - 1} more` : ''}`
                  : 'No items';
                const canManage = o.status !== 'CANCELLED';
                const tone =
                  o.status === 'PAID' || o.status === 'CANCELLED'
                    ? 'gray'
                    : ticketTone(now - orderTime(o));
                return (
                  <li
                    key={id}
                    className={`group flex items-center justify-between gap-3 px-5 py-3 transition-colors duration-500 ${flashIds.has(id) ? 'bg-blue-50/60' : 'hover:bg-gray-50'
                      }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-50 text-gray-500">
                        <Icon className="h-4 w-4" />
                        <span
                          className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${TONE_DOT[tone]}`}
                        />
                      </span>
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                          {orderLabel(o)}
                          <span className="rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-gray-600">
                            #{o.tokenNumber}
                          </span>
                          <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold ${TONE_PILL[tone]}`}>
                            {AGE_LABEL[tone]}
                            {tone !== 'gray' && ` · ${fmtAge(now - orderTime(o))}`}
                          </span>
                        </p>
                        <p className="truncate text-[11px] text-gray-500">
                          {TYPE_LABEL[o.orderType]} · {summary}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {/* Hover actions */}
                      <div className="hidden items-center gap-1 group-hover:flex">
                        <IconBtn label="View" onClick={() => setViewOrder(o)}>
                          <Eye className="h-3.5 w-3.5" />
                        </IconBtn>
                        <IconBtn label="Print" onClick={printReceipt}>
                          <Printer className="h-3.5 w-3.5" />
                        </IconBtn>
                        {canManage && (
                          <>
                            <IconBtn label="Reverse" onClick={() => setConfirm({ order: o, kind: 'reverse' })}>
                              <Undo2 className="h-3.5 w-3.5" />
                            </IconBtn>
                            <IconBtn label="Refund" onClick={() => setConfirm({ order: o, kind: 'refund' })}>
                              <RotateCcw className="h-3.5 w-3.5" />
                            </IconBtn>
                          </>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-bold tabular-nums text-gray-900">{money(o.total || 0)}</p>
                        <p className="text-[10px] text-gray-400">{METHOD_LABEL[o.paymentMethod]}</p>
                      </div>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[o.status] ?? 'bg-gray-100 text-gray-600'}`}>
                        {o.status}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {/* Top sellers / channel / category — operator grid children */}
        <Panel
          title="Top Sellers"
          subtitle={selectedCat ? `Filtered: ${selectedCat}` : undefined}
          className="xl:col-span-3 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col p-5"
          headerRight={<RangeToggle value={breakdownRange} onChange={setBreakdownRange} />}
        >
          {topProducts.length === 0 ? (
            <EmptyState label="No product sales in range" icon={Package} />
          ) : (
            <ul className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
              {topProducts.map((p) => (
                <li key={p.name} className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-50 text-gray-400">
                    <Package className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-gray-900">{p.name}</span>
                      <span className="shrink-0 tabular-nums text-gray-500">{money(p.revenue)}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100">
                        <div className="h-full rounded-full bg-blue-500" style={{ width: `${(p.qty / topMaxQty) * 100}%` }} />
                      </div>
                      <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-gray-400">{p.qty}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Order channel"
          className="xl:col-span-3 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col p-5"
          headerRight={<span className="text-xs font-medium text-gray-400">Today</span>}
        >
          {live.length === 0 ? (
            <EmptyState label="No orders yet" icon={ShoppingBag} />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1">
              <div className="relative h-[132px] w-[132px] shrink-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <PieChart>
                    <Pie
                      data={channelSplit}
                      dataKey="count"
                      nameKey="label"
                      innerRadius="72%"
                      outerRadius="100%"
                      paddingAngle={3}
                      cornerRadius={6}
                      strokeWidth={0}
                      animationDuration={700}
                    >
                      {channelSplit.map((c) => (
                        <Cell key={c.type} fill={CHANNEL_COLOR[c.type]} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChannelTooltip total={live.length} />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <p className="text-xl font-bold tabular-nums text-gray-900">{live.length}</p>
                  <p className="text-[10px] font-medium text-gray-400">orders</p>
                </div>
              </div>
              <ul className="w-full max-w-[230px] space-y-1.5 pt-2">
                {channelSplit.map((c) => (
                  <li key={c.type} className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2 text-gray-600">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ background: CHANNEL_COLOR[c.type] }}
                      />
                      <span className="truncate font-medium">{c.label}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      <span className="font-semibold text-gray-900">{c.count}</span>
                      <span className="text-gray-400"> · {c.pct}%</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>

        <Panel
          title="Held tickets"
          className="xl:col-span-6 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col"
          headerRight={
            <div className="flex items-center gap-2">
              {heldBoard.length > 0 && (
                <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">
                  {heldBoard.length} held
                </span>
              )}
              <PanelLink label="Open" onClick={() => navigate('held-orders')} />
            </div>
          }
        >
          {heldBoard.length === 0 ? (
            <EmptyState label="No held tickets — the floor is clear" icon={PauseCircle} />
          ) : (
            <ul className="min-h-0 divide-y divide-gray-50 overflow-y-auto xl:flex-1">
              {heldBoard.map((h) => (
                <li
                  key={h.id}
                  className="group flex items-center justify-between gap-2 px-5 py-3 transition-colors hover:bg-gray-50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-gray-900">{h.label}</p>
                    <p className="truncate text-xs text-gray-500">
                      {h.type} · {h.items} items · {h.who}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="text-right">
                      <p className="text-sm font-semibold tabular-nums text-gray-900">
                        {money(h.total)}
                      </p>
                      <p className={`text-[11px] font-semibold tabular-nums ${AGE_TEXT[h.tone]}`}>
                        {fmtAge(h.ageMs)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => resumeHeld(h.held)}
                      title="Resume this ticket on the till"
                      className="hidden h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 shadow-sm transition-colors hover:border-gray-300 hover:text-gray-900 group-hover:flex focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Riders"
          className="xl:col-span-3 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col"
          headerRight={
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-gray-400">{riderBoard.length} on road</span>
              <PanelLink label="Delivery" onClick={() => navigate('delivery')} />
            </div>
          }
        >
          {riderBoard.length === 0 ? (
            <EmptyState label="No delivery runs in flight" icon={Bike} />
          ) : (
            <ul className="min-h-0 divide-y divide-gray-50 overflow-y-auto xl:flex-1">
              {riderBoard.map((r) => (
                <li
                  key={r.name}
                  className="flex items-center justify-between gap-2 px-5 py-3 transition-colors hover:bg-gray-50"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-50 text-gray-500">
                      <Bike className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-gray-900">{r.name}</p>
                      <p className="text-xs tabular-nums text-gray-500">
                        {r.open} open · {money(r.value)}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE_PILL[r.tone]}`}
                  >
                    {r.open > 0 ? fmtAge(r.oldest) : 'Clear'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Floor"
          className="xl:col-span-4 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col"
          headerRight={<PanelLink label="Tables" onClick={() => navigate('tables')} />}
        >
          {floorBoard.length === 0 ? (
            <EmptyState label="No dine-in tickets open" icon={ConciergeBell} />
          ) : (
            <ul className="min-h-0 divide-y divide-gray-50 overflow-y-auto xl:flex-1">
              {floorBoard.map((w) => (
                <li key={w.name} className="px-5 py-3 transition-colors hover:bg-gray-50">
                  <p className="truncate text-sm font-semibold text-gray-900">{w.name}</p>
                  <p className="text-xs tabular-nums text-gray-500">
                    {w.open} open · {w.tables} tables · {money(w.value)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-auto flex items-center justify-between gap-2 bg-gray-50/70 px-5 py-3">
            <span className="text-xs font-medium text-gray-500">Tables live</span>
            <span className="text-sm font-bold tabular-nums text-gray-900">
              {floorBoard.reduce((s, w) => s + w.tables, 0)} / {activeTableCount}
            </span>
          </div>
        </Panel>

        <Panel
          title="Stock alerts"
          className="xl:col-span-4 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col"
          headerRight={
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${stockAlertCount > 0 ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-500'
                  }`}
              >
                {stockAlertCount}
              </span>
              <PanelLink label="Stock" onClick={() => navigate('stock-levels')} />
            </div>
          }
        >
          {stockAlerts.length === 0 ? (
            <EmptyState label="Every line item is in stock" icon={Package} />
          ) : (
            <ul className="min-h-0 divide-y divide-gray-50 overflow-y-auto xl:flex-1">
              {stockAlerts.map((s) => (
                <li key={s.id} className="px-5 py-3 transition-colors hover:bg-gray-50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-gray-900">{s.name}</span>
                    <span
                      className={`shrink-0 text-xs font-semibold tabular-nums ${s.tone === 'red' ? 'text-red-600' : 'text-amber-600'
                        }`}
                    >
                      {s.on} / {s.reorder} {s.unit}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100">
                    <div
                      className={`h-full rounded-full ${TONE_BAR[s.tone]}`}
                      style={{ width: `${Math.max(4, s.pct)}%` }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-gray-400">{s.sku}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Customers"
          className="xl:col-span-4 xl:h-[300px]"
          bodyClass="flex min-h-0 flex-col p-5"
          headerRight={<PanelLink label="CRM" onClick={() => navigate('customers')} />}
        >
          <div className="grid grid-cols-2 gap-2.5">
            <MiniStat label="Customers" value={crmBoard.total.toLocaleString()} />
            <MiniStat label="VIP" value={String(crmBoard.vip)} tone="green" />
            <MiniStat
              label="Avg rating"
              value={crmBoard.avgRating ? crmBoard.avgRating.toFixed(1) : '—'}
              tone="amber"
            />
            <MiniStat label="Open issues" value={String(crmBoard.openComplaints)} tone={crmBoard.tone} />
          </div>
          <div className="mt-4 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
              <Users className="h-3.5 w-3.5" />
              Lifetime spend
            </span>
            <span className="text-sm font-bold tabular-nums text-gray-900">
              {currency(crmBoard.spend)}
            </span>
          </div>
          <ul className="mt-2 min-h-0 divide-y divide-gray-50 overflow-y-auto xl:flex-1">
            {crmBoard.top.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                <span className="truncate text-xs font-semibold text-gray-900">{c.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-gray-500">
                  {money(c.totalSpent)}
                </span>
              </li>
            ))}
          </ul>
        </Panel>

      </div>

      {/* Floating quick-action cluster */}
      <div className="fixed bottom-6 right-6 z-30 flex flex-col items-end gap-2">
        {fabOpen && (
          <div className="flex flex-col items-end gap-2">
            <FabAction label="New Discount Rule" icon={Percent} onClick={() => { navigate('discounts'); setFabOpen(false); }} />
            <FabAction label="End-of-Day Report" icon={Printer} onClick={() => { setEodOpen(true); setFabOpen(false); }} />
            <FabAction label="Broadcast to Terminals" icon={Megaphone} onClick={() => { setBroadcastOpen(true); setFabOpen(false); }} />
          </div>
        )}
        <button
          type="button"
          onClick={() => setFabOpen((v) => !v)}
          aria-label="Quick actions"
          aria-expanded={fabOpen}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-gray-900 text-white shadow-lg transition-transform hover:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 focus-visible:ring-offset-2"
        >
          <Plus className={`h-5 w-5 transition-transform ${fabOpen ? 'rotate-45' : ''}`} />
        </button>
      </div>

      {/* Terminal detail slide-over */}
      {drawerTerminal && (
        <TerminalDrawer
          terminal={drawerTerminal}
          now={now}
          activity={terminalActivity(drawerTerminal)}
          onClose={() => setDrawerTerminal(null)}
          onAlert={(name) => {
            pushNotification({
              type: 'alert',
              title: 'Terminal alert sent',
              message: `An alert was pushed to ${name}.`,
            });
            setDrawerTerminal(null);
          }}
          onForceLogout={(t) => {
            setCounters((prev) => prev.map((c) => (c.id === t.id ? { ...c, assignedCashier: null, status: 'Idle' } : c)));
            pushNotification({
              type: 'alert',
              title: 'Terminal signed out',
              message: `${t.name} was force-logged-out by the manager.`,
            });
            setDrawerTerminal(null);
          }}
        />
      )}

      {/* Read-only receipt modal */}
      {viewOrder && <ReceiptModal order={viewOrder} onClose={() => setViewOrder(null)} onPrint={printReceipt} />}

      {/* Confirm reverse / refund */}
      {confirm && (
        <ConfirmDialog
          order={confirm.order}
          kind={confirm.kind}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            if (confirm.kind === 'reverse') doReverse(confirm.order);
            else doRefund(confirm.order);
            setConfirm(null);
          }}
        />
      )}

      {/* End-of-day report */}
      {eodOpen && (
        <EodReport
          onClose={() => setEodOpen(false)}
          onPrint={printReceipt}
          date={now}
          kpis={kpi}
        />
      )}

      {/* Broadcast */}
      {broadcastOpen && (
        <BroadcastModal
          terminalCount={counters.filter((c) => c.isActive && deriveTerminalStatus(c, now) !== 'Offline').length}
          onClose={() => setBroadcastOpen(false)}
          onSend={(msg) => {
            pushNotification({ type: 'alert', title: 'Broadcast to terminals', message: msg });
            setBroadcastOpen(false);
          }}
        />
      )}
    </div>
  );
}

/* ============================ Sub-components =============================== */

function Row({ label, value, strong, toneClass }: { label: string; value: string; strong?: boolean; toneClass?: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-gray-500">{label}</dt>
      <dd className={`tabular-nums ${strong ? 'text-sm font-bold text-gray-900' : toneClass || 'text-gray-800'}`}>{value}</dd>
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 transition-colors hover:bg-gray-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900"
    >
      {children}
    </button>
  );
}

function RangeToggle({
  value,
  onChange,
}: {
  value: 'today' | 'yesterday' | 'week';
  onChange: (v: 'today' | 'yesterday' | 'week') => void;
}) {
  const opts: { id: 'today' | 'yesterday' | 'week'; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: 'yesterday', label: 'Yest.' },
    { id: 'week', label: 'Week' },
  ];
  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-gray-100 p-0.5">
      {opts.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${value === o.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
            }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function CurrentHourDot(props: Record<string, unknown>) {
  const { cx, cy, index, currentHour } = props as { cx?: number; cy?: number; index?: number; currentHour: number };
  if (cx == null || cy == null || index !== currentHour) return <g />;
  return (
    <g>
      <circle cx={cx} cy={cy} r={6} fill="#737373" opacity={0.3}>
        <animate attributeName="r" values="5;13;5" dur="1.8s" repeatCount="indefinite" />
        <animate attributeName="opacity" values="0.4;0;0.4" dur="1.8s" repeatCount="indefinite" />
      </circle>
      <circle cx={cx} cy={cy} r={3.5} fill="#111111" stroke="#fff" strokeWidth={1.5} />
    </g>
  );
}

type SalesPoint = { hour: string; today: number | null; yesterday: number; orders: number; topCat: string };

/** Donut hover card for the order-channel ring. */
function ChannelTooltip({
  active,
  payload,
  total,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number }[];
  total: number;
}) {
  if (!active || !payload?.length) return null;
  const e = payload[0];
  const pct = total ? Math.round(((e.value || 0) / total) * 100) : 0;
  return (
    <div className="rounded-lg border border-gray-200/80 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm">
      <p className="text-xs font-bold text-gray-900">{e.name}</p>
      <p className="text-[11px] tabular-nums text-gray-500">
        {e.value} orders · {pct}%
      </p>
    </div>
  );
}

function SalesTooltip({ active, payload, label }: { active?: boolean; payload?: { payload: SalesPoint }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="min-w-[10rem] rounded-lg border border-gray-200/80 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm">
      <p className="mb-2 text-xs font-bold text-gray-900">{label}</p>
      <div className="flex flex-col gap-1 text-xs">
        <div className="flex items-center justify-between gap-6">
          <span className="text-gray-500">Revenue</span>
          <span className="font-bold tabular-nums text-gray-900">{p.today != null ? money(p.today) : '—'}</span>
        </div>
        <div className="flex items-center justify-between gap-6">
          <span className="text-gray-500">Yesterday</span>
          <span className="tabular-nums text-gray-500">{money(p.yesterday)}</span>
        </div>
        <div className="flex items-center justify-between gap-6">
          <span className="text-gray-500">Orders</span>
          <span className="font-bold tabular-nums text-gray-900">{p.orders}</span>
        </div>
        <div className="flex items-center justify-between gap-6">
          <span className="text-gray-500">Top category</span>
          <span className="font-semibold text-gray-900">{p.topCat}</span>
        </div>
      </div>
    </div>
  );
}

function CategoryTooltip({ active, payload, total }: { active?: boolean; payload?: { name?: string; value?: number }[]; total: number }) {
  if (!active || !payload?.length) return null;
  const e = payload[0];
  const share = total ? Math.round(((e.value || 0) / total) * 100) : 0;
  return (
    <div className="rounded-lg border border-gray-200/80 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm">
      <p className="text-xs font-bold text-gray-900">{e.name}</p>
      <p className="text-[11px] tabular-nums text-gray-500">{money(e.value || 0)} · {share}%</p>
    </div>
  );
}

function FabAction({ label, icon: Icon, onClick }: { label: string; icon: typeof Percent; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 rounded-full border border-gray-200 bg-white py-2 pl-3 pr-4 text-xs font-semibold text-gray-800 shadow-md transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900"
    >
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gray-900 text-white">
        <Icon className="h-3.5 w-3.5" />
      </span>
      {label}
    </button>
  );
}

/* ------------------------------ Overlays ---------------------------------- */

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

function TerminalDrawer({
  terminal,
  now,
  activity,
  onClose,
  onAlert,
  onForceLogout,
}: {
  terminal: PosCounter;
  now: number;
  activity: string;
  onClose: () => void;
  onAlert: (name: string) => void;
  onForceLogout: (t: PosCounter) => void;
}) {
  const [pinMode, setPinMode] = useState(false);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const status = deriveTerminalStatus(terminal, now);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-sm flex-col bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`${terminal.name} details`}
      >
        <div className="flex items-center justify-between border-b border-gray-200 bg-gray-900 px-5 py-4 text-white">
          <div>
            <h3 className="text-base font-bold">{terminal.name}</h3>
            <p className="text-xs text-white/60">{terminal.locationNote || 'Terminal'} · {status}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <dl className="flex flex-col gap-3 text-sm">
            <Row label="Cashier" value={terminal.assignedCashier || '—'} />
            <Row label="Activity" value={activity} />
            <Row label="Printer" value={terminal.printer || '—'} />
            <Row label="Device" value={terminal.deviceId || '—'} />
            <Row label="Last seen" value={relativeTime(terminal.lastActiveAt)} />
          </dl>
        </div>

        <div className="border-t border-gray-200 p-4">
          {pinMode ? (
            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold text-gray-700">Manager PIN to force logout</label>
              <input
                autoFocus
                type="password"
                inputMode="numeric"
                value={pin}
                onChange={(e) => { setPin(e.target.value); setErr(''); }}
                placeholder="••••"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm tabular-nums focus:border-gray-900 focus:outline-none"
              />
              {err && <p className="text-xs font-medium text-red-600">{err}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => { setPinMode(false); setPin(''); }} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => (pin.length >= 4 ? onForceLogout(terminal) : setErr('Enter a 4-digit PIN'))}
                  className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white hover:bg-red-700"
                >
                  Force logout
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onAlert(terminal.name)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-gray-300 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"
              >
                <Megaphone className="h-4 w-4" />
                Send alert
              </button>
              <button
                type="button"
                onClick={() => setPinMode(true)}
                disabled={!terminal.assignedCashier}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-gray-300 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <LogOut className="h-4 w-4" />
                Force logout
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function ReceiptModal({ order, onClose, onPrint }: { order: PosOrder; onClose: () => void; onPrint: () => void }) {
  return (
    <Overlay onClose={onClose}>
      <div className="flex max-h-[80vh] w-[22rem] flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <div className="flex items-center gap-2">
            <Store className="h-4 w-4 text-gray-500" />
            <h3 className="text-sm font-bold text-gray-900">{orderLabel(order)}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 hover:bg-gray-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <p className="text-center text-sm font-bold text-gray-900">BROTHERS FOOD</p>
          <p className="mb-3 text-center text-[11px] text-gray-400">Halal · Affordable · Quality</p>
          <div className="mb-3 flex justify-between text-[11px] text-gray-500">
            <span>{TYPE_LABEL[order.orderType]} · Token #{order.tokenNumber}</span>
            <span>{new Date(orderTime(order)).toLocaleString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <ul className="flex flex-col gap-1.5 border-y border-dashed border-gray-200 py-3 text-xs">
            {order.items.map((it, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="text-gray-700">{it.quantity}× {it.name}</span>
                <span className="tabular-nums text-gray-900">{money(it.total)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 flex flex-col gap-1 text-xs">
            <Row label="Subtotal" value={money(order.subtotal || order.total)} />
            {order.discount?.amount ? <Row label="Discount" value={`- ${money(order.discount.amount)}`} /> : null}
            <Row label="Total" value={money(order.total)} strong />
            <Row label="Paid" value={money(paidAmount(order))} />
            {order.change ? <Row label="Change" value={money(order.change)} /> : null}
          </dl>
        </div>
        <div className="border-t border-gray-200 p-4">
          <button type="button" onClick={onPrint} className="flex w-full items-center justify-center gap-2 rounded-lg bg-gray-900 py-2 text-sm font-semibold text-white hover:bg-gray-800">
            <Printer className="h-4 w-4" />
            Print receipt
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function ConfirmDialog({
  order,
  kind,
  onCancel,
  onConfirm,
}: {
  order: PosOrder;
  kind: 'reverse' | 'refund';
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isReverse = kind === 'reverse';
  return (
    <Overlay onClose={onCancel}>
      <div className="w-[22rem] rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-red-50 text-red-600">
          {isReverse ? <Undo2 className="h-5 w-5" /> : <RotateCcw className="h-5 w-5" />}
        </div>
        <h3 className="text-base font-bold text-gray-900">{isReverse ? 'Reverse order?' : 'Refund order?'}</h3>
        <p className="mt-1 text-sm text-gray-500">
          {isReverse
            ? `This marks ${orderLabel(order)} (${money(order.total)}) as cancelled and updates all dashboard metrics.`
            : `This opens a refund for ${orderLabel(order)} (${money(order.total)}) in the Refunds screen.`}
        </p>
        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onCancel} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} className="flex-1 rounded-lg bg-red-600 py-2 text-sm font-semibold text-white hover:bg-red-700">
            {isReverse ? 'Reverse' : 'Continue'}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function EodReport({
  onClose,
  onPrint,
  date,
  kpis,
}: {
  onClose: () => void;
  onPrint: () => void;
  date: number;
  kpis: { label: string; value: string }[];
}) {
  return (
    <Overlay onClose={onClose}>
      <div className="flex max-h-[80vh] w-[26rem] flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <h3 className="text-sm font-bold text-gray-900">End-of-Day Report</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 hover:bg-gray-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <p className="mb-4 text-xs text-gray-400">
            {new Date(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-500">Key metrics</p>
          <dl className="grid grid-cols-2 gap-3">
            {kpis.map((k) => (
              <div key={k.label} className="rounded-lg border border-gray-200 p-3">
                <dt className="text-[11px] text-gray-500">{k.label}</dt>
                <dd className="mt-1 text-base font-bold tabular-nums text-gray-900">{k.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="border-t border-gray-200 p-4">
          <button type="button" onClick={onPrint} className="flex w-full items-center justify-center gap-2 rounded-lg bg-gray-900 py-2 text-sm font-semibold text-white hover:bg-gray-800">
            <Printer className="h-4 w-4" />
            Print report
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function BroadcastModal({
  terminalCount,
  onClose,
  onSend,
}: {
  terminalCount: number;
  onClose: () => void;
  onSend: (msg: string) => void;
}) {
  const [msg, setMsg] = useState('');
  return (
    <Overlay onClose={onClose}>
      <div className="w-[24rem] rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-3 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-900 text-white">
            <Megaphone className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-base font-bold text-gray-900">Broadcast to terminals</h3>
            <p className="text-[11px] text-gray-500">{terminalCount} active terminal{terminalCount === 1 ? '' : 's'}</p>
          </div>
        </div>
        <textarea
          autoFocus
          rows={3}
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          placeholder="Type a message for all active terminals…"
          className="w-full resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-gray-900 focus:outline-none"
        />
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-gray-300 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button
            type="button"
            disabled={!msg.trim()}
            onClick={() => onSend(msg.trim())}
            className="flex-1 rounded-lg bg-gray-900 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Send broadcast
          </button>
        </div>
      </div>
    </Overlay>
  );
}

/* ------------------------------ Skeleton ---------------------------------- */

function DashboardSkeleton(): ReactElement {
  return (
    <div className="flex flex-col gap-4">
      {/* KPI strip — 7 tiles, matching the live layout */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
        {Array.from({ length: 7 }).map((_, i) => (
          <Shimmer key={i} className="h-[104px]" />
        ))}
      </div>
      {/* Hero row: sales chart (8) + notifications rail (4) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-12">
        <Shimmer className="h-[260px] md:col-span-2 xl:col-span-8 xl:h-[352px]" />
        <Shimmer className="h-[260px] md:col-span-2 xl:col-span-4 xl:h-[352px]" />
      </div>
      {/* Three uniform 3-up bands */}
      {[0, 1, 2].map((row) => (
        <div key={row} className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-12">
          <Shimmer className="h-[260px] xl:col-span-4 xl:h-[300px]" />
          <Shimmer className="h-[260px] xl:col-span-4 xl:h-[300px]" />
          <Shimmer className="h-[260px] md:col-span-2 xl:col-span-4 xl:h-[300px]" />
        </div>
      ))}
    </div>
  );
}
