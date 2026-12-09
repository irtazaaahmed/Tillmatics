'use client';

import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';

/** Parse a yyyy-mm-dd string into a local-time Date (no timezone drift). */
function isoToDate(value: string): Date | undefined {
  if (!value) return undefined;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

/** Format a local Date back to a yyyy-mm-dd string. */
function dateToISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface DateFieldProps {
  id?: string;
  value?: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  min?: string;
  max?: string;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom' | 'left' | 'right';
}

/**
 * Shared black-calendar date picker used across the entire ERP whenever a date
 * field is shown. Exchanges plain yyyy-mm-dd ISO strings.
 */
export function DateField({
  id,
  value = '',
  onChange,
  placeholder = 'Pick a date',
  ariaLabel,
  className,
  disabled,
  min,
  max,
  align = 'start',
  side = 'bottom',
}: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const selected = isoToDate(value);
  const minDate = min ? isoToDate(min) : undefined;
  const maxDate = max ? isoToDate(max) : undefined;

  return (
    <Popover open={open && !disabled} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel ?? placeholder}
          className={cn(
            'flex h-[38px] w-full items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] font-normal transition-colors hover:border-gray-300 focus:border-gray-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
            selected ? 'text-gray-900' : 'text-gray-400',
            className,
          )}
        >
          <span className="truncate tabular-nums">
            {selected
              ? selected.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
              : placeholder}
          </span>
          <CalendarDays className="h-3.5 w-3.5 shrink-0 text-gray-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="z-[160] w-auto overflow-hidden rounded-3xl border-black bg-black p-0 shadow-2xl"
        align={align}
        side={side}
        sideOffset={6}
      >
        <Calendar
          mode="single"
          className="rounded-3xl border !border-black !bg-black p-4 pr-[calc(1rem+10px)] pl-[calc(1rem+10px)] text-white [--cell-size:--spacing(7)] [&_.rdp-caption_label]:font-semibold [&_.rdp-caption_label]:text-white [&_.rdp-day_button]:text-white [&_.rdp-day_button:hover]:!bg-white/10 [&_.rdp-weekday]:text-white/40 [&_thead]:hidden [&_.rdp-weekdays]:!hidden [&_.rdp-month]:gap-2 [&_.rdp-month_grid]:-mt-2 [&_button]:text-white [&_[data-selected-single=true]]:!bg-white [&_[data-selected-single=true]]:!text-black [&_[data-today=true]]:!bg-white/10 [&_[data-today=true]]:!text-white"
          selected={selected}
          defaultMonth={selected}
          disabled={(date) => {
            if (minDate && date < minDate) return true;
            if (maxDate && date > maxDate) return true;
            return false;
          }}
          onSelect={(date) => {
            onChange(date ? dateToISO(date) : '');
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
