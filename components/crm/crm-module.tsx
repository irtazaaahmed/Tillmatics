'use client';

/**
 * CRM (Customer Relationship Management) module for BistroOS.
 * Single-file, local-state-only. Pure custom components + Lucide icons.
 * Three sub-tabs: Segments, Customers, Credit Ledger.
 * The Segments tab is a four-view page (grid / new / rules / members).
 * Cross-tab integration: segment auto-assign, and credit transactions update the
 * customer balance, with segment matching calculated from live rows.
 */

import { useMemo, useState, useCallback, useEffect, useRef, Fragment } from 'react';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { registerExportProvider } from '@/lib/csv-export';
import {
  User,
  Users,
  BookOpen,
  Plus,
  Pencil,
  Eye,
  X,
  Check,
  ChevronDown,
  Phone,
  Send,
  Star,
  Search,
  Zap,
  AlertTriangle,
  CheckCircle,
  MoreHorizontal,
  MoreVertical,
  Ban,
  Gift,
  CreditCard,
  LayoutGrid,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAdminSidebarPreference } from '@/hooks/useAdminSidebarPreference';
import { StatCard } from '@/components/reports/report-ui';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Legend, Tooltip } from 'recharts';
import { GRID_STROKE, AXIS_TICK, AXIS_LINE, TOOLTIP_LINE_CURSOR, ChartTooltip, renderLegend } from '@/components/reports/chart-ui';

import {
  useCustomers,
  useCustomer,
  useSegments,
  useCreditTransactions,
  addCreditTransaction as storeAddCreditTransaction,
  upsertCustomer as storeUpsertCustomer,
  updateCustomer as storeUpdateCustomer,
  deleteCustomer as storeDeleteCustomer,
  setSegmentsList,
  normalizePhone,
  DEFAULT_CREDIT_LIMIT,
  getCustomers,
  settleCustomerBill,
  creditInvoiceRows,
  creditLedgerLines,
  type Customer,
  type Segment,
  type CreditTransaction,
  type SegmentType,
  type CustomerStatus,
  type CreditType,
  type SegmentRule,
  type SegmentDefType,
} from '@/lib/crm-store';
import { getCurrency, usePosOrders, setOrders as setPosOrders, getOrders, type PosOrder } from '@/lib/pos-store';
import { actorName } from '@/lib/session-store';

const TODAY = '2026-08-09';

const STAFF = ['Priya', 'Sam', 'Aisha', 'Manager'];

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   HELPERS
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

const money = (n: number) =>
  `${getCurrency().symbol} ${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;

/** Customer phone attached to a POS order, across every order type. */
const posPhoneOf = (o: PosOrder): string | undefined =>
  ((o as unknown as { customerPhone?: string }).customerPhone || o.dineInPhone || (o as unknown as { deliveryPhone?: string }).deliveryPhone || (o as unknown as { takeawayPhone?: string }).takeawayPhone) || undefined;

const SEGMENT_COLORS: Record<string, string> = {
  VIP: '#7c3aed',
  Regular: '#2563eb',
  New: '#10b981',
  'At Risk': '#f59e0b',
  Lost: '#6b7280',
  Corporate: '#0891b2',
  Family: '#db2777',
  Custom: '#111111',
};

function relativeDate(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const then = new Date(dateStr).getTime();
  const now = new Date(TODAY).getTime();
  const days = Math.round((now - then) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} week${Math.floor(days / 7) > 1 ? 's' : ''} ago`;
  if (days < 365) return `${Math.floor(days / 30)} month${Math.floor(days / 30) > 1 ? 's' : ''} ago`;
  return `${Math.floor(days / 365)} year${Math.floor(days / 365) > 1 ? 's' : ''} ago`;
}

/** Days since the customer last ordered; null when there is no recorded order. */
function daysSinceLastOrder(c: Customer): number | null {
  if (!c.lastOrderDate || c.lastOrderDate === 'Never') return null;
  const then = new Date(c.lastOrderDate).getTime();
  if (isNaN(then)) return null;
  return Math.round((new Date(TODAY).getTime() - then) / 86400000);
}

function compareNumbers(field: number, operator: SegmentRule['operator'], num: number): boolean {
  if (operator === '>') return field > num;
  if (operator === '<') return field < num;
  if (operator === '>=') return field >= num;
  if (operator === '<=') return field <= num;
  if (operator === '==') return field === num;
  return false;
}

/** Evaluate a single rule against a customer. */
function matchesRule(c: Customer, rule: SegmentRule): boolean {
  const v = rule.value;
  switch (rule.field) {
    case 'totalSpent':
    case 'totalOrders':
    case 'averageOrderValue':
    case 'loyaltyPoints':
      return compareNumbers(c[rule.field] as number, rule.operator, Number(v));
    // 'lastOrderDate' compares days since the last order, so the value is a day count.
    case 'lastOrderDate': {
      const days = daysSinceLastOrder(c);
      return days === null ? false : compareNumbers(days, rule.operator, Number(v));
    }
    case 'city':
      return rule.operator === '==' ? c.city === v : String(c.city).toLowerCase().includes(String(v).toLowerCase());
    case 'tags':
      return c.tags.some((t) => t.toLowerCase() === String(v).toLowerCase());
    default:
      return false;
  }
}

/**
 * Auto-segment a customer: first matching autoAssign segment (whose type maps
 * to a Customer segment) wins; otherwise default to 'Regular'.
 */
function autoSegment(c: Customer, segments: Segment[]): SegmentType {
  const validTypes: SegmentType[] = ['VIP', 'Regular', 'New', 'At Risk', 'Lost'];
  for (const seg of segments) {
    if (!seg.autoAssign) continue;
    if (!validTypes.includes(seg.type as SegmentType)) continue;
    if (seg.rules.length > 0 && seg.rules.every((r) => matchesRule(c, r))) {
      return seg.type as SegmentType;
    }
  }
  return 'Regular';
}

function initials(name: string): string {
  return name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   UI PRIMITIVES
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

function Avatar({ name, initials: init, size = 44, color }: { name: string; initials?: string; size?: number; color?: string }) {
  const text = init ?? initials(name);
  return (
    <span
      className="inline-flex flex-shrink-0 items-center justify-center rounded-full bg-gray-200 font-semibold text-gray-700"
      style={{ width: size, height: size, fontSize: size * 0.36, backgroundColor: color ? `${color}22` : undefined, color: color || undefined }}
      aria-hidden="true"
    >
      {text}
    </span>
  );
}

function Badge({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 font-normal ${className} text-[12px]`}>
      {children}
    </span>
  );
}

function SegmentBadge({ segment, className = '' }: { segment: string; className?: string }) {
  const color = SEGMENT_COLORS[segment] ?? '#111111';
  return (
    <span
      className={`inline-flex items-center rounded-sm px-2 py-1 text-[12px] font-normal ${className}`}
      style={{ backgroundColor: color, color: '#fff' }}
    >
      {segment}
    </span>
  );
}

function StatusDot({ status }: { status: CustomerStatus }) {
  const map: Record<CustomerStatus, string> = { Active: 'bg-emerald-500', Inactive: 'bg-gray-300', Blacklisted: 'bg-red-500' };
  return <span className={`inline-block h-2.5 w-2.5 rounded-full ${map[status]}`} title={status} />;
}

function Button({
  children,
  onClick,
  variant = 'primary',
  size = 'md',
  type = 'button',
  className = '',
  disabled,
  title,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md';
  type?: 'button' | 'submit';
  className?: string;
  disabled?: boolean;
  title?: string;
}) {
  const variants: Record<string, string> = {
    primary: 'bg-gray-900 text-white hover:bg-gray-800',
    secondary: 'bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200',
    ghost: 'text-gray-400 hover:text-gray-900 hover:bg-gray-50',
    danger: 'bg-red-50 text-red-600 border border-red-100 hover:bg-red-100',
    success: 'bg-emerald-50 text-emerald-700 border border-emerald-100 hover:bg-emerald-100',
  };
  const sizes = { sm: 'px-2.5 py-1.5 text-xs', md: 'px-3.5 py-2 text-[13px]' };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn('inline-flex items-center justify-center gap-1.5 rounded-xl font-bold transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-50', variants[variant], sizes[size], className)}
    >
      {children}
    </button>
  );
}

function IconButton({ children, onClick, title, className = '' }: { children: React.ReactNode; onClick?: () => void; title: string; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={cn('inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 transition-all duration-150 hover:bg-gray-100 hover:text-gray-900', className)}
    >
      {children}
    </button>
  );
}

function Label({ children, className }: { children: React.ReactNode; className?: string }) {
  return <label className={cn('mb-1 block text-[11px] font-semibold uppercase tracking-widest text-gray-500', className)}>{children}</label>;
}

/* Wallet icon — stroke style matching the original lucide wallet the user approved */
function WalletIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M19 7V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2H6a2 2 0 0 1-2-2" />
      <circle cx="16" cy="16" r="1" />
    </svg>
  );
}

function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-gray-900 outline-none transition-all duration-150 placeholder:text-gray-400 focus:border-gray-900 ${props.className ?? ''} text-[13px]`}
    />
  );
}

