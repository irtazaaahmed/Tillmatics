// Pure, real-time analytics derived entirely from completed POS orders.
//
// Every number the Overview and Analytics dashboards render is computed here
// from the shared order feed (lib/pos-store) — there is no seeded or dummy
// data. Both dashboards call these helpers with the current range so they stay
// perfectly in sync with the cashier.

import { businessDateOf, type PosOrder } from '@/lib/pos-store';
import { RANGE_OPTIONS, getDashboardWindow, type RangeId } from '@/lib/dashboard-filters';

/* --------------------------------- Helpers -------------------------------- */

const orderTime = (o: PosOrder): number =>
  typeof o.createdAt === 'number' && o.createdAt > 0
    ? o.createdAt
    : Date.parse(o.timestamp) || 0;

export function ordersInRange(orders: PosOrder[], range: RangeId): PosOrder[] {
  // Dashboards cover a true N days ending today (see getDashboardWindow), not
  // the ladder's non-overlapping period bucket.
  const { start, end } = getDashboardWindow(range);
  return orders.filter((o) => {
    const t = orderTime(o);
    return t >= start && t <= end;
  });
}

/** The equivalent window immediately before the selected one, for deltas. */
function previousRangeOrders(orders: PosOrder[], range: RangeId): PosOrder[] {
  const { start, end } = getDashboardWindow(range);
  const span = end - start;
  const prevEnd = start - 1;
  const prevStart = prevEnd - span;
  return orders.filter((o) => {
    const t = orderTime(o);
    return t >= prevStart && t <= prevEnd;
  });
}

export type Delta = { label: string; positive: boolean };

function delta(current: number, previous: number): Delta {
  // No orders in the equivalent window before this one means there is no
  // baseline to compare against, so the tile claims no change at all rather
  // than a "0%" that would read as a measured flat period.
  if (!previous) return { label: '', positive: current >= 0 };
  const pct = ((current - previous) / previous) * 100;
  const rounded = Math.abs(pct) < 0.05 ? 0 : pct;
  return {
    label: `${Math.abs(rounded).toFixed(1)}%`,
    positive: rounded >= 0,
  };
}

const paidTotal = (o: PosOrder) => (o.cash || 0) + (o.online || 0) + (o.card || 0);
const itemCount = (o: PosOrder) =>
  o.items.reduce((s, it) => s + (it.quantity || 0), 0);

