/**
 * One-time dummy-data seed so every dashboard subtab renders populated on a
 * fresh device. Runs once per device (pos:all-subtabs-dummy-v1), right after
 * the demo purge, and writes only through each store's own API — records are
 * identifiable (`dummy-` ids, order numbers 9501+, DUM- references) and the
 * venue's real records are never overwritten (orders merge by order number,
 * customers upsert by phone). To reset: delete the marker key and the
 * dummy- records; the next boot re-seeds.
 */

import { getOrders, setHeldOrders, setOrders, type PosOrder } from '@/lib/pos-store';
import {
  createPurchaseOrder,
  createRestockRequest,
  logWastage,
  receiveGoods,
  saveExpense,
  saveItem,
  savePettyMovement,
  saveSettlement,
  saveSupplier,
} from '@/lib/inventory-store';
import { addCreditTransaction, getSegments, setComplaintsList, setFeedbackList, upsertCustomer } from '@/lib/crm-store';
import { addReservation, setReservationStatus } from '@/lib/reservation-store';
import { setAttendance, setLeave } from '@/lib/staff-store';
import { addContract } from '@/lib/contract-store';
import { createReview } from '@/lib/review-store';
import { addCert } from '@/lib/certification-store';
import { approveClaim, fileClaim } from '@/lib/expense-claim-store';
import { startOnboarding } from '@/lib/onboarding-store';
import { getHaccp, logReading } from '@/lib/haccp-store';
import { addAsset } from '@/lib/equipment-store';
import { addDoc } from '@/lib/licence-store';
import { issueGiftCard } from '@/lib/gift-card-store';
import { createCoupon, setCouponLive } from '@/lib/coupon-store';
import { createCampaign } from '@/lib/campaigns-store';
import { addZone, setBase } from '@/lib/delivery-zones-store';
import { addToWaitlist } from '@/lib/waitlist-store';
import { addCateringOrder, addPackage } from '@/lib/catering-store';
import { createOutlet } from '@/lib/outlet-store';

const MARKER = 'pos:all-subtabs-dummy-v1';
const DAY = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');
function dayDate(daysAgo: number, hour = 12, min = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, min, 0, 0);
  return d;
}
const isoDay = (daysAgo: number) =>
  (() => { const d = dayDate(daysAgo); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; })();

const MENU = [
  { name: 'Chicken Tikka', price: 450, category: 'Starters' },
  { name: 'Seekh Kebab', price: 650, category: 'Starters' },
  { name: 'Chicken Shawarma', price: 350, category: 'Fast Food' },
  { name: 'Zinger Burger', price: 550, category: 'Fast Food' },
  { name: 'Chicken Karahi', price: 1450, category: 'Main Course' },
  { name: 'Chicken Biryani', price: 550, category: 'Rice & Biryani' },
  { name: 'Mutton Biryani', price: 750, category: 'Rice & Biryani' },
  { name: 'Garlic Naan', price: 150, category: 'Breads' },
  { name: 'French Fries', price: 250, category: 'Fast Food' },
  { name: 'Mint Margarita', price: 300, category: 'Drinks' },
  { name: 'Cold Drink (Can)', price: 120, category: 'Drinks' },
  { name: 'Kheer', price: 250, category: 'Desserts' },
] as const;

const CUSTOMERS = [
  { name: 'Ahmed Raza', phone: '0321-5550011', email: 'ahmed.raza@example.pk', segment: 'VIP' as const, city: 'Lahore', loyaltyPoints: 1250, creditLimit: 20000 },
  { name: 'Fatima Khan', phone: '0321-5550012', email: 'fatima.khan@example.pk', segment: 'Regular' as const, city: 'Lahore', loyaltyPoints: 640, creditLimit: 10000 },
  { name: 'Bilal Hussain', phone: '0321-5550013', email: 'bilal.hussain@example.pk', segment: 'New' as const, city: 'Karachi', loyaltyPoints: 80, creditLimit: 5000 },
  { name: 'Sara Malik', phone: '0321-5550014', email: 'sara.malik@example.pk', segment: 'Regular' as const, city: 'Lahore', loyaltyPoints: 420, creditLimit: 15000 },
  { name: 'Ali Nawaz', phone: '0321-5550015', email: 'ali.nawaz@example.pk', segment: 'At Risk' as const, city: 'Islamabad', loyaltyPoints: 150, creditLimit: 15000 },
  { name: 'Hira Shahid', phone: '0321-5550016', email: 'hira.shahid@example.pk', segment: 'Corporate' as const, city: 'Lahore', loyaltyPoints: 2100, creditLimit: 50000 },
];

