'use client';

/**
 * The shared chrome for the Overview board. Every tier card is built from `CardFrame` so the
 * header band, the 13px title over the 11px caption, and the body padding stay identical from the
 * money strip down to the housekeeping rail — which is what makes the tiers read as one document
 * rather than eleven widgets. `gotoTab` is the only navigation this board knows: it raises the same
 * `pos:navigate` event the admin shell listens for, so a tile never re-implements routing.
 */

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMoney, getCurrency } from '@/lib/pos-store';

/** The single accent stroke the board uses, matching the finance reports' expense line. */
export const FO_LINE_INK = '#dc2626';

/** en-US is pinned: the live en-IN locale compacts to T/L/Cr, not K/M. */
export function formatKpiMoney(value: number) {
  if (Math.abs(value) < 1000) return formatMoney(value);
  return `${getCurrency().symbol} ${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}`;
}

/** A figure that is unknown prints as an em dash. Never a zero, never an estimate. */
export const DASH = '—';

export function ratioText(pct: number | null, digits = 1) {
  return pct === null ? DASH : `${(Math.round(pct * 10 ** digits) / 10 ** digits).toFixed(digits)}%`;
}

export function gotoTab(tab: string) {
  window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
}

/** The link a card offers into the tab that owns its records. */
export function CardLink({ tab, children }: { tab: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => gotoTab(tab)}
      className="shrink-0 self-start text-[11px] font-semibold text-indigo-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:text-indigo-400"
    >
      {children}
    </button>
  );
}

/** Quiet uppercase section label: the tier reads as a heading, not as another card. */
export function TierHeading({ title, note }: { title: string; note?: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-gray-100 pb-2 dark:border-neutral-800">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-gray-500 dark:text-gray-400">{title}</h3>
      {note && <span className="text-[11px] text-gray-400 dark:text-gray-500">{note}</span>}
    </div>
  );
}

/**
 * The house card: black-banner header (title + caption, optional right slot) over a body.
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
    <Card className={`gap-0 pt-0 pb-0 ${className}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 border-b px-4 py-2.5 [.border-b]:pb-2.5">
        <div className="grid gap-1.5">
          <CardTitle className="text-[13px] font-semibold text-black dark:text-white">{title}</CardTitle>
          {sub && <span className="text-[11px] text-gray-400">{sub}</span>}
        </div>
        {right}
      </CardHeader>
      <CardContent className={bodyClassName}>{children}</CardContent>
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
      <p className={`mt-1 text-[22px] leading-none font-bold tabular-nums ${ink}`}>{value}</p>
      <p className="mt-1.5 text-[11px] leading-snug text-gray-400">{hint}</p>
    </div>
  );
}

/** Caption that names the records a card read, so every figure on the board is traceable. */
export function SourceNote({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 text-[11px] leading-snug text-gray-400">{children}</p>;
}
