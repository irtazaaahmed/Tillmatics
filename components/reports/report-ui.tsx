'use client';

import { ArrowDownRight, ArrowUpRight } from 'lucide-react';

/* ------------------------------- Helpers ------------------------------- */

export const currency = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const compact = (v: number, suffix: string) =>
    `Rs ${sign}${v.toFixed(1).replace(/\.0$/, '')}${suffix}`;
  if (abs >= 1e9) return compact(abs / 1e9, 'B');
  if (abs >= 1e6) return compact(abs / 1e6, 'M');
  if (abs >= 1e3) return compact(abs / 1e3, 'K');
  return `Rs ${sign}${abs.toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
};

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

/**
 * Checkpoints where the live rolling counter locks into a permanent fixed
 * label. Configurable, in ascending order.
 */
export const CHECKPOINTS = [7, 30, 60, 90];

/**
 * The system/account start date. `systemAge` (days since this date) drives how
 * many filter options are available — filters for days that don't have data yet
 * are never shown. Configure this to your real account/install date.
 */
export const SYSTEM_START_DATE = new Date('2025-01-01T00:00:00');

/** Whole days between the system start date and today (0 = day it started). */
export function getSystemAge(
  systemStartDate: Date = SYSTEM_START_DATE,
  today: Date = new Date(),
): number {
  const start = new Date(systemStartDate);
  start.setHours(0, 0, 0, 0);
  const end = new Date(today);
  end.setHours(0, 0, 0, 0);
  const diff = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  return Math.max(0, diff);
}

/**
 * Builds the progressive date-filter list. Options grow with `systemAge`:
 *   day 0 → Today
 *   day 1 → Yesterday, Today
 *   day 2–6 → + one live rolling "Last N Days" (2…6)
 *   day 7 → that option locks as "Last 7 Days"; a new rolling one starts (8…30)
 *   …and so on for each checkpoint (30, 60, 90).
 * Only one live rolling option is ever visible, and no filters are shown for
 * days beyond the current systemAge.
 */
export function generateDateFilters(
  checkpoints: number[] = CHECKPOINTS,
  systemAge: number = getSystemAge(),
): PeriodOption[] {
  const options: PeriodOption[] = [];

  // Always show Today once the system exists (day 0+).
  options.push({ id: 'today', label: 'Today', type: 'single', days: 1, startOffset: 0, endOffset: 0 });

  if (systemAge >= 1) {
    options.push({ id: 'd1', label: 'Yesterday', type: 'single', days: 1, startOffset: 1, endOffset: 1 });
  }

  const idFor = (n: number) => (n === 7 ? '7d' : n === 30 ? '30d' : `last${n}`);
  let lastLockedCheckpoint = 0;

  for (const checkpoint of checkpoints) {
    const rangeStart = lastLockedCheckpoint + 1; // e.g. 2, 8, 31, 61

    if (systemAge >= checkpoint) {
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
    } else if (systemAge >= rangeStart) {
      // Still counting toward this checkpoint → show the live rolling option.
      const currentCount = systemAge;
      options.push({
        id: idFor(checkpoint),
        label: `Last ${currentCount} Days`,
        type: 'range',
        days: currentCount,
        startOffset: currentCount,
        endOffset: 1,
        locked: false,
      });
      break; // only one rolling option is visible at a time
    } else {
      break; // systemAge hasn't reached this range yet
    }
  }

  return options;
}

export const PERIODS: PeriodOption[] = generateDateFilters();

/** Scale factor relative to the 7-day base dataset used across the reports. */
export const PERIOD_FACTOR: Record<PeriodId, number> = Object.fromEntries(
  PERIODS.map((p) => [p.id, p.days / 7]),
);

/* ----------------------------- Report shell ---------------------------- */

export function ReportControls({
  description,
  period,
  onPeriodChange,
}: {
  description: string;
  period: PeriodId;
  onPeriodChange: (id: PeriodId) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="max-w-2xl text-sm text-gray-600">{description}</p>
      <div className="flex items-center gap-1 rounded-xl border border-gray-300 bg-white p-1 shadow-sm">
        {PERIODS.map((p) => {
          const active = period === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onPeriodChange(p.id)}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                active ? 'bg-black text-white shadow-sm' : 'text-black hover:bg-black/5'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ----------------------------- Small pieces ---------------------------- */

export function StatCard({
  label,
  value,
  delta,
  positive,
  hint,
  compact = false,
}: {
  label: string;
  value: string;
  delta: string;
  positive: boolean;
  hint: string;
  compact?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className={`flex flex-col rounded-xl border border-gray-200 bg-white shadow-sm ${compact ? 'p-3' : 'p-5'}`}>
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-gray-900">{label}</p>
        <span
          className={`flex items-center gap-0.5 text-xs font-semibold ${
            positive ? 'text-emerald-600' : 'text-red-600'
          }`}
        >
          {positive ? (
            <ArrowUpRight className="h-3.5 w-3.5" />
          ) : (
            <ArrowDownRight className="h-3.5 w-3.5" />
          )}
          {delta}
        </span>
      </div>
      <p className={`${compact ? 'mt-1.5 text-[15px]' : 'mt-3 text-xl'} font-bold text-gray-900`}>{value}</p>
      <p className={`${compact ? 'mt-1 text-[11px]' : 'mt-2 text-xs'} text-gray-500`}>{hint}</p>
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  children,
  className = '',
  bare = false,
  action,
  hideHeader = false,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bare?: boolean;
  action?: React.ReactNode;
  hideHeader?: boolean;
}) {
  return (
    <div
      className={`flex flex-col rounded-xl bg-white p-5 shadow-sm ${
        bare ? '' : 'border border-gray-200'
      } ${className}`}
    >
      {!hideHeader && (
        <div className="mb-4 flex items-start justify-between gap-2">
          <div>
            <h3 className={`text-sm font-bold ${bare ? 'text-black' : 'text-gray-900'}`}>{title}</h3>
            {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </div>
      )}
      {children}
    </div>
  );
}
