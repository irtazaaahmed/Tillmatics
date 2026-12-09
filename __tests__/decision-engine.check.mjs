// Runnable verification suite for the shared Decision Intelligence Engine
// and core data-accuracy fixes (including 'L' unit divisor = 1000).
//   node --experimental-strip-types __tests__/decision-engine.check.mjs

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { recipeUnitDivisor } = await import('../lib/inventory-store.ts');
const {
  computeSmartBuying,
  computeTomorrowPrep,
  computeStockRiskSignals,
  computeSupplierIntelligence,
  computeWasteVariance,
  computeMenuIntelligence,
  computeDiscountImpact,
  computeKitchenIntelligence,
  computeCustomerIntelligence,
  computeMarketingIntelligence,
  computeStaffingSuggestions,
  computeDeliveryIntelligence,
  computeFinanceIntelligence,
  computeBranchTransferOpportunities,
  computePrioritizedDecisionTasks,
  computeOverviewIntelligence,
} = await import('../lib/decision-engine.ts');

const TODAY = new Date('2026-11-30T12:00:00Z');
const NOW = TODAY.getTime();
const dayAt = (hour, daysAgo = 0) => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 15, 0, 0);
  return d.getTime();
};

/* -------------------------------------------------------------------------- */
/* 0. Data-accuracy fix: recipeUnitDivisor handles 'L' as 1000 (ml -> L)      */
/* -------------------------------------------------------------------------- */
assert.equal(recipeUnitDivisor('kg'), 1000, 'kg converts from g by 1000');
assert.equal(recipeUnitDivisor('ltr'), 1000, 'ltr converts from ml by 1000');
assert.equal(recipeUnitDivisor('L'), 1000, 'L converts from ml by 1000');
assert.equal(recipeUnitDivisor('pcs'), 1, 'pcs divisor is 1');

/* -------------------------------------------------------------------------- */
/* Shared minimal fixtures                                                    */
/* -------------------------------------------------------------------------- */
const items = [
  {
    id: 1, sku: 'ING-CHICK', name: 'Chicken Breast', category: 'Meat & Poultry',
    itemType: 'Ingredient', unit: 'kg', currentStock: 2, available: 2, reserved: 0,
    reorderPoint: 10, parLevel: 30, unitCost: 900, preferredSupplierId: 1,
    location: 'Main Kitchen', status: 'Low Stock',
  },
  {
    id: 2, sku: 'ING-OIL', name: 'Cooking Oil', category: 'Oils & Condiments',
    itemType: 'Ingredient', unit: 'L', currentStock: 0, available: 0, reserved: 0,
    reorderPoint: 8, parLevel: 20, unitCost: 550, preferredSupplierId: 1,
    location: 'Main Kitchen', status: 'Out of Stock',
  },
  {
    id: 3, sku: 'ING-CHEESE', name: 'Mozzarella', category: 'Dairy',
    itemType: 'Ingredient', unit: 'kg', currentStock: 28, available: 28, reserved: 0,
    reorderPoint: 8, parLevel: 30, unitCost: 1400, preferredSupplierId: 2,
    location: 'Cold Store', status: 'In Stock',
  },
  {
    id: 4, sku: 'PRP-DOUGH', name: 'Pizza Dough', category: 'Dry Goods',
    itemType: 'Ingredient', unit: 'kg', currentStock: 4, available: 4, reserved: 0,
    reorderPoint: 6, parLevel: 14, unitCost: 220, preferredSupplierId: 1,
    location: 'Main Kitchen', status: 'Low Stock',
  },
];

const batches = [
  { id: 10, batchNo: 'B-CHICK', itemId: 1, qtyRemaining: 2, unitCost: 950, receivedDate: '2026-11-28', expiryDate: '2026-12-03' },
  { id: 11, batchNo: 'B-CHEESE', itemId: 3, qtyRemaining: 28, unitCost: 1400, receivedDate: '2026-11-25', expiryDate: '2026-12-04' },
];