function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full rounded-xl border border-gray-200 bg-white px-3 py-2 leading-relaxed text-gray-900 outline-none transition-all duration-150 placeholder:text-gray-400 focus:border-gray-900 ${props.className ?? ''} text-[13px]`}
    />
  );
}

function Select({ value, onChange, options, className = '' }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handle = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [open]);

  const selected = options.find((o) => o.value === value)?.label ?? value;
  return (
    <div className={`relative ${className}`} ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative w-full min-w-0 appearance-none rounded-lg border border-gray-200 bg-white py-[8px] pl-3 pr-9 text-left text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
      >
        {selected}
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
              className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${o.value === value ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2"
      aria-pressed={checked}
    >
      <span className={`relative h-5 w-9 rounded-full transition-colors duration-150 ${checked ? 'bg-gray-900' : 'bg-gray-200'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all duration-150 ${checked ? 'left-4' : 'left-0.5'}`} />
      </span>
      {label && <span className="text-[13px] text-gray-700">{label}</span>}
    </button>
  );
}

function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
      <div className="h-full rounded-full bg-gray-900 transition-all duration-150" style={{ width: `${pct}%` }} />
    </div>
  );
}

function Modal({ open, onClose, title, children, maxWidth = 'max-w-md', className, header, bodyClassName }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; maxWidth?: string; className?: string; header?: React.ReactNode; bodyClassName?: string }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      {/* Border lives in the default branch: the Customer window passes className and drops the ring. */}
      <div className={`relative z-10 flex flex-col overflow-hidden rounded-2xl bg-white shadow-xl ${className ?? `w-full ${maxWidth} max-h-[88vh] border border-gray-200`}`}>
        {header ?? (
          <div className="flex shrink-0 items-center justify-between border-b border-gray-200 px-5 py-4">
            <h3 className="text-[15px] font-bold text-gray-900">{title}</h3>
            <IconButton title="Close" onClick={onClose}><X className="h-4 w-4" /></IconButton>
          </div>
        )}
        <div className={cn('min-h-0 flex-1 overflow-y-auto p-5', bodyClassName)}>{children}</div>
      </div>
    </div>
  );
}

function Drawer({ open, onClose, width = 'w-[480px]', side = 'right', floating = false, floatingLeft = 272, children }: { open: boolean; onClose: () => void; width?: string; side?: 'left' | 'right'; floating?: boolean; floatingLeft?: number; children: React.ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!floating) return;
    const el = panelRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      const s = Math.min(Math.max(Math.min(r.width / 450, r.height / 700), 0.8), 1.15);
      setZoom(Math.round(s * 100) / 100);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [floating, open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      {/* floating: mirrors the cashier screen's History drawer shell (left, rounded, inset from edges).
          `floatingLeft` tracks the admin sidebar width so the drawer always lines up
          vertically with the header's left edge in BOTH expanded and collapsed states. */}
      <div
        ref={panelRef}
        className={`absolute flex flex-col bg-white shadow-2xl ${
          floating
            ? 'crm-floating-drawer left-0 top-0 overflow-hidden transform transition-all duration-300 ease-out drawer-slide-in'
            : `${side === 'left' ? 'left-0' : 'right-0'} top-0 h-full ${width} max-w-full flex-col border-l border-gray-200`
        }`}
        style={floating ? { width: 'min(450px, calc(100vw - 292px))', height: 'calc(100vh - 89px - 1rem)', marginTop: '89px', marginLeft: `${floatingLeft}px`, borderRadius: '8px', overflow: 'hidden' } : undefined}
      >
        {floating && (
          <style>{`@keyframes slideInFromLeft { from { transform: translateX(-100%); } to { transform: translateX(0); } } .drawer-slide-in { animation: slideInFromLeft 0.3s ease-out; } @media (max-width: 767px) { .crm-floating-drawer { left: 8px !important; margin-left: 0 !important; width: calc(100vw - 16px) !important; } }`}</style>
        )}
        {floating ? (
          <div className="flex h-full min-h-0 flex-col" style={{ zoom }}>
            {children}
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

interface Toast {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
}

function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed bottom-6 right-6 z-[60] flex flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-center gap-2 rounded-xl border bg-white px-4 py-3 text-[13px] font-semibold shadow-lg"
          style={{
            borderColor: t.tone === 'error' ? '#fecaca' : t.tone === 'success' ? '#a7f3d0' : '#e5e7eb',
          }}
        >
          {t.tone === 'success' && <CheckCircle className="h-4 w-4 text-emerald-500" />}
          {t.tone === 'error' && <AlertTriangle className="h-4 w-4 text-red-500" />}
          {t.tone === 'info' && <Zap className="h-4 w-4 text-gray-500" />}
          <span className="text-gray-800">{t.message}</span>
          <button onClick={() => onDismiss(t.id)} className="ml-2 text-gray-300 hover:text-gray-600">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

function EmptyState({ icon: Icon, title, hint, className = '' }: { icon: React.ComponentType<{ className?: string }>; title: string; hint: string; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 bg-white py-16 text-center', className)}>
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gray-100">
        <Icon className="h-6 w-6 text-gray-400" />
      </div>
      <h3 className="mt-3 text-[14px] font-bold text-gray-900">{title}</h3>
      <p className="mt-1 max-w-xs text-[12px] text-gray-500">{hint}</p>
    </div>
  );
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   MAIN MODULE
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

const SUB_TABS = [
  { id: 'segments', label: 'Segments', icon: LayoutGrid },
  { id: 'customers', label: 'Customers', icon: User },
  { id: 'credit-ledger', label: 'Credit Ledger', icon: BookOpen },
] as const;

type SubTabId = (typeof SUB_TABS)[number]['id'];

export default function CRMModule({ initialTab = 'customers', range }: { initialTab?: SubTabId; range?: RangeId }) {
  const [activeTab, setActiveTab] = useState<SubTabId>(initialTab);
  const [prevInitialTab, setPrevInitialTab] = useState(initialTab);
  if (initialTab !== prevInitialTab) {
    setPrevInitialTab(initialTab);
    setActiveTab(initialTab);
  }

  // Shared state — single source of truth across POS and CRM.
  const customers = useCustomers();
  const segments = useSegments();
  const transactions = useCreditTransactions();

  // Toasts — disabled: no CRM toast notifications.
  const [toasts, setToasts] = useState<Toast[]>([]);
  const pushToast = useCallback((_message: string, _tone?: Toast['tone']) => {}, []);
  const dismissToast = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));

  // Drawer that can be opened from any tab (customer detail).
  const [drawerCustomerId, setDrawerCustomerId] = useState<number | null>(null);
  const [drawerInitialTab, setDrawerInitialTab] = useState<CustomerDrawerTab>('overview');
  const openCustomer = (id: number, tab: CustomerDrawerTab = 'overview') => {
    setDrawerCustomerId(id);
    setDrawerInitialTab(tab);
  };

  /* â”€â”€ Cross-tab mutations â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

  const setCustomers = useCallback((updater: React.SetStateAction<Customer[]>) => {
    if (typeof updater === 'function') {
      const current = getCustomers();
      const next = updater(current);
      next.forEach((c) => {
        const old = current.find((o) => o.id === c.id);
        if (!old || JSON.stringify(old) !== JSON.stringify(c)) {
          storeUpdateCustomer(c.id, c);
        }
      });
    }
  }, []);

  const setTransactions = useCallback((_updater: React.SetStateAction<CreditTransaction[]>) => {
    // Transactions are managed via addCreditTransaction
  }, []);

  // Segments live in the store; the Segments tab is the only write path.
  const setSegments = useCallback((updater: React.SetStateAction<Segment[]>) => {
    setSegmentsList((prev) => (typeof updater === 'function' ? (updater as (p: Segment[]) => Segment[])(prev) : updater));
  }, []);

  // Apply a credit transaction: records the ledger row and, for bulk
  // "Payment Received" entries (no specific order), settles the customer's
  // whole outstanding bill via the shared settleCustomerBill helper (FIFO
  // oldest-first + ledger rows + excess as prepaid credit). The updated order
  // statuses are written back through setPosOrders, so the Credit Ledger tab
  // and the Order History drawer always agree after a bulk payment.
  const addTransaction = useCallback(
    (customerId: number, type: CreditType, amount: number, description: string, orderId: number | null, staffName: string): boolean => {
      if (type === 'Payment Received' && orderId == null && amount > 0) {
        const { result, settled } = settleCustomerBill({
          customerId,
          orders: getOrders(),
          amount,
          staffName,
          description,
        });
        if (result.allocations.length > 0) {
          setPosOrders(result.updatedOrders);
        }
        return settled || result.excess > 0;
      }

      // Default path: simple ledger row, no order mutation. The store returns
      // undefined when the write is rejected (credit limit / blacklisted) —
      // callers must know so they don't toast success for a dropped row.
      return !!storeAddCreditTransaction({
        customerId,
        type,
        amount,
        description,
        orderId,
        staffName,
      });
    },
    [],
  );

  // Upsert a customer, then re-run auto-segment.
  const saveCustomer = useCallback(
    (data: Customer) => {
      const withSegment = {
        ...data,
        segment: data.status === 'Blacklisted' ? ('Lost' as SegmentType) : autoSegment(data, segments),
      };
      // Upsert matches on phone, so editing an existing record's number would
      // insert a second customer and leave the original untouched.
      if (customers.some((c) => c.id === data.id)) storeUpdateCustomer(data.id, withSegment);
      else storeUpsertCustomer(withSegment);
    },
    [segments, customers],
  );


  const shared = {
    customers, setCustomers,
    segments, setSegments,
    transactions, setTransactions,
    addTransaction, saveCustomer,
    pushToast, openCustomer,
    range,
  };

  return (
    <div className="flex h-full flex-col text-[13px] text-gray-900">
      {/* Tab content */}
      <div className="flex min-h-0 flex-1 flex-col">
        {activeTab === 'segments' && <SegmentsTab {...shared} />}
        {activeTab === 'customers' && <CustomersTab {...shared} />}
        {activeTab === 'credit-ledger' && <CreditLedgerTab {...shared} />}
      </div>

      {/* Global customer detail drawer */}
      {drawerCustomerId !== null && (
        <CustomerDrawer
          customerId={drawerCustomerId}
          initialTab={drawerInitialTab}
          onClose={() => setDrawerCustomerId(null)}
          {...shared}
        />
      )}

      {/* ToastStack intentionally not rendered — CRM shows no toast notifications. */}
    </div>
  );
}

/* Shared prop type used by all tabs. */
interface SharedProps {
  customers: Customer[];
  setCustomers: React.Dispatch<React.SetStateAction<Customer[]>>;
  segments: Segment[];
  setSegments: React.Dispatch<React.SetStateAction<Segment[]>>;
  transactions: CreditTransaction[];
  setTransactions: React.Dispatch<React.SetStateAction<CreditTransaction[]>>;
  addTransaction: (customerId: number, type: CreditType, amount: number, description: string, orderId: number | null, staffName: string) => boolean;
  saveCustomer: (data: Customer) => void;
  pushToast: (message: string, tone?: Toast['tone']) => void;
  openCustomer: (id: number, tab?: CustomerDrawerTab) => void;
  /** The admin panel's day filter. Only the Credit Ledger tab is a dated ledger,
   *  so only it reads this. */
  range?: RangeId;
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   TAB 1: CUSTOMERS
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

const EMPTY_CUSTOMER = (id: number): Customer => ({
  id, name: '', email: '', phone: '', avatar: '', dateOfBirth: null, anniversary: null,
  address: '', city: 'New York', zipCode: '', segment: 'New', totalOrders: 0, totalSpent: 0,
  averageOrderValue: 0, lastOrderDate: null, lastVisitDate: null, favoriteItems: [],
  dietaryPreferences: [], allergies: [], creditBalance: 0, creditLimit: DEFAULT_CREDIT_LIMIT, loyaltyPoints: 0,
  referralCount: 0, notes: '', tags: [], createdAt: TODAY, status: 'Active',
});

function CustomersTab(props: SharedProps) {
  const { customers, openCustomer, saveCustomer, pushToast, range } = props;
  const [segFilter, setSegFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Customer | null>(null);
  const [showModal, setShowModal] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customers.filter((c) => {
      if (segFilter !== 'All' && c.segment !== segFilter) return false;
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      // The header's day window bounds the LIST by the customer's own activity
      // date, walking back from Last Visit to Last Order to the record's creation
      // date so no row vanishes merely for having a blank visit field. The four
      // cards above deliberately stay whole-book: "Outstanding Credit" is a live
      // balance, not a period's activity.
      if (!isDayInListWindow(c.lastVisitDate ?? c.lastOrderDate ?? c.createdAt, range)) return false;
      if (q) {
        const hay = `${c.name} ${c.phone} ${c.email} ${c.city} ${c.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [customers, segFilter, statusFilter, query, range]);

  // The banner's Export writes this same list. Money columns carry the RAW numbers,
  // not the `Rs 1,234` text on screen, so the file stays summable.
  useEffect(
    () =>
      registerExportProvider('customers', () => ({
        filename: 'customers',
        headers: ['Customer', 'Phone', 'Segment', 'Orders', 'Spent', 'Credit Balance', 'Last Visit', 'Status'],
        rows: filtered.map((c) => [
          c.name,
          c.phone,
          c.segment,
          c.totalOrders,
          c.totalSpent,
          c.creditBalance,
          c.lastVisitDate ?? '',
          c.status,
        ]),
      })),
    [filtered],
  );

  const stats = useMemo(() => {
    const total = customers.length;
    const vip = customers.filter((c) => c.segment === 'VIP').length;
    const activeToday = customers.filter((c) => c.lastVisitDate === TODAY).length;
    const avgAov = customers.length ? customers.reduce((s, c) => s + c.averageOrderValue, 0) / customers.length : 0;
    const outstanding = customers.filter((c) => c.creditBalance < 0).reduce((s, c) => s + Math.abs(c.creditBalance), 0);
    return { total, vip, activeToday, avgAov, outstanding };
  }, [customers]);

  const openNew = () => { setEditing(EMPTY_CUSTOMER(Math.max(0, ...customers.map((c) => c.id)) + 1)); setShowModal(true); };
  const openEdit = (c: Customer) => { setEditing(c); setShowModal(true); };

  // The "Add Customer" action lives in the admin panel header. It fires a
  // `crm:add-customer` event which we handle here to open the create form.
  useEffect(() => {
    const onNew = () => openNew();
    window.addEventListener('crm:add-customer', onNew as EventListener);
    return () => window.removeEventListener('crm:add-customer', onNew as EventListener);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      {/* Summary cards — same StatCard styling as the Categories page */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-5">
        <StatCard label="Total Customers" value={String(stats.total)} delta="" positive hint="All registered customers" icon={Users} />
        <StatCard label="VIP Customers" value={String(stats.vip)} delta="" positive hint="Top-tier segment members" icon={Star} />
        <StatCard label="Active Today" value={String(stats.activeToday)} delta="" positive hint="Visited the restaurant today" icon={CheckCircle} />
        <StatCard label="Avg Order Value" value={money(stats.avgAov)} delta="" positive hint="Across all customers" icon={Zap} />
        <StatCard label="Credit Outstanding" value={money(stats.outstanding)} delta="" positive={stats.outstanding === 0} hint="Unpaid customer credit" icon={AlertTriangle} />
      </div>

      {/* Filter bar — same container style as the Categories toolbar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search customers by name, phone, email..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <Select value={segFilter} onChange={setSegFilter} options={['All', 'VIP', 'Regular', 'New', 'At Risk', 'Lost', 'Corporate', 'Family'].map((v) => ({ value: v, label: v === 'All' ? 'All Segments' : v }))} className="w-36" />
        <Select value={statusFilter} onChange={setStatusFilter} options={['All', 'Active', 'Inactive', 'Blacklisted'].map((v) => ({ value: v, label: v === 'All' ? 'All Status' : v }))} className="w-32" />
      </div>
      </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm transition-all duration-150 hover:shadow-md">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table className={`row-accent w-full min-w-[880px] border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-white/90 shadow-sm">
                <th className="w-[200px] px-3 py-3 text-center text-[12px] font-normal">Customer</th>
                <th className="px-3 py-3 text-[12px] font-normal">Phone</th>
                <th className="px-3 py-3 text-[12px] font-normal">Segment</th>
                <th className="px-3 py-3 text-[12px] font-normal">Orders</th>
                <th className="px-3 py-3 text-[12px] font-normal">Spent</th>
                <th className="px-3 py-3 text-[12px] font-normal">Credit</th>
                <th className="px-3 py-3 text-[12px] font-normal">Last Visit</th>
                <th className="px-3 py-3 text-[12px] font-normal">Status</th>
                <th className="px-3 py-3 text-[12px] font-normal" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-0 align-middle">
                    <LiveEmptyState
                      filtered={false}
                      title="No customers found"
                      body="Try adjusting your filters or add a new customer."
                      glyph={<img src="/icons/customers.png" alt="" aria-hidden="true" className="w-7 h-7" />}
                    />
                  </td>
                </tr>
              )}
              {filtered.map((c) => (
                <tr key={c.id} onClick={() => openCustomer(c.id)} className="group cursor-pointer text-center transition-colors [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 hover:bg-gray-50/70">
                  <td className="px-6 py-3 text-[12px] font-normal">
                    <div className="flex items-center gap-3">
                      <Avatar name={c.name} initials={c.avatar} size={34} />
                      <div className="min-w-0">
                        <div className="truncate font-normal text-gray-900">{c.name}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-[12px] text-gray-600">{c.phone}</td>
                  <td className="px-3 py-3"><SegmentBadge segment={c.segment} className="w-24 justify-center !py-1 !font-normal" /></td>
                  <td className="px-3 py-3 text-center text-[12px] font-normal tabular-nums text-gray-600">{c.totalOrders}</td>
                  <td className="px-3 py-3 text-center text-[12px] font-normal tabular-nums text-gray-900">{money(c.totalSpent)}</td>
                  <td className={`px-3 py-3 text-center font-normal tabular-nums ${c.creditBalance > 0 ? 'text-emerald-600' : c.creditBalance < 0 ? 'text-red-600' : 'text-gray-500'} text-[12px]`}>
                    {c.creditBalance === 0 ? '\u2014' : `${c.creditBalance > 0 ? '+' : '-'}${money(c.creditBalance)}`}
                  </td>
                  <td className="px-3 py-3 text-[12px] text-gray-600">{relativeDate(c.lastVisitDate)}</td>
                  <td className="px-3 py-3"><StatusDot status={c.status} /></td>
                  <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-center gap-2">
                      <button onClick={() => openEdit(c)} aria-label={`Edit ${c.name}`} title="Edit" className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"><img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                      <button onClick={() => storeDeleteCustomer(c.id)} aria-label={`Delete ${c.name}`} title="Delete" className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50"><img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>

      {showModal && editing && (
        <CustomerModal
          customer={editing}
          isNew={!customers.some((c) => c.id === editing.id)}
          onClose={() => setShowModal(false)}
          onSave={(data) => {
            saveCustomer(data);
            setShowModal(false);
            pushToast(customers.some((c) => c.id === data.id) ? 'Customer updated' : 'Customer added');
          }}
        />
      )}
    </div>
  );
}

const DIETARY = ['Vegetarian', 'Vegan', 'Gluten-Free', 'Dairy-Free', 'Halal', 'Keto'];
const ALLERGENS = ['Peanuts', 'Shellfish', 'Dairy', 'Gluten', 'Eggs', 'Soy'];

function CustomerModal({ customer, isNew, onClose, onSave }: { customer: Customer; isNew: boolean; onClose: () => void; onSave: (c: Customer) => void }) {
  const [form, setForm] = useState<Customer>(customer);
  const set = <K extends keyof Customer>(k: K, v: Customer[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = () => {
    if (!form.name.trim()) return;
    const avatar = form.avatar || initials(form.name);
    onSave({ ...form, avatar });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? 'Add Customer' : 'Edit Customer'}
      // Same black header chrome as the New Product dialog (components/catalog/products.tsx).
      header={
        <div className="flex shrink-0 items-center justify-between bg-black px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              {isNew ? <Plus className="h-5 w-5 text-white" /> : <Pencil className="h-4 w-4 text-white" />}
            </div>
            <div>
              <h3 className="text-base font-bold text-white">{isNew ? 'Add Customer' : 'Edit Customer'}</h3>
              <p className="text-xs text-gray-300">{isNew ? 'Add a new customer to the CRM' : customer.phone}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      }
      className="mt-12 h-[640px] max-h-[calc(100vh-5rem)] w-[880px] max-w-[calc(100vw-2rem)]"
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <div><Label>Name</Label><Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Full name" /></div>
          <div><Label>Phone</Label><Input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+1..." /></div>
        </div>
        <div><Label>Address</Label><Input value={form.address} onChange={(e) => set('address', e.target.value)} placeholder="Street address" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label>City</Label><Input value={form.city} onChange={(e) => set('city', e.target.value)} placeholder="City" /></div>
          <div><Label>Zip Code</Label><Input value={form.zipCode} onChange={(e) => set('zipCode', e.target.value)} placeholder="10001" /></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label>Credit Limit</Label><Input type="number" value={form.creditLimit} onChange={(e) => set('creditLimit', Number(e.target.value))} /></div>
          <div><Label>Status</Label><Select value={form.status} onChange={(v) => set('status', v as CustomerStatus)} options={['Active', 'Inactive', 'Blacklisted'].map((s) => ({ value: s, label: s }))} /></div>
        </div>
        <div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} placeholder="Internal notes..." className="field-sizing-fixed h-[160px] resize-none" /></div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit}>{isNew ? 'Add Customer' : 'Save Changes'}</Button>
        </div>
      </div>
    </Modal>
  );
}

/* â”€â”€ Customer Detail Drawer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

type CustomerDrawerTab = 'overview' | 'orders' | 'credit' | 'notes';

// Billed vs collected per calendar month; `order.credit` is what stayed on account.
function salesVsCollectedByMonth(orders: PosOrder[], transactions: CreditTransaction[], customerId: number) {
  const bucket: Record<string, { billed: number; collected: number }> = {};
  const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const touch = (k: string) => {
    if (!bucket[k]) bucket[k] = { billed: 0, collected: 0 };
    return bucket[k];
  };

  for (const o of orders) {
    if (o.status === 'CANCELLED' || !o.createdAt) continue;
    const b = touch(monthKey(new Date(o.createdAt)));
    b.billed += o.total ?? 0;
    b.collected += Math.max(0, (o.total ?? 0) - (o.credit ?? 0));
  }
  for (const t of transactions) {
    if (t.customerId !== customerId || t.type !== 'Payment Received') continue;
    const d = new Date(t.date);
    if (Number.isNaN(d.getTime())) continue;
    touch(monthKey(d)).collected += Math.abs(t.amount);
  }

  return Object.keys(bucket)
    .sort()
    .map((k) => {
      const [y, m] = k.split('-').map(Number);
      return {
        month: new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
        billed: Math.round(bucket[k].billed),
        collected: Math.round(bucket[k].collected),
      };
    });
}

function CustomerDrawer({ customerId, initialTab, onClose, ...props }: SharedProps & { customerId: number; initialTab: CustomerDrawerTab; onClose: () => void }) {
  const { customers, transactions, addTransaction, setCustomers, pushToast } = props;
  // Track the admin sidebar width so the floating drawer always lines up
  // vertically with the header's left edge — expanded (272) or collapsed (80).
  // When collapsed, nudge the drawer 7px right so it clears the narrowed sidebar.
  // When expanded, nudge the drawer 12px left so it sits flush with the header.
  const { collapsed } = useAdminSidebarPreference();
  const sidebarLeft = collapsed ? 80 + 7 : 272 - 12;
  const customer = customers.find((c) => c.id === customerId);
  const [tab, setTab] = useState<CustomerDrawerTab>(initialTab);
  const [notes, setNotes] = useState(customer?.notes ?? '');
  const [showAddCredit, setShowAddCredit] = useState(false);
  const [openOrderKey, setOpenOrderKey] = useState<string | null>(null);

  const allOrders = usePosOrders();
  const customerPhone = customer?.phone ?? '';
  const customerName = customer?.name ?? '';
  const cNorm = normalizePhone(customerPhone);
  const customerOrders = allOrders.filter((o) => {
    const phones = [
      o.customerPhone,
      o.phone,
      o.takeawayPhone,
      o.dineInPhone,
      o.deliveryPhone,
    ].map((p) => normalizePhone(p)).filter(Boolean);
    const phoneMatch = Boolean(cNorm && phones.some((p) => p === cNorm || cNorm.endsWith(p) || p.endsWith(cNorm)));
    const nameMatch = Boolean(o.customerName && o.customerName.trim().toLowerCase() === customerName.trim().toLowerCase());
    return phoneMatch || nameMatch;
  });

  const salesVsCollected = salesVsCollectedByMonth(customerOrders, transactions, customerId);

  // One row per credit-carrying invoice; the rules (and the money) live in
  // `creditInvoiceRows`, so the drawer just renders what the engine reports.
  const creditInvoices = creditInvoiceRows(customerOrders);

  if (!customer) return null;
  const c = customer;

  const drawerTabs: CustomerDrawerTab[] = ['overview', 'orders', 'credit', 'notes'];

  const blacklist = () => {
    setCustomers((prev) => prev.map((x) => (x.id === c.id ? { ...x, status: x.status === 'Blacklisted' ? 'Active' : 'Blacklisted' } : x)));
    pushToast(c.status === 'Blacklisted' ? 'Customer reactivated' : 'Customer blacklisted', c.status === 'Blacklisted' ? 'success' : 'error');
  };

  return (
    <Drawer open onClose={onClose} side="left" floating floatingLeft={sidebarLeft}>
      {/* Header — mirrors the cashier screen's History drawer */}
      <div className="flex items-center justify-between px-4 py-[15px] bg-black text-white">
        <div className="ml-[4px] flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h2 className="font-bold text-[14px]">{c.name}</h2>
          <SegmentBadge segment={c.segment} />
          <StatusDot status={c.status} />
        </div>
        <button onClick={onClose} className="text-lg text-white transition-colors hover:text-gray-300"><X className="h-4 w-4" /></button>
      </div>

      {/* Drawer tabs — one bordered box, inset from the drawer edges on all sides */}
<div className="mx-4 mb-3 mt-3 flex gap-2 overflow-x-auto rounded-lg border border-gray-200 p-2 [&::-webkit-scrollbar]:hidden">
         {drawerTabs.map((t) => (
           <button key={t} onClick={() => setTab(t)} className={`flex items-center justify-center whitespace-nowrap rounded-lg px-3 py-1.5 text-center text-[12px] font-normal capitalize transition-all duration-200 ${tab === t ? 'bg-black text-white shadow-sm hover:bg-gray-900' : 'bg-white text-gray-700 hover:bg-gray-200'}`}>
             {t}
           </button>
         ))}
       </div>

      <div className={`flex-1 min-h-0 overflow-hidden px-4 pb-4 ${tab === 'overview' ? 'pt-1' : tab === 'credit' ? 'pt-0' : 'pt-4'}`}>
        {tab === 'overview' && (
          <div className="inv-no-scrollbar grid h-full min-h-0 grid-rows-[auto_auto_minmax(180px,1fr)] gap-3 overflow-y-auto [align-content:safe_center]">
            <section>
<div className="flex items-center gap-2 bg-white">
                <svg width="0" height="0" className="absolute" aria-hidden>
                  <clipPath id="folderCardClip" clipPathUnits="objectBoundingBox">
                    <path d="M 0.0316,0 L 0.392,0 Q 0.404,0 0.412,0.012 L 0.452,0.135 Q 0.458,0.157 0.472,0.157 L 0.9684,0.157 C 0.9858,0.157 1,0.209 1,0.2512 L 1,0.9058 C 1,0.948 0.9858,1 0.9684,1 L 0.0316,1 C 0.0142,1 0,0.948 0,0.9058 L 0,0.0942 C 0,0.0422 0.0142,0 0.0316,0 Z" />
                  </clipPath>
                </svg>
                <div
                  className={`min-w-0 min-h-[140px] flex-1 max-w-full px-5 pt-2.5 pb-4 text-white ${c.status === 'Blacklisted' ? 'bg-red-600' : 'bg-[#0a0a0a]'}`}
                  style={{ clipPath: 'url(#folderCardClip)' }}
                >
                  <Label className={c.status === 'Blacklisted' ? 'text-white' : 'text-green-500'}>Customer Info</Label>
                  <div className="mt-5 flex flex-col gap-2 text-[12px]">
                    <span className="break-words text-white"><span className="font-semibold text-white">Name : </span>{c.name}</span>
                    <span className="break-words text-white"><span className="font-semibold text-white">Phone : </span>{c.phone}</span>
                    <span className="break-words text-white"><span className="font-semibold text-white">Address : </span>{[c.address, c.city, c.zipCode].filter(Boolean).filter(s => s.trim()).join(', ')}</span>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2 pl-4 pt-2">
                  <Button variant="secondary" size="sm" title="Send SMS" className="h-11 w-11 rounded-tl-none rounded-br-none rounded-tr-[12px] rounded-bl-[12px] border border-black bg-black px-0 text-white hover:bg-black" onClick={() => pushToast('SMS sent', 'info')}><Send className="h-3.5 w-3.5" /></Button>
                  <Button variant="success" size="sm" title="Add Credit" className="h-11 w-11 rounded-tl-none rounded-br-none rounded-tr-[12px] rounded-bl-[12px] border border-black bg-black px-0 text-white hover:bg-black" onClick={() => setShowAddCredit(true)}><WalletIcon className="h-4 w-4" /></Button>
                  <Button variant="danger" size="sm" title={c.status === 'Blacklisted' ? 'Reactivate' : 'Blacklist'} className="h-11 w-11 rounded-tl-none rounded-br-none rounded-tr-[12px] rounded-bl-[12px] border border-black bg-black px-0 text-white hover:bg-black" onClick={blacklist}><Ban className="h-4 w-4" strokeWidth={2.5} /></Button>
                </div>
              </div>
            </section>
            <section className={`grid grid-cols-2 gap-3 ${c.status === 'Blacklisted' ? 'pointer-events-none opacity-40 grayscale' : ''}`}>
              <StatCard compact label="Credit" value={c.creditBalance === 0 ? '—' : money(c.creditBalance)} delta="" positive={c.creditBalance >= 0} hint="Current credit balance" icon={CreditCard} />
              <StatCard compact label="Loyalty" value={String(c.loyaltyPoints)} delta="" positive hint="Loyalty points earned" icon={Star} />
              <StatCard compact label="Spent" value={money(c.totalSpent)} delta="" positive hint="Total amount spent" icon={Gift} />
              <StatCard compact label="Orders" value={String(c.totalOrders)} delta="" positive hint="Total orders placed" icon={BookOpen} />
            </section>
            <section className="flex min-h-0 min-w-0 flex-col rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
              <h3 className="text-sm font-bold text-black">Sales vs Payments</h3>
              <p className="text-xs text-gray-500">Billed and collected per month</p>
              {salesVsCollected.length === 0 ? (
                <p className="py-8 text-center text-[11px] text-gray-400">No sales recorded yet.</p>
              ) : (
                <div className="mt-2 min-h-0 w-full flex-1">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                    <LineChart data={salesVsCollected} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                      <XAxis dataKey="month" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                      <YAxis width={48} tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={(v: number) => `${getCurrency().symbol} ${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`} />
                      <Tooltip cursor={TOOLTIP_LINE_CURSOR} content={(p) => <ChartTooltip {...p} valueMap={{ billed: (v) => money(v), collected: (v) => money(v) }} />} />
                      <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend()} />
                      <Line type="monotone" dataKey="billed" name="Sales billed" stroke="#dc2626" strokeWidth={2} dot={{ r: 2.5 }} activeDot={{ r: 4 }} />
                      <Line type="monotone" dataKey="collected" name="Payments collected" stroke="#059669" strokeWidth={2} dot={{ r: 2.5 }} activeDot={{ r: 4 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'orders' && (
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200">
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table className="w-full min-w-[340px] table-fixed border-collapse text-[12px]">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Invoice</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Date</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Type</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {customerOrders.length > 0 ? (
                    customerOrders.map((o) => {
                      const d = o.createdAt ? new Date(o.createdAt) : null;
                      const key = `${o.orderNumber}-${o.createdAt}`;
                      const items = o.items || [];
                      const open = openOrderKey === key;
                      return (
                        <Fragment key={key}>
                          <tr onClick={() => setOpenOrderKey(open ? null : key)} className={`group cursor-pointer border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50 [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 ${open ? 'bg-gray-50' : ''}`}>
                            <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-900">BP-{String(o.orderNumber).padStart(5, '0')}</td>
                            <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-500">{d ? d.toLocaleDateString() : '—'}</td>
                            <td className="text-[12px] font-normal px-3 py-3 text-center capitalize text-gray-700">{o.orderType || 'till'}</td>
                            <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-900">{money(o.total)}</td>
                          </tr>
                          {open && (
                            <tr className="bg-gray-50">
                              <td colSpan={4} className="border-l-2 border-gray-900 px-3 pb-4 pt-2 text-left">
                                <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                                  Order Items
                                </p>
                                {items.length === 0 ? (
                                  <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-sm text-gray-500">
                                    No items on this order.
                                  </p>
                                ) : (
                                  <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
                                    {items.map((it) => (
                                      <li key={it.id} className="flex items-start gap-3 px-3 py-2.5 transition-colors hover:bg-gray-50">
                                        <span className="min-w-0 flex-1">
                                          <span className="block text-[12px] font-medium text-gray-900">
                                            <span className="mr-1.5 font-bold tabular-nums text-red-600">
                                              ({String(it.quantity).padStart(2, '0')})
                                            </span>
                                            {it.name}
                                          </span>
                                          {it.notes && (
                                            <span className="mt-0.5 block text-[11px] text-gray-500">{it.notes}</span>
                                          )}
                                        </span>
                                        <span className="shrink-0 text-[12px] font-semibold tabular-nums text-gray-900">
                                          {money((it.total ?? it.price * it.quantity) || 0)}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  ) : c.totalOrders > 0 ? (
                    Array.from({ length: Math.min(6, c.totalOrders) }).map((_, i) => {
                      const key = `synth-${i}`;
                      const open = openOrderKey === key;
                      return (
                        <Fragment key={key}>
                          <tr onClick={() => setOpenOrderKey(open ? null : key)} className={`cursor-pointer border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50 [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 ${open ? 'bg-gray-50' : ''}`}>
                            <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-900">BP-{String(4800 - i * 7).padStart(5, '0')}</td>
                            <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-400">{relativeDate(c.lastOrderDate)}</td>
                            <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-500">—</td>
                            <td className="text-[12px] font-normal px-3 py-3 text-center">{money(c.averageOrderValue)}</td>
                          </tr>
                          {open && (
                            <tr className="bg-gray-50">
                              <td colSpan={4} className="border-l-2 border-gray-900 px-3 pb-4 pt-2 text-left">
                                <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                                  Order Items
                                </p>
                                <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-sm text-gray-500">
                                  No items on this order.
                                </p>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-gray-400">
                        No orders placed yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'credit' && (
          <div className="flex h-full min-h-0 flex-col gap-3">
            <div className="rounded-2xl border border-gray-200 px-4 py-8 text-center">
              <p className="text-[11px] uppercase tracking-widest text-gray-400">Current Balance</p>
              <p className={`text-3xl font-bold ${c.creditBalance > 0 ? 'text-emerald-600' : c.creditBalance < 0 ? 'text-red-600' : 'text-gray-500'}`}>
                {c.creditBalance < 0 ? '-' : ''}{money(c.creditBalance)}
              </p>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[11px] text-gray-400"><span>Credit used</span><span>{c.creditLimit > 0 ? `Limit ${money(c.creditLimit)}` : 'No limit set'}</span></div>
                {c.creditLimit > 0
                  ? <ProgressBar value={Math.max(0, -c.creditBalance)} max={c.creditLimit} />
                  : <div className="h-2 w-full rounded-full bg-gray-200" />}
              </div>
            </div>
            <div className="flex justify-end"><Button size="sm" className="rounded-sm" onClick={() => setShowAddCredit(true)} disabled={c.status === 'Blacklisted'}><Plus className="h-4 w-4" />Add Credit</Button></div>
            <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-gray-200">
              <div className="inv-no-scrollbar h-full min-h-0 overflow-auto">
              <table className="w-full min-w-[340px] table-fixed border-collapse text-[12px]">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Invoice</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Status</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Amount</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {creditInvoices.map((o) => (
                    <tr key={o.orderNumber} className="border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50 [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0">
                      <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-900">{`BP-${String(o.orderNumber).padStart(5, '0')}`}</td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center"><CreditStatusBadge status={o.status} /></td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center text-red-600">{money(o.amount)}</td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-900">{money(o.balance)}</td>
                    </tr>
                  ))}
                  {creditInvoices.length === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center text-gray-400">No credit on any invoice.</td></tr>}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        )}

        {tab === 'notes' && (
          <div className="flex h-full min-h-0 flex-col gap-3">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={5} className="min-h-0 flex-1 border-0 bg-gray-50" placeholder="Add a note..." />
            <div className="flex justify-end"><Button size="sm" onClick={() => { setCustomers((prev) => prev.map((x) => (x.id === c.id ? { ...x, notes } : x))); pushToast('Notes saved'); }}><Check className="h-4 w-4" />Save Notes</Button></div>
            <div className="rounded-xl bg-gray-50 px-3 py-2 text-[11px] text-gray-500">Last updated on {TODAY}</div>
          </div>
        )}
      </div>

      {showAddCredit && (
        <AddCreditModal
          customers={[c]}
          fixedCustomerId={c.id}
          onClose={() => setShowAddCredit(false)}
          onSave={(customerId, type, amount, description) => {
            // Same guards as the Credit Ledger tab's Add Transaction — a
            // blacklisted customer cannot receive credit from either path.
            if (c.status === 'Blacklisted') { pushToast('Blacklisted customers cannot receive credit', 'error'); return; }
            if (amount < 0 && c.creditBalance + amount < -c.creditLimit) { pushToast('This would exceed the credit limit', 'error'); return; }
            if (!addTransaction(customerId, type, amount, description, null, actorName())) { pushToast('Transaction rejected — check credit limit / customer status', 'error'); return; }
            setShowAddCredit(false);
            pushToast(type === 'Payment Received' ? 'Payment recorded — credited orders settled' : 'Credit transaction recorded');
          }}
        />
      )}
    </Drawer>
  );
}

/**
 * The segment workspace — its own page rather than a modal (mirrors the full-page
 * editors used elsewhere in the admin shell). Two modes: `create` opens with one
 * starter rule, `rules` edits an existing segment. Both show a LIVE tally of how
 * many customers the rules match right now, so rules are never stored blind.
 */
/* Field styling copied from the catalog Add-Item dialog (components/catalog/products.tsx)
   so the segment editor matches it exactly. */
const SEG_FIELD_INPUT =
  'rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-900 outline-none transition-all duration-150 focus:border-gray-900 focus:bg-white focus:ring-2 focus:ring-gray-900/10';
const SEG_FIELD_LABEL = 'text-xs font-semibold uppercase tracking-wide text-gray-500';

function SegmentEditorPage({
  mode, segment, customers, onCancel, onSave,
}: {
  mode: 'create' | 'rules';
  segment: Segment;
  customers: Customer[];
  onCancel: () => void;
  onSave: (s: Segment) => void;
}) {
  const [form, setForm] = useState<Segment>(() =>
    mode === 'create'
      ? { ...segment, rules: segment.rules.length ? segment.rules : [{ field: 'totalSpent', operator: '>', value: 1000 }] }
      : segment,
  );
  const set = <K extends keyof Segment>(k: K, v: Segment[K]) => setForm((f) => ({ ...f, [k]: v }));

  // Live membership — the headline number, and the sample list under it.
  const members = useMemo(() => {
    const own: SegmentType[] = ['VIP', 'Regular', 'New', 'At Risk', 'Lost'];
    if (form.rules.length === 0) return [];
    const matched = customers.filter((c) => form.rules.every((r) => matchesRule(c, r)));
    if (own.includes(form.type as SegmentType)) return matched.filter((c) => c.segment === form.type);
    return matched;
  }, [form.rules, form.type, customers]);

  const m = segmentMetrics(members);
  const canSave = form.name.trim().length > 0;

  const addRule = () => set('rules', [...form.rules, { field: 'totalSpent', operator: '>', value: 1000 }]);
  const setRule = (i: number, r: SegmentRule) => set('rules', form.rules.map((x, n) => (n === i ? r : x)));
  const dropRule = (i: number) => set('rules', form.rules.filter((_, n) => n !== i));

  return (
    <div className="flex min-h-full flex-col">
      <div className="grid grid-cols-1 gap-6 pb-3">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <span className={SEG_FIELD_LABEL}>Name</span>
              <input type="text" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. High-value regulars" className={`w-full ${SEG_FIELD_INPUT}`} />
            </label>
            <div className="flex flex-col gap-1.5">
              <span className={SEG_FIELD_LABEL}>Type</span>
              <Select value={form.type} onChange={(v) => set('type', v as SegmentDefType)} options={SEG_TYPES.map((t) => ({ value: t, label: t }))} />
            </div>
          </div>

          <div className="flex flex-col gap-1.5 rounded-xl border border-gray-200 bg-gray-50/50 p-2">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-gray-900">Audience Rules</p>
                <p className="text-xs text-gray-500">A customer joins when they match every rule</p>
              </div>
              <button
                type="button"
                onClick={addRule}
                className="flex items-center gap-1.5 rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-gray-800 active:scale-[0.98]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Rule
              </button>
            </div>

            {form.rules.length === 0 ? (
              <div className="flex h-[140px] items-center justify-center">
                <p className="text-center text-xs text-gray-400">No rules yet — this segment matches every customer in the CRM.</p>
              </div>
            ) : (
              <div className="scrollbar-hide flex h-[140px] flex-col gap-2 overflow-y-auto px-0.5 py-0.5">
                {form.rules.map((r, i) => (
                  <Fragment key={i}>
                    {i > 0 && (
                      <div className="flex items-center gap-2 px-1">
                        <span className="h-px flex-1 bg-gray-200" />
                        <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">and</span>
                        <span className="h-px flex-1 bg-gray-200" />
                      </div>
                    )}
                    <RuleRow rule={r} index={i} onChange={(next) => setRule(i, next)} onRemove={() => dropRule(i)} />
                  </Fragment>
                ))}
              </div>
            )}
            {form.rules.length > 0 && (
              <p className="text-[12px] text-gray-500">
                Matching customers right now: <span className="font-bold text-gray-900">{m.count}</span>
                {m.count > 0 && <span className="text-gray-400"> · {money(m.spend)} lifetime spend</span>}
              </p>
            )}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className={SEG_FIELD_LABEL}>Description</span>
            <textarea rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="What is this group for?" className={`w-full leading-relaxed ${SEG_FIELD_INPUT}`} />
          </label>

          {mode === 'create' && members.length > 0 && (
            <div>
              <span className={SEG_FIELD_LABEL}>Sample Matches</span>
              <div className="mt-1.5 flex flex-col divide-y divide-gray-100">
                {members.slice(0, 6).map((c) => (
                  <div key={c.id} className="flex items-center gap-3 py-2">
                    <Avatar name={c.name} initials={c.avatar} size={30} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-gray-900">{c.name}</p>
                      <p className="truncate text-[11px] text-gray-400">{c.city || 'No city'} · {c.totalOrders} orders</p>
                    </div>
                    <span className="shrink-0 text-[12px] font-semibold tabular-nums text-gray-700">{money(c.totalSpent)}</span>
                  </div>
                ))}
              </div>
              {members.length > 6 && <p className="mt-2 text-[11px] text-gray-400">+{members.length - 6} more will be included</p>}
            </div>
          )}

          <div>
            <span className={SEG_FIELD_LABEL}>Auto-assign</span>
            <div className="mt-1.5 flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
              <p className="text-[12px] text-gray-500">Tag matching customers automatically</p>
              <Toggle checked={form.autoAssign} onChange={(v) => {
                const next = SEG_TYPES.slice(0, 5).includes(form.type) ? form.type : 'VIP';
                setForm((f) => ({ ...f, autoAssign: v, type: v ? (next as SegmentDefType) : f.type }));
              }} />
            </div>
            {mode === 'create' && form.autoAssign && (
              <div className="mt-3 flex flex-col gap-1.5">
                <span className={SEG_FIELD_LABEL}>Assign As</span>
                <Select value={form.type} onChange={(v) => set('type', v as SegmentDefType)} options={SEG_TYPES.slice(0, 5).map((t) => ({ value: t, label: t }))} />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="sticky bottom-0 z-10 -mx-5 mt-auto flex items-center justify-end gap-2.5 border-t border-gray-100 bg-gray-50/60 px-6 py-4 backdrop-blur">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={() => onSave(form)}
          className="rounded-lg bg-black px-5 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {mode === 'create' ? 'Create Segment' : 'Save Rules'}
        </button>
      </div>
    </div>
  );
}

/** One segment card: header band, live numbers, matches preview, footer action. */
function SegmentCard({
  segment, members, revenue, onView, onSelectMember, onEditRules, onDelete,
}: {
  segment: Segment;
  members: Customer[];
  revenue: number;
  onView: () => void;
  onSelectMember: (id?: number) => void;
  onEditRules: () => void;
  onDelete: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const m = segmentMetrics(members);

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start justify-between gap-2 bg-black px-4 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-bold text-white">{segment.name}</p>
          <p className="truncate text-[11px] text-gray-300">{segment.description || 'No description'}</p>
        </div>
        <div className="relative shrink-0">
          <IconButton title="Segment actions" onClick={() => setMenu((v) => !v)} className="text-gray-300 hover:bg-white/10 hover:text-white"><MoreVertical className="h-4 w-4" /></IconButton>
          {menu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
              <div className="absolute right-0 top-full z-40 mt-1 w-40 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                <button type="button" onClick={() => { setMenu(false); onEditRules(); }} className="block w-full px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100">Edit Rules</button>
                <button type="button" onClick={() => { setMenu(false); onDelete(); }} className="block w-full px-3 py-2 text-left text-sm text-gray-600 transition-colors hover:bg-gray-100">Delete</button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3 px-4 py-2.5">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-gray-100 bg-gray-50/50 py-2 text-center">
            <p className="text-[10px] uppercase tracking-widest text-gray-400">Customers</p>
            <p className="text-[13px] font-bold tabular-nums text-gray-900">{m.count}</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-gray-50/50 py-2 text-center">
            <p className="text-[10px] uppercase tracking-widest text-gray-400">Revenue</p>
            <p className="text-[13px] font-bold tabular-nums text-gray-900">{money(revenue)}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {m.credit > 0 && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">Credit {money(m.credit)}</span>}
        </div>

        <button type="button" onClick={() => onSelectMember()} className="flex items-center gap-2 rounded-lg px-1 py-1 text-left transition-colors hover:bg-gray-50">
          {members.length === 0 ? (
            <span className="text-[12px] text-gray-400">No customers match yet</span>
          ) : (
            <>
              {members.slice(0, 4).map((c, i) => (
                <span key={c.id} style={{ marginLeft: i === 0 ? 0 : -8, zIndex: 5 - i }} className="relative rounded-full ring-2 ring-white">
                  <Avatar name={c.name} initials={c.avatar} size={28} />
                </span>
              ))}
              {members.length > 4 && <span className="text-[12px] font-semibold text-gray-500">+{members.length - 4}</span>}
            </>
          )}
        </button>
      </div>

      <div className="border-t border-gray-100 px-4 py-2.5">
        <button type="button" onClick={onView} className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-black py-2.5 text-sm font-semibold text-white transition-colors hover:bg-gray-800">
          <Users className="h-4 w-4" /> View Customers
        </button>
      </div>
    </div>
  );
}


/* ════════════════════════════════════════════════════════════════════════
   TAB 2: SEGMENTS
   ════════════════════════════════════════════════════════════════════════ */

const SEG_TYPES: SegmentDefType[] = ['VIP', 'Regular', 'New', 'At Risk', 'Lost', 'Corporate', 'Family', 'Custom'];

const RULE_FIELDS: { value: SegmentRule['field']; label: string; numeric: boolean }[] = [
  { value: 'totalSpent', label: 'Total Spent', numeric: true },
  { value: 'totalOrders', label: 'Total Orders', numeric: true },
  { value: 'averageOrderValue', label: 'Avg Order Value', numeric: true },
  { value: 'loyaltyPoints', label: 'Loyalty Points', numeric: true },
  { value: 'city', label: 'City', numeric: false },
  { value: 'tags', label: 'Has Tag', numeric: false },
  { value: 'lastOrderDate', label: 'Days Since Last Order', numeric: true },
];

const NUM_OPERATORS: SegmentRule['operator'][] = ['>', '>=', '<', '<=', '=='];
const TEXT_OPERATORS: SegmentRule['operator'][] = ['==', 'contains'];

const ruleFieldLabel = (f: SegmentRule['field']) => RULE_FIELDS.find((x) => x.value === f)?.label ?? f;

/** Human-readable summary stored in Segment.criteria (shown as the card footnote). */
function describeRules(rules: SegmentRule[]): string {
  if (rules.length === 0) return 'No rules — add customers manually';
  return rules.map((r) => `${ruleFieldLabel(r.field)} ${r.operator} ${r.value}`).join(' AND ');
}

/** Fresh segment for the create form — the store's own defaults. */
const emptySegment = (id: number): Segment => ({
  id, name: '', type: 'Custom', description: '', criteria: '',
  customerCount: 0, totalRevenue: 0, avgOrderValue: 0, color: '#111111', autoAssign: false, rules: [],
});

/**
 * A segment's members. A segment whose type maps to a customer segment
 * (VIP / Regular / New / At Risk / Lost) is that customer segment's roster;
 * otherwise it is whoever satisfies every rule. Mirrors the store's
 * autoSegment() precedence.
 */
function segmentMembers(seg: Segment, customers: Customer[]): Customer[] {
  const own: SegmentType[] = ['VIP', 'Regular', 'New', 'At Risk', 'Lost'];
  if (own.includes(seg.type as SegmentType)) return customers.filter((c) => c.segment === seg.type);
  if (seg.rules.length > 0) return customers.filter((c) => seg.rules.every((r) => matchesRule(c, r)));
  return [];
}

/** The four live numbers a segment card shows for its current members. */
function segmentMetrics(members: Customer[]) {
  const spend = members.reduce((s, c) => s + c.totalSpent, 0);
  const orders = members.reduce((s, c) => s + c.totalOrders, 0);
  return {
    count: members.length,
    spend,
    orders,
    aov: orders > 0 ? spend / orders : 0,
    credit: members.filter((c) => c.creditBalance < 0).reduce((s, c) => s + Math.abs(c.creditBalance), 0),
    active: members.filter((c) => c.status === 'Active').length,
  };
}

function RuleRow({ rule, index, onChange, onRemove }: { rule: SegmentRule; index: number; onChange: (r: SegmentRule) => void; onRemove: () => void }) {
  const field = RULE_FIELDS.find((f) => f.value === rule.field) ?? RULE_FIELDS[0];
  const operators = field.numeric ? NUM_OPERATORS : TEXT_OPERATORS;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-2 transition-all duration-150 hover:border-gray-300 hover:shadow-sm">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-gray-100 text-[11px] font-bold text-gray-500">{index + 1}</span>
      <Select value={rule.field} onChange={(v) => onChange({ ...rule, field: v as SegmentRule['field'], operator: (RULE_FIELDS.find((f) => f.value === v)?.numeric ? '>' : '==') })} options={RULE_FIELDS.map((f) => ({ value: f.value, label: f.label }))} className="w-44" />
      <Select value={rule.operator} onChange={(v) => onChange({ ...rule, operator: v as SegmentRule['operator'] })} options={operators.map((o) => ({ value: o, label: o === 'contains' ? 'contains' : o }))} className="w-24" />
      <Input
        type={field.numeric ? 'number' : 'text'}
        value={String(rule.value)}
        onChange={(e) => onChange({ ...rule, value: field.numeric ? Number(e.target.value) : e.target.value })}
        placeholder={field.numeric ? '0' : 'Value'}
        className="min-w-[110px] flex-1"
      />
      <IconButton title="Remove rule" onClick={onRemove} className="hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></IconButton>
    </div>
  );
}


/** The Segments tab: one page, with the editor and the members list as pop-ups. */
function SegmentsTab(props: SharedProps) {
  const { customers, segments, setSegments, pushToast, openCustomer, range } = props;
  const [draft, setDraft] = useState<Segment>(() => emptySegment(1));
  const [editingId, setEditingId] = useState<number | null>(null);
  const [memberId, setMemberId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('All');
  const [sortBy, setSortBy] = useState('Name');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'create' | 'rules'>('create');

  // Cards always carry live member + revenue figures, never the stored ones. The
  // header's day window bounds MEMBERSHIP the same way the Customers list is
  // bounded (Last Visit → Last Order → created), so a segment card counts only the
  // customers of that segment who were active in the period — and its Revenue is
  // those customers' lifetime spend, because the CRM store holds no per-day spend.
  const rows = useMemo(
    () =>
      segments.map((seg) => {
        const members = segmentMembers(seg, customers).filter((c) =>
          isDayInListWindow(c.lastVisitDate ?? c.lastOrderDate ?? c.createdAt, range),
        );
        return { seg, members, revenue: members.reduce((s, c) => s + c.totalSpent, 0) };
      }),
    [segments, customers, range],
  );

  const stats = useMemo(() => {
    const covered = new Set<number>();
    rows.forEach((r) => r.members.forEach((m) => covered.add(m.id)));
    return {
      count: segments.length,
      customers: covered.size,
      revenue: rows.reduce((s, r) => s + r.revenue, 0),
      auto: segments.filter((s) => s.autoAssign).length,
      avgSize: rows.length ? Math.round(rows.reduce((s, r) => s + r.members.length, 0) / rows.length) : 0,
    };
  }, [rows, segments]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter(({ seg }) => (typeFilter === 'All' || seg.type === typeFilter) && (!q || `${seg.name} ${seg.description} ${seg.criteria}`.toLowerCase().includes(q)))
      .sort((a, b) =>
        sortBy === 'Customers' ? b.members.length - a.members.length
          : sortBy === 'Revenue' ? b.revenue - a.revenue
            : a.seg.name.localeCompare(b.seg.name));
  }, [rows, query, typeFilter, sortBy]);

  // The banner's Export writes the segments the type/search filters leave, in the
  // same sort the cards use. Figures come from `segmentMetrics` over the LIVE
  // member list — the same source the cards print — never the stored `customerCount`
  // / `totalRevenue`, which drift with the membership rules.
  useEffect(
    () =>
      registerExportProvider('segments', () => ({
        filename: 'segments',
        headers: ['Segment', 'Type', 'Customers', 'Active', 'Orders', 'Revenue', 'Avg order', 'Credit owed', 'Auto-assign', 'Description'],
        rows: filtered.map(({ seg, members, revenue }) => {
          const m = segmentMetrics(members);
          return [
            seg.name,
            seg.type,
            m.count,
            m.active,
            m.orders,
            +revenue.toFixed(2),
            +m.aov.toFixed(2),
            +m.credit.toFixed(2),
            seg.autoAssign ? 'Yes' : 'No',
            seg.description || '',
          ];
        }),
      })),
    [filtered],
  );

  const openCreate = useCallback(() => {
    setDraft(emptySegment(Math.max(0, ...segments.map((s) => s.id)) + 1));
    setEditingId(null);
    setEditorMode('create');
    setEditorOpen(true);
  }, [segments]);

  const openRules = (seg: Segment) => { setDraft(seg); setEditingId(seg.id); setEditorMode('rules'); setEditorOpen(true); };
  const openMembers = (id: number) => setMemberId(id);
  const closeEditor = () => { setEditorOpen(false); setEditingId(null); };

  // The header's "New Segment" button fires this event — the same contract
  // every other CRM tab uses for its own header action.
  useEffect(() => {
    const onNew = () => openCreate();
    window.addEventListener('crm:add-segment', onNew as EventListener);
    return () => window.removeEventListener('crm:add-segment', onNew as EventListener);
  }, [openCreate]);

  const save = (seg: Segment) => {
    const next: Segment = { ...seg, name: seg.name.trim(), criteria: describeRules(seg.rules) };
    setSegments((prev) => (prev.some((s) => s.id === next.id) ? prev.map((s) => (s.id === next.id ? next : s)) : [...prev, next]));
    pushToast(editingId === null ? 'Segment created' : 'Segment updated');
    closeEditor();
  };

  const remove = (id: number) => {
    setSegments((prev) => prev.filter((s) => s.id !== id));
    if (memberId === id) setMemberId(null);
    pushToast('Segment deleted');
  };

  const memberSeg = memberId === null ? null : segments.find((s) => s.id === memberId) ?? null;
  const memberList = memberSeg ? segmentMembers(memberSeg, customers) : [];

  const editorHeader = (
    <div className="flex shrink-0 items-center justify-between bg-black px-6 py-4">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
          {editorMode === 'create' ? <Plus className="h-5 w-5 text-white" /> : <SlidersHorizontal className="h-4 w-4 text-white" />}
        </div>
        <div>
          <h3 className="text-base font-bold text-white">{editorMode === 'create' ? 'New Segment' : `Rules — ${draft.name}`}</h3>
          <p className="text-xs text-gray-300">{editorMode === 'create' ? 'Group customers automatically from their behaviour' : 'Members are recomputed on every save'}</p>
        </div>
      </div>
      <button type="button" onClick={closeEditor} className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white" aria-label="Close"><X className="h-5 w-5" /></button>
    </div>
  );

  const modalClassName = "mt-12 h-[640px] max-h-[calc(100vh-2rem)] w-[880px] max-w-[calc(100vw-2rem)]";

  return (
    <>
      {memberSeg && (
        <Modal
          open
          onClose={() => setMemberId(null)}
          title=""
          className={modalClassName}
          header={
            <div className="flex shrink-0 items-center justify-between bg-black px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
                  <Users className="h-5 w-5 text-white" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">{memberSeg.name}</h3>
                  <p className="text-xs text-gray-300">{`${memberList.length} customer${memberList.length === 1 ? '' : 's'} · ${memberSeg.type}`}</p>
                </div>
              </div>
              <Button variant="secondary" onClick={() => openRules(memberSeg)}><SlidersHorizontal className="h-4 w-4" /> Edit Rules</Button>
            </div>
          }
        >
          {memberList.length === 0 ? (
            <EmptyState icon={Users} title="No customers in this segment" hint="Loosen the rules, or wait for matching customers to be added." className="h-full py-0" />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
              <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
                <table className="w-full min-w-[860px] border-collapse text-[12px]">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-white/90 shadow-sm">
                      <th className="w-[220px] px-3 py-3 text-[12px] font-normal">Customer</th>
                      <th className="px-3 py-3 text-[12px] font-normal">Phone</th>
                      <th className="px-3 py-3 text-[12px] font-normal">Orders</th>
                      <th className="px-3 py-3 text-[12px] font-normal">Spent</th>
                      <th className="px-3 py-3 text-[12px] font-normal">Avg Order</th>
                      <th className="px-3 py-3 text-[12px] font-normal">Credit</th>
                      <th className="px-3 py-3 text-[12px] font-normal">Last Visit</th>
                      <th className="px-3 py-3 text-[12px] font-normal">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {memberList.map((c) => (
                      <tr key={c.id} onClick={() => openCustomer(c.id)} className="group cursor-pointer text-center transition-colors [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 hover:bg-gray-50/70">
                        <td className="px-6 py-3 text-[12px] font-normal">
                          <div className="flex items-center gap-3">
                            <Avatar name={c.name} initials={c.avatar} size={34} />
                            <div className="min-w-0"><div className="truncate font-normal text-gray-900">{c.name}</div></div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-[12px] text-gray-600">{c.phone}</td>
                        <td className="px-3 py-3 text-center text-[12px] tabular-nums text-gray-600">{c.totalOrders}</td>
                        <td className="px-3 py-3 text-center text-[12px] tabular-nums text-gray-900">{money(c.totalSpent)}</td>
                        <td className="px-3 py-3 text-center text-[12px] tabular-nums text-gray-600">{money(c.averageOrderValue)}</td>
                        <td className={`px-3 py-3 text-center text-[12px] tabular-nums ${c.creditBalance > 0 ? 'text-emerald-600' : c.creditBalance < 0 ? 'text-red-600' : 'text-gray-500'}`}>
                          {c.creditBalance === 0 ? '\u2014' : `${c.creditBalance > 0 ? '+' : '-'}${money(c.creditBalance)}`}
                        </td>
                        <td className="px-3 py-3 text-[12px] text-gray-600">{relativeDate(c.lastVisitDate)}</td>
                        <td className="px-3 py-3"><StatusDot status={c.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Modal>
      )}
      {editorOpen && (
        <Modal
          open
          onClose={closeEditor}
          title=""
          className={modalClassName}
          header={editorHeader}
          bodyClassName="inv-no-scrollbar"
        >
          <SegmentEditorPage
            mode={editorMode}
            segment={draft}
            customers={customers}
            onCancel={closeEditor}
            onSave={save}
          />
        </Modal>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-5">
          <div className="z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5 lg:sticky lg:top-0">
            <div className="grid w-full grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-5">
              <StatCard label="Segments" value={String(stats.count)} delta="" positive hint="Saved customer groups" icon={LayoutGrid} />
              <StatCard label="Customers Covered" value={String(stats.customers)} delta="" positive hint="Matching at least one segment" icon={Users} />
              <StatCard label="Segment Revenue" value={money(stats.revenue)} delta="" positive hint="Lifetime spend of members" icon={WalletIcon} />
              <StatCard label="Avg Segment Size" value={String(stats.avgSize)} delta="" positive hint="Customers per segment" icon={Zap} />
              <StatCard label="Auto-Assigned" value={String(stats.auto)} delta="" positive hint="Rule-driven segments" icon={CheckCircle} />
            </div>

            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search segments by name, rule or description..."
                  className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
                />
              </div>
              <Select value={typeFilter} onChange={setTypeFilter} options={['All', ...SEG_TYPES].map((v) => ({ value: v, label: v === 'All' ? 'All Types' : v }))} className="w-40" />
              <Select value={sortBy} onChange={setSortBy} options={['Name', 'Customers', 'Revenue'].map((v) => ({ value: v, label: `Sort: ${v}` }))} className="w-44" />
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState icon={LayoutGrid} title="No segments found" hint="Create a segment to group customers automatically from their spend, orders or city." />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filtered.map(({ seg, members, revenue }) => (
                <SegmentCard
                  key={seg.id}
                  segment={seg}
                  members={members}
                  revenue={revenue}
                  onView={() => openMembers(seg.id)}
                  onSelectMember={() => openMembers(seg.id)}
                  onEditRules={() => openRules(seg)}
                  onDelete={() => remove(seg.id)}
                />
              ))}
            </div>
          )}
        </div>
    </>
  );
}
/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   TAB 3: CREDIT LEDGER
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

// ponytail: short labels for selects only — stored values stay the full CreditType strings
const CREDIT_TYPE_SHORT: Record<CreditType, string> = {
  'Credit Added': 'Added',
  'Credit Used': 'Credited',
  'Payment Received': 'Paid',
  'Refund Issued': 'Refund',
  Adjustment: 'Adjust',
};
const CREDIT_TYPES = Object.keys(CREDIT_TYPE_SHORT) as CreditType[];

/** Colour for the ledger type chip in the tables. */
const CREDIT_TYPE_TONE: Record<CreditType, string> = {
  'Credit Added': 'bg-emerald-600 text-white',
  'Credit Used': 'bg-orange-600 text-white',
  'Payment Received': 'bg-emerald-600 text-white',
  'Refund Issued': 'bg-red-600 text-white',
  Adjustment: 'bg-yellow-500 text-gray-900',
};

function CreditTypeBadge({ type }: { type: CreditType }) {
  // Solid fills (white on color), and the chip fills the CELL rather than carrying a
  // fixed width: a `w-28` tag inside a `px-3` cell needs 122.4px, which is wider than
  // a `table-fixed` column in the 450px drawer, so it crossed the column lines.
  return (
    <Badge
      className={`!font-normal !py-1 !rounded-sm whitespace-nowrap w-full justify-center ${CREDIT_TYPE_TONE[type]} text-[12px]`}
    >
      {CREDIT_TYPE_SHORT[type]}
    </Badge>
  );
}

/** Colour for the per-invoice status chip in the customer drawer's credit table. */
const CREDIT_STATUS_WORD = { UNPAID: 'Unpaid', PARTIAL: 'Partial', PAID: 'Paid' } as const;
const CREDIT_STATUS_TONE = {
  UNPAID: 'bg-red-600 text-white',
  PARTIAL: 'bg-orange-600 text-white',
  PAID: 'bg-emerald-600 text-white',
} as const;

function CreditStatusBadge({ status }: { status: string }) {
  // Unpaid is the catch-all: a bill with credit against it that is neither Partial
  // nor Paid is still wholly owed. Cancelled / Reversed / Refunded bills never reach
  // these tables, so they need no tone.
  const key = status === 'PAID' ? 'PAID' : status === 'PARTIAL' ? 'PARTIAL' : 'UNPAID';
  return (
    <Badge
      className={`!font-normal !py-1 !rounded-sm whitespace-nowrap w-full justify-center ${CREDIT_STATUS_TONE[key]} text-[12px]`}
    >
      {CREDIT_STATUS_WORD[key]}
    </Badge>
  );
}

function CreditLedgerTab(props: SharedProps) {
  const { customers, transactions, addTransaction, openCustomer, pushToast, range } = props;
  const [statusFilter, setStatusFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const ledgerOrders = usePosOrders();

  // The four cards above the table describe the MOVEMENTS in the header's day
  // window, so they keep reading the transaction list even though the table itself
  // is now per invoice.
  const inPeriod = useMemo(
    () => transactions.filter((t) => isDayInListWindow(t.date, range)),
    [transactions, range],
  );

  // Declared before the memos that call it: `const` is in temporal dead zone until
  // its line runs, so using it inside `filtered` below only worked while the search
  // box was empty — typing a query threw "Cannot access 'custName' before initialization".
  const custName = (id: number) => customers.find((c) => c.id === id);

  const lines = useMemo(
    () => creditLedgerLines(ledgerOrders, customers, transactions),
    [ledgerOrders, customers, transactions],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return lines.filter((l) => {
      if (!isDayInListWindow(l.date, range)) return false;
      // A movement line carries a credit type, not a bill status, so picking a
      // status narrows the table to invoices only.
      if (statusFilter !== 'All' && (l.invoice === null || l.status !== statusFilter)) return false;
      if (q) {
        const c = custName(l.customerId);
        const hay = `${c?.name ?? ''} ${l.invoice ?? ''} ${l.description ?? ''} ${l.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [lines, statusFilter, query, range, customers]);

  const stats = useMemo(() => {
    const issued = inPeriod.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const used = inPeriod.filter((t) => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
    const net = customers.reduce((s, c) => s + c.creditBalance, 0);
    const overdue = customers.filter((c) => c.creditBalance < 0).length;
    return { issued, used, net, overdue };
  }, [inPeriod, customers]);

  // The banner's Export writes the ledger lines on screen — same Period window, same
  // status filter. Amount and Balance are RAW: on an invoice line they are the credit
  // taken and what is still owed; on a movement line, the signed amount and the
  // account balance after it.
  useEffect(
    () =>
      registerExportProvider('credit-ledger', () => ({
        filename: 'credit-ledger',
        headers: ['Customer', 'Invoice', 'Status', 'Amount', 'Balance', 'Description'],
        rows: filtered.map((l) => {
          const c = custName(l.customerId);
          return [c?.name ?? '', l.invoice ?? '', l.status, l.amount, l.balance, l.description ?? ''];
        }),
      })),
    [filtered],
  );

  // The "Add Transaction" action lives in the admin panel header. It fires a
  // `crm:add-transaction` event which we handle here to open the create form.
  useEffect(() => {
    const onNew = () => setShowAdd(true);
    window.addEventListener('crm:add-transaction', onNew as EventListener);
    return () => window.removeEventListener('crm:add-transaction', onNew as EventListener);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Credit Issued" value={money(stats.issued)} delta="" positive hint="Total credit given" icon={CheckCircle} />
        <StatCard label="Credit Used" value={money(stats.used)} delta="" positive={false} hint="Credit spent by customers" icon={AlertTriangle} />
        <StatCard label="Net Balance" value={`${stats.net < 0 ? '-' : ''}${money(stats.net)}`} delta="" positive={stats.net >= 0} hint="Outstanding across all customers" icon={CreditCard} />
        <StatCard label="Overdue Accounts" value={String(stats.overdue)} delta="" positive={stats.overdue === 0} hint="Customers owing credit" icon={Ban} />
      </div>

      {/* Filter bar — same container style as the Customers toolbar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by customer, invoice or note..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <Select value={statusFilter} onChange={setStatusFilter} options={['All', ...Object.keys(CREDIT_STATUS_WORD)].map((v) => ({ value: v, label: v === 'All' ? 'All Status' : CREDIT_STATUS_WORD[v as keyof typeof CREDIT_STATUS_WORD] }))} className="w-44" />
      </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm transition-all duration-150 hover:shadow-md">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table className={`w-full min-w-[920px] border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}>
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
              <th className="px-3 py-3 text-[12px] font-normal">Customer</th>
              <th className="px-3 py-3 text-[12px] font-normal">Invoice</th>
              <th className="w-36 min-w-36 px-3 py-3 text-[12px] font-normal">Status</th>
              <th className="px-3 py-3 text-[12px] font-normal">Amount</th>
              <th className="px-3 py-3 text-[12px] font-normal">Balance</th>
              <th className="px-3 py-3 text-[12px] font-normal">Description</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {filtered.map((l) => {
              const c = custName(l.customerId);
              return (
                <tr key={l.key} onClick={() => openCustomer(l.customerId, 'credit')} className="group cursor-pointer text-center transition-colors [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 hover:bg-gray-50/70">
                  <td className="px-3 py-3 text-[12px] font-normal">
                    <div className="flex items-center justify-center gap-2">
                      <span className="text-[12px] font-normal text-gray-800">{c?.name ?? '—'}</span>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-[12px] font-normal tabular-nums text-gray-900">{l.invoice ?? '—'}</td>
                  <td className="px-3 py-3 text-[12px] font-normal">
                    {l.invoice
                      ? <CreditStatusBadge status={l.status} />
                      : <CreditTypeBadge type={l.status as CreditType} />}
                  </td>
                  <td className={`px-3 py-3 font-normal tabular-nums ${l.invoice ? 'text-red-600' : l.amount >= 0 ? 'text-emerald-600' : 'text-red-600'} text-[12px]`}>{l.invoice ? money(l.amount) : `${l.amount >= 0 ? '+' : '-'}{money(l.amount)}`}</td>
                  <td className="px-3 py-3 text-[12px] font-normal tabular-nums text-gray-900">{money(l.balance)}</td>
                  <td className="px-3 py-3 text-[12px] font-normal text-gray-500">{l.description ?? '—'}</td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-0 align-middle">
                  <LiveEmptyState
                    filtered={false}
                    title="No credit lines found"
                    body="Credited invoices and entries recorded with Add Transaction appear here."
                    glyphSrc="/icons/credit-card.png"
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>



      {showAdd && (
        <AddCreditModal
          customers={customers}
          onClose={() => setShowAdd(false)}
          onSave={(customerId, type, amount, description) => {
            const cust = customers.find((c) => c.id === customerId);
            if (cust?.status === 'Blacklisted') { pushToast('Blacklisted customers cannot receive credit', 'error'); return; }
            if (cust && amount < 0 && cust.creditBalance + amount < -cust.creditLimit) { pushToast('This would exceed the credit limit', 'error'); return; }
            if (!addTransaction(customerId, type, amount, description, null, actorName())) { pushToast('Transaction rejected — check credit limit / customer status', 'error'); return; }
            setShowAdd(false);
            pushToast('Transaction recorded');
          }}
        />
      )}
    </div>
  );
}

function AddCreditModal({ customers, fixedCustomerId, onClose, onSave }: { customers: Customer[]; fixedCustomerId?: number; onClose: () => void; onSave: (customerId: number, type: CreditType, amount: number, description: string) => void }) {
  const [customerId, setCustomerId] = useState(fixedCustomerId ?? customers[0]?.id ?? 0);
  const [type, setType] = useState<CreditType>('Credit Added');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    const num = Number(amount);
    if (!num || isNaN(num)) return;
    // Credit Used & Payment received when reducing balance stored as negative for "used".
    const signed = type === 'Credit Used' ? -Math.abs(num) : type === 'Adjustment' ? num : Math.abs(num);
    const target = customers.find((c) => c.id === customerId);
    if (target && target.status === 'Blacklisted' && type !== 'Payment Received') {
      setError(`${target.name} is blacklisted — they can pay down what they owe, but cannot take new credit.`);
      return;
    }
    if (target && target.creditLimit > 0 && signed < 0 && target.creditBalance + signed < -target.creditLimit) {
      const available = Math.max(0, target.creditLimit + target.creditBalance);
      setError(`Over the credit limit of ${money(target.creditLimit)}. ${target.name} has ${money(available)} of credit left; this needs ${money(Math.abs(signed))}.`);
      return;
    }
    setError('');
    onSave(customerId, type, signed, description || CREDIT_TYPE_SHORT[type]);
  };

  return (
    <Modal open onClose={onClose} title="Add Transaction" maxWidth="max-w-sm">
      <div className="flex flex-col gap-3">
        {!fixedCustomerId && (
          <div><Label>Customer</Label><Select value={String(customerId)} onChange={(v) => setCustomerId(Number(v))} options={customers.map((c) => ({ value: String(c.id), label: c.name }))} /></div>
        )}
        <div><Label>Type</Label><Select value={type} onChange={(v) => setType(v as CreditType)} options={CREDIT_TYPES.map((t) => ({ value: t, label: CREDIT_TYPE_SHORT[t] }))} /></div>
        <div><Label>Amount</Label><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /><p className="mt-1 text-[11px] text-gray-400">{type === 'Credit Used' ? 'Recorded as a deduction.' : type === 'Payment Received' ? 'Settles outstanding credited orders oldest-first.' : type === 'Adjustment' ? 'Use a negative value to deduct.' : 'Recorded as a credit.'}</p>{error && <p className="mt-1 text-[11px] font-semibold text-red-600">{error}</p>}</div>
        <div><Label>Description</Label><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Reason / reference" /></div>
        <div className="flex gap-2 pt-1"><Button variant="secondary" onClick={onClose} className="flex-1">Cancel</Button><Button onClick={submit} className="flex-1">Save</Button></div>
      </div>
    </Modal>
  );
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   TAB 4: FEEDBACK
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

