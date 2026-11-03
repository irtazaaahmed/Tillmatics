/**
 * The notification spine.
 *
 * One entry per `type` string the app actually writes, so every screen, sidebar badge,
 * filter and colour reads the same module / priority / destination instead of each
 * caller re-deciding. A new tab joins by adding one key here — its `tab` value must be
 * an id that admin-panel already branches on, or the link lands on a blank screen.
 */

import type { ComponentType } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  ClipboardList,
  Clock,
  ConciergeBell,
  CreditCard,
  Package,
  PackageX,
  ShoppingBag,
  Trash2,
  Undo2,
  Wallet,
  X,
} from 'lucide-react';

export type NotificationModule = 'sales' | 'inventory' | 'purchases' | 'finance' | 'staff' | 'system';

export type NotificationPriority = 'critical' | 'warning' | 'info' | 'success';

/** The Status chip's vocabulary: the payment five the tab already had, plus the rest. */
export type NotificationCategory = 'paid' | 'partial' | 'unpaid' | 'refund' | 'reorder' | 'activity';

export interface NotificationKind {
  module: NotificationModule;
  category: NotificationCategory;
  priority: NotificationPriority;
  /** admin-panel tab id this alert opens. */
  tab: string;
  /** Status chip text. */
  label: string;
  /** Glyph for the alert card's tile. */
  icon: ComponentType<{ className?: string }>;
  /** Text on the button that takes the user to the record. */
  actionLabel: string;
}

export const MODULE_LABEL: Record<NotificationModule, string> = {
  sales: 'Sales',
  inventory: 'Inventory',
  purchases: 'Purchases',
  finance: 'Finance',
  staff: 'Staff',
  system: 'System',
};

/** Caption under each preference switch, so the row says what it covers. */
export const MODULE_BLURB: Record<NotificationModule, string> = {
  sales: 'Bills, holds, kitchen timing and discounts',
  inventory: 'Low stock, out of stock and blocked items',
  purchases: 'Purchase orders and deliveries',
  finance: 'Refunds and payment reversals',
  staff: 'Shifts, attendance and leave',
  system: 'Broadcasts and audit alerts',
};

/** Red critical / orange warning / blue info / green success. */
export const PRIORITY_CHIP: Record<NotificationPriority, string> = {
  critical: 'bg-red-600 text-white ring-1 ring-red-600',
  warning: 'bg-orange-500 text-white ring-1 ring-orange-500',
  info: 'bg-blue-600 text-white ring-1 ring-blue-600',
  success: 'bg-emerald-600 text-white ring-1 ring-emerald-600',
};

/** The same four priorities, softened, for the alert card's icon tile. */
export const PRIORITY_TILE: Record<NotificationPriority, string> = {
  critical: 'bg-red-50 text-red-600',
  warning: 'bg-orange-50 text-orange-600',
  info: 'bg-blue-50 text-blue-600',
  success: 'bg-emerald-50 text-emerald-600',
};

