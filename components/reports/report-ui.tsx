'use client';

import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { getCurrency, getOldestOrderAge } from '@/lib/pos-store';
import { CHECKPOINTS, generateDateFilters } from '@/lib/date-filters';

export { CHECKPOINTS, generateDateFilters };

/* ------------------------------- Helpers ------------------------------- */

export const currency = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const compact = (v: number, suffix: string) =>
    `${getCurrency().symbol} ${sign}${v.toFixed(1).replace(/\.0$/, '')}${suffix}`;
  if (abs >= 1e9) return compact(abs / 1e9, 'B');
  if (abs >= 1e6) return compact(abs / 1e6, 'M');
  if (abs >= 1e3) return compact(abs / 1e3, 'K');
  return `${getCurrency().symbol} ${sign}${abs.toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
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
 * The day-filter ladder for the current dataset. Its age comes from the oldest
 * order rather than a hardcoded install date, so the list grows and locks as the
 * real data ages. The rule itself lives in lib/date-filters.ts.
 */
export const PERIODS: PeriodOption[] = generateDateFilters(CHECKPOINTS, getOldestOrderAge());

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
  hintClassName,
  className = '',
}: {
  label: string;
  value: string;
  delta: string;
  positive: boolean;
  hint: string;
  compact?: boolean;
  /** A page that packs its cards tighter can shrink the caption without moving the others. */
  hintClassName?: string;
  /** A strip that fixes its own band height can pin the card without a wrapper element. */
  className?: string;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  /** The arrow reports where the number went; `positive` only reports whether that is good.
   *  With no baseline `pctChange` returns '' and the tile claims no direction at all. */
  const down = delta.trim().startsWith('-');
  return (
    <div className={`flex flex-col rounded-xl border border-gray-200 bg-white shadow-sm ${compact ? 'p-3' : 'p-5'} ${className}`}>
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-gray-900">{label}</p>
        {delta.trim() ? (
          <span
            className={`flex items-center gap-0.5 text-xs font-semibold ${
              positive ? 'text-emerald-600' : 'text-red-600'
            }`}
          >
            {down ? (
              <ArrowDownRight className="h-3.5 w-3.5" />
            ) : (
              <ArrowUpRight className="h-3.5 w-3.5" />
            )}
            {delta}
          </span>
        ) : null}
      </div>
      <p className={`${compact ? 'mt-1.5 text-[15px]' : 'mt-3 text-xl'} font-bold text-gray-900`}>{value}</p>
      <p className={`${hintClassName ?? (compact ? 'mt-1 text-[11px]' : 'mt-2 text-xs')} text-gray-500`}>{hint}</p>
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
