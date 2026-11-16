/**
 * Demo records so the Overview and the Expenses charts are not empty on a device
 * that has never taken a ticket.
 *
 * Append-only and manifest-tracked, on purpose. The seeder this replaces called
 * `setOrders(() => DEFAULT_ORDERS)` — a straight overwrite that deleted real
 * tickets — and was deleted on 2026-09-30. So: seeding refuses to run while any
 * real record exists, every row it writes is recorded in a manifest, and removal
 * deletes exactly those ids and nothing else.
 *
 * Stock movements are deliberately not faked. `recordInventoryTransaction` needs
 * a real `itemId` and moves a real balance, so inventing COGS would corrupt
 * inventory to make a chart ring look fuller. The Inventory slice stays absent
 * until goods are actually consumed.
 */

import { getOrders, setOrders, type PosOrder } from '@/lib/pos-store';
import { addReservation, deleteReservation, getReservations } from '@/lib/reservation-store';
import { addCreditTransaction, deleteCustomer, getCustomers, upsertCustomer } from '@/lib/crm-store';
import { deleteExpense, getInventoryState, saveExpense } from '@/lib/inventory-store';

const MANIFEST_KEY = 'pos:demo-manifest-v1';

/** Written onto every demo order, so a demo ticket is recognisable without the manifest. */
export const DEMO_ORDER_TAG = 'demoSeed';

/** Manual demo expenses are numbered above the band the till can ever reach. */
const DEMO_ORDER_BASE = 900_000;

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

function writeManifest(m: Manifest) {
  window.localStorage.setItem(MANIFEST_KEY, JSON.stringify(m));
}

/**
 * Anything the business itself has booked. Stock movements are deliberately not
 * counted: the built-in inventory state ships sample transactions on every
 * device, so treating them as real would refuse to seed anywhere.
 */
export function hasRealRecords(): boolean {
  const m = readManifest();
  const demoExpenses = new Set(m.expenseIds);
  const demoCustomers = new Set(m.customerIds);
  const demoReservations = new Set(m.reservationIds);
  return (
    getOrders().some((o) => o[DEMO_ORDER_TAG] !== true) ||
    getInventoryState().expenses.some((e) => !demoExpenses.has(e.id)) ||
    getCustomers().some((c) => !demoCustomers.has(c.id)) ||
    getReservations().some((r) => !demoReservations.has(r.id))
  );
}

export function demoIsLoaded(): boolean {
  const m = readManifest();
  return m.orderNumbers.length > 0 || m.expenseIds.length > 0 || m.reservationIds.length > 0 || m.customerIds.length > 0;
}

/** Deterministic, so the same device always shows the same demo. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

const MENU: { name: string; category: string; price: number }[] = [
  { name: 'Chicken Biryani', category: 'Rice', price: 480 },
  { name: 'Beef Nihari', category: 'Gravies', price: 650 },
  { name: 'Chicken Tikka', category: 'BBQ', price: 720 },
  { name: 'Seekh Roll', category: 'Rolls', price: 260 },
  { name: 'Naan', category: 'Breads', price: 60 },
  { name: 'Fresh Lime', category: 'Drinks', price: 180 },
  { name: 'Gulab Jamun', category: 'Desserts', price: 220 },
];

const EXPENSE_PLAN: { category: string; description: string; band: [number, number]; everyDays: number }[] = [
  { category: 'Electricity Bills', description: 'Grid electricity', band: [9000, 16000], everyDays: 30 },
  { category: 'Gas Bills', description: 'Sui gas', band: [3500, 6500], everyDays: 30 },
  { category: 'Water Bills', description: 'KWSB water', band: [2200, 4200], everyDays: 30 },
  { category: 'Internet Bills', description: 'Fibre line', band: [5500, 6000], everyDays: 30 },
  { category: 'Rent', description: 'Shop rent', band: [85000, 90000], everyDays: 30 },
  { category: 'Maintenance and Repairs', description: 'Kitchen repair', band: [4000, 14000], everyDays: 21 },
  { category: 'Cleaning Supplies', description: 'Detergent and wipes', band: [2500, 5500], everyDays: 14 },
  { category: 'Transportation', description: 'Delivery fuel', band: [6000, 11000], everyDays: 10 },
  { category: 'Packaging', description: 'Takeaway boxes', band: [7000, 13000], everyDays: 14 },
  { category: 'Marketing and Advertising', description: 'Social promotion', band: [5000, 12000], everyDays: 30 },
  { category: 'Staff Welfare', description: 'Staff meals', band: [9000, 15000], everyDays: 7 },
];

const GUESTS = ['Ali Raza', 'Sana Sheikh', 'Bilal Ahmed', 'Hina Malik', 'Usman Tariq', 'Nadia Aslam', 'Farhan Qureshi', 'Ayesha Siddiqui'];

const DAY_MS = 86_400_000;
/** 13 months, so the monthly view is a series and the yearly view has two buckets. */
const DEMO_DAYS = 400;