const suppliers = [
  { id: 1, name: 'Fresh Farms', leadTime: 2, outstanding: 25000, active: true },
  { id: 2, name: 'Dairy Gold', leadTime: 3, outstanding: 10000, active: true },
];

const recipes = [
  {
    id: 1, name: 'Chicken Tikka Pizza', linkedProduct: 'Chicken Tikka Pizza', variant: '',
    sellingPrice: 1500, active: true,
    lines: [
      { itemId: 1, qty: 200 }, // 0.2 kg chicken
      { itemId: 2, qty: 50 },  // 0.05 L oil (tests 'L' divisor = 1000!)
      { itemId: 3, qty: 150 }, // 0.15 kg cheese
    ],
  },
  {
    id: 2, name: 'Zinger Burger', linkedProduct: 'Zinger Burger', variant: '',
    sellingPrice: 650, active: true,
    lines: [
      { itemId: 1, qty: 150 },
      { itemId: 2, qty: 30 },
    ],
  },
];

const productionRecipes = [
  {
    id: 1, name: 'Pizza Dough Batch', outputItemId: 4, outputQty: 5, active: true,
    lines: [{ itemId: 2, qty: 200 }], // needs 0.2 L oil per 5kg dough -> oil is 0 -> shortage!
  },
];

const transactions = [
  { id: 1, itemId: 1, type: 'RECIPE_CONSUMPTION', quantity: -14, totalCost: 12600, timestamp: new Date(NOW - 2 * 86400000).toISOString() },
  { id: 2, itemId: 2, type: 'RECIPE_CONSUMPTION', quantity: -7, totalCost: 3850, timestamp: new Date(NOW - 2 * 86400000).toISOString() },
  { id: 3, itemId: 3, type: 'RECIPE_CONSUMPTION', quantity: -14, totalCost: 19600, timestamp: new Date(NOW - 2 * 86400000).toISOString() },
  { id: 4, itemId: 1, type: 'STOCK_ADJUSTMENT_OUT', quantity: -2, totalCost: 1800, timestamp: new Date(NOW - 1 * 86400000).toISOString() },
];

const orders = [
  {
    id: 'o1', orderNumber: 101, orderType: 'dine-in', status: 'PAID', kitchenStatus: 'served',
    createdAt: dayAt(12, 1), completedAt: dayAt(12, 1) + 15 * 60000,
    total: 2150, cash: 2150, card: 0, online: 0, discountId: 'd1', discount: { amount: 150 },
    items: [
      { productName: 'Chicken Tikka Pizza', name: 'Chicken Tikka Pizza', quantity: 1, price: 1500, total: 1500 },
      { productName: 'Zinger Burger', name: 'Zinger Burger', quantity: 1, price: 650, total: 650 },
    ],
  },
  {
    id: 'o2', orderNumber: 102, orderType: 'delivery', status: 'PAID', kitchenStatus: 'served',
    createdAt: dayAt(19, 1), completedAt: dayAt(19, 1) + 25 * 60000,
    total: 2300, cash: 0, card: 2300, online: 0, deliveryFee: 150, deliveryAddress: 'House 12, DHA Phase 6',
    items: [
      { productName: 'Chicken Tikka Pizza', name: 'Chicken Tikka Pizza', quantity: 1, price: 1500, total: 1500 },
      { productName: 'Zinger Burger', name: 'Zinger Burger', quantity: 1, price: 650, total: 650 },
    ],
  },
  {
    id: 'o3', orderNumber: 103, orderType: 'takeaway', status: 'UNPAID', kitchenStatus: 'preparing',
    createdAt: NOW - 20 * 60000, kitchenStatusChangedAt: NOW - 18 * 60000,
    total: 1500, cash: 0, card: 0, online: 0,
    items: [{ productName: 'Chicken Tikka Pizza', name: 'Chicken Tikka Pizza', quantity: 2, price: 1500, total: 3000 }],
  },
  {
    id: 'o4', orderNumber: 104, orderType: 'delivery', status: 'CANCELLED', kitchenStatus: 'closed',
    createdAt: dayAt(20, 0), total: 1200, cash: 0, card: 0, online: 0, deliveryFee: 150,
    items: [{ productName: 'Zinger Burger', name: 'Zinger Burger', quantity: 2, price: 600, total: 1200 }],
  },
];

