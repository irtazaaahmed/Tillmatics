'use client';

import { useState, useEffect, useMemo, useTransition, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { useLeave, usePayrollActions } from '@/lib/staff-store';
import { DashboardSkeleton, TableSkeleton, FleetSkeleton, InventorySkeleton } from '@/components/shared/LoadingStates';
import { ErpTableTagWidthSync } from '@/components/erp-table-tag-width-sync';
import {
  LayoutDashboard,
  LayoutGrid,
  UtensilsCrossed,
  Users,
  Settings,
  Plus,
  TrendingUp,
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
  Bell,
  Trash2,
  AlertTriangle,
  Undo2,
  CalendarClock,
  MonitorSmartphone,
  CreditCard,
  Clock,
  Banknote,
  DollarSign,
  Wallet,
  Files,
  Layers3,
  Percent,
  Plug,
  History,
  ShoppingCart,
  ConciergeBell,
  Landmark,
  Cog,
  PauseCircle,
  HandCoins,
  Gauge,
  ChevronDown,
  Download,
  Lock,
  Unlock,
  ClipboardList,
  ArrowLeftRight,
  PackageCheck,
  BookOpen,
  Scale,
  Building2,
  Star,
  Ticket,
  Megaphone,
  MapPin,
  ShieldCheck,
  Briefcase,
  UserPlus,
  BadgeCheck,
  Thermometer,
  Wrench,
  RefreshCw,
  Upload,
  MessageCircle,
  Smartphone,
} from 'lucide-react';
import AdminSidebar, { type AdminNavItem } from '@/components/admin/admin-sidebar';
import { SettingsGearIcon } from '@/components/admin/settings-gear-icon';
import { unreadByTab } from '@/lib/notifications';
import { syncOutstandingAlerts } from '@/lib/notification-sync';
import { usePosHeldOrders, usePosNotifications, usePosOrders, usePosRefunds } from '@/lib/pos-store';
import type { RecipeSeed } from '@/components/catalog/recipes';
import { useAdminSidebarPreference } from '@/hooks/useAdminSidebarPreference';
import ThemeToggle from '@/components/admin/theme-toggle';
import { RANGES, type RangeId } from '@/lib/dashboard-filters';
import { hasExport, runExport, subscribeToExports } from '@/lib/csv-export';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

function SplitHeaderAddButton({
  label,
  onPrimary,
  extras,
}: {
  label: string;
  onPrimary: () => void;
  extras: { label: string; active?: boolean; onClick: () => void }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="inline-flex shrink-0 items-stretch overflow-hidden rounded-lg bg-white text-black shadow-sm">
        <button
          type="button"
          onClick={onPrimary}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold transition-colors hover:bg-gray-100"
        >
          <Plus className="h-4 w-4" />
          {label}
        </button>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`More ${label} actions`}
            className="inline-flex items-center justify-center border-l border-gray-200 px-2 py-2 transition-colors hover:bg-gray-100"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </PopoverTrigger>
      </div>
      <PopoverContent align="end" sideOffset={6} className="w-48 rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
        {extras.map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => {
              setOpen(false);
              item.onClick();
            }}
            className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors ${
              item.active ? 'bg-gray-100 font-semibold text-black' : 'font-medium text-gray-800 hover:bg-gray-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The tab chain below renders exactly one screen at a time, so none of them are
 * needed until its tab is opened. Imported statically they all landed in one
 * 863 KB chunk that downloaded in full on every login.
 */
const OverviewDashboard = dynamic(() => import('@/components/admin/overview'), { ssr: false, loading: () => <TableSkeleton /> });
const CashierScreen = dynamic(() => import('@/components/cashier/cashier-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const LiveOrders = dynamic(() => import('@/components/operations/live-orders'), { ssr: false, loading: () => <TableSkeleton /> });
const HeldOrders = dynamic(() => import('@/components/operations/held-orders'), { ssr: false, loading: () => <TableSkeleton /> });
const OrderHistory = dynamic(() => import('@/components/operations/order-history'), { ssr: false, loading: () => <TableSkeleton /> });
const Refunds = dynamic(() => import('@/components/operations/refunds'), { ssr: false, loading: () => <TableSkeleton /> });
const OperationsDiscounts = dynamic(() => import('@/components/operations/discounts'), { ssr: false, loading: () => <TableSkeleton /> });
const Categories = dynamic(() => import('@/components/catalog/categories'), { ssr: false, loading: () => <TableSkeleton /> });
const Products = dynamic(() => import('@/components/catalog/products'), { ssr: false, loading: () => <TableSkeleton /> });
const Combos = dynamic(() => import('@/components/catalog/combos'), { ssr: false, loading: () => <TableSkeleton /> });
const Recipes = dynamic(() => import('@/components/catalog/recipes'), { ssr: false, loading: () => <TableSkeleton /> });
const MenuEngineering = dynamic(() => import('@/components/catalog/menu-engineering'), { ssr: false, loading: () => <TableSkeleton /> });
const Allergens = dynamic(() => import('@/components/catalog/allergens'), { ssr: false, loading: () => <TableSkeleton /> });
const FleetCommand = dynamic(() => import('@/components/fleet/fleet-command'), { ssr: false, loading: () => <TableSkeleton /> });
const Tables = dynamic(() => import('@/components/foh/tables'), { ssr: false, loading: () => <TableSkeleton /> });
const KitchenScreen = dynamic(() => import('@/components/foh/kitchen-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const StaffManagement = dynamic(() => import('@/components/staff/staff-management'), { ssr: false, loading: () => <TableSkeleton /> });
const UnifiedShifts = dynamic(() => import('@/components/operations/unified-shifts'), { ssr: false, loading: () => <TableSkeleton /> });
const CRMModule = dynamic(() => import('@/components/crm/crm-module'), { ssr: false, loading: () => <TableSkeleton /> });
const StockLevels = dynamic(() => import('@/components/inventory/stock-levels'), { ssr: false, loading: () => <TableSkeleton /> });
const StockMovements = dynamic(() => import('@/components/inventory/stock-movements'), { ssr: false, loading: () => <TableSkeleton /> });
const Batches = dynamic(() => import('@/components/inventory/batches'), { ssr: false, loading: () => <TableSkeleton /> });
const ParLevels = dynamic(() => import('@/components/inventory/par-levels'), { ssr: false, loading: () => <TableSkeleton /> });
const Receiving = dynamic(() => import('@/components/inventory/receiving'), { ssr: false, loading: () => <TableSkeleton /> });
const StockCount = dynamic(() => import('@/components/inventory/stock-count'), { ssr: false, loading: () => <TableSkeleton /> });
const StockTransfer = dynamic(() => import('@/components/inventory/stock-transfer'), { ssr: false, loading: () => <TableSkeleton /> });
const Production = dynamic(() => import('@/components/inventory/production'), { ssr: false, loading: () => <TableSkeleton /> });
const Suppliers = dynamic(() => import('@/components/inventory/suppliers'), { ssr: false, loading: () => <TableSkeleton /> });
const Wastage = dynamic(() => import('@/components/inventory/wastage'), { ssr: false, loading: () => <TableSkeleton /> });
const PaymentsCredit = dynamic(() => import('@/components/inventory/payments'), { ssr: false, loading: () => <TableSkeleton /> });
const Procurement = dynamic(() => import('@/components/inventory/procurement'), { ssr: false, loading: () => <TableSkeleton /> });
const SmartBuying = dynamic(() => import('@/components/inventory/smart-buying'), { ssr: false, loading: () => <TableSkeleton /> });
const Integrations = dynamic(() => import('@/components/admin/integrations'), { ssr: false, loading: () => <TableSkeleton /> });
const AuditLog = dynamic(() => import('@/components/admin/audit-log'), { ssr: false, loading: () => <TableSkeleton /> });
const ReservationsTab = dynamic(() => import('@/components/admin/reservations-tab'), { ssr: false, loading: () => <TableSkeleton /> });
const TaxesScreen = dynamic(() => import('@/components/finance/taxes-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ReconciliationScreen = dynamic(() => import('@/components/finance/reconciliation-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const Expenses = dynamic(() => import('@/components/inventory/expenses'), { ssr: false, loading: () => <TableSkeleton /> });
const RegisterShifts = dynamic(() => import('@/components/operations/register-shifts'), { ssr: false, loading: () => <TableSkeleton /> });
const RevenueScreen = dynamic(() => import('@/components/finance/revenue-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const PayablesScreen = dynamic(() => import('@/components/finance/payables-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ReceivablesScreen = dynamic(() => import('@/components/finance/receivables-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const InvoicesScreen = dynamic(() => import('@/components/finance/invoices-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ExpenseCategoriesScreen = dynamic(() => import('@/components/finance/expense-categories-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const PettyCashScreen = dynamic(() => import('@/components/finance/petty-cash-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const SettlementScreen = dynamic(() => import('@/components/finance/settlement-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const SettingsScreen = dynamic(() => import('@/components/admin/settings-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const HaccpScreen = dynamic(() => import('@/components/compliance/haccp-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const EInvoiceScreen = dynamic(() => import('@/components/compliance/einvoice-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const TaxAuthoritiesScreen = dynamic(() => import('@/components/compliance/tax-authorities-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const EquipmentScreen = dynamic(() => import('@/components/compliance/equipment-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const LicencesScreen = dynamic(() => import('@/components/compliance/licences-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const RecallScreen = dynamic(() => import('@/components/compliance/recall-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const AnalyticsDashboard = dynamic(() => import('@/components/admin/analytics-dashboard'), { ssr: false, loading: () => <TableSkeleton /> });
const NotificationsScreen = dynamic(() => import('@/components/admin/notifications-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const LoyaltyScreen = dynamic(() => import('@/components/marketing/loyalty-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const GiftCardsScreen = dynamic(() => import('@/components/marketing/gift-cards-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const FinancialReport = dynamic(() => import('@/components/reports/financial-report'), { ssr: false, loading: () => <TableSkeleton /> });
const SummaryReport = dynamic(() => import('@/components/reports/summary-report'), { ssr: false, loading: () => <TableSkeleton /> });
const SalesReport = dynamic(() => import('@/components/reports/sales-report'), { ssr: false, loading: () => <TableSkeleton /> });
const ItemsReport = dynamic(() => import('@/components/reports/items-report'), { ssr: false, loading: () => <TableSkeleton /> });
const InventoryReport = dynamic(() => import('@/components/reports/inventory-report'), { ssr: false, loading: () => <TableSkeleton /> });
const TaxReport = dynamic(() => import('@/components/reports/tax-report'), { ssr: false, loading: () => <TableSkeleton /> });
const StaffReport = dynamic(() => import('@/components/reports/staff-report'), { ssr: false, loading: () => <TableSkeleton /> });
const CustomersReport = dynamic(() => import('@/components/reports/customers-report'), { ssr: false, loading: () => <TableSkeleton /> });
const DiscountsReport = dynamic(() => import('@/components/reports/discounts-report'), { ssr: false, loading: () => <TableSkeleton /> });
const FoodCostReport = dynamic(() => import('@/components/reports/foodcost-report'), { ssr: false, loading: () => <TableSkeleton /> });
const LedgerReport = dynamic(() => import('@/components/reports/ledger-report'), { ssr: false, loading: () => <TableSkeleton /> });
const LabourReport = dynamic(() => import('@/components/reports/labour-report'), { ssr: false, loading: () => <TableSkeleton /> });
const WasteReport = dynamic(() => import('@/components/reports/waste-report'), { ssr: false, loading: () => <TableSkeleton /> });
const VendorReport = dynamic(() => import('@/components/reports/vendor-report'), { ssr: false, loading: () => <TableSkeleton /> });
const ExecutivePack = dynamic(() => import('@/components/reports/executive-pack'), { ssr: false, loading: () => <TableSkeleton /> });
const CouponsScreen = dynamic(() => import('@/components/crm/coupons-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const FeedbackScreen = dynamic(() => import('@/components/crm/feedback-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const OutletsScreen = dynamic(() => import('@/components/admin/outlets-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const OfflineSyncScreen = dynamic(() => import('@/components/admin/offline-sync-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ApiScreen = dynamic(() => import('@/components/admin/api-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const WaiterConsole = dynamic(() => import('@/components/foh/waiter-console'), { ssr: false, loading: () => <TableSkeleton /> });
const RiderConsole = dynamic(() => import('@/components/foh/rider-console'), { ssr: false, loading: () => <TableSkeleton /> });
const ContractsScreen = dynamic(() => import('@/components/staff/contracts-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const OnboardingScreen = dynamic(() => import('@/components/staff/onboarding-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const CertificationsScreen = dynamic(() => import('@/components/staff/certifications-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ExpenseClaimsScreen = dynamic(() => import('@/components/staff/expense-claims-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ReviewsScreen = dynamic(() => import('@/components/staff/reviews-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ChartOfAccountsScreen = dynamic(() => import('@/components/accounting/chart-of-accounts-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const JournalScreen = dynamic(() => import('@/components/accounting/journal-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const GeneralLedgerScreen = dynamic(() => import('@/components/accounting/general-ledger-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const TrialBalanceScreen = dynamic(() => import('@/components/accounting/trial-balance-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ProfitLossScreen = dynamic(() => import('@/components/accounting/pnl-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const CostCentresScreen = dynamic(() => import('@/components/accounting/cost-centres-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const BalanceSheetScreen = dynamic(() => import('@/components/accounting/balance-sheet-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const FixedAssetsScreen = dynamic(() => import('@/components/accounting/fixed-assets-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const WaitlistScreen = dynamic(() => import('@/components/foh/waitlist-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const FloorPlanScreen = dynamic(() => import('@/components/foh/floor-plan'), { ssr: false, loading: () => <TableSkeleton /> });
const CateringScreen = dynamic(() => import('@/components/foh/catering-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const CampaignsScreen = dynamic(() => import('@/components/marketing/campaigns-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const WhatsAppOrdersScreen = dynamic(() => import('@/components/marketing/whatsapp-orders-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const OffersScreen = dynamic(() => import('@/components/marketing/offers-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ChannelsScreen = dynamic(() => import('@/components/marketing/channels-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const CommissionsScreen = dynamic(() => import('@/components/marketing/commissions-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const RidersScreen = dynamic(() => import('@/components/fleet/riders-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const RiderPayoutsScreen = dynamic(() => import('@/components/fleet/rider-payouts-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const DeliveryZonesScreen = dynamic(() => import('@/components/fleet/delivery-zones-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const LiveDeliveryMapScreen = dynamic(() => import('@/components/fleet/live-delivery-map'), { ssr: false, loading: () => <TableSkeleton /> });
const ZoneMapScreen = dynamic(() => import('@/components/fleet/zone-map-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ActionsScreen = dynamic(() => import('@/components/admin/actions-screen'), { ssr: false, loading: () => <TableSkeleton /> });
const ReprintLogScreen = dynamic(() => import('@/components/admin/reprint-log-screen'), { ssr: false, loading: () => <TableSkeleton /> });

interface AdminPanelProps {
  onLogout: () => void;
}

// The nav slot takes any className-accepting component; Reservations uses the hosted
// table artwork (the glyph Dine In used to carry) rather than a lucide icon. It is
// painted through a CSS mask built from the PNG's alpha channel — the file is a solid
// black glyph on transparent corners — so it inherits `currentColor` instead of
// needing a white plate: white on the dark rail, black in the banner's own tile.
function ReservationIcon({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 bg-current ${className ?? ''}`}
      style={{
        maskImage: 'url(/icons/reservation.png)',
        WebkitMaskImage: 'url(/icons/reservation.png)',
        maskRepeat: 'no-repeat',
        maskSize: 'contain',
        WebkitMaskRepeat: 'no-repeat',
        WebkitMaskSize: 'contain',
      }}
    />
  );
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
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'actions', label: 'Actions', icon: ClipboardList },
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
      { id: 'rpt-foodcost', label: 'Food Cost', icon: Calculator },
      { id: 'rpt-ledger', label: 'Ledger', icon: BookOpen },
      { id: 'rpt-labour', label: 'Labour', icon: Users },
      { id: 'rpt-waste', label: 'Waste', icon: Trash2 },
      { id: 'rpt-vendor', label: 'Vendors', icon: Truck },
      { id: 'rpt-pack', label: 'Executive', icon: Download },
    ],
  },
  {
    id: 'pos',
    label: 'Orders',
    icon: ShoppingCart,
    children: [
      { id: 'live-orders', label: 'Live', icon: ScrollText },
      { id: 'held-orders', label: 'Held', icon: PauseCircle },
      { id: 'order-history', label: 'History', icon: History },
      { id: 'waiter-console', label: 'Waiter', icon: UtensilsCrossed },
      { id: 'rider-console', label: 'Rider', icon: Truck },
      { id: 'reprint-log', label: 'Reprints', icon: History },
    ],
  },
  {
    id: 'catalog',
    label: 'Catalog',
    icon: UtensilsCrossed,
    children: [
      { id: 'categories', label: 'Categories', icon: TagsIcon },
      { id: 'products', label: 'Products', icon: ShoppingBag },
      { id: 'recipes', label: 'Recipes', icon: ChefHat },
      { id: 'combos', label: 'Combos', icon: Gift },
      { id: 'menu-engineering', label: 'Menu', icon: Gauge },
      { id: 'allergens', label: 'Allergens', icon: AlertTriangle },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    icon: Boxes,
    dot: true,
    children: [
      { id: 'stock-levels', label: 'Stock', icon: Boxes },
      { id: 'smart-buying', label: 'Smart Buying', icon: ShoppingBag },
      { id: 'stock-movements', label: 'Movements', icon: ArrowLeftRight },
      { id: 'purchase-orders', label: 'Procurement', icon: ShoppingCart },
      { id: 'receiving', label: 'Receiving', icon: PackageCheck },
      { id: 'stock-count', label: 'Counts', icon: PackageCheck },
      { id: 'stock-transfer', label: 'Transfers', icon: Truck },
      { id: 'production', label: 'Production', icon: ChefHat },
      { id: 'batches-expiry', label: 'Batches', icon: CalendarClock },
      { id: 'par-levels', label: 'Par Levels', icon: ClipboardList },
      { id: 'suppliers', label: 'Suppliers', icon: Truck },
      { id: 'wastage', label: 'Wastage', icon: Trash2 },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    icon: DollarSign,
    children: [
      { id: 'fin-expenses', label: 'Expenses', icon: Wallet },
      { id: 'fin-revenue', label: 'Revenue', icon: TrendingUp },
      { id: 'fin-invoices', label: 'Invoices', icon: Files },
      { id: 'fin-categories', label: 'Categories', icon: Layers3 },
      { id: 'fin-tax-summary', label: 'Tax', icon: Percent },
      { id: 'payables', label: 'Payables', icon: HandCoins },
      { id: 'receivables', label: 'Receivables', icon: DollarSign },
      { id: 'register-cashup', label: 'Cash-up', icon: Calculator },
      { id: 'petty-cash', label: 'Petty Cash', icon: Wallet },
      { id: 'bank-settlement', label: 'Settlement', icon: Landmark },
    ],
  },
  {
    id: 'accounting',
    label: 'Accounting',
    icon: Landmark,
    children: [
      { id: 'chart-of-accounts', label: 'Accounts', icon: Layers3 },
      { id: 'journal', label: 'Journal', icon: BookOpen },
      { id: 'general-ledger', label: 'Ledger', icon: FileBarChart },
      { id: 'trial-balance', label: 'Trial', icon: Scale },
      { id: 'pnl', label: 'P&L', icon: TrendingUp },
      { id: 'balance-sheet', label: 'Balance', icon: Scale },
      { id: 'fixed-assets', label: 'Assets', icon: Building2 },
      { id: 'cost-centres', label: 'Cost Centres', icon: LayoutGrid },
    ],
  },
  {
    id: 'crm',
    label: 'CRM',
    icon: Contact,
    children: [
      { id: 'segments', label: 'Segments', icon: LayoutGrid },
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'credit-ledger', label: 'Credit', icon: HandCoins },
      { id: 'loyalty', label: 'Loyalty', icon: Star },
      { id: 'gift-cards', label: 'Gift Cards', icon: Gift },
      { id: 'coupons', label: 'Coupons', icon: Ticket },
      { id: 'feedback', label: 'Feedback', icon: Contact },
    ],
  },
  {
    id: 'marketing',
    label: 'Marketing',
    icon: Megaphone,
    children: [
      { id: 'campaigns', label: 'Campaigns', icon: Megaphone },
      { id: 'offers', label: 'Deals', icon: Gift },
      { id: 'channels', label: 'Channels', icon: ShoppingCart },
      { id: 'commissions', label: 'Commissions', icon: Percent },
      { id: 'whatsapp-orders', label: 'WhatsApp Orders', icon: MessageCircle },
    ],
  },
  {
    id: 'foh',
    label: 'Front of House',
    icon: ConciergeBell,
    children: [
      { id: 'tables', label: 'Tables', icon: Table2 },
      { id: 'reservations', label: 'Bookings', icon: ReservationIcon },
      { id: 'kds-settings', label: 'Kitchen', icon: MonitorSmartphone },
      { id: 'delivery', label: 'Delivery', icon: Truck },
      { id: 'waitlist', label: 'Waitlist', icon: ClipboardList },
      { id: 'floor-plan', label: 'Floor Plan', icon: LayoutGrid },
      { id: 'catering', label: 'Catering', icon: ChefHat },
    ],
  },
  {
    id: 'fleet',
    label: 'Fleet',
    icon: Truck,
    children: [
      { id: 'riders', label: 'Riders', icon: Users },
      { id: 'live-map', label: 'Live Map', icon: MapPin },
      { id: 'zone-map', label: 'Zone Map', icon: Layers3 },
      { id: 'rider-payouts', label: 'Payouts', icon: Banknote },
      { id: 'zones-fees', label: 'Zones', icon: DollarSign },
    ],
  },
  {
    id: 'staff',
    label: 'Staff',
    icon: Users,
    children: [
      { id: 'team', label: 'Team', icon: Users },
      { id: 'shift-windows', label: 'Shifts', icon: CalendarClock },
      { id: 'attendance', label: 'Attendance', icon: Clock },
      { id: 'payroll', label: 'Payroll', icon: Banknote },
      { id: 'roles', label: 'Roles', icon: ShieldCheck },
      { id: 'contracts', label: 'Contracts', icon: Briefcase },
      { id: 'onboarding', label: 'Onboarding', icon: UserPlus },
      { id: 'expense-claims', label: 'Claims', icon: FileBarChart },
      { id: 'reviews', label: 'Reviews', icon: Star },
      { id: 'certifications', label: 'Training', icon: BadgeCheck },
    ],
  },
  {
    id: 'compliance',
    label: 'Compliance & Quality',
    icon: ShieldCheck,
    children: [
      { id: 'haccp', label: 'HACCP', icon: Thermometer },
      { id: 'lot-recall', label: 'Recall', icon: AlertTriangle },
      { id: 'fbr', label: 'E-Invoice', icon: FileBarChart },
      { id: 'tax-authorities', label: 'Tax Authorities', icon: Landmark },
      { id: 'equipment', label: 'Equipment', icon: Wrench },
      { id: 'documents', label: 'Licences', icon: Files },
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
      { id: 'outlets', label: 'Outlets', icon: Building2 },
      { id: 'offline-sync', label: 'Backend', icon: RefreshCw },
      { id: 'api', label: 'API', icon: Plug },
    ],
  },
];

/** One honest line under the page title. Tabs with no entry show no caption —
 *  the previous single generic sentence described none of the screens it sat on. */
/**
 * Tabs whose data is a time window, so the header day filter is shown for them.
 * Overview + Analytics read `range`; every report tab read `reportPeriod`, which
 * went with their screens.
 * The list tabs below filter their real records with `getCumulativeWindow()`.
 */
const RANGE_TABS = [
  'overview',
  'analytics',
  'rpt-summary',
  'rpt-sales',
  'rpt-items',
  'rpt-inventory',
  'rpt-financial',
  'rpt-tax',
  'rpt-staff',
  'rpt-customer',
  'rpt-discounts',
  'notifications',
  'held-orders',
  'order-history',
  'purchase-orders',
  'credit-ledger',
  'reservations',
  'audit-log',
  'stock-levels',
  'customers',
  'segments',
  'team',
  'menu-engineering',
  'stock-movements',
  'fin-revenue',
  'fin-invoices',
  'payables',
  'receivables',
  'fin-categories',
  'fin-tax-summary',
  'register-cashup',
  'petty-cash',
  'bank-settlement',
  'loyalty',
  'gift-cards',
  'coupons',
  'feedback',
  'waitlist',
  'floor-plan',
  'catering',
];

/**
 * Tabs whose body is a row set the owner hands to somebody else — an accountant,
 * a supplier, a staff review — so they get the banner's Export. The file is built
 * by the screen itself (see lib/csv-export.ts), which means it always contains the
 * rows the Period filter left on screen, not the whole store.
 * Deliberately absent: Kitchen Display and Held-order boards are operational views,
 * not records to hand on; Settings/Integrations have no row set; and the report tabs
 * are left out because none of them publishes a row set to lib/csv-export.ts yet —
 * the banner button only appears for a screen that registers one.
 */
const EXPORT_TABS = [
  'order-history',
  'held-orders',
  'purchase-orders',
  'credit-ledger',
  'customers',
  'reservations',
  'audit-log',
  'stock-levels',
  'stock-count',
  'stock-transfer',
  'production',
  'suppliers',
  'wastage',
  'products',
  'live-orders',
  'notifications',
  'tables',
  'waiter-console',
  'rider-console',
  'categories',
  'combos',
  'menu-engineering',
  'stock-movements',
  'segments',
  'delivery',
  'team',
  'attendance',
  'payroll',
  'batches-expiry',
  'par-levels',
  'fin-expenses',
  'fin-revenue',
  'fin-invoices',
  'payables',
  'receivables',
  'fin-categories',
  'fin-tax-summary',
  'register-cashup',
  'petty-cash',
  'bank-settlement',
  'loyalty',
  'gift-cards',
  'coupons',
  'feedback',
  'waitlist',
  'floor-plan',
  'catering',
];

const TAB_CAPTIONS: Record<string, string> = {
  team: 'Everyone on payroll — role, shift assignment and pay basis.',
  payments: 'What the business owes its suppliers — balance, credit usage and the payments recorded against each vendor.',
  'shift-windows': 'The four service windows — their hours and who is assigned to each.',
  attendance: 'Who turned up, how late they were, and what it cost the month.',
  payroll: 'Month close — hours, overtime, lateness and absence deductions.',
  'fin-expenses': 'Every cost, its payment source and the daily profit it affects.',
  'fin-revenue': 'Money in by business day — collected sales, account balances and net after costs.',
  'fin-invoices': 'Customer invoices and supplier bills, with balances and payment terms.',
  'fin-categories': 'Organise expenses into clear categories without rewriting history.',
  'fin-tax-summary': 'Tax collected, refunded and remitted across the selected period.',
  payables: 'What the business owes suppliers, with due dates and payment history.',
  receivables: 'Customer credit, outstanding balances and the payments collected against them.',
  'register-cashup': 'Count the till, explain variances and close each register shift.',
  'petty-cash': 'Small cash movements and the running float behind every payout.',
  'bank-settlement': 'Card and online takings, processing fees and expected bank credits.',
};

const FOOTER_ITEMS: AdminNavItem[] = [];

// Flat lookup used for the header title + icon, walking groups + children.
/**
 * Sidebar badges from the registry: each tab shows the unread count of the alerts
 * that point at it, and the Notifications tab carries the whole unread total.
 */
function withUnreadBadges(
  items: AdminNavItem[],
  counts: Record<string, number>,
  total: number,
): AdminNavItem[] {
  const badgeFor = (id: string) => (id === 'notifications' ? total : (counts[id] ?? 0));
  return items.map((item) => {
    const children = item.children?.map((child) => ({ ...child, badge: badgeFor(child.id) }));
    // A closed accordion hides its children, so the group carries their sum.
    const sum = children?.reduce((n, c) => n + (c.badge ?? 0), 0) ?? 0;
    return { ...item, badge: badgeFor(item.id) || sum, children };
  });
}

function findNavItem(id: string): AdminNavItem | undefined {
  for (const item of [...NAV_ITEMS, ...FOOTER_ITEMS]) {
    if (item.id === id) return item;
    const child = item.children?.find((c) => c.id === id);
    if (child) return child;
  }
  return undefined;
}

/** A nav entry with no screen yet. Without this the sidebar item would open a blank page, which
 *  reads as a crash rather than as the slot it is. */
function TabSlot({ label }: { label: string }) {
  return (
    <div className="flex min-h-[320px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-200 bg-white text-center dark:border-neutral-700 dark:bg-neutral-900">
      <p className="text-[15px] font-semibold text-black dark:text-white">{label}</p>
      <p className="text-[12px] text-gray-500">Screen not built yet — this slot is empty</p>
    </div>
  );
}

export default function AdminPanel({ onLogout }: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<string>('overview');
  const [expandedGroups, setExpandedGroups] = useState<string[]>(['dashboard']);
  const [showPOS, setShowPOS] = useState(false);
  // Which pane the Attendance tab shows. Owned here because the switch lives in
  // the page banner, beside the title it belongs to.
  const [attendanceView, setAttendanceView] = useState<'roll' | 'leave'>('roll');
  const [attendanceMenuOpen, setAttendanceMenuOpen] = useState(false);
  const [ledgerAccountCode, setLedgerAccountCode] = useState<string>('');
  const pendingLeave = useLeave().filter((l) => l.status === 'pending').length;
  const [isNavigating, startTransition] = useTransition();

  useEffect(() => {
    const onOpenLedger = (ev: Event) => {
      const code = (ev as CustomEvent<{ accountCode?: string }>).detail?.accountCode;
      if (code) setLedgerAccountCode(code);
      setExpandedGroups((prev) => (prev.includes('accounting') ? prev : [...prev, 'accounting']));
      startTransition(() => setActiveTab('general-ledger'));
    };
    window.addEventListener('pos:acc-open-ledger', onOpenLedger as EventListener);
    return () => window.removeEventListener('pos:acc-open-ledger', onOpenLedger as EventListener);
  }, []);
  // Product handed off from a "create recipe" click, used to pre-seed the
  // Recipe builder when we jump to the Recipes tab.
  const [recipeSeed, setRecipeSeed] = useState<RecipeSeed | null>(null);
  const { collapsed, toggleCollapsed } = useAdminSidebarPreference();
  const [overviewMenuOpen, setOverviewMenuOpen] = useState(false);

  // The header day filter drives Overview + Analytics and every report tab. The
  // ladder is built from the age of the real data, so '7d' only exists once the
  // oldest order is a week old; until then the default is the widest window
  // actually on offer.
  const [range, setRange] = useState<RangeId>(() =>
    RANGES.some((r) => r.id === '7d') ? '7d' : RANGES[RANGES.length - 1].id,
  );

  const activeItem = findNavItem(activeTab);
  const showsRangeFilter = RANGE_TABS.includes(activeTab);
  // A screen publishes its rows when it mounts, so the button appears with the
  // table it writes. Unconditional hook; the list test is applied to the result.
  const hasExportProvider = useSyncExternalStore(
    subscribeToExports,
    () => hasExport(activeTab),
    () => false,
  );
  const showsExport = EXPORT_TABS.includes(activeTab) && hasExportProvider;
  // Payroll publishes the close action its current month offers, so the banner
  // shows Finalize while it is open and Re-open once it is locked.
  const payrollActions = usePayrollActions();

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

  // Close the attendance view dropdown when clicking outside of it.
  useEffect(() => {
    if (!attendanceMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest('[data-attendance-dropdown]')) return;
      setAttendanceMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [attendanceMenuOpen]);

  const handleToggleGroup = (id: string) => {
    setExpandedGroups((prev) =>
      prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id],
    );
  };

  const orderFeed = usePosOrders();
  const heldFeed = usePosHeldOrders();
  const refundFeed = usePosRefunds();

  // A bill still unpaid, a ticket still parked and a refund still waiting on a
  // manager are facts, not events — raise them once so the feed matches the
  // module screens instead of only what happened while a browser was open.
  useEffect(() => {
    syncOutstandingAlerts(orderFeed, heldFeed, refundFeed);
  }, [orderFeed, heldFeed, refundFeed]);

  // Live unread counts drive the sidebar badges; the feed is the same store the
  // Notifications tab reads, so a badge clears the moment the alert is opened.
  const notifFeed = usePosNotifications();
  const navItems = useMemo(() => {
    const counts = unreadByTab(notifFeed);
    const total = notifFeed.reduce((sum, n) => sum + (n.read ? 0 : 1), 0);
    return withUnreadBadges(NAV_ITEMS, counts, total);
  }, [notifFeed]);

  // Launching the POS takes the admin straight to the cashier screen.
  // Logging out from there returns to the admin panel.
  if (showPOS) {
    return (
      <>
        <CashierScreen
          onLogout={() => setShowPOS(false)}
          onBackToDashboard={() => setShowPOS(false)}
        />
      </>
    );
  }

  return (
    <div className="erp-table-theme flex h-screen min-h-0 bg-[hsl(0_0%_89.8%)] text-black dark:bg-background">
      <ErpTableTagWidthSync />
      {activeTab === 'overview' && overviewMenuOpen && (
        <button type="button" aria-label="Close navigation" className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={() => setOverviewMenuOpen(false)} />
      )}
      <div className={activeTab === 'overview' ? `${overviewMenuOpen ? 'fixed inset-y-0 left-0 z-50' : 'hidden'} md:contents` : 'contents'}>
      <AdminSidebar
        items={navItems}
        footerItems={FOOTER_ITEMS}
        activeId={activeTab}
        onNavigate={(id) => { setOverviewMenuOpen(false); handleNavigate(id); }}
        collapsed={collapsed}
        onToggleCollapse={toggleCollapsed}
        expandedGroups={expandedGroups}
        onToggleGroup={handleToggleGroup}
        onLogout={onLogout}
        onLaunchPOS={() => setShowPOS(true)}
      />
      </div>

      {/* MAIN */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top bar */}
        <header className="ml-0 mr-4 mt-4 flex flex-wrap items-center justify-between gap-y-3 rounded-xl border border-black bg-black px-5 py-5 shadow-sm">
          <div className="flex items-center gap-3">
            {activeTab === 'overview' && <button type="button" aria-label="Open navigation" aria-expanded={overviewMenuOpen} className="rounded border border-white/30 px-2 py-1 text-xs text-white md:hidden" onClick={() => setOverviewMenuOpen(true)}>Menu</button>}
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white">
              {activeItem && <activeItem.icon className="h-4 w-4 text-black" />}
            </div>
            <div className="flex flex-col">
                <h1 className="text-lg font-bold leading-tight text-white text-balance">
                  {activeItem?.label ?? 'Dashboard'}
                </h1>
              <p className="text-xs text-white/60">{TAB_CAPTIONS[activeTab] ?? ''}</p>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-white/70">
              <span className="relative inline-flex">
                <FloatingSelect
                  value={range}
                  placeholder="Select period"
                  ariaLabel="Filter by period"
                  hideCheck
                  autoPanelWidth
                  options={RANGES.map((r) => ({ value: r.id, label: r.label }))}
                  onChange={setRange}
                />
              </span>
            </label>
            {payrollActions?.finalize && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:payroll-finalize'))}
                aria-label="Finalize this month's payroll"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Lock className="h-4 w-4" />
                Finalize
              </button>
            )}
            {payrollActions?.reopen && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:payroll-reopen'))}
                aria-label="Re-open this month's payroll"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Unlock className="h-4 w-4" />
                Re-open
              </button>
            )}
            {activeTab === 'kds-settings' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:kds-settings'))}
                aria-label="Settings"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <SettingsGearIcon className="h-4 w-4" />
              </button>
            )}
            {activeTab === 'waiter-console' && (
              <button
                type="button"
                onClick={() => setActiveTab('tables')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:border-gray-400 hover:bg-gray-100"
              >
                Floor Plan
              </button>
            )}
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
              {activeTab === 'allergens' && (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('pos:new-allergen'))}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
                >
                  <Plus className="h-4 w-4" />
                  Add Allergen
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
            {activeTab === 'reservations' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:foh-new-booking'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Booking
              </button>
            )}
            {activeTab === 'waitlist' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:foh-add-waitlist'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add to Waitlist
              </button>
            )}
            {activeTab === 'catering' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:foh-new-catering'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Event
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
            {activeTab === 'attendance' && (
              <SplitHeaderAddButton
                label="New Leave Request"
                onPrimary={() => {
                  setAttendanceView('leave');
                  setTimeout(() => window.dispatchEvent(new CustomEvent('pos:new-leave-request')), 0);
                }}
                extras={[
                  { label: 'Muster Roll', active: attendanceView === 'roll', onClick: () => setAttendanceView('roll') },
                  {
                    label: `Leave Queue${pendingLeave ? ` (${pendingLeave})` : ''}`,
                    active: attendanceView === 'leave',
                    onClick: () => setAttendanceView('leave'),
                  },
                ]}
              />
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
            {activeTab === 'customers' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('crm:add-customer'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                <span className="sr-only">Add customer</span>
                <span aria-hidden="true">Add Customer</span>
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
            {activeTab === 'gift-cards' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:crm-issue-card'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Issue Card
              </button>
            )}
            {activeTab === 'coupons' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:crm-add-coupon'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Coupon
              </button>
            )}
            {activeTab === 'feedback' && (
              <SplitHeaderAddButton
                label="Log Feedback"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:crm-log-feedback'))}
                extras={[
                  {
                    label: 'Log Complaint',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:crm-log-complaint')),
                  },
                ]}
              />
            )}
            {activeTab === 'campaigns' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:mkt-new-campaign'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Campaign
              </button>
            )}
            {activeTab === 'commissions' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:mkt-add-commission'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Rule
              </button>
            )}
            {activeTab === 'stock-levels' && (
              <SplitHeaderAddButton
                label="Add Item"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:stock-add-item'))}
                extras={[
                  {
                    label: 'Bulk Import',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:stock-bulk-import')),
                  },
                ]}
              />
            )}
            {activeTab === 'purchase-orders' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-po'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New PO
              </button>
            )}
            {activeTab === 'receiving' && (
              <SplitHeaderAddButton
                label="Direct Receive"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:receiving-direct'))}
                extras={[
                  {
                    label: 'Delivery Attempts',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:receiving-attempts')),
                  },
                ]}
              />
            )}
            {activeTab === 'stock-count' && (
              <SplitHeaderAddButton
                label="New Count"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:new-count'))}
                extras={[
                  {
                    label: 'Thresholds',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:count-thresholds')),
                  },
                ]}
              />
            )}
            {activeTab === 'stock-transfer' && (
              <SplitHeaderAddButton
                label="New Transfer"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:new-transfer'))}
                extras={[
                  {
                    label: 'Locations',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:transfer-locations')),
                  },
                ]}
              />
            )}
            {activeTab === 'production' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-production'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                New Batch
              </button>
            )}
            {activeTab === 'batches-expiry' && (
              <button
                type="button"
                onClick={() => setActiveTab('wastage')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:border-gray-400 hover:bg-gray-100"
              >
                Wastage
              </button>
            )}
            {activeTab === 'par-levels' && (
              <button
                type="button"
                onClick={() => setActiveTab('smart-buying')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:border-gray-400 hover:bg-gray-100"
              >
                Smart Buying
              </button>
            )}
            {activeTab === 'suppliers' && (
              <SplitHeaderAddButton
                label="New Supplier"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:new-supplier'))}
                extras={[
                  {
                    label: 'Reliability',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:supplier-reliability')),
                  },
                ]}
              />
            )}
            {activeTab === 'fin-expenses' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-expense'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Expense
              </button>
            )}
            {activeTab === 'fin-categories' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-expense-category'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Category
              </button>
            )}
            {activeTab === 'register-cashup' && (
              <SplitHeaderAddButton
                label="Open Shift"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:cashup-open'))}
                extras={[
                  {
                    label: 'Cash Movement',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:cashup-movement')),
                  },
                  {
                    label: 'Close Shift',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:cashup-close')),
                  },
                ]}
              />
            )}
            {activeTab === 'petty-cash' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-petty-movement'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Movement
              </button>
            )}
            {activeTab === 'bank-settlement' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:new-settlement'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Record Settlement
              </button>
            )}
            {activeTab === 'chart-of-accounts' && (
              <SplitHeaderAddButton
                label="Add Account"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:acc-new-account'))}
                extras={[
                  {
                    label: 'Accounting Periods',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:acc-periods')),
                  },
                ]}
              />
            )}
            {activeTab === 'journal' && (
              <SplitHeaderAddButton
                label="New Entry"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:acc-new-entry'))}
                extras={[
                  {
                    label: 'Review Proposals',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:acc-proposals')),
                  },
                ]}
              />
            )}
            {activeTab === 'fixed-assets' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:acc-new-asset'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Asset
              </button>
            )}
            {activeTab === 'cost-centres' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('pos:acc-new-centre'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
                Add Centre
              </button>
            )}
            {activeTab === 'wastage' && (
              <SplitHeaderAddButton
                label="Log Wastage"
                onPrimary={() => window.dispatchEvent(new CustomEvent('pos:log-wastage'))}
                extras={[
                  {
                    label: 'Variance',
                    onClick: () => window.dispatchEvent(new CustomEvent('pos:wastage-variance')),
                  },
                ]}
              />
            )}
          </div>
        </header>

        {/* Content */}
        <main className={`scrollbar-hide min-h-0 flex-1 transition-opacity duration-150 ${isNavigating ? 'opacity-60' : 'opacity-100'} ${activeTab !== 'overview' ? 'admin-subtabs-sm ' : ''}${['stock-levels', 'smart-buying', 'purchase-orders', 'receiving', 'stock-count', 'stock-transfer', 'production', 'batches-expiry', 'par-levels', 'suppliers', 'payments', 'taxes', 'reconciliation', 'wastage', 'fin-expenses', 'fin-revenue', 'fin-invoices', 'fin-categories', 'fin-tax-summary', 'payables', 'receivables', 'register-cashup', 'petty-cash', 'bank-settlement', 'chart-of-accounts', 'journal', 'general-ledger', 'trial-balance', 'pnl', 'balance-sheet', 'fixed-assets', 'cost-centres', 'segments', 'customers', 'credit-ledger', 'loyalty', 'gift-cards', 'coupons', 'feedback', 'campaigns', 'offers', 'channels', 'commissions', 'whatsapp-orders', 'attendance', 'payroll', 'tables', 'reservations', 'delivery', 'waitlist', 'floor-plan', 'catering', 'waiter-console', 'rider-console', 'menu-engineering', 'stock-movements'].includes(activeTab) ? 'inv-tables ' : ''}${activeTab === 'kds-settings' ? 'overflow-hidden p-0' : ['products', 'combos', 'smart-buying', 'purchase-orders', 'receiving', 'stock-count', 'stock-transfer', 'production', 'batches-expiry', 'par-levels', 'suppliers', 'wastage', 'fin-expenses', 'fin-revenue', 'fin-invoices', 'fin-categories', 'fin-tax-summary', 'taxes', 'payables', 'receivables', 'register-cashup', 'petty-cash', 'bank-settlement', 'chart-of-accounts', 'journal', 'general-ledger', 'trial-balance', 'pnl', 'balance-sheet', 'fixed-assets', 'cost-centres', 'segments', 'customers', 'credit-ledger', 'loyalty', 'gift-cards', 'coupons', 'feedback', 'campaigns', 'offers', 'channels', 'commissions', 'whatsapp-orders', 'tables', 'reservations', 'delivery', 'waitlist', 'floor-plan', 'catering', 'waiter-console', 'rider-console'].includes(activeTab) ? 'overflow-hidden pl-0 pr-4 pt-4 pb-4' : ['menu-engineering', 'stock-levels'].includes(activeTab) ? 'overflow-y-auto pl-0 pr-4 pt-4 pb-4' : activeTab === 'analytics' ? 'overflow-hidden pl-0 pr-4 pt-4 pb-4' : activeTab === 'overview' ? 'overflow-y-auto pl-0 pr-4 pt-4 pb-4' : 'overflow-y-auto pl-0 pr-4 pt-4 pb-6'}`}>
          {activeTab === 'overview' ? (
            <OverviewDashboard range={range} />
          ) : activeTab === 'live-orders' ? (
            <LiveOrders />
          ) : activeTab === 'held-orders' ? (
            <HeldOrders range={range} />
          ) : activeTab === 'order-history' ? (
            <OrderHistory range={range} />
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
          ) : activeTab === 'allergens' ? (
            <Allergens />
          ) : activeTab === 'menu-engineering' ? (
            <MenuEngineering range={range} />
          ) : activeTab === 'recipes' ? (
            <Recipes seed={recipeSeed} />
          ) : activeTab === 'tables' ? (
            <Tables />
          ) : activeTab === 'delivery' ? (
            <FleetCommand heightClass="h-full" />
          ) : activeTab === 'kds-settings' ? (
            <div className="mr-4 h-full pb-4">
              <KitchenScreen key="kds-board" />
            </div>
          ) : activeTab === 'team' ? (
            <StaffManagement key="team" initialTab="all" range={range} />
          ) : activeTab === 'shift-windows' ? (
            <UnifiedShifts key="shift-windows" />
          ) : activeTab === 'attendance' ? (
            <StaffManagement key="attendance" initialTab="attendance" attView={attendanceView} />
          ) : activeTab === 'payroll' ? (
            <StaffManagement key="payroll" initialTab="payroll" />
          ) : activeTab === 'roles' ? (
            <StaffManagement key="roles" initialTab="roles" />
          ) : activeTab === 'contracts' ? (
            <ContractsScreen />
          ) : activeTab === 'onboarding' ? (
            <OnboardingScreen />
          ) : activeTab === 'certifications' ? (
            <CertificationsScreen />
          ) : activeTab === 'expense-claims' ? (
            <ExpenseClaimsScreen />
          ) : activeTab === 'reviews' ? (
            <ReviewsScreen />
          ) : activeTab === 'chart-of-accounts' ? (
            <ChartOfAccountsScreen />
          ) : activeTab === 'journal' ? (
            <JournalScreen range={range} />
          ) : activeTab === 'general-ledger' ? (
            <GeneralLedgerScreen range={range} initialAccountCode={ledgerAccountCode} />
          ) : activeTab === 'trial-balance' ? (
            <TrialBalanceScreen range={range} />
          ) : activeTab === 'pnl' ? (
            <ProfitLossScreen range={range} />
          ) : activeTab === 'cost-centres' ? (
            <CostCentresScreen range={range} />
          ) : activeTab === 'balance-sheet' ? (
            <BalanceSheetScreen range={range} />
          ) : activeTab === 'fixed-assets' ? (
            <FixedAssetsScreen range={range} />
          ) : activeTab === 'waitlist' ? (
            <WaitlistScreen />
          ) : activeTab === 'floor-plan' ? (
            <FloorPlanScreen />
          ) : activeTab === 'catering' ? (
            <CateringScreen />
          ) : activeTab === 'campaigns' ? (
            <CampaignsScreen />
          ) : activeTab === 'offers' ? (
            <OffersScreen range={range} />
          ) : activeTab === 'channels' ? (
            <ChannelsScreen range={range} />
          ) : activeTab === 'commissions' ? (
            <CommissionsScreen range={range} />
          ) : activeTab === 'whatsapp-orders' ? (
            <WhatsAppOrdersScreen />
          ) : activeTab === 'riders' ? (
            <RidersScreen />
          ) : activeTab === 'rider-payouts' ? (
            <RiderPayoutsScreen />
          ) : activeTab === 'zones-fees' ? (
            <DeliveryZonesScreen />
          ) : activeTab === 'live-map' ? (
            <LiveDeliveryMapScreen />
          ) : activeTab === 'zone-map' ? (
            <ZoneMapScreen />
          ) : activeTab === 'actions' ? (
            <ActionsScreen range={range} onOpen={handleNavigate} />
          ) : activeTab === 'reprint-log' ? (
            <ReprintLogScreen range={range} onOpen={handleNavigate} />
          ) : activeTab === 'stock-levels' ? (
            <StockLevels range={range} />
          ) : activeTab === 'smart-buying' ? (
            <SmartBuying />
          ) : activeTab === 'stock-movements' ? (
            <StockMovements range={range} />
          ) : activeTab === 'purchase-orders' ? (
            <Procurement range={range} />
          ) : activeTab === 'receiving' ? (
            <Receiving />
          ) : activeTab === 'stock-count' ? (
            <StockCount />
          ) : activeTab === 'stock-transfer' ? (
            <StockTransfer />
          ) : activeTab === 'production' ? (
            <Production />
          ) : activeTab === 'batches-expiry' ? (
            <Batches />
          ) : activeTab === 'par-levels' ? (
            <ParLevels />
          ) : activeTab === 'fin-expenses' ? (
            <Expenses />
          ) : activeTab === 'fin-revenue' ? (
            <RevenueScreen range={range} />
          ) : activeTab === 'fin-invoices' ? (
            <InvoicesScreen range={range} />
          ) : activeTab === 'fin-tax-summary' ? (
            <TaxesScreen range={range} />
          ) : activeTab === 'payables' ? (
            <PayablesScreen range={range} />
          ) : activeTab === 'receivables' ? (
            <ReceivablesScreen range={range} />
          ) : activeTab === 'register-cashup' ? (
            <RegisterShifts />
          ) : activeTab === 'fin-categories' ? (
            <ExpenseCategoriesScreen range={range} />
          ) : activeTab === 'petty-cash' ? (
            <PettyCashScreen range={range} />
          ) : activeTab === 'bank-settlement' ? (
            <SettlementScreen range={range} />
          ) : activeTab === 'suppliers' ? (
            <Suppliers />
          ) : activeTab === 'wastage' ? (
            <Wastage hideLogButton fillHeight />
          ) : activeTab === 'payments' ? (
            <PaymentsCredit />
          ) : activeTab === 'settings' ? (
            <SettingsScreen />
          ) : activeTab === 'integrations' ? (
            <Integrations />
          ) : activeTab === 'audit-log' ? (
            <AuditLog range={range} />
          ) : activeTab === 'segments' || activeTab === 'customers' || activeTab === 'credit-ledger' ? (
            <CRMModule key="crm" initialTab={activeTab} range={range} />
          ) : activeTab === 'taxes' ? (
            <TaxesScreen range={range} />
          ) : activeTab === 'reconciliation' ? (
            <ReconciliationScreen />
          ) : activeTab === 'reservations' ? (
            <ReservationsTab range={range} />
          ) : activeTab === 'haccp' ? (
            <HaccpScreen />
          ) : activeTab === 'fbr' ? (
            <EInvoiceScreen />
          ) : activeTab === 'tax-authorities' ? (
            <TaxAuthoritiesScreen />
          ) : activeTab === 'equipment' ? (
            <EquipmentScreen />
          ) : activeTab === 'documents' ? (
            <LicencesScreen />
          ) : activeTab === 'lot-recall' ? (
            <RecallScreen />
          ) : activeTab === 'analytics' ? (
            <AnalyticsDashboard range={range} />
          ) : activeTab === 'notifications' ? (
            <NotificationsScreen range={range} onOpen={handleNavigate} />
          ) : activeTab === 'loyalty' ? (
            <LoyaltyScreen />
          ) : activeTab === 'gift-cards' ? (
            <GiftCardsScreen />
          ) : activeTab === 'rpt-financial' ? (
            <FinancialReport period={range} />
          ) : activeTab === 'rpt-summary' ? (
            <SummaryReport period={range} />
          ) : activeTab === 'rpt-sales' ? (
            <SalesReport period={range} />
          ) : activeTab === 'rpt-items' ? (
            <ItemsReport period={range} />
          ) : activeTab === 'rpt-inventory' ? (
            <InventoryReport period={range} />
          ) : activeTab === 'rpt-tax' ? (
            <TaxReport period={range} />
          ) : activeTab === 'rpt-staff' ? (
            <StaffReport period={range} />
          ) : activeTab === 'rpt-customer' ? (
            <CustomersReport period={range} />
          ) : activeTab === 'rpt-discounts' ? (
            <DiscountsReport period={range} />
          ) : activeTab === 'rpt-foodcost' ? (
            <FoodCostReport period={range} />
          ) : activeTab === 'rpt-ledger' ? (
            <LedgerReport period={range} />
          ) : activeTab === 'rpt-labour' ? (
            <LabourReport period={range} />
          ) : activeTab === 'rpt-waste' ? (
            <WasteReport period={range} />
          ) : activeTab === 'rpt-vendor' ? (
            <VendorReport period={range} />
          ) : activeTab === 'rpt-pack' ? (
            <ExecutivePack period={range} />
          ) : activeTab === 'coupons' ? (
            <CouponsScreen />
          ) : activeTab === 'feedback' ? (
            <FeedbackScreen />
          ) : activeTab === 'outlets' ? (
            <OutletsScreen />
          ) : activeTab === 'offline-sync' ? (
            <OfflineSyncScreen />
          ) : activeTab === 'api' ? (
            <ApiScreen />
          ) : activeTab === 'waiter-console' ? (
            <WaiterConsole />
          ) : activeTab === 'rider-console' ? (
            <RiderConsole />
          ) : activeItem ? (
            <TabSlot label={activeItem.label} />
          ) : null}
        </main>
      </div>
    </div>
  );
}