/* -------------------------- Time-bucket utilities ------------------------- */

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function hourLabel(h: number): string {
  const period = h < 12 ? 'AM' : 'PM';
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr} ${period}`;
}

/** The business day (3 AM cut-off) an order rolls up to, as `YYYY-MM-DD`. */
const bizKey = (o: PosOrder): string => businessDateOf(orderTime(o));

/**
 * A `YYYY-MM-DD` business-date string → a local Date at NOON. Noon (not
 * midnight) so that `businessDateOf` on this date returns the same key rather
 * than rolling back before the 3 AM cut-off.
 */
function dateFromBizKey(key: string): Date {
  const [y, m, d] = key.split('-').map((n) => parseInt(n, 10));
  return new Date(y, m - 1, d, 12);
}

/**
 * Distinct BUSINESS days covered by a set of orders, oldest first. Grouping on
 * the business date (not the calendar date) keeps a shift that runs past
 * midnight — e.g. 4 PM → 3 AM — as a single day instead of splitting its
 * takings across two buckets.
 */
type DayBucket = { key: string; label: string; date: Date };

const bucketOf = (key: string): DayBucket => {
  const date = dateFromBizKey(key);
  return { key, label: `${WEEKDAY[date.getDay()]} ${date.getDate()}`, date };
};

function dayBuckets(orders: PosOrder[]): DayBucket[] {
  const keys = new Set<string>();
  for (const o of orders) keys.add(bizKey(o));
  return [...keys].sort().map(bucketOf);
}

/**
 * The buckets a chart draws. For a range option every calendar day of the
 * dashboard window appears — a day with no orders is a zero bar/point, not a
 * missing day, so "Last 7 Days" always shows 7 days. Order days just outside
 * the calendar edges (an after-midnight ticket on the first day rolls onto
 * the previous business day) are kept via `dayBuckets`. Single-day options
 * keep the order-days only, so Today still draws hourly.
 */
function chartBuckets(range: RangeId, orders: PosOrder[]): DayBucket[] {
  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const fromOrders = dayBuckets(orders);
  if (!opt || opt.type !== 'range') return fromOrders;

  const { start, end } = getDashboardWindow(range);
  const byKey = new Map(fromOrders.map((b) => [b.key, b]));
  const lastDay = new Date(end);
  lastDay.setHours(0, 0, 0, 0);
  for (let cur = new Date(start); cur.getTime() <= lastDay.getTime(); cur.setDate(cur.getDate() + 1)) {
    const key = businessDateOf(new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), 12).getTime());
    if (!byKey.has(key)) byKey.set(key, bucketOf(key));
  }
  return [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Whether an order belongs to a given business-day bucket. */
const sameDay = (o: PosOrder, d: Date): boolean =>
  bizKey(o) === businessDateOf(d.getTime());

/* -------------------------------- Overview -------------------------------- */

export interface OverviewData {
  empty: boolean;
  kpis: {
    revenue: number;
    orders: number;
    aov: number;
    itemsSold: number;
    deltas: { revenue: Delta; orders: Delta; aov: Delta; items: Delta };
  };
  revenueTrend: { day: string; revenue: number; orders: number }[];
  peakHours: { hour: string; orders: number; revenue: number }[];
  categorySales: { name: string; value: number }[];
  paymentMethods: { method: string; amount: number; share: number }[];
  topItems: { name: string; qty: number; revenue: number }[];
  recentOrders: {
    id: string;
    type: string;
    items: number;
    total: number;
    status: PosOrder['status'];
    time: string;
    createdAt: number;
  }[];
}

const TYPE_LABEL: Record<PosOrder['orderType'], string> = {
  'dine-in': 'Dine-in',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

export function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'Just now';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function computeOverview(all: PosOrder[], range: RangeId): OverviewData {
  const orders = ordersInRange(all, range);
  const prev = previousRangeOrders(all, range);

  const revenue = orders.reduce((s, o) => s + (o.total || 0), 0);
  const count = orders.length;
  const aov = count ? revenue / count : 0;
  const itemsSold = orders.reduce((s, o) => s + itemCount(o), 0);

  const prevRevenue = prev.reduce((s, o) => s + (o.total || 0), 0);
  const prevCount = prev.length;
  const prevAov = prevCount ? prevRevenue / prevCount : 0;
  const prevItems = prev.reduce((s, o) => s + itemCount(o), 0);

  // Revenue trend — hourly for a single day, daily across multiple days.
  const days = chartBuckets(range, orders);
  let revenueTrend: OverviewData['revenueTrend'];
  if (days.length <= 1) {
    const byHour = new Map<number, { revenue: number; orders: number }>();
    for (const o of orders) {
      const h = new Date(orderTime(o)).getHours();
      const cur = byHour.get(h) ?? { revenue: 0, orders: 0 };
      cur.revenue += o.total || 0;
      cur.orders += 1;
      byHour.set(h, cur);
    }
    revenueTrend = [...byHour.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([h, v]) => ({ day: hourLabel(h), revenue: v.revenue, orders: v.orders }));
  } else {
    revenueTrend = days.map((b) => {
      const dayOrders = orders.filter((o) => sameDay(o, b.date));
      return {
        day: b.label,
        revenue: dayOrders.reduce((s, o) => s + (o.total || 0), 0),
        orders: dayOrders.length,
      };
    });
  }

  // Peak hours — order volume + revenue by hour of day.
  const byHour = new Map<number, { orders: number; revenue: number }>();
  for (const o of orders) {
    const h = new Date(orderTime(o)).getHours();
    const cur = byHour.get(h) ?? { orders: 0, revenue: 0 };
    cur.orders += 1;
    cur.revenue += o.total || 0;
    byHour.set(h, cur);
  }
  const peakHours = [...byHour.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([h, v]) => ({ hour: hourLabel(h), orders: v.orders, revenue: v.revenue }));

  // Category sales — revenue grouped by item category.
  const byCategory = new Map<string, number>();
  for (const o of orders) {
    for (const it of o.items) {
      const name = titleCase(it.category || 'Uncategorized');
      byCategory.set(name, (byCategory.get(name) ?? 0) + (it.total || 0));
    }
  }
  const categorySales = [...byCategory.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);

  // Payment methods — real money collected by channel.
  const cash = orders.reduce((s, o) => s + (o.cash || 0), 0);
  const card = orders.reduce((s, o) => s + (o.card || 0), 0);
  const online = orders.reduce((s, o) => s + (o.online || 0), 0);
  const credit = orders.reduce((s, o) => s + (o.credit || 0), 0);
  const payTotal = cash + card + online + credit;
  const paymentMethods = [
    { method: 'Cash', amount: cash },
    { method: 'Card', amount: card },
    { method: 'Online', amount: online },
    { method: 'Credit (Udhaar)', amount: credit },
  ].map((p) => ({
    ...p,
    share: payTotal ? Math.round((p.amount / payTotal) * 100) : 0,
  }));

  // Top items — units sold and revenue per menu item.
  const byItem = new Map<string, { qty: number; revenue: number }>();
  for (const o of orders) {
    for (const it of o.items) {
      const cur = byItem.get(it.name) ?? { qty: 0, revenue: 0 };
      cur.qty += it.quantity || 0;
      cur.revenue += it.total || 0;
      byItem.set(it.name, cur);
    }
  }
  const topItems = [...byItem.entries()]
    .map(([name, v]) => ({ name, qty: v.qty, revenue: v.revenue }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 6);

  // Recent orders — newest first.
  const recentOrders = [...orders]
    .sort((a, b) => orderTime(b) - orderTime(a))
    .slice(0, 6)
    .map((o) => ({
      id: `ORD-${String(o.orderNumber).padStart(5, '0')}`,
      type: TYPE_LABEL[o.orderType],
      items: itemCount(o),
      total: o.total || 0,
      status: o.status,
      time: relativeTime(orderTime(o)),
      createdAt: orderTime(o),
    }));

  return {
    empty: count === 0,
    kpis: {
      revenue,
      orders: count,
      aov,
      itemsSold,
      deltas: {
        revenue: delta(revenue, prevRevenue),
        orders: delta(count, prevCount),
        aov: delta(aov, prevAov),
        items: delta(itemsSold, prevItems),
      },
    },
    revenueTrend,
    peakHours,
    categorySales,
    paymentMethods,
    topItems,
    recentOrders,
  };
}

/* -------------------------------- Analytics ------------------------------- */

export interface AnalyticsData {
  empty: boolean;
  kpis: {
    aov: { value: number; delta: Delta };
    discountRate: { value: number; delta: Delta };
    creditRate: { value: number; delta: Delta };
    paidRate: { value: number; delta: Delta };
  };
  channelMix: { day: string; dineIn: number; takeaway: number; delivery: number }[];
  orderVolume: { day: string; orders: number }[];
  orderTypeShare: { name: string; value: number }[];
  grossVsNet: { day: string; gross: number; net: number }[];
  marginTrend: { day: string; margin: number }[];
  leakage: { day: string; discounts: number; credit: number }[];
  statusBreakdown: { name: string; value: number }[];
  paymentMethods: { method: string; amount: number; share: number }[];
}

function rateOf(part: number, whole: number): number {
  return whole ? Math.round((part / whole) * 1000) / 10 : 0;
}

export function computeAnalytics(all: PosOrder[], range: RangeId): AnalyticsData {
  // Cancelled orders are audit records only — they never count toward sales,
  // volume or any analytics metric.
  const live = all.filter((o) => o.status !== 'CANCELLED');
  const orders = ordersInRange(live, range);
  const prev = previousRangeOrders(live, range);

  const gross = orders.reduce((s, o) => s + (o.subtotal || o.total || 0), 0);
  const net = orders.reduce((s, o) => s + (o.total || 0), 0);
  const discountTotal = orders.reduce((s, o) => s + (o.discount?.amount || 0), 0);
  const creditTotal = orders.reduce((s, o) => s + (o.credit || 0), 0);
  const paidOrders = orders.filter((o) => o.status === 'PAID').length;
  const revenue = net;
  const count = orders.length;

  const prevGross = prev.reduce((s, o) => s + (o.subtotal || o.total || 0), 0);
  const prevNet = prev.reduce((s, o) => s + (o.total || 0), 0);
  const prevDiscount = prev.reduce((s, o) => s + (o.discount?.amount || 0), 0);
  const prevCredit = prev.reduce((s, o) => s + (o.credit || 0), 0);
  const prevPaid = prev.filter((o) => o.status === 'PAID').length;
  const prevCount = prev.length;

  const aov = count ? revenue / count : 0;
  const prevAov = prevCount ? prevNet / prevCount : 0;
  const discountRate = rateOf(discountTotal, gross);
  const prevDiscountRate = rateOf(prevDiscount, prevGross);
  const creditRate = rateOf(creditTotal, revenue);
  const prevCreditRate = rateOf(prevCredit, prevNet);
  const paidRate = rateOf(paidOrders, count);
  const prevPaidRate = rateOf(prevPaid, prevCount);

  const days = chartBuckets(range, orders);
  const buckets = days.length ? days : [];

  const channelMix = buckets.map((b) => {
    const dayOrders = orders.filter((o) => sameDay(o, b.date));
    return {
      day: b.label,
      dineIn: dayOrders.filter((o) => o.orderType === 'dine-in').length,
      takeaway: dayOrders.filter((o) => o.orderType === 'takeaway').length,
      delivery: dayOrders.filter((o) => o.orderType === 'delivery').length,
    };
  });

  const orderVolume = buckets.map((b) => ({
    day: b.label,
    orders: orders.filter((o) => sameDay(o, b.date)).length,
  }));

  const orderTypeShare = (['dine-in', 'takeaway', 'delivery'] as const)
    .map((t) => ({
      name: TYPE_LABEL[t],
      value: orders.filter((o) => o.orderType === t).length,
    }))
    .filter((s) => s.value > 0);

  const grossVsNet = buckets.map((b) => {
    const dayOrders = orders.filter((o) => sameDay(o, b.date));
    return {
      day: b.label,
      gross: dayOrders.reduce((s, o) => s + (o.subtotal || o.total || 0), 0),
      net: dayOrders.reduce((s, o) => s + (o.total || 0), 0),
    };
  });

  const marginTrend = grossVsNet.map((d) => ({
    day: d.day,
    margin: d.gross ? Math.round((d.net / d.gross) * 1000) / 10 : 0,
  }));

  const leakage = buckets.map((b) => {
    const dayOrders = orders.filter((o) => sameDay(o, b.date));
    return {
      day: b.label,
      discounts: dayOrders.reduce((s, o) => s + (o.discount?.amount || 0), 0),
      credit: dayOrders.reduce((s, o) => s + (o.credit || 0), 0),
    };
  });

  const statusBreakdown = (['PAID', 'PARTIAL', 'UNPAID'] as const)
    .map((st) => ({
      name: st.charAt(0) + st.slice(1).toLowerCase(),
      value: orders.filter((o) => o.status === st).length,
    }))
    .filter((s) => s.value > 0);

  const cash = orders.reduce((s, o) => s + (o.cash || 0), 0);
  const card = orders.reduce((s, o) => s + (o.card || 0), 0);
  const online = orders.reduce((s, o) => s + (o.online || 0), 0);
  const credit = creditTotal;
  const payTotal = cash + card + online + credit;
  const paymentMethods = [
    { method: 'Cash', amount: cash },
    { method: 'Card', amount: card },
    { method: 'Online', amount: online },
    { method: 'Credit (Udhaar)', amount: credit },
  ].map((p) => ({ ...p, share: payTotal ? Math.round((p.amount / payTotal) * 100) : 0 }));

  return {
    empty: count === 0,
    kpis: {
      aov: { value: aov, delta: delta(aov, prevAov) },
      // Lower discount / credit rates are "good" → invert positivity.
      discountRate: {
        value: discountRate,
        delta: invert(delta(discountRate, prevDiscountRate)),
      },
      creditRate: {
        value: creditRate,
        delta: invert(delta(creditRate, prevCreditRate)),
      },
      paidRate: { value: paidRate, delta: delta(paidRate, prevPaidRate) },
    },
    channelMix,
    orderVolume,
    orderTypeShare,
    grossVsNet,
    marginTrend,
    leakage,
    statusBreakdown,
    paymentMethods,
  };
}

const invert = (d: Delta): Delta => ({ label: d.label, positive: !d.positive });

function titleCase(s: string): string {
  return s.replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
}