/* -------------------------------------------------------------------------- */
/* 1. Smart Buying                                                            */
/* -------------------------------------------------------------------------- */
const sb = computeSmartBuying({
  items, batches, suppliers, purchaseOrders: [], recipes, productionRecipes, transactions,
  budget: 15000, today: TODAY,
});
assert.ok(sb.recommendations.some((r) => r.itemId === 2 && r.priority === 'critical'), 'Out-of-stock oil is critical');
assert.ok(sb.recommendations.some((r) => r.itemId === 1), 'Low chicken recommended');
assert.ok(!sb.recommendations.some((r) => r.itemId === 4), 'Prepared PRP- item excluded from supplier buying');
assert.ok(sb.buyLessWarnings.some((w) => w.itemId === 3), 'Surplus + near-expiry mozzarella triggers buy-less warning');
assert.ok(sb.sharedNeeds.some((s) => s.itemId === 1 && s.recipeCount >= 2), 'Chicken detected as shared ingredient');
assert.ok(sb.budgetSelection.spent <= 15000, 'Budget optimizer never exceeds budget');

/* -------------------------------------------------------------------------- */
/* 2. Tomorrow Prep Plan                                                      */
/* -------------------------------------------------------------------------- */
const prep = computeTomorrowPrep({ productionRecipes, items, batches, orders });
assert.equal(prep.items.length, 1);
assert.equal(prep.items[0].totalTomorrowQty, 10, 'Par 14 - OnHand 4 = 10kg tomorrow prep');
assert.equal(prep.items[0].hasShortage, true, 'Missing Cooking Oil flags shortage');
assert.equal(
  Math.round((prep.items[0].byShift.morning + prep.items[0].byShift.evening + prep.items[0].byShift.night) * 10) / 10,
  10,
  'Shift quantities sum to total tomorrow prep',
);

/* -------------------------------------------------------------------------- */
/* 3. Stock & Batch Risk Signals                                              */
/* -------------------------------------------------------------------------- */
const risk = computeStockRiskSignals({ items, batches, transactions, today: TODAY });
assert.equal(risk.expiryAlerts.length, 2, 'Both batches expire within 14 days');
assert.ok(risk.surplusStock.some((s) => s.itemId === 3), 'Mozzarella at 93% par flagged as surplus');
assert.ok(risk.likelyRunouts.some((r) => r.itemId === 2), 'Oil flagged as likely runout');

/* -------------------------------------------------------------------------- */
/* 4. Supplier Intelligence                                                   */
/* -------------------------------------------------------------------------- */
const supIntel = computeSupplierIntelligence({
  suppliers,
  items,
  purchaseOrders: [
    { id: 1, supplierId: 1, status: 'Received', expectedDelivery: '2026-11-25', items: [{ itemId: 1, qtyOrdered: 10, qtyReceived: 8 }] },
  ],
  receipts: [
    { id: 1, poId: 1, supplierId: 1, dateReceived: '2026-11-27', items: [{ itemId: 1, unitCost: 800, condition: 'Damaged', qtyRejected: 2 }] },
  ],
});
const freshFarms = supIntel.find((s) => s.supplierId === 1);
assert.equal(freshFarms.fillRatePct, 80);
assert.equal(freshFarms.onTimePct, 0, 'Late delivery detected');
assert.equal(freshFarms.damagedLines, 1);
assert.ok(freshFarms.priceIncreases.some((p) => p.itemName === 'Chicken Breast' && p.pctChange > 10), 'Price hike detected');

