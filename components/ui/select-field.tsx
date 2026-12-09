'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface SelectFieldOption {
  value: string;
  label: string;
  disabled?: boolean;
  group?: string;
}

function nodeText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (React.isValidElement(node)) {
    return nodeText((node.props as { children?: React.ReactNode }).children);
  }
  return '';
}

function extractOptions(children: React.ReactNode, group?: string): SelectFieldOption[] {
  const out: SelectFieldOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      out.push(...extractOptions((child.props as { children?: React.ReactNode }).children, group));
      return;
    }
    if (child.type === 'optgroup') {
      const p = child.props as { label?: string; children?: React.ReactNode };
      out.push(...extractOptions(p.children, p.label));
      return;
    }
    if (child.type === 'option') {
      const p = child.props as { value?: string | number; disabled?: boolean; children?: React.ReactNode };
      const label = nodeText(p.children).trim();
      const value = p.value !== undefined ? String(p.value) : label;
      out.push({ value, label: label || value, disabled: p.disabled, group });
    }
  });
  return out;
}

export interface SelectFieldProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  children?: React.ReactNode;
  options?: SelectFieldOption[];
  placeholder?: string;
}

/**
 * Add Product–styled detached dropdown matching `components/catalog/products.tsx`.
 * Drop-in replacement for native `<select>` inside modals & forms — portaled via
 * Radix Popover so menus never clip inside `overflow-hidden` / scrollable popups.
 */
export function SelectField({
  children,
  options: optionsProp,
  value,
  defaultValue,
  onChange,
  disabled,
  className,
  placeholder,
  id,
  name,
  'aria-label': ariaLabel,
}: SelectFieldProps) {
  const [open, setOpen] = React.useState(false);
  const [uncontrolled, setUncontrolled] = React.useState(
    defaultValue !== undefined ? String(defaultValue) : '',
  );

  const options = React.useMemo(
    () => (optionsProp ? optionsProp : extractOptions(children)),
    [optionsProp, children],
  );

  const currentVal = value !== undefined ? String(value) : uncontrolled;
  const selected = options.find((o) => o.value === currentVal) ?? options[0];
  const displayLabel =
    options.find((o) => o.value === currentVal)?.label ??
    placeholder ??
    selected?.label ??
    '';

  const handleSelect = (nextValue: string) => {
    if (value === undefined) setUncontrolled(nextValue);
    setOpen(false);
    onChange?.({
      target: { value: nextValue, name: name ?? '' },
      currentTarget: { value: nextValue, name: name ?? '' },
    } as React.ChangeEvent<HTMLSelectElement>);
  };

  let lastGroup: string | undefined;

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-expanded={open}
          className={cn(
            'relative w-full appearance-none rounded-lg border border-gray-200 bg-white px-3 py-2.5 pr-9 text-left text-sm font-medium text-gray-700 outline-none transition-colors focus:border-gray-400 disabled:cursor-not-allowed disabled:opacity-50',
            className,
          )}
        >
          <span className="block truncate">{displayLabel}</span>
          <ChevronDown
            className={cn(
              'pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 transition-transform',
              open && 'rotate-180',
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="scrollbar-hide z-[160] max-h-[200px] w-[var(--radix-popover-trigger-width)] min-w-[140px] overflow-y-auto rounded-lg border border-gray-200 bg-white p-0 py-1 shadow-lg"
      >
        {options.length === 0 ? (
          <div className="px-3 py-2 text-xs text-gray-400">No options</div>
        ) : (
          options.map((opt, idx) => {
            const showGroup = opt.group && opt.group !== lastGroup;
            lastGroup = opt.group;
            const isSelected = opt.value === currentVal;
            return (
              <React.Fragment key={`${opt.value}-${idx}`}>
                {showGroup && (
                  <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    {opt.group}
                  </div>
                )}
                <button
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => handleSelect(opt.value)}
                  className={cn(
                    'block w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40',
                    isSelected ? 'font-semibold text-gray-900' : 'text-gray-700',
                  )}
                >
                  {opt.label}
                </button>
              </React.Fragment>
            );
          })
        )}
      </PopoverContent>
    </Popover>
  );
}
