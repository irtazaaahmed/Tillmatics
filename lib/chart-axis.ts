/**
 * The rupee axis ceiling for a day-per-band bar chart.
 *
 * A finalized payroll run posts as one expense line roughly 60x a normal trading day, and an
 * auto-scaled axis lets that single line own the whole window: widen the filter to 30 days and
 * every ordinary day collapses to a 3px speck under a 280K ceiling. So the ceiling is the
 * window's own typical day, and the chart pairs it with `allowDataOverflow` — which recharts
 * turns into a clipPath over the plot box (`needClip = xAxis.allowDataOverflow ||
 * yAxis.allowDataOverflow`) — so the spike paints flush to the top gridline instead of
 * shrinking everything under it. Its true figure stays in the tooltip.
 */

/** The smallest whole number >= v that the axis's five default ticks divide evenly, taken from
 *  the 1/1.2/1.5/2/2.5/3/4/5/6/8/10 ladder: 14,233 -> 16,000 (0 / 4K / 8K / 12K / 16K),
 *  7,400 -> 8,000, 620 -> 800. */
export const niceCeil = (v: number): number => {
  const q = v / 4;
  const mag = 10 ** Math.floor(Math.log10(q));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * mag).find((n) => n >= q) ?? 10 * mag;
  return Math.round(4 * step);
};

/** A day as the Overview card draws it. `expenses` is optional because Sales Performance plots
 *  one series: absent costs simply contribute no value to the percentile. */
export type AxisDay = { revenue: number; expenses?: number };

/**
 * `[0, ceiling]` for one window of daily rows. A window with no outsized day returns its honest
 * max, so this is a no-op on an even run — and `[0, 'auto']`, recharts' own default, when the
 * window holds no money at all. The cap engages only once the tallest day exceeds 1.5x the 90th
 * percentile of the window's non-zero values, and when the card also plots costs it never sits
 * below the tallest Sales day, so takings always fit inside the plot.
 */
export const rupeeAxisDomain = (days: AxisDay[]): [number, number | 'auto'] => {
  const vals = days
    .flatMap((d) => [d.revenue, d.expenses ?? 0])
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  if (!vals.length) return [0, 'auto'];

  const max = vals[vals.length - 1];
  const p90 = vals[Math.min(vals.length - 1, Math.ceil(vals.length * 0.9) - 1)];
  if (max <= p90 * 1.5) return [0, niceCeil(max)];

  /** The Sales floor exists so the money-IN bars always fit while an outsized COST day gets
   *  clipped. On a one-series card there is no other series to protect — the tallest day IS the
   *  max — so holding the floor there would make the cap unreachable and the window would go
   *  back to being owned by its single biggest spike. */
  const costs = days.some((d) => (d.expenses ?? 0) > 0);
  if (!costs) return [0, niceCeil(p90)];

  const salesMax = days.reduce((m, d) => Math.max(m, d.revenue), 0);
  return [0, niceCeil(Math.max(p90, salesMax))];
};
