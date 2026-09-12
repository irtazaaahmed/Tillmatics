// Inventory module — underlying data model + seed data.
//
// This is the source-of-truth data layer described in the spec. No tab UIs are
// built on top of it yet; the review page renders this as raw structured state.
//
// Key rules encoded here:
//  - Stock on hand for an item = sum of `remaining` across its open batches.
//  - Deductions consume the oldest non-expired batch first (FIFO).
//  - Weighted-average cost per item is recomputed from the open batches (never
//    stored on the item).
//  - Recipe cost / food-cost% / margin are computed live from current ingredient
//    costs — never persisted.
//  - Sale log `cost` is frozen at sale time and must never change if ingredient
//    prices move later.

/* --------------------------------- Types ---------------------------------- */

export type TrackingType = "ingredient" | "direct";
export type ProductType = "recipe" | "direct";
export type Unit = "kg" | "g" | "ltr" | "ml" | "pcs" | "scoop" | "bottle";
export type PaymentMethodType = "cash" | "bank transfer" | "cheque" | "card";
export type POStatusType = "draft" | "sent" | "partially paid" | "paid";
export type WastageReasonType =
  | "spoilage"
  | "expired"
  | "damaged"
  | "overproduction"
  | "prep error";

export interface StockItem {
  id: string;
  name: string;
  category: string;
  trackingType: TrackingType;
  unit: Unit;
  quantityOnHand: number; // denormalized = sum of open batch remaining
  reorderLevel: number;
  costPerUnit: number; // weighted-average, recomputed on batch change
  supplierId: string;
  expiryDate: string | null;
  barcode?: string;
}

export interface Batch {
  id: string;
  stockItemId: string;
  quantityReceived: number;
  costPerUnit: number;
  expiryDate: string | null;
  receivedDate: string;
  source: string; // supplier id OR "internal production"
  remaining: number;
}

export interface Product {
  id: string;
  name: string;
  category: string;
  price: number;
  type: ProductType;
  linkedStockItemId?: string; // only for direct type
}

export interface RecipeIngredient {
  stockItemId: string;
  quantity: number; // in recipe unit
}

export interface Recipe {
  id: string;
  name: string; // defaults to "<Product> Recipe"
  linkedProduct: string; // product name it belongs to
  sellingPrice: number; // pre-filled from product, editable
  ingredients: RecipeIngredient[];
  isActive: boolean;
}

export interface Supplier {
  id: string;
  name: string;
  contact: string;
  phone: string;
}

export interface PurchaseOrder {
  id: string;
  supplierId: string;
  date: string;
  description: string;
  totalAmount: number;
  status: POStatusType;
}

export interface Payment {
  id: string;
  purchaseOrderId: string;
  supplierId: string;
  amount: number;
  date: string;
  method: PaymentMethodType;
  receiptId: string;
}

export interface WastageEntry {
  id: string;
  stockItemId: string;
  batchId: string;
  quantity: number;
  reason: WastageReasonType;
  date: string;
  note: string;
  costImpact: number;
}

export interface SaleLogEntry {
  id: string;
  productId: string;
  quantity: number;
  revenue: number;
  cost: number; // frozen at sale time — never recomputed
  margin: number;
  timestamp: string;
}

