/**
 * Shelf-life banding for stock lots, shared by the Batches screen and its KPIs.
 *
 * Day maths is done against local midnights rather than a fixed 86,400,000 ms
 * step, so a DST change inside the horizon shifts both ends equally and the day
 * count stays exact.
 */

const DAY_MS = 86_400_000;

export type ExpiryBucket = 'Expired' | 'Due ≤7 days' | 'Due ≤30 days' | 'Fresh' | 'Undated';

export const EXPIRY_BUCKETS: ExpiryBucket[] = [
  'Expired',
  'Due ≤7 days',
  'Due ≤30 days',
  'Fresh',
  'Undated',
];

/** Whole calendar days from `today` to an ISO date; negative is already past. */
export function daysToExpiry(expiryDate: string, today = new Date()): number {
  const end = Date.parse(`${expiryDate}T00:00:00`);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.round((end - start) / DAY_MS);
}

/** The band a lot sits in, keyed on its expiry date alone. Today is due, not fresh. */
export function expiryBucket(expiryDate: string | null, today = new Date()): ExpiryBucket {
  if (!expiryDate) return 'Undated';
  const days = daysToExpiry(expiryDate, today);
  if (days < 0) return 'Expired';
  if (days <= 7) return 'Due ≤7 days';
  if (days <= 30) return 'Due ≤30 days';
  return 'Fresh';
}
