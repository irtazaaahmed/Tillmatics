// Shared dashboard filter types + data, single-sourced so the admin header
// and the Overview / Analytics dashboards stay in sync.
//
// The date-filter options are generated from the same progressive, system-age
// logic used by the reports filter, so every day filter in the app behaves the
// same: options grow as the system ages (Today → Yesterday → a live rolling
// "Last N Days" that locks at each checkpoint 7/30/60/90), and no filters are
// shown for days that don't have data yet.
import { CHECKPOINTS, generateDateFilters } from '@/lib/date-filters';
import { getOldestOrderAge } from '@/lib/pos-store';

export type RangeId = string;

const DATE_FILTERS = generateDateFilters(CHECKPOINTS, getOldestOrderAge());

export const RANGES: { id: RangeId; label: string }[] = DATE_FILTERS.map((o) => ({
  id: o.id,
  label: o.label,
}));

// The raw filter options, exposed so consumers can resolve a range's day
// window (start/end offsets) for filtering real, timestamped order data.
export const RANGE_OPTIONS = DATE_FILTERS;

/**
 * Resolve a range id to an absolute epoch-ms window `[start, end]`, using the
 * same day offsets that power the header filter. `start` is the beginning of
 * the oldest day in the window and `end` is the end of the most recent day, so
 * a completed order is "in range" when `start <= order.createdAt <= end`.
 */
export function getRangeWindow(
  id: RangeId,
  now: Date = new Date(),
): { start: number; end: number } {
  const opt = DATE_FILTERS.find((o) => o.id === id) ?? DATE_FILTERS[0];

  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - opt.startOffset);

  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  end.setDate(end.getDate() - opt.endOffset);

  return { start: start.getTime(), end: end.getTime() };
}

/**
 * The window a LIST screen filters by. Same start day as `getRangeWindow`, but a
 * `range` option runs through today instead of stopping at its bucket's far edge:
 * the ladder's buckets are deliberately non-overlapping (`Last 7 Days` covers
 * days 7..3 ago, because days 0..2 are already `Today` / `Yesterday` / the rolling
 * bucket), which is right for comparing periods and wrong for a record list — it
 * would hide today's rows the moment a wider option is picked. Single-day options
 * keep their exact day, so `Yesterday` means yesterday alone.
 */
export function getCumulativeWindow(
  id: RangeId,
  now: Date = new Date(),
): { start: number; end: number } {
  const opt = DATE_FILTERS.find((o) => o.id === id) ?? DATE_FILTERS[0];
  if (opt.type === 'single') return getRangeWindow(opt.id, now);

  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - opt.startOffset);
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  return { start: start.getTime(), end: end.getTime() };
}

/**
 * The window a DASHBOARD chart covers: a range option means exactly its named
 * number of days ending today (`Last 7 Days` = today + the 6 days before it),
 * so the label on the picker is the number of bars on the chart. This is the
 * true-N adjustment the Overview and Revenue/Taxes screens already apply
 * inline (`startOffset - 1` … today); Analytics goes through it too instead
 * of the non-overlapping period bucket `getRangeWindow` returns. Single-day
 * options keep their exact day.
 */
export function getDashboardWindow(
  id: RangeId,
  now: Date = new Date(),
): { start: number; end: number } {
  const opt = DATE_FILTERS.find((o) => o.id === id) ?? DATE_FILTERS[0];
  if (opt.type === 'single') return getRangeWindow(id, now);

  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (opt.startOffset - 1));
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  return { start: start.getTime(), end: end.getTime() };
}

/** True when `id` is the deepest bucket the ladder offers. The ladder's depth is
 *  derived from the age of the POS ORDERS (getOldestOrderAge), but a list screen
 *  may hold records older than any order — purchase orders, credit transactions,
 *  audit entries. On the widest option a list therefore stops bounding, because
 *  an empty table of rows that still exist reads as lost data, not as a period. */
export function isDeepestRangeId(id: RangeId): boolean {
  return DATE_FILTERS.length === 0 || id === DATE_FILTERS[DATE_FILTERS.length - 1].id;
}

/** The epoch window a list screen applies, or `null` when it must not bound. */
export function getListWindow(id: RangeId | undefined, now?: Date): { start: number; end: number } | null {
  if (!id || isDeepestRangeId(id)) return null;
  return getCumulativeWindow(id, now);
}

/** `2026-10-28` — the local day key of an instant, or null when unparseable. */
const dayKey = (value: number | string): string | null => {
  // A bare `YYYY-MM-DD` is already a day key, so it is compared verbatim. Running
  // it through Date instead reads it as UTC midnight, which lands on the PREVIOUS
  // local day west of Greenwich and silently drops a same-day row — and every
  // date-string store here (reservations, credit ledger, wastage, seeded purchase
  // orders) already compares the raw key.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value.trim();
  const d = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** The list window expressed as inclusive `YYYY-MM-DD` day keys, for stores that
 *  date their records with a string instead of an epoch. */
export function getListDayWindow(
  id: RangeId | undefined,
  now?: Date,
): { from: string; to: string } | null {
  const w = getListWindow(id, now);
  if (!w) return null;
  return { from: dayKey(w.start) ?? '', to: dayKey(w.end) ?? '' };
}

/**
 * Day-granular `getListWindow` for a `YYYY-MM-DD` / ISO date string. Both ends
 * inclusive. A record with no parsable date is kept: a day filter may hide stale
 * rows, never undated ones.
 */
export function isDayInListWindow(
  dateValue: string | number | undefined | null,
  id: RangeId | undefined,
  now?: Date,
): boolean {
  const w = getListDayWindow(id, now);
  if (!w) return true;
  if (!dateValue) return true;
  const day = dayKey(dateValue);
  if (!day) return true;
  return day >= w.from && day <= w.to;
}

/** Floor-only variant — everything from the window's first day UP, future included.
 *  Reservations need this: a booking for next week is the most useful row on that
 *  screen, and a backward-looking window would hide it. */
export function isDayOnOrAfterListStart(
  dateValue: string | undefined | null,
  id: RangeId | undefined,
  now?: Date,
): boolean {
  const w = getListDayWindow(id, now);
  if (!w) return true;
  if (!dateValue) return true;
  const day = dayKey(dateValue);
  if (!day) return true;
  return day >= w.from;
}
