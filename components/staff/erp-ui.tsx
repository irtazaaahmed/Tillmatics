'use client';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { AttendanceStatus } from '@/components/staff/staff-data';

/**
 * Light-surface status fills for the attendance matrix.
 *
 * `ATT_STATUS_META` in staff-data is dark-theme-only (`text-emerald-200` on a 15%
 * tint is unreadable on a white cell), so the matrix carries its own map. Every
 * fill below clears 4.5:1 against white text at the app's 12px — the -500 and
 * -600 greens/ambers do not, which is why they sit a step deeper here.
 */
export const ATT_CELL: Record<AttendanceStatus, { short: string; label: string; fill: string }> = {
  'on-time': { short: '✓', label: 'On time', fill: 'bg-teal-700' },
  present: { short: 'P', label: 'Present', fill: 'bg-emerald-700' },
  late: { short: 'L', label: 'Late', fill: 'bg-amber-700' },
  'half-day': { short: '½', label: 'Half day', fill: 'bg-orange-700' },
  absent: { short: 'A', label: 'Absent', fill: 'bg-rose-700' },
  leave: { short: 'LV', label: 'On leave', fill: 'bg-violet-700' },
  holiday: { short: 'H', label: 'Holiday', fill: 'bg-gray-500' },
};

export const ATT_STATUS_ORDER: AttendanceStatus[] = [
  'present',
  'on-time',
  'late',
  'half-day',
  'absent',
  'leave',
  'holiday',
];

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          'flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0',
          wide ? 'sm:max-w-2xl' : 'sm:max-w-md',
        )}
      >
        <DialogHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-none bg-black px-4 py-[15px] text-left shadow-none [&]:border-0">
          <div className="flex flex-col gap-0.5">
            <DialogTitle className="text-[14px] font-bold text-white">{title}</DialogTitle>
            {subtitle && (
              <DialogDescription className="text-xs text-gray-300">{subtitle}</DialogDescription>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-lg leading-none text-white transition-colors hover:text-gray-300"
          >
            ×
          </button>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && (
          <DialogFooter className="m-0 flex-row items-center justify-end gap-2 border-t border-gray-200 px-4 py-3">
            {footer}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-gray-500">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-[12px] text-gray-900 outline-none transition-colors focus:border-indigo-700';
