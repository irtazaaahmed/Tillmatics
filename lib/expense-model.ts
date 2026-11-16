/**
 * The Expenses money model — pure arithmetic, no store reads.
 *
 * Everything the three sub-tabs print folds through these functions, so the KPI cards,
 * the charts and the tables can never disagree about the same rupee. The order-side
 * fields (`gross`, `discounts`, `tax`, the tenders) are stamped by the screen, which is
 * where the POS accessors live; everything cost-side is stamped here by `applyLine`.
 *
 * The rule the whole module is built around: a purchase is never an expense. The same
 * goods are charged as COGS on the day they are consumed, and `inProfit` is the flag that
 * keeps the two from both reaching profit.
 *
 * Covered by __tests__/expenses-3tab.check.mjs.
 */

export type Source = 'Inventory' | 'Wastage' | 'Payroll' | 'Expenses' | 'Cashier' | 'Procurement';

export interface MoneyLine {
  id: string;
  date: string;
  description: string;
  category: string;
  source: Source;
  amount: number;
  /** Paid / Unpaid / Cash out are cash facts; Consumed and Adjusted are not cash events at all. */
  settle: 'Paid' | 'Unpaid' | 'Consumed' | 'Adjusted' | 'Cash out';
  /** Counted in profit. Purchases and supplier payments are not. */
  inProfit: boolean;
  /** A manual line tendered cash — the only cost that physically leaves the till drawer. */
  tillCash: boolean;
  ref: string;
}

export interface DayRow {
  day: string;
  gross: number;
  discounts: number;
  refunds: number;
  netSales: number;
  cogs: number;
  loss: number;
  grossProfit: number;
  payroll: number;
  other: number;
  tax: number;
  totalOpex: number;
  netOperating: number;
  net: number;
  cash: number;
  card: number;
  online: number;
  onAccount: number;
  tickets: number;
}

/** The three sub-tabs. The sidebar addresses them as `exp-` + this key. */
export type TabKey = 'overview' | 'ledger' | 'audit';

export const TAB_KEYS: TabKey[] = ['overview', 'ledger', 'audit'];

export const isTabKey = (v: string): v is TabKey => (TAB_KEYS as string[]).includes(v);

/**
 * The caption rendered under the tab bar for the active tab. Every tab key must have one —
 * a missing caption used to render nothing at all, which is why `BLURB` is also the lookup
 * the screen validates against.
 */
export const BLURB: Record<TabKey, string> = {
  overview: 'Revenue, cost and profit for the chosen period — measured against the stretch before it',
  ledger: 'Every cost the system can trace, with the module it came from, and where the cash stands',
  audit: 'Net sales − COGS − loss − payroll − other − tax, day by day, plus who changed what',
};

export type Period = 'daily' | 'weekly' | 'monthly' | 'yearly';

export const PERIODS: { value: Period; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
];

/** One fixed px colgroup per table, shared by head and body so the two never drift. */
export const TABLE_COLS: Record<'summary' | 'daily' | 'ledger' | 'activity', number[]> = {
  summary: [240, 200, 200],
  daily: [150, 120, 110, 100, 130, 110, 100, 120, 100, 120],
  ledger: [110, 260, 150, 130, 120, 110, 150, 90],
  activity: [200, 320, 120, 160, 150],
};

export const tableMinWidth = (k: keyof typeof TABLE_COLS) => TABLE_COLS[k].reduce((a, b) => a + b, 0);

export const SOURCES: Source[] = ['Inventory', 'Wastage', 'Payroll', 'Expenses', 'Cashier', 'Procurement'];
export const SETTLEMENTS: MoneyLine['settle'][] = ['Paid', 'Unpaid', 'Consumed', 'Adjusted', 'Cash out'];
export const CONSUMPTION = new Set(['RECIPE_CONSUMPTION', 'SALE_CONSUMPTION']);
export const LOSS = new Set(['WASTAGE', 'STOCK_ADJUSTMENT_OUT', 'STOCK_COUNT_VARIANCE']);
export const PURCHASES = 'Purchases (asset movement)';
export const COGS = 'Cost of goods sold';
export const INVENTORY_LOSS = 'Inventory loss';

export const round = (n: number) => +n.toFixed(2);
const pad = (n: number) => String(n).padStart(2, '0');
export const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dayShort = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

