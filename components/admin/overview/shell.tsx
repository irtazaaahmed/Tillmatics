'use client';

/**
 * The shared chrome for the Overview board. Every tier card is built from `CardFrame` so the
 * header spacing, title hierarchy, and body padding stay consistent from the
 * money strip down to the housekeeping rail — which is what makes the tiers read as one document
 * rather than eleven widgets. `gotoTab` is the only navigation this board knows: it raises the same
 * `pos:navigate` event the admin shell listens for, so a tile never re-implements routing.
 */

import { StatCard } from '@/components/reports/report-ui';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMoney, getCurrency } from '@/lib/pos-store';

/** The board's own tile, with the shell's tone ink so the figures survive the dark surface. */
export function OverviewStat({
  tone = 'neutral',
  valueClassName,
  ...stat
}: Pick<React.ComponentProps<typeof StatCard>, 'label' | 'value' | 'hint' | 'valueClassName'> & { tone?: 'neutral' | 'warn' | 'bad' }) {
  return (
    <StatCard
      {...stat}
      delta=""
      positive={false}
      compact
      className="overview-stat justify-between shadow-none!"
      valueClassName={valueClassName ?? (tone === 'bad' ? 'text-red-600' : tone === 'warn' ? 'text-amber-600' : 'text-black dark:text-white')}
    />
  );
}

/** The single accent stroke the board uses, matching the finance reports' expense line. */
export const FO_LINE_INK = '#dc2626';

/** en-US is pinned: the live en-IN locale compacts to T/L/Cr, not K/M. */
export function formatKpiMoney(value: number) {
  if (Math.abs(value) < 1000) return formatMoney(value);
  return `${getCurrency().symbol} ${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}`;
}

/** A figure that is unknown prints as an em dash. Never a zero, never an estimate. */
export const DASH = '—';

/**
 * The tier label that gives the board its rhythm: a small caps eyebrow with a hairline
 * running to the right edge, so each tier reads as a section of one document.
 */
export function TierHeading({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-3 px-0.5">
      <h2 className="shrink-0 text-[12px] font-semibold tracking-[0.08em] text-slate-500 dark:text-slate-400">{children}</h2>
      <span className="h-px min-w-0 flex-1 bg-slate-200/80 dark:bg-border" aria-hidden="true" />
      {right}
    </div>
  );
}

export function ratioText(pct: number | null, digits = 1) {
  return pct === null ? DASH : `${(Math.round(pct * 10 ** digits) / 10 ** digits).toFixed(digits)}%`;
}

export function gotoTab(tab: string) {
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
}

/** A keyboard-accessible drill-through that preserves the existing heading. */
export function OverviewTabLink({ tab, children }: { tab: string; children: React.ReactNode }) {
  return <button type="button" className="overview-tab-link text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={() => gotoTab(tab)}>{children}</button>;
}

/** The link a card offers into the tab that owns its records. */
export function CardLink({ tab, children }: { tab: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => gotoTab(tab)}
      className="shrink-0 self-start rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {children}
    </button>
  );
}

/**
 * The shared card header pairs a title and caption with an optional report link.
 * `bodyClassName` defaults to the padded form; a table card passes `px-0 pb-0` and owns its rows.
 */
export function CardFrame({
  title,
  sub,
  right,
  className = '',
  bodyClassName = 'px-4 py-3',
  children,
}: {
  title: React.ReactNode;
  /** Must be literally true of the records behind the card — it is the caption an owner reads. */
  sub?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <Card className={`@container/overview-card min-w-0 gap-0 border-border py-0 shadow-none ${className}`}>
      <CardHeader className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-gray-200 px-4 pt-4 pb-3 [.border-b]:pb-3">
        <div className="min-w-0 flex-1 basis-32">
          <CardTitle className="text-sm font-semibold text-gray-900 dark:text-white">{title}</CardTitle>
          {sub && <p className="text-[11px] text-gray-500">{sub}</p>}
        </div>
        {right}
      </CardHeader>
      <CardContent className={`min-w-0 ${bodyClassName}`}>{children}</CardContent>
    </Card>
  );
}

/** One figure inside a band: label above, tabular value, and the reason it is a dash below. */
export function RatioCell({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint: React.ReactNode;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
}) {
  const ink =
    tone === 'bad'
      ? 'text-red-600'
      : tone === 'warn'
        ? 'text-amber-600'
        : tone === 'good'
          ? 'text-emerald-600'
          : 'text-black dark:text-white';
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">{label}</p>
      <p className={`mt-1.5 text-[24px] leading-none font-semibold tracking-[-0.02em] tabular-nums ${ink}`}>{value}</p>
      <p className="mt-1.5 text-[11px] leading-snug text-gray-400">{hint}</p>
    </div>
  );
}

/** Caption that names the records a card read, so every figure on the board is traceable. */
export function SourceNote({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 text-[11px] leading-snug text-gray-400">{children}</p>;
}