export interface InventoryModel {
  stockItems: StockItem[];
  batches: Batch[];
  products: Product[];
  recipes: Recipe[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  payments: Payment[];
  wastage: WastageEntry[];
  saleLog: SaleLogEntry[];
}

/* ------------------------------ Derivations ------------------------------- */

/** Stock on hand for an item = sum of remaining across its open batches. */
export function stockOnHand(itemId: string, batches: Batch[]): number {
  return +batches
    .filter((b) => b.stockItemId === itemId && b.remaining > 0)
    .reduce((sum, b) => sum + b.remaining, 0)
    .toFixed(3);
}

/** Weighted-average cost per unit from the item's open batches. */
export function weightedAvgCost(itemId: string, batches: Batch[]): number {
  const open = batches.filter((b) => b.stockItemId === itemId && b.remaining > 0);
  const totalQty = open.reduce((s, b) => s + b.remaining, 0);
  if (totalQty === 0) return 0;
  const totalCost = open.reduce((s, b) => s + b.remaining * b.costPerUnit, 0);
  return +(totalCost / totalQty).toFixed(2);
}

/** Open batches for an item ordered FIFO (oldest non-expired consumed first). */
export function fifoBatches(itemId: string, batches: Batch[], today = todayISO()): Batch[] {
  return batches
    .filter((b) => b.stockItemId === itemId && b.remaining > 0)
    .sort((a, b) => {
      const aExpired = a.expiryDate !== null && a.expiryDate < today;
      const bExpired = b.expiryDate !== null && b.expiryDate < today;
      if (aExpired !== bExpired) return aExpired ? 1 : -1; // expired last
      return a.receivedDate.localeCompare(b.receivedDate); // oldest first
    });
}

export interface RecipeCosting {
  totalCost: number;
  foodCostPct: number; // cost / selling price
  margin: number; // selling price - cost
}

/** Live recipe costing from current ingredient (weighted-avg) costs. */
export function costRecipe(recipe: Recipe, model: InventoryModel): RecipeCosting {
  const totalCost = recipe.ingredients.reduce((sum, line) => {
    const cost = weightedAvgCost(line.stockItemId, model.batches);
    return sum + cost * line.quantity;
  }, 0);
  const totalCostR = +totalCost.toFixed(2);
  const foodCostPct =
    recipe.sellingPrice > 0 ? +((totalCostR / recipe.sellingPrice) * 100).toFixed(1) : 0;
  const margin = +(recipe.sellingPrice - totalCostR).toFixed(2);
  return { totalCost: totalCostR, foodCostPct, margin };
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

/* -------------------------------- Seed data ------------------------------- */

export const seedModel: InventoryModel = {
  suppliers: [
    { id: "sup-1", name: "Fresh Valley Produce", contact: "Imran Sheikh", phone: "+92 300 1234567" },
    { id: "sup-2", name: "Dairy & Cold Co.", contact: "Sana Malik", phone: "+92 321 9876543" },
  ],

  stockItems: [
    // Ingredients (tracked in batches, used inside recipes)
    { id: "itm-1", name: "Milk", category: "Dairy", trackingType: "ingredient", unit: "ltr", quantityOnHand: 0, reorderLevel: 20, costPerUnit: 0, supplierId: "sup-2", expiryDate: null },
    { id: "itm-2", name: "Sugar", category: "Dry Goods", trackingType: "ingredient", unit: "kg", quantityOnHand: 0, reorderLevel: 10, costPerUnit: 0, supplierId: "sup-1", expiryDate: null },
    { id: "itm-3", name: "Cocoa Powder", category: "Dry Goods", trackingType: "ingredient", unit: "kg", quantityOnHand: 0, reorderLevel: 5, costPerUnit: 0, supplierId: "sup-1", expiryDate: null },
    { id: "itm-4", name: "Coffee Beans", category: "Beverages", trackingType: "ingredient", unit: "kg", quantityOnHand: 0, reorderLevel: 4, costPerUnit: 0, supplierId: "sup-1", expiryDate: null },
    // Direct-sale stock items (bought and re-sold as-is)
    { id: "itm-5", name: "Vanilla Ice Cream Tub", category: "Frozen", trackingType: "direct", unit: "pcs", quantityOnHand: 0, reorderLevel: 6, costPerUnit: 0, supplierId: "sup-2", expiryDate: null, barcode: "8901234500015" },
    { id: "itm-6", name: "Bottled Cola 500ml", category: "Beverages", trackingType: "direct", unit: "bottle", quantityOnHand: 0, reorderLevel: 24, costPerUnit: 0, supplierId: "sup-1", expiryDate: null, barcode: "8901234500022" },
  ],

  // Batches drive stock-on-hand and weighted-average cost. Some items have two
  // batches at different costs so weighted-average is non-trivial.
  batches: [
    // Milk — two batches, different cost (weighted avg between 190 and 210)
    { id: "bat-1", stockItemId: "itm-1", quantityReceived: 30, costPerUnit: 190, expiryDate: "2026-08-20", receivedDate: "2026-08-02", source: "sup-2", remaining: 12 },
    { id: "bat-2", stockItemId: "itm-1", quantityReceived: 40, costPerUnit: 210, expiryDate: "2026-08-28", receivedDate: "2026-08-09", source: "sup-2", remaining: 40 },
    // Sugar — single batch, partially consumed
    { id: "bat-3", stockItemId: "itm-2", quantityReceived: 50, costPerUnit: 260, expiryDate: null, receivedDate: "2026-07-28", source: "sup-1", remaining: 34 },
    // Cocoa — single batch
    { id: "bat-4", stockItemId: "itm-3", quantityReceived: 10, costPerUnit: 1800, expiryDate: "2027-01-15", receivedDate: "2026-07-20", source: "sup-1", remaining: 7.5 },
    // Coffee — two batches
    { id: "bat-5", stockItemId: "itm-4", quantityReceived: 8, costPerUnit: 2200, expiryDate: "2026-12-01", receivedDate: "2026-07-15", source: "sup-1", remaining: 2 },
    { id: "bat-6", stockItemId: "itm-4", quantityReceived: 10, costPerUnit: 2400, expiryDate: "2027-02-01", receivedDate: "2026-08-05", source: "sup-1", remaining: 10 },
    // Vanilla Ice Cream (direct) — single batch
    { id: "bat-7", stockItemId: "itm-5", quantityReceived: 24, costPerUnit: 650, expiryDate: "2026-09-30", receivedDate: "2026-08-01", source: "sup-2", remaining: 15 },
    // Cola (direct) — single batch
    { id: "bat-8", stockItemId: "itm-6", quantityReceived: 120, costPerUnit: 70, expiryDate: "2026-11-30", receivedDate: "2026-08-03", source: "sup-1", remaining: 88 },
  ],

  products: [
    // Recipe products
    { id: "prd-1", name: "Chocolate Milkshake", category: "Shakes", price: 550, type: "recipe" },
    { id: "prd-2", name: "Café Latte", category: "Hot Drinks", price: 450, type: "recipe" },
    // Direct products (each linked to one stock item)
    { id: "prd-3", name: "Vanilla Ice Cream Cup", category: "Desserts", price: 300, type: "direct", linkedStockItemId: "itm-5" },
    { id: "prd-4", name: "Cola 500ml", category: "Drinks", price: 150, type: "direct", linkedStockItemId: "itm-6" },
  ],

  // Only ONE of the two recipe products has a saved recipe. "Café Latte" is left
  // unlinked so a "No recipe" state has something to show.
  recipes: [
    {
      id: "rec-1",
      name: "Chocolate Milkshake Recipe",
      linkedProduct: "Chocolate Milkshake",
      sellingPrice: 550,
      isActive: true,
      ingredients: [
        { stockItemId: "itm-1", quantity: 0.3 }, // Milk (ltr)
        { stockItemId: "itm-2", quantity: 0.05 }, // Sugar (kg)
        { stockItemId: "itm-3", quantity: 0.03 }, // Cocoa (kg)
      ],
    },
  ],

  purchaseOrders: [
    { id: "po-1", supplierId: "sup-1", date: "2026-08-05", description: "Dry goods + coffee restock", totalAmount: 37000, status: "partially paid" },
    { id: "po-2", supplierId: "sup-2", date: "2026-08-09", description: "Milk & ice cream delivery", totalAmount: 24000, status: "partially paid" },
  ],

  // Each PO has one partial payment against it.
  payments: [
    { id: "pay-1", purchaseOrderId: "po-1", supplierId: "sup-1", amount: 20000, date: "2026-08-06", method: "bank transfer", receiptId: "rcpt-1" },
    { id: "pay-2", purchaseOrderId: "po-2", supplierId: "sup-2", amount: 10000, date: "2026-08-09", method: "cash", receiptId: "rcpt-2" },
  ],

  wastage: [
    { id: "wst-1", stockItemId: "itm-1", batchId: "bat-1", quantity: 3, reason: "spoilage", date: "2026-08-08", note: "Left out overnight", costImpact: 570 },
    { id: "wst-2", stockItemId: "itm-5", batchId: "bat-7", quantity: 1, reason: "damaged", date: "2026-08-07", note: "Tub lid broken", costImpact: 650 },
  ],

  // cost is frozen at sale time — note wst/sale costs do not track current avg.
  saleLog: [
    { id: "sale-1", productId: "prd-1", quantity: 4, revenue: 2200, cost: 340, margin: 1860, timestamp: "2026-08-09T13:20:00" },
    { id: "sale-2", productId: "prd-3", quantity: 3, revenue: 900, cost: 1950, margin: -1050, timestamp: "2026-08-09T14:05:00" },
    { id: "sale-3", productId: "prd-4", quantity: 6, revenue: 900, cost: 420, margin: 480, timestamp: "2026-08-09T15:40:00" },
  ],
};
