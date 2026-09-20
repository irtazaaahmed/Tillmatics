'use client';

/**
 * CRM (Customer Relationship Management) module for BistroOS.
 * Single-file, local-state-only. Pure custom components + Lucide icons.
 * Five sub-tabs: Segments, Customers, Credit Ledger, Feedback, Complaints.
 * The Segments tab is a four-view page (grid / new / rules / members).
 * Full cross-tab integration: segment auto-assign, credit updates customer
 * balance, complaint compensation issues credit, negative feedback escalates
 * to complaints, auto-calculated sentiment / priority / segment matching.
 */

import { useMemo, useState, useCallback, useEffect, useRef, Fragment } from 'react';
import {
  User,
  Users,
  BookOpen,
  Heart,
  MessageSquareWarning,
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
  ThumbsUp,
  Ban,
  Gift,
  CreditCard,
  LayoutGrid,
  ArrowLeft,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAdminSidebarPreference } from '@/hooks/useAdminSidebarPreference';
import { StatCard } from '@/components/reports/report-ui';
import { ResponsiveContainer, PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend, Tooltip } from 'recharts';
import { CHART_SERIES, GRID_STROKE, AXIS_TICK, AXIS_LINE, TOOLTIP_CURSOR, ChartTooltip, renderLegend } from '@/components/reports/chart-ui';

import {
  useCustomers,
  useCustomer,
  useSegments,
  useCreditTransactions,
  useFeedback,
  useComplaints,
  addCreditTransaction as storeAddCreditTransaction,
  upsertCustomer as storeUpsertCustomer,
  updateCustomer as storeUpdateCustomer,
  deleteCustomer as storeDeleteCustomer,
  setFeedbackList,
  setComplaintsList,
  setSegmentsList,
  normalizePhone,
  getCustomers,
  settleCustomerBill,
  type Customer,
  type Segment,
  type CreditTransaction,
  type Feedback,
  type Complaint,
  type SegmentType,
  type CustomerStatus,
  type CreditType,
  type FeedbackCategory,
  type Sentiment,
  type ComplaintCategory,
  type Priority,
  type ComplaintStatus,
  type SegmentRule,
  type SegmentDefType,
} from '@/lib/crm-store';
import { usePosOrdersState, setOrders as setPosOrders, getOrders, type PosOrder } from '@/lib/pos-store';
import { actorName } from '@/lib/session-store';

const TODAY = '2026-08-09';

const STAFF = ['Priya', 'Sam', 'Aisha', 'Manager'];

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   HELPERS
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

const money = (n: number) =>
  `Rs ${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;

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

function sentimentFromRating(rating: number): Sentiment {
  if (rating >= 4) return 'Positive';
  if (rating === 3) return 'Neutral';
  return 'Negative';
}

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

/** Evaluate a single rule against a customer. */
function matchesRule(c: Customer, rule: SegmentRule): boolean {
  const v = rule.value;
  switch (rule.field) {
    case 'totalSpent':
    case 'totalOrders':
    case 'averageOrderValue':
    case 'loyaltyPoints': {
      const field = c[rule.field] as number;
      const num = Number(v);
      if (rule.operator === '>') return field > num;
      if (rule.operator === '<') return field < num;
      if (rule.operator === '>=') return field >= num;
      if (rule.operator === '<=') return field <= num;
      if (rule.operator === '==') return field === num;
      return false;
    }
    case 'city':
      return rule.operator === '==' ? c.city === v : String(c.city).toLowerCase().includes(String(v).toLowerCase());
    case 'tags':
      return c.tags.some((t) => t.toLowerCase() === String(v).toLowerCase());
    case 'lastOrderDate':
      return true;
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
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${className} text-[11px]`}>
      {children}
    </span>
  );
}

function SegmentBadge({ segment, className = '' }: { segment: string; className?: string }) {
  const color = SEGMENT_COLORS[segment] ?? '#111111';
  return (
    <span
      className={`inline-flex items-center rounded-sm px-2 py-0.5 text-[11px] font-semibold ${className}`}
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
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md';
  type?: 'button' | 'submit';
  className?: string;
  disabled?: boolean;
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
        className="relative w-full min-w-0 appearance-none rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-sm font-medium text-gray-700 outline-none transition-colors focus:border-gray-400"
      >
        {selected}
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg [&::-webkit-scrollbar]:hidden">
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

function StarRating({ rating, onChange, size = 16 }: { rating: number; onChange?: (r: number) => void; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <button
          key={i}
          type="button"
          disabled={!onChange}
          onClick={() => onChange?.(i)}
          className={onChange ? 'cursor-pointer' : 'cursor-default'}
          aria-label={`${i} star${i > 1 ? 's' : ''}`}
        >
          <Star
            style={{ width: size, height: size }}
            className={i <= rating ? 'fill-yellow-400 text-yellow-400' : 'fill-gray-200 text-gray-200'}
          />
        </button>
      ))}
    </span>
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

function Modal({ open, onClose, title, children, maxWidth = 'max-w-md', className, header }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; maxWidth?: string; className?: string; header?: React.ReactNode }) {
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
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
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
        style={floating ? { width: 'min(450px, calc(100vw - 292px))', height: 'calc(100vh - 96px)', marginTop: '89px', marginLeft: `${floatingLeft}px`, borderRadius: '8px', overflow: 'hidden' } : undefined}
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
  { id: 'feedback', label: 'Feedback', icon: Heart },
  { id: 'complaints', label: 'Complaints', icon: MessageSquareWarning },
] as const;

type SubTabId = (typeof SUB_TABS)[number]['id'];