/* -------------------------------------------------------------------------- */
/* 5. Waste Variance                                                          */
/* -------------------------------------------------------------------------- */
const waste = computeWasteVariance({
  items, recipes, orders, transactions,
  wastage: [{ id: 1, itemId: 1, qtyWasted: 1, costImpact: 900, comped: false }],
});
const chickenRow = waste.rows.find((r) => r.itemId === 1);
assert.ok(chickenRow && chickenRow.unexplainedQty > 0, 'Unexplained usage detected when actual > recipe + logged waste');
const oilRow = waste.rows.find((r) => r.itemId === 2);
// 2 pizzas * 0.05L + 2 burgers * 0.03L = 0.16L (NOT 160L!)
assert.ok(oilRow && oilRow.theoreticalRecipeQty < 1, 'L unit divisor scales ml to L accurately');

/* -------------------------------------------------------------------------- */
/* 6 & 7. Menu Intelligence & Discount Profit Preview                         */
/* -------------------------------------------------------------------------- */
const products = [
  { id: 'p1', name: 'Chicken Tikka Pizza', category: 'Pizza', price: 1500, cost: 350, status: 'Active' },
  { id: 'p2', name: 'Zinger Burger', category: 'Burgers', price: 650, cost: 160, status: 'Active' },
];
const menu = computeMenuIntelligence({ products, recipes, items, batches, orders });
assert.ok(menu.marginDrops.some((m) => m.name === 'Chicken Tikka Pizza'), 'Live FIFO cost increase flagged as margin drop');
assert.ok(menu.profitPerMinute.length === 2, 'Profit per kitchen minute computed for active items');
assert.ok(menu.comboSuggestions.some((c) => c.coOrders >= 2), 'Co-ordered pizza + burger suggested as combo');

const discOk = computeDiscountImpact({ name: 'Chicken Tikka Pizza', basePrice: 1500, fallbackCost: 350, discountPct: 10, recipes, items, batches });
assert.equal(discOk.costSource, 'recipe');
assert.equal(discOk.verdict, 'healthy');
const discLoss = computeDiscountImpact({ name: 'Chicken Tikka Pizza', basePrice: 1500, fallbackCost: 350, discountPct: 80, recipes, items, batches });
assert.equal(discLoss.verdict, 'loss', 'Deep discount below ingredient cost flagged as loss');

/* -------------------------------------------------------------------------- */
/* 8. Kitchen Intelligence                                                    */
/* -------------------------------------------------------------------------- */
const kitchen = computeKitchenIntelligence({ orders, activeStations: 2, now: NOW });
assert.equal(kitchen.activeTickets, 1);
assert.equal(kitchen.bottleneckStage, 'preparing', '18m wait flags preparing stage as bottleneck');
assert.equal(kitchen.missedSalesCount, 1);
assert.equal(kitchen.missedSalesValue, 1200);

/* -------------------------------------------------------------------------- */
/* 9. Customer Intelligence                                                   */
/* -------------------------------------------------------------------------- */
const cust = computeCustomerIntelligence({
  customers: [
    { id: 1, name: 'Ali', phone: '03001111111', totalOrders: 3, totalSpent: 6000, lastOrderDate: '2026-11-29' },
    { id: 2, name: 'Sara', phone: '03002222222', totalOrders: 1, totalSpent: 2500, lastOrderDate: '2026-11-28' },
  ],
  feedback: [{ id: 1, customerName: 'Sara', rating: 2, category: 'Food', comment: 'Cold fries', respondedAt: null }],
  complaints: [{ id: 1, customerName: 'Ali', status: 'Open', category: 'Delivery', subject: 'Late order', description: '' }],
  refunds: [{ id: 'r1', orderNumber: 104, status: 'completed', reason: 'complaint', amount: 1200 }],
});
assert.equal(cust.secondOrderRatePct, 50);
assert.equal(cust.awaitingSecondOrder.length, 1);
assert.equal(cust.openComplaints, 1);
assert.equal(cust.recoveryQueue.length, 3);

