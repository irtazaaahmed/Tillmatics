'use client';

import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/**
 * OTP-style 6-digit PIN field, styled to match the main login screen.
 *
 * Renders six `14 × 14` boxes side by side; each accepts one digit, auto-advances
 * to the next on entry, supports paste of the full 6-digit string, and supports
 * backspace to clear the current / previous box. The whole value is exposed as
 * a single string via `value` / `onChange` so the parent can hand it straight
 * to `validateManagerAuth`.
 */
export function OtpPinField({
  value,
  onChange,
  length = 6,
  disabled = false,
  hasError = false,
  autoFocus = false,
  inputClassName,
}: {
  value: string;
  onChange: (next: string) => void;
  length?: number;
  disabled?: boolean;
  hasError?: boolean;
  autoFocus?: boolean;
  inputClassName?: string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  // Auto-focus the first empty box on mount.
  useEffect(() => {
    if (!autoFocus) return;
    const firstEmpty = refs.current.findIndex((el, i) => el && value[i] === undefined);
    const target = firstEmpty === -1 ? 0 : firstEmpty;
    refs.current[target]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus]);

  const setChar = (index: number, ch: string) => {
    const digit = ch.replace(/\D/g, '').slice(-1);
    if (!digit) {
      // Clear this slot
      const next = value.split('');
      next[index] = '';
      onChange(next.join('').slice(0, length));
      return;
    }
    const next = value.padEnd(length, ' ').split('');
    next[index] = digit;
    onChange(next.join('').replace(/ /g, '').slice(0, length));
  };

  const handleChange = (index: number, raw: string) => {
    if (disabled) return;
    if (raw.length > 1) {
      // Pasted a full PIN — distribute across the boxes.
      const digits = raw.replace(/\D/g, '').slice(0, length).split('');
      const next = value.padEnd(length, ' ').split('');
      digits.forEach((d, i) => {
        if (index + i < length) next[index + i] = d;
      });
      const out = next.join('').replace(/ /g, '').slice(0, length);
      onChange(out);
      // Move focus to the next empty box or the end.
      const nextEmpty = out.length < length ? out.length : length - 1;
      refs.current[nextEmpty]?.focus();
      return;
    }
    setChar(index, raw);
    // Auto-advance to the next box when a digit was entered.
    if (raw && index < length - 1) refs.current[index + 1]?.focus();
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'Backspace') {
      if (value[index]) {
        // Clear current box
        setChar(index, '');
        e.preventDefault();
      } else if (index > 0) {
        // Move back and clear previous
        refs.current[index - 1]?.focus();
        setChar(index - 1, '');
        e.preventDefault();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < length - 1) {
      refs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (index: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (/\d/.test(pasted)) {
      handleChange(index, pasted);
      e.preventDefault();
    }
  };

  return (
    <div className="flex items-center gap-2 sm:gap-2.5">
      {Array.from({ length }).map((_, i) => {
        const ch = value[i] ?? '';
        return (
          <input
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="password"
            inputMode="numeric"
            maxLength={1}
            value={ch}
            disabled={disabled}
            onChange={(e) => handleChange(i, e.target.value)}
            onKeyDown={(e) => handleKeyDown(i, e)}
            onPaste={(e) => handlePaste(i, e)}
            autoComplete="one-time-code"
            className={cn(
              'h-12 w-10 sm:h-14 sm:w-12 rounded-lg border bg-white text-center text-xl sm:text-2xl font-black text-gray-900 tabular-nums transition-all focus:outline-none focus:ring-2',
              hasError
                ? 'border-red-500 focus:border-red-500 focus:ring-red-200'
                : 'border-gray-300 focus:border-black focus:ring-black/20',
              disabled && 'cursor-not-allowed bg-gray-100 opacity-60',
              inputClassName,
            )}
            aria-label={`PIN digit ${i + 1}`}
          />
        );
      })}
    </div>
  );
}
