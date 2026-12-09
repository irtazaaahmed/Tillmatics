'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { PosOrder, KitchenStatus } from '@/lib/pos-store';

/** Shared status pill used across the Operations screens. */
export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-gray-100 text-gray-700',
  success: 'bg-emerald-100 text-emerald-700',
  warning: 'bg-amber-100 text-amber-700',
  danger: 'bg-red-100 text-red-700',
  info: 'bg-blue-100 text-blue-700',
};

export function StatusBadge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  );
}

/* ------------------------- Shared order formatting ------------------------ */
//
// Every Operations screen reads the exact same live orders that the cashier
// writes to the shared POS store, so these helpers normalize the raw cashier
// fields (`orderType`, `paymentMethod`, `status`, `createdAt`, …) into the
// labels and tones the admin tables display.

export const ORDER_TYPE_LABEL: Record<PosOrder['orderType'], string> = {
  'dine-in': 'Dine-In',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

export const ORDER_TYPE_TONE: Record<PosOrder['orderType'], BadgeTone> = {
  'dine-in': 'info',
  takeaway: 'neutral',
  delivery: 'warning',
};

export const PAYMENT_LABEL: Record<PosOrder['paymentMethod'], string> = {
  cash: 'Cash',
  card: 'Card',
  online: 'Online',
  split: 'Split',
};

export const STATUS_LABEL: Record<PosOrder['status'], string> = {
  PAID: 'Paid',
  PARTIAL: 'Partial',
  UNPAID: 'Unpaid',
  CANCELLED: 'Cancelled',
  REVERSED: 'Reversed',
  REFUNDED: 'Refunded',
};

export const STATUS_TONE: Record<PosOrder['status'], BadgeTone> = {
  PAID: 'success',
  PARTIAL: 'warning',
  UNPAID: 'danger',
  CANCELLED: 'neutral',
  REVERSED: 'warning',
  REFUNDED: 'danger',
};

/* --------------------------- Kitchen lifecycle ---------------------------- */
//
// The Live Order board is a Kanban keyed on the order's kitchen lifecycle
// stage. This single config drives the column order, labels, badge tones,
// column accent colors and the "advance" action shown on each card, so the
// board and the detail panel stay in lockstep.

export interface KitchenStageConfig {
  status: KitchenStatus;
  label: string;
  tone: BadgeTone;
  /** Left accent color for the column + card. */
  accent: string;
  /** Next stage in the flow, or null when the ticket is closed. */
  next: KitchenStatus | null;
  /** Label of the button that advances the ticket to `next`. */
  action: string | null;
}

export const KITCHEN_STAGES: KitchenStageConfig[] = [
  { status: 'new', label: 'New', tone: 'info', accent: 'bg-blue-500', next: 'kitchen', action: 'Send to Kitchen' },
  { status: 'kitchen', label: 'In Kitchen', tone: 'warning', accent: 'bg-amber-500', next: 'preparing', action: 'Start Preparing' },
  { status: 'preparing', label: 'Preparing', tone: 'warning', accent: 'bg-orange-500', next: 'ready', action: 'Mark Ready' },
  { status: 'ready', label: 'Ready to Serve', tone: 'success', accent: 'bg-emerald-500', next: 'served', action: 'Mark Served' },
  { status: 'served', label: 'Served', tone: 'neutral', accent: 'bg-gray-400', next: 'closed', action: 'Send to Cashier' },
  { status: 'closed', label: 'Billed / Closed', tone: 'neutral', accent: 'bg-gray-300', next: null, action: null },
];

export const KITCHEN_STAGE_MAP: Record<KitchenStatus, KitchenStageConfig> =
  KITCHEN_STAGES.reduce(
    (acc, s) => {
      acc[s.status] = s;
      return acc;
    },
    {} as Record<KitchenStatus, KitchenStageConfig>,
  );

/**
 * Kitchen stage to display, deriving a sensible default for legacy orders that
 * predate the `kitchenStatus` field: paid tickets are already closed, and
 * unsettled tickets are spread deterministically across the active stages so
 * the board reads like a live floor rather than one big "New" pile.
 */
export function effectiveKitchenStatus(order: PosOrder): KitchenStatus {
  if (order.kitchenStatus) return order.kitchenStatus;
  if (order.status === 'CANCELLED') return 'closed';
  return 'new';
}

/** Elapsed-time urgency: green < 10 min, amber 10–20 min, red > 20 min. */
export function elapsedTone(createdAt: number): 'success' | 'warning' | 'danger' {
  const mins = minutesSince(createdAt);
  if (mins > 20) return 'danger';
  if (mins >= 10) return 'warning';
  return 'success';
}

export const ELAPSED_TEXT_CLASS: Record<'success' | 'warning' | 'danger', string> = {
  success: 'text-emerald-600',
  warning: 'text-amber-600',
  danger: 'text-red-600',
};

/** `ORD-04821` style label from a raw order number. */
export const orderLabel = (n: number) => `ORD-${String(n).padStart(5, '0')}`;

/** Whole minutes elapsed since an epoch-ms timestamp. */
export const minutesSince = (createdAt: number) =>
  Math.max(0, Math.round((Date.now() - createdAt) / 60000));

/** Compact "elapsed" label, e.g. `4 min`, `2 hr 5 min`, `Just now`. */
export function elapsedLabel(createdAt: number): string {
  const mins = minutesSince(createdAt);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

/** Short date + time label from an epoch-ms timestamp, e.g. `7 Aug, 1:58 PM`. */
export function dateTimeLabel(createdAt: number): string {
  const d = new Date(createdAt);
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${date}, ${time}`;
}

/** Short date label only, e.g. `7 Aug`. */
export function dateLabel(createdAt: number): string {
  return new Date(createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Short time label only, e.g. `1:58 PM`. */
export function timeLabel(createdAt: number): string {
  return new Date(createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/* ------------------------------- Empty state ------------------------------ */

export function EmptyState({
  icon: Icon,
  title,
  message,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  message: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-gray-100">
        <Icon className="h-7 w-7 text-gray-500" />
      </div>
      <h3 className="mt-4 text-base font-bold text-gray-900">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-gray-500">{message}</p>
    </div>
  );
}

/* -------------------------------- Filters --------------------------------- */
//
// Every Operations screen follows the same top-level structure:
//   1. FilterBar  — page-specific filters + search (its own logic per page)
//   2. StatCard grid
//   3. Panel with the (filtered) table
//
// These primitives keep that toolbar consistent while letting each page
// declare whatever filters make sense for its own data.

/** Consistent toolbar shell. Search is pushed to the right on wider screens. */
export function FilterBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="page-filter-bar flex flex-wrap items-center gap-3 rounded border border-gray-200 bg-white p-3 shadow-sm">
      {children}
    </div>
  );
}

export type FilterOption = { value: string; label: string };

/** Labeled dropdown filter, styled to match the app's controls. */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  hideLabel = false,
  selectClassName = '',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  hideLabel?: boolean;
  selectClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const current = options.find((o) => o.value === value);
  return (
    <div className={`relative ${selectClassName}`} ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        className="relative h-[38px] w-full min-w-0 appearance-none rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] font-normal text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
      >
        {hideLabel ? current?.label ?? value : `${label}: ${current?.label ?? value}`}
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg [&::-webkit-scrollbar]:hidden">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
              className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                o.value === value ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Search box. Pass `className="ml-auto"` to right-align within the bar. */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  className = '',
  inputClassName = 'w-full min-w-[180px] rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400 sm:w-64',
  'aria-label': ariaLabel = placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  'aria-label'?: string;
}) {
  return (
    <div className={`relative flex items-center ${className}`}>
      <Search className="pointer-events-none absolute left-3 h-4 w-4 text-gray-400" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={inputClassName}
      />
    </div>
  );
}

/** Small "showing X of Y" counter shown as a Panel action. */
export function ResultCount({ shown, total, noun }: { shown: number; total: number; noun: string }) {
  return (
    <span className="text-xs font-semibold text-gray-500">
      Showing {shown} of {total} {noun}
    </span>
  );
}
