'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check } from 'lucide-react';

export interface FloatingSelectOption {
  value: string;
  label: string;
  /** Optional secondary line shown under the label (e.g. area / seats / status). */
  meta?: string;
  disabled?: boolean;
  /** Optional short tag shown on the right (e.g. "On Hold"). */
  tag?: string;
}

interface FloatingSelectProps {
  value: string;
  placeholder: string;
  options: FloatingSelectOption[];
  onChange: (value: string) => void;
  /** Text for the top "clear" row. Omit to hide the clear row. */
  clearLabel?: string;
  emptyMessage?: string;
  /** Size of the trigger/option text. Defaults to sm. */
  size?: 'xs' | 'sm';
  /** Hide the selected checkmark in the options list and clear row. */
  hideCheck?: boolean;
  /** Do not render the black highlight on the selected option row. */
  hideSelectedHighlight?: boolean;
  /** Render trigger and option text at normal weight instead of semibold/medium. */
  weightless?: boolean;
  /** Hide the chevron (dropdown arrow) on the trigger button. */
  hideChevron?: boolean;
  className?: string;
}

interface PanelCoords {
  left: number;
  top: number;
  width: number;
  placement: 'bottom' | 'top';
  maxHeight: number;
}

const GAP = 6;
const VIEWPORT_MARGIN = 8;
const MAX_PANEL_HEIGHT = 320;

export function FloatingSelect({
  value,
  placeholder,
  options,
  onChange,
  clearLabel,
  emptyMessage,
  size = 'sm',
  hideCheck = false,
  hideSelectedHighlight = false,
  weightless = false,
  hideChevron = false,
  className,
}: FloatingSelectProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PanelCoords | null>(null);
  const [mounted, setMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setMounted(true), []);

  const selected = options.find((o) => o.value === value) ?? null;
  const textSize = size === 'xs' ? 'text-xs' : 'text-sm';

  const computeCoords = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - GAP - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - GAP - VIEWPORT_MARGIN;
    const placeBottom = spaceBelow >= Math.min(MAX_PANEL_HEIGHT, 200) || spaceBelow >= spaceAbove;
    const available = placeBottom ? spaceBelow : spaceAbove;

    setCoords({
      left: rect.left,
      top: placeBottom ? rect.bottom + GAP : rect.top - GAP,
      width: rect.width,
      placement: placeBottom ? 'bottom' : 'top',
      maxHeight: Math.max(140, Math.min(MAX_PANEL_HEIGHT, available)),
    });
  }, []);

  useLayoutEffect(() => {
    if (open) computeCoords();
  }, [open, computeCoords]);

  useEffect(() => {
    if (!open) return;

    const handleReposition = () => computeCoords();
    const handlePointer = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, computeCoords]);

  const handleSelect = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  const panel =
    open && coords && mounted
      ? createPortal(
          <div
            ref={panelRef}
            role="listbox"
            data-cashier-dropdown
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.placement === 'bottom' ? coords.top : undefined,
              bottom:
                coords.placement === 'top'
                  ? window.innerHeight - coords.top
                  : undefined,
              width: coords.width,
              maxHeight: coords.maxHeight,
              zIndex: 9999,
            }}
            className={`flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl ring-1 ring-black/5 ${
              coords.placement === 'bottom'
                ? 'origin-top animate-in fade-in-0 zoom-in-95 slide-in-from-top-1'
                : 'origin-bottom animate-in fade-in-0 zoom-in-95 slide-in-from-bottom-1'
            } duration-150`}
          >
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5 scrollbar-hide">
              {clearLabel && (
                <button
                  type="button"
                  onClick={() => handleSelect('')}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left ${textSize} ${
                    weightless ? 'font-normal' : 'font-medium'
                  } text-gray-400 transition-colors hover:bg-gray-100`}
                >
                  {clearLabel}
                  {!hideCheck && !selected && <Check className="h-4 w-4 text-black" />}
                </button>
              )}

              {options.length === 0 ? (
                <div className="px-3 py-4 text-center text-[11px] leading-relaxed text-gray-400">
                  {emptyMessage ?? 'No options available.'}
                </div>
              ) : (
                options.map((option) => {
                  const isSelected = option.value === value;
                  const showSelected = isSelected && !hideSelectedHighlight;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={option.disabled}
                      onClick={() => !option.disabled && handleSelect(option.value)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left ${textSize} transition-colors ${
                        option.disabled
                          ? 'cursor-not-allowed text-gray-300'
                          : showSelected
                          ? 'bg-black text-white'
                          : 'text-gray-800 hover:bg-gray-100'
                      }`}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className={`truncate ${weightless ? 'font-normal' : 'font-medium'}`}>{option.label}</span>
                        {option.meta && (
                          <span
                            className={`truncate text-[10px] ${
                              showSelected ? 'text-white/70' : 'text-gray-400'
                            }`}
                          >
                            {option.meta}
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {option.tag && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
                              option.disabled
                                ? 'bg-red-50 text-red-400'
                                : showSelected
                                ? 'bg-white/20 text-white'
                                : 'bg-gray-100 text-gray-500'
                            }`}
                          >
                            {option.tag}
                          </span>
                        )}
                        {!hideCheck && isSelected && <Check className="h-4 w-4" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-left ${textSize} ${
          weightless ? 'font-normal' : 'font-semibold'
        } text-black shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-black/20 ${
          open ? 'border-black ring-2 ring-black/10' : 'border-gray-300 hover:border-gray-400'
        } ${className ?? ''}`}
      >
        <span className={`truncate ${selected ? 'text-black' : 'text-gray-400'}`}>
          {selected ? selected.label : placeholder}
        </span>
        {!hideChevron && (
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-black transition-transform duration-200 ${
              open ? 'rotate-180' : ''
            }`}
          />
        )}
      </button>
      {panel}
    </>
  );
}
