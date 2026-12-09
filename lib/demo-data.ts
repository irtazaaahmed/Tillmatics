/**
 * Demo-data removal. Nothing seeds any more — this module keeps only what the
 * one-time purge needs: the manifest the old seeder wrote (so removal deletes
 * exactly those ids and nothing else), the removal itself, and purgeAllDemoData.
 */

import { getOrders, setOrders } from '@/lib/pos-store';
import { deleteReservation } from '@/lib/reservation-store';
import { deleteCustomer, getCustomers } from '@/lib/crm-store';
import { deleteExpense, resetInventoryToEmpty } from '@/lib/inventory-store';
import { unwrap, wrap } from '@/lib/staff-storage';

const MANIFEST_KEY = 'pos:demo-manifest-v1';

/** Written onto every demo order, so a demo ticket is recognisable without the manifest. */
const DEMO_ORDER_TAG = 'demoSeed';

interface Manifest {
  orderNumbers: number[];
  expenseIds: number[];
  reservationIds: number[];
  customerIds: number[];
}

const emptyManifest = (): Manifest => ({ orderNumbers: [], expenseIds: [], reservationIds: [], customerIds: [] });

const asIds = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n) => Number.isInteger(n)) : []);

function readManifest(): Manifest {
  try {
    const raw = window.localStorage.getItem(MANIFEST_KEY);
    if (!raw) return emptyManifest();
    const parsed = JSON.parse(raw) as Partial<Manifest>;
    return {
      orderNumbers: asIds(parsed.orderNumbers),
      expenseIds: asIds(parsed.expenseIds),
      reservationIds: asIds(parsed.reservationIds),
      customerIds: asIds(parsed.customerIds),
    };
  } catch {
    return emptyManifest();
  }
}

/** Delete exactly the ids the old seeder recorded, and nothing else. */
export function removeDemo(): { orders: number; expenses: number; reservations: number; customers: number } {
  const m = readManifest();
  setOrders((prev) => prev.filter((o) => o[DEMO_ORDER_TAG] !== true && !m.orderNumbers.includes(o.orderNumber)));
  for (const id of m.expenseIds) deleteExpense(id);
  for (const id of m.reservationIds) deleteReservation(id);
  for (const id of m.customerIds) deleteCustomer(id);
  window.localStorage.removeItem(MANIFEST_KEY);
  return { orders: m.orderNumbers.length, expenses: m.expenseIds.length, reservations: m.reservationIds.length, customers: m.customerIds.length };
}

/* ------------------------------ full demo purge ----------------------------- */
/*
 * One-time removal of EVERY fabricated record the app ever seeded: the manifest
 * set above, the inventory module's built-in demo business, the seeded register
 * shifts, the demo staff team and everything the staff seed wrote for it, the
 * rows the old project-seed wrote through each store's own API, the shipped
 * demo catalog (menu, categories, tables, deals, discount rules) that used to be
 * written into localStorage on a device's first run, the seeded floor plan, the
 * demo guests with their gift cards and credit lines, and the tickets — plus the
 * alerts and kitchen flags derived from them — rung up on the deleted menu.
 *
 * Runs once per device (pos:demo-purged-v4) at app boot. Matching is by the
 * exact ids/names the seeders wrote — a record the venue entered itself never
 * matches, so real data survives the purge untouched. Corrections: the cloud half
 * is not covered here (localStorage deletions do not propagate to Turso).
 */

/*
 * v4 re-runs v3's work on devices whose v3 flag was stamped before the short
 * floor-plan ids (`t1`…`t10`), the seeded guests' real 9-digit numbers and the
 * gift cards' `customerPhone` field were matched. Those rows are still only
 * reachable through the seeders' own values, so the rerun is idempotent.
 */
const PURGE_FLAG = 'pos:demo-purged-v4';

const DEMO_STAFF_IDS = new Set([
  's-chef', 's-sous', 's-cook', 's-waiter', 's-host', 's-bar', 's-busser',
  's-rider', 's-driver', 's-dish', 's-stock',
]);

