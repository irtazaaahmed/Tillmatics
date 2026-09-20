// Shared dashboard filter types + data, single-sourced so the admin header
// and the Overview / Analytics dashboards stay in sync.
//
// The date-filter options are generated from the same progressive, system-age
// logic used by the reports filter, so every day filter in the app behaves the
// same: options grow as the system ages (Today → Yesterday → a live rolling
// "Last N Days" that locks at each checkpoint 7/30/60/90), and no filters are
// shown for days that don't have data yet.
import { generateDateFilters } from '@/components/reports/report-ui';

export type RangeId = string;

const DATE_FILTERS = generateDateFilters();

export const RANGES: { id: RangeId; label: string }[] = DATE_FILTERS.map((o) => ({
  id: o.id,
  label: o.label,
}));

// Range multiplier used by the dashboards for period scaling, relative to the
// 7-day base dataset (a single day = 1/7, a locked bucket = its span / 7).
export const RANGE_FACTOR: Record<RangeId, number> = Object.fromEntries(
  DATE_FILTERS.map((o) => [o.id, o.days / 7]),
);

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