const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Tickets across the whole window. The last day is TODAY, not yesterday — bands
 * keyed on "today" (cover, open stages) stay empty if the series stops short.
 */
function buildOrders(rand: () => number): PosOrder[] {
  const out: PosOrder[] = [];
  const start = Date.now() - (DEMO_DAYS - 1) * DAY_MS;
  let orderNumber = DEMO_ORDER_BASE;
  for (let day = 0; day < DEMO_DAYS; day += 1) {
    const dayStart = start + day * DAY_MS;
    const tickets = 2 + Math.floor(rand() * 4);
    for (let t = 0; t < tickets; t += 1) {
      const lineCount = 1 + Math.floor(rand() * 4);
      orderNumber += 1;
      const items = Array.from({ length: lineCount }, (_, i) => {
        const m = MENU[Math.floor(rand() * MENU.length)];
        const quantity = 1 + Math.floor(rand() * 2);
        return { id: `${orderNumber}-${i}`, name: m.name, category: m.category, price: m.price, quantity, total: m.price * quantity };
      });
      const subtotal = items.reduce((s, i) => s + i.total, 0);
      const discounted = rand() < 0.22;
      const discountAmount = discounted ? Math.round(subtotal * 0.1) : 0;
      const taxable = subtotal - discountAmount;
      const taxAmount = Math.round(taxable * 0.05);
      const total = taxable + taxAmount;

      // The last few days keep a couple of tickets open, spread over the kitchen
      // stages so "Unpaid tickets by stage" is a ladder rather than one bar.
      const recent = day >= DEMO_DAYS - 4;
      const open = recent && rand() < 0.18;
      const onAccount = !open && rand() < 0.12;
      const refunded = !open && !onAccount && rand() < 0.04;
      const reversed = !open && !onAccount && !refunded && rand() < 0.02;
      const stage = (['new', 'kitchen', 'preparing', 'ready', 'served'] as const)[Math.floor(rand() * 5)];
      const split = !open && !onAccount && rand() < 0.2;
      const cash = open || onAccount ? 0 : split ? Math.round(total * 0.6) : total;
      const card = open || onAccount || !split ? 0 : total - cash;
      const at = dayStart + (13 + Math.floor(rand() * 9)) * 3_600_000 + Math.floor(rand() * 3_600_000);

      const order: PosOrder = {
        items,
        subtotal,
        total,
        discount: discounted ? { type: 'percentage', value: 10, amount: discountAmount } : undefined,
        tax: { name: 'GST', rate: 5, amount: taxAmount },
        cash,
        card,
        online: 0,
        credit: open || onAccount ? total : 0,
        change: 0,
        timestamp: new Date(at).toLocaleString('en-GB'),
        createdAt: at,
        orderNumber,
        tokenNumber: 100 + t,
        orderType: t % 3 === 0 ? 'takeaway' : t % 3 === 1 ? 'delivery' : 'dine-in',
        paymentMethod: onAccount ? 'cash' : split ? 'split' : 'cash',
        status: open ? 'UNPAID' : onAccount ? 'PARTIAL' : 'PAID',
        kitchenStatus: open ? stage : 'closed',
        [DEMO_ORDER_TAG]: true,
      };
      // Money back. The Expenses ledger reads these same fields, so the refund
      // shows on Overview and in the ledger from one write, never twice.
      if (refunded) {
        order.refundAmount = total;
        order.refundStatus = 'FULL';
        order.refundedAt = at + 3_600_000;
        order.refundedBy = 'Demo';
      }
      if (reversed) {
        order.reversalAmount = Math.round(total * 0.5);
        order.reversalStatus = 'PARTIAL';
        order.reversedAt = at + 5_400_000;
        order.reversedBy = 'Demo';
      }
      out.push(order);
    }
  }
  return out;
}

function buildExpenses(rand: () => number) {
  const out: { date: string; category: string; description: string; amount: number }[] = [];
  const start = Date.now() - (DEMO_DAYS - 1) * DAY_MS;
  for (const plan of EXPENSE_PLAN) {
    for (let day = plan.everyDays - 1; day < DEMO_DAYS; day += plan.everyDays) {
      const at = start + day * DAY_MS;
      out.push({
        date: isoOf(new Date(at)),
        category: plan.category,
        description: plan.description,
        amount: Math.round(plan.band[0] + rand() * (plan.band[1] - plan.band[0])),
      });
      // A payroll run each month, posted the way the payroll finalize posts it.
      if (plan.category === 'Rent') {
        out.push({
          date: isoOf(new Date(at)),
          category: 'Salaries and Wages',
          description: 'Payroll run — monthly',
          amount: Math.round(140000 + rand() * 30000),
        });
      }
    }
  }
  return out;
}