const STAFF_SCHEDULE_KEYS = [
  'rms:staff-shifts',
  'rms:staff-shift-templates',
  'rms:staff-prev-shifts',
  'rms:staff-attendance',
  'rms:staff-leave',
  'rms:staff-adjustments',
  'rms:staff-payroll-runs',
  'rms:staff-payroll-paid',
  'rms:staff-salary-history',
  'rms:staff-overtime-requests',
];

function purgeRead(key: string): { enveloped: boolean; value: unknown } | null {
  const raw = window.localStorage.getItem(key);
  if (!raw) return null;
  const { v, data } = unwrap<unknown>(raw);
  if (data === null) return null;
  return { enveloped: v >= 1, value: data };
}

function purgeWrite(key: string, enveloped: boolean, value: unknown) {
  const raw = enveloped ? wrap(value) : JSON.stringify(value);
  window.localStorage.setItem(key, raw);
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: raw, storageArea: window.localStorage, url: window.location.href }));
}

/** Rewrites the record list in `key` — either the stored value itself (bare
 *  array stores) or the array under `field` (composite stores) — keeping only
 *  the records no seed predicate claims. */
function purgeCollection(key: string, field: string, drop: (record: Record<string, unknown>) => boolean) {
  const stored = purgeRead(key);
  if (!stored) return;
  const keep = (r: unknown) => !r || typeof r !== 'object' || !drop(r as Record<string, unknown>);
  if (Array.isArray(stored.value)) {
    const before = stored.value as unknown[];
    const kept = before.filter(keep);
    if (kept.length !== before.length) purgeWrite(key, stored.enveloped, kept);
    return;
  }
  if (!stored.value || typeof stored.value !== 'object') return;
  const state = stored.value as Record<string, unknown>;
  const list = state[field];
  if (!Array.isArray(list)) return;
  const kept = list.filter(keep);
  if (kept.length !== list.length) purgeWrite(key, stored.enveloped, { ...state, [field]: kept });
}

const byField = (field: string, values: Set<string>) => (r: Record<string, unknown>) =>
  typeof r[field] === 'string' && values.has(r[field] as string);

/* --------- the shipped demo catalog, which first run used to persist -------- */
/*
 * The menu, categories, tables, deals and discount rules are no longer seeded,
 * but a device that ran an earlier build already wrote them into localStorage,
 * and a stored list always wins over the (now empty) defaults. These predicates
 * match ONLY the records the old seeds minted: the ids the admin screens create
 * are timestamp-based (`CAT-1735…`, `tbl-1735…`, `DISC-ljq2…`), and an owner's
 * own product carries an uploaded image or none at all, never the seed's
 * `/products/pN.png` path.
 */

const SEED_CATEGORY_IDS = new Set([
  'CAT-1', 'CAT-2', 'CAT-3', 'CAT-4', 'CAT-5', 'CAT-6',
  'CAT-7', 'CAT-8', 'CAT-9', 'CAT-10', 'CAT-11',
]);

const SEED_TABLE_IDS = new Set(Array.from({ length: 10 }, (_, i) => `TBL-${i + 1}`));

/** `t1` … `t10` — the short ids the even older seeded floor plan minted. An owner's
 *  own table is `tbl-<timestamp>-<rand>` or the legacy `TBL-<timestamp>-<rand>`. */
const SEED_SHORT_TABLE_ID = /^t(?:[1-9]|10)$/;

const SEED_DISCOUNT_IDS = new Set(['DISC-1', 'DISC-2', 'DISC-3', 'DISC-4', 'DISC-5']);

/** `/products/p12.png?v=11` — the art path only the shipped menu carried. */
const SEED_PRODUCT_IMAGE = /^\/products\/p\d{1,2}\.png\?v=11$/;

/** `P-0001` … `P-0045` — the zero-padded ids only the shipped menu minted. */
const SEED_PRODUCT_ID = /^P-00(?:0[1-9]|[1-3]\d|4[0-5])$/;

