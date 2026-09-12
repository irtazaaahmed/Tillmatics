'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck, X, Delete } from 'lucide-react';

/**
 * Manager PIN prompt — the single, shared gate for manager-approved actions
 * across the POS (voids, high-value refunds, and approval-flagged discounts).
 *
 * It is intentionally self-contained and dependency-free so any screen can
 * mount it inline: pass a `title`/`subtitle` describing the gated action, and
 * `onApprove` fires only after a correct PIN is entered. The correct PIN is
 * injected via `managerPin` (defaults to a demo value) so a real deployment can
 * wire it to the authenticated manager's credential without touching callers.
 */
export interface ManagerPinDialogProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  /** The PIN that authorizes the action. Defaults to the demo PIN `1234`. */
  managerPin?: string;
  onApprove: () => void;
  onCancel: () => void;
}

const PIN_LENGTH = 4;

export default function ManagerPinDialog({
  open,
  title = 'Manager Approval Required',
  subtitle = 'Enter a manager PIN to authorize this action.',
  managerPin = '1234',
  onApprove,
  onCancel,
}: ManagerPinDialogProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);

  // Reset entry each time the dialog is (re)opened.
  useEffect(() => {
    if (open) {
      setPin('');
      setError(false);
    }
  }, [open]);

  if (!open) return null;

  const submit = (value: string) => {
    if (value === managerPin) {
      onApprove();
    } else {
      setError(true);
      setPin('');
    }
  };

  const press = (digit: string) => {
    setError(false);
    setPin((prev) => {
      if (prev.length >= PIN_LENGTH) return prev;
      const next = prev + digit;
      if (next.length === PIN_LENGTH) {
        // Defer validation so the last dot paints before we act.
        setTimeout(() => submit(next), 120);
      }
      return next;
    });
  };

  const backspace = () => {
    setError(false);
    setPin((prev) => prev.slice(0, -1));
  };

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manager-pin-title"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-xs overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 bg-black px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5" aria-hidden />
            <div>
              <h2 id="manager-pin-title" className="text-sm font-bold leading-tight">
                {title}
              </h2>
              <p className="mt-0.5 text-xs text-white/60">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="rounded-md p-1 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5">
          {/* PIN dots */}
          <div className="mb-1 flex items-center justify-center gap-3" aria-hidden>
            {Array.from({ length: PIN_LENGTH }).map((_, i) => (
              <span
                key={i}
                className={`h-3.5 w-3.5 rounded-full border-2 transition-colors ${
                  i < pin.length
                    ? error
                      ? 'border-red-500 bg-red-500'
                      : 'border-black bg-black'
                    : error
                      ? 'border-red-300'
                      : 'border-gray-300'
                }`}
              />
            ))}
          </div>
          <p
            className={`h-5 text-center text-xs font-semibold ${
              error ? 'text-red-600' : 'text-transparent'
            }`}
            role="alert"
          >
            Incorrect PIN. Try again.
          </p>

          {/* Keypad */}
          <div className="mt-2 grid grid-cols-3 gap-2">
            {keys.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => press(k)}
                className="rounded-xl border border-gray-200 py-3 text-lg font-bold text-gray-900 transition-colors hover:bg-gray-50 active:bg-gray-100"
              >
                {k}
              </button>
            ))}
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-gray-200 py-3 text-xs font-semibold text-gray-500 transition-colors hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => press('0')}
              className="rounded-xl border border-gray-200 py-3 text-lg font-bold text-gray-900 transition-colors hover:bg-gray-50 active:bg-gray-100"
            >
              0
            </button>
            <button
              type="button"
              onClick={backspace}
              aria-label="Delete last digit"
              className="flex items-center justify-center rounded-xl border border-gray-200 py-3 text-gray-500 transition-colors hover:bg-gray-50"
            >
              <Delete className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