/** Every type string in the app today, each found at its own emit site. */
export const NOTIF_REGISTRY: Record<string, NotificationKind> = {
  paid: { module: 'sales', category: 'paid', priority: 'success', tab: 'order-history', label: 'Paid', icon: CheckCheck, actionLabel: 'Open order history' },
  unpaid: { module: 'sales', category: 'unpaid', priority: 'critical', tab: 'order-history', label: 'Unpaid', icon: AlertTriangle, actionLabel: 'Open order history' },
  partial: { module: 'sales', category: 'partial', priority: 'warning', tab: 'order-history', label: 'Partial', icon: Wallet, actionLabel: 'Open order history' },
  refunded: { module: 'finance', category: 'refund', priority: 'info', tab: 'payments', label: 'Refund', icon: Undo2, actionLabel: 'Open payments' },
  reversed: { module: 'finance', category: 'refund', priority: 'warning', tab: 'payments', label: 'Reversal', icon: Undo2, actionLabel: 'Open payments' },
  'refund-pending': { module: 'finance', category: 'refund', priority: 'warning', tab: 'refunds', label: 'Approval', icon: CreditCard, actionLabel: 'Review refund' },
  'reorder-low': { module: 'inventory', category: 'reorder', priority: 'warning', tab: 'stock-levels', label: 'Low Stock', icon: Package, actionLabel: 'Open stock levels' },
  'reorder-out': { module: 'inventory', category: 'reorder', priority: 'critical', tab: 'stock-levels', label: 'Out of Stock', icon: PackageX, actionLabel: 'Open stock levels' },
  blocked: { module: 'inventory', category: 'activity', priority: 'critical', tab: 'stock-levels', label: 'Blocked', icon: AlertTriangle, actionLabel: 'Open stock levels' },
  hold: { module: 'sales', category: 'activity', priority: 'info', tab: 'held-orders', label: 'Held', icon: ClipboardList, actionLabel: 'Open held orders' },
  recall: { module: 'sales', category: 'activity', priority: 'info', tab: 'held-orders', label: 'Recalled', icon: Undo2, actionLabel: 'Open held orders' },
  'delete-hold': { module: 'sales', category: 'activity', priority: 'warning', tab: 'held-orders', label: 'Hold deleted', icon: Trash2, actionLabel: 'Open held orders' },
  clear: { module: 'sales', category: 'activity', priority: 'info', tab: 'live-orders', label: 'Cleared', icon: X, actionLabel: 'Open live orders' },
  discount: { module: 'sales', category: 'activity', priority: 'info', tab: 'discounts', label: 'Discount', icon: ShoppingBag, actionLabel: 'Open discounts' },
  'discount-removed': { module: 'sales', category: 'activity', priority: 'info', tab: 'discounts', label: 'Discount off', icon: ShoppingBag, actionLabel: 'Open discounts' },
  'kds-ready': { module: 'sales', category: 'activity', priority: 'success', tab: 'live-orders', label: 'Ready', icon: ConciergeBell, actionLabel: 'Open live orders' },
  overdue: { module: 'sales', category: 'activity', priority: 'critical', tab: 'live-orders', label: 'Overdue', icon: Clock, actionLabel: 'Open live orders' },
  alert: { module: 'system', category: 'activity', priority: 'info', tab: 'audit-log', label: 'System', icon: Bell, actionLabel: 'Open audit log' },
};

/** Anything emitted before it has a registry entry — never a blank cell or a wrong label. */
const UNREGISTERED: NotificationKind = {
  module: 'system',
  category: 'activity',
  priority: 'info',
  tab: 'notifications',
  label: 'Other',
  icon: Bell,
  actionLabel: 'Open notifications',
};

export function resolveKind(type: string): NotificationKind {
  return NOTIF_REGISTRY[type.toLowerCase()] ?? UNREGISTERED;
}

const MODULE_ORDER: NotificationModule[] = ['sales', 'inventory', 'purchases', 'finance', 'staff', 'system'];

/**
 * Only modules that have at least one registered type — an option that always
 * returns zero rows reads as broken, so Purchases and Staff appear when their
 * first alert is registered, not before.
 */
export const MODULE_FILTERS: { id: NotificationModule | 'all'; label: string }[] = (() => {
  const live = new Set(Object.values(NOTIF_REGISTRY).map((k) => k.module));
  return [
    { id: 'all' as const, label: 'All Modules' },
    ...MODULE_ORDER.filter((m) => live.has(m)).map((m) => ({ id: m, label: MODULE_LABEL[m] })),
  ];
})();

/** Unread per destination tab: the sidebar badges and the header bell both read this. */
export function unreadByTab(list: { type: string; read: boolean }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const n of list) {
    if (n.read) continue;
    const tab = resolveKind(n.type).tab;
    counts[tab] = (counts[tab] ?? 0) + 1;
  }
  return counts;
}

/* ------------------------------ Preferences ------------------------------- */

const PREFS_KEY = 'pos:notification-prefs';

/** Modules the signed-in user has switched off. Unknown ids are dropped. */
export function loadDisabledModules(): NotificationModule[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const list = parsed?.disabledModules;
    if (!Array.isArray(list)) return [];
    return list.filter((m): m is NotificationModule => MODULE_ORDER.includes(m));
  } catch {
    return [];
  }
}

export function saveDisabledModules(list: NotificationModule[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify({ disabledModules: list }));
  } catch {
    /* private mode / quota — the switch still works for this session */
  }
}