export default function CRMModule({ initialTab = 'customers' }: { initialTab?: SubTabId }) {
  const [activeTab, setActiveTab] = useState<SubTabId>(initialTab);
  useEffect(() => setActiveTab(initialTab), [initialTab]);

  // Shared state — single source of truth across POS and CRM.
  const customers = useCustomers();
  const segments = useSegments();
  const transactions = useCreditTransactions();
  const feedback = useFeedback();
  const complaints = useComplaints();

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

  const openComplaintsCount = complaints.filter((c) => c.status === 'Open' || c.status === 'Escalated').length;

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

  const setTransactions = useCallback((_updater: any) => {
    // Transactions are managed via addCreditTransaction
  }, []);

  // Segments live in the store; the Segments tab is the only write path.
  const setSegments = useCallback((updater: React.SetStateAction<Segment[]>) => {
    setSegmentsList((prev) => (typeof updater === 'function' ? (updater as (p: Segment[]) => Segment[])(prev) : updater));
  }, []);

  const setFeedback = useCallback((updater: React.SetStateAction<Feedback[]>) => {
    setFeedbackList((prev) => (typeof updater === 'function' ? updater(prev) : updater));
  }, []);

  const setComplaints = useCallback((updater: React.SetStateAction<Complaint[]>) => {
    setComplaintsList((prev) => (typeof updater === 'function' ? updater(prev) : updater));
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
      storeUpsertCustomer(withSegment);
    },
    [segments],
  );

  const escalateFeedbackToComplaint = useCallback(
    (fb: Feedback) => {
      const cust = customers.find((c) => c.id === fb.customerId);
      const isVip = cust?.segment === 'VIP';
      const highPriorityCat = fb.category === 'Food Quality' || fb.category === 'Service';
      const priority: Priority = isVip && highPriorityCat ? 'High' : 'Medium';
      setComplaints((prev) => [
        {
          id: Math.max(0, ...prev.map((c) => c.id)) + 1,
          customerId: fb.customerId,
          customerName: fb.customerName,
          orderId: fb.orderId,
          date: TODAY,
          category: (fb.category === 'Ambiance' || fb.category === 'Value' || fb.category === 'Overall' ? 'Other' : fb.category) as ComplaintCategory,
          priority,
          status: 'Open',
          subject: `Escalated from feedback: ${fb.category}`,
          description: fb.comment,
          assignedTo: null,
          resolution: null,
          resolvedAt: null,
          compensation: 0,
          followUpDate: null,
        },
        ...prev,
      ]);
      pushToast(`Escalated to a ${priority} priority complaint`, 'info');
      setActiveTab('complaints');
    },
    [customers, pushToast],
  );

  const shared = {
    customers, setCustomers,
    segments, setSegments,
    transactions, setTransactions,
    feedback, setFeedback,
    complaints, setComplaints,
    addTransaction, saveCustomer, escalateFeedbackToComplaint,
    pushToast, openCustomer,
  };

  return (
    <div className="flex h-full flex-col text-[13px] text-gray-900">
      {/* Tab content */}
      <div className="flex min-h-0 flex-1 flex-col">
        {activeTab === 'segments' && <SegmentsTab {...shared} />}
        {activeTab === 'customers' && <CustomersTab {...shared} />}
        {activeTab === 'credit-ledger' && <CreditLedgerTab {...shared} />}
        {activeTab === 'feedback' && <FeedbackTab {...shared} />}
        {activeTab === 'complaints' && <ComplaintsTab {...shared} />}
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
  feedback: Feedback[];
  setFeedback: React.Dispatch<React.SetStateAction<Feedback[]>>;
  complaints: Complaint[];
  setComplaints: React.Dispatch<React.SetStateAction<Complaint[]>>;
  addTransaction: (customerId: number, type: CreditType, amount: number, description: string, orderId: number | null, staffName: string) => boolean;
  saveCustomer: (data: Customer) => void;
  escalateFeedbackToComplaint: (fb: Feedback) => void;
  pushToast: (message: string, tone?: Toast['tone']) => void;
  openCustomer: (id: number, tab?: CustomerDrawerTab) => void;
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   TAB 1: CUSTOMERS
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

const EMPTY_CUSTOMER = (id: number): Customer => ({
  id, name: '', email: '', phone: '', avatar: '', dateOfBirth: null, anniversary: null,
  address: '', city: 'New York', zipCode: '', segment: 'New', totalOrders: 0, totalSpent: 0,
  averageOrderValue: 0, lastOrderDate: null, lastVisitDate: null, favoriteItems: [],
  dietaryPreferences: [], allergies: [], creditBalance: 0, creditLimit: 100, loyaltyPoints: 0,
  referralCount: 0, notes: '', tags: [], createdAt: TODAY, status: 'Active',
});

function CustomersTab(props: SharedProps) {
  const { customers, openCustomer, saveCustomer, pushToast } = props;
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
      if (q) {
        const hay = `${c.name} ${c.phone} ${c.email} ${c.city} ${c.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [customers, segFilter, statusFilter, query]);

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

      {filtered.length === 0 ? (
        <EmptyState icon={Users} title="No customers found" hint="Try adjusting your filters or add a new customer." />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm transition-all duration-150 hover:shadow-md">
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table className="w-full min-w-[820px] border-collapse text-[12px]">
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
      )}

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
        <div><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} placeholder="Internal notes..." /></div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit}>{isNew ? 'Add Customer' : 'Save Changes'}</Button>
        </div>
      </div>
    </Modal>
  );
}

/* â”€â”€ Customer Detail Drawer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

type CustomerDrawerTab = 'overview' | 'orders' | 'credit' | 'feedback' | 'complaints' | 'notes';

function CustomerDrawer({ customerId, initialTab, onClose, ...props }: SharedProps & { customerId: number; initialTab: CustomerDrawerTab; onClose: () => void }) {
  const { customers, transactions, feedback, complaints, addTransaction, setCustomers, pushToast } = props;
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

  if (!customer) return null;
  const c = customer;

  const [allOrders] = usePosOrdersState();
  const cNorm = normalizePhone(c.phone);
  const customerOrders = useMemo(() => {
    return allOrders.filter((o) => {
      const phones = [
        o.customerPhone,
        (o as any).phone,
        (o as any).takeawayPhone,
        o.dineInPhone,
        (o as any).deliveryPhone,
      ].map((p) => normalizePhone(p)).filter(Boolean);
      const phoneMatch = Boolean(cNorm && phones.some((p) => p === cNorm || cNorm.endsWith(p) || p.endsWith(cNorm)));
      const nameMatch = Boolean(o.customerName && o.customerName.trim().toLowerCase() === c.name.trim().toLowerCase());
      return phoneMatch || nameMatch;
    });
  }, [allOrders, cNorm, c.name]);

  const orderTypeMix = useMemo(() => {
    const labels: Record<string, string> = { 'dine-in': 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };
    const acc: Record<string, number> = {};
    for (const o of customerOrders) {
      if (o.status === 'CANCELLED') continue;
      const k = o.orderType || 'dine-in';
      acc[k] = (acc[k] || 0) + o.total;
    }
    const total = Object.values(acc).reduce((a, b) => a + b, 0);
    if (!total) return [] as { name: string; value: number }[];
    return Object.entries(acc).map(([k, v]) => ({ name: labels[k] || k, value: Math.round((v / total) * 100) }));
  }, [customerOrders]);

  const paymentMix = useMemo(() => {
    const labels: Record<string, string> = { cash: 'Cash', card: 'Card', online: 'Online', split: 'Split' };
    const acc: Record<string, number> = {};
    for (const o of customerOrders) {
      if (o.status === 'CANCELLED') continue;
      const k = o.paymentMethod || 'cash';
      acc[k] = (acc[k] || 0) + o.total;
    }
    const total = Object.values(acc).reduce((a, b) => a + b, 0);
    if (!total) return [] as { name: string; value: number }[];
    return Object.entries(acc).map(([k, v]) => ({ name: labels[k] || k, value: Math.round((v / total) * 100) }));
  }, [customerOrders]);

  const custTxns = transactions.filter((t) => t.customerId === c.id);
  const custFeedback = feedback.filter((f) => f.customerId === c.id);
  const custComplaints = complaints.filter((x) => x.customerId === c.id);

  const drawerTabs: CustomerDrawerTab[] = ['overview', 'orders', 'credit', 'feedback', 'complaints', 'notes'];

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

      <div className="flex-1 min-h-0 overflow-hidden p-4">
        {tab === 'overview' && (
          <div className="inv-no-scrollbar flex h-full min-h-0 flex-col gap-3 overflow-y-auto">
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
            <section className="grid grid-cols-2 gap-3">
              <div className="flex min-w-0 flex-col rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-bold text-black">Sales by Order Type</h3>
                <p className="text-xs text-gray-500">Share of net sales by channel</p>
                {orderTypeMix.length === 0 ? (
                  <p className="py-8 text-center text-[11px] text-gray-400">No sales recorded yet.</p>
                ) : (
                  <div className="mt-2 h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                      <PieChart>
                        <Pie data={orderTypeMix} dataKey="value" nameKey="name" outerRadius="78%" paddingAngle={3} cornerRadius={4} stroke="#fff" strokeWidth={2}>
                          {orderTypeMix.map((entry, i) => (
                            <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                          ))}
                        </Pie>
                        <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ value: (v) => `${v}%` }} />} />
                        <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend()} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
              <div className="flex min-w-0 flex-col rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <h3 className="text-sm font-bold text-black">Sales by Payment Method</h3>
                <p className="text-xs text-gray-500">Share of collected payments</p>
                {paymentMix.length === 0 ? (
                  <p className="py-8 text-center text-[11px] text-gray-400">No payments recorded yet.</p>
                ) : (
                  <div className="mt-2 h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                      <BarChart data={paymentMix} layout="vertical" margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} horizontal={false} />
                        <XAxis type="number" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={(v) => `${v}%`} />
                        <YAxis type="category" dataKey="name" width={52} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                        <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} valueMap={{ value: (v) => `${v}%` }} />} />
                        <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={26}>
                          {paymentMix.map((entry, i) => (
                            <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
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
          <div className="flex h-full min-h-0 flex-col gap-4">
            <div className="rounded-2xl border border-gray-200 p-4 text-center">
              <p className="text-[11px] uppercase tracking-widest text-gray-400">Current Balance</p>
              <p className={`text-3xl font-bold ${c.creditBalance > 0 ? 'text-emerald-600' : c.creditBalance < 0 ? 'text-red-600' : 'text-gray-500'}`}>
                {c.creditBalance < 0 ? '-' : ''}{money(c.creditBalance)}
              </p>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[11px] text-gray-400"><span>Credit used</span><span>Limit {money(c.creditLimit)}</span></div>
                <ProgressBar value={Math.max(0, -c.creditBalance)} max={c.creditLimit || 1} />
              </div>
            </div>
            <div className="flex justify-end"><Button size="sm" onClick={() => setShowAddCredit(true)} disabled={c.status === 'Blacklisted'}><Plus className="h-4 w-4" />Add Credit</Button></div>
            <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-gray-200">
              <div className="inv-no-scrollbar h-full min-h-0 overflow-auto">
              <table className="w-full min-w-[340px] table-fixed border-collapse text-[12px]">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Date</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Type</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Amount</th>
                    <th className="text-[12px] whitespace-nowrap px-3 py-3 font-normal text-center">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {custTxns.map((t) => (
                    <tr key={t.id} className="border-b border-gray-100 transition-colors last:border-0 hover:bg-gray-50 [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0">
                      <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-500">{t.date}</td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center"><CreditTypeBadge type={t.type} /></td>
                      <td className={`text-[12px] font-semibold px-3 py-3 text-center ${t.amount >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{t.amount >= 0 ? '+' : '-'}{money(t.amount)}</td>
                      <td className="text-[12px] font-semibold px-3 py-3 text-center text-gray-900">{money(t.balanceAfter)}</td>
                    </tr>
                  ))}
                  {custTxns.length === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center text-gray-400">No transactions.</td></tr>}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        )}

        {tab === 'feedback' && (
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200">
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
              {custFeedback.length === 0 ? (
                <EmptyState className="h-full border-0 bg-transparent" icon={Heart} title="No feedback" hint="This customer hasn't left feedback yet." />
              ) : (
                <div className="flex flex-col gap-3">
                  {custFeedback.map((f) => (
                    <div key={f.id} className="rounded-xl border border-gray-200 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2"><StarRating rating={f.rating} /><SentimentBadge sentiment={f.sentiment} /></div>
                      <p className="mt-1.5 text-[13px] italic text-gray-700">{f.comment}</p>
                      <p className="mt-1 text-[11px] text-gray-400">{f.category} · {f.date}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'complaints' && (
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200">
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
              {custComplaints.length === 0 ? (
                <EmptyState className="h-full border-0 bg-transparent" icon={MessageSquareWarning} title="No complaints" hint="This customer has no logged complaints." />
              ) : (
                <div className="flex flex-col gap-3">
                  {custComplaints.map((x) => (
                    <div key={x.id} className="rounded-xl border border-gray-200 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2"><PriorityBadge priority={x.priority} /><ComplaintStatusBadge status={x.status} /></div>
                      <p className="mt-1.5 text-[13px] font-semibold text-gray-900">{x.subject}</p>
                      <p className="mt-0.5 text-[11px] text-gray-400">{x.date} · {x.assignedTo ?? 'Unassigned'}</p>
                    </div>
                  ))}
                </div>
              )}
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

          {members.length > 0 && (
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
            {form.autoAssign && (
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
      <div className="flex items-start justify-between gap-2 bg-black px-4 py-3">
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

      <div className="flex flex-1 flex-col gap-3 p-4">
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
          <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: `${segment.color}18`, color: segment.color }}>{segment.type}</span>
          {segment.autoAssign && <span className="rounded-full bg-black px-2 py-0.5 text-[11px] font-semibold text-white">Auto</span>}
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

      <div className="border-t border-gray-100 p-4">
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

type SegmentViewId = 'grid' | 'customers' | 'rules' | 'create';

const SEG_TYPES: SegmentDefType[] = ['VIP', 'Regular', 'New', 'At Risk', 'Lost', 'Corporate', 'Family', 'Custom'];

const RULE_FIELDS: { value: SegmentRule['field']; label: string; numeric: boolean }[] = [
  { value: 'totalSpent', label: 'Total Spent', numeric: true },
  { value: 'totalOrders', label: 'Total Orders', numeric: true },
  { value: 'averageOrderValue', label: 'Avg Order Value', numeric: true },
  { value: 'loyaltyPoints', label: 'Loyalty Points', numeric: true },
  { value: 'city', label: 'City', numeric: false },
  { value: 'tags', label: 'Has Tag', numeric: false },
  { value: 'lastOrderDate', label: 'Last Order Date', numeric: false },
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

/** Header of a segment sub-page (create / rules / customers) — Back + title + actions. */
function SegmentPageHeader({ title, hint, onBack, children }: { title: string; hint: string; onBack: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
      <IconButton title="Back" onClick={onBack} className="border border-gray-200"><ArrowLeft className="h-4 w-4" /></IconButton>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-[15px] font-bold text-gray-900">{title}</h3>
        <p className="truncate text-[12px] text-gray-500">{hint}</p>
      </div>
      {children}
    </div>
  );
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


/** The Segments tab: one page, four views. */
function SegmentsTab(props: SharedProps) {
  const { customers, segments, setSegments, pushToast, openCustomer } = props;
  const [view, setView] = useState<SegmentViewId>('grid');
  const [draft, setDraft] = useState<Segment>(() => emptySegment(1));
  const [editingId, setEditingId] = useState<number | null>(null);
  const [memberId, setMemberId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('All');
  const [sortBy, setSortBy] = useState('Name');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'create' | 'rules'>('create');

  // Cards always carry live member + revenue figures, never the stored ones.
  const rows = useMemo(
    () =>
      segments.map((seg) => {
        const members = segmentMembers(seg, customers);
        return { seg, members, revenue: members.reduce((s, c) => s + c.totalSpent, 0) };
      }),
    [segments, customers],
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

  const openCreate = useCallback(() => {
    setDraft(emptySegment(Math.max(0, ...segments.map((s) => s.id)) + 1));
    setEditingId(null);
    setEditorMode('create');
    setEditorOpen(true);
  }, [segments]);

  const openRules = (seg: Segment) => { setDraft(seg); setEditingId(seg.id); setEditorMode('rules'); setEditorOpen(true); };
  const openMembers = (id: number) => { setMemberId(id); setView('customers'); };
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
      {editorOpen && (
        <Modal
          open
          onClose={closeEditor}
          title=""
          className={modalClassName}
          header={editorHeader}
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
      {view === 'customers' && memberSeg ? (
        <div className="flex min-h-0 flex-1 flex-col gap-5">
          <SegmentPageHeader
            title={memberSeg.name}
            hint={`${memberList.length} customer${memberList.length === 1 ? '' : 's'} · ${memberSeg.type}`}
            onBack={() => setView('grid')}
          >
            <Button variant="secondary" onClick={() => openRules(memberSeg)}><SlidersHorizontal className="h-4 w-4" /> Edit Rules</Button>
          </SegmentPageHeader>

          {memberList.length === 0 ? (
            <EmptyState icon={Users} title="No customers in this segment" hint="Loosen the rules, or wait for matching customers to be added." />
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
        </div>
      ) : (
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
      )}
    </>
  );
}
/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   TAB 3: CREDIT LEDGER
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

// ponytail: short labels for selects only — stored values stay the full CreditType strings
const CREDIT_TYPE_SHORT: Record<CreditType, string> = {
  'Credit Added': 'Added',
  'Credit Used': 'Used',
  'Payment Received': 'Received',
  'Refund Issued': 'Refund',
  Adjustment: 'Adjust',
};
const CREDIT_TYPES = Object.keys(CREDIT_TYPE_SHORT) as CreditType[];

function CreditTypeBadge({ type }: { type: CreditType }) {
  // Solid fills (white on color) and one fixed width so every type tag in the
  // ledger lines up in its column.
  const map: Record<CreditType, string> = {
    'Credit Added': 'bg-emerald-600 text-white',
    'Credit Used': 'bg-blue-600 text-white',
    'Payment Received': 'bg-gray-700 text-white',
    'Refund Issued': 'bg-amber-600 text-white',
    Adjustment: 'bg-violet-600 text-white',
  };
  return (
    <Badge
      className={`!font-normal !py-1 !rounded-sm whitespace-nowrap w-28 justify-center ${map[type]} text-[12px]`}
    >
      {CREDIT_TYPE_SHORT[type]}
    </Badge>
  );
}

function CreditLedgerTab(props: SharedProps) {
  const { customers, transactions, addTransaction, openCustomer, pushToast } = props;
  const [typeFilter, setTypeFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions.filter((t) => {
      if (typeFilter !== 'All' && t.type !== typeFilter) return false;
      if (q) {
        const c = custName(t.customerId);
        const hay = `${c?.name ?? ''} ${t.description} ${t.staffName} ${t.orderId ?? ''} ${t.type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, typeFilter, query, customers]);

  const stats = useMemo(() => {
    const issued = transactions.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const used = transactions.filter((t) => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
    const net = customers.reduce((s, c) => s + c.creditBalance, 0);
    const overdue = customers.filter((c) => c.creditBalance < 0).length;
    return { issued, used, net, overdue };
  }, [transactions, customers]);

  const custName = (id: number) => customers.find((c) => c.id === id);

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
            placeholder="Search transactions by customer, description, staff..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <Select value={typeFilter} onChange={setTypeFilter} options={['All', ...CREDIT_TYPES].map((v) => ({ value: v, label: v === 'All' ? 'All Types' : CREDIT_TYPE_SHORT[v as CreditType] }))} className="w-44" />
      </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm transition-all duration-150 hover:shadow-md">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[860px] border-collapse text-[12px]">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
              <th className="px-3 py-3 text-[12px] font-normal">Date</th>
              <th className="px-3 py-3 text-[12px] font-normal">Customer</th>
              <th className="w-36 min-w-36 px-3 py-3 text-[12px] font-normal">Type</th>
              <th className="px-3 py-3 text-[12px] font-normal">Amount</th>
              <th className="px-3 py-3 text-[12px] font-normal">Balance</th>
              <th className="px-3 py-3 text-[12px] font-normal">Description</th>
              <th className="px-3 py-3 text-[12px] font-normal">Order</th>
              <th className="px-3 py-3 text-[12px] font-normal">Staff</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {filtered.map((t) => {
              const c = custName(t.customerId);
              return (
                <tr key={t.id} onClick={() => openCustomer(t.customerId, 'credit')} className="group cursor-pointer text-center transition-colors [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 hover:bg-gray-50/70">
                  <td className="px-3 py-3 text-[12px] font-normal text-gray-500">{t.date}</td>
                  <td className="px-3 py-3 text-[12px] font-normal">
                    <div className="flex items-center justify-center gap-2">
                      {c && <Avatar name={c.name} initials={c.avatar} size={28} />}
                      <span className="text-[12px] font-normal text-gray-800">{c?.name ?? '—'}</span>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-[12px] font-normal"><CreditTypeBadge type={t.type} /></td>
                  <td className={`px-3 py-3 font-normal tabular-nums ${t.amount >= 0 ? 'text-emerald-600' : t.amount < 0 ? 'text-red-600' : 'text-gray-500'} text-[12px]`}>{t.amount >= 0 ? '+' : '-'}{money(t.amount)}</td>
                  <td className="px-3 py-3 text-[12px] font-normal tabular-nums text-gray-900">{money(t.balanceAfter)}</td>
                  <td className="px-3 py-3 text-[12px] font-normal text-gray-500">{t.description}</td>
                  <td className="px-3 py-3 text-[12px] font-normal text-gray-400">{t.orderId ? `#${t.orderId}` : '—'}</td>
                  <td className="px-3 py-3 text-[12px] font-normal text-gray-500">{t.staffName}</td>
                </tr>
              );
            })}
            {filtered.length === 0 && <tr><td colSpan={8} className="px-3 py-10 text-center text-[12px] font-normal text-gray-400">No transactions match your filters.</td></tr>}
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

  const submit = () => {
    const num = Number(amount);
    if (!num || isNaN(num)) return;
    // Credit Used & Payment received when reducing balance stored as negative for "used".
    const signed = type === 'Credit Used' ? -Math.abs(num) : type === 'Adjustment' ? num : Math.abs(num);
    onSave(customerId, type, signed, description || type);
  };

  return (
    <Modal open onClose={onClose} title="Add Transaction" maxWidth="max-w-sm">
      <div className="flex flex-col gap-3">
        {!fixedCustomerId && (
          <div><Label>Customer</Label><Select value={String(customerId)} onChange={(v) => setCustomerId(Number(v))} options={customers.map((c) => ({ value: String(c.id), label: c.name }))} /></div>
        )}
        <div><Label>Type</Label><Select value={type} onChange={(v) => setType(v as CreditType)} options={CREDIT_TYPES.map((t) => ({ value: t, label: CREDIT_TYPE_SHORT[t] }))} /></div>
        <div><Label>Amount</Label><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /><p className="mt-1 text-[11px] text-gray-400">{type === 'Credit Used' ? 'Recorded as a deduction.' : type === 'Payment Received' ? 'Settles outstanding credited orders oldest-first.' : type === 'Adjustment' ? 'Use a negative value to deduct.' : 'Recorded as a credit.'}</p></div>
        <div><Label>Description</Label><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Reason / reference" /></div>
        <div className="flex justify-end gap-2 pt-1"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit}><Check className="h-4 w-4" />Save</Button></div>
      </div>
    </Modal>
  );
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   TAB 4: FEEDBACK
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

function SentimentBadge({ sentiment }: { sentiment: Sentiment }) {
  const map: Record<Sentiment, string> = { Positive: 'bg-emerald-100 text-emerald-700', Neutral: 'bg-amber-100 text-amber-700', Negative: 'bg-red-100 text-red-700' };
  return <Badge className={map[sentiment]}>{sentiment}</Badge>;
}

function FeedbackTab(props: SharedProps) {
  const { customers, feedback, setFeedback, escalateFeedbackToComplaint, pushToast } = props;
  const [ratingFilter, setRatingFilter] = useState('All');
  const [catFilter, setCatFilter] = useState('All');
  const [sentFilter, setSentFilter] = useState('All');
  const [showAdd, setShowAdd] = useState(false);
  const [respondingId, setRespondingId] = useState<number | null>(null);
  const [responseText, setResponseText] = useState('');

  const filtered = useMemo(() => feedback.filter((f) => {
    if (ratingFilter !== 'All' && f.rating !== Number(ratingFilter)) return false;
    if (catFilter !== 'All' && f.category !== catFilter) return false;
    if (sentFilter !== 'All' && f.sentiment !== sentFilter) return false;
    return true;
  }), [feedback, ratingFilter, catFilter, sentFilter]);

  const stats = useMemo(() => {
    const total = feedback.length;
    const avg = total ? feedback.reduce((s, f) => s + f.rating, 0) / total : 0;
    const positivePct = total ? Math.round((feedback.filter((f) => f.sentiment === 'Positive').length / total) * 100) : 0;
    const pending = feedback.filter((f) => !f.response).length;
    const thisWeek = feedback.filter((f) => relativeDate(f.date).includes('day') || relativeDate(f.date) === 'Today' || relativeDate(f.date) === 'Yesterday').length;
    return { total, avg, positivePct, pending, thisWeek };
  }, [feedback]);

  const submitResponse = (id: number) => {
    setFeedback((prev) => prev.map((f) => (f.id === id ? { ...f, response: responseText, respondedBy: actorName(), respondedAt: TODAY } : f)));
    setRespondingId(null);
    setResponseText('');
    pushToast('Response published');
  };

  // The "Add Feedback" action lives in the admin panel header. It fires a
  // `crm:add-feedback` event which we handle here to open the create form.
  useEffect(() => {
    const onNew = () => setShowAdd(true);
    window.addEventListener('crm:add-feedback', onNew as EventListener);
    return () => window.removeEventListener('crm:add-feedback', onNew as EventListener);
  }, []);

  return (
    <div className="flex flex-col gap-5 pb-6">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-5">
        <StatCard label="Total Reviews" value={String(stats.total)} delta="" positive hint="All customer feedback" icon={Heart} />
        <StatCard label="Avg Rating" value={stats.avg.toFixed(1)} delta="" positive hint="Out of 5 stars" icon={Star} />
        <StatCard label="Positive %" value={`${stats.positivePct}%`} delta="" positive hint="Positive sentiment share" icon={ThumbsUp} />
        <StatCard label="Pending Response" value={String(stats.pending)} delta="" positive={stats.pending === 0} hint="Awaiting a reply" icon={AlertTriangle} />
        <StatCard label="This Week" value={String(stats.thisWeek)} delta="" positive hint="Received in the last 7 days" icon={Zap} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={ratingFilter} onChange={setRatingFilter} options={['All', '5', '4', '3', '2', '1'].map((v) => ({ value: v, label: v === 'All' ? 'All Ratings' : `${v} Stars` }))} className="w-32" />
        <Select value={catFilter} onChange={setCatFilter} options={['All', 'Food Quality', 'Service', 'Ambiance', 'Delivery', 'Value', 'Overall'].map((v) => ({ value: v, label: v === 'All' ? 'All Categories' : v }))} className="w-40" />
        <Select value={sentFilter} onChange={setSentFilter} options={['All', 'Positive', 'Neutral', 'Negative'].map((v) => ({ value: v, label: v === 'All' ? 'All Sentiment' : v }))} className="w-36" />
      </div>
      </div>

      <div className="flex flex-col gap-3">
        {filtered.length === 0 && <EmptyState icon={Heart} title="No feedback found" hint="Try adjusting the filters above." />}
        {filtered.map((f) => {
          const cust = customers.find((c) => c.id === f.customerId);
          return (
            <div key={f.id} className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  {cust && <Avatar name={cust.name} initials={cust.avatar} size={40} />}
                  <div>
                    <p className="text-[13px] font-bold text-gray-900">{f.customerName}</p>
                    <p className="text-[11px] text-gray-400">{f.orderId ?? '—'} · {f.date}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {f.isPublic && <Badge className="bg-gray-100 text-gray-600">Published</Badge>}
                  <SentimentBadge sentiment={f.sentiment} />
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <StarRating rating={f.rating} /><span className="text-[14px] font-bold text-gray-900">{f.rating}.0</span>
                <Badge className="bg-gray-100 text-gray-600">{f.category}</Badge>
              </div>
              <p className="mt-2 text-[13px] italic text-gray-700">&ldquo;{f.comment}&rdquo;</p>

              {f.response ? (
                <div className="mt-3 rounded-xl bg-gray-50 px-3 py-2">
                  <p className="text-[11px] font-semibold text-gray-500">{f.respondedBy} responded · {f.respondedAt}</p>
                  <p className="mt-0.5 text-[12px] text-gray-700">{f.response}</p>
                </div>
              ) : respondingId === f.id ? (
                <div className="mt-3 flex flex-col gap-2">
                  <Textarea value={responseText} onChange={(e) => setResponseText(e.target.value)} rows={2} placeholder="Write a response..." />
                  <div className="flex justify-end gap-2"><Button variant="secondary" size="sm" onClick={() => setRespondingId(null)}>Cancel</Button><Button size="sm" onClick={() => submitResponse(f.id)}><Send className="h-3.5 w-3.5" />Publish</Button></div>
                </div>
              ) : null}

              <div className="mt-3 flex items-center gap-1.5 border-t border-gray-100 pt-3">
                <button className="inline-flex items-center gap-1 text-[12px] font-semibold text-gray-500 hover:text-gray-900" onClick={() => setFeedback((prev) => prev.map((x) => (x.id === f.id ? { ...x, helpful: x.helpful + 1 } : x)))}>
                  <ThumbsUp className="h-3.5 w-3.5" />{f.helpful}
                </button>
                {!f.response && respondingId !== f.id && <Button variant="ghost" size="sm" onClick={() => { setRespondingId(f.id); setResponseText(''); }}><MoreHorizontal className="h-3.5 w-3.5" />Respond</Button>}
                {f.rating <= 2 && <Button variant="danger" size="sm" className="ml-auto" onClick={() => escalateFeedbackToComplaint(f)}><Zap className="h-3.5 w-3.5" />Escalate to Complaint</Button>}
              </div>
            </div>
          );
        })}
      </div>

      {showAdd && (
        <AddFeedbackModal
          customers={customers}
          onClose={() => setShowAdd(false)}
          onSave={(fb) => {
            setFeedback((prev) => [{ ...fb, id: Math.max(0, ...prev.map((x) => x.id)) + 1 }, ...prev]);
            setShowAdd(false);
            pushToast('Feedback added');
          }}
        />
      )}
    </div>
  );
}

function AddFeedbackModal({ customers, onClose, onSave }: { customers: Customer[]; onClose: () => void; onSave: (f: Feedback) => void }) {
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? 0);
  const [orderId, setOrderId] = useState('');
  const [rating, setRating] = useState(5);
  const [category, setCategory] = useState<FeedbackCategory>('Overall');
  const [comment, setComment] = useState('');
  const [isPublic, setIsPublic] = useState(true);

  const submit = () => {
    const cust = customers.find((c) => c.id === customerId);
    if (!cust) return;
    onSave({
      id: 0, customerId, customerName: cust.name, orderId: orderId ? `#${orderId.replace('#', '')}` : null,
      date: TODAY, rating, category, comment, sentiment: sentimentFromRating(rating), isPublic,
      response: null, respondedBy: null, respondedAt: null, helpful: 0,
    });
  };

  return (
    <Modal open onClose={onClose} title="Add Feedback" maxWidth="max-w-sm">
      <div className="flex flex-col gap-3">
        <div><Label>Customer</Label><Select value={String(customerId)} onChange={(v) => setCustomerId(Number(v))} options={customers.map((c) => ({ value: String(c.id), label: c.name }))} /></div>
        <div><Label>Order #</Label><Input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="4821 (optional)" /></div>
        <div><Label>Rating</Label><div className="flex items-center gap-2"><StarRating rating={rating} onChange={setRating} size={24} /><SentimentBadge sentiment={sentimentFromRating(rating)} /></div></div>
        <div><Label>Category</Label><Select value={category} onChange={(v) => setCategory(v as FeedbackCategory)} options={['Food Quality', 'Service', 'Ambiance', 'Delivery', 'Value', 'Overall'].map((c) => ({ value: c, label: c }))} /></div>
        <div><Label>Comment</Label><Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} placeholder="What did the customer say?" /></div>
        <div className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2"><span className="text-[13px] font-semibold text-gray-700">Publish publicly</span><Toggle checked={isPublic} onChange={setIsPublic} /></div>
        <div className="flex justify-end gap-2 pt-1"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit}><Check className="h-4 w-4" />Save</Button></div>
      </div>
    </Modal>
  );
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
   TAB 5: COMPLAINTS
   â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */

function PriorityBadge({ priority }: { priority: Priority }) {
  const map: Record<Priority, string> = { Low: 'bg-gray-100 text-gray-600', Medium: 'bg-blue-100 text-blue-700', High: 'bg-amber-100 text-amber-700', Critical: 'bg-red-100 text-red-700' };
  return <Badge className={map[priority]}>{priority}</Badge>;
}

function ComplaintStatusBadge({ status }: { status: ComplaintStatus }) {
  const map: Record<ComplaintStatus, string> = { Open: 'bg-red-100 text-red-700', 'In Progress': 'bg-blue-100 text-blue-700', Resolved: 'bg-emerald-100 text-emerald-700', Escalated: 'bg-violet-100 text-violet-700', Closed: 'bg-gray-100 text-gray-600' };
  return <Badge className={map[status]}>{status}</Badge>;
}

function ComplaintsTab(props: SharedProps) {
  const { customers, complaints, setComplaints, addTransaction, pushToast } = props;
  const [statusFilter, setStatusFilter] = useState('All');
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [catFilter, setCatFilter] = useState('All');
  const [assignFilter, setAssignFilter] = useState('All');
  const [showAdd, setShowAdd] = useState(false);
  const [detail, setDetail] = useState<Complaint | null>(null);

  const filtered = useMemo(() => complaints.filter((c) => {
    if (statusFilter !== 'All' && c.status !== statusFilter) return false;
    if (priorityFilter !== 'All' && c.priority !== priorityFilter) return false;
    if (catFilter !== 'All' && c.category !== catFilter) return false;
    if (assignFilter !== 'All' && c.assignedTo !== assignFilter) return false;
    return true;
  }), [complaints, statusFilter, priorityFilter, catFilter, assignFilter]);

  const stats = useMemo(() => {
    const total = complaints.length;
    const open = complaints.filter((c) => c.status === 'Open').length;
    const resolved = complaints.filter((c) => c.status === 'Resolved' || c.status === 'Closed').length;
    const resolvedWithDates = complaints.filter((c) => c.resolvedAt);
    const avgDays = resolvedWithDates.length
      ? Math.round(resolvedWithDates.reduce((s, c) => s + Math.max(0, (new Date(c.resolvedAt!).getTime() - new Date(c.date).getTime()) / 86400000), 0) / resolvedWithDates.length)
      : 0;
    const comp = complaints.reduce((s, c) => s + c.compensation, 0);
    return { total, open, resolved, avgDays, comp };
  }, [complaints]);

  const updateComplaint = (updated: Complaint, prevStatus: ComplaintStatus) => {
    setComplaints((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    // Compensation issues credit to the customer.
    if (updated.compensation > 0 && prevStatus !== 'Resolved' && updated.status === 'Resolved') {
      if (addTransaction(updated.customerId, 'Adjustment', updated.compensation, `Complaint compensation #${updated.id}`, updated.orderId ? Number(updated.orderId.replace('#', '')) : null, actorName())) {
        pushToast(`Resolved & issued ${money(updated.compensation)} credit`);
      } else {
        pushToast('Complaint resolved, but the compensation credit was rejected (customer status) — issue it manually from the Credit Ledger', 'error');
      }
    } else {
      pushToast('Complaint updated');
    }
    setDetail(null);
  };

  // The "New Complaint" action lives in the admin panel header. It fires a
  // `crm:add-complaint` event which we handle here to open the create form.
  useEffect(() => {
    const onNew = () => setShowAdd(true);
    window.addEventListener('crm:add-complaint', onNew as EventListener);
    return () => window.removeEventListener('crm:add-complaint', onNew as EventListener);
  }, []);

  return (
    <div className="flex flex-col gap-5 pb-6">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      <div style={{ transform: 'scale(0.9)', transformOrigin: 'top left', width: '111.1%', marginBottom: '-5%' }}>
        <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-5">
          <StatCard label="Total Complaints" value={String(stats.total)} delta="" positive hint="All time" icon={MessageSquareWarning} />
          <StatCard label="Open" value={String(stats.open)} delta="" positive={stats.open === 0} hint="Awaiting resolution" icon={AlertTriangle} />
          <StatCard label="Resolved" value={String(stats.resolved)} delta="" positive hint="Resolved or closed" icon={CheckCircle} />
          <StatCard label="Avg Resolution" value={`${stats.avgDays}d`} delta="" positive hint="Days to resolve" icon={Zap} />
          <StatCard label="Compensation" value={money(stats.comp)} delta="" positive hint="Credit issued as compensation" icon={CreditCard} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={statusFilter} onChange={setStatusFilter} options={['All', 'Open', 'In Progress', 'Resolved', 'Escalated', 'Closed'].map((v) => ({ value: v, label: v === 'All' ? 'All Status' : v }))} className="w-36" />
        <Select value={priorityFilter} onChange={setPriorityFilter} options={['All', 'Low', 'Medium', 'High', 'Critical'].map((v) => ({ value: v, label: v === 'All' ? 'All Priority' : v }))} className="w-32" />
        <Select value={catFilter} onChange={setCatFilter} options={['All', 'Food Quality', 'Service', 'Delivery', 'Billing', 'Hygiene', 'Other'].map((v) => ({ value: v, label: v === 'All' ? 'All Categories' : v }))} className="w-40" />
        <Select value={assignFilter} onChange={setAssignFilter} options={['All', ...STAFF].map((v) => ({ value: v, label: v === 'All' ? 'All Assignees' : v }))} className="w-36" />
      </div>
      </div>

      <div className="overflow-hidden overflow-x-auto rounded-2xl border border-gray-200 bg-white">
        <table className="w-full min-w-[900px] text-left">
          <thead>
            <tr className="border-b border-gray-200 text-[11px] uppercase tracking-widest text-gray-500">
              <th className="px-4 py-3 font-semibold">ID</th><th className="px-4 py-3 font-semibold">Customer</th><th className="px-4 py-3 font-semibold">Subject</th><th className="px-4 py-3 font-semibold">Category</th><th className="px-4 py-3 font-semibold">Priority</th><th className="px-4 py-3 font-semibold">Status</th><th className="px-4 py-3 font-semibold">Assigned</th><th className="px-4 py-3 font-semibold">Date</th><th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {filtered.map((x) => {
              const cust = customers.find((c) => c.id === x.customerId);
              return (
                <tr key={x.id} onClick={() => setDetail(x)} className="cursor-pointer border-b border-gray-100 last:border-0 hover:bg-gray-50">
                  <td className="px-4 py-3 font-semibold text-gray-400">#{x.id}</td>
                  <td className="px-4 py-3"><div className="flex items-center gap-2">{cust && <Avatar name={cust.name} initials={cust.avatar} size={28} />}<span className="font-semibold text-gray-900">{x.customerName}</span></div></td>
                  <td className="max-w-[200px] truncate px-4 py-3 font-semibold text-gray-700">{x.subject}</td>
                  <td className="px-4 py-3"><Badge className="bg-gray-100 text-gray-600">{x.category}</Badge></td>
                  <td className="px-4 py-3"><PriorityBadge priority={x.priority} /></td>
                  <td className="px-4 py-3"><ComplaintStatusBadge status={x.status} /></td>
                  <td className="px-4 py-3 text-gray-500">{x.assignedTo ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-400">{x.date}</td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-0.5">
                      <IconButton title="View" onClick={() => setDetail(x)}><Eye className="h-4 w-4" /></IconButton>
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && <tr><td colSpan={9} className="px-4 py-10 text-center text-gray-400">No complaints match your filters.</td></tr>}
          </tbody>
        </table>
      </div>

      {showAdd && (
        <AddComplaintModal
          customers={customers}
          onClose={() => setShowAdd(false)}
          onSave={(comp) => {
            setComplaints((prev) => [{ ...comp, id: Math.max(0, ...prev.map((x) => x.id)) + 1 }, ...prev]);
            setShowAdd(false);
            pushToast('Complaint logged', 'error');
          }}
        />
      )}

      {detail && (
        <ComplaintDrawer
          complaint={detail}
          customer={customers.find((c) => c.id === detail.customerId)}
          onClose={() => setDetail(null)}
          onSave={updateComplaint}
        />
      )}
    </div>
  );
}

const COMPLAINT_STEPS: ComplaintStatus[] = ['Open', 'In Progress', 'Resolved'];

function ComplaintDrawer({ complaint, customer, onClose, onSave }: { complaint: Complaint; customer?: Customer; onClose: () => void; onSave: (c: Complaint, prev: ComplaintStatus) => void }) {
  const [status, setStatus] = useState<ComplaintStatus>(complaint.status);
  const [assignedTo, setAssignedTo] = useState(complaint.assignedTo ?? '');
  const [resolution, setResolution] = useState(complaint.resolution ?? '');
  const [compensation, setCompensation] = useState(String(complaint.compensation || ''));
  const [followUp, setFollowUp] = useState(complaint.followUpDate ?? '');

  const stepIndex = COMPLAINT_STEPS.indexOf(status);

  const save = () => {
    onSave({
      ...complaint,
      status,
      assignedTo: assignedTo || null,
      resolution: resolution || null,
      resolvedAt: status === 'Resolved' ? TODAY : complaint.resolvedAt,
      compensation: Number(compensation) || 0,
      followUpDate: followUp || null,
    }, complaint.status);
  };

  return (
    <Drawer open onClose={onClose} width="w-[460px]">
      <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
        <div className="flex items-center gap-2">
          <p className="text-[15px] font-bold text-gray-900">Complaint #{complaint.id}</p>
          <PriorityBadge priority={complaint.priority} />
          <ComplaintStatusBadge status={status} />
        </div>
        <IconButton title="Close" onClick={onClose}><X className="h-4 w-4" /></IconButton>
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {customer && (
          <div className="mb-4 flex items-center gap-3 rounded-xl bg-gray-50 px-3 py-2.5">
            <Avatar name={customer.name} initials={customer.avatar} size={36} />
            <div className="flex-1"><p className="text-[13px] font-bold text-gray-900">{customer.name}</p><p className="text-[11px] text-gray-400">{customer.phone}</p></div>
            <SegmentBadge segment={customer.segment} />
          </div>
        )}

        <h4 className="text-[14px] font-bold text-gray-900">{complaint.subject}</h4>
        <p className="mt-1 text-[13px] text-gray-700">{complaint.description}</p>
        <p className="mt-1.5 text-[11px] text-gray-400">{complaint.category} · {complaint.orderId ?? 'No order'} · {complaint.date}</p>

        {/* Stepper */}
        <div className="my-5 flex items-center">
          {COMPLAINT_STEPS.map((s, i) => (
            <div key={s} className="flex flex-1 items-center last:flex-none">
              <div className="flex flex-col items-center">
                <span className={`flex h-7 w-7 items-center justify-center rounded-full font-bold ${i <= stepIndex ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-400'} text-[11px]`}>
                  {i < stepIndex ? <Check className="h-4 w-4" /> : i + 1}
                </span>
                <span className="mt-1 text-[10px] font-semibold text-gray-500">{s}</span>
              </div>
              {i < COMPLAINT_STEPS.length - 1 && <span className={`mx-1 h-0.5 flex-1 ${i < stepIndex ? 'bg-gray-900' : 'bg-gray-200'}`} />}
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Assigned To</Label><Select value={assignedTo} onChange={setAssignedTo} options={[{ value: '', label: 'Unassigned' }, ...STAFF.map((s) => ({ value: s, label: s }))]} /></div>
            <div><Label>Status</Label><Select value={status} onChange={(v) => setStatus(v as ComplaintStatus)} options={['Open', 'In Progress', 'Resolved', 'Escalated', 'Closed'].map((s) => ({ value: s, label: s }))} /></div>
          </div>
          <div><Label>Resolution Notes</Label><Textarea value={resolution} onChange={(e) => setResolution(e.target.value)} rows={3} placeholder="Describe how this was resolved..." /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Compensation (Rs)</Label><Input type="number" value={compensation} onChange={(e) => setCompensation(e.target.value)} placeholder="0" /></div>
            <div><Label>Follow-up Date</Label><Input type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} /></div>
          </div>
          {Number(compensation) > 0 && (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-[12px] font-semibold text-emerald-700"><Gift className="h-4 w-4" />Resolving will issue {money(Number(compensation))} credit to the customer.</div>
          )}
        </div>
      </div>

      <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-4">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={save}><Check className="h-4 w-4" />Save Complaint</Button>
      </div>
    </Drawer>
  );
}

function AddComplaintModal({ customers, onClose, onSave }: { customers: Customer[]; onClose: () => void; onSave: (c: Complaint) => void }) {
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? 0);
  const [orderId, setOrderId] = useState('');
  const [category, setCategory] = useState<ComplaintCategory>('Food Quality');
  const [priority, setPriority] = useState<Priority>('Medium');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');

  // Auto-suggest High priority for VIP + Food Quality/Service.
  const cust = customers.find((c) => c.id === customerId);
  const suggestHigh = cust?.segment === 'VIP' && (category === 'Food Quality' || category === 'Service');
  useEffect(() => { if (suggestHigh) setPriority('High'); }, [suggestHigh]);

  const submit = () => {
    if (!subject.trim() || !cust) return;
    onSave({
      id: 0, customerId, customerName: cust.name, orderId: orderId ? `#${orderId.replace('#', '')}` : null,
      date: TODAY, category, priority, status: 'Open', subject, description,
      assignedTo: null, resolution: null, resolvedAt: null, compensation: 0, followUpDate: null,
    });
  };

  return (
    <Modal open onClose={onClose} title="New Complaint">
      <div className="flex flex-col gap-3">
        <div><Label>Customer</Label><Select value={String(customerId)} onChange={(v) => setCustomerId(Number(v))} options={customers.map((c) => ({ value: String(c.id), label: c.name }))} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label>Order # (optional)</Label><Input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="4821" /></div>
          <div><Label>Category</Label><Select value={category} onChange={(v) => setCategory(v as ComplaintCategory)} options={['Food Quality', 'Service', 'Delivery', 'Billing', 'Hygiene', 'Other'].map((c) => ({ value: c, label: c }))} /></div>
        </div>
        <div>
          <Label>Priority</Label>
          <Select value={priority} onChange={(v) => setPriority(v as Priority)} options={['Low', 'Medium', 'High', 'Critical'].map((p) => ({ value: p, label: p }))} />
          {suggestHigh && <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600"><Zap className="h-3 w-3" />VIP + {category}: High priority suggested.</p>}
        </div>
        <div><Label>Subject</Label><Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Short summary" /></div>
        <div><Label>Description</Label><Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Full details of the complaint..." /></div>
        <div className="flex justify-end gap-2 pt-1"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit}><Check className="h-4 w-4" />Log Complaint</Button></div>
      </div>
    </Modal>
  );
}
