/**
 * Par-level policy math for Inventory ▸ Par Levels.
 *
 * Pure and timezone/clock-free on purpose: the screen's KPI strip, its "Band"
 * column, its filter and the CSV export all read these, so the same function is
 * the single source for "does this item need a restock". `__tests__/par-levels.check.mjs`
 * pins the boundaries as data.
 */

export type ParBand = 'No par set' | 'Below reorder' | 'Below par' | 'At par' | 'Over par';

export const PAR_BANDS: ParBand[] = [
  'Below reorder',
  'Below par',
  'At par',
  'Over par',
  'No par set',
];

/** Units needed to bring the shelf back up to its par level; 0 when already at or above it. */
export function suggestedToPar(available: number, parLevel: number): number {
  return Math.max(0, +(parLevel - available).toFixed(3));
}

/**
 * Where the item sits against its two thresholds. `available` — not raw on-hand —
 * is what the kitchen can actually draw, so held/quarantined units count as
 * needing a restock, exactly as the low-stock cycle treats them.
 */
export function parBand(available: number, parLevel: number, reorderPoint: number): ParBand {
  if (parLevel <= 0) return 'No par set';
  if (available <= reorderPoint) return 'Below reorder';
  if (available < parLevel) return 'Below par';
  if (available === parLevel) return 'At par';
  return 'Over par';
}
