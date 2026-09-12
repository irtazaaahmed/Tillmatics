'use client';

import { useState, useEffect, useMemo, useTransition } from 'react';
import { usePosOrders } from '@/lib/pos-store';
import { DashboardSkeleton, TableSkeleton, FleetSkeleton, InventorySkeleton } from '@/components/LoadingStates';
import {
  LayoutDashboard,
  UtensilsCrossed,
  Users,
  Settings,
  Plus,
  TrendingUp,
  Receipt,
  ShoppingBag,
  ScrollText,
  ChefHat,
  Table2,
  Boxes,
  Truck,
  Calculator,
  FileBarChart,
  Contact,
  Gift,
  TagsIcon,
  Megaphone,
  Bell,
  SlidersHorizontal,
  Trash2,
  AlertTriangle,
  Undo2,
  CalendarClock,
  Bike,
  MonitorSmartphone,
  Ticket,
  CreditCard,
  Clock,
  Banknote,
  Percent,
  Plug,
  History,
  DatabaseBackup,
  ShoppingCart,
  ConciergeBell,
  Heart,
  Landmark,
  Cog,
  PauseCircle,
  HandCoins,
  BookUser,
  MessageSquare,
  Gauge,
  Download,
  CheckCircle2,
} from 'lucide-react';
import AdminSidebar, { type AdminNavItem } from '@/components/admin-sidebar';
import OverviewDashboard from '@/components/overview-dashboard';
import AnalyticsDashboard from '@/components/analytics-dashboard';
import CashierScreen from '@/components/cashier-screen';
import NotificationsScreen from '@/components/notifications-screen';
import SalesReport, { type PeriodId } from '@/components/sales-report';
import SummaryReport from '@/components/reports/summary-report';
import ItemsReport from '@/components/reports/items-report';
import InventoryReport from '@/components/reports/inventory-report';
import FinancialReport from '@/components/reports/financial-report';
import TaxReport from '@/components/reports/tax-report';
import StaffReport from '@/components/reports/staff-report';
import CustomersReport from '@/components/reports/customers-report';
import DiscountsReport from '@/components/reports/discounts-report';
import LiveOrders, { isLiveOrder } from '@/components/operations/live-orders';
import HeldOrders from '@/components/operations/held-orders';
import OrderHistory from '@/components/operations/order-history';
import Refunds from '@/components/operations/refunds';

import OperationsDiscounts from '@/components/operations/discounts';
import Categories from '@/components/catalog/categories';
import Products from '@/components/catalog/products';
import Combos from '@/components/catalog/combos';
import Recipes, { type RecipeSeed } from '@/components/catalog/recipes';
import FleetCommand from '@/components/fleet/fleet-command';
  import Tables from '@/components/foh/tables';
import StaffManagement from '@/components/staff/staff-management';
import UnifiedShifts from '@/components/operations/unified-shifts';
import CRMModule from '@/components/crm/crm-module';
import StockLevels from '@/components/inventory/stock-levels';
import Suppliers from '@/components/inventory/suppliers';
import Wastage from '@/components/inventory/wastage';
import Procurement from '@/components/inventory/procurement';
import Integrations from '@/components/admin/integrations';
import { useAdminSidebarPreference } from '@/hooks/useAdminSidebarPreference';
import { RANGES, type RangeId } from '@/lib/dashboard-filters';

interface AdminPanelProps {
  onLogout: () => void;
}

// Full admin-panel back-office navigation, mirroring the platform sidebar spec.
const NAV_ITEMS: AdminNavItem[] = [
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
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'segments', label: 'Segments', icon: BookUser },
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

const FOOTER_ITEMS: AdminNavItem[] = [];

// Flat lookup used for the header title + icon, walking groups + children.
function findNavItem(id: string): AdminNavItem | undefined {
  for (const item of [...NAV_ITEMS, ...FOOTER_ITEMS]) {
    if (item.id === id) return item;
    const child = item.children?.find((c) => c.id === id);
    if (child) return child;
  }
  return undefined;
}

