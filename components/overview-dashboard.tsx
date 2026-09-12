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
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Store,
  Undo2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  CHART_SERIES,
  GRID_STROKE,
  AXIS_LINE,
  AXIS_TICK,
} from '@/components/chart-ui';
import { relativeTime } from '@/lib/pos-analytics';
import { reverseSaleDeduction } from '@/lib/inventory-store';
import { type RangeId } from '@/lib/dashboard-filters';
import {
  usePosOrders,
  usePosNotifications,
  usePosHeldOrders,
  usePosCounters,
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

/* ------------------------------- Sparkline -------------------------------- */

function Sparkline({ values, width = 68, height = 26 }: { values: number[]; width?: number; height?: number }) {
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const pts = values.map((v, i) => {
    const x = i * step;
    const y = height - ((v - min) / span) * (height - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = pts.join(' ');
  const area = `0,${height} ${line} ${width},${height}`;
  const gid = useRef(`spk-${Math.random().toString(36).slice(2, 8)}`).current;
  return (
    <svg width={width} height={height} className="overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#737373" stopOpacity={0.18} />
          <stop offset="100%" stopColor="#737373" stopOpacity={0} />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gid})`} />
      <polyline points={line} fill="none" stroke="#525252" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/* -------------------------------- Skeleton -------------------------------- */

const Shimmer = ({ className = '' }: { className?: string }) => (
  <div className={`animate-pulse rounded-lg bg-gray-100 ${className}`} />
);

/* -------------------------------- Panel ----------------------------------- */

function Panel({
  title,
  subtitle,
  icon: Icon,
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
  return (
    <section className={`flex flex-col rounded-xl border border-gray-200 bg-white shadow-sm ${className}`}>
      <div className="flex items-start justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <div className="flex items-center gap-2">
          {Icon && (
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gray-900 text-white">
              <Icon className="h-3.5 w-3.5" />
            </span>
          )}
          <div>
            <h3 className="text-sm font-bold text-gray-900">{title}</h3>
            {subtitle && <p className="text-[11px] text-gray-500">{subtitle}</p>}
          </div>
        </div>
        {headerRight}
      </div>
      <div className={`flex-1 ${bodyClass}`}>{children}</div>
    </section>
  );
}

function EmptyState({ label, icon: Icon = Inbox }: { label: string; icon?: typeof Inbox }) {
  return (
    <div className="flex h-full min-h-[120px] w-full flex-col items-center justify-center gap-2 p-6 text-center">
      <Icon className="h-6 w-6 text-gray-300" />
      <p className="text-xs font-medium text-gray-400">{label}</p>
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
    ];
  }, [live, counters, now, todayStart, yesterdayStart]);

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
      reverseSaleDeduction(deductionOrderId, 'admin-001');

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

      {/* Canvas toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
          </span>
          <p className="text-sm font-bold text-gray-900">Live Operations</p>
          <span className="text-xs text-gray-400">·</span>
          <p className="text-xs text-gray-500">
            {new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 shadow-sm transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 focus-visible:ring-offset-1"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span className="tabular-nums">
            Synced {new Date(syncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
        </button>
      </div>

      {/* KPI ribbon */}
      <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {kpi.map((c) => {
          const positive = c.invertDelta ? !c.delta.positive : c.delta.positive;
          return (
            <div
              key={c.key}
              tabIndex={0}
              className="flex min-w-[220px] flex-1 snap-start flex-col rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-shadow hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 sm:min-w-0"
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  <c.icon className="h-3.5 w-3.5 text-gray-400" />
                  {c.label}
                </span>
              </div>
              <div className="mt-3 flex items-end justify-between gap-2">
                <p className="text-2xl font-bold tabular-nums text-gray-900">{c.value}</p>
                <Sparkline values={c.spark} />
              </div>
              <div className="mt-2">
                {c.delta.neutral ? (
                  <span className="text-[11px] font-medium text-gray-400">vs yesterday</span>
                ) : (
                  <span
                    className={`text-[11px] font-semibold ${positive ? 'text-emerald-600' : 'text-red-600'}`}
                  >
                    {positive ? '▲' : '▼'} {c.delta.label}{' '}
                    <span className="font-medium text-gray-400">vs yesterday</span>
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Middle tier */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Left 2/3 */}
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Panel title="Live Sales" subtitle="Revenue by hour — today vs yesterday" icon={DollarSign} bodyClass="p-4">
            <div className="h-[260px] w-full">
              {!hasSalesData ? (
                <EmptyState label="No sales punched yet today" icon={DollarSign} />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <AreaChart data={salesSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="liveSalesFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#404040" stopOpacity={0.18} />
                        <stop offset="100%" stopColor="#404040" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="hour" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} interval={2} dy={4} />
                    <YAxis
                      tick={AXIS_TICK}
                      axisLine={false}
                      tickLine={false}
                      width={48}
                      tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`}
                    />
                    <Tooltip cursor={{ stroke: '#a3a3a3', strokeWidth: 1, strokeDasharray: '4 4' }} content={<SalesTooltip />} />
                    <Area
                      type="monotone"
                      dataKey="yesterday"
                      stroke="#a3a3a3"
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                      fill="none"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="today"
                      stroke="#111111"
                      strokeWidth={2.5}
                      fill="url(#liveSalesFill)"
                      connectNulls
                      dot={(p: Record<string, unknown>) => (
                        <CurrentHourDot key={`d-${p.index}`} {...p} currentHour={currentHour} />
                      )}
                      activeDot={{ r: 4, fill: '#111', stroke: '#fff', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel title="Recent Orders" subtitle="Live pipeline — newest first" icon={ShoppingBag}>
            {pipeline.length === 0 ? (
              <EmptyState label="No orders yet — punch one on the POS" icon={ShoppingBag} />
            ) : (
              <ul className="max-h-[420px] divide-y divide-gray-100 overflow-y-auto">
                {pipeline.map((o) => {
                  const id = `${o.orderNumber}-${orderTime(o)}`;
                  const Icon = TYPE_ICON[o.orderType];
                  const summary = o.items[0]
                    ? `${o.items[0].name}${o.items.length > 1 ? ` +${o.items.length - 1} more` : ''}`
                    : 'No items';
                  const canManage = o.status !== 'CANCELLED';
                  return (
                    <li
                      key={id}
                      className={`group flex items-center justify-between gap-3 px-4 py-2.5 transition-colors duration-[3000ms] ${
                        flashIds.has(id) ? 'bg-gray-100' : 'bg-transparent'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600">
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
                            {orderLabel(o)}
                            <span className="rounded bg-gray-900 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                              #{o.tokenNumber}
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
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_BADGE[o.status] ?? 'bg-gray-100 text-gray-600'}`}>
                          {o.status}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>

        {/* Right 1/3 */}
        <div className="flex flex-col gap-4">
          <Panel title="Terminals" subtitle="Live station status" icon={Monitor} bodyClass="p-3">
            <div className="grid grid-cols-1 gap-2">
              {counters.filter((c) => c.isActive).length === 0 ? (
                <EmptyState label="No terminals registered" icon={Monitor} />
              ) : (
                counters
                  .filter((c) => c.isActive)
                  .map((c) => {
                    const status = deriveTerminalStatus(c, now);
                    const tone = status === 'In Use' ? 'green' : status === 'Online' ? 'gray' : 'red';
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setDrawerTerminal(c)}
                        className={`flex items-center justify-between gap-2 rounded-lg border-l-2 py-2 pl-3 pr-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 ${
                          status === 'Offline'
                            ? 'border-l-red-400 bg-gray-50'
                            : status === 'In Use'
                              ? 'border-l-gray-900 bg-white hover:bg-gray-50'
                              : 'border-l-gray-300 bg-white hover:bg-gray-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 text-xs font-bold text-gray-900">
                            <span className="relative flex h-2 w-2">
                              {status === 'In Use' && (
                                <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${TONE_DOT[tone]} opacity-60`} />
                              )}
                              <span className={`relative inline-flex h-2 w-2 rounded-full ${TONE_DOT[tone]}`} />
                            </span>
                            {c.name}
                          </p>
                          <p className="truncate text-[11px] text-gray-500">
                            {c.assignedCashier || 'No cashier'} · {terminalActivity(c)}
                          </p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-gray-300" />
                      </button>
                    );
                  })
              )}
            </div>
          </Panel>

          <Panel
            title="Alerts"
            subtitle="System & order events"
            icon={Bell}
            bodyClass="p-2"
            headerRight={
              notifications.some((n) => !n.read) ? (
                <span className="rounded-full bg-gray-900 px-2 py-0.5 text-[10px] font-bold text-white tabular-nums">
                  {notifications.filter((n) => !n.read).length}
                </span>
              ) : undefined
            }
          >
            {notifications.length === 0 ? (
              <EmptyState label="No notifications" icon={Bell} />
            ) : (
              <ul className="max-h-[240px] divide-y divide-gray-100 overflow-y-auto">
                {notifications.slice(0, 20).map((n) => (
                  <li key={n.id} className="flex items-start gap-2.5 px-2 py-2">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${TONE_DOT[notifTone(n)]}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs font-bold text-gray-900">{n.title}</p>
                        <span className="shrink-0 text-[10px] text-gray-400">{relativeTime(n.timestamp)}</span>
                      </div>
                      <p className="truncate text-[11px] text-gray-500">{n.message}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      {/* Bottom tier */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel
          title="Top Products"
          subtitle={selectedCat ? `Filtered: ${selectedCat}` : 'Best sellers by units'}
          icon={Package}
          bodyClass="p-4"
          headerRight={
            <RangeToggle value={breakdownRange} onChange={setBreakdownRange} />
          }
        >
          {topProducts.length === 0 ? (
            <EmptyState label="No product sales in range" icon={Package} />
          ) : (
            <ul className="flex flex-col gap-2.5">
              {topProducts.map((p) => (
                <li key={p.name} className="flex items-center gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gray-100 text-gray-400">
                    <Package className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-gray-900">{p.name}</span>
                      <span className="shrink-0 tabular-nums text-gray-500">{money(p.revenue)}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
                        <div className="h-full rounded-full bg-gray-700" style={{ width: `${(p.qty / topMaxQty) * 100}%` }} />
                      </div>
                      <span className="w-12 shrink-0 text-right text-[10px] tabular-nums text-gray-400">{p.qty} u</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Category Mix" subtitle="Revenue share — click a slice to filter" icon={Percent} bodyClass="p-4">
          {categoryData.length === 0 ? (
            <EmptyState label="No category sales in range" icon={Percent} />
          ) : (
            <div className="flex h-[240px] w-full items-center">
              <div className="relative h-full flex-1">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <PieChart>
                    <Pie
                      data={categoryData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={62}
                      outerRadius={92}
                      paddingAngle={2}
                      stroke="#fff"
                      strokeWidth={2}
                      onClick={(_, i) => {
                        const name = categoryData[i]?.name;
                        setSelectedCat((prev) => (prev === name ? null : name));
                      }}
                    >
                      {categoryData.map((entry, i) => (
                        <Cell
                          key={entry.name}
                          fill={CHART_SERIES[i % CHART_SERIES.length]}
                          opacity={selectedCat && selectedCat !== entry.name ? 0.35 : 1}
                          className="cursor-pointer outline-none"
                        />
                      ))}
                    </Pie>
                    <Tooltip content={<CategoryTooltip total={categoryTotal} />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-gray-400">Total</span>
                  <span className="text-lg font-bold tabular-nums text-gray-900">{currency(categoryTotal)}</span>
                </div>
              </div>
              <ul className="flex w-32 shrink-0 flex-col gap-1.5">
                {categoryData.slice(0, 7).map((c, i) => (
                  <li key={c.name}>
                    <button
                      type="button"
                      onClick={() => setSelectedCat((prev) => (prev === c.name ? null : c.name))}
                      className={`flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-[11px] transition-colors hover:bg-gray-50 ${
                        selectedCat && selectedCat !== c.name ? 'opacity-40' : ''
                      }`}
                    >
                      <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: CHART_SERIES[i % CHART_SERIES.length] }} />
                      <span className="truncate text-gray-700">{c.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>

      {/* Held orders quick-access strip */}
      <Panel title="Held Orders" subtitle="Parked tickets — resume to the till" icon={PauseCircle} bodyClass="p-4">
        {heldOrders.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-6 text-center">
            <CheckCircle2 className="h-5 w-5 text-emerald-500" />
            <p className="text-sm font-medium text-gray-500">All caught up — no held orders</p>
          </div>
        ) : (
          <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {heldOrders.map((h) => {
              const heldAt = (h.heldAt as number) || h.createdAt || Date.now();
              return (
                <div key={h.id} className="flex min-w-[220px] snap-start flex-col gap-2 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-900">{h.invoiceLabel}</span>
                    <span className="text-[10px] text-gray-400">{relativeTime(heldAt)}</span>
                  </div>
                  <p className="text-[11px] text-gray-500">
                    {(h.heldBy as string) || (h.waiterName as string) || 'Cashier'} · {(h.orderItems || []).length} items
                  </p>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold tabular-nums text-gray-900">{money(h.total || 0)}</span>
                    <button
                      type="button"
                      onClick={() => resumeHeld(h)}
                      className="inline-flex items-center gap-1 rounded-lg bg-gray-900 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 focus-visible:ring-offset-1"
                    >
                      Resume
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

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
          className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
            value === o.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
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

function SalesTooltip({ active, payload, label }: { active?: boolean; payload?: { payload: SalesPoint }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="min-w-[10rem] rounded-lg border border-gray-200/80 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm">
      <p className="mb-1.5 border-b border-gray-100 pb-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-900">{label}</p>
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
      <div className="flex items-center justify-between">
        <Shimmer className="h-5 w-40" />
        <Shimmer className="h-8 w-40" />
      </div>
      <div className="flex gap-3 overflow-hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <Shimmer key={i} className="h-28 flex-1" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Shimmer className="h-[324px] w-full" />
          <Shimmer className="h-[300px] w-full" />
        </div>
        <div className="flex flex-col gap-4">
          <Shimmer className="h-[220px] w-full" />
          <Shimmer className="h-[220px] w-full" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Shimmer className="h-[300px] w-full" />
        <Shimmer className="h-[300px] w-full" />
      </div>
    </div>
  );
}
