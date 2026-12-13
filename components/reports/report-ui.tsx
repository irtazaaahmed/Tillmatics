'use client';

import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { getCurrency, getOldestOrderAge } from '@/lib/pos-store';
import { CHECKPOINTS, generateDateFilters } from '@/lib/date-filters';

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
  /** Number of distinct days this option covers. */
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
const PERIOD_CACHE = new Map<number, PeriodOption[]>();

/** The ladder for a dataset this many days old, memoized per age. */
export function periodsFor(systemAgeDays: number): PeriodOption[] {
  const age = Math.max(1, Math.floor(systemAgeDays));
  let list = PERIOD_CACHE.get(age);
  if (!list) {
    list = generateDateFilters(CHECKPOINTS, age);
    PERIOD_CACHE.set(age, list);
  }
  return list;
}

export const PERIODS: PeriodOption[] = periodsFor(getOldestOrderAge());

/* ----------------------------- Report shell ---------------------------- */

export function ReportControls({
  description,
  period,
  onPeriodChange,
  periods = PERIODS,
}: {
  description: string;
  period: PeriodId;
  onPeriodChange: (id: PeriodId) => void;
  /** A page can hand in a different ladder instead of the live one. */
  periods?: PeriodOption[];
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex max-w-2xl flex-wrap items-center gap-x-2 gap-y-1">
        {description ? <p className="text-sm text-gray-600">{description}</p> : null}
      </div>
      <div className="flex items-center gap-1 rounded-xl border border-gray-300 bg-white p-1 shadow-sm">
        {periods.map((p) => {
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
  valueClassName = 'text-gray-900',
  className = '',
}: {
  label: string;
  value: React.ReactNode;
  delta: string;
  positive: boolean;
  hint?: React.ReactNode;
  compact?: boolean;
  /** A page that packs its cards tighter can shrink the caption without moving the others. */
  hintClassName?: string;
  valueClassName?: string;
  /** A strip that fixes its own band height can pin the card without a wrapper element. */
  className?: string;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  /** The arrow reports where the number went; `positive` only reports whether that is good.
   *  With no baseline `pctChange` returns '' and the tile claims no direction at all. */
  const down = delta.trim().startsWith('-');
  return (
    <div className={`flex min-w-0 flex-col rounded-[4px] border border-gray-200 bg-white shadow-none ${compact ? 'p-3' : 'p-5'} ${className}`}>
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
      <p className={`${compact ? 'mt-1.5 text-[15px]' : 'mt-3 text-xl tabular-nums'} font-bold ${valueClassName}`}>{value}</p>
      {hint ? (
        <p title={typeof hint === 'string' ? hint : undefined} className={`${hintClassName ?? (compact ? 'mt-1 text-[10px]' : 'mt-1.5 text-[10.5px]')} truncate leading-snug text-gray-500`}>{hint}</p>
      ) : null}
    </div>
  );
}

/* Header legend swatches, drawn in each series' own grammar — a pill for bars,
   a ringed dot on a stroke for lines, a dot for pie slices — so the key sits
   top-right beside the title (the Analytics header pattern). */
export function HeaderLegend({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{children}</div>;
}

export function BarLegend({ label, color }: { label: string; color: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
      <span className="h-3 w-2 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

export function LineLegend({ label, color, dashed = false }: { label: string; color: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
      <span className="relative flex h-3 w-5 items-center">
        <span
          className="h-[2px] w-full rounded-full"
          style={dashed ? { backgroundImage: `repeating-linear-gradient(90deg, ${color} 0 4px, transparent 4px 7px)` } : { background: color }}
        />
        <span className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 bg-white" style={{ borderColor: color }} />
      </span>
      {label}
    </span>
  );
}

export function DotLegend({ label, color }: { label: string; color: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

/* Label/value rows for insight panels: quiet rows, label left, value right,
   scrolling inside the panel when the list runs long. */
export function InsightRows({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 overflow-y-auto pr-1">
      {rows.map((r) => (
        <div
          key={r.label}
          className="flex items-baseline justify-between gap-4 border-b border-gray-100 pb-2 last:border-0 last:pb-0 dark:border-neutral-800"
        >
          <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">{r.label}</span>
          <span className="text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-white">{r.value}</span>
        </div>
      ))}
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
        <div
          className={`mb-4 flex items-start justify-between gap-2 ${
            bare ? 'border-b border-gray-200 pb-3' : '-mx-5 border-b border-gray-200 px-5 pb-3'
          }`}
        >
          <div>
            <h3 className={`text-sm font-semibold ${bare ? 'text-black' : 'text-gray-900'}`}>{title}</h3>
            {subtitle && <p className="text-[11px] text-gray-500">{subtitle}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </div>
      )}
      {children}
    </div>
  );
}