// Content copy per placeholder section.
const SECTION_COPY: Record<string, { description: string; action: string }> = {
  // Dashboard
  analytics: { description: 'Explore sales, traffic and performance trends across branches.', action: 'Export' },
  notifications: { description: 'Review system alerts, approvals and operational notifications.', action: 'Mark All Read' },
  // Reports
  'rpt-summary': { description: 'A single, consolidated view of overall business health — the good and the bad.', action: 'Run Report' },
  'rpt-sales': { description: 'Sales by day, hour, order type, branch and payment method.', action: 'Run Report' },
  'rpt-items': { description: 'Best and worst sellers, category mix and item profitability.', action: 'Run Report' },
  'rpt-inventory': { description: 'Stock movement, consumption, wastage and valuation reports.', action: 'Run Report' },
  'rpt-financial': { description: 'Revenue, cost of goods, expenses and profit & loss summaries.', action: 'Run Report' },
  'rpt-tax': { description: 'Collected tax breakdown by rate, category and period for filing.', action: 'Run Report' },
  'rpt-staff': { description: 'Sales per cashier, shift takings and productivity reports.', action: 'Run Report' },
  'rpt-customer': { description: 'Customer spend, frequency, credit (udhaar) and loyalty reports.', action: 'Run Report' },
  'rpt-discounts': { description: 'Discounts, comps, refunds and voids with reasons and approvals.', action: 'Run Report' },
  // Catalog
  categories: { description: 'Organize your menu into categories shown on the POS.', action: 'Add Category' },
  products: { description: 'Add, edit and price every product available for sale.', action: 'Add Product' },
  combos: { description: 'Bundle products into combos and time-limited deals.', action: 'Add Deal' },
  recipes: { description: 'Define recipes and link ingredients for cost tracking.', action: 'Add Recipe' },
  // Inventory
  'stock-levels': { description: 'Track live stock quantities across every outlet.', action: 'Adjust Stock' },
  suppliers: { description: 'Manage supplier records and contact details.', action: 'Add Supplier' },

  wastage: { description: 'Log wastage and stock adjustments with reasons.', action: 'Log Wastage' },
  // POS & Operations (mirrors the cashier screen)
  'live-orders': { description: 'Monitor open orders currently being taken on the POS.', action: 'New Order' },
  'held-orders': { description: 'Review parked / held orders waiting to be settled.', action: 'Export' },
  'order-history': { description: 'Search, review and re-print past orders and receipts.', action: 'Export' },
  refunds: { description: 'Process refunds and record voided transactions.', action: 'New Refund' },
  discounts: { description: 'Review discounts and manager overrides applied at the till.', action: 'New Rule' },
  // CRM
  customers: { description: 'View and manage your customer directory.', action: 'Add Customer' },
  segments: { description: 'Group customers into segments for targeting and reporting.', action: 'New Segment' },
  'credit-ledger': { description: 'Track customer credit (udhaar), balances and repayments.', action: 'Record Payment' },
  feedback: { description: 'Read customer feedback and star ratings from receipts.', action: 'Export' },
  complaints: { description: 'Log, assign and resolve customer complaints.', action: 'New Complaint' },
  // Front of House
  tables: { description: 'Design floor plans and manage tables per outlet.', action: 'Add Table' },
  waiters: { description: 'Manage waiters and all dine-in tables end to end.', action: 'Add Waiter' },
  reservations: { description: 'Manage table reservations and booking requests.', action: 'New Booking' },
  'waiter-app': { description: 'Configure devices and access for the waiter POS app.', action: 'Add Device' },
  'kds-settings': { description: 'Configure kitchen display stations and routing rules.', action: 'Add Station' },
  delivery: { description: 'Track delivery orders and manage riders end to end.', action: 'New Order' },
  // Loyalty & Marketing
  'loyalty-program': { description: 'Configure loyalty tiers, points and rewards.', action: 'New Rule' },
  coupons: { description: 'Create coupons and promotional discount codes.', action: 'New Coupon' },
  'gift-cards': { description: 'Issue and manage gift cards and balances.', action: 'Issue Card' },
  campaigns: { description: 'Create and schedule marketing campaigns.', action: 'New Campaign' },
  // Staff
  team: { description: 'Manage employees and their profile details.', action: 'Add Employee' },
    shifts: { description: 'Live lanes, weekly roster and register cash sessions — one shift, one ledger.', action: 'Open Shift' },
  attendance: { description: 'Track clock-in / clock-out and time records.', action: 'Export' },
  payroll: { description: 'Review labor cost and run payroll periods.', action: 'Run Payroll' },
  // Finance
  payments: { description: 'Configure payment methods and processors.', action: 'Add Method' },
  taxes: { description: 'Set up tax rates and applicable rules.', action: 'Add Tax' },
  reconciliation: { description: 'Reconcile drawers and close out the day.', action: 'Start EOD' },
  'financial-reports': { description: 'Review P&L, cash flow and settlement reports.', action: 'Export' },
  // Administration
  settings: { description: 'Configure store details, receipts and preferences.', action: 'Save' },
  integrations: { description: 'Connect third-party apps and services.', action: 'Add Integration' },
  'audit-log': { description: 'Review a chronological log of system actions.', action: 'Export' },
  backup: { description: 'Back up your data or restore from a snapshot.', action: 'Backup Now' },
};