function seedOrders() {
  const daysAgoList = [0, 0, 0, 0, 1, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 2, 5, 9];
  const dummy: PosOrder[] = daysAgoList.map((daysAgo, i) => {
    const created = dayDate(daysAgo, 11 + (i % 9), (i * 7) % 60).getTime();
    const picks = [MENU[i % 12], MENU[(i + 4) % 12], MENU[(i + 8) % 12]];
    const items = picks.map((p, j) => {
      const quantity = j === 0 ? 1 + (i % 2) : 1;
      return { id: `dummy-${9501 + i}-${j}`, name: p.name, category: p.category, price: p.price, quantity, total: p.price * quantity };
    });
    const subtotal = items.reduce((s, it) => s + it.total, 0);
    const discountAmt = i % 6 === 5 ? Math.round(subtotal * 0.1) : 0;
    const orderType = (['dine-in', 'takeaway', 'delivery'] as const)[i % 3];
    const deliveryFee = orderType === 'delivery' ? 150 : 0;
    const total = subtotal - discountAmt + deliveryFee;
    const status = i === 1 ? 'UNPAID' : i === 7 ? 'PARTIAL' : i === 15 ? 'CANCELLED' : i === 19 ? 'REFUNDED' : 'PAID';
    const method = (['cash', 'card', 'online', 'split'] as const)[i % 4];
    const creditSale = i === 10 || i === 16;
    const tenders = { cash: 0, card: 0, online: 0, credit: 0, change: 0 };
    if (status === 'PAID' && !creditSale) {
      if (method === 'cash') tenders.cash = total;
      else if (method === 'card') tenders.card = total;
      else if (method === 'online') tenders.online = total;
      else { tenders.cash = Math.ceil(total / 2); tenders.card = total - tenders.cash; }
    } else if (status === 'PARTIAL') {
      tenders.cash = Math.floor(total / 2);
    } else if (creditSale) {
      tenders.credit = total;
    }
    const cust = CUSTOMERS[i % CUSTOMERS.length];
    return {
      id: `dummy-order-${9501 + i}`,
      businessDate: isoDay(daysAgo),
      customerName: i % 3 === 0 ? cust.name : undefined,
      customerPhone: i % 3 === 0 ? cust.phone : undefined,
      tableNumber: orderType === 'dine-in' ? `Table ${1 + (i % 6)}` : undefined,
      waiterName: orderType === 'dine-in' ? 'Waiter User' : undefined,
      riderName: orderType === 'delivery' ? 'Usman Tariq' : undefined,
      deliveryFee: deliveryFee || undefined,
      items,
      total,
      subtotal,
      discount: discountAmt ? { type: 'percentage' as const, value: 10, amount: discountAmt } : undefined,
      ...tenders,
      timestamp: new Date(created).toLocaleString(),
      createdAt: created,
      orderNumber: 9501 + i,
      tokenNumber: (i % 20) + 1,
      orderType,
      paymentMethod: method,
      status,
      ...(status === 'CANCELLED' ? { cancelledAt: created + 5 * 60_000 } : {}),
      ...(status === 'REFUNDED' ? { refundAmount: total, refundStatus: 'FULL' as const, refundedAt: created + DAY } : {}),
      ...(status === 'PAID' && creditSale ? { credit: total } : {}),
    } as PosOrder;
  });
  const held = dummy.filter((o) => o.status === 'UNPAID' || o.status === 'PARTIAL').slice(0, 2);
  setOrders((prev) => {
    const have = new Set(prev.map((o) => o.orderNumber));
    return [...dummy.filter((d) => !have.has(d.orderNumber)), ...prev];
  });
  if (held.length) {
    setHeldOrders((prev) => {
      const have = new Set(prev.map((o) => o.id));
      const extra = held
        .filter((o) => !have.has(`dummy-held-${o.orderNumber}`))
        .map((o) => ({
          ...o,
          id: `dummy-held-${o.orderNumber}`,
          invoiceLabel: `BP-${String(o.orderNumber).padStart(5, '0')}`,
          type: o.orderType === 'dine-in' ? 'Dine-in' : o.orderType === 'takeaway' ? 'Takeaway' : 'Delivery',
          orderItems: o.items,
          discountAmount: o.discount?.amount ?? 0,
          time: new Date(o.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          heldAt: Date.now() - 30 * 60_000,
          heldBy: 'Cashier User',
        }));
      return [...(extra as unknown as typeof prev), ...prev];
    });
  }
  return dummy;
}

function seedInventory() {
  const suppliers = [
    { name: 'Metro Wholesale Foods', contactPerson: 'Rashid Mehmood', email: 'orders@metro-wholesale.pk', phone: '0321-5550101', address: 'Shah Alam Market, Lahore', rating: 4.6, paymentTerms: 'Net 14', leadTime: 2, categories: ['Meat', 'Dry Goods'], active: true, creditLimit: 500000 },
    { name: 'Fresh Farms Pakistan', contactPerson: 'Nadia Aslam', email: 'sales@freshfarms.pk', phone: '0321-5550102', address: 'Model Town, Lahore', rating: 4.8, paymentTerms: 'Cash on delivery', leadTime: 1, categories: ['Produce', 'Dairy'], active: true, creditLimit: 200000 },
    { name: 'Al-Noor Traders', contactPerson: 'Imran Sheikh', email: 'info@alnoor.pk', phone: '0321-5550103', address: 'Urdu Bazaar, Lahore', rating: 4.2, paymentTerms: 'Net 7', leadTime: 3, categories: ['Dry Goods', 'Spices'], active: true, creditLimit: 300000 },
    { name: 'City Cold Storage', contactPerson: 'Sana Tariq', email: 'cold@citycold.pk', phone: '0321-5550104', address: 'Port Qasim, Karachi', rating: 4.4, paymentTerms: 'Prepaid', leadTime: 4, categories: ['Beverages', 'Dairy'], active: true, creditLimit: 0 },
  ].map((s) => saveSupplier(s));

  const itemDefs = [
    { name: 'Chicken Breast', sku: 'DUM-001', category: 'Meat', unit: 'kg', itemType: 'Ingredient', unitCost: 850, sellPrice: null, preferredSupplierId: suppliers[0].id, openingStock: 45, reorderPoint: 10, visibleInPos: false },
    { name: 'Beef Mince', sku: 'DUM-002', category: 'Meat', unit: 'kg', itemType: 'Ingredient', unitCost: 1100, sellPrice: null, preferredSupplierId: suppliers[0].id, openingStock: 30, reorderPoint: 8, visibleInPos: false },
    { name: 'Cheese Slices', sku: 'DUM-003', category: 'Dairy', unit: 'pcs', itemType: 'Ingredient', unitCost: 45, sellPrice: null, preferredSupplierId: suppliers[1].id, openingStock: 800, reorderPoint: 100, visibleInPos: false },
    { name: 'Flour', sku: 'DUM-004', category: 'Dry Goods', unit: 'kg', itemType: 'Ingredient', unitCost: 120, sellPrice: null, preferredSupplierId: suppliers[2].id, openingStock: 400, reorderPoint: 50, visibleInPos: false },
    { name: 'Cooking Oil', sku: 'DUM-005', category: 'Dry Goods', unit: 'L', itemType: 'Ingredient', unitCost: 420, sellPrice: null, preferredSupplierId: suppliers[2].id, openingStock: 60, reorderPoint: 20, visibleInPos: false },
    { name: 'Burger Buns', sku: 'DUM-006', category: 'Dry Goods', unit: 'pcs', itemType: 'Ingredient', unitCost: 60, sellPrice: null, preferredSupplierId: suppliers[2].id, openingStock: 500, reorderPoint: 100, visibleInPos: false },
    { name: 'Cold Drink Cans', sku: 'DUM-007', category: 'Beverages', unit: 'pcs', itemType: 'Purchasable', unitCost: 85, sellPrice: 120, preferredSupplierId: suppliers[3].id, openingStock: 240, reorderPoint: 48, visibleInPos: true },
    { name: 'Mineral Water', sku: 'DUM-008', category: 'Beverages', unit: 'pcs', itemType: 'Purchasable', unitCost: 60, sellPrice: 100, preferredSupplierId: suppliers[3].id, openingStock: 300, reorderPoint: 72, visibleInPos: true },
    { name: 'Frozen Fries', sku: 'DUM-009', category: 'Dry Goods', unit: 'kg', itemType: 'Ingredient', unitCost: 380, sellPrice: null, preferredSupplierId: suppliers[1].id, openingStock: 120, reorderPoint: 25, visibleInPos: false },
    { name: 'Basmati Rice', sku: 'DUM-010', category: 'Dry Goods', unit: 'kg', itemType: 'Ingredient', unitCost: 220, sellPrice: null, preferredSupplierId: suppliers[1].id, openingStock: 300, reorderPoint: 40, visibleInPos: false },
  ] as const;
  const items = itemDefs.map((d) => saveItem({ ...d, category: d.category as never, unit: d.unit as never, itemType: d.itemType as never }));

  const po = createPurchaseOrder({
    supplierId: suppliers[0].id,
    items: [
      { itemId: items[0].id, itemName: items[0].name, qtyOrdered: 50, unitCost: 850 },
      { itemId: items[1].id, itemName: items[1].name, qtyOrdered: 30, unitCost: 1100 },
    ],
    expectedDelivery: isoDay(-1),
    notes: 'Dummy purchase order',
    status: 'Sent',
    kind: 'restock',
  });
  receiveGoods({
    poId: po.id,
    supplierId: suppliers[0].id,
    dateReceived: isoDay(1),
    receivedBy: 'Cashier User',
    notes: 'Dummy receipt',
    items: [
      { itemId: items[0].id, itemName: items[0].name, qtyReceived: 50, unitCost: 850, condition: 'Good' },
      { itemId: items[1].id, itemName: items[1].name, qtyReceived: 30, unitCost: 1100, condition: 'Good' },
    ],
  } as never);
  createPurchaseOrder({
    supplierId: suppliers[2].id,
    items: [{ itemId: items[3].id, itemName: items[3].name, qtyOrdered: 100, unitCost: 120 }],
    expectedDelivery: isoDay(-3),
    notes: 'Dummy draft order',
    status: 'Draft',
    kind: 'new',
  });
  logWastage({ itemId: items[0].id, qtyWasted: 2, reason: 'Expired', reportedBy: 'Cashier User', notes: 'Dummy wastage' } as never);
  logWastage({ itemId: items[2].id, qtyWasted: 10, reason: 'Damaged', reportedBy: 'Cashier User', notes: 'Dummy wastage' } as never);
  createRestockRequest({ itemId: items[1].id, qtyRequested: 25, reason: 'Low Stock', supplierId: suppliers[0].id, notes: 'Dummy restock', createdBy: 'Cashier User', sourceKey: 'dummy-restock-1' });
}

function seedFinance() {
  const expenses = [
    { daysAgo: 1, category: 'Utilities', description: 'Electricity bill', amount: 48500, paymentMethod: 'Bank Transfer', vendor: 'LESCO' },
    { daysAgo: 3, category: 'Rent', description: 'Shop rent instalment', amount: 150000, paymentMethod: 'Bank Transfer', vendor: 'Property Owner' },
    { daysAgo: 5, category: 'Supplies', description: 'Packaging boxes and bags', amount: 12750, paymentMethod: 'Cash', vendor: 'Al-Noor Traders' },
    { daysAgo: 7, category: 'Marketing', description: 'Social media promotion', amount: 25000, paymentMethod: 'Card', vendor: 'Meta Ads' },
    { daysAgo: 9, category: 'Fuel', description: 'Delivery bike fuel', amount: 6800, paymentMethod: 'Cash', vendor: 'PSO Pump' },
    { daysAgo: 11, category: 'Maintenance', description: 'Freezer service', amount: 15000, paymentMethod: 'Bank Transfer', vendor: 'CoolCare Services' },
    { daysAgo: 2, category: 'Supplies', description: 'Cleaning materials', amount: 4200, paymentMethod: 'Cash', vendor: 'City Mart' },
    { daysAgo: 6, category: 'Staff Welfare', description: 'Staff meals', amount: 9600, paymentMethod: 'Cash', vendor: 'Internal' },
  ] as const;
  for (const e of expenses) {
    saveExpense({
      date: isoDay(e.daysAgo),
      category: e.category as never,
      description: e.description,
      amount: e.amount,
      paymentMethod: e.paymentMethod as never,
      approvedBy: 'Manager User',
      vendor: e.vendor,
      status: 'Paid',
    } as never);
  }
  savePettyMovement({ date: isoDay(13), kind: 'Opening', amount: 5000, description: 'Dummy opening float', user: 'Cashier User' });
  savePettyMovement({ date: isoDay(6), kind: 'Top-up', amount: 3000, description: 'Dummy top-up', user: 'Cashier User' });
  savePettyMovement({ date: isoDay(2), kind: 'Payout', amount: 850, description: 'Cleaning supplies', category: 'Supplies', vendor: 'City Mart', user: 'Cashier User' });
  saveSettlement({ from: isoDay(14), to: isoDay(8), bank: 'Meezan Bank', reference: 'DUM-SET-001', credited: 186400, mdrPct: 2.8, note: 'Dummy settlement', user: 'Manager User' });
  saveSettlement({ from: isoDay(7), to: isoDay(1), bank: 'Meezan Bank', reference: 'DUM-SET-002', credited: 214900, mdrPct: 2.8, note: 'Dummy settlement', user: 'Manager User' });
}

function seedCrm() {
  const created = CUSTOMERS.map((c) => upsertCustomer({ name: c.name, phone: c.phone, email: c.email, segment: c.segment, city: c.city, loyaltyPoints: c.loyaltyPoints, creditLimit: c.creditLimit }));
  const sara = created[3];
  const ali = created[4];
  if (sara) addCreditTransaction({ customerId: sara.id, type: 'Credit Added', amount: 3500, description: 'Dummy credit sale', staffName: 'Cashier User' });
  if (ali) addCreditTransaction({ customerId: ali.id, type: 'Payment Received', amount: 2000, description: 'Dummy payment received', staffName: 'Cashier User' });
  setFeedbackList((prev) => {
    const have = new Set(prev.map((f) => f.id));
    const extra = [
      { id: 9101, customerId: created[0].id, customerName: created[0].name, orderId: null, date: isoDay(1), rating: 5, category: 'Food Quality' as const, comment: 'Dummy feedback: excellent biryani.', sentiment: 'Positive' as const, isPublic: true, response: null, respondedBy: null, respondedAt: null, helpful: 3 },
      { id: 9102, customerId: created[1].id, customerName: created[1].name, orderId: null, date: isoDay(3), rating: 3, category: 'Service' as const, comment: 'Dummy feedback: queue was slow today.', sentiment: 'Neutral' as const, isPublic: false, response: null, respondedBy: null, respondedAt: null, helpful: 0 },
      { id: 9103, customerId: created[3].id, customerName: created[3].name, orderId: null, date: isoDay(5), rating: 2, category: 'Delivery' as const, comment: 'Dummy feedback: delivery arrived late.', sentiment: 'Negative' as const, isPublic: true, response: 'Sorry for the delay — team notified.', respondedBy: 'Manager User', respondedAt: isoDay(4), helpful: 1 },
    ].filter((f) => !have.has(f.id));
    return [...extra, ...prev];
  });
  setComplaintsList((prev) => {
    const have = new Set(prev.map((c) => c.id));
    const extra = [
      { id: 9201, customerId: created[4].id, customerName: created[4].name, orderId: null, date: isoDay(2), category: 'Delivery' as const, priority: 'High' as const, status: 'Open' as const, subject: 'Dummy complaint: late delivery', description: 'Dummy complaint raised by the demo seed.', assignedTo: 'Manager User', resolution: null, resolvedAt: null, compensation: 0, followUpDate: null },
      { id: 9202, customerId: created[1].id, customerName: created[1].name, orderId: null, date: isoDay(6), category: 'Food Quality' as const, priority: 'Medium' as const, status: 'Resolved' as const, subject: 'Dummy complaint: cold naan', description: 'Dummy complaint raised by the demo seed.', assignedTo: 'Manager User', resolution: 'Replacement sent and apology given.', resolvedAt: isoDay(5), compensation: 500, followUpDate: null },
    ].filter((c) => !have.has(c.id));
    return [...extra, ...prev];
  });
  return created;
}

function seedFoH() {
  addReservation({ guestName: CUSTOMERS[0].name, phone: CUSTOMERS[0].phone, date: isoDay(0), startTime: '19:00', endTime: '20:30', partySize: 4, tableNumber: 'Table 1', note: 'Dummy reservation' });
  addReservation({ guestName: CUSTOMERS[1].name, phone: CUSTOMERS[1].phone, date: isoDay(-1), startTime: '13:00', endTime: '14:00', partySize: 2, tableNumber: 'Table 2', note: 'Dummy reservation' });
  const done = addReservation({ guestName: CUSTOMERS[5].name, phone: CUSTOMERS[5].phone, date: isoDay(1), startTime: '20:00', endTime: '21:30', partySize: 6, tableNumber: 'Table 3', note: 'Dummy reservation' });
  if (done.ok) setReservationStatus(done.reservation.id, 'Completed');
  const seated = addReservation({ guestName: CUSTOMERS[3].name, phone: CUSTOMERS[3].phone, date: isoDay(0), startTime: '12:30', endTime: '13:30', partySize: 3, tableNumber: 'Table 4', note: 'Dummy reservation' });
  if (seated.ok) setReservationStatus(seated.reservation.id, 'Seated');

  addToWaitlist({ name: 'Usman Tariq', phone: '0321-5550021', partySize: 3, note: 'Dummy waitlist entry' });
  addToWaitlist({ name: 'Nadia Aslam', phone: '0321-5550022', partySize: 5, note: 'Dummy waitlist entry' });
  addToWaitlist({ name: 'Kamran Sheikh', phone: '0321-5550023', partySize: 2, note: 'Dummy waitlist entry' });

  const pkg = addPackage({ label: 'Dummy Buffet Package', perHead: 1800, note: 'Dummy catering package' }) as unknown as { id?: string; package?: { id?: string } };
  addCateringOrder({
    customerName: 'Dummy Corporate Lunch',
    phone: '0321-5550030',
    eventDate: isoDay(-14),
    eventTime: '13:00',
    venue: 'Office',
    headcount: 40,
    packageId: pkg?.id ?? pkg?.package?.id ?? null,
    quotedTotal: 72000,
    depositPaid: 20000,
    note: 'Dummy catering order',
  } as never);
}

function seedStaff() {
  const mk = (staffId: string, daysAgo: number, status: string, clockIn: string | null, clockOut: string | null, hours: number, late = 0) => ({
    id: `dummy-att-${staffId}-${daysAgo}`,
    staffId,
    date: isoDay(daysAgo),
    clockIn,
    clockOut,
    totalHours: hours,
    status: status as never,
    windowId: 'sw-morning',
    plannedStart: '08:00',
    plannedEnd: '16:00',
    lateMinutes: late,
    markedBy: 's-admin',
    markedAt: Date.now() - daysAgo * DAY,
  });
  const records = [
    mk('s-cashier', 0, 'on-time', '08:02', '16:05', 8),
    mk('s-cashier', 1, 'late', '08:24', '16:10', 7.75, 24),
    mk('s-cashier', 2, 'present', '08:00', '16:00', 8),
    mk('s-manager', 0, 'present', '08:00', '16:00', 8),
    mk('s-manager', 1, 'present', '07:58', '16:02', 8),
    mk('s-waiter', 0, 'on-time', '08:05', '16:00', 7.9),
    mk('s-waiter', 1, 'half-day', '08:00', '12:00', 4),
    mk('s-waiter', 2, 'leave', null, null, 0),
  ];
  setAttendance((prev) => {
    const have = new Set(prev.map((r) => r.id));
    return [...prev, ...(records.filter((r) => !have.has(r.id)) as typeof prev)];
  });
  setLeave((prev) => {
    const have = new Set(prev.map((r) => r.id));
    const extra = [
      { id: 'dummy-leave-1', staffId: 's-waiter', type: 'annual' as const, from: isoDay(3), to: isoDay(2), reason: 'Dummy annual leave', status: 'approved' as const, paid: true },
      { id: 'dummy-leave-2', staffId: 's-cashier', type: 'sick' as const, from: isoDay(0), to: isoDay(0), reason: 'Dummy sick leave', status: 'pending' as const, paid: true },
    ].filter((r) => !have.has(r.id));
    return [...prev, ...extra];
  });

  addContract({
    staffId: 's-cashier', ref: 'DUM-CTR-001', kind: 'full-time', startDate: isoDay(90), endDate: null,
    probationMonths: 3, noticePeriodDays: 30, signedOn: isoDay(90), notes: 'Dummy contract',
  } as never);
  const review = createReview(
    { staffId: 's-cashier', reviewerId: 's-manager', periodLabel: 'Dummy period', periodEnd: isoDay(0), rating: 4, strengths: 'Dummy review: reliable till work.', improvements: 'Dummy review: speed at peak hours.', goals: 'Dummy goal: close shifts on time.' },
    [{ id: 's-cashier', role: 'cashier' }, { id: 's-manager', role: 'manager' }] as never,
  );
  void review;
  addCert({
    staffId: 's-cashier', name: 'Dummy Food Handler Certificate', issuer: 'Punjab Food Authority', referenceNo: 'DUM-CERT-001',
    issuedOn: isoDay(120), expiresOn: isoDay(-240), status: 'active',
  } as never);
  const claim = fileClaim({ staffId: 's-waiter', amount: 2500, description: 'Dummy fuel claim', category: 'Fuel', incurredDate: isoDay(2), receiptName: 'dummy-receipt.txt' } as never) as unknown as { id?: string; claim?: { id?: string } };
  const claimId = claim?.id ?? claim?.claim?.id;
  if (claimId) approveClaim(claimId, 's-manager');
  try { startOnboarding({ staffId: 's-cashier', templateId: 'tpl-till' }); } catch { /* template may not exist on this device */ }
}

function seedComplianceAndAdmin(customers: ReturnType<typeof upsertCustomer>[]) {
  try {
    const points = getHaccp().points;
    if (points.length) {
      logReading({ pointId: points[0].id, tempC: 4.2, byStaffId: 's-cashier', loggedAt: Date.now() - 2 * 3_600_000, note: 'Dummy reading' });
      if (points[1]) logReading({ pointId: points[1].id, tempC: 72, byStaffId: 's-cashier', loggedAt: Date.now() - 3_600_000, note: 'Dummy reading' });
    }
  } catch { /* points shape varies — readings are best-effort */ }

  addAsset({ name: 'Dummy Chest Freezer', category: 'refrigeration', location: 'Kitchen', serial: 'DUM-EQ-001', vendor: 'City Cold Storage', installedOn: isoDay(200), serviceIntervalDays: 90, lastServicedOn: isoDay(20), calibrationRequired: false, notes: 'Dummy asset' });
  addAsset({ name: 'Dummy Deck Oven', category: 'cooking', location: 'Kitchen', serial: 'DUM-EQ-002', vendor: 'Metro Wholesale Foods', installedOn: isoDay(300), serviceIntervalDays: 120, lastServicedOn: isoDay(45), calibrationRequired: true, notes: 'Dummy asset' });

  addDoc({ name: 'Dummy Food Licence', kind: 'food-license', authority: 'Punjab Food Authority', referenceNo: 'DUM-LIC-001', holder: 'Brothers Food', issuedOn: isoDay(200), expiresOn: isoDay(-160), renewalCost: 25000, renewalLeadDays: 30, status: 'active', notes: 'Dummy licence' } as never);
  addDoc({ name: 'Dummy Halal Certificate', kind: 'halal-certification', authority: 'Halal Certification Body', referenceNo: 'DUM-LIC-002', holder: 'Brothers Food', issuedOn: isoDay(150), expiresOn: isoDay(-210), renewalCost: 40000, renewalLeadDays: 45, status: 'active', notes: 'Dummy certificate' } as never);

  setBase({ name: 'Main Kitchen', lat: 31.5204, lng: 74.3587 });
  addZone({ name: 'Gulberg Zone', fee: 150, keywords: ['gulberg', 'liberty'], radiusKm: 4 });
  addZone({ name: 'DHA Zone', fee: 250, keywords: ['dha', 'phase'], radiusKm: 8 });

  if (customers[0]) issueGiftCard({ phone: customers[0].phone, name: customers[0].name, amount: 5000, note: 'Dummy gift card', staffName: 'Cashier User' });
  if (customers[1]) issueGiftCard({ phone: customers[1].phone, name: customers[1].name, amount: 3000, note: 'Dummy gift card', staffName: 'Cashier User' });

  const coupon = createCoupon({ code: 'DUMMY10', label: 'Dummy Ten Percent', type: 'percentage', percent: 10, startDate: isoDay(2), endDate: isoDay(-28), note: 'Dummy coupon' } as never, 'Cashier User') as unknown as { ok: boolean; coupon?: { id: string } };
  if (coupon.ok && coupon.coupon?.id) setCouponLive(coupon.coupon.id, true, 'Cashier User');

  const segments = getSegments();
  if (segments.length) {
    createCampaign({ name: 'Dummy Weekend Promo', brief: 'Dummy campaign', segmentId: segments[0].id, dealId: null, startISO: isoDay(1), endISO: isoDay(-6) });
  }

  createOutlet({ name: 'Dummy Express Outlet', address: '12 Main Boulevard, Gulberg, Lahore', phone: '0321-5550199', openedOn: isoDay(60), notes: 'Dummy outlet' }, 'Admin User');
}

/** Repair orders written by the first dummy-seed build, which omitted the
 *  `total` field — readers doing total.toFixed() / arithmetic on it produced
 *  NaN and crashes. Recompute from subtotal − discount + delivery fee. */
function repairOrderTotals(): void {
  setOrders((prev) => {
    if (prev.every((o) => typeof o.total === 'number')) return prev;
    return prev.map((o) =>
      typeof o.total === 'number'
        ? o
        : {
            ...o,
            total: Math.max(0, (o.subtotal ?? 0) - (o.discount?.amount ?? 0) + (o.deliveryFee ?? 0)),
          },
    );
  });
}

/** Repair held records written by the first dummy-seed build, which stored
 *  them in PosOrder shape (items) instead of PosHeldOrder shape (orderItems).
 *  Runs every boot until every held record carries orderItems. */
function repairHeldOrders(): void {
  setHeldOrders((prev) => {
    if (prev.every((h) => Array.isArray(h.orderItems))) return prev;
    return prev.map((h) =>
      Array.isArray(h.orderItems)
        ? h
        : { ...h, orderItems: ((h as { items?: unknown[] }).items ?? []) as never, type: h.type ?? (h.orderType === 'dine-in' ? 'Dine-in' : h.orderType === 'delivery' ? 'Delivery' : 'Takeaway'), discountAmount: h.discountAmount ?? 0, time: h.time ?? '' },
    );
  });
}

/** Seed dummy records into every core store, once per device. Each section is
 *  isolated — one store rejecting its input never blocks the rest. */
export function seedAllDummyData(): void {
  // Dev/demo only — same pattern as DemoPurgeGate in internal-bootstrap.tsx.
  if (process.env.NODE_ENV === 'production') return;
  if (typeof window === 'undefined') return;
  try { repairHeldOrders(); } catch { /* repair is best-effort; readers are guarded too */ }
  try { repairOrderTotals(); } catch { /* same */ }
  try {
    if (window.localStorage.getItem(MARKER) === '1') return;
  } catch {
    return;
  }
  const run = (label: string, fn: () => void) => {
    try { fn(); } catch { /* section stays empty; the rest still seed */ void label; }
  };
  run('orders', seedOrders);
  run('inventory', seedInventory);
  run('finance', seedFinance);
  let customers: ReturnType<typeof upsertCustomer>[] = [];
  run('crm', () => { customers = seedCrm(); });
  run('foh', seedFoH);
  run('staff', seedStaff);
  run('compliance-admin', () => seedComplianceAndAdmin(customers));
  try {
    window.localStorage.setItem(MARKER, '1');
  } catch {
    /* private mode — reseeds next boot, dedupes by id/order number */
  }
}