export const monthBounds = (d: Date) => ({
  from: isoOf(new Date(d.getFullYear(), d.getMonth(), 1)),
  to: isoOf(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
});

/**
 * Inclusive `YYYY-MM-DD` keys between two dates. Stepped by calendar day, never by
 * 86,400,000 ms: on a DST fallback day that step lands on 23:00 and repeats the day it
 * came from, which silently drops the window's last day — and the last day is today.
 */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime()) || end < cur) return out;
  while (cur <= end) {
    out.push(isoOf(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

/** The immediately preceding stretch of the same length — the comparison every trend reads. */
export function prevStretch(days: string[]): string[] {
  if (!days.length) return [];
  const back = new Date(`${days[0]}T00:00:00`);
  back.setDate(back.getDate() - days.length);
  const front = new Date(`${days[0]}T00:00:00`);
  front.setDate(front.getDate() - 1);
  return daysBetween(isoOf(back), isoOf(front));
}

export const blankDay = (day: string): DayRow => ({
  day,
  gross: 0,
  discounts: 0,
  refunds: 0,
  netSales: 0,
  cogs: 0,
  loss: 0,
  grossProfit: 0,
  payroll: 0,
  other: 0,
  tax: 0,
  totalOpex: 0,
  netOperating: 0,
  net: 0,
  cash: 0,
  card: 0,
  online: 0,
  onAccount: 0,
  tickets: 0,
});

/** Fold raw sums into the formulas, in place. */
export function closeDay(r: DayRow): DayRow {
  r.netSales = round(r.gross - r.discounts - r.refunds);
  r.grossProfit = round(r.netSales - r.cogs - r.loss);
  r.totalOpex = round(r.payroll + r.other);
  r.netOperating = round(r.grossProfit - r.totalOpex);
  r.net = round(r.netOperating - r.tax);
  return r;
}

/**
 * Stamp one cost line onto its day. Only `inProfit` lines reach the P&L, and the
 * category/source tests below are the whole mapping — the Daily P&L ladder, the KPI
 * cards and the distribution donut all read the fields this writes.
 */
export function applyLine(row: DayRow, l: MoneyLine): DayRow {
  if (!l.inProfit) return row;
  if (l.category === COGS) row.cogs = round(row.cogs + l.amount);
  else if (l.category === INVENTORY_LOSS) row.loss = round(row.loss + l.amount);
  else if (l.source === 'Payroll') row.payroll = round(row.payroll + l.amount);
  else if (l.source === 'Expenses') row.other = round(row.other + l.amount);
  return row;
}

/** An empty row per day, oldest first. */
export function emptyDays(dayList: string[]): Map<string, DayRow> {
  const map = new Map<string, DayRow>();
  for (const d of dayList) map.set(d, blankDay(d));
  return map;
}

/** Fold a list of day rows back into one window row. */
export function sumRows(rows: DayRow[]): DayRow {
  return closeDay(
    rows.reduce((acc, r) => {
      acc.gross = round(acc.gross + r.gross);
      acc.discounts = round(acc.discounts + r.discounts);
      acc.refunds = round(acc.refunds + r.refunds);
      acc.cogs = round(acc.cogs + r.cogs);
      acc.loss = round(acc.loss + r.loss);
      acc.payroll = round(acc.payroll + r.payroll);
      acc.other = round(acc.other + r.other);
      acc.tax = round(acc.tax + r.tax);
      acc.cash = round(acc.cash + r.cash);
      acc.card = round(acc.card + r.card);
      acc.online = round(acc.online + r.online);
      acc.onAccount = round(acc.onAccount + r.onAccount);
      acc.tickets += r.tickets;
      return acc;
    }, blankDay('')),
  );
}

/* --------------------------------- periods -------------------------------- */

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Monday of the week holding `iso`, so weekly buckets sort chronologically. */
export function weekStart(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return isoOf(d);
}

export function bucketKey(iso: string, period: Period): string {
  if (period === 'daily') return iso;
  if (period === 'weekly') return weekStart(iso);
  if (period === 'monthly') return iso.slice(0, 7);
  return iso.slice(0, 4);
}

export function bucketLabel(key: string, period: Period): string {
  if (period === 'yearly') return key;
  if (period === 'monthly') return `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  return dayShort(key);
}

/** Re-fold daily rows into the chosen period, oldest first. */
export function bucketRows(rows: DayRow[], period: Period): DayRow[] {
  const groups = new Map<string, DayRow[]>();
  for (const r of rows) {
    const key = bucketKey(r.day, period);
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  return [...groups.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([key, list]) => ({ ...sumRows(list), day: key }));
}

/**
 * The window a period covers: daily and weekly read the month in progress up to today,
 * monthly reaches back twelve months, yearly five. Empty buckets stay on the axis at zero
 * rather than being collapsed away, so a quiet month is visible as a quiet month.
 */
export function periodSpan(period: Period, monthFrom: string, today: string): { from: string; to: string } {
  if (period === 'daily' || period === 'weekly') return { from: monthFrom, to: today };
  const end = new Date(`${today}T00:00:00`);
  if (period === 'monthly') return { from: isoOf(new Date(end.getFullYear(), end.getMonth() - 11, 1)), to: today };
  end.setFullYear(end.getFullYear() - 5);
  return { from: isoOf(end), to: today };
}

/* ------------------------------ distribution ------------------------------ */

export const DONUT_BUCKETS = ['Inventory expenses', 'Payroll', 'Utilities', 'Rent', 'Maintenance', 'Operational expenses', 'Other expenses'];

/** A grayscale ladder, so the donut stays readable on both the white and the dark panel. */
export const DONUT_INK = {
  light: ['#000000', '#3f3f3f', '#6f6f6f', '#9a9a9a', '#c4c4c4', '#1f1f1f', '#7f7f7f'],
  dark: ['#ffffff', '#d4d4d4', '#a3a3a3', '#737373', '#525252', '#e5e5e5', '#8f8f8f'],
};

const UTILITIES = new Set(['Electricity Bills', 'Gas Bills', 'Water Bills', 'Internet Bills']);

/**
 * Sort the real expense categories into the seven buckets the report asks for. `inProfit`
 * is the guard that keeps goods bought out of a chart that already shows them as consumed,
 * and tax is deliberately absent — it is not a category.
 */
export function donutRows(lines: MoneyLine[], inRange: Set<string>): { name: string; value: number }[] {
  const acc: Record<string, number> = Object.fromEntries(DONUT_BUCKETS.map((b) => [b, 0]));
  for (const l of lines) {
    if (!l.inProfit || !inRange.has(l.date)) continue;
    if (l.category === COGS || l.category === INVENTORY_LOSS) acc['Inventory expenses'] += l.amount;
    else if (l.source === 'Payroll') acc.Payroll += l.amount;
    else if (l.category === 'Rent') acc.Rent += l.amount;
    else if (l.category === 'Maintenance and Repairs') acc.Maintenance += l.amount;
    else if (UTILITIES.has(l.category)) acc.Utilities += l.amount;
    else if (l.source === 'Expenses') acc['Operational expenses'] += l.amount;
    else acc['Other expenses'] += l.amount;
  }
  return DONUT_BUCKETS.map((b) => ({ name: b, value: round(acc[b]) })).filter((r) => r.value > 0);
}

/* --------------------------------- helpers -------------------------------- */

/** Σ the lines a predicate keeps inside a day set — the till and payable figures. */
export function sumLines(lines: MoneyLine[], inRange: Set<string>, keep: (l: MoneyLine) => boolean): number {
  return round(lines.filter((l) => inRange.has(l.date) && keep(l)).reduce((s, l) => s + l.amount, 0));
}

/** Signed percent change, or an empty string when there is nothing to compare against. */
export function pctChange(now: number, before: number): string {
  if (!before) return '';
  const v = ((now - before) / Math.abs(before)) * 100;
  return `${v >= 0 ? '+' : ''}${v.toFixed(0)}%`;
}

/** The P&L ladder the Audit tab prints: six subtractions, then the net. */
export function profitLadder(r: DayRow): { label: string; sign: '+' | '−' | '='; value: number }[] {
  return [
    { label: 'Net sales', sign: '+', value: r.netSales },
    { label: 'COGS', sign: '−', value: r.cogs },
    { label: 'Inventory loss', sign: '−', value: r.loss },
    { label: 'Payroll', sign: '−', value: r.payroll },
    { label: 'Other expenses', sign: '−', value: r.other },
    { label: 'Tax', sign: '−', value: r.tax },
  ];
}

export const marginOf = (r: DayRow) => (r.netSales ? (r.net / r.netSales) * 100 : 0);