export default function AdminPanel({ onLogout }: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<string>('overview');
  const [expandedGroups, setExpandedGroups] = useState<string[]>(['dashboard']);
  const [showPOS, setShowPOS] = useState(false);
  const [isNavigating, startTransition] = useTransition();
  // Product handed off from a "create recipe" click, used to pre-seed the
  // Recipe builder when we jump to the Recipes tab.
  const [recipeSeed, setRecipeSeed] = useState<RecipeSeed | null>(null);
  const { collapsed, toggleCollapsed } = useAdminSidebarPreference();

  // Default filter windows for Overview + Analytics and the report tabs.
  const range: RangeId = '7d';
  const reportPeriod: PeriodId = '7d';

  const activeItem = findNavItem(activeTab);
  const isDashboard = activeTab === 'overview' || activeTab === 'analytics';
  const isLiveOrders = activeTab === 'live-orders';

  // Count of live orders currently on the board — open / in-progress (status ≠ PAID)
  // within the last 12h, matching the Live Orders screen's own "active" definition.
  const orders = usePosOrders();
  const liveOrderCount = useMemo(() => {
    const now = Date.now();
    return orders.filter((o) => isLiveOrder(o, now)).length;
  }, [orders]);
  const rangeLabel = RANGES.find((r) => r.id === range)!.label;

  const handleNavigate = (id: string) => {
    startTransition(() => {
      setActiveTab(id);
    });
    // If navigating to a child, keep its parent group expanded.
    const parent = NAV_ITEMS.find((item) => item.children?.some((c) => c.id === id));
    if (parent && !expandedGroups.includes(parent.id)) {
      setExpandedGroups((prev) => [...prev, parent.id]);
    }
  };

  // Cross-screen deep links (e.g. the Counters section on the Terminals screen
  // linking into Cash Drawer for a specific counter) dispatch a `pos:navigate`
  // event; the shell owns tab state, so it handles the switch here.
  useEffect(() => {
    const onNav = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: string }>).detail;
      if (detail?.tab) handleNavigate(detail.tab);
    };
    window.addEventListener('pos:navigate', onNav as EventListener);
    return () => window.removeEventListener('pos:navigate', onNav as EventListener);
    // handleNavigate is stable enough for this shell; expandedGroups closure is
    // acceptable because navigation only appends a parent group.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live Orders' "Send to Payment" deep-links the cashier: it stashes the order
  // on a window slot and fires `pos:launch-cashier`, which the shell handles by
  // opening the cashier screen (which then reads the slot and pre-loads it).
  useEffect(() => {
    const onLaunch = () => setShowPOS(true);
    window.addEventListener('pos:launch-cashier', onLaunch as EventListener);
    return () => window.removeEventListener('pos:launch-cashier', onLaunch as EventListener);
  }, []);

  const handleToggleGroup = (id: string) => {
    setExpandedGroups((prev) =>
      prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id],
    );
  };

  // Launching the POS takes the admin straight to the cashier screen.
  // Logging out from there returns to the admin panel.
  if (showPOS) {
    return (
      <CashierScreen
        onLogout={() => setShowPOS(false)}
        onBackToDashboard={() => setShowPOS(false)}
      />
    );
  }

  return (
    <div className="flex h-screen bg-gray-50 text-black">
      <AdminSidebar
        items={NAV_ITEMS}
        footerItems={FOOTER_ITEMS}
        activeId={activeTab}
        onNavigate={handleNavigate}
        collapsed={collapsed}
        onToggleCollapse={toggleCollapsed}
        expandedGroups={expandedGroups}
        onToggleGroup={handleToggleGroup}
        onLogout={onLogout}
        onLaunchPOS={() => setShowPOS(true)}
      />

      {/* MAIN */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Top bar */}
        <header className="ml-0 mr-4 mt-4 flex items-center justify-between rounded-xl border border-black bg-black px-5 py-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white">
              {activeItem && <activeItem.icon className="h-4 w-4 text-black" />}
            </div>
            <div className="flex flex-col">
                <h1 className="text-lg font-bold leading-tight text-white text-balance">
                  {activeItem?.label ?? 'Dashboard'}
                  {isLiveOrders && (
                    <span className="tabular-nums">{` (${liveOrderCount})`}</span>
                  )}
                </h1>
              <p className="text-xs text-white/60">
              {isDashboard
                ? rangeLabel
                : 'System overview and performance analytics.'}
            </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'categories' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-category'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Category
              </button>
            )}
            {activeTab === 'products' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-product'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Product
              </button>
            )}
            {activeTab === 'tables' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-table'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Table
              </button>
            )}
            {activeTab === 'combos' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-deal'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Deal
              </button>
            )}
            {activeTab === 'team' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:add-staff'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Staff Member
              </button>
            )}
            {activeTab === 'shifts' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:add-shift'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Shift
              </button>
            )}
            {activeTab === 'delivery' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:add-rider'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Rider
              </button>
            )}
            {activeTab === 'customers' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('crm:add-customer'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Customer
              </button>
            )}
            {activeTab === 'segments' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('crm:add-segment'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Segment
              </button>
            )}
            {activeTab === 'credit-ledger' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('crm:add-transaction'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Transaction
              </button>
            )}
            {activeTab === 'feedback' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('crm:add-feedback'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Feedback
              </button>
            )}
            {activeTab === 'complaints' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('crm:add-complaint'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Complaint
              </button>
            )}
            {activeTab === 'stock-levels' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:stock-add-item'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Item
              </button>
            )}
            {activeTab === 'suppliers' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-supplier'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Supplier
              </button>
            )}
            {activeTab === 'wastage' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:log-wastage'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Log Wastage
              </button>
            )}
            {activeTab === 'payroll' && (
              <>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('pos:payroll-export'))}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-transparent px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
                >
                  <Download className="h-4 w-4" />
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('pos:run-payroll'))}
                className="inline-flex items-center gap-1.5 rounded-[7px] bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Run Payroll
                </button>
              </>
            )}
          </div>
        </header>

        {/* Content */}
        <main className={`scrollbar-hide flex-1 transition-opacity duration-150 ${isNavigating ? 'opacity-60' : 'opacity-100'} ${['stock-levels', 'purchase-orders', 'suppliers', 'wastage'].includes(activeTab) ? 'inv-tables ' : ''}${activeTab === 'delivery' ? 'overflow-hidden p-0' : activeTab === 'wastage' ? 'overflow-hidden pl-0 pr-4 py-6' : 'overflow-y-auto pl-0 pr-4 py-6'}`}>
          {activeTab === 'overview' ? (
            <OverviewDashboard range={range} />
          ) : activeTab === 'analytics' ? (
            <AnalyticsDashboard range={range} />
          ) : activeTab === 'notifications' ? (
            <NotificationsScreen />
          ) : activeTab === 'rpt-summary' ? (
            <SummaryReport period={reportPeriod} />
          ) : activeTab === 'rpt-sales' ? (
            <SalesReport period={reportPeriod} />
          ) : activeTab === 'rpt-items' ? (
            <ItemsReport period={reportPeriod} />
          ) : activeTab === 'rpt-inventory' ? (
            <InventoryReport period={reportPeriod} />
          ) : activeTab === 'rpt-financial' ? (
            <FinancialReport period={reportPeriod} />
          ) : activeTab === 'rpt-tax' ? (
            <TaxReport period={reportPeriod} />
          ) : activeTab === 'rpt-staff' ? (
            <StaffReport period={reportPeriod} />
          ) : activeTab === 'rpt-customer' ? (
            <CustomersReport period={reportPeriod} />
          ) : activeTab === 'rpt-discounts' ? (
            <DiscountsReport period={reportPeriod} />
          ) : activeTab === 'live-orders' ? (
            <LiveOrders />
          ) : activeTab === 'held-orders' ? (
            <HeldOrders />
          ) : activeTab === 'order-history' ? (
            <OrderHistory />
          ) : activeTab === 'refunds' ? (
            <Refunds />
          ) : activeTab === 'discounts' ? (
            <OperationsDiscounts />
          ) : activeTab === 'categories' ? (
            <Categories />
          ) : activeTab === 'products' ? (
            <Products
              onCreateRecipe={(product) => {
                setRecipeSeed(product);
                setActiveTab('recipes');
              }}
            />
          ) : activeTab === 'combos' ? (
            <Combos />
          ) : activeTab === 'recipes' ? (
            <Recipes seed={recipeSeed} />
          ) : activeTab === 'tables' ? (
            <Tables />
          ) : activeTab === 'delivery' ? (
            <FleetCommand heightClass="h-full" />
          ) : activeTab === 'team' ? (
            <StaffManagement key="team" initialTab="all" />
          ) : activeTab === 'shifts' ? (
            <UnifiedShifts key="shifts" />
          ) : activeTab === 'attendance' ? (
            <StaffManagement key="attendance" initialTab="attendance" />
          ) : activeTab === 'payroll' ? (
            <StaffManagement key="payroll" initialTab="payroll" />
          ) : activeTab === 'stock-levels' ? (
            <StockLevels />
          ) : activeTab === 'purchase-orders' ? (
            <Procurement />
          ) : activeTab === 'suppliers' ? (
            <Suppliers />
          ) : activeTab === 'wastage' ? (
            <Wastage hideLogButton fillHeight />
          ) : activeTab === 'integrations' ? (
            <Integrations />
          ) : activeTab === 'customers' || activeTab === 'segments' || activeTab === 'credit-ledger' || activeTab === 'feedback' || activeTab === 'complaints' ? (
            <CRMModule key="crm" initialTab={activeTab} />
          ) : activeItem ? (
            <PlaceholderTab
              title={activeItem.label}
              description={SECTION_COPY[activeTab]?.description ?? 'This section is ready to configure.'}
              icon={activeItem.icon}
              actionLabel={SECTION_COPY[activeTab]?.action ?? 'Add'}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}

function PlaceholderTab({
  title,
  description,
  icon: Icon,
  actionLabel,
}: {
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  actionLabel: string;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <p className="max-w-2xl text-sm text-gray-600">{description}</p>
        <button className="flex items-center gap-1.5 rounded-md bg-black px-4 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-gray-900">
          <Plus className="h-4 w-4" />
          {actionLabel}
        </button>
      </div>

      <div className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-gray-200 bg-white py-20 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-gray-100">
          <Icon className="h-7 w-7 text-gray-500" />
        </div>
        <h3 className="mt-4 text-base font-bold">No {title.toLowerCase()} yet</h3>
        <p className="mt-1 max-w-sm text-sm text-gray-500">
          This section is ready. Start by adding your first entry using the button above.
        </p>
      </div>
    </div>
  );
}
