/**
 * The figures behind the Overview Data Storage dial. Lifted out of the card so they are
 * loadable by `node --experimental-strip-types` (a `.tsx` cannot be imported) and pinned by
 * `__tests__/storage-allowance.check.mjs`.
 *
 * The numerator is measured (`usedBytes()` in `lib/backup-store.ts` walks the live origin); the
 * ceiling is the owner's declared cloud allowance, which nothing in this app can read because
 * there is no backend to ask.
 */

/** The owner's declared allowance, typed 10 GB on 2026-11-11. Nothing in this app can read a
 *  plan limit — there is no backend, no fetch, no SDK to ask — so this is a STATED ceiling, not
 *  a measurement. Deliberately separate from `QUOTA_ESTIMATE_BYTES`, which stays the ~5 MB
 *  per-origin figure that actually refuses a localStorage write. */
export const CLOUD_ALLOWANCE_BYTES = 10 * 1024 * 1024 * 1024;

/** `10 GB` — the allowance as the caption reads it, short enough that the dial card's single
 *  caption line cannot wrap and push the ring, which sits 2.4px above the floor its own
 *  geometry sets. Derived from the constant, so changing the allowance cannot drift the label. */
export const CLOUD_ALLOWANCE_LABEL = `${CLOUD_ALLOWANCE_BYTES / (1024 * 1024 * 1024)} GB`;

/** Bytes, in the largest rung that keeps the number under four digits — so a 10 GB allowance
 *  with 2.5 MB spent reads `9.99 GB`, never `10217.65 MB`. The GB rung FLOORS to two decimals:
 *  9.9975 rounded is `10.00 GB`, which is the total, and a remainder that prints identical to
 *  the allowance reads as a figure that never moves. */
export const formatBytes = (n: number): string =>
  n >= 1000 * 1024 * 1024 ? `${(Math.floor((n / (1024 * 1024 * 1024)) * 100) / 100).toFixed(2)} GB`
  : n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(2)} MB`
  : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${Math.round(n)} B`;

/** Allowance still free, never negative — a dataset larger than the allowance is overspent, not
 *  a dial running backwards. */
export const allowanceLeft = (used: number | null, total = CLOUD_ALLOWANCE_BYTES): number =>
  used === null ? total : Math.max(0, total - used);

/** Exact share of the allowance consumed, for the printed percentage and the tooltip. */
export const allowancePercent = (used: number | null, total = CLOUD_ALLOWANCE_BYTES): number =>
  used === null || !total ? 0 : (used / total) * 100;

/**
 * What the ring is drawn at. One rung of `segments` is ~341 MB of a 10 GB allowance, so the exact
 * percentage (0.02% on a 2.5 MB dataset) would light zero capsules and the widget would read as
 * broken rather than as nearly empty. Any non-zero dataset lights its first capsule; nothing
 * above the true figure is ever drawn, and zero stays zero.
 */
export const dialFillPercent = (used: number | null, segments: number, total = CLOUD_ALLOWANCE_BYTES): number =>
  Math.min(100, Math.max(allowancePercent(used, total), used ? 100 / segments : 0));