/** Bookings for today, so "Today's cover" is a list rather than a blank. */
function buildReservations(rand: () => number) {
  const today = isoOf(new Date());
  return Array.from({ length: 7 }, (_, i) => {
    const hour = 13 + i;
    const party = 2 + Math.floor(rand() * 6);
    return {
      guestName: GUESTS[i % GUESTS.length],
      phone: `0300${pad(10 + i)}${pad(Math.floor(rand() * 90) + 10)}${pad(i)}`,
      date: today,
      startTime: `${pad(hour)}:00`,
      endTime: `${pad(hour + 1)}:30`,
      partySize: party,
      tableNumber: `Table ${4 + i}`,
      note: '',
    };
  });
}

export type SeedResult =
  | { ok: true; orders: number; expenses: number; reservations: number; customers: number; mixed: boolean }
  | { ok: false; reason: string };

/**
 * Append the demo set. Never overwrites, whether or not the device already holds
 * real records — `mixed` only tells the caller the figures will now include demo
 * rows, which the standing chip on Overview says out loud.
 */
export function seedDemo(): SeedResult {
  if (demoIsLoaded()) return { ok: false, reason: 'Demo data is already loaded.' };
  const mixed = hasRealRecords();

  const rand = rng(20261104);
  const orders = buildOrders(rand);
  const expenses = buildExpenses(rand);

  setOrders((prev) => [...prev, ...orders]);

  // `saveExpense` maps on an explicit id rather than inserting, so a reserved id
  // would silently write nothing on a fresh store. The store assigns the ids and
  // the manifest records the ones that actually landed.
  const beforeExpenseIds = new Set(getInventoryState().expenses.map((e) => e.id));
  for (const e of expenses) {
    saveExpense({
      date: e.date,
      category: e.category,
      description: e.description,
      amount: e.amount,
      paymentMethod: 'Cash',
      approvedBy: 'Demo',
      vendor: 'Demo',
      status: 'Paid',
    });
  }
  const expenseIds = getInventoryState().expenses.filter((e) => !beforeExpenseIds.has(e.id)).map((e) => e.id);

  const beforeReservations = new Set(getReservations().map((r) => r.id));
  for (const r of buildReservations(rand)) addReservation(r);
  const reservationIds = getReservations().filter((r) => !beforeReservations.has(r.id)).map((r) => r.id);

  // Named guests owing money. The debt is written through `addCreditTransaction`
  // with type 'Credit Used', so the CRM credit ledger carries the matching row
  // instead of a balance that appeared from nowhere.
  const beforeCustomers = new Set(getCustomers().map((c) => c.id));
  const today = isoOf(new Date());
  GUESTS.slice(0, 6).forEach((name, i) => {
    upsertCustomer({ name, phone: `0311${pad(20 + i)}${pad(i)}${pad(30 + i)}`, creditLimit: 0 });
  });
  const customerIds = getCustomers().filter((c) => !beforeCustomers.has(c.id)).map((c) => c.id);
  customerIds.forEach((id, i) => {
    if (i % 2 !== 0) return;
    addCreditTransaction({
      customerId: id,
      type: 'Credit Used',
      amount: 1500 + i * 800,
      description: `Demo bill ${today}`,
      staffName: 'Demo',
    });
  });

  writeManifest({ orderNumbers: orders.map((o) => o.orderNumber), expenseIds, reservationIds, customerIds });
  return { ok: true, orders: orders.length, expenses: expenseIds.length, reservations: reservationIds.length, customers: customerIds.length, mixed };
}

/** Delete exactly the ids this module created, and nothing else. */
export function removeDemo(): { orders: number; expenses: number; reservations: number; customers: number } {
  const m = readManifest();
  setOrders((prev) => prev.filter((o) => o[DEMO_ORDER_TAG] !== true && !m.orderNumbers.includes(o.orderNumber)));
  for (const id of m.expenseIds) deleteExpense(id);
  for (const id of m.reservationIds) deleteReservation(id);
  for (const id of m.customerIds) deleteCustomer(id);
  window.localStorage.removeItem(MANIFEST_KEY);
  return { orders: m.orderNumbers.length, expenses: m.expenseIds.length, reservations: m.reservationIds.length, customers: m.customerIds.length };
}