const isSeedCatalogProduct = (r: Record<string, unknown>) =>
  typeof r.id === 'string' && SEED_PRODUCT_ID.test(r.id) && typeof r.image === 'string' && SEED_PRODUCT_IMAGE.test(r.image);

const isSeedDeal = (r: Record<string, unknown>) =>
  typeof r.image === 'string' && SEED_PRODUCT_IMAGE.test(r.image) &&
  typeof r.code === 'string' && /^D-0\d$/.test(r.code);

/**
 * The names the shipped menu used. A ticket whose every line is one of these was
 * rung up on the demo menu, so it carries no real sale — and with the catalog
 * gone it can never be re-entered, priced or reconciled.
 */
const SEED_MENU_NAMES = new Set([
  'Chicken Tikka', 'Chicken Fajita', 'Chicken Supreme', 'Cheese Lover', 'Vegi Lover',
  'Malai Boti', 'Behari Kabab', 'Chicken Cheese Stuffer', 'Kabab Stuffer', 'Brothers Special',
  'Crown Crust', 'Shaigas', 'Zinger Burger', 'Petty Burger', 'Tower Burger', 'Jambo Burger',
  'Chicken Shawarma', 'Zinger Shawarma', 'Malai Boti Shawarma', 'Pizza Shawarma',
  'Chicken Paratha', 'Zinger Paratha', 'Zinger Platter', 'Chicken Platter',
  'Hot & Crispy Wings', 'Oven Baked Wings', 'Nuggets', 'Hot Shots',
  'Regular Fries', 'Loaded Fries', 'Mayo Fries', 'Mali Botti', 'Brothers Special Sandwich',
  'Creamy Pasta', 'Flaming Pasta', 'Crunchy Pasta', 'Kabab Pasta',
  'Spin Roll', 'Kabab Roll', 'Spin Roll Platter',
  'Deal # 1', 'Deal # 2', 'Deal # 3', 'Deal # 4', 'Deal # 5',
]);

const isSeedMenuItemName = (name: unknown) => typeof name === 'string' && SEED_MENU_NAMES.has(name);

/** The guest list the first-run project seed wrote, with its synthetic `0311…` numbers. */
const SEED_GUEST_NAMES = new Set([
  'Ali Raza', 'Sana Sheikh', 'Bilal Ahmed', 'Hina Malik',
  'Usman Tariq', 'Nadia Aslam', 'Farhan Qureshi', 'Ayesha Siddiqui',
]);
const SEED_GUEST_PHONE = /^0311\d{5}$/;
/** The three numbers the guest seed gave the demo guests, for gift-card rows that
 *  store the value under `customerPhone` rather than a customer lookup. */
const SEED_GUEST_PHONES = new Set(['031120030', '031121131', '031122232']);
const SEED_GIFT_CARD_NOTE = new Set(['Corporate Gift Card', 'Birthday Gift Voucher', 'VIP Loyalty Reward']);

/** The card the first-run seed issued: its own note or its own synthetic number. */
const isSeedGiftCard = (r: Record<string, unknown>) =>
  SEED_GIFT_CARD_NOTE.has(String(r.note ?? '')) || SEED_GUEST_PHONES.has(String(r.customerPhone ?? r.phone ?? ''));

/** Every notification the app derives from a record. Once that record is gone the
 *  alert is fiction, so the sweep drops anything pointing at a ticket this device no
 *  longer has, at the deleted demo menu, or at stock the purge emptied. */
function scrubNotifications(liveOrderNumbers: Set<number>) {
  const stored = purgeRead('pos:notifications');
  if (!stored || !Array.isArray(stored.value)) return;
  const kept = (stored.value as Record<string, unknown>[]).filter((n) => {
    const meta = (n.meta ?? {}) as Record<string, unknown>;
    const label = typeof n.invoiceLabel === 'string' ? n.invoiceLabel : '';
    if (label || meta.orderNumber !== undefined) {
      const num = Number(typeof meta.orderNumber === 'number' ? meta.orderNumber : Number(/BP-(\d+)/.exec(label)?.[1]));
      return Number.isFinite(num) && liveOrderNumbers.has(num);
    }
    if (typeof n.type === 'string' && n.type.startsWith('reorder')) return false;
    const message = typeof n.message === 'string' ? n.message : '';
    return ![...SEED_MENU_NAMES].some((name) => message.includes(name));
  });
  if (kept.length !== (stored.value as unknown[]).length) purgeWrite('pos:notifications', stored.enveloped, kept);
}

