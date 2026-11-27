import { Children, isValidElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export function FinanceMetric({
  label,
  value,
  hint,
  delta,
  positive = true,
  icon: Icon,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  delta?: string;
  positive?: boolean;
  icon?: ComponentType<{ className?: string }>;
  className?: string;
}) {
  const trendingDown = delta?.trim().startsWith('−') || delta?.trim().startsWith('-');
  return (
    <div
      className={cn(
        'group relative flex min-h-[132px] flex-col rounded-xl border border-border bg-card p-4 shadow-sm transition-all duration-200 motion-safe:hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md dark:hover:border-indigo-900 motion-reduce:transition-none',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
        {Icon && (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground transition-colors group-hover:bg-indigo-50 group-hover:text-indigo-700 dark:group-hover:bg-indigo-950 dark:group-hover:text-indigo-300">
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        <p className="min-w-0 break-words text-[22px] font-bold leading-tight tracking-tight tabular-nums text-foreground">{value}</p>
        {delta && (
          <span
            className={cn(
              'mb-0.5 inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-1 text-[10px] font-bold tabular-nums',
              positive
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300',
            )}
          >
            {trendingDown ? <ArrowDownRight className="h-3 w-3" /> : <ArrowUpRight className="h-3 w-3" />}
            {delta}
          </span>
        )}
      </div>
      {hint && <p className="mt-auto pt-3 text-[11px] leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function FinancePanel({
  title,
  subtitle,
  action,
  children,
  className,
  bodyClassName,
  id,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cn('flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm', className)}>
      {(title || action) && (
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>}
            {subtitle && <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{subtitle}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </header>
      )}
      <div className={cn('min-h-0 flex-1', bodyClassName)}>{children}</div>
    </section>
  );
}

export function FinanceToolbar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5 shadow-sm', className)}>
      {children}
    </div>
  );
}

export function FinanceScroll({ children, className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('finance-scroll min-h-0 overflow-auto', className)}>{children}</div>;
}

export function FinanceEmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  description: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-[260px] w-full flex-col items-center justify-center px-6 py-12 text-center">
      <div className="relative flex h-16 w-16 items-center justify-center rounded-2xl border border-border bg-muted">
        <span className="absolute inset-2 rounded-xl border border-border/60" aria-hidden="true" />
        <Icon className="relative h-6 w-6 text-muted-foreground" />
      </div>
      <h3 className="mt-5 text-[15px] font-bold text-foreground">{title}</h3>
      <div className="mt-2 max-w-md text-[12px] leading-relaxed text-muted-foreground">{description}</div>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function FinanceMeter({
  value,
  max = 100,
  tone = 'indigo',
  className,
}: {
  value: number;
  max?: number;
  tone?: 'indigo' | 'emerald' | 'amber' | 'red';
  className?: string;
}) {
  const width = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const tones = {
    indigo: 'bg-indigo-600 dark:bg-indigo-400',
    emerald: 'bg-emerald-600 dark:bg-emerald-400',
    amber: 'bg-amber-500 dark:bg-amber-400',
    red: 'bg-red-600 dark:bg-red-400',
  };
  return (
    <div className={cn('h-1.5 w-24 overflow-hidden rounded-full bg-muted', className)} aria-hidden="true">
      <div className={cn('h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none', tones[tone])} style={{ width: `${width}%` }} />
    </div>
  );
}

export interface FinanceTableColumn {
  label: ReactNode;
  width: number;
  align?: 'left' | 'center' | 'right';
  headerClassName?: string;
  srLabel?: string;
}

export function FinanceTable({
  columns,
  children,
  caption,
  ariaLabel,
  empty = false,
  headerAriaHidden = true,
  className,
  bodyClassName,
}: {
  columns: FinanceTableColumn[];
  children: ReactNode;
  caption: string;
  ariaLabel: string;
  empty?: boolean;
  headerAriaHidden?: boolean;
  className?: string;
  bodyClassName?: string;
}) {
  const minWidth = columns.reduce((total, column) => total + column.width, 0);
  const colGroup = (
    <colgroup>
      {columns.map((column, index) => (
        <col key={index} style={{ width: column.width }} />
      ))}
    </colgroup>
  );
  const alignClass = (column: FinanceTableColumn) =>
    column.align === 'right' ? 'text-right' : column.align === 'center' ? 'text-center' : 'text-left';
  const hasTbody = Children.toArray(children).some(
    (child) => isValidElement(child) && child.type === 'tbody',
  );

  return (
    <div
      className={cn('inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500', className)}
      tabIndex={0}
      role="region"
      aria-label={ariaLabel}
    >
      <table
        aria-hidden={headerAriaHidden}
        role={headerAriaHidden ? undefined : 'presentation'}
        className="w-full table-fixed border-collapse text-[12px]"
        style={{ minWidth }}
      >
        {colGroup}
        <thead>
          <tr className={FINANCE_TABLE_HEAD}>
            {columns.map((column, index) => (
              <th
                key={index}
                scope="col"
                className={cn('whitespace-nowrap px-3 py-3 font-normal', alignClass(column), index === 0 && 'pl-4', column.headerClassName)}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
      </table>
      <div
        className={cn('inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto', bodyClassName)}
        style={{ minWidth }}
      >
        <table
          className={cn('w-full table-fixed border-collapse text-[12px]', empty && 'h-full')}
          style={{ minWidth }}
        >
          <caption className="sr-only">{caption}</caption>
          {colGroup}
          <thead className="sr-only">
            <tr>
              {columns.map((column, index) => (
                <th key={index} scope="col" className={alignClass(column)}>
                  {column.srLabel ?? (typeof column.label === 'string' ? column.label : '')}
                </th>
              ))}
            </tr>
          </thead>
          {hasTbody ? children : <tbody>{children}</tbody>}
        </table>
      </div>
    </div>
  );
}

export const FINANCE_TABLE_HEAD = 'border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] font-normal text-white/90 shadow-sm';
export const FINANCE_TABLE_ROW = 'group border-b border-gray-100 transition-colors hover:bg-gray-50 dark:border-border dark:hover:bg-muted/60';
export const FINANCE_TABLE_CELL = 'px-3 py-3 align-middle text-[12px] font-normal';
