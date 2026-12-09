'use client';
import { DateField } from '@/components/ui/date-field';
import { SelectField } from '@/components/ui/select-field';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  LayoutDashboard, ShoppingCart, Armchair, BookOpen, Users, Package, BarChart3, Settings,
  Menu, Search, Plus, User, Bell, ChevronLeft, ChevronRight, ChevronDown, X, Pencil, Trash2,
  LogIn, LogOut, Clock, Calendar, DollarSign, ShieldCheck, Check, Phone, Mail, Hash, MapPin,
  Bike, Car, Truck, UtensilsCrossed, Timer, TrendingUp, Grid3X3, List, Banknote, Send, Route,
  PackageCheck, AlertCircle, Eye, Copy, MessageSquare, PhoneCall, Navigation,
} from 'lucide-react';
import {
  ROLES, PERMISSIONS, DAYS, roleBadgeStyle,
  INITIAL_STAFF, INITIAL_SHIFTS, INITIAL_ATTENDANCE, INITIAL_ORDERS, INITIAL_RIDER_LOCATIONS, INITIAL_ROLE_PERMISSIONS,
  type Staff, type Shift, type AttendanceRecord, type DeliveryOrder, type RiderLocation, type RolePermission,
} from './rms-types';
import { StatCard as Card } from '@/components/reports/report-ui';
import { EmptyPanel } from '@/components/inventory/inventory-ui';

const LiveMap = dynamic(() => import('./live-map'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center rounded-2xl border border-gray-100 bg-gray-50 text-sm text-gray-400">
      Loading map…
    </div>
  ),
});

type TabKey = 'staff' | 'roles' | 'schedule' | 'attendance' | 'payroll' | 'dispatch' | 'map';

const NAV = [
  { icon: LayoutDashboard, label: 'Dashboard' },
  { icon: ShoppingCart, label: 'Orders' },
  { icon: Armchair, label: 'Tables' },
  { icon: BookOpen, label: 'Menu' },
  { icon: Users, label: 'Staff', active: true },
  { icon: Package, label: 'Inventory' },
  { icon: BarChart3, label: 'Reports' },
  { icon: Settings, label: 'Settings' },
];

const TABS: { key: TabKey; label: string; icon: typeof Users }[] = [
  { key: 'staff', label: 'All Staff', icon: Users },
  { key: 'roles', label: 'Roles & Permissions', icon: ShieldCheck },
  { key: 'schedule', label: 'Schedule', icon: Calendar },
  { key: 'attendance', label: 'Attendance', icon: Clock },
  { key: 'payroll', label: 'Payroll', icon: Banknote },
  { key: 'dispatch', label: 'Rider Dispatch', icon: Route },
  { key: 'map', label: 'Live Map', icon: MapPin },
];

const PERM_LABEL: Record<string, string> = Object.fromEntries(PERMISSIONS.map((p) => [p.id, p.label]));

/* ---------------------------------- primitives ---------------------------------- */

function Avatar({ initials, size = 40, role }: { initials: string; size?: number; role?: string }) {
  const ring = role ? { boxShadow: `0 0 0 2px ${ROLES[role]?.hex ?? '#e5e7eb'}66` } : undefined;
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full bg-gray-100 font-semibold text-gray-700"
      style={{ width: size, height: size, fontSize: size * 0.32, ...ring }}
    >
      {initials}
    </div>
  );
}