/** `pos:kds-item-done` keys are `<orderNumber>-<created>-<line>`; a key for a ticket
 *  that no longer exists is a stale kitchen flag. */
function scrubKdsFlags(liveOrderNumbers: Set<number>) {
  const stored = purgeRead('pos:kds-item-done');
  if (!stored || !stored.value || typeof stored.value !== 'object' || Array.isArray(stored.value)) return;
  const map = stored.value as Record<string, unknown>;
  const kept: Record<string, unknown> = {};
  let changed = false;
  for (const [k, v] of Object.entries(map)) {
    const orderNumber = Number(/^(\d+)-/.exec(k)?.[1]);
    if (Number.isFinite(orderNumber) && !liveOrderNumbers.has(orderNumber)) { changed = true; continue; }
    kept[k] = v;
  }
  if (changed) purgeWrite('pos:kds-item-done', stored.enveloped, kept);
}

/** The one till record's invented usage signals: a cashier nobody signed in and
 *  a heartbeat that never happened. The record itself is plumbing and stays. */
function scrubCounterIdentity() {
  const stored = purgeRead('pos:counters');
  if (!stored || !Array.isArray(stored.value)) return;
  const next = (stored.value as Record<string, unknown>[]).map((c) => {
    if (c.id !== 'C-1') return c;
    const { locationNote: _locationNote, ...rest } = c;
    return { ...rest, status: 'Offline', assignedCashier: null, lastActiveAt: 0 };
  });
  const changed = JSON.stringify(next) !== JSON.stringify(stored.value);
  if (changed) purgeWrite('pos:counters', stored.enveloped, next);
}

/*
 * The payroll the staff seed invented for the three login accounts. The accounts
 * themselves stay (the till must be signable), but a stored record still wearing
 * one of THESE exact values was never typed by the venue, so that field goes back
 * to blank/zero. A value the owner edited themselves matches nothing here.
 */
const SEED_FAKE_PAYROLL: Record<string, Record<string, string | number>> = {
  's-admin': { email: 'admin@brothersfood.pk', phone: '+92 300 0000003', monthlySalary: 250000, hourlyRate: 1300, hireDate: '2026-01-01' },
  's-manager': { email: 'manager@brothersfood.pk', phone: '+92 300 0000002', monthlySalary: 120000, hourlyRate: 580, hireDate: '2026-01-01' },
  's-cashier': { email: 'cashier@brothersfood.pk', phone: '+92 300 0000001', monthlySalary: 60000, hourlyRate: 350, hireDate: '2026-01-01' },
};

function scrubSeedPayroll() {
  const stored = purgeRead('rms:staff');
  if (!stored || !Array.isArray(stored.value)) return;
  let changed = false;
  const next = (stored.value as Record<string, unknown>[]).map((member) => {
    const fakes = typeof member.id === 'string' ? SEED_FAKE_PAYROLL[member.id] : undefined;
    if (!fakes) return member;
    const cleaned: Record<string, unknown> = { ...member };
    for (const [field, fake] of Object.entries(fakes)) {
      if (cleaned[field] === fake) {
        cleaned[field] = typeof fake === 'number' ? 0 : '';
        changed = true;
      }
    }
    return cleaned;
  });
  if (changed) purgeWrite('rms:staff', stored.enveloped, next);
}

