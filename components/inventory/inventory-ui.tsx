'use client';

// Shared building blocks for the Inventory module. Built from scratch on top of
// Tailwind + Lucide (no shadcn) to match the clean white professional theme in
// the module spec: white cards, subtle borders, rounded corners, quiet 150ms
// transitions, and small uppercase labels.

import { useEffect, useRef, useState, useCallback, createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { X, Star, Minus, Plus, CheckCircle2, AlertCircle, Info, Package, Settings2, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DateField } from '@/components/ui/date-field';
import { SelectField } from '@/components/ui/select-field';
import { formatMoney } from '@/lib/pos-store';

/* ----------------------------- Tab navigation ----------------------------- */

// The Inventory page owns which sub-tab is active. Child tab components can jump
// the user to a related tab (e.g. Low Stock -> Restock Requests) by firing this
// event; the page listens for it and switches. Safe no-op anywhere the page
// isn't mounted (e.g. the embedded admin panel), so links never dead-end.
export const INVENTORY_TAB_EVENT = 'pos:inventory-tab';

export function goToInventoryTab(tab: string) {
  window.dispatchEvent(new CustomEvent(INVENTORY_TAB_EVENT, { detail: tab }));
}

/** Small forward/related link used at workflow hand-off points between tabs. */
export function TabLink({
  onClick,
  children,
  className = '',
}: {
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-600 transition-colors duration-150 hover:border-gray-300 hover:bg-gray-50 hover:text-gray-900 ${className}`}
    >
      {children}
    </button>
  );
}

/* ------------------------------ Filter select ------------------------------ */

/**
 * Detached dropdown used by the toolbar cards. A native `<select>` is painted by
 * the operating system (a solid blue block on Windows), which is why every toolbar
 * in this app renders its own list — this is the one owner of that control.
 */
export function FilterSelect({
  value,
  options,
  onChange,
  width = 'min-w-[12rem]',
  ariaLabel,
}: {
  value: string;
  options: { key: string; label: string }[];
  onChange: (key: string) => void;
  width?: string;
  ariaLabel?: string;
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

  const current = options.find((o) => o.key === value);
  return (
    <div className={`relative ${width}`} ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={ariaLabel}
        aria-expanded={open}
        className="relative w-full min-w-0 appearance-none rounded-lg border border-gray-200 bg-white py-[8px] pl-3 pr-9 text-left text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
      >
        {current?.label ?? value}
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg [&::-webkit-scrollbar]:hidden">
          {options.map((o) => (
            <button
              key={o.key}
              type="button"
              onClick={() => {
                onChange(o.key);
                setOpen(false);
              }}
              className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                value === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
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

/* -------------------------------- Currency -------------------------------- */

// Both formatters delegate to the single money formatter in pos-store, which
// reads the live Settings ▸ Taxes currency on every call — so changing it
// re-labels the next render anywhere in the app, with no second copy of the
// symbol to drift and no reload needed.
export const money = (n: number) => formatMoney(n);

export const moneyExact = (n: number) => formatMoney(n, true);

/* -------------------------------- Buttons --------------------------------- */

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BTN: Record<Variant, string> = {
  primary: 'bg-black text-white hover:bg-gray-800 shadow-sm',
  secondary: 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-50',
  ghost: 'text-gray-400 hover:text-gray-900 hover:bg-gray-50',
  danger: 'bg-red-50 text-red-600 border border-red-100 hover:bg-red-100',
};

export function Button({
  variant = 'primary',
  className = '',
  children,
  ...props
}: { variant?: Variant } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-[12px] font-normal transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${BTN[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function IconButton({
  className = '',
  children,
  label,
  ...props
}: { label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100 [&_svg]:h-[15px] [&_svg]:w-[15px] ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

/* --------------------------- Table action column -------------------------- */

// Premium, consistent styling for the "Actions" column across every inventory
// table. The header uses a small settings glyph + label so the column reads as
// deliberate rather than an unlabelled gap; the buttons are uniform icon chips
// with tone variants and built-in tooltips.

// Header label — drop inside the last <th> of a table head. Adapts to the dark
// gradient header (white text) by default.
export function ActionHeaderLabel({
  label = 'Actions',
  className = '',
}: { label?: string; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <Settings2 className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
      {label}
    </span>
  );
}

// Cell wrapper — right-aligned row of action chips that fades up on row hover.
export function ActionCell({
  children,
  className = '',
  alwaysVisible = false,
}: { children: React.ReactNode; className?: string; alwaysVisible?: boolean }) {
  return (
    <div
      className={`flex items-center justify-end gap-0.5 pr-3 transition-opacity duration-150 ${
        alwaysVisible ? '' : 'opacity-60 group-hover:opacity-100'
      } ${className}`}
    >
      {children}
    </div>
  );
}

// Borderless icon-chip tones, matching the Stock Levels action column: quiet by
// default, with a soft tinted background on hover keyed to the action's intent.
const ACTION_TONE = {
  default: 'text-gray-900 hover:bg-gray-100',
  primary: 'bg-gray-900 text-white hover:bg-black',
  success: 'text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700',
  danger: 'text-gray-500 hover:bg-red-50 hover:text-red-600',
} as const;

// Uniform premium icon button for table action columns. Icon-only by default
// with an accessible label + native tooltip; pass `children` text to render a
// labelled pill for primary actions.
export function ActionIconBtn({
  label,
  tone = 'default',
  children,
  className = '',
  ...props
}: {
  label: string;
  tone?: keyof typeof ACTION_TONE;
  children: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-bold transition-colors duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:h-[15px] [&_svg]:w-[15px] ${ACTION_TONE[tone]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

/* --------------------------------- Labels --------------------------------- */

export function FieldLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('mb-1 block text-[10px] font-semibold uppercase tracking-widest text-gray-500', className)}>
      {children}
    </span>
  );
}

const FIELD =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-[12px] font-normal text-gray-900 placeholder:text-gray-400 transition-all duration-150 focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/5';

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  if (props.type === 'date') {
    return (
      <DateField
        id={props.id}
        value={typeof props.value === 'string' ? props.value : ''}
        onChange={(iso) => {
          props.onChange?.({
            target: { value: iso },
            currentTarget: { value: iso },
          } as React.ChangeEvent<HTMLInputElement>);
        }}
        placeholder={props.placeholder ?? 'Pick a date'}
        ariaLabel={props['aria-label']}
        className={props.className}
        disabled={props.disabled}
        min={typeof props.min === 'string' ? props.min : undefined}
        max={typeof props.max === 'string' ? props.max : undefined}
      />
    );
  }
  return <input {...props} className={cn(FIELD, props.className)} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${FIELD} resize-none ${props.className ?? ''}`} rows={3} {...props} />;
}

export function Select({
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <SelectField {...props}>{children}</SelectField>;
}

/* -------------------------------- Badges ---------------------------------- */

export function Badge({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-md px-2.5 py-1 text-[12px] font-normal ${className}`}
    >
      {children}
    </span>
  );
}

export const STATUS_BADGE: Record<string, string> = {
  'In Stock': 'bg-emerald-100 text-emerald-700',
  'Low Stock': 'bg-amber-100 text-amber-700',
  'Out of Stock': 'bg-red-100 text-red-700',
  Expired: 'rounded-sm bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
};

export const PO_BADGE: Record<string, string> = {
  Draft: 'bg-gray-500 text-white',
  Sent: 'bg-blue-600 text-white',
  Acknowledged: 'bg-amber-500 text-white',
  'Partially Received': 'bg-orange-500 text-white',
  Received: 'bg-emerald-600 text-white',
  'Over Received': 'bg-orange-600 text-white',
  Cancelled: 'bg-red-600 text-white',
};

export const RESTOCK_BADGE: Record<string, string> = {
  Requested: 'rounded-sm bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  Approved: 'bg-blue-100 text-blue-700',
  Ordered: 'bg-indigo-100 text-indigo-700',
  'Partially Received': 'bg-amber-100 text-amber-700',
  Received: 'bg-emerald-100 text-emerald-700',
  'Over Fulfilled': 'bg-orange-100 text-orange-700',
  Cancelled: 'bg-red-100 text-red-700',
};

export const CONDITION_BADGE: Record<string, string> = {
  Good: 'bg-emerald-100 text-emerald-700',
  Damaged: 'bg-red-100 text-red-700',
  Partial: 'bg-amber-100 text-amber-700',
};

export const EXPENSE_BADGE: Record<string, string> = {
  Rent: 'bg-violet-100 text-violet-700',
  Utilities: 'bg-blue-100 text-blue-700',
  Supplies: 'bg-emerald-100 text-emerald-700',
  Maintenance: 'bg-amber-100 text-amber-700',
  Marketing: 'bg-pink-100 text-pink-700',
  Payroll: 'rounded-sm bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  Insurance: 'bg-cyan-100 text-cyan-700',
  Other: 'rounded-sm bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
};

export const EXPENSE_STATUS_BADGE: Record<string, string> = {
  Paid: 'bg-emerald-100 text-emerald-700',
  Pending: 'bg-amber-100 text-amber-700',
  Overdue: 'bg-red-100 text-red-700',
};

export const WASTAGE_BADGE: Record<string, string> = {
  Expired: 'bg-red-100 text-red-700',
  Damaged: 'bg-orange-100 text-orange-700',
  Spillage: 'bg-amber-100 text-amber-700',
  Overproduction: 'bg-blue-100 text-blue-700',
  'Theft/Loss': 'bg-purple-100 text-purple-700',
  'Staff Meal/Comp': 'bg-cyan-100 text-cyan-700',
  Other: 'rounded-sm bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
};

export const CATEGORY_BADGE = 'rounded-sm bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15';

/* -------------------------------- Summary --------------------------------- */

export function SummaryCard({
  label,
  value,
  hint,
  danger = false,
  icon: Icon,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  danger?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex flex-col rounded-2xl border border-gray-200 bg-white p-4 shadow-sm transition-all duration-150 hover:shadow-md">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">{label}</span>
        {Icon && <Icon className="h-4 w-4 text-gray-300" />}
      </div>
      <span className={`mt-2 text-2xl font-bold tracking-tight ${danger ? 'text-red-600' : 'text-gray-900'}`}>
        {value}
      </span>
      {hint && <span className="mt-1 text-xs text-gray-400">{hint}</span>}
    </div>
  );
}

/* --------------------------------- Card ----------------------------------- */

export function Card({ children, className = '', style }: { children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <div className={`rounded-2xl border border-gray-200 bg-white shadow-sm transition-all duration-150 hover:shadow-md ${className}`} style={style}>
      {children}
    </div>
  );
}

/* --------------------------------- Rating --------------------------------- */

export function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`h-3.5 w-3.5 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-gray-200'}`}
        />
      ))}
    </span>
  );
}