function RoleBadge({ role }: { role: string }) {
  return (
    <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold" style={roleBadgeStyle(role)}>
      {role}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    'On Time': 'bg-emerald-100 text-emerald-700',
    Late: 'bg-amber-100 text-amber-700',
    Absent: 'bg-red-100 text-red-700',
    Pending: 'bg-gray-100 text-gray-600',
    Preparing: 'bg-amber-100 text-amber-700',
    Ready: 'bg-blue-100 text-blue-700',
    Assigned: 'bg-violet-100 text-violet-700',
    'Picked Up': 'bg-indigo-100 text-indigo-700',
    'In Transit': 'bg-teal-100 text-teal-700',
    Delivered: 'bg-emerald-100 text-emerald-700',
    Cancelled: 'bg-red-100 text-red-700',
    Paid: 'bg-emerald-100 text-emerald-700',
    Pending_Pay: 'bg-blue-100 text-blue-700',
  };
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${map[status] ?? 'bg-gray-100 text-gray-600'}`}>
      {status === 'Pending_Pay' ? 'Pending' : status}
    </span>
  );
}

function StatusDot({ staff }: { staff: Staff }) {
  let color = 'bg-gray-300';
  let ping = false;
  if (staff.status === 'Inactive') color = 'bg-red-500';
  else if (staff.status === 'On Leave') color = 'bg-amber-500';
  else if (staff.clockedIn) { color = 'bg-emerald-500'; ping = true; }
  else color = 'bg-blue-500';
  return (
    <span className="relative flex h-2.5 w-2.5">
      {ping && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${color} opacity-60`} />}
      <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${color}`} />
    </span>
  );
}

function Button({
  children, onClick, variant = 'primary', className = '', type = 'button', disabled,
}: {
  children: React.ReactNode; onClick?: () => void; variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  className?: string; type?: 'button' | 'submit'; disabled?: boolean;
}) {
  const styles: Record<string, string> = {
    primary: 'bg-gray-900 text-white hover:bg-gray-800',
    secondary: 'bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200',
    ghost: 'text-gray-400 hover:text-gray-900 hover:bg-gray-50',
    danger: 'bg-red-50 text-red-600 border border-red-100 hover:bg-red-100',
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

function Input(props: React.InputHTMLAttributes<HTMLInputElement> & { icon?: React.ReactNode }) {
  const { icon, className = '', ...rest } = props;
  if (rest.type === 'date') {
    const val = typeof rest.value === 'string' ? rest.value : typeof rest.defaultValue === 'string' ? rest.defaultValue : '';
    return (
      <DateField
        id={rest.id}
        value={val}
        onChange={(iso) => {
          rest.onChange?.({
            target: { value: iso, name: rest.name ?? '' },
            currentTarget: { value: iso, name: rest.name ?? '' },
          } as React.ChangeEvent<HTMLInputElement>);
        }}
        placeholder={rest.placeholder || 'Pick a date'}
        ariaLabel={rest['aria-label']}
        disabled={rest.disabled}
        min={typeof rest.min === 'string' ? rest.min : undefined}
        max={typeof rest.max === 'string' ? rest.max : undefined}
        className={className}
      />
    );
  }
  return (
    <div className="relative w-full">
      {icon && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">{icon}</span>}
      <input
        {...rest}
        className={`w-full rounded-xl border border-gray-200 bg-white py-2.5 text-sm text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-gray-400 focus:ring-1 focus:ring-gray-200 ${icon ? 'pl-9 pr-3' : 'px-3'} ${className}`}
      />
    </div>
  );
}

function Select({ value, onChange, children, className = '' }: {
  value: string; onChange: (v: string) => void; children: React.ReactNode; className?: string;
}) {
  return (
    <SelectField value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      {children}
    </SelectField>
  );
}

function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: () => void; label?: string }) {
  return (
    <button type="button" onClick={onChange} className="flex items-center gap-2 text-left">
      <span className={`flex h-4 w-4 items-center justify-center rounded border transition ${checked ? 'border-gray-900 bg-gray-900' : 'border-gray-300 bg-white'}`}>
        {checked && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
      </span>
      {label && <span className="text-sm text-gray-700">{label}</span>}
    </button>
  );
}

function Modal({ title, onClose, children, footer }: {
  title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-gray-900/30 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="rms-modal w-full max-w-md overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between bg-black px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <Users className="h-5 w-5 text-white" />
            </div>
            <h3 className="text-base font-bold text-white">{title}</h3>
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
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4 rms-scroll">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-4">{footer}</div>}
      </div>
    </div>
  );
}

function Drawer({ title, subtitle, badge, onClose, children }: {
  title: string; subtitle?: string; badge?: React.ReactNode; onClose: () => void; children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[2000] flex justify-end bg-gray-900/20 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="rms-drawer flex h-full w-full max-w-[480px] flex-col overflow-hidden bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between bg-black px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <User className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-base font-bold text-white">{title}</h3>
                {badge}
              </div>
              {subtitle && <p className="truncate text-xs text-gray-300">{subtitle}</p>}
            </div>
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
        <div className="flex-1 overflow-y-auto px-5 py-5 rms-scroll">{children}</div>
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, accent }: { icon: React.ReactNode; label: string; value: string; accent?: string }) {
  return <Card label={label} value={value} delta="" positive valueClassName={accent ?? 'text-gray-900'} />;
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-gray-400">{children}</p>;
}

/* ---------------------------------- main ---------------------------------- */

let idSeq = 1000;
const nextId = () => ++idSeq;

const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Today (local), or `offset` days from it — the date filters' real starting window. */
const dayOffsetIso = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return isoDay(d);
};

/** This week's Mon–Sun dates, derived from the real calendar. */
const currentWeekDates = (): Record<string, string> => {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  return Object.fromEntries(
    DAYS.map((d, i) => {
      const dt = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      return [d, isoDay(dt)];
    }),
  );
};

export default function RmsDashboard() {
  const [staff, setStaff] = useState<Staff[]>(INITIAL_STAFF);
  const [shifts, setShifts] = useState<Shift[]>(INITIAL_SHIFTS);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>(INITIAL_ATTENDANCE);
  const [orders, setOrders] = useState<DeliveryOrder[]>(INITIAL_ORDERS);
  const [riderLocations, setRiderLocations] = useState<RiderLocation[]>(INITIAL_RIDER_LOCATIONS);
  const [rolePermissions, setRolePermissions] = useState<RolePermission>(INITIAL_ROLE_PERMISSIONS);
  const [customRoles, setCustomRoles] = useState<string[]>([]);
  const [paidIds, setPaidIds] = useState<number[]>([]);

  const [tab, setTab] = useState<TabKey>('staff');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  // Header filters (single source of truth)
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [sortBy, setSortBy] = useState('Name');
  const [dateFrom, setDateFrom] = useState(() => dayOffsetIso(-6));
  const [dateTo, setDateTo] = useState(() => dayOffsetIso(0));
  const [cashierView, setCashierView] = useState(false);
  const [mobileFilters, setMobileFilters] = useState(false);

  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);

  // Live Map layer toggles
  const [showRiders, setShowRiders] = useState(true);
  const [showOrders, setShowOrders] = useState(true);

  // modals / drawers
  const [staffModal, setStaffModal] = useState<{ open: boolean; edit: Staff | null }>({ open: false, edit: null });
  const [drawerStaff, setDrawerStaff] = useState<number | null>(null);
  const [shiftModal, setShiftModal] = useState<{ open: boolean; staffId?: number; day?: string }>({ open: false });
  const [customRoleModal, setCustomRoleModal] = useState(false);
  const [orderDrawer, setOrderDrawer] = useState<number | null>(null);
  const [focusRider, setFocusRider] = useState<number | null>(null);
  const [expandedRole, setExpandedRole] = useState<string | null>('Manager');

  const allRoles = useMemo(() => [...Object.keys(ROLES), ...customRoles], [customRoles]);

  const pushToast = useCallback((message: string) => {
    const id = nextId();
    setToasts((t) => [...t, { id, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3000);
  }, []);

  /* ---------- derived ---------- */
  const weekDates = useMemo(() => currentWeekDates(), []);
  const shiftCount = useCallback((sid: number) => shifts.filter((s) => s.staffId === sid).length, [shifts]);

  const filteredStaff = useMemo(() => {
    let list = staff.slice();
    if (cashierView) list = list.filter((s) => s.role === 'Cashier');
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((s) => s.name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q) || s.role.toLowerCase().includes(q));
    }
    if (roleFilter !== 'All') list = list.filter((s) => s.role === roleFilter);
    if (statusFilter !== 'All') list = list.filter((s) => s.status === statusFilter);
    list.sort((a, b) => {
      switch (sortBy) {
        case 'Role': return a.role.localeCompare(b.role);
        case 'Rate': return b.hourlyRate - a.hourlyRate;
        case 'Status': return a.status.localeCompare(b.status);
        case 'Hours': return shiftCount(b.id) - shiftCount(a.id);
        default: return a.name.localeCompare(b.name);
      }
    });
    return list;
  }, [staff, cashierView, search, roleFilter, statusFilter, sortBy, shiftCount]);

  const inRange = useCallback((date: string) => date >= dateFrom && date <= dateTo, [dateFrom, dateTo]);

  const payroll = useMemo(() => {
    let base = staff.filter((s) => s.status !== 'Inactive');
    if (cashierView) base = base.filter((s) => s.role === 'Cashier');
    return base.map((s) => {
      const recs = attendance.filter((a) => a.staffId === s.id && inRange(a.date));
      const totalHours = recs.reduce((sum, r) => sum + r.hours, 0);
      const regular = Math.min(totalHours, 40);
      const ot = Math.max(0, totalHours - 40);
      const regularPay = regular * s.hourlyRate;
      const otPay = ot * s.hourlyRate * 1.5;
      return { staff: s, regular, ot, regularPay, otPay, total: regularPay + otPay, paid: paidIds.includes(s.id) };
    }).sort((a, b) => b.total - a.total);
  }, [staff, attendance, inRange, cashierView, paidIds]);

  const deliveryStaff = useMemo(() => staff.filter((s) => s.role === 'Delivery'), [staff]);
  const activeRiders = useMemo(() => deliveryStaff.filter((s) => s.status === 'Active' && s.clockedIn), [deliveryStaff]);

  /* ---------- actions ---------- */
  const openStaffDrawer = (id: number) => setDrawerStaff(id);

  const toggleClock = (id: number) => {
    setStaff((prev) => prev.map((s) => {
      if (s.id !== id) return s;
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      if (s.clockedIn) {
        // clock out -> attendance record. No recorded clock-in means no hours
        // can be claimed, rather than an invented 09:00 start.
        const inTime = s.lastClockIn ?? '';
        const [ih, im] = inTime ? inTime.split(':').map(Number) : [0, 0];
        const [nh, nm] = hhmm.split(':').map(Number);
        let hours = inTime ? (nh * 60 + nm - (ih * 60 + im)) / 60 : 0;
        if (hours < 0) hours += 24;
        const rec: AttendanceRecord = {
          id: nextId(), staffId: id, date: isoDay(new Date()), clockIn: inTime, clockOut: hhmm,
          hours: Math.round(hours * 10) / 10, status: 'On Time', note: '',
        };
        setAttendance((a) => [rec, ...a]);
        if (s.role === 'Delivery') {
          setRiderLocations((l) => l.filter((x) => x.riderId !== id));
          setOrders((os) => os.map((o) => (o.riderId === id && o.status !== 'Delivered' ? { ...o, riderId: null, status: 'Ready' as const } : o)));
        }
        pushToast(`${s.name} clocked out`);
        return { ...s, clockedIn: false, lastClockOut: hhmm, currentOrderId: null };
      }
      pushToast(`${s.name} clocked in`);
      return { ...s, clockedIn: true, lastClockIn: hhmm };
    }));
  };

  const deleteStaff = (id: number) => {
    const s = staff.find((x) => x.id === id);
    setShifts((sh) => sh.filter((x) => x.staffId !== id));
    setAttendance((a) => a.filter((x) => x.staffId !== id));
    setRiderLocations((l) => l.filter((x) => x.riderId !== id));
    setOrders((os) => os.map((o) => (o.riderId === id ? { ...o, riderId: null, status: o.status === 'Delivered' ? o.status : ('Ready' as const) } : o)));
    setStaff((prev) => prev.filter((x) => x.id !== id));
    if (drawerStaff === id) setDrawerStaff(null);
    if (s) pushToast(`${s.name} removed`);
  };

  const saveStaff = (data: Staff) => {
    if (data.id) {
      setStaff((prev) => prev.map((s) => (s.id === data.id ? data : s)));
      pushToast(`${data.name} updated`);
    } else {
      const created = { ...data, id: nextId(), avatar: data.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase() };
      setStaff((prev) => [...prev, created]);
      pushToast(`${created.name} added`);
    }
    setStaffModal({ open: false, edit: null });
  };

  const addShift = (s: Shift) => {
    setShifts((prev) => [...prev, s]);
    pushToast('Shift added');
    setShiftModal({ open: false });
  };
  const deleteShift = (id: number) => setShifts((prev) => prev.filter((s) => s.id !== id));

  const togglePermission = (role: string, permId: string) => {
    setRolePermissions((prev) => {
      const current = prev[role] ?? [];
      return { ...prev, [role]: current.includes(permId) ? current.filter((p) => p !== permId) : [...current, permId] };
    });
  };

  const assignRider = (orderId: number, riderId: number) => {
    setOrders((os) => os.map((o) => (o.id === orderId ? { ...o, riderId, status: 'Assigned' as const } : o)));
    setStaff((ss) => ss.map((s) => (s.id === riderId ? { ...s, currentOrderId: orderId } : s)));
    pushToast('Rider assigned');
  };

  const advanceOrder = (orderId: number) => {
    const flow: Record<DeliveryOrder['status'], DeliveryOrder['status']> = {
      Pending: 'Preparing', Preparing: 'Ready', Ready: 'Ready', Assigned: 'Picked Up',
      'Picked Up': 'In Transit', 'In Transit': 'Delivered', Delivered: 'Delivered', Cancelled: 'Cancelled',
    };
    setOrders((os) => os.map((o) => (o.id === orderId ? { ...o, status: flow[o.status] } : o)));
  };

  /* ---------- render helpers ---------- */
  const tabBadge = (key: TabKey): number => {
    switch (key) {
      case 'staff': return filteredStaff.length;
      case 'roles': return allRoles.length;
      case 'schedule': return shifts.length;
      case 'attendance': return attendance.filter((a) => inRange(a.date) && (!cashierView || staff.find((s) => s.id === a.staffId)?.role === 'Cashier')).length;
      case 'payroll': return payroll.length;
      case 'dispatch': return orders.filter((o) => o.status !== 'Delivered' && o.status !== 'Cancelled').length;
      case 'map': return activeRiders.length;
    }
  };

  const drawer = drawerStaff != null ? staff.find((s) => s.id === drawerStaff) : null;
  const orderInDrawer = orderDrawer != null ? orders.find((o) => o.id === orderDrawer) : null;

  return (
    <div className="flex h-screen w-full overflow-hidden bg-white font-sans text-gray-900">
      {/* Sidebar (desktop) */}
      <aside className={`hidden shrink-0 flex-col border-r border-gray-200 bg-white transition-all duration-300 lg:flex ${collapsed ? 'w-[72px]' : 'w-60'}`}>
        <div className="flex items-center gap-2.5 px-4 py-5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gray-900 text-white">
            <UtensilsCrossed className="h-4 w-4" />
          </div>
          {!collapsed && <span className="text-base font-extrabold tracking-tight">Restaurant POS ERP</span>}
        </div>
        <nav className="flex-1 space-y-1 px-3 py-2">
          {NAV.map((item) => (
            <button
              key={item.label}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                item.active ? 'bg-gray-900 text-white' : 'text-gray-400 hover:bg-gray-50 hover:text-gray-900'
              }`}
            >
              <item.icon className="h-[18px] w-[18px] shrink-0" />
              {!collapsed && <span>{item.label}</span>}
            </button>
          ))}
        </nav>
        <div className="border-t border-gray-100 p-3">
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-gray-400 transition hover:bg-gray-50 hover:text-gray-900"
          >
            {collapsed ? <ChevronRight className="h-[18px] w-[18px]" /> : <><ChevronLeft className="h-[18px] w-[18px]" /><span>Collapse</span></>}
          </button>
        </div>
      </aside>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-[1500] flex lg:hidden" onClick={() => setSidebarOpen(false)}>
          <div className="absolute inset-0 bg-gray-900/20 backdrop-blur-sm" />
          <div className="rms-drawer-left relative flex w-60 flex-col bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2.5 px-4 py-5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gray-900 text-white"><UtensilsCrossed className="h-4 w-4" /></div>
              <span className="text-base font-extrabold tracking-tight">Restaurant POS ERP</span>
            </div>
            <nav className="flex-1 space-y-1 px-3 py-2">
              {NAV.map((item) => (
                <button key={item.label} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${item.active ? 'bg-gray-900 text-white' : 'text-gray-400 hover:bg-gray-50 hover:text-gray-900'}`}>
                  <item.icon className="h-[18px] w-[18px]" /><span>{item.label}</span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      )}

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="sticky top-0 z-[900] border-b border-gray-100 bg-white/85 backdrop-blur-xl backdrop-saturate-150">
          <div className="flex h-16 items-center gap-3 px-4 lg:px-6">
            <button className="text-gray-500 lg:hidden" onClick={() => setSidebarOpen(true)}><Menu className="h-5 w-5" /></button>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-gray-900">Operations</h1>
              <span className="text-gray-300">/</span>
              <span className="hidden text-sm text-gray-400 sm:inline">{tab === 'dispatch' || tab === 'map' ? 'Rider Dispatch' : 'Staff Directory'}</span>
            </div>

            {/* Filters (desktop) */}
            <div className="ml-auto hidden items-center gap-2 xl:flex">
              <div className="w-52"><Input icon={<Search className="h-4 w-4" />} placeholder="Search staff, orders, riders..." value={search} onChange={(e) => setSearch(e.target.value)} /></div>
              <div className="w-32"><Select value={roleFilter} onChange={setRoleFilter}><option>All</option>{allRoles.map((r) => <option key={r}>{r}</option>)}</Select></div>
              <div className="w-32"><Select value={statusFilter} onChange={setStatusFilter}><option value="All">All Status</option><option>Active</option><option>On Leave</option><option>Inactive</option></Select></div>
              <div className="w-28"><Select value={sortBy} onChange={setSortBy}><option>Name</option><option>Role</option><option>Rate</option><option>Status</option><option>Hours</option></Select></div>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="rounded-xl border border-gray-200 bg-white px-2 py-2.5 text-xs text-gray-600 outline-none focus:border-gray-400" />
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="rounded-xl border border-gray-200 bg-white px-2 py-2.5 text-xs text-gray-600 outline-none focus:border-gray-400" />
              <button
                onClick={() => setCashierView((v) => !v)}
                className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${cashierView ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-400 hover:text-gray-900'}`}
              >
                Cashier View
              </button>
            </div>

            <div className="ml-auto flex items-center gap-2 xl:ml-2">
              <button onClick={() => setMobileFilters((v) => !v)} className="rounded-xl border border-gray-200 px-3 py-2.5 text-xs font-bold text-gray-500 xl:hidden">Filters</button>
              <Button onClick={() => setStaffModal({ open: true, edit: null })}><Plus className="h-4 w-4" /><span className="hidden sm:inline">Add Staff</span></Button>
              <button className="relative flex h-9 w-9 items-center justify-center rounded-xl text-gray-400 hover:bg-gray-50 hover:text-gray-900"><Bell className="h-[18px] w-[18px]" /><span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-red-500" /></button>
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-gray-500"><User className="h-4 w-4" /></div>
            </div>
          </div>

          {/* Mobile filter panel */}
          {mobileFilters && (
            <div className="grid grid-cols-2 gap-2 border-t border-gray-100 px-4 py-3 xl:hidden">
              <div className="col-span-2"><Input icon={<Search className="h-4 w-4" />} placeholder="Search..." value={search} onChange={(e) => setSearch(e.target.value)} /></div>
              <Select value={roleFilter} onChange={setRoleFilter}><option>All</option>{allRoles.map((r) => <option key={r}>{r}</option>)}</Select>
              <Select value={statusFilter} onChange={setStatusFilter}><option value="All">All Status</option><option>Active</option><option>On Leave</option><option>Inactive</option></Select>
              <Select value={sortBy} onChange={setSortBy}><option>Name</option><option>Role</option><option>Rate</option><option>Status</option><option>Hours</option></Select>
              <button onClick={() => setCashierView((v) => !v)} className={`rounded-xl border px-3 py-2.5 text-xs font-bold ${cashierView ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-400'}`}>Cashier View</button>
            </div>
          )}

          {/* Tabs */}
          <div className="no-scrollbar flex gap-1 overflow-x-auto border-t border-gray-100 px-4 lg:px-6">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 transition ${tab === t.key ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-400 hover:text-gray-700'}`}
              >
                <t.icon className="h-4 w-4" />
                <span className="text-[10px] font-bold uppercase tracking-widest">{t.label}</span>
                <span className="rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] font-bold text-gray-500">{tabBadge(t.key)}</span>
              </button>
            ))}
          </div>
        </header>

        {/* Tab content */}
        <main key={tab} className="rms-fade min-w-0 flex-1 overflow-y-auto rms-scroll p-4 lg:p-6">
          {tab === 'staff' && <StaffTab />}
          {tab === 'roles' && <RolesTab />}
          {tab === 'schedule' && <ScheduleTab />}
          {tab === 'attendance' && <AttendanceTab />}
          {tab === 'payroll' && <PayrollTab />}
          {tab === 'dispatch' && <DispatchTab />}
          {tab === 'map' && (
            <div className="flex h-full flex-col gap-3" style={{ height: 'calc(100vh - 152px)' }}>
              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-gray-100 bg-white px-4 py-2.5">
                <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Layers</span>
                <Checkbox checked={showRiders} onChange={() => setShowRiders((v) => !v)} label="Show Riders" />
                <Checkbox checked={showOrders} onChange={() => setShowOrders((v) => !v)} label="Show Orders" />
              </div>
              <div className="min-h-[380px] flex-1">
              <LiveMap
                orders={orders}
                riders={activeRiders}
                riderLocations={riderLocations}
                showRiders={showRiders}
                showOrders={showOrders}
                focusRiderId={focusRider}
                onViewOrder={(id) => { setTab('dispatch'); setOrderDrawer(id); }}
                onViewRider={(id) => { setTab('dispatch'); setFocusRider(id); }}
              />
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Toasts */}
      <div className="pointer-events-none fixed right-4 top-4 z-[3000] flex flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="rms-toast flex items-center gap-2 rounded-xl border border-gray-100 bg-white px-4 py-3 text-sm font-medium text-gray-900 shadow-lg">
            <PackageCheck className="h-4 w-4 text-emerald-500" />{t.message}
          </div>
        ))}
      </div>

      {/* Modals & drawers */}
      {staffModal.open && <StaffModal edit={staffModal.edit} allRoles={allRoles} onClose={() => setStaffModal({ open: false, edit: null })} onSave={saveStaff} />}
      {shiftModal.open && <ShiftModal activeStaff={staff.filter((s) => s.status === 'Active')} preset={shiftModal} onClose={() => setShiftModal({ open: false })} onSave={addShift} />}
      {customRoleModal && <CustomRoleModal onClose={() => setCustomRoleModal(false)} onSave={(name, perms) => { setCustomRoles((r) => [...r, name]); setRolePermissions((p) => ({ ...p, [name]: perms })); ROLES[name] = ROLES[name] ?? { hex: '#0ea5e9' }; setCustomRoleModal(false); pushToast(`Role "${name}" created`); }} />}
      {drawer && <StaffDetailDrawer staff={drawer} />}
      {orderInDrawer && <OrderDetailDrawer order={orderInDrawer} />}
    </div>
  );

  /* ============================= TAB: ALL STAFF ============================= */
  function StaffTab() {
    const activeCount = staff.filter((s) => s.status === 'Active' && (!cashierView || s.role === 'Cashier')).length;
    const clockedIn = staff.filter((s) => s.clockedIn && (!cashierView || s.role === 'Cashier')).length;
    const onLeave = staff.filter((s) => s.status === 'On Leave' && (!cashierView || s.role === 'Cashier')).length;
    const rated = staff.filter((s) => s.status === 'Active' && s.hourlyRate > 0 && (!cashierView || s.role === 'Cashier'));
    const avgRate = rated.length ? rated.reduce((a, s) => a + s.hourlyRate, 0) / rated.length : 0;

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard icon={<Users className="h-4 w-4" />} label="Active Staff" value={String(activeCount)} />
          <StatCard icon={<span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" /></span>} label="Clocked In" value={String(clockedIn)} />
          <StatCard icon={<Timer className="h-4 w-4" />} label="On Leave" value={String(onLeave)} />
          <StatCard icon={<DollarSign className="h-4 w-4" />} label="Avg Rate" value={`$${avgRate.toFixed(2)}`} />
        </div>

        <div className="flex items-center justify-between">
          <p className="text-sm text-gray-400">{filteredStaff.length} members{cashierView ? ' · Cashier view' : ''}</p>
          <div className="flex rounded-xl bg-gray-100 p-0.5">
            <button onClick={() => setView('grid')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${view === 'grid' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400'}`}><Grid3X3 className="h-3.5 w-3.5" />Grid</button>
            <button onClick={() => setView('list')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${view === 'list' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400'}`}><List className="h-3.5 w-3.5" />List</button>
          </div>
        </div>

        {view === 'grid' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {filteredStaff.map((s) => (
              <div key={s.id} onClick={() => openStaffDrawer(s.id)} className="group relative cursor-pointer rounded-2xl border border-gray-100 bg-white p-5 transition hover:border-gray-200 hover:shadow-md">
                <div className="absolute right-3 top-3 flex gap-1 opacity-0 transition group-hover:opacity-100">
                  <button onClick={(e) => { e.stopPropagation(); setStaffModal({ open: true, edit: s }); }} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900"><img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                  <button onClick={(e) => { e.stopPropagation(); toggleClock(s.id); }} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900">{s.clockedIn ? <LogOut className="h-3.5 w-3.5" /> : <LogIn className="h-3.5 w-3.5" />}</button>
                  <button onClick={(e) => { e.stopPropagation(); deleteStaff(s.id); }} className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"><img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                </div>
                <div className="flex items-center gap-3">
                  <Avatar initials={s.avatar} size={44} role={s.role} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-gray-900">{s.name}</p>
                    <p className="truncate text-xs text-gray-400">{s.email}</p>
                  </div>
                </div>
                <div className="mt-3"><RoleBadge role={s.role} /></div>
                <div className="mt-4 flex items-center justify-between">
                  <div className="flex items-center gap-2"><StatusDot staff={s} /><span className="text-xs text-gray-500">{s.status}</span></div>
                  <span className="text-xs text-gray-400">{s.hourlyRate > 0 ? `$${s.hourlyRate.toFixed(2)}/hr` : '—'}</span>
                </div>
                {s.clockedIn && s.lastClockIn && <p className="mt-1 text-[10px] font-semibold text-emerald-600">Clocked in at {s.lastClockIn}</p>}
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto no-scrollbar">
            <table data-erp-table="true" className="w-full min-w-[720px] border-collapse">
              <thead>
                <tr className="border-b border-gray-100 text-left text-[10px] font-bold uppercase tracking-widest text-gray-400">
                  <th className="py-3 pr-4">Staff</th><th className="py-3 pr-4">Role</th><th className="py-3 pr-4">Status</th><th className="py-3 pr-4">Rate</th><th className="py-3 pr-4">Shifts</th><th className="py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredStaff.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No staff match your filters." />
                    </td>
                  </tr>
                ) : (
                filteredStaff.map((s) => (
                  <tr key={s.id} onClick={() => openStaffDrawer(s.id)} className="group cursor-pointer border-b border-gray-100 last:border-0 hover:bg-gray-50">
                    <td className="py-3 pr-4"><div className="flex items-center gap-3"><Avatar initials={s.avatar} size={32} role={s.role} /><div><p className="text-sm font-semibold text-gray-900">{s.name}</p><p className="text-xs text-gray-400">{s.phone}</p></div></div></td>
                    <td className="py-3 pr-4"><RoleBadge role={s.role} /></td>
                    <td className="py-3 pr-4"><div className="flex items-center gap-2"><StatusDot staff={s} /><span className="text-xs text-gray-500">{s.status}</span></div></td>
                    <td className="py-3 pr-4 text-sm text-gray-600">{s.hourlyRate > 0 ? `$${s.hourlyRate.toFixed(2)}` : '—'}</td>
                    <td className="py-3 pr-4 text-sm text-gray-400">{shiftCount(s.id)}</td>
                    <td className="py-3"><div className="flex gap-1 opacity-0 transition group-hover:opacity-100">
                      <button onClick={(e) => { e.stopPropagation(); setStaffModal({ open: true, edit: s }); }} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900"><img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                      <button onClick={(e) => { e.stopPropagation(); toggleClock(s.id); }} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-900">{s.clockedIn ? <LogOut className="h-3.5 w-3.5" /> : <LogIn className="h-3.5 w-3.5" />}</button>
                      <button onClick={(e) => { e.stopPropagation(); deleteStaff(s.id); }} className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"><img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                    </div></td>
                  </tr>
                ))
                )}
              </tbody>
            </table>
          </div>
        )}
        {view === 'grid' && filteredStaff.length === 0 && (
          <p className="py-16 text-center text-sm text-gray-400">No staff match your filters.</p>
        )}
      </div>
    );
  }

  /* ============================= TAB: ROLES ============================= */
  function RolesTab() {
    return (
      <div className="space-y-5">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold text-gray-900">Access Control Matrix</h2>
            <p className="text-sm text-gray-400">Toggle permissions per role. Changes reflect instantly in every staff profile.</p>
          </div>
          <Button variant="secondary" onClick={() => setCustomRoleModal(true)}><Plus className="h-4 w-4" />Create Custom Role</Button>
        </div>
        <div>
          {allRoles.map((role) => {
            const members = staff.filter((s) => s.role === role).length;
            const perms = rolePermissions[role] ?? [];
            const open = expandedRole === role;
            return (
              <div key={role} className="mb-3 rounded-2xl border border-gray-100 bg-white">
                <button onClick={() => setExpandedRole(open ? null : role)} className="flex w-full items-center gap-4 p-4 text-left">
                  <RoleBadge role={role} />
                  <span className="text-sm text-gray-400">{members} member{members !== 1 ? 's' : ''}</span>
                  <span className="text-sm text-gray-400">{perms.length} permission{perms.length !== 1 ? 's' : ''}</span>
                  <ChevronDown className={`ml-auto h-4 w-4 text-gray-400 transition ${open ? 'rotate-180' : ''}`} />
                </button>
                {open && (
                  <div className="grid grid-cols-2 gap-3 border-t border-gray-100 p-4 md:grid-cols-3 xl:grid-cols-4">
                    {PERMISSIONS.map((p) => (
                      <Checkbox key={p.id} checked={perms.includes(p.id)} onChange={() => togglePermission(role, p.id)} label={p.label} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  /* ============================= TAB: SCHEDULE ============================= */
  function ScheduleTab() {
    const [mode, setMode] = useState<'week' | 'day'>('week');
    const [day, setDay] = useState('Mon');
    const list = staff.filter((s) => s.status !== 'Inactive' && (!cashierView || s.role === 'Cashier'));

    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex rounded-xl bg-gray-100 p-0.5">
            {(['week', 'day'] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)} className={`rounded-lg px-4 py-1.5 text-xs font-semibold capitalize transition ${mode === m ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400'}`}>{m}</button>
            ))}
          </div>
          <Button onClick={() => setShiftModal({ open: true })}><Plus className="h-4 w-4" />Add Shift</Button>
        </div>

        {mode === 'week' ? (
          <div className="overflow-x-auto no-scrollbar rounded-2xl border border-gray-100">
            <table data-erp-table="true" className="w-full min-w-[860px] border-collapse">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 w-40 bg-white p-3 text-left text-[10px] font-bold uppercase tracking-widest text-gray-400">Staff</th>
                  {DAYS.map((d) => (
                    <th key={d} className="border-l border-gray-100 p-3 text-left">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">{d}</p>
                      <p className="text-xs text-gray-600">{weekDates[d].slice(8)}</p>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id} className="border-t border-gray-100">
                    <td className="sticky left-0 z-10 bg-white p-3"><div className="flex items-center gap-2"><Avatar initials={s.avatar} size={28} role={s.role} /><span className="truncate text-xs font-semibold text-gray-700">{s.name}</span></div></td>
                    {DAYS.map((d) => {
                      const cell = shifts.filter((sh) => sh.staffId === s.id && sh.day === d);
                      return (
                        <td key={d} className="group border-l border-gray-100 p-2 align-top">
                          <div className="flex flex-col gap-1">
                            {cell.map((sh) => (
                              <button key={sh.id} onClick={() => deleteShift(sh.id)} className="rounded-md px-2 py-1 text-[10px] font-bold transition hover:opacity-70" style={roleBadgeStyle(sh.role)} title="Click to delete">
                                {sh.start}—{sh.end}
                              </button>
                            ))}
                            {cell.length === 0 && (
                              <button onClick={() => setShiftModal({ open: true, staffId: s.id, day: d })} className="flex h-6 items-center justify-center rounded-md bg-gray-100 text-gray-400 opacity-0 transition hover:text-gray-900 group-hover:opacity-100"><Plus className="h-3 w-3" /></button>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="no-scrollbar flex gap-2 overflow-x-auto">
              {DAYS.map((d) => (
                <button key={d} onClick={() => setDay(d)} className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${day === d ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-400'}`}>{d}</button>
              ))}
            </div>
            <div className="space-y-2">
              {list.map((s) => {
                const cell = shifts.filter((sh) => sh.staffId === s.id && sh.day === day);
                return (
                  <div key={s.id} className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-white p-4">
                    <Avatar initials={s.avatar} size={32} role={s.role} />
                    <span className="text-sm font-semibold text-gray-900">{s.name}</span>
                    <div className="ml-auto flex flex-wrap gap-2">
                      {cell.length ? cell.map((sh) => (
                        <button key={sh.id} onClick={() => deleteShift(sh.id)} className="rounded-md px-2 py-1 text-[10px] font-bold hover:opacity-70" style={roleBadgeStyle(sh.role)}>{sh.start}—{sh.end}</button>
                      )) : <span className="text-xs text-gray-400">No shift</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ============================= TAB: ATTENDANCE ============================= */
  function AttendanceTab() {
    const [page, setPage] = useState(0);
    const recs = attendance.filter((a) => inRange(a.date) && (!cashierView || staff.find((s) => s.id === a.staffId)?.role === 'Cashier'));
    const onTime = recs.filter((r) => r.status === 'On Time').length;
    const late = recs.filter((r) => r.status === 'Late').length;
    const absent = recs.filter((r) => r.status === 'Absent').length;
    const pageSize = 10;
    const pages = Math.max(1, Math.ceil(recs.length / pageSize));
    const shown = recs.slice(page * pageSize, page * pageSize + pageSize);

    return (
      <div className="space-y-5">
        <div className="grid grid-cols-3 gap-3">
          <StatCard icon={<Check className="h-4 w-4" />} label="On Time" value={String(onTime)} accent="text-emerald-600" />
          <StatCard icon={<Clock className="h-4 w-4" />} label="Late" value={String(late)} accent="text-amber-600" />
          <StatCard icon={<AlertCircle className="h-4 w-4" />} label="Absent" value={String(absent)} accent="text-red-600" />
        </div>
        <div className="overflow-x-auto no-scrollbar">
          <table data-erp-table="true" className="w-full min-w-[760px] border-collapse">
            <thead><tr className="border-b border-gray-100 text-left text-[10px] font-bold uppercase tracking-widest text-gray-400">
              <th className="py-3 pr-4">Staff</th><th className="py-3 pr-4">Date</th><th className="py-3 pr-4">In</th><th className="py-3 pr-4">Out</th><th className="py-3 pr-4">Hours</th><th className="py-3 pr-4">Status</th><th className="py-3">Note</th>
            </tr></thead>
            <tbody>
              {recs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No attendance in this range." />
                  </td>
                </tr>
              ) : (
              shown.map((r) => {
                const s = staff.find((x) => x.id === r.staffId);
                return (
                  <tr key={r.id} onClick={() => s && openStaffDrawer(s.id)} className="cursor-pointer border-b border-gray-100 last:border-0 hover:bg-gray-50">
                    <td className="py-3 pr-4"><div className="flex items-center gap-2"><Avatar initials={s?.avatar ?? '?'} size={28} role={s?.role} /><span className="text-sm font-semibold text-gray-900">{s?.name ?? 'Unknown'}</span></div></td>
                    <td className="py-3 pr-4 text-sm text-gray-500">{r.date}</td>
                    <td className="py-3 pr-4 text-sm text-gray-500">{r.clockIn ?? '—'}</td>
                    <td className="py-3 pr-4 text-sm text-gray-500">{r.clockOut ?? '—'}</td>
                    <td className="py-3 pr-4 text-sm font-semibold text-gray-900">{r.hours.toFixed(1)}</td>
                    <td className="py-3 pr-4"><StatusBadge status={r.status} /></td>
                    <td className="py-3 text-sm text-gray-400">{r.note || '—'}</td>
                  </tr>
                );
              })
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-2">
            <button disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-gray-200 p-1.5 text-gray-500 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <span className="text-xs text-gray-500">Page {page + 1} of {pages}</span>
            <button disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-gray-200 p-1.5 text-gray-500 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
          </div>
        )}
      </div>
    );
  }

  /* ============================= TAB: PAYROLL ============================= */
  function PayrollTab() {
    const [page, setPage] = useState(0);
    const totalCost = payroll.reduce((a, p) => a + p.total, 0);
    const rated = payroll.filter((p) => p.staff.hourlyRate > 0);
    const avgRate = rated.length ? rated.reduce((a, p) => a + p.staff.hourlyRate, 0) / rated.length : 0;
    const totalOT = payroll.reduce((a, p) => a + p.ot, 0);
    const pageSize = 10;
    const pages = Math.max(1, Math.ceil(payroll.length / pageSize));
    const shown = payroll.slice(page * pageSize, page * pageSize + pageSize);

    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StatCard icon={<Banknote className="h-4 w-4" />} label="Total Cost / Period" value={`$${totalCost.toFixed(2)}`} />
          <StatCard icon={<DollarSign className="h-4 w-4" />} label="Avg Hourly Rate" value={`$${avgRate.toFixed(2)}`} />
          <StatCard icon={<TrendingUp className="h-4 w-4" />} label="Total Overtime" value={`${totalOT.toFixed(1)} h`} accent="text-amber-600" />
        </div>
        <div className="overflow-x-auto no-scrollbar">
          <table data-erp-table="true" className="w-full min-w-[900px] border-collapse">
            <thead><tr className="border-b border-gray-100 text-left text-[10px] font-bold uppercase tracking-widest text-gray-400">
              <th className="py-3 pr-4">Staff</th><th className="py-3 pr-4">Role</th><th className="py-3 pr-4">Reg h</th><th className="py-3 pr-4">OT h</th><th className="py-3 pr-4">Rate</th><th className="py-3 pr-4">Reg Pay</th><th className="py-3 pr-4">OT Pay</th><th className="py-3 pr-4">Total</th><th className="py-3">Payment</th>
            </tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.staff.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                  <td className="py-3 pr-4"><div className="flex items-center gap-2"><Avatar initials={p.staff.avatar} size={28} role={p.staff.role} /><span className="text-sm font-semibold text-gray-900">{p.staff.name}</span></div></td>
                  <td className="py-3 pr-4"><RoleBadge role={p.staff.role} /></td>
                  <td className="py-3 pr-4 text-sm text-gray-600">{p.regular.toFixed(1)}</td>
                  <td className="py-3 pr-4 text-sm text-amber-600">{p.ot.toFixed(1)}</td>
                  <td className="py-3 pr-4 text-sm text-gray-600">${p.staff.hourlyRate.toFixed(2)}</td>
                  <td className="py-3 pr-4 text-sm text-gray-600">${p.regularPay.toFixed(2)}</td>
                  <td className="py-3 pr-4 text-sm text-amber-600">${p.otPay.toFixed(2)}</td>
                  <td className="py-3 pr-4 text-sm font-bold text-gray-900">${p.total.toFixed(2)}</td>
                  <td className="py-3">
                    {p.paid ? <StatusBadge status="Paid" /> : (
                      <button onClick={() => setPaidIds((ids) => [...ids, p.staff.id])} className="rounded-lg bg-gray-900 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-gray-800">Process Payment</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-2">
            <button disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-gray-200 p-1.5 text-gray-500 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <span className="text-xs text-gray-500">Page {page + 1} of {pages}</span>
            <button disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-gray-200 p-1.5 text-gray-500 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
          </div>
        )}
      </div>
    );
  }

  /* ============================= TAB: DISPATCH ============================= */
  function DispatchTab() {
    const [filter, setFilter] = useState('All');
    const [showOffline, setShowOffline] = useState(false);
    const filters = ['All', 'Pending', 'Preparing', 'Ready', 'Assigned', 'In Transit', 'Delivered'];
    const list = orders.filter((o) => filter === 'All' || o.status === filter);
    const inTransit = orders.filter((o) => o.status === 'In Transit').length;
    const pendingAssign = orders.filter((o) => o.status === 'Ready' || o.status === 'Pending').length;
    const delivered = orders.filter((o) => o.status === 'Delivered');
    const avgTime = delivered.length ? Math.round(delivered.reduce((a, o) => a + o.estimatedTime, 0) / delivered.length) : 0;
    const offlineRiders = deliveryStaff.filter((s) => !s.clockedIn || s.status === 'Inactive');

    const actionLabel: Partial<Record<DeliveryOrder['status'], string>> = {
      Pending: 'Start Preparing', Preparing: 'Mark Ready', Assigned: 'Mark Picked Up', 'Picked Up': 'Mark Delivered', 'In Transit': 'Mark Delivered',
    };

    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard icon={<Bike className="h-4 w-4" />} label="Active Riders" value={String(activeRiders.length)} />
          <StatCard icon={<Navigation className="h-4 w-4" />} label="Orders In Transit" value={String(inTransit)} accent="text-teal-600" />
          <StatCard icon={<Package className="h-4 w-4" />} label="Pending Assign" value={String(pendingAssign)} />
          <StatCard icon={<Timer className="h-4 w-4" />} label="Avg Delivery" value={delivered.length ? `${avgTime} min` : '—'} />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
          {/* order queue */}
          <div className="lg:col-span-3">
            <div className="no-scrollbar mb-3 flex gap-2 overflow-x-auto">
              {filters.map((f) => (
                <button key={f} onClick={() => setFilter(f)} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition ${filter === f ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-400'}`}>{f}</button>
              ))}
            </div>
            <div className="space-y-3">
              {list.map((o) => {
                const rider = o.riderId ? staff.find((s) => s.id === o.riderId) : null;
                return (
                  <div key={o.id} className="rounded-2xl border border-gray-100 bg-white p-4">
                    <div className="flex items-start justify-between gap-2">
                      <button onClick={() => setOrderDrawer(o.id)} className="text-sm font-bold text-gray-900 hover:underline">{o.orderNumber}</button>
                      <StatusBadge status={o.status} />
                      <span className="ml-auto text-sm font-bold text-gray-900">${o.total.toFixed(2)}</span>
                    </div>
                    <p className="mt-1 text-sm text-gray-900">{o.customerName} <span className="text-xs text-gray-400">{o.customerPhone}</span></p>
                    <p className="mt-0.5 flex items-center gap-1 text-[13px] text-gray-600"><MapPin className="h-3.5 w-3.5 text-gray-400" />{o.customerAddress}</p>
                    <p className="mt-0.5 truncate text-xs text-gray-400">{o.items.join(', ')}</p>
                    <p className="mt-1 flex items-center gap-1 text-xs text-gray-400"><Clock className="h-3.5 w-3.5" />{o.estimatedTime} min • {o.distance} km</p>
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
                      {rider ? (
                        <div className="flex items-center gap-2"><Avatar initials={rider.avatar} size={24} role="Delivery" /><span className="text-xs font-semibold text-gray-700">{rider.name}</span>{rider.vehicleType && <span className="rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-500">{rider.vehicleType}</span>}</div>
                      ) : (
                        (o.status === 'Ready' || o.status === 'Pending' || o.status === 'Preparing') && (
                          <div className="flex items-center gap-2">
                            <div className="w-40"><Select value="" onChange={(v) => v && assignRider(o.id, Number(v))}><option value="">Assign rider…</option>{activeRiders.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></div>
                          </div>
                        )
                      )}
                      {actionLabel[o.status] && (
                        <button onClick={() => advanceOrder(o.id)} className="ml-auto rounded-xl bg-gray-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-gray-800">{actionLabel[o.status]}</button>
                      )}
                    </div>
                  </div>
                );
              })}
              {list.length === 0 && <p className="py-12 text-center text-sm text-gray-400">No orders in this view.</p>}
            </div>
          </div>

          {/* rider status */}
          <div className="lg:col-span-2">
            <SectionLabel>Active Riders</SectionLabel>
            <div className="space-y-3">
              {activeRiders.map((r) => {
                const order = r.currentOrderId ? orders.find((o) => o.id === r.currentOrderId) : null;
                const loc = riderLocations.find((l) => l.riderId === r.id);
                const VIcon = r.vehicleType === 'Car' ? Car : r.vehicleType === 'Motorcycle' ? Truck : Bike;
                return (
                  <div key={r.id} className="rounded-2xl border border-gray-100 bg-white p-4">
                    <div className="flex items-center gap-3">
                      <div className="relative"><Avatar initials={r.avatar} size={40} role="Delivery" /><span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500" /></div>
                      <div className="min-w-0"><p className="truncate text-sm font-bold text-gray-900">{r.name}</p><RoleBadge role="Delivery" /></div>
                    </div>
                    <div className="mt-3 space-y-1.5 text-xs text-gray-500">
                      <p className="flex items-center gap-1.5"><VIcon className="h-3.5 w-3.5 text-gray-400" />{r.vehicleType ?? 'Vehicle'}{r.licensePlate ? ` • ${r.licensePlate}` : ''}</p>
                      <p className="flex items-center gap-1.5"><Package className="h-3.5 w-3.5 text-gray-400" />{order ? <button onClick={() => setOrderDrawer(order.id)} className="font-semibold text-gray-700 hover:underline">{order.orderNumber}</button> : <span className="font-semibold text-emerald-600">Available</span>}</p>
                      <p className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-gray-400" />{loc ? `${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}` : 'Unknown'}</p>
                    </div>
                    <button onClick={() => { setTab('map'); setFocusRider(r.id); }} className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-gray-200 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"><Eye className="h-3.5 w-3.5" />View on Map</button>
                  </div>
                );
              })}
              {activeRiders.length === 0 && <p className="rounded-2xl border border-gray-100 bg-gray-50 p-4 text-center text-xs text-gray-400">No active riders.</p>}

              <button onClick={() => setShowOffline((v) => !v)} className="flex w-full items-center justify-between rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3 text-xs font-bold uppercase tracking-widest text-gray-400">
                Offline Riders ({offlineRiders.length}) <ChevronDown className={`h-4 w-4 transition ${showOffline ? 'rotate-180' : ''}`} />
              </button>
              {showOffline && offlineRiders.map((r) => (
                <div key={r.id} className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-gray-50 p-3 opacity-70">
                  <Avatar initials={r.avatar} size={32} /><div><p className="text-sm font-semibold text-gray-700">{r.name}</p><p className="text-xs text-gray-400">{r.status === 'Inactive' ? 'Inactive' : 'Off shift'}</p></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* ============================= STAFF DETAIL DRAWER ============================= */
  function StaffDetailDrawer({ staff: s }: { staff: Staff }) {
    const recs = attendance.filter((a) => a.staffId === s.id).slice(0, 5);
    const myShifts = shifts.filter((sh) => sh.staffId === s.id);
    const totalHours = attendance.filter((a) => a.staffId === s.id && inRange(a.date)).reduce((a, r) => a + r.hours, 0);
    const regular = Math.min(totalHours, 40); const ot = Math.max(0, totalHours - 40);
    const totalPay = regular * s.hourlyRate + ot * s.hourlyRate * 1.5;
    const perms = rolePermissions[s.role] ?? [];
    const order = s.currentOrderId ? orders.find((o) => o.id === s.currentOrderId) : null;
    const VIcon = s.vehicleType === 'Car' ? Car : s.vehicleType === 'Motorcycle' ? Truck : Bike;

    return (
      <Drawer title={s.name} subtitle={s.email} badge={<RoleBadge role={s.role} />} onClose={() => setDrawerStaff(null)}>
        <div className="space-y-8">
          <div>
            <SectionLabel>Contact</SectionLabel>
            <ul className="space-y-2 text-sm text-gray-700">
              <li className="flex items-center gap-2"><Mail className="h-4 w-4 text-gray-400" />{s.email}</li>
              <li className="flex items-center gap-2"><Phone className="h-4 w-4 text-gray-400" />{s.phone}</li>
              <li className="flex items-center gap-2"><Calendar className="h-4 w-4 text-gray-400" />Hired {s.hireDate}</li>
              {s.pin && <li className="flex items-center gap-2"><Hash className="h-4 w-4 text-gray-400" />PIN {s.pin}</li>}
              <li className="flex items-center gap-2"><MapPin className="h-4 w-4 text-gray-400" />{s.address}</li>
            </ul>
          </div>

          <div>
            <SectionLabel>Status & Actions</SectionLabel>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2"><StatusDot staff={s} /><span className="text-sm text-gray-600">{s.clockedIn ? `Clocked in at ${s.lastClockIn}` : s.status}</span></div>
              <Button variant={s.clockedIn ? 'secondary' : 'primary'} className="ml-auto" onClick={() => toggleClock(s.id)}>{s.clockedIn ? <><LogOut className="h-4 w-4" />Clock Out</> : <><LogIn className="h-4 w-4" />Clock In</>}</Button>
            </div>
          </div>

          <div>
            <SectionLabel>Payroll Summary</SectionLabel>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-gray-50 p-3"><p className="text-[10px] uppercase tracking-widest text-gray-400">Hours</p><p className="text-lg font-bold text-gray-900">{totalHours.toFixed(1)}</p></div>
              <div className="rounded-xl bg-gray-50 p-3"><p className="text-[10px] uppercase tracking-widest text-gray-400">Overtime</p><p className="text-lg font-bold text-amber-600">{ot.toFixed(1)}</p></div>
              <div className="rounded-xl bg-gray-50 p-3"><p className="text-[10px] uppercase tracking-widest text-gray-400">Rate</p><p className="text-lg font-bold text-gray-900">${s.hourlyRate.toFixed(2)}</p></div>
              <div className="rounded-xl bg-gray-50 p-3"><p className="text-[10px] uppercase tracking-widest text-gray-400">Total Pay</p><p className="text-lg font-bold text-emerald-600">${totalPay.toFixed(2)}</p></div>
            </div>
          </div>

          <div>
            <SectionLabel>Upcoming Shifts</SectionLabel>
            {myShifts.length ? (
              <ul className="space-y-2">
                {myShifts.map((sh) => (
                  <li key={sh.id} className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-xs font-bold text-gray-600">{sh.day[0]}</span>
                    <div><p className="text-sm font-semibold text-gray-900">{sh.day}</p><p className="text-xs text-gray-400">{sh.start}—{sh.end}</p></div>
                    <button onClick={() => deleteShift(sh.id)} className="ml-auto text-gray-300 hover:text-red-500"><X className="h-4 w-4" /></button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-gray-400">No shifts assigned</p>}
          </div>

          <div>
            <SectionLabel>Recent Activity</SectionLabel>
            {recs.length ? (
              <ul className="space-y-2">
                {recs.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 text-sm">
                    <span className="text-gray-500">{r.date}</span>
                    <span className="text-gray-400">{r.clockIn ?? '—'}→{r.clockOut ?? '—'}</span>
                    <span className="text-gray-500">{r.hours.toFixed(1)}h</span>
                    <span className="ml-auto"><StatusBadge status={r.status} /></span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-gray-400">No records</p>}
          </div>

          <div>
            <SectionLabel>Permissions</SectionLabel>
            <div className="flex flex-wrap gap-1.5">
              {perms.length ? perms.map((p) => <span key={p} className="rounded-md bg-gray-100 px-2 py-1 text-[10px] text-gray-600">{PERM_LABEL[p] ?? p}</span>) : <span className="text-sm text-gray-400">No permissions</span>}
            </div>
          </div>

          {s.role === 'Delivery' && (
            <div>
              <SectionLabel>Delivery Info</SectionLabel>
              <div className="space-y-2 text-sm text-gray-700">
                <p className="flex items-center gap-2"><VIcon className="h-4 w-4 text-gray-400" />{s.vehicleType ?? 'No vehicle'}{s.licensePlate ? ` • ${s.licensePlate}` : ''}</p>
                <p className="flex items-center gap-2"><Package className="h-4 w-4 text-gray-400" />{order ? <button onClick={() => { setDrawerStaff(null); setTab('dispatch'); setOrderDrawer(order.id); }} className="font-semibold hover:underline">{order.orderNumber}</button> : 'No active order'}</p>
                <p className="flex items-center gap-2"><MapPin className="h-4 w-4 text-gray-400" />{s.lat && s.lng ? `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}` : 'Location unknown'}</p>
              </div>
            </div>
          )}
        </div>
      </Drawer>
    );
  }

  /* ============================= ORDER DETAIL DRAWER ============================= */
  function OrderDetailDrawer({ order: o }: { order: DeliveryOrder }) {
    const rider = o.riderId ? staff.find((s) => s.id === o.riderId) : null;
    const [notes, setNotes] = useState(o.notes);
    const steps = ['Placed', 'Preparing', 'Ready', 'Picked Up', 'Delivered'];
    const stepIndex = { Pending: 0, Preparing: 1, Ready: 2, Assigned: 2, 'Picked Up': 3, 'In Transit': 3, Delivered: 4, Cancelled: 0 }[o.status];
    const actionLabel: Partial<Record<DeliveryOrder['status'], string>> = { Pending: 'Start Preparing', Preparing: 'Mark Ready', Assigned: 'Mark Picked Up', 'Picked Up': 'Mark Delivered', 'In Transit': 'Mark Delivered' };

    return (
      <Drawer title={o.orderNumber} subtitle={o.createdAt} badge={<StatusBadge status={o.status} />} onClose={() => setOrderDrawer(null)}>
        <div className="space-y-8">
          <div>
            <SectionLabel>Customer</SectionLabel>
            <p className="text-sm font-semibold text-gray-900">{o.customerName}</p>
            <p className="text-sm text-gray-500">{o.customerPhone}</p>
            <div className="mt-2 flex items-center gap-2">
              <p className="flex items-center gap-1.5 text-sm text-gray-600"><MapPin className="h-4 w-4 text-gray-400" />{o.customerAddress}</p>
              <button onClick={() => { navigator.clipboard?.writeText(o.customerAddress); pushToast('Address copied'); }} className="text-gray-300 hover:text-gray-700"><Copy className="h-3.5 w-3.5" /></button>
            </div>
          </div>

          <div>
            <SectionLabel>Items</SectionLabel>
            <ul className="space-y-1.5">
              {o.items.map((it, i) => <li key={i} className="flex justify-between text-sm text-gray-700"><span>{it}</span></li>)}
              <li className="flex justify-between border-t border-gray-100 pt-2 text-sm font-bold text-gray-900"><span>Total</span><span>${o.total.toFixed(2)}</span></li>
            </ul>
          </div>

          <div>
            <SectionLabel>Status Timeline</SectionLabel>
            <ol className="relative ml-2">
              {steps.map((st, i) => {
                const done = i <= stepIndex;
                const current = i === stepIndex;
                return (
                  <li key={st} className="flex gap-3 pb-4 last:pb-0">
                    <div className="flex flex-col items-center">
                      <span className={`flex h-4 w-4 items-center justify-center rounded-full ${done ? 'bg-gray-900' : 'bg-gray-200'}`}>{current && <span className="h-1.5 w-1.5 rounded-full bg-white" />}</span>
                      {i < steps.length - 1 && <span className={`w-px flex-1 ${i < stepIndex ? 'bg-gray-900' : 'bg-gray-100'}`} style={{ minHeight: 20 }} />}
                    </div>
                    <span className={`text-sm ${done ? 'font-semibold text-gray-900' : 'text-gray-400'}`}>{st}</span>
                  </li>
                );
              })}
            </ol>
          </div>

          {rider && (
            <div>
              <SectionLabel>Assigned Rider</SectionLabel>
              <div className="flex items-center gap-3">
                <Avatar initials={rider.avatar} size={40} role="Delivery" />
                <div><p className="text-sm font-bold text-gray-900">{rider.name}</p><p className="text-xs text-gray-400">{rider.vehicleType}{rider.licensePlate ? ` • ${rider.licensePlate}` : ''}</p></div>
                <div className="ml-auto flex gap-2">
                  <button className="flex h-8 w-8 items-center justify-center rounded-lg bg-gray-900 text-white"><PhoneCall className="h-4 w-4" /></button>
                  <button className="flex h-8 w-8 items-center justify-center rounded-lg bg-gray-900 text-white"><MessageSquare className="h-4 w-4" /></button>
                </div>
              </div>
            </div>
          )}

          <div>
            <SectionLabel>Notes</SectionLabel>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => setOrders((os) => os.map((x) => (x.id === o.id ? { ...x, notes } : x)))} rows={3} className="w-full rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-900 outline-none focus:border-gray-400 focus:ring-1 focus:ring-gray-200" placeholder="Add delivery notes…" />
          </div>

          <div className="flex flex-wrap gap-2">
            {!rider && (o.status === 'Ready' || o.status === 'Pending' || o.status === 'Preparing') && (
              <div className="w-full"><Select value="" onChange={(v) => v && assignRider(o.id, Number(v))}><option value="">Assign rider…</option>{activeRiders.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></div>
            )}
            {actionLabel[o.status] && <Button className="flex-1" onClick={() => advanceOrder(o.id)}><Send className="h-4 w-4" />{actionLabel[o.status]}</Button>}
          </div>
        </div>
      </Drawer>
    );
  }
}

/* ============================= STAFF MODAL ============================= */
function StaffModal({ edit, allRoles, onClose, onSave }: {
  edit: Staff | null; allRoles: string[]; onClose: () => void; onSave: (s: Staff) => void;
}) {
  const [form, setForm] = useState<Staff>(
    edit ?? {
      id: 0, name: '', email: '', phone: '', role: 'Waiter', status: 'Active', hourlyRate: 0,
      hireDate: '', avatar: '', shifts: [], clockedIn: false, lastClockIn: null, lastClockOut: null,
      pin: '', address: '', lat: null, lng: null, vehicleType: null, licensePlate: null, currentOrderId: null,
    }
  );
  const set = <K extends keyof Staff>(k: K, v: Staff[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggleDay = (d: string) => set('shifts', form.shifts.includes(d) ? form.shifts.filter((x) => x !== d) : [...form.shifts, d]);

  const submit = () => {
    if (!form.name.trim() || !form.email.trim()) return;
    const pin = form.pin.trim();
    onSave({ ...form, pin });
  };

  return (
    <Modal title={edit ? 'Edit Staff Member' : 'Add Staff Member'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-gray-500">Full Name</label><Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Jane Doe" /></div>
        <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-gray-500">Email</label><Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="jane@bistroos.com" /></div>
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Phone</label><Input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+1 555 0000" /></div>
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Role</label><Select value={form.role} onChange={(v) => set('role', v)}>{allRoles.map((r) => <option key={r}>{r}</option>)}</Select></div>
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Hourly Rate</label><Input type="number" step="0.5" value={form.hourlyRate} onChange={(e) => set('hourlyRate', Number(e.target.value))} /></div>
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Hire Date</label><Input type="date" value={form.hireDate} onChange={(e) => set('hireDate', e.target.value)} /></div>
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">PIN</label><Input value={form.pin} onChange={(e) => set('pin', e.target.value)} placeholder="4 digits" maxLength={4} /></div>
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Status</label><Select value={form.status} onChange={(v) => set('status', v as Staff['status'])}><option>Active</option><option>On Leave</option><option>Inactive</option></Select></div>
        <div className="col-span-2"><label className="mb-1 block text-xs font-semibold text-gray-500">Address</label><Input value={form.address} onChange={(e) => set('address', e.target.value)} placeholder="123 Main St" /></div>
        {form.role === 'Delivery' && (
          <>
            <div><label className="mb-1 block text-xs font-semibold text-gray-500">Vehicle Type</label><Select value={form.vehicleType ?? 'Bicycle'} onChange={(v) => set('vehicleType', v as Staff['vehicleType'])}><option>Bicycle</option><option>Motorcycle</option><option>Car</option></Select></div>
            <div><label className="mb-1 block text-xs font-semibold text-gray-500">License Plate</label><Input value={form.licensePlate ?? ''} onChange={(e) => set('licensePlate', e.target.value)} placeholder="NY-0000" /></div>
          </>
        )}
        <div className="col-span-2">
          <label className="mb-1 block text-xs font-semibold text-gray-500">Shift Availability</label>
          <div className="flex flex-wrap gap-2">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <button key={d} type="button" onClick={() => toggleDay(d)} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${form.shifts.includes(d) ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-400 hover:text-gray-900'}`}>{d}</button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ============================= SHIFT MODAL ============================= */
function ShiftModal({ activeStaff, preset, onClose, onSave }: {
  activeStaff: Staff[]; preset: { staffId?: number; day?: string }; onClose: () => void; onSave: (s: Shift) => void;
}) {
  const [staffId, setStaffId] = useState(String(preset.staffId ?? activeStaff[0]?.id ?? ''));
  const [day, setDay] = useState(preset.day ?? 'Mon');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const chosen = activeStaff.find((s) => s.id === Number(staffId));
  const [role, setRole] = useState(chosen?.role ?? 'Waiter');

  const submit = () => {
    if (!staffId) return;
    onSave({ id: nextId(), staffId: Number(staffId), day, start, end, role, date: currentWeekDates()[day] });
  };

  return (
    <Modal title="Add Shift" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit}>Save</Button></>}>
      <div className="space-y-3">
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Staff</label><Select value={staffId} onChange={(v) => { setStaffId(v); const s = activeStaff.find((x) => x.id === Number(v)); if (s) setRole(s.role); }}>{activeStaff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></div>
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Day</label><Select value={day} onChange={setDay}>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <option key={d}>{d}</option>)}</Select></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="mb-1 block text-xs font-semibold text-gray-500">Start</label><Input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></div>
          <div><label className="mb-1 block text-xs font-semibold text-gray-500">End</label><Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
        </div>
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Role Override</label><Select value={role} onChange={setRole}>{Object.keys(ROLES).map((r) => <option key={r}>{r}</option>)}</Select></div>
      </div>
    </Modal>
  );
}

/* ============================= CUSTOM ROLE MODAL ============================= */
function CustomRoleModal({ onClose, onSave }: { onClose: () => void; onSave: (name: string, perms: string[]) => void }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('#0ea5e9');
  const [perms, setPerms] = useState<string[]>([]);
  const toggle = (id: string) => setPerms((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const submit = () => {
    if (!name.trim()) return;
    ROLES[name] = { hex: color };
    onSave(name, perms);
  };

  return (
    <Modal title="Create Custom Role" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit}>Save</Button></>}>
      <div className="space-y-3">
        <div><label className="mb-1 block text-xs font-semibold text-gray-500">Role Name</label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Shift Lead" /></div>
        <div className="flex items-center gap-3">
          <label className="text-xs font-semibold text-gray-500">Color</label>
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-9 w-14 cursor-pointer rounded-lg border border-gray-200 bg-white p-1" />
          <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold" style={{ backgroundColor: `${color}1a`, color, border: `1px solid ${color}33` }}>{name || 'Preview'}</span>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-gray-500">Permissions</label>
          <div className="grid grid-cols-2 gap-2">
            {PERMISSIONS.map((p) => <Checkbox key={p.id} checked={perms.includes(p.id)} onChange={() => toggle(p.id)} label={p.label} />)}
          </div>
        </div>
      </div>
    </Modal>
  );
}
