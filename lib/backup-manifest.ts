/**
 * The backup manifest — every localStorage key this app writes, grouped by the screen
 * that owns it.
 *
 * Kept in its own import-free module for two reasons: the Backup screen renders it, and
 * `__tests__/backup-manifest.check.mjs` can then prove it against the source. Hand-listed
 * inventories rot — this one already missed `pos:shift-windows` and `rms:staff-activity`,
 * the audit trail, on the day it was written.
 *
 */

export interface KeyDef {
  key: string;
  label: string;
  /**
   * Sign-in or per-screen state. Restoring it re-signs this device or re-pins a board,
   * so it is marked rather than silently carried over.
   */
  volatile?: boolean;
  /**
   * Holds credentials — staff PINs or API keys. The Backup tab can exclude these, so a
   * file handed to an accountant or kept off-site cannot be used to sign in at the till.
   */
  sensitive?: boolean;
}

export interface Domain {
  id: string;
  label: string;
  keys: KeyDef[];
}

export const DOMAINS: Domain[] = [
  {
    id: 'operations',
    label: 'Operations',
    keys: [
      { key: 'pos:orders', label: 'Orders and tickets' },
      { key: 'pos:held-orders', label: 'Held and parked orders' },
      { key: 'pos:refunds', label: 'Refunds' },
      { key: 'rms:reprint-log', label: 'Reprint ledger' },
      { key: 'pos:notifications', label: 'Alerts and over-time queue' },
      { key: 'pos:reservations', label: 'Reservations' },
      { key: 'pos:register-shifts', label: 'Register shifts' },
      { key: 'pos:counters', label: 'Service counters' },
      { key: 'pos:terminals', label: 'Terminals' },
      { key: 'pos:kds-item-done', label: 'Kitchen item ticks' },
      { key: 'rms:staff-activity', label: 'Audit trail — every sensitive action in the app' },
    ],
  },
  {
    id: 'catalog',
    label: 'Catalog',
    keys: [
      { key: 'pos:catalog-products', label: 'Products' },
      { key: 'pos:categories', label: 'Categories' },
      { key: 'pos:deals', label: 'Deals' },
      { key: 'pos:discounts', label: 'Discounts' },
      { key: 'pos:tables', label: 'Tables and areas' },
      { key: 'pos:allergens', label: 'Allergen list' },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    keys: [
      {
        key: 'pos:inventory-state-v2',
        label: 'Items, batches, recipes, suppliers, purchase orders and stock counts',
      },
      { key: 'rms:decision-savings-v1', label: 'Verified savings and experiment results' },
    ],
  },
  {
    id: 'compliance',
    label: 'Compliance & Quality',
    keys: [
      { key: 'rms:haccp', label: 'Control points and the temperature trail' },
      { key: 'rms:recall', label: 'Recall cases' },
      { key: 'rms:einvoice', label: 'FBR e-invoice register' },
      { key: 'rms:tax-authorities', label: 'Tax authority registrations and tax attribution' },
      { key: 'rms:equipment', label: 'Assets and their service history' },
      { key: 'rms:licences', label: 'Statutory documents register' },
    ],
  },
  {
    id: 'customers',
    label: 'Customers & Credit',
    keys: [
      { key: 'bistro_crm_state_v1', label: 'Customers, credit ledger and segments' },
      { key: 'bistro_crm_seed', label: 'CRM seed marker' },
      { key: 'pos:gift-cards', label: 'Gift cards' },
      { key: 'rms:coupons', label: 'Coupon codes and the till rules they issue' },
    ],
  },
  {
    id: 'staff',
    label: 'Staff & Payroll',
    keys: [
      { key: 'rms:staff', label: 'Employees — carries every staff PIN', sensitive: true },
      { key: 'pos:shift-windows', label: 'Shift windows' },
      { key: 'rms:staff-shifts', label: 'Roster' },
      { key: 'rms:staff-shift-templates', label: 'Shift templates' },
      { key: 'rms:staff-prev-shifts', label: 'Previous-week roster' },
      { key: 'rms:staff-attendance', label: 'Attendance' },
      { key: 'rms:staff-leave', label: 'Leave' },
      { key: 'rms:staff-overtime-requests', label: 'Overtime requests' },
      { key: 'rms:staff-payroll-runs', label: 'Payroll runs' },
      { key: 'rms:staff-payroll-paid', label: 'Paid ledger' },
      { key: 'rms:staff-adjustments', label: 'Payroll adjustments' },
      { key: 'rms:staff-salary-history', label: 'Salary history' },
      { key: 'rms:staff-permissions', label: 'Permissions' },
      { key: 'rms:staff-custom-roles', label: 'Custom roles' },
      { key: 'rms:staff-role-overrides', label: 'Role overrides' },
      { key: 'rms:staff-attendance-policy', label: 'Attendance policy' },
      { key: 'rms:staff-lateness-rule', label: 'Lateness ladder' },
      { key: 'rms:staff-overtime-rule', label: 'Overtime rule' },
      { key: 'rms:staff-holidays', label: 'Holidays' },
      { key: 'rms:staff-cashier-detached', label: 'Cashier view filter' },
      { key: 'rms:staff-contracts', label: 'Employment contracts' },
      { key: 'rms:staff-onboarding', label: 'New-hire onboarding plans' },
      { key: 'rms:staff-certifications', label: 'Staff certificates and renewals' },
      { key: 'rms:staff-expense-claims', label: 'Staff expense claims' },
      { key: 'rms:staff-reviews', label: 'Performance review records' },
      { key: 'rms:staff-demo-seeded-v1', label: 'Demo-seed marker' },
      { key: 'rms:staff-purged-dummy-v1', label: 'Dummy-purge marker' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings & Hardware',
    keys: [
      { key: 'pos:business-settings', label: 'Business settings, tax, order types, printers' },
      { key: 'pos:notification-prefs', label: 'Notification module preferences' },
      { key: 'pos:demo-manifest-v1', label: 'Demo-data manifest' },
      { key: 'pos:settings:profile', label: 'Brand profile' },
      { key: 'pos:settings:receipt', label: 'Receipt template' },
      { key: 'pos:kds-prefs', label: 'Kitchen Display settings and stations' },
      { key: 'pos:kds-station', label: 'Which station this screen shows', volatile: true },
      { key: 'pos:shift-definitions', label: 'Shift definitions' },
      { key: 'pos:shift-definitions-seed', label: 'Shift-definition seed marker' },
      { key: 'pos:shift-enablement', label: 'Shift enablement' },
      { key: 'pos:own-shift-window', label: 'This terminal’s shift window', volatile: true },
      { key: 'admin-integrations-v1', label: 'Integrations and hardware records — may hold API keys', sensitive: true },
      { key: 'printer-width-mm', label: 'Legacy printer width' },
      { key: 'pos:orders-purged-legacy-seed-v1', label: 'Legacy-seed purge marker' },
      { key: 'pos:demo-purged-v4', label: 'Demo-data purge marker' },
      { key: 'pos:session', label: 'Till sign-in', volatile: true, sensitive: true },
      { key: 'rms:staff-session', label: 'Signed-in staff id', volatile: true, sensitive: true },
      { key: 'pos:orders-sync-state', label: 'Cloud sync queue state — this device', volatile: true },
      { key: 'pos:orders-sync-cursor', label: 'Cloud sync cursor — this device', volatile: true },
      { key: 'pos:terminal-id', label: 'This device’s sync identity', volatile: true },
      { key: 'pos:sync-engine-v', label: 'Sync engine version marker', volatile: true },
      { key: 'pos:overview-daily-sales-target', label: 'Owner’s daily sales target on the Overview board' },
      { key: 'pos-backup-records', label: 'This screen’s backup history' },
      { key: 'pos-backup-policy', label: 'Schedule, retention and RPO target' },
      { key: 'rms:outlets', label: 'Outlet register' },
      { key: 'theme', label: 'Theme choice' },
    ],
  },
  {
    id: 'accounting',
    label: 'Accounting',
    keys: [
      { key: 'rms:accounting', label: 'Chart of accounts, journal entries and cost centres' },
      { key: 'rms:fixed-assets', label: 'Capital asset register' },
    ],
  },
  {
    id: 'foh',
    label: 'Front of House',
    keys: [
      { key: 'rms:waitlist', label: 'Walk-in waiting list' },
      { key: 'rms:catering', label: 'Catering orders and packages' },
    ],
  },
  {
    id: 'marketing',
    label: 'Marketing',
    keys: [
      { key: 'rms:campaigns', label: 'Campaign register' },
      { key: 'rms:loyalty-rules:v1', label: 'Loyalty programme rules' },
      { key: 'rms:commissions', label: 'Commission rules' },
      { key: 'rms:whatsapp-orders', label: 'WhatsApp order handoff settings' },
    ],
  },
  {
    id: 'fleet',
    label: 'Fleet',
    keys: [
      { key: 'rms:fleet-riders', label: 'Rider register' },
      { key: 'rms:rider-payouts', label: 'Rider payout statements' },
      { key: 'rms:delivery-zones', label: 'Delivery zones and fees' },
      { key: 'rms:fleet-geocode-cache-v1', label: 'Geocode cache for delivery addresses', volatile: true },
      { key: 'rms:fleet-osrm-route-cache-v1', label: 'Delivery route cache', volatile: true },
      { key: 'rms:fleet-openfreemap-style', label: 'Cached map style', volatile: true },
    ],
  },
];

export const ALL_KEYS: string[] = DOMAINS.flatMap((d) => d.keys.map((k) => k.key));

/** Every key by name, so the module tree can reference a key without repeating its label. */
export const KEY_INDEX: Record<string, KeyDef> = Object.fromEntries(
  DOMAINS.flatMap((d) => d.keys.map((k) => [k.key, k])),
);

/* ------------------------------ Module tree ------------------------------- */

/**
 * The same tree the admin shell navigates — `NAV_ITEMS` in `admin-panel.tsx` — because
 * a backup screen organised by storage internals tells an owner nothing. A child lists
 * the keys it owns; `derived` children read other stores and have nothing of their own
 * to save, which is said rather than left blank.
 *
 * `Terminal & shift state` is the one entry that is not a nav child: register shifts,
 * counters, terminals and shift definitions are real stores with no screen of their
 * own, and folding them under another tab would misrepresent what a snapshot holds.
 */
export interface ModuleChild {
  id: string;
  label: string;
  keys?: string[];
  derived?: string;
}

export interface ModuleGroup {
  id: string;
  label: string;
  children: ModuleChild[];
}

export const MODULES: ModuleGroup[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    children: [
      { id: 'overview', label: 'Overview', keys: ['pos:demo-manifest-v1', 'pos:overview-daily-sales-target'], derived: 'Reads orders, staff and inventory at load time.' },
      { id: 'analytics', label: 'Analytics', derived: 'Computed from the same stores.' },
      { id: 'notifications', label: 'Notifications', keys: ['pos:notifications', 'pos:notification-prefs'] },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    children: [
      { id: 'rpt-summary', label: 'BSR', derived: 'Every report tab reads stores owned elsewhere — backing those up backs reports up.' },
      { id: 'rpt-sales', label: 'Sales', derived: 'Computed from orders.' },
      { id: 'rpt-items', label: 'Items', derived: 'Computed from orders and the catalog.' },
      { id: 'rpt-inventory', label: 'Inventory', derived: 'Computed from the inventory store.' },
      { id: 'rpt-financial', label: 'Financial', derived: 'Computed from orders, payments and expenses.' },
      { id: 'rpt-tax', label: 'Tax', derived: 'Computed from stamped order totals.' },
      { id: 'rpt-staff', label: 'Staff', derived: 'Computed from attendance and payroll.' },
      { id: 'rpt-customer', label: 'Customers', derived: 'Computed from the CRM store.' },
      { id: 'rpt-discounts', label: 'Discounts', derived: 'Computed from refunds and discounts.' },
    ],
  },
  {
    id: 'pos',
    label: 'POS',
    children: [
      { id: 'live-orders', label: 'Live Orders', keys: ['pos:orders'] },
      { id: 'held-orders', label: 'Held Orders', keys: ['pos:held-orders'] },
      { id: 'order-history', label: 'Order History', keys: ['pos:refunds'] },
      { id: 'reprint-log', label: 'Reprints', keys: ['rms:reprint-log'] },
      {
        id: 'terminal',
        label: 'Terminal & shift state',
        keys: [
          'pos:register-shifts',
          'pos:counters',
          'pos:terminals',
          'pos:shift-definitions',
          'pos:shift-definitions-seed',
          'pos:shift-enablement',
          'pos:own-shift-window',
          'pos:session',
        ],
      },
    ],
  },
  {
    id: 'catalog',
    label: 'Catalog',
    children: [
      { id: 'categories', label: 'Categories', keys: ['pos:categories'] },
      { id: 'products', label: 'Products', keys: ['pos:catalog-products'] },
      { id: 'combos', label: 'Combos', keys: ['pos:deals', 'pos:discounts'] },
      { id: 'allergens', label: 'Allergens', keys: ['pos:allergens'] },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    children: [
      {
        id: 'stock-levels',
        label: 'Stock Levels',
        keys: ['pos:inventory-state-v2'],
        derived: 'One store holds items, batches, recipes, suppliers, purchase orders, wastage and stock counts.',
      },
      { id: 'purchase-orders', label: 'Procurement', derived: 'Lives in the inventory store above.' },
      { id: 'suppliers', label: 'Suppliers', derived: 'Lives in the inventory store above.' },
      { id: 'wastage', label: 'Wastage', derived: 'Lives in the inventory store above.' },
      { id: 'smart-buying', label: 'Smart Buying', keys: ['rms:decision-savings-v1'] },
    ],
  },
  {
    id: 'crm',
    label: 'CRM',
    children: [
      { id: 'segments', label: 'Segments', derived: 'Held inside the CRM store below.' },
      { id: 'customers', label: 'Customers', keys: ['bistro_crm_state_v1', 'bistro_crm_seed'] },
      { id: 'credit-ledger', label: 'Credit Ledger', derived: 'Held inside the CRM store below.' },
      { id: 'gift-cards', label: 'Gift Cards', keys: ['pos:gift-cards'] },
      { id: 'coupons', label: 'Coupons', keys: ['rms:coupons'] },
      { id: 'feedback', label: 'Feedback', derived: 'Guest feedback and complaints live inside the CRM store.' },
    ],
  },
  {
    id: 'fleet',
    label: 'Fleet',
    children: [
      { id: 'riders', label: 'Riders', keys: ['rms:fleet-riders'] },
      { id: 'rider-payouts', label: 'Payouts', keys: ['rms:rider-payouts'] },
      { id: 'zones-fees', label: 'Zones', keys: ['rms:delivery-zones'] },
      { id: 'live-map', label: 'Map', keys: ['rms:fleet-geocode-cache-v1', 'rms:fleet-osrm-route-cache-v1', 'rms:fleet-openfreemap-style'], derived: 'Reads live delivery orders; carries only the address and route caches.' },
    ],
  },
  {
    id: 'marketing',
    label: 'Marketing',
    children: [
      { id: 'campaigns', label: 'Campaigns', keys: ['rms:campaigns'] },
      { id: 'loyalty', label: 'Loyalty', keys: ['rms:loyalty-rules:v1'] },
      { id: 'offers', label: 'Deals', derived: 'Reads the live pos:deals list; owns nothing.' },
      { id: 'channels', label: 'Channels', derived: 'Derived from orderType on pos:orders; owns nothing.' },
      { id: 'commissions', label: 'Commissions', keys: ['rms:commissions'] },
      { id: 'whatsapp-orders', label: 'WhatsApp Orders', keys: ['rms:whatsapp-orders'] },
    ],
  },
  {
    id: 'foh',
    label: 'FOH',
    children: [
      { id: 'tables', label: 'Tables', keys: ['pos:tables'] },
      { id: 'reservations', label: 'Reservations', keys: ['pos:reservations'] },
      { id: 'kds-settings', label: 'Kitchen Display', keys: ['pos:kds-prefs', 'pos:kds-station', 'pos:kds-item-done'] },
      { id: 'waitlist', label: 'Waitlist', keys: ['rms:waitlist'] },
      { id: 'floor-plan', label: 'Floor Plan', derived: 'Reads held orders and reservation holds at load time.' },
      { id: 'catering', label: 'Catering', keys: ['rms:catering'] },
    ],
  },
  {
    id: 'staff',
    label: 'Staff',
    children: [
      {
        id: 'team',
        label: 'Employees',
        keys: [
          'rms:staff',
          'rms:staff-permissions',
          'rms:staff-custom-roles',
          'rms:staff-role-overrides',
          'rms:staff-holidays',
          'rms:staff-session',
          'rms:staff-demo-seeded-v1',
          'rms:staff-purged-dummy-v1',
          'rms:staff-cashier-detached',
        ],
      },
      { id: 'shift-windows', label: 'Shift Windows', keys: ['pos:shift-windows', 'rms:staff-shifts', 'rms:staff-shift-templates', 'rms:staff-prev-shifts'] },
      { id: 'attendance', label: 'Attendance', keys: ['rms:staff-attendance', 'rms:staff-attendance-policy', 'rms:staff-lateness-rule', 'rms:staff-overtime-rule', 'rms:staff-overtime-requests', 'rms:staff-leave'] },
      { id: 'payroll', label: 'Payroll', keys: ['rms:staff-payroll-runs', 'rms:staff-payroll-paid', 'rms:staff-adjustments', 'rms:staff-salary-history'] },
      { id: 'contracts', label: 'Contracts', keys: ['rms:staff-contracts'] },
      { id: 'onboarding', label: 'Onboarding', keys: ['rms:staff-onboarding'] },
      { id: 'certifications', label: 'Training', keys: ['rms:staff-certifications'] },
      { id: 'expense-claims', label: 'Claims', keys: ['rms:staff-expense-claims'] },
      { id: 'reviews', label: 'Reviews', keys: ['rms:staff-reviews'] },
    ],
  },
  {
    id: 'compliance',
    label: 'Compliance & Quality',
    children: [
      { id: 'haccp', label: 'HACCP', keys: ['rms:haccp'] },
      { id: 'lot-recall', label: 'Recall', keys: ['rms:recall'] },
      { id: 'fbr', label: 'E-Invoice', keys: ['rms:einvoice'] },
      { id: 'tax-authorities', label: 'Tax Authorities', keys: ['rms:tax-authorities'] },
      { id: 'equipment', label: 'Equipment', keys: ['rms:equipment'] },
      { id: 'documents', label: 'Licences', keys: ['rms:licences'] },
    ],
  },
  {
    id: 'accounting',
    label: 'Accounting',
    children: [
      { id: 'chart-of-accounts', label: 'Accounts', keys: ['rms:accounting'] },
      { id: 'journal', label: 'Journal', derived: 'Entries live in the same register as the accounts.' },
      { id: 'general-ledger', label: 'Ledger', derived: 'A pure view over posted journal entries.' },
      { id: 'trial-balance', label: 'Trial', derived: 'A pure view over posted journal entries.' },
      { id: 'pnl', label: 'P&L', derived: 'A pure view over posted journal entries.' },
      { id: 'balance-sheet', label: 'Balance', derived: 'A pure view over posted journal entries.' },
      { id: 'fixed-assets', label: 'Assets', keys: ['rms:fixed-assets'] },
      { id: 'cost-centres', label: 'Cost Centres', derived: 'Centres live in the same register as the accounts.' },
    ],
  },
  {
    id: 'administration',
    label: 'Administration',
    children: [
      { id: 'settings', label: 'Settings', keys: ['pos:business-settings', 'pos:settings:profile', 'pos:settings:receipt', 'printer-width-mm', 'theme'] },
      { id: 'integrations', label: 'Integrations', keys: ['admin-integrations-v1'] },
      { id: 'audit-log', label: 'Audit Log', keys: ['rms:staff-activity'] },
      { id: 'backup', label: 'Backup', keys: ['pos-backup-records', 'pos-backup-policy', 'pos:orders-purged-legacy-seed-v1', 'pos:demo-purged-v4'] },
      { id: 'outlets', label: 'Outlets', keys: ['rms:outlets'] },
      { id: 'offline-sync', label: 'Storage Status', keys: ['pos:orders-sync-state', 'pos:orders-sync-cursor', 'pos:terminal-id', 'pos:sync-engine-v'], derived: 'The Backend console audits local storage. Legacy sync keys are retained for existing backups only.' },
      { id: 'api', label: 'API Access', derived: 'Reads the same admin-integrations-v1 record as the Integrations tab.' },
    ],
  },
];

/**
 * Records a stored value holds. A top-level array counts its rows; an object counts the
 * rows of every array it carries, because the composite stores keep their records in
 * fields; a settings document is one record rather than zero, so it never reads as empty.
 */
export function countRecords(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') {
    let total = 0;
    for (const inner of Object.values(value)) if (Array.isArray(inner)) total += inner.length;
    return total > 0 ? total : 1;
  }
  return value === null || value === undefined ? 0 : 1;
}