/* -------------------------------------------------------------------------- */
/* 10. Marketing Intelligence                                                 */
/* -------------------------------------------------------------------------- */
const mkt = computeMarketingIntelligence({
  orders,
  discounts: [{ id: 'd1', name: 'Lunch 10%', usedCount: 0, archived: false }],
});
assert.equal(mkt.slowHours.length, 4);
assert.equal(mkt.promoResults[0].uses, 1);
assert.equal(mkt.promoResults[0].netContribution, 2000);

/* -------------------------------------------------------------------------- */
/* 11. Staffing Suggestions                                                   */
/* -------------------------------------------------------------------------- */
const staffing = computeStaffingSuggestions({
  orders,
  staff: [{ id: 's1', status: 'active', shiftIds: ['sw-morning'] }],
  shifts: [],
  shiftDefinitions: [
    { id: 'sw-morning', name: 'Morning', startMin: 360, endMin: 900, kind: 'standard' },
    { id: 'sw-evening', name: 'Evening', startMin: 900, endMin: 1380, kind: 'standard' },
  ],
});
assert.equal(staffing.length, 2);
assert.equal(staffing[0].verdict, 'understaffed', '1 staff scheduled vs min 2 recommended');

/* -------------------------------------------------------------------------- */
/* 12. Delivery Intelligence                                                  */
/* -------------------------------------------------------------------------- */
const deliv = computeDeliveryIntelligence({
  orders,
  zones: [{ id: 'z1', name: 'DHA', active: true, keywords: ['dha', 'dha phase 6'], feePaisa: 15000 }],
});
assert.equal(deliv.totalDeliveries, 1);
assert.equal(deliv.onTimePct, 100);
assert.equal(deliv.zones[0].zoneName, 'DHA');

/* -------------------------------------------------------------------------- */
/* 13. Finance Intelligence                                                   */
/* -------------------------------------------------------------------------- */
const fin = computeFinanceIntelligence({
  orders,
  suppliers,
  payments: [{ id: 1, amount: 5000 }],
  expenses: [{ id: 1, date: '2026-11-29', amount: 12000, status: 'Paid' }],
  transactions,
});
assert.equal(fin.channels.length, 3);
assert.equal(fin.cashForecast.supplierPayables, 30000);

/* -------------------------------------------------------------------------- */
/* 14. Branch Transfers Before Buying                                         */
/* -------------------------------------------------------------------------- */
const transfers = computeBranchTransferOpportunities({
  items,
  locations: [{ id: 'l1', name: 'Main Kitchen' }, { id: 'l2', name: 'Cold Store' }],
  outlets: [{ id: 'out1', status: 'trading' }, { id: 'out2', status: 'trading' }],
});
assert.equal(transfers.activeBranches, 2);
assert.ok(transfers.rows.some((r) => r.itemId === 2 && r.fromLocation === 'Cold Store'), 'Out-of-stock item checks alternate location');

/* -------------------------------------------------------------------------- */
/* 15 & 16. Prioritized Actions & Overview Intelligence                       */
/* -------------------------------------------------------------------------- */
const tasks = computePrioritizedDecisionTasks({ smartBuying: sb, menuIntel: menu, wasteVariance: waste, customerIntel: cust });
assert.ok(tasks.some((t) => t.category === 'buy'));
assert.ok(tasks.some((t) => t.category === 'margin'));
assert.ok(tasks.some((t) => t.category === 'waste'));
assert.ok(tasks.some((t) => t.category === 'complaint'));

const overview = computeOverviewIntelligence({
  tasks, smartBuying: sb, cashForecast: fin.cashForecast,
  savings: [{ id: 'sv1', amount: 4500 }, { id: 'sv2', amount: 2500 }],
});
assert.equal(overview.verifiedSavingsTotal, 7000);
assert.equal(overview.verifiedSavingsCount, 2);

console.log('decision-engine: all 17-tab formulas and unit-divisor assertions passed');
