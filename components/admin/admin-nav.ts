/**
 * The full admin-panel back-office navigation, mirroring the platform sidebar
 * spec. Kept separate from `admin-panel.tsx` so other views (e.g. the
 * Operational settings map) can reuse the same tab list without importing the
 * whole panel.
 *
 * Restored verbatim after the 9/15 revert — the list is identical to the one
 * inlined in `admin-panel.tsx`.
 */
import type { AdminNavItem } from './admin-sidebar';
import {
  LayoutDashboard,
  LayoutGrid,
  TrendingUp,
  Bell,
  FileBarChart,
  Gauge,
  ShoppingBag,
  Boxes,
  Banknote,
  Percent,
  Users,
  Contact,
  Undo2,
  ScrollText,
  PauseCircle,
  History,
  ShoppingCart,
  UtensilsCrossed,
  TagsIcon,
  Gift,
  ChefHat,
  Truck,
  Trash2,
  Megaphone,
  CreditCard,
  ConciergeBell,
  Table2,
  CalendarClock,
  MonitorSmartphone,
  Bike,
  Clock,
  Landmark,
  Cog,
  Settings,
  Plug,
  DatabaseBackup,
  Heart,
  HandCoins,
  MessageSquare,
  Ticket,
  Calculator,
} from 'lucide-react';

export const NAV_ITEMS: AdminNavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    children: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'analytics', label: 'Analytics', icon: TrendingUp },
      { id: 'notifications', label: 'Notifications', icon: Bell, badge: 5 },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: FileBarChart,
    children: [
      { id: 'rpt-summary', label: 'BSR', icon: Gauge },
      { id: 'rpt-sales', label: 'Sales', icon: TrendingUp },
      { id: 'rpt-items', label: 'Items', icon: ShoppingBag },
      { id: 'rpt-inventory', label: 'Inventory', icon: Boxes },
      { id: 'rpt-financial', label: 'Financial', icon: Banknote },
      { id: 'rpt-tax', label: 'Tax', icon: Percent },
      { id: 'rpt-staff', label: 'Staff', icon: Users },
      { id: 'rpt-customer', label: 'Customers', icon: Contact },
      { id: 'rpt-discounts', label: 'Discounts', icon: Undo2 },
    ],
  },
  {
    id: 'pos',
    label: 'Operations',
    icon: ShoppingCart,
    children: [
      { id: 'live-orders', label: 'Live Orders', icon: ScrollText },
      { id: 'held-orders', label: 'Held Orders', icon: PauseCircle },
      { id: 'order-history', label: 'Order History', icon: History },
    ],
  },
  {
    id: 'catalog',
    label: 'Catalog',
    icon: UtensilsCrossed,
    children: [
      { id: 'categories', label: 'Categories', icon: TagsIcon },
      { id: 'products', label: 'Products', icon: ShoppingBag },
      { id: 'combos', label: 'Combos', icon: Gift },
      { id: 'recipes', label: 'Recipes', icon: ChefHat },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    icon: Boxes,
    dot: true,
    children: [
      { id: 'stock-levels', label: 'Stock Levels', icon: Boxes },
      { id: 'purchase-orders', label: 'Procurement', icon: ShoppingCart },
      { id: 'suppliers', label: 'Suppliers', icon: Truck },
      { id: 'wastage', label: 'Wastage', icon: Trash2 },
    ],
  },
  {
    id: 'crm',
    label: 'CRM',
    icon: Contact,
    children: [
      { id: 'segments', label: 'Segments', icon: LayoutGrid },
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'credit-ledger', label: 'Credit Ledger', icon: HandCoins },
      { id: 'feedback', label: 'Feedback', icon: Heart },
      { id: 'complaints', label: 'Complaints', icon: MessageSquare },
    ],
  },
  {
    id: 'loyalty',
    label: 'Marketing',
    icon: Megaphone,
    children: [
      { id: 'loyalty-program', label: 'Loyalty', icon: Gift },
      { id: 'coupons', label: 'Coupons', icon: Ticket },
      { id: 'gift-cards', label: 'Gift Cards', icon: CreditCard },
      { id: 'campaigns', label: 'Campaigns', icon: Megaphone },
    ],
  },
  {
    id: 'foh',
    label: 'Front of House',
    icon: ConciergeBell,
    children: [
      { id: 'tables', label: 'Tables', icon: Table2 },
      { id: 'reservations', label: 'Reservations', icon: CalendarClock },
      { id: 'kds-settings', label: 'Kitchen Display', icon: MonitorSmartphone },
      { id: 'delivery', label: 'Delivery', icon: Bike },
    ],
  },
  {
    id: 'staff',
    label: 'Staff',
    icon: Users,
    children: [
      { id: 'team', label: 'Employees', icon: Users },
      { id: 'shifts', label: 'Shifts', icon: Banknote },
      { id: 'attendance', label: 'Attendance', icon: Clock },
      { id: 'payroll', label: 'Payroll', icon: Banknote },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    icon: Landmark,
    children: [
      { id: 'payments', label: 'Payments', icon: CreditCard },
      { id: 'taxes', label: 'Taxes', icon: Percent },
      { id: 'reconciliation', label: 'Reconciliation', icon: Calculator },
      { id: 'financial-reports', label: 'Financials', icon: FileBarChart },
    ],
  },
  {
    id: 'administration',
    label: 'Admin',
    icon: Cog,
    children: [
      { id: 'settings', label: 'Settings', icon: Settings },
      { id: 'integrations', label: 'Integrations', icon: Plug },
      { id: 'audit-log', label: 'Audit Log', icon: History },
      { id: 'backup', label: 'Backup', icon: DatabaseBackup },
    ],
  },
];