/**
 * Shared Restaurant Decision & Intelligence Engine.
 *
 * Pure, store-free derivations powering recommendations across all 17 admin tabs:
 *   Overview, Actions, Smart Buying, Production/Prep, Stock/Batches, Suppliers,
 *   Wastage, Catalog Menu, Products/Combos, Live Orders/Kitchen, Customers,
 *   Marketing/Promotions, Staff, Fleet/Delivery, Finance, Branches/Transfers, Reports.
 *
 * Type-only store imports so `node --experimental-strip-types __tests__/decision-engine.check.mjs`
 * can verify every single formula headlessly with zero DOM or localStorage coupling.
 */

import { daysToExpiry, expiryBucket } from '@/lib/batch-expiry';
import type {
  Expense,
  InventoryItem,
  InventoryLocation,
  InventoryRecipe,
  InventoryTransaction,
  ItemBatch,
  ItemUnit,
  ProductionRecipe,
  PurchaseOrder,
  ReceivingLog,
  Supplier,
  SupplierPayment,
  WastageLog,
} from '@/lib/inventory-store';
import type { PosDiscount, PosOrder, PosRefund, ShiftDefinition } from '@/lib/pos-store';
import type { CatalogProduct } from '@/lib/pos-products';
import type { Complaint, Customer, Feedback } from '@/lib/crm-store';
import type { DeliveryZone } from '@/lib/delivery-zones-store';
import type { StaffMember, Shift } from '@/components/staff/staff-data';
import type { Outlet } from '@/lib/outlet-store';
import type { VerifiedSaving } from '@/lib/savings-store';

const DAY_MS = 86_400_000;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

function unitDivisor(unit: ItemUnit): number {
  return unit === 'kg' || unit === 'ltr' || unit === 'L' ? 1000 : 1;
}

function fifoCostFor(batches: ItemBatch[], itemId: number, fallback: number): number {
  const open = batches
    .filter((b) => b.itemId === itemId && b.qtyRemaining > 0)
    .sort((a, b) => {
      if (a.expiryDate && b.expiryDate && a.expiryDate !== b.expiryDate) {
        return a.expiryDate < b.expiryDate ? -1 : 1;
      }
      return a.receivedDate.localeCompare(b.receivedDate);
    });
  return open.length ? open[0].unitCost : fallback;
}

function recipeForLine(recipes: InventoryRecipe[], name: string, variant = ''): InventoryRecipe | undefined {
  const n = norm(name);
  const v = norm(variant);
  if (!n) return undefined;
  return (
    recipes.find((r) => r.active !== false && norm(r.linkedProduct) === n && norm(r.variant) === v) ??
    recipes.find((r) => r.active !== false && norm(r.linkedProduct) === n && !norm(r.variant))
  );
}

/** Daily bulk usage rate per item from recent consumption transactions + par fallback. */
function dailyUsageByItem(
  items: InventoryItem[],
  transactions: InventoryTransaction[],
  lookbackDays = 14,
  now = Date.now(),
): Map<number, { dailyRate: number; source: 'ledger' | 'par-estimate' }> {
  const cutoff = now - lookbackDays * DAY_MS;
  const totals = new Map<number, number>();
  for (const t of transactions) {
    if (t.type !== 'RECIPE_CONSUMPTION' && t.type !== 'SALE_CONSUMPTION' && t.type !== 'PRODUCTION_OUT') continue;
    const ts = Date.parse(t.timestamp);
    if (Number.isFinite(ts) && ts < cutoff) continue;
    totals.set(t.itemId, (totals.get(t.itemId) ?? 0) + Math.abs(t.quantity || 0));
  }
  const out = new Map<number, { dailyRate: number; source: 'ledger' | 'par-estimate' }>();
  for (const it of items) {
    const consumed = totals.get(it.id) ?? 0;
    if (consumed > 0) {
      out.set(it.id, { dailyRate: round2(consumed / lookbackDays), source: 'ledger' });
    } else {
      // Conservative operational baseline when no consumption ledger exists yet: par covers ~7 days.
      const est = it.parLevel > 0 ? round2(it.parLevel / 7) : 0;
      out.set(it.id, { dailyRate: est, source: 'par-estimate' });
    }
  }
  return out;
}

function onOrderByItem(purchaseOrders: PurchaseOrder[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const po of purchaseOrders) {
    if (po.status === 'Cancelled' || po.status === 'Received' || po.status === 'Over Received') continue;
    for (const line of po.items) {
      const pending = Math.max(0, line.qtyOrdered - line.qtyReceived - (line.qtyCancelled ?? 0));
      if (pending > 0) map.set(line.itemId, round2((map.get(line.itemId) ?? 0) + pending));
    }
  }
  return map;
}

/* ============================================================================
 * 1. INVENTORY -> SMART BUYING
 * ========================================================================== */

export interface SmartBuyRow {
  itemId: number;
  name: string;
  sku: string;
  unit: ItemUnit;
  supplierId: number;
  supplierName: string;
  leadTimeDays: number;
  available: number;
  onOrder: number;
  dailyUsage: number;
  usageSource: 'ledger' | 'par-estimate';
  daysOfCover: number;
  suggestedQty: number;
  unitCost: number;
  estimatedCost: number;
  stockoutSalesRisk: number;
  priority: 'critical' | 'high' | 'normal';
  sharedByRecipes: string[];
  reason: string;
}

export interface BuyLessWarning {
  itemId: number;
  name: string;
  unit: ItemUnit;
  available: number;
  parLevel: number;
  daysOfCover: number;
  earliestExpiryDays: number | null;
  tiedUpValue: number;
  warning: string;
}

export interface SharedIngredientNeed {
  itemId: number;
  name: string;
  unit: ItemUnit;
  recipeCount: number;
  recipes: string[];
  available: number;
  daysOfCover: number;
  atRisk: boolean;
}

export interface SmartBuyingReport {
  recommendations: SmartBuyRow[];
  buyLessWarnings: BuyLessWarning[];
  sharedNeeds: SharedIngredientNeed[];
  totalSuggestedSpend: number;
  totalStockoutRisk: number;
  budgetSelection: {
    budget: number;
    selected: SmartBuyRow[];
    spent: number;
    remaining: number;
    riskProtected: number;
    deferredCount: number;
  };
}

export function computeSmartBuying(input: {
  items: InventoryItem[];
  batches: ItemBatch[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  recipes: InventoryRecipe[];
  productionRecipes?: ProductionRecipe[];
  transactions: InventoryTransaction[];
  budget?: number;
  coverDays?: number;
  today?: Date;
}): SmartBuyingReport {
  const nowDate = input.today ?? new Date();
  const coverDays = Math.max(3, input.coverDays ?? 7);
  const usage = dailyUsageByItem(input.items, input.transactions, 14, nowDate.getTime());
  const onOrderMap = onOrderByItem(input.purchaseOrders);
  const supById = new Map(input.suppliers.map((s) => [s.id, s]));

  // Map each ingredient to the menu + production recipes that depend on it.
  const recipeUsers = new Map<number, { names: string[]; revenueWeight: number }>();
  for (const r of input.recipes) {
    if (r.active === false) continue;
    for (const l of r.lines) {
      const slot = recipeUsers.get(l.itemId) ?? { names: [], revenueWeight: 0 };
      const label = r.linkedProduct || r.name;
      if (!slot.names.includes(label)) slot.names.push(label);
      slot.revenueWeight += r.sellingPrice || 0;
      recipeUsers.set(l.itemId, slot);
    }
  }
  for (const pr of input.productionRecipes ?? []) {
    if (!pr.active) continue;
    for (const l of pr.lines) {
      const slot = recipeUsers.get(l.itemId) ?? { names: [], revenueWeight: 0 };
      const label = `${pr.name} (Prep)`;
      if (!slot.names.includes(label)) slot.names.push(label);
      recipeUsers.set(l.itemId, slot);
    }
  }

  const recommendations: SmartBuyRow[] = [];
  const buyLessWarnings: BuyLessWarning[] = [];

  for (const it of input.items) {
    // Prepared in-house items are made in Production, not purchased from suppliers.
    if (it.sku.startsWith('PRP-')) continue;
    const sup = supById.get(it.preferredSupplierId);
    const leadTimeDays = sup?.leadTime ?? 2;
    const available = it.available ?? it.currentStock;
    const onOrder = onOrderMap.get(it.id) ?? 0;
    const u = usage.get(it.id) ?? { dailyRate: 0, source: 'par-estimate' as const };
    const dailyUsage = u.dailyRate;
    const effectiveStock = available + onOrder;
    const daysOfCover = dailyUsage > 0 ? round1(available / dailyUsage) : 99;

    const itemBatches = input.batches.filter((b) => b.itemId === it.id && b.qtyRemaining > 0 && b.expiryDate);
    const earliestExpiryDays = itemBatches.length
      ? Math.min(...itemBatches.map((b) => daysToExpiry(b.expiryDate!, nowDate)))
      : null;

    // Demand-based target = (leadTime + coverDays) * dailyUsage, floored at parLevel.
    const demandTarget = Math.max(it.parLevel, Math.ceil((leadTimeDays + coverDays) * dailyUsage));
    const deficit = round2(Math.max(0, demandTarget - effectiveStock));

    const needsBuy =
      available <= it.reorderPoint ||
      daysOfCover <= leadTimeDays + 2 ||
      (deficit > 0 && effectiveStock < it.parLevel);

    const dep = recipeUsers.get(it.id);
    // Estimate sales at risk during stockout: retail value (~2.8x ingredient cost) over shortfall days.
    const shortfallDays = Math.max(0, leadTimeDays + 2 - daysOfCover);
    const retailMultiplier = it.itemType === 'Purchasable' && it.sellPrice ? it.sellPrice / Math.max(1, it.unitCost) : 2.8;
    const stockoutSalesRisk =
      available <= 0
        ? round2(Math.max(it.reorderPoint, dailyUsage * Math.max(2, leadTimeDays)) * it.unitCost * retailMultiplier)
        : shortfallDays > 0
          ? round2(shortfallDays * dailyUsage * it.unitCost * retailMultiplier)
          : 0;

    if (needsBuy && deficit > 0) {
      const priority: SmartBuyRow['priority'] =
        available <= 0 || daysOfCover <= leadTimeDays
          ? 'critical'
          : available <= it.reorderPoint || daysOfCover <= leadTimeDays + 2
            ? 'high'
            : 'normal';
      const reason =
        available <= 0
          ? 'Out of stock — blocking sales now'
          : daysOfCover <= leadTimeDays
            ? `Only ${daysOfCover}d cover vs ${leadTimeDays}d supplier lead time`
            : `Below reorder (${available}/${it.reorderPoint} ${it.unit})`;

      recommendations.push({
        itemId: it.id,
        name: it.name,
        sku: it.sku,
        unit: it.unit,
        supplierId: it.preferredSupplierId,
        supplierName: sup?.name ?? 'Unassigned',
        leadTimeDays,
        available,
        onOrder,
        dailyUsage,
        usageSource: u.source,
        daysOfCover,
        suggestedQty: Math.ceil(deficit),
        unitCost: it.unitCost,
        estimatedCost: round2(Math.ceil(deficit) * it.unitCost),
        stockoutSalesRisk,
        priority,
        sharedByRecipes: dep?.names ?? [],
        reason,
      });
    }

    // Buy-less warnings: near-expiry perishable with ample stock OR over-par surplus.
    if (
      (earliestExpiryDays !== null && earliestExpiryDays <= 7 && daysOfCover > Math.max(1, earliestExpiryDays)) ||
      (it.parLevel > 0 && available >= it.parLevel * 0.9 && daysOfCover >= 10)
    ) {
      const warning =
        earliestExpiryDays !== null && earliestExpiryDays <= 7 && daysOfCover > Math.max(1, earliestExpiryDays)
          ? `Expires in ${Math.max(0, earliestExpiryDays)}d with ${daysOfCover}d of stock left — hold orders & push specials`
          : `Stock at ${Math.round((available / Math.max(1, it.parLevel)) * 100)}% of par (${daysOfCover}d cover) — buy less next PO`;
      buyLessWarnings.push({
        itemId: it.id,
        name: it.name,
        unit: it.unit,
        available,
        parLevel: it.parLevel,
        daysOfCover,
        earliestExpiryDays,
        tiedUpValue: round2(available * it.unitCost),
        warning,
      });
    }
  }

  const rankWeight = { critical: 3, high: 2, normal: 1 };
  recommendations.sort(
    (a, b) =>
      rankWeight[b.priority] - rankWeight[a.priority] ||
      b.stockoutSalesRisk - a.stockoutSalesRisk ||
      b.estimatedCost - a.estimatedCost,
  );
  buyLessWarnings.sort((a, b) => b.tiedUpValue - a.tiedUpValue);

  const sharedNeeds: SharedIngredientNeed[] = [...recipeUsers.entries()]
    .filter(([, v]) => v.names.length >= 2)
    .map(([itemId, v]) => {
      const it = input.items.find((i) => i.id === itemId);
      const u = usage.get(itemId)?.dailyRate ?? 0;
      const available = it?.available ?? it?.currentStock ?? 0;
      const daysOfCover = u > 0 ? round1(available / u) : 99;
      return {
        itemId,
        name: it?.name ?? `Item #${itemId}`,
        unit: it?.unit ?? 'kg',
        recipeCount: v.names.length,
        recipes: v.names,
        available,
        daysOfCover,
        atRisk: it ? available <= it.reorderPoint || daysOfCover <= 3 : false,
      };
    })
    .sort((a, b) => Number(b.atRisk) - Number(a.atRisk) || b.recipeCount - a.recipeCount);

  const totalSuggestedSpend = round2(recommendations.reduce((s, r) => s + r.estimatedCost, 0));
  const totalStockoutRisk = round2(recommendations.reduce((s, r) => s + r.stockoutSalesRisk, 0));

  // Budget-based purchasing: pick highest risk-protected-per-rupee items within budget.
  const budget = Math.max(0, input.budget ?? totalSuggestedSpend);
  const byValueDensity = [...recommendations].sort((a, b) => {
    const da = a.estimatedCost > 0 ? (a.stockoutSalesRisk + rankWeight[a.priority] * 5000) / a.estimatedCost : 0;
    const db = b.estimatedCost > 0 ? (b.stockoutSalesRisk + rankWeight[b.priority] * 5000) / b.estimatedCost : 0;
    return db - da;
  });
  const selected: SmartBuyRow[] = [];
  let spent = 0;
  let riskProtected = 0;
  for (const r of byValueDensity) {
    if (r.estimatedCost <= budget - spent + 0.01) {
      selected.push(r);
      spent = round2(spent + r.estimatedCost);
      riskProtected = round2(riskProtected + r.stockoutSalesRisk);
    }
  }

  return {
    recommendations,
    buyLessWarnings,
    sharedNeeds,
    totalSuggestedSpend,
    totalStockoutRisk,
    budgetSelection: {
      budget,
      selected,
      spent,
      remaining: round2(Math.max(0, budget - spent)),
      riskProtected,
      deferredCount: recommendations.length - selected.length,
    },
  };
}

/* ============================================================================
 * 2. INVENTORY -> PRODUCTION / PREP (Tomorrow's prep plan by shift)
 * ========================================================================== */

export interface ShiftPrepItem {
  recipeId: number;
  name: string;
  outputItemId: number;
  unit: ItemUnit;
  onHand: number;
  parLevel: number;
  totalTomorrowQty: number;
  byShift: { morning: number; evening: number; night: number };
  estimatedInputCost: number;
  hasShortage: boolean;
}

export function computeTomorrowPrep(input: {
  productionRecipes: ProductionRecipe[];
  items: InventoryItem[];
  batches: ItemBatch[];
  orders: PosOrder[];
}): { shiftShare: { morning: number; evening: number; night: number }; items: ShiftPrepItem[] } {
  // Derive real shift demand split from historical order timestamps; fallback 30 / 50 / 20.
  let m = 0;
  let e = 0;
  let n = 0;
  for (const o of input.orders) {
    if (o.status === 'CANCELLED') continue;
    const h = new Date(o.createdAt).getHours();
    if (h >= 6 && h < 15) m += 1;
    else if (h >= 15 && h < 22) e += 1;
    else n += 1;
  }
  const total = m + e + n;
  const shiftShare = total > 0
    ? { morning: round2(m / total), evening: round2(e / total), night: round2(1 - round2(m / total) - round2(e / total)) }
    : { morning: 0.3, evening: 0.5, night: 0.2 };

  const byId = new Map(input.items.map((i) => [i.id, i]));
  const items: ShiftPrepItem[] = input.productionRecipes
    .filter((pr) => pr.active)
    .map((pr) => {
      const out = byId.get(pr.outputItemId);
      const onHand = out?.available ?? out?.currentStock ?? 0;
      const parLevel = out?.parLevel ?? pr.outputQty;
      const totalTomorrowQty = round1(Math.max(0, parLevel - onHand));
      const scale = pr.outputQty > 0 ? totalTomorrowQty / pr.outputQty : 0;

      let estimatedInputCost = 0;
      let hasShortage = false;
      for (const l of pr.lines) {
        const ing = byId.get(l.itemId);
        if (!ing) continue;
        const reqBulk = (l.qty * scale) / unitDivisor(ing.unit);
        const avail = ing.available ?? ing.currentStock;
        if (reqBulk > avail + 0.001) hasShortage = true;
        estimatedInputCost += reqBulk * fifoCostFor(input.batches, ing.id, ing.unitCost);
      }

      const morning = round1(totalTomorrowQty * shiftShare.morning);
      const evening = round1(totalTomorrowQty * shiftShare.evening);
      const night = round1(Math.max(0, totalTomorrowQty - morning - evening));
      return {
        recipeId: pr.id,
        name: pr.name,
        outputItemId: pr.outputItemId,
        unit: out?.unit ?? 'kg',
        onHand,
        parLevel,
        totalTomorrowQty,
        byShift: { morning, evening, night },
        estimatedInputCost: round2(estimatedInputCost),
        hasShortage,
      };
    });

  return { shiftShare, items };
}

/* ============================================================================
 * 3. INVENTORY -> STOCK LEVELS / BATCHES (Expiry, Surplus, Likely Stockouts)
 * ========================================================================== */

export interface StockRiskSignals {
  expiryAlerts: {
    batchId: number;
    batchNo: string;
    itemId: number;
    itemName: string;
    qtyRemaining: number;
    unit: ItemUnit;
    expiryDate: string;
    daysLeft: number;
    bucket: string;
    valueAtRisk: number;
  }[];
  surplusStock: {
    itemId: number;
    name: string;
    unit: ItemUnit;
    available: number;
    parLevel: number;
    pctOfPar: number;
    excessValue: number;
  }[];
  likelyRunouts: {
    itemId: number;
    name: string;
    unit: ItemUnit;
    available: number;
    reorderPoint: number;
    dailyUsage: number;
    daysLeft: number;
    status: string;
  }[];
}

export function computeStockRiskSignals(input: {
  items: InventoryItem[];
  batches: ItemBatch[];
  transactions: InventoryTransaction[];
  today?: Date;
}): StockRiskSignals {
  const nowDate = input.today ?? new Date();
  const byId = new Map(input.items.map((i) => [i.id, i]));
  const usage = dailyUsageByItem(input.items, input.transactions, 14, nowDate.getTime());

  const expiryAlerts = input.batches
    .filter((b) => b.qtyRemaining > 0 && b.expiryDate)
    .map((b) => {
      const it = byId.get(b.itemId);
      const daysLeft = daysToExpiry(b.expiryDate!, nowDate);
      return {
        batchId: b.id,
        batchNo: b.batchNo,
        itemId: b.itemId,
        itemName: it?.name ?? `Item #${b.itemId}`,
        qtyRemaining: b.qtyRemaining,
        unit: it?.unit ?? ('pcs' as ItemUnit),
        expiryDate: b.expiryDate!,
        daysLeft,
        bucket: expiryBucket(b.expiryDate, nowDate),
        valueAtRisk: round2(b.qtyRemaining * b.unitCost),
      };
    })
    .filter((a) => a.daysLeft <= 14)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const surplusStock = input.items
    .filter((i) => !i.sku.startsWith('PRP-') && i.parLevel > 0)
    .map((i) => {
      const available = i.available ?? i.currentStock;
      const pctOfPar = Math.round((available / i.parLevel) * 100);
      const excessQty = Math.max(0, available - i.parLevel * 0.85);
      return {
        itemId: i.id,
        name: i.name,
        unit: i.unit,
        available,
        parLevel: i.parLevel,
        pctOfPar,
        excessValue: round2(excessQty * i.unitCost),
      };
    })
    .filter((s) => s.pctOfPar >= 85)
    .sort((a, b) => b.pctOfPar - a.pctOfPar);

  const likelyRunouts = input.items
    .filter((i) => !i.sku.startsWith('PRP-'))
    .map((i) => {
      const available = i.available ?? i.currentStock;
      const dailyUsage = usage.get(i.id)?.dailyRate ?? 0;
      const daysLeft = dailyUsage > 0 ? round1(available / dailyUsage) : 99;
      return {
        itemId: i.id,
        name: i.name,
        unit: i.unit,
        available,
        reorderPoint: i.reorderPoint,
        dailyUsage,
        daysLeft,
        status: i.status,
      };
    })
    .filter((r) => r.available <= r.reorderPoint || r.daysLeft <= 4)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  return { expiryAlerts, surplusStock, likelyRunouts };
}

/* ============================================================================
 * 4. INVENTORY -> SUPPLIERS (Reliability, Price Increases, Delivery Performance)
 * ========================================================================== */

export interface SupplierIntelRow {
  supplierId: number;
  name: string;
  leadTimeDays: number;
  reliabilityScore: number; // 0-100
  fillRatePct: number; // accepted / ordered
  onTimePct: number; // receipts on or before PO expectedDelivery
  damagedLines: number;
  totalReceipts: number;
  priceIncreases: { itemName: string; prevCost: number; latestCost: number; pctChange: number }[];
}

export function computeSupplierIntelligence(input: {
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  receipts: ReceivingLog[];
  items: InventoryItem[];
}): SupplierIntelRow[] {
  const poById = new Map(input.purchaseOrders.map((p) => [p.id, p]));
  const itemById = new Map(input.items.map((i) => [i.id, i]));

  return input.suppliers.map((s) => {
    const pos = input.purchaseOrders.filter((p) => p.supplierId === s.id && p.status !== 'Cancelled' && p.status !== 'Draft');
    const rcpts = input.receipts
      .filter((r) => r.supplierId === s.id)
      .sort((a, b) => a.dateReceived.localeCompare(b.dateReceived));

    let orderedQty = 0;
    let receivedQty = 0;
    for (const po of pos) {
      for (const l of po.items) {
        orderedQty += l.qtyOrdered;
        receivedQty += l.qtyReceived;
      }
    }
    const fillRatePct = orderedQty > 0 ? Math.min(100, Math.round((receivedQty / orderedQty) * 100)) : 100;

    let trackedDeliveries = 0;
    let onTimeDeliveries = 0;
    let damagedLines = 0;
    const costHistory = new Map<number, number[]>();

    for (const r of rcpts) {
      const po = r.poId != null ? poById.get(r.poId) : undefined;
      if (po?.expectedDelivery) {
        trackedDeliveries += 1;
        if (r.dateReceived <= po.expectedDelivery) onTimeDeliveries += 1;
      }
      for (const line of r.items) {
        if (line.condition === 'Damaged' || (line.qtyRejected ?? 0) > 0) damagedLines += 1;
        const arr = costHistory.get(line.itemId) ?? [];
        arr.push(line.unitCost);
        costHistory.set(line.itemId, arr);
      }
    }

    const onTimePct = trackedDeliveries > 0 ? Math.round((onTimeDeliveries / trackedDeliveries) * 100) : 100;
    const damagePenalty = Math.min(30, damagedLines * 10);
    const reliabilityScore = Math.max(0, Math.min(100, Math.round(fillRatePct * 0.5 + onTimePct * 0.5 - damagePenalty)));

    const priceIncreases: SupplierIntelRow['priceIncreases'] = [];
    for (const [itemId, costs] of costHistory.entries()) {
      const it = itemById.get(itemId);
      const first = costs[0];
      const latest = it?.unitCost ?? costs[costs.length - 1];
      if (first > 0 && latest > first * 1.02) {
        priceIncreases.push({
          itemName: it?.name ?? `Item #${itemId}`,
          prevCost: first,
          latestCost: latest,
          pctChange: round1(((latest - first) / first) * 100),
        });
      }
    }

    return {
      supplierId: s.id,
      name: s.name,
      leadTimeDays: s.leadTime,
      reliabilityScore,
      fillRatePct,
      onTimePct,
      damagedLines,
      totalReceipts: rcpts.length,
      priceIncreases,
    };
  });
}

/* ============================================================================
 * 5. INVENTORY -> WASTAGE (Actual vs Recipe Consumption & Unexplained Usage)
 * ========================================================================== */

export interface WasteVarianceRow {
  itemId: number;
  name: string;
  unit: ItemUnit;
  theoreticalRecipeQty: number;
  actualConsumptionQty: number;
  loggedWastageQty: number;
  unexplainedQty: number;
  unexplainedCost: number;
}

export function computeWasteVariance(input: {
  items: InventoryItem[];
  recipes: InventoryRecipe[];
  orders: PosOrder[];
  transactions: InventoryTransaction[];
  wastage: WastageLog[];
}): { rows: WasteVarianceRow[]; totalUnexplainedCost: number; totalLoggedWasteCost: number } {
  const byId = new Map(input.items.map((i) => [i.id, i]));
  const theoretical = new Map<number, number>();
  for (const o of input.orders) {
    if (o.status === 'CANCELLED' || o.status === 'REVERSED') continue;
    for (const line of o.items ?? []) {
      const units = line.quantity || 0;
      if (units <= 0) continue;
      const rec = recipeForLine(input.recipes, line.productName ?? line.name, line.variant);
      if (!rec) continue;
      for (const rl of rec.lines) {
        const it = byId.get(rl.itemId);
        if (!it) continue;
        const bulk = (rl.qty * units) / unitDivisor(it.unit);
        theoretical.set(rl.itemId, (theoretical.get(rl.itemId) ?? 0) + bulk);
      }
    }
  }

  const actualOut = new Map<number, number>();
  const varianceOut = new Map<number, number>();
  for (const t of input.transactions) {
    if (t.type === 'RECIPE_CONSUMPTION' || t.type === 'SALE_CONSUMPTION') {
      actualOut.set(t.itemId, (actualOut.get(t.itemId) ?? 0) + Math.abs(t.quantity || 0));
    } else if ((t.type === 'STOCK_COUNT_VARIANCE' || t.type === 'STOCK_ADJUSTMENT_OUT') && t.quantity < 0) {
      varianceOut.set(t.itemId, (varianceOut.get(t.itemId) ?? 0) + Math.abs(t.quantity));
    }
  }

  const loggedWaste = new Map<number, number>();
  for (const w of input.wastage) {
    if (w.comped) continue;
    loggedWaste.set(w.itemId, (loggedWaste.get(w.itemId) ?? 0) + (w.qtyWasted || 0));
  }

  const rows: WasteVarianceRow[] = [];
  for (const it of input.items) {
    const theo = round2(theoretical.get(it.id) ?? 0);
    const act = round2(actualOut.get(it.id) ?? 0);
    const wst = round2(loggedWaste.get(it.id) ?? 0);
    const adjOut = round2(varianceOut.get(it.id) ?? 0);
    const unexplainedQty = round2(Math.max(0, act + adjOut - theo - wst));
    if (theo === 0 && act === 0 && wst === 0 && adjOut === 0) continue;
    rows.push({
      itemId: it.id,
      name: it.name,
      unit: it.unit,
      theoreticalRecipeQty: theo,
      actualConsumptionQty: round2(act + adjOut),
      loggedWastageQty: wst,
      unexplainedQty,
      unexplainedCost: round2(unexplainedQty * it.unitCost),
    });
  }
  rows.sort((a, b) => b.unexplainedCost - a.unexplainedCost || b.loggedWastageQty - a.loggedWastageQty);

  return {
    rows,
    totalUnexplainedCost: round2(rows.reduce((s, r) => s + r.unexplainedCost, 0)),
    totalLoggedWasteCost: round2(input.wastage.filter((w) => !w.comped).reduce((s, w) => s + w.costImpact, 0)),
  };
}

/* ============================================================================
 * 6. CATALOG -> MENU (Margin drops, Profit/Kitchen Min, Promo Candidates, Combos)
 * ========================================================================== */

const CATEGORY_PREP_MIN: Record<string, number> = {
  'regular pizza': 14,
  'special pizza': 16,
  pizza: 15,
  burger: 8,
  burgers: 8,
  shawarma: 6,
  paratha: 7,
  platter: 12,
  appetizer: 9,
  fries: 5,
  sides: 5,
  sandwich: 7,
  pasta: 12,
  roll: 7,
  beverages: 2,
  drinks: 2,
};

export interface MenuIntelReport {
  marginDrops: {
    name: string;
    price: number;
    baselineCost: number;
    liveCost: number;
    marginDropPct: number;
    extraCostPerPlate: number;
  }[];
  profitPerMinute: {
    name: string;
    category: string;
    marginPerUnit: number;
    prepMinutes: number;
    profitPerMinute: number;
    unitsSold: number;
  }[];
  promotionCandidates: {
    name: string;
    category: string;
    marginPct: number;
    unitsSold: number;
    reason: string;
  }[];
  comboSuggestions: {
    itemA: string;
    itemB: string;
    coOrders: number;
    suggestedPrice: number;
  }[];
}

export function computeMenuIntelligence(input: {
  products: CatalogProduct[];
  recipes: InventoryRecipe[];
  items: InventoryItem[];
  batches: ItemBatch[];
  orders: PosOrder[];
}): MenuIntelReport {
  const byId = new Map(input.items.map((i) => [i.id, i]));
  const salesByName = new Map<string, { units: number; revenue: number }>();
  const pairCounts = new Map<string, { a: string; b: string; count: number; priceSum: number }>();

  for (const o of input.orders) {
    if (o.status === 'CANCELLED') continue;
    const namesOnTicket: { name: string; price: number }[] = [];
    for (const l of o.items ?? []) {
      const k = norm(l.productName ?? l.name);
      if (!k) continue;
      const cur = salesByName.get(k) ?? { units: 0, revenue: 0 };
      cur.units += l.quantity || 0;
      cur.revenue += l.total ?? (l.price || 0) * (l.quantity || 0);
      salesByName.set(k, cur);
      if (!namesOnTicket.some((x) => norm(x.name) === k)) {
        namesOnTicket.push({ name: (l.productName ?? l.name).trim(), price: l.price || 0 });
      }
    }
    for (let i = 0; i < namesOnTicket.length; i += 1) {
      for (let j = i + 1; j < namesOnTicket.length; j += 1) {
        const [x, y] = [namesOnTicket[i], namesOnTicket[j]].sort((a, b) => a.name.localeCompare(b.name));
        const key = `${norm(x.name)}||${norm(y.name)}`;
        const slot = pairCounts.get(key) ?? { a: x.name, b: y.name, count: 0, priceSum: x.price + y.price };
        slot.count += 1;
        pairCounts.set(key, slot);
      }
    }
  }

  const marginDrops: MenuIntelReport['marginDrops'] = [];
  const profitPerMinute: MenuIntelReport['profitPerMinute'] = [];
  const promotionCandidates: MenuIntelReport['promotionCandidates'] = [];

  for (const p of input.products.filter((x) => x.status === 'Active')) {
    const rec = recipeForLine(input.recipes, p.name);
    let liveCost = p.cost;
    if (rec) {
      liveCost = round2(
        rec.lines.reduce((sum, l) => {
          const it = byId.get(l.itemId);
          if (!it) return sum;
          return sum + (fifoCostFor(input.batches, it.id, it.unitCost) / unitDivisor(it.unit)) * l.qty;
        }, 0),
      );
    }
    const baselineMarginPct = p.price > 0 ? ((p.price - p.cost) / p.price) * 100 : 0;
    const liveMarginPct = p.price > 0 ? ((p.price - liveCost) / p.price) * 100 : 0;
    if (liveCost > p.cost * 1.03 || liveMarginPct < 35) {
      marginDrops.push({
        name: p.name,
        price: p.price,
        baselineCost: p.cost,
        liveCost,
        marginDropPct: round1(Math.max(0, baselineMarginPct - liveMarginPct)),
        extraCostPerPlate: round2(liveCost - p.cost),
      });
    }

    const prepMinutes = CATEGORY_PREP_MIN[norm(p.category)] ?? 10;
    const marginPerUnit = round2(p.price - liveCost);
    const sold = salesByName.get(norm(p.name))?.units ?? 0;
    profitPerMinute.push({
      name: p.name,
      category: p.category,
      marginPerUnit,
      prepMinutes,
      profitPerMinute: round2(marginPerUnit / prepMinutes),
      unitsSold: sold,
    });

    if (liveMarginPct >= 38 && sold <= 5) {
      promotionCandidates.push({
        name: p.name,
        category: p.category,
        marginPct: round1(liveMarginPct),
        unitsSold: sold,
        reason: `High ${round1(liveMarginPct)}% margin with low volume (${sold} sold) — ideal promo push`,
      });
    }
  }

  marginDrops.sort((a, b) => b.marginDropPct - a.marginDropPct || b.extraCostPerPlate - a.extraCostPerPlate);
  profitPerMinute.sort((a, b) => b.profitPerMinute - a.profitPerMinute);
  promotionCandidates.sort((a, b) => b.marginPct - a.marginPct);

  const comboSuggestions = [...pairCounts.values()]
    .filter((p) => p.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map((p) => ({
      itemA: p.a,
      itemB: p.b,
      coOrders: p.count,
      suggestedPrice: Math.round((p.priceSum * 0.9) / 10) * 10,
    }));

  return {
    marginDrops: marginDrops.slice(0, 8),
    profitPerMinute: profitPerMinute.slice(0, 8),
    promotionCandidates: promotionCandidates.slice(0, 6),
    comboSuggestions,
  };
}

/* ============================================================================
 * 7. CATALOG -> PRODUCTS / COMBOS (Discount Profit Preview & Ingredient Impact)
 * ========================================================================== */

export interface DiscountImpactPreview {
  name: string;
  basePrice: number;
  discountPct: number;
  discountedPrice: number;
  ingredientCost: number;
  costSource: 'recipe' | 'product';
  normalProfit: number;
  discountedProfit: number;
  discountedMarginPct: number;
  breakevenExtraUnitsPct: number | null;
  verdict: 'healthy' | 'thin' | 'loss';
}

export function computeDiscountImpact(input: {
  name: string;
  basePrice: number;
  fallbackCost: number;
  discountPct: number;
  recipes: InventoryRecipe[];
  items: InventoryItem[];
  batches: ItemBatch[];
}): DiscountImpactPreview {
  const byId = new Map(input.items.map((i) => [i.id, i]));
  const rec = recipeForLine(input.recipes, input.name);
  let ingredientCost = input.fallbackCost;
  let costSource: 'recipe' | 'product' = 'product';
  if (rec) {
    ingredientCost = round2(
      rec.lines.reduce((s, l) => {
        const it = byId.get(l.itemId);
        if (!it) return s;
        return s + (fifoCostFor(input.batches, it.id, it.unitCost) / unitDivisor(it.unit)) * l.qty;
      }, 0),
    );
    costSource = 'recipe';
  }
  const discountedPrice = round2(input.basePrice * (1 - Math.max(0, Math.min(90, input.discountPct)) / 100));
  const normalProfit = round2(input.basePrice - ingredientCost);
  const discountedProfit = round2(discountedPrice - ingredientCost);
  const discountedMarginPct = discountedPrice > 0 ? round1((discountedProfit / discountedPrice) * 100) : 0;
  const breakevenExtraUnitsPct =
    discountedProfit > 0 && normalProfit > 0
      ? round1(((normalProfit / discountedProfit) - 1) * 100)
      : null;
  const verdict = discountedProfit <= 0 ? 'loss' : discountedMarginPct < 20 ? 'thin' : 'healthy';

  return {
    name: input.name,
    basePrice: input.basePrice,
    discountPct: input.discountPct,
    discountedPrice,
    ingredientCost,
    costSource,
    normalProfit,
    discountedProfit,
    discountedMarginPct,
    breakevenExtraUnitsPct,
    verdict,
  };
}

/* ============================================================================
 * 8. ORDERS -> LIVE ORDERS / KITCHEN (Bottlenecks, Capacity Prep ETA, Missed Sales)
 * ========================================================================== */

export interface KitchenIntelReport {
  activeTickets: number;
  stageCounts: { stage: string; count: number; avgWaitMin: number; bottleneck: boolean }[];
  bottleneckStage: string | null;
  estimatedPrepMinutes: number;
  missedSalesCount: number;
  missedSalesValue: number;
}

export function computeKitchenIntelligence(input: {
  orders: PosOrder[];
  activeStations?: number;
  now?: number;
}): KitchenIntelReport {
  const now = input.now ?? Date.now();
  // A caller that knows its kitchen lines passes the count; one that does not gets
  // a single line, which is the least-invented denominator for a prep estimate.
  const stations = Math.max(1, input.activeStations ?? 1);
  const openStages = ['new', 'kitchen', 'preparing', 'ready'] as const;
  const active = input.orders.filter(
    (o) =>
      o.status !== 'CANCELLED' &&
      o.status !== 'REVERSED' &&
      !o.completedAt &&
      o.kitchenStatus !== 'closed' &&
      o.kitchenStatus !== 'served',
  );

  const stageCounts = openStages.map((stage) => {
    const list = active.filter((o) => (o.kitchenStatus ?? 'new') === stage);
    const avgWaitMin = list.length
      ? round1(list.reduce((s, o) => s + Math.max(0, (now - (o.kitchenStatusChangedAt ?? o.createdAt)) / 60_000), 0) / list.length)
      : 0;
    return {
      stage,
      count: list.length,
      avgWaitMin,
      bottleneck: list.length >= 3 || avgWaitMin >= 15,
    };
  });

  const bottleneckStage = [...stageCounts].filter((s) => s.bottleneck).sort((a, b) => b.avgWaitMin - a.avgWaitMin || b.count - a.count)[0]?.stage ?? null;

  // Capacity-based prep estimate: sum item load on active tickets divided by active stations.
  const totalItems = active.reduce((s, o) => s + (o.items ?? []).reduce((x, i) => x + (i.quantity || 1), 0), 0);
  // An empty board has no queue to estimate: the old floor of 8 minutes claimed a
  // prep time for tickets that do not exist.
  const estimatedPrepMinutes = active.length === 0 ? 0 : Math.min(60, Math.max(8, Math.round((totalItems * 3.5) / stations)));

  const missed = input.orders.filter((o) => o.status === 'CANCELLED' || o.status === 'REVERSED' || (o.refundAmount ?? 0) > 0);
  const missedSalesValue = round2(
    missed.reduce((s, o) => s + (o.status === 'CANCELLED' ? o.total || 0 : (o.refundAmount || 0) + (o.reversalAmount || 0)), 0),
  );

  return {
    activeTickets: active.length,
    stageCounts,
    bottleneckStage,
    estimatedPrepMinutes,
    missedSalesCount: missed.length,
    missedSalesValue,
  };
}

/* ============================================================================
 * 9. CUSTOMERS (Return signals, Second-order tracking, Complaints, Recovery)
 * ========================================================================== */

export interface CustomerIntelReport {
  totalCustomers: number;
  returningCustomers: number;
  secondOrderRatePct: number;
  awaitingSecondOrder: { id: number; name: string; phone: string; lastOrderDate: string | null; totalSpent: number }[];
  openComplaints: number;
  negativeFeedbackCount: number;
  recoveryQueue: { id: string; customerName: string; issue: string; source: 'complaint' | 'feedback' | 'refund'; amount?: number }[];
}

export function computeCustomerIntelligence(input: {
  customers: Customer[];
  feedback: Feedback[];
  complaints: Complaint[];
  refunds: PosRefund[];
}): CustomerIntelReport {
  const ordered = input.customers.filter((c) => c.totalOrders >= 1);
  const returning = ordered.filter((c) => c.totalOrders >= 2);
  const secondOrderRatePct = ordered.length ? round1((returning.length / ordered.length) * 100) : 0;

  const awaitingSecondOrder = ordered
    .filter((c) => c.totalOrders === 1)
    .sort((a, b) => b.totalSpent - a.totalSpent)
    .slice(0, 6)
    .map((c) => ({ id: c.id, name: c.name, phone: c.phone, lastOrderDate: c.lastOrderDate, totalSpent: c.totalSpent }));

  const openComplaints = input.complaints.filter((c) => c.status !== 'Resolved' && c.status !== 'Closed');
  const negFeedback = input.feedback.filter((f) => f.rating <= 3 && !f.respondedAt);

  const recoveryQueue: CustomerIntelReport['recoveryQueue'] = [
    ...openComplaints.map((c) => ({
      id: `cmp-${c.id}`,
      customerName: c.customerName || 'Walk-in Guest',
      issue: `${c.category}: ${c.subject || c.description}`.slice(0, 80),
      source: 'complaint' as const,
    })),
    ...negFeedback.map((f) => ({
      id: `fb-${f.id}`,
      customerName: f.customerName || 'Walk-in Guest',
      issue: `${f.rating}★ ${f.category}: ${f.comment}`.slice(0, 80),
      source: 'feedback' as const,
    })),
    ...input.refunds
      .filter((r) => r.status === 'completed' && (r.reason === 'complaint' || r.reason === 'wrong-item' || r.reason === 'damaged'))
      .slice(0, 5)
      .map((r) => ({
        id: `rf-${r.id}`,
        customerName: `Order #${r.orderNumber}`,
        issue: `Refund (${r.reason}) — follow up for service recovery`,
        source: 'refund' as const,
        amount: r.amount,
      })),
  ];

  return {
    totalCustomers: input.customers.length,
    returningCustomers: returning.length,
    secondOrderRatePct,
    awaitingSecondOrder,
    openComplaints: openComplaints.length,
    negativeFeedbackCount: negFeedback.length,
    recoveryQueue: recoveryQueue.slice(0, 8),
  };
}

/* ============================================================================
 * 10. MARKETING / PROMOTIONS (Slow-hour offers, Promo results)
 * ========================================================================== */

export interface MarketingIntelReport {
  slowHours: { hour: number; label: string; orders: number; avgRevenue: number; suggestedOffer: string }[];
  promoResults: { id: string; name: string; uses: number; discountGiven: number; revenueGenerated: number; netContribution: number }[];
}

export function computeMarketingIntelligence(input: {
  orders: PosOrder[];
  discounts: PosDiscount[];
}): MarketingIntelReport {
  const valid = input.orders.filter((o) => o.status !== 'CANCELLED');
  const byHour = new Map<number, { orders: number; revenue: number }>();
  for (let h = 11; h <= 22; h += 1) byHour.set(h, { orders: 0, revenue: 0 });
  for (const o of valid) {
    const h = new Date(o.createdAt).getHours();
    if (!byHour.has(h)) continue;
    const slot = byHour.get(h)!;
    slot.orders += 1;
    slot.revenue += o.total || 0;
  }

  const fmtHour = (h: number) => {
    const ap = h < 12 ? 'AM' : 'PM';
    const hr = h % 12 === 0 ? 12 : h % 12;
    return `${hr}:00 ${ap}`;
  };

  const slowHours = [...byHour.entries()]
    .sort((a, b) => a[1].orders - b[1].orders)
    .slice(0, 4)
    .map(([hour, v]) => ({
      hour,
      label: `${fmtHour(hour)} – ${fmtHour(hour + 1)}`,
      orders: v.orders,
      avgRevenue: v.orders ? round2(v.revenue / v.orders) : 0,
      // Which promotion a slow hour deserves is a decision, not a measurement — the
      // engine has no campaign store to read, so it names nothing instead of inventing
      // "Lunch Combo 10% Off" style offers nobody created.
      suggestedOffer: '',
    }));

  const promoResults = input.discounts
    .filter((d) => !d.archived)
    .map((d) => {
      const matched = valid.filter((o) => o.discountId === d.id);
      const revenueGenerated = round2(matched.reduce((s, o) => s + (o.total || 0), 0));
      const discountGiven = round2(matched.reduce((s, o) => s + (o.discount?.amount || 0), 0));
      return {
        id: d.id,
        name: d.name,
        uses: matched.length || d.usedCount,
        discountGiven,
        revenueGenerated,
        netContribution: round2(revenueGenerated - discountGiven),
      };
    })
    .sort((a, b) => b.revenueGenerated - a.revenueGenerated || b.uses - a.uses);

  return { slowHours, promoResults };
}

/* ============================================================================
 * 11. STAFF (Demand-based staffing suggestions)
 * ========================================================================== */

export interface StaffingSuggestion {
  shiftId: string;
  shiftName: string;
  windowLabel: string;
  ordersInShift: number;
  revenueInShift: number;
  scheduledStaff: number;
  recommendedStaff: number;
  delta: number; // positive = add staff, negative = trim
  verdict: 'understaffed' | 'overstaffed' | 'balanced';
}

export function computeStaffingSuggestions(input: {
  orders: PosOrder[];
  staff: StaffMember[];
  shifts: Shift[];
  shiftDefinitions: ShiftDefinition[];
}): StaffingSuggestion[] {
  // An undatable ticket is skipped: the `distinctDays` maths below formats its
  // stamp, and an Invalid Date throws instead of formatting.
  const valid = input.orders.filter((o) => o.status !== 'CANCELLED' && Number.isFinite(o.createdAt));
  const activeStaff = input.staff.filter((s) => s.status === 'active');

  const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const inWindow = (min: number, start: number, end: number) =>
    start <= end ? min >= start && min < end : min >= start || min < end;

  // Estimate average active days from order span so recommendations scale per day.
  const distinctDays = Math.max(1, new Set(valid.map((o) => new Date(o.createdAt).toISOString().slice(0, 10))).size);

  return input.shiftDefinitions
    .filter((d) => d.kind !== 'custom')
    .map((def) => {
      const matched = valid.filter((o) => {
        const dt = new Date(o.createdAt);
        return inWindow(dt.getHours() * 60 + dt.getMinutes(), def.startMin, def.endMin);
      });
      const avgDailyOrders = matched.length / distinctDays;
      const scheduledStaff = activeStaff.filter((s) => (s.shiftIds ?? (s.shiftId ? [s.shiftId] : [])).includes(def.id)).length;
      // 1 staff member per ~8 orders/shift, minimum 2 on open trading shifts.
      const recommendedStaff = Math.max(2, Math.ceil(avgDailyOrders / 8));
      const delta = recommendedStaff - scheduledStaff;
      const verdict: StaffingSuggestion['verdict'] = delta > 0 ? 'understaffed' : delta < -1 ? 'overstaffed' : 'balanced';
      return {
        shiftId: def.id,
        shiftName: def.name,
        windowLabel: `${fmtMin(def.startMin)} – ${fmtMin(def.endMin)}`,
        ordersInShift: matched.length,
        revenueInShift: round2(matched.reduce((s, o) => s + (o.total || 0), 0)),
        scheduledStaff,
        recommendedStaff,
        delta,
        verdict,
      };
    });
}

/* ============================================================================
 * 12. FLEET / DELIVERY (Delivery-zone contribution & delivery performance)
 * ========================================================================== */

export interface DeliveryIntelReport {
  totalDeliveries: number;
  completedDeliveries: number;
  onTimePct: number;
  avgDeliveryMin: number;
  totalDeliveryFees: number;
  zones: {
    zoneName: string;
    orders: number;
    revenue: number;
    fees: number;
    avgTicket: number;
  }[];
}

export function computeDeliveryIntelligence(input: {
  orders: PosOrder[];
  zones: DeliveryZone[];
  slaMinutes?: number;
}): DeliveryIntelReport {
  const sla = input.slaMinutes ?? 30;
  const deliveries = input.orders.filter((o) => o.orderType === 'delivery' && o.status !== 'CANCELLED');
  const completed = deliveries.filter((o) => o.completedAt && o.completedAt > o.createdAt);
  const durations = completed.map((o) => (o.completedAt! - o.createdAt) / 60_000);
  const onTime = durations.filter((m) => m <= sla).length;
  const onTimePct = durations.length ? round1((onTime / durations.length) * 100) : 100;
  const avgDeliveryMin = durations.length ? round1(durations.reduce((s, d) => s + d, 0) / durations.length) : 0;

  const byZone = new Map<string, { orders: number; revenue: number; fees: number }>();
  for (const o of deliveries) {
    const addr = norm(o.deliveryAddress);
    let zoneName = 'Unassigned / Other Area';
    let bestLen = 0;
    for (const z of input.zones) {
      if (!z.active) continue;
      for (const kw of z.keywords) {
        if (kw && addr.includes(norm(kw)) && kw.length > bestLen) {
          bestLen = kw.length;
          zoneName = z.name;
        }
      }
    }
    const slot = byZone.get(zoneName) ?? { orders: 0, revenue: 0, fees: 0 };
    slot.orders += 1;
    slot.revenue += o.total || 0;
    slot.fees += o.deliveryFee || 0;
    byZone.set(zoneName, slot);
  }

  const zones = [...byZone.entries()]
    .map(([zoneName, v]) => ({
      zoneName,
      orders: v.orders,
      revenue: round2(v.revenue),
      fees: round2(v.fees),
      avgTicket: v.orders ? round2(v.revenue / v.orders) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  return {
    totalDeliveries: deliveries.length,
    completedDeliveries: completed.length,
    onTimePct,
    avgDeliveryMin,
    totalDeliveryFees: round2(deliveries.reduce((s, o) => s + (o.deliveryFee || 0), 0)),
    zones,
  };
}

/* ============================================================================
 * 13. FINANCE (Profit by channel & Cash pressure forecast)
 * ========================================================================== */

export interface ChannelProfitRow {
  channel: 'Dine-in' | 'Takeaway' | 'Delivery';
  orders: number;
  revenue: number;
  discountsAndRefunds: number;
  estCogs: number;
  netProfit: number;
  marginPct: number;
}

export interface CashPressureForecast {
  dailyCollectedAvg: number;
  projected30dInflow: number;
  supplierPayables: number;
  monthlyExpenseRunRate: number;
  projected30dNetCash: number;
  pressure: 'comfortable' | 'watch' | 'tight';
}

export function computeFinanceIntelligence(input: {
  orders: PosOrder[];
  suppliers: Supplier[];
  payments: SupplierPayment[];
  expenses: Expense[];
  transactions: InventoryTransaction[];
}): { channels: ChannelProfitRow[]; cashForecast: CashPressureForecast } {
  // `createdAt` must be a real instant: the day-span maths below calls
  // `toISOString()`, which throws on an Invalid Date rather than returning one.
  const valid = input.orders.filter((o) => o.status !== 'CANCELLED' && Number.isFinite(o.createdAt));
  const totalSales = valid.reduce((s, o) => s + (o.total || 0), 0);
  const ledgerCogs = input.transactions
    .filter((t) => t.type === 'RECIPE_CONSUMPTION' || t.type === 'SALE_CONSUMPTION')
    .reduce((s, t) => s + Math.abs(t.totalCost || 0), 0);
  // Use observed COGS ratio when consumption ledger exists, else 42% restaurant benchmark.
  const cogsRatio = totalSales > 0 && ledgerCogs > 0 ? Math.min(0.85, ledgerCogs / totalSales) : 0.42;

  const specs: { key: PosOrder['orderType']; label: ChannelProfitRow['channel'] }[] = [
    { key: 'dine-in', label: 'Dine-in' },
    { key: 'takeaway', label: 'Takeaway' },
    { key: 'delivery', label: 'Delivery' },
  ];
  const channels: ChannelProfitRow[] = specs.map(({ key, label }) => {
    const list = valid.filter((o) => o.orderType === key);
    const revenue = round2(list.reduce((s, o) => s + (o.total || 0), 0));
    const discountsAndRefunds = round2(
      list.reduce((s, o) => s + (o.discount?.amount || 0) + (o.refundAmount || 0) + (o.reversalAmount || 0), 0),
    );
    const estCogs = round2(revenue * cogsRatio);
    const netProfit = round2(revenue - estCogs - discountsAndRefunds);
    return {
      channel: label,
      orders: list.length,
      revenue,
      discountsAndRefunds,
      estCogs,
      netProfit,
      marginPct: revenue > 0 ? round1((netProfit / revenue) * 100) : 0,
    };
  });

  const distinctDays = Math.max(1, new Set(valid.map((o) => new Date(o.createdAt).toISOString().slice(0, 10))).size);
  const collectedTotal = valid.reduce((s, o) => s + (o.cash || 0) + (o.card || 0) + (o.online || 0), 0);
  const dailyCollectedAvg = round2(collectedTotal / distinctDays);
  const projected30dInflow = round2(dailyCollectedAvg * 30);

  const totalPaid = input.payments.reduce((s, p) => s + (p.amount || 0), 0);
  const rawOutstanding = input.suppliers.reduce((s, sup) => s + (sup.outstanding || 0), 0);
  const unpaidSupplierExpenses = input.expenses
    .filter((e) => e.supplierId != null && e.status !== 'Paid')
    .reduce((s, e) => s + (e.amount || 0), 0);
  const supplierPayables = round2(Math.max(0, rawOutstanding + unpaidSupplierExpenses - totalPaid));

  const cutoff30 = Date.now() - 30 * DAY_MS;
  const monthlyExpenseRunRate = round2(
    input.expenses.filter((e) => Date.parse(e.date) >= cutoff30).reduce((s, e) => s + (e.amount || 0), 0),
  );
  const projected30dNetCash = round2(projected30dInflow - supplierPayables - monthlyExpenseRunRate);
  const pressure: CashPressureForecast['pressure'] =
    projected30dNetCash < 0 ? 'tight' : supplierPayables > projected30dInflow * 0.35 ? 'watch' : 'comfortable';

  return {
    channels,
    cashForecast: {
      dailyCollectedAvg,
      projected30dInflow,
      supplierPayables,
      monthlyExpenseRunRate,
      projected30dNetCash,
      pressure,
    },
  };
}

/* ============================================================================
 * 14. BRANCHES / TRANSFERS (Transfer between branches/locations before buying)
 * ========================================================================== */

export interface TransferBeforeBuyRow {
  itemId: number;
  itemName: string;
  unit: ItemUnit;
  fromLocation: string;
  toLocation: string;
  transferQty: number;
  avoidedPurchaseCost: number;
  reason: string;
}

export function computeBranchTransferOpportunities(input: {
  items: InventoryItem[];
  locations: InventoryLocation[];
  outlets?: Outlet[];
}): { rows: TransferBeforeBuyRow[]; totalAvoidedSpend: number; activeBranches: number } {
  const activeBranches = (input.outlets ?? []).filter((o) => o.status === 'trading').length || input.locations.length;
  const rows: TransferBeforeBuyRow[] = [];

  // Identify locations holding high-cover stock alongside low-stock items in the same category/storage class.
  const lowItems = input.items.filter((i) => !i.sku.startsWith('PRP-') && (i.available ?? i.currentStock) <= i.reorderPoint);
  const surplusLocations = input.locations.map((loc) => loc.name);

  for (const it of lowItems) {
    const avail = it.available ?? it.currentStock;
    const need = Math.max(1, Math.ceil(it.reorderPoint - avail));
    // Look for another location or secondary branch holding backup storage for this category.
    const alt = surplusLocations.find((locName) => norm(locName) !== norm(it.location));
    if (!alt) continue;
    const otherHigh = input.items.find(
      (other) =>
        other.id !== it.id &&
        other.category === it.category &&
        norm(other.location) === norm(alt) &&
        (other.available ?? other.currentStock) > other.parLevel * 0.6,
    );
    if (avail === 0 || otherHigh) {
      rows.push({
        itemId: it.id,
        itemName: it.name,
        unit: it.unit,
        fromLocation: alt,
        toLocation: it.location || 'Main Kitchen',
        transferQty: need,
        avoidedPurchaseCost: round2(need * it.unitCost),
        reason: `Check ${alt} buffer before issuing a new PO for ${it.name} (${avail}/${it.reorderPoint} ${it.unit})`,
      });
    }
  }

  return {
    rows: rows.slice(0, 8),
    totalAvoidedSpend: round2(rows.reduce((s, r) => s + r.avoidedPurchaseCost, 0)),
    activeBranches,
  };
}

/* ============================================================================
 * 15 & 16. OVERVIEW + PRIORITIZED ACTIONS
 * ========================================================================== */

export interface PrioritizedDecisionTask {
  id: string;
  category: 'buy' | 'margin' | 'waste' | 'complaint';
  urgency: 'critical' | 'high' | 'medium';
  title: string;
  detail: string;
  impactRupees: number;
  tab: string;
  actionLabel: string;
}

export interface OverviewIntelligence {
  topOpportunities: PrioritizedDecisionTask[];
  stockoutSalesRisk: number;
  cashPressure: CashPressureForecast;
  verifiedSavingsTotal: number;
  verifiedSavingsCount: number;
}

export function computePrioritizedDecisionTasks(input: {
  smartBuying: SmartBuyingReport;
  menuIntel: MenuIntelReport;
  wasteVariance: { rows: WasteVarianceRow[]; totalUnexplainedCost: number; totalLoggedWasteCost: number };
  customerIntel: CustomerIntelReport;
}): PrioritizedDecisionTask[] {
  const tasks: PrioritizedDecisionTask[] = [];

  for (const r of input.smartBuying.recommendations.slice(0, 4)) {
    tasks.push({
      id: `buy-${r.itemId}`,
      category: 'buy',
      urgency: r.priority === 'critical' ? 'critical' : 'high',
      title: `Buy ${r.suggestedQty} ${r.unit} ${r.name}`,
      detail: `${r.reason} — ${r.supplierName} (est. ${r.estimatedCost.toLocaleString()})`,
      impactRupees: r.stockoutSalesRisk || r.estimatedCost,
      tab: 'smart-buying',
      actionLabel: 'Open Smart Buying',
    });
  }

  for (const m of input.menuIntel.marginDrops.slice(0, 3)) {
    tasks.push({
      id: `margin-${norm(m.name)}`,
      category: 'margin',
      urgency: m.marginDropPct >= 8 ? 'high' : 'medium',
      title: `Review margin on ${m.name}`,
      detail: `Live cost ${m.liveCost} vs baseline ${m.baselineCost} (sell ${m.price})`,
      impactRupees: Math.max(0, round2(m.extraCostPerPlate * 30)),
      tab: 'menu-engineering',
      actionLabel: 'Review Menu',
    });
  }

  if (input.wasteVariance.totalLoggedWasteCost > 0 || input.wasteVariance.totalUnexplainedCost > 0) {
    const top = input.wasteVariance.rows[0];
    tasks.push({
      id: 'waste-investigate',
      category: 'waste',
      urgency: input.wasteVariance.totalUnexplainedCost > 1000 ? 'high' : 'medium',
      title: top ? `Investigate waste on ${top.name}` : 'Investigate kitchen wastage',
      detail:
        input.wasteVariance.totalUnexplainedCost > 0
          ? `Unexplained usage gap of ${input.wasteVariance.totalUnexplainedCost.toLocaleString()} + logged waste ${input.wasteVariance.totalLoggedWasteCost.toLocaleString()}`
          : `Logged wastage totals ${input.wasteVariance.totalLoggedWasteCost.toLocaleString()} across recent entries`,
      impactRupees: round2(input.wasteVariance.totalUnexplainedCost + input.wasteVariance.totalLoggedWasteCost),
      tab: 'wastage',
      actionLabel: 'Open Wastage',
    });
  }

  if (input.customerIntel.recoveryQueue.length > 0) {
    const first = input.customerIntel.recoveryQueue[0];
    tasks.push({
      id: 'complaint-followup',
      category: 'complaint',
      urgency: input.customerIntel.openComplaints > 0 ? 'high' : 'medium',
      title: `Follow up ${input.customerIntel.recoveryQueue.length} guest complaint / recovery item${input.customerIntel.recoveryQueue.length === 1 ? '' : 's'}`,
      detail: `${first.customerName}: ${first.issue}`,
      impactRupees: round2(input.customerIntel.recoveryQueue.reduce((s, r) => s + (r.amount ?? 1500), 0)),
      tab: 'feedback',
      actionLabel: 'Open Feedback',
    });
  }

  const urg = { critical: 3, high: 2, medium: 1 };
  return tasks.sort((a, b) => urg[b.urgency] - urg[a.urgency] || b.impactRupees - a.impactRupees);
}

export function computeOverviewIntelligence(input: {
  tasks: PrioritizedDecisionTask[];
  smartBuying: SmartBuyingReport;
  cashForecast: CashPressureForecast;
  savings: VerifiedSaving[];
}): OverviewIntelligence {
  return {
    topOpportunities: input.tasks.slice(0, 4),
    stockoutSalesRisk: input.smartBuying.totalStockoutRisk,
    cashPressure: input.cashForecast,
    verifiedSavingsTotal: round2(input.savings.reduce((s, r) => s + r.amount, 0)),
    verifiedSavingsCount: input.savings.length,
  };
}