/* -------------------------------- Sparkline ------------------------------- */

export function Sparkline({ data }: { data: number[] }) {
  const max = Math.max(...data, 1);
  return (
    <div className="flex h-10 items-end gap-1">
      {data.map((v, i) => (
        <div key={i} className="flex-1 rounded-sm bg-gray-100" style={{ height: '100%' }}>
          <div
            className="w-full rounded-sm bg-gray-900"
            style={{ height: `${(v / max) * 100}%`, marginTop: `${100 - (v / max) * 100}%` }}
          />
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------- Bar ----------------------------------- */

export function MiniBar({ value, max }: { value: number; max: number }) {
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-gray-200">
      <div className="h-full rounded-full bg-gray-900" style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
    </div>
  );
}

/* -------------------------------- Stepper --------------------------------- */

export function NumberStepper({
  value,
  onChange,
  step = 1,
  min,
  max,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
}) {
  const clamp = (v: number) => {
    let n = v;
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    return n;
  };
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChange(clamp(+(value - step).toFixed(2)))}
        className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 text-gray-600 transition-colors hover:bg-gray-50"
      >
        <Minus className="h-4 w-4" />
      </button>
      <input
        type="number"
        value={value}
        onChange={(e) => onChange(clamp(Number(e.target.value)))}
        className={`${FIELD} text-center`}
      />
      <button
        type="button"
        onClick={() => onChange(clamp(+(value + step).toFixed(2)))}
        className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 text-gray-600 transition-colors hover:bg-gray-50"
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

/* --------------------------------- Toggle --------------------------------- */

export function Toggle({ checked, onChange, label, activeClassName = 'bg-gray-900' }: { checked: boolean; onChange: (v: boolean) => void; label?: string; activeClassName?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none ${checked ? activeClassName : 'bg-gray-300'}`}
    >
      <span className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition duration-200 ease-in-out ${checked ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
    </button>
  );
}

/* --------------------------------- Modal ---------------------------------- */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  children,
  // Kept for API compatibility, but every inventory pop-up now shares one fixed
  // footprint matching the New Product screen, so this prop is intentionally
  // ignored for the shell width.
  maxWidth,
  footer,
  panelClassName,
  bodyClassName,
  titleClassName,
  footerClassName,
  headerAction,
  hideCloseButton,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  maxWidth?: string;
  footer?: React.ReactNode;
  panelClassName?: string;
  bodyClassName?: string;
  titleClassName?: string;
  footerClassName?: string;
  // Optional control rendered in the header to the LEFT of the close button.
  headerAction?: React.ReactNode;
  // When true, hides the header close (X) button. Dismiss still works via Esc / backdrop.
  hideCloseButton?: boolean;
  }) {
  void maxWidth;
  useEscToClose(open, onClose);
  if (!open) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-gray-900/40 backdrop-blur-[1px]" onClick={onClose} />
        {/* Uniform fixed footprint for every inventory pop-up: same 880x640 shell
            (capped to the viewport) and the same black header as the New Product screen. */}
        <div role="dialog" aria-modal="true" className={`relative z-10 flex h-[640px] max-h-[calc(100vh-2rem)] w-[880px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl${panelClassName ? ` ${panelClassName}` : ''}`}>
          <div className="flex items-center justify-between bg-black px-6 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-white ring-1 ring-white/15">
                {icon ?? <Package className="h-5 w-5" />}
              </div>
              <div>
                <h2 className={cn('text-base font-bold text-white text-balance', titleClassName)}>{title}</h2>
                {subtitle && <p className="text-xs text-gray-300">{subtitle}</p>}
              </div>
            </div>
            <div className="flex items-center gap-1">
              {headerAction}
              {!hideCloseButton && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  title="Close"
                  className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              )}
            </div>
          </div>
          <div className={`inv-scroll min-h-0 flex-1 px-6 py-5 ${bodyClassName ?? 'overflow-y-auto'}`}>{children}</div>
          {footer && <div className={cn('flex items-center justify-end gap-2.5 border-t border-gray-100 px-6 py-4 [&_button]:h-auto [&_button]:rounded-md [&_button]:px-4 [&_button]:py-2 [&_button]:!text-xs [&_button]:!font-[500]', footerClassName)}>{footer}</div>}
        </div>
      </div>
    </Portal>
  );
}

/* --------------------------------- Drawer --------------------------------- */

export function Drawer({
  open,
  onClose,
  title,
  children,
  width = 'w-[420px]',
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  width?: string;
  footer?: React.ReactNode;
}) {
  useEscToClose(open, onClose);
  if (!open) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-[100]">
        <div className="absolute inset-0 bg-gray-900/40 backdrop-blur-[1px]" onClick={onClose} />
        <div role="dialog" aria-modal="true" className={`absolute right-0 top-0 flex h-full max-w-[92vw] ${width} flex-col overflow-hidden bg-white shadow-2xl`}>
          <div className="flex items-center justify-between bg-black px-6 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white ring-1 ring-white/15">
                <Package className="h-5 w-5" />
              </div>
              <div className="min-w-0 text-base font-bold text-white">{title}</div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="inv-scroll flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-3">{footer}</div>}
        </div>
      </div>
    </Portal>
  );
}

/* -------------------------------- Stepper --------------------------------- */

export function Timeline({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex flex-col gap-0">
      {steps.map((step, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={step} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold ${
                  done ? 'bg-emerald-500 text-white' : active ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-400'
                }`}
              >
                {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
              </span>
              {i < steps.length - 1 && <span className={`w-0.5 flex-1 ${done ? 'bg-emerald-300' : 'bg-gray-200'}`} style={{ minHeight: 20 }} />}
            </div>
            <span className={`pb-5 pt-0.5 text-sm ${active ? 'font-bold text-gray-900' : done ? 'text-gray-700' : 'text-gray-400'}`}>{step}</span>
          </li>
        );
      })}
    </ol>
  );
}

/* --------------------------------- Empty ---------------------------------- */

export function EmptyPanel({
  icon: Icon,
  title,
  hint,
  tone = 'gray',
  row,
}: {
  /** Ignored when `row` is set — a table's empty state carries no artwork. */
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  /** Ignored when `row` is set. */
  hint?: string;
  tone?: 'gray' | 'emerald';
  /** The quiet one-line empty state every ERP table shares (Stock Levels set the
   *  pattern): no plate, no second sentence, centred inside the cell. */
  row?: boolean;
}) {
  if (row) return <p className="text-center text-[11px] font-medium text-slate-500">{title}</p>;
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      {Icon && <Icon className={`h-8 w-8 ${tone === 'emerald' ? 'text-emerald-500' : 'text-gray-300'}`} />}
      <p className={`mt-3 text-sm ${tone === 'emerald' ? 'text-gray-500' : 'text-gray-400'}`}>{title}</p>
      {hint && <p className="mt-1 max-w-sm text-xs text-gray-400 text-pretty">{hint}</p>}
    </div>
  );
}

