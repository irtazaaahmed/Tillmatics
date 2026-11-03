/**
 * The progressive day-filter ladder, shared by every date filter in the app.
 *
 * The list is a function of the system's age in days (day 1 = the day the
 * oldest record was created):
 *
 *   day 1   Today
 *   day 2   Today, Yesterday
 *   day 3-6 Today, Yesterday, Last 3…6 Days      (one live rolling bucket)
 *   day 7   Today, Yesterday, Last 7 Days        ← locked
 *   day 8-29   … + Last 8…29 Days
 *   day 30  … Last 30 Days                       ← locked
 *   day 31-59  … + Last 31…59 Days
 *   day 60  … Last 60 Days                       ← locked
 *   day 61-89  … + Last 61…89 Days
 *   day 90  … Last 90 Days                       ← locked, final
 *   day 91+ fixed at the six options above
 *
 * Exactly one rolling bucket is ever visible, and no option is offered for a
 * window the data does not yet cover. Kept free of store imports so it can be
 * exercised directly by a check script.
 */

export type PeriodId = string;

export type PeriodType = 'single' | 'range';

export type PeriodOption = {
  id: PeriodId;
  label: string;
  type: PeriodType;
  /** Number of distinct days this option covers (used to scale mock data). */
  days: number;
  /** How many days ago the option's range starts (inclusive). */
  startOffset: number;
  /** How many days ago the option's range ends (inclusive). */
  endOffset: number;
  /** A locked checkpoint (fixed label) vs. a live rolling counter option. */
  locked?: boolean;
};

/** Checkpoints where the rolling counter locks into a permanent label. */
export const CHECKPOINTS = [7, 30, 60, 90];

/** Day 1 is the day the oldest record exists; there is no day 0. */
export const MIN_SYSTEM_AGE = 1;

/** The first rolling bucket starts here — days 1 and 2 only get single days. */
const FIRST_ROLLING_AGE = 3;

const idFor = (n: number) => (n === 7 ? '7d' : n === 30 ? '30d' : n === 60 ? '60d' : n === 90 ? '90d' : `last${n}`);

export function generateDateFilters(
  checkpoints: number[] = CHECKPOINTS,
  systemAge: number = MIN_SYSTEM_AGE,
): PeriodOption[] {
  const age = Math.max(MIN_SYSTEM_AGE, Math.floor(systemAge));
  const options: PeriodOption[] = [
    { id: 'today', label: 'Today', type: 'single', days: 1, startOffset: 0, endOffset: 0 },
  ];

  if (age >= 2) {
    options.push({ id: 'd1', label: 'Yesterday', type: 'single', days: 1, startOffset: 1, endOffset: 1 });
  }

  let lastLockedCheckpoint = 0;

  for (const checkpoint of checkpoints) {
    const rangeStart = lastLockedCheckpoint === 0 ? FIRST_ROLLING_AGE : lastLockedCheckpoint + 1;

    if (age >= checkpoint) {
      // Fully reached → lock as a permanent fixed label (non-overlapping bucket).
      options.push({
        id: idFor(checkpoint),
        label: `Last ${checkpoint} Days`,
        type: 'range',
        days: checkpoint - rangeStart + 1,
        startOffset: checkpoint,
        endOffset: rangeStart,
        locked: true,
      });
      lastLockedCheckpoint = checkpoint;
    } else if (age >= rangeStart) {
      // Still counting toward this checkpoint → show the live rolling option.
      options.push({
        id: idFor(checkpoint),
        label: `Last ${age} Days`,
        type: 'range',
        days: age,
        startOffset: age,
        endOffset: 1,
        locked: false,
      });
      break;
    } else {
      break;
    }
  }

  return options;
}