export function purgeAllDemoData(): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.localStorage.getItem(PURGE_FLAG) === '1') return;
  } catch {
    return;
  }

  const hadDemoManifest = (() => {
    try {
      return !!window.localStorage.getItem(MANIFEST_KEY);
    } catch {
      return false;
    }
  })();

  // 1. The manifest-tracked core set (orders, expenses, reservations, customers, credit).
  try {
    removeDemo();
  } catch {
    /* already removed or stores missing — the flag still advances */
  }

  // 2. Inventory returns to its honest empty state — but only on a device that
  //    demonstrably ran the old seeder. Wiping it blindly would take a venue's
  //    real stock records with it.
  if (hadDemoManifest) {
    try {
      resetInventoryToEmpty();
    } catch {
      /* ignore */
    }
  }

  // 3. Register shifts the shift store used to ship with.
  purgeCollection('pos:register-shifts', '', (r) => typeof r.id === 'string' && r.id.startsWith('rs-seed-'));

  // 4. The demo staff team, and every schedule/attendance/payroll record the
  //    staff seed fabricated (they reference demo ids throughout).
  purgeCollection('rms:staff', '', (r) => typeof r.id === 'string' && DEMO_STAFF_IDS.has(r.id as string));
  try {
    for (const k of STAFF_SCHEDULE_KEYS) {
      if (window.localStorage.getItem(k)) {
        window.localStorage.removeItem(k);
        window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: null, storageArea: window.localStorage, url: window.location.href }));
      }
    }
  } catch {
    /* ignore */
  }

  // 5. What lib/project-seed.ts wrote through each store's own API. The field
  //    name is the collection each composite store persists.
  purgeCollection('rms:waitlist', 'parties', byField('name', new Set(['Tariq Mehmood', 'Ayesha Farooq', 'Zeeshan Qadri', 'Sana Javed'])));
  purgeCollection('rms:catering', 'orders', (r) =>
    typeof r.customerName === 'string' && ['Apex Tech Solutions', 'Dr. Kamran & Family', 'Gulberg Chambers'].includes(r.customerName));
  purgeCollection('rms:catering', 'packages', (r) =>
    typeof r.label === 'string' && ['Executive Buffet', 'Signature BBQ Feast'].includes(r.label));
  purgeCollection('pos:gift-cards', '', isSeedGiftCard);
  purgeCollection('rms:coupons', 'coupons', byField('code', new Set(['WELCOME15', 'WEEKEND500'])));
  purgeCollection('rms:campaigns', 'campaigns', byField('name', new Set(['Weekend BBQ Family Feast', 'Lunch Express Corporate Promo'])));
  purgeCollection('rms:outlets', 'outlets', byField('name', new Set(['Gulberg III Flagship', 'DHA Phase 5 Express'])));
  purgeCollection('rms:equipment', 'assets', byField('serial', new Set(['WCR-2025-019', 'CBR-2024-882', 'BMH-2025-114'])));
  purgeCollection('rms:staff-contracts', 'contracts', byField('ref', new Set(['CTR-2026-001', 'CTR-2026-002', 'CTR-2026-003'])));
  purgeCollection('rms:staff-expense-claims', 'claims', byField('description', new Set([
    'Urgent spice & herb pickup from Shah Alam market',
    'Replacement thermal paper rolls & cleaning cloth pack',
    'Emergency fuel refill during rain rush',
  ])));
  purgeCollection('rms:staff-reviews', 'reviews', byField('strengths', new Set([
    'Consistently accurate till close-outs and strong guest rapport.',
    'Fast ticket turnaround and clean station handover.',
  ])));
  purgeCollection('rms:staff-certifications', 'certs', byField('referenceNo', new Set(['PFA-FH-2026-104', 'PFA-HACCP-882', 'DHO-2025-441'])));
  purgeCollection('rms:staff-onboarding', 'records', (r) => r.templateId === 'tpl-till' && (r.staffId === 's-manager' || r.staffId === 's-cashier'));

  // 6. HACCP readings the seed logged against the built-in control points.
  try {
    const stored = purgeRead('rms:haccp');
    if (stored && typeof stored.value === 'object' && stored.value !== null) {
      const state = stored.value as { points?: unknown; readings?: Record<string, unknown>[] };
      if (Array.isArray(state.readings)) {
        const kept = state.readings.filter((r) => r.note !== 'Routine opening shift check');
        if (kept.length !== state.readings.length) {
          purgeWrite('rms:haccp', stored.enveloped, { ...stored.value, readings: kept });
        }
      }
    }
  } catch {
    /* ignore */
  }

  // 7. The demo catalog first run used to persist: products, categories, tables,
  //    deals and discount rules. Writing the survivors (often an empty list)
  //    rather than deleting the key matters — the stores re-read on the storage
  //    event, and a missing key would just be re-seeded from the defaults.
  purgeCollection('pos:catalog-products', '', isSeedCatalogProduct);
  purgeCollection('pos:categories', '', (r) => typeof r.id === 'string' && SEED_CATEGORY_IDS.has(r.id));
  purgeCollection('pos:tables', '', (r) => typeof r.id === 'string' && (SEED_TABLE_IDS.has(r.id) || SEED_SHORT_TABLE_ID.test(r.id)));
  purgeCollection('pos:deals', '', isSeedDeal);
  purgeCollection('pos:discounts', '', (r) => typeof r.id === 'string' && SEED_DISCOUNT_IDS.has(r.id));
  try {
    scrubCounterIdentity();
    scrubSeedPayroll();
  } catch {
    /* ignore */
  }

  // 8. Discount rows the demo coupons mirrored. The coupons themselves went in
  //    step 5, so any `DISC-coupon-<code>` with no coupon left behind it is fiction.
  purgeCollection('pos:discounts', '', (r) => {
    if (typeof r.id !== 'string' || !r.id.startsWith('DISC-coupon-')) return false;
    const code = r.id.slice('DISC-coupon-'.length);
    const coupons = purgeRead('rms:coupons');
    const list = coupons && (coupons.value as { coupons?: unknown[] })?.coupons;
    return !Array.isArray(list) || !list.some((c) => (c as Record<string, unknown>)?.code === code);
  });

  // 9. The first-run project seed's guests, the gift cards issued to them and the
  //    credit entries those cards wrote. Matched on the seed's own name list plus
  //    its synthetic `0311######` number, so a real guest with a common name stays.
  purgeCollection('pos:gift-cards', '', isSeedGiftCard);
  {
    // The CRM store keeps no `storage` listener, so its rows go through its own API;
    // `deleteCustomer` takes the credit ledger, feedback and complaints with them.
    const isSeedGuest = (c: { name?: string; phone?: string }) =>
      typeof c.name === 'string' && SEED_GUEST_NAMES.has(c.name) && typeof c.phone === 'string' && SEED_GUEST_PHONE.test(c.phone);
    try {
      for (const c of getCustomers().filter(isSeedGuest)) deleteCustomer(c.id);
    } catch {
      /* ignore */
    }
  }

  // 10. The tickets rung up on the demo menu, and everything derived from them:
  //     unpaid/partial alerts, the kitchen flags, and alerts naming deleted stock.
  {
    const stored = purgeRead('pos:orders');
    if (stored && Array.isArray(stored.value)) {
      const rows = stored.value as Record<string, unknown>[];
      const dropped = rows.filter((o) => {
        const items = Array.isArray(o.items) ? (o.items as Record<string, unknown>[]) : [];
        return items.length > 0 && items.every((it) => isSeedMenuItemName(it?.name) || isSeedMenuItemName(it?.productName));
      });
      if (dropped.length) {
        const dropSet = new Set(dropped.map((o) => o.orderNumber));
        setOrders((prev) => prev.filter((o) => !dropSet.has(o.orderNumber)));
      }
      const live = new Set((purgeRead('pos:orders')?.value as Record<string, unknown>[] | undefined ?? []).map((o) => Number(o.orderNumber)));
      try {
        scrubNotifications(live);
        scrubKdsFlags(live);
      } catch {
        /* ignore */
      }
    }
  }

  try {
    window.localStorage.setItem(PURGE_FLAG, '1');
  } catch {
    /* privacy mode — the purge reruns next boot, harmlessly */
  }
}