/* ---------------------------------- Toast --------------------------------- */

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; kind: ToastKind; message: string }
interface ToastCtx { push: (message: string, kind?: ToastKind) => void }

const ToastContext = createContext<ToastCtx | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  return ctx ?? { push: () => {} };
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const idRef = useRef(0);

  const push = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = ++idRef.current;
    setItems((prev) => [...prev, { id, kind, message }]);
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 4000);
  }, []);

  const ICON = { success: CheckCircle2, error: AlertCircle, info: Info };
  const TONE = {
    success: 'border-emerald-200 text-emerald-700',
    error: 'border-red-200 text-red-700',
    info: 'border-gray-200 text-gray-700',
  };

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <Portal>
        <div className="fixed bottom-5 right-5 z-[200] flex flex-col gap-2">
          {items.map((t) => {
            const Icon = ICON[t.kind];
            return (
              <div
                key={t.id}
                className={`flex items-center gap-2 rounded-xl border bg-white px-4 py-3 text-sm font-semibold shadow-lg ${TONE[t.kind]}`}
              >
                <Icon className="h-4 w-4" />
                {t.message}
              </div>
            );
          })}
        </div>
      </Portal>
    </ToastContext.Provider>
  );
}

/* -------------------------------- Internals ------------------------------- */

function Portal({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(children, document.body);
}

function useEscToClose(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
}
