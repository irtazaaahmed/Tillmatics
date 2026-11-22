'use client';

// Shared, real-time Inventory data store.
//
// Single source of truth for the whole Inventory module (Stock Levels,
// Suppliers, Procurement, Receiving, Expenses, Wastage, Low Stock). Every tab
// reads and writes the exact same records through a tiny framework-agnostic
// external store (subscribe / getSnapshot) consumed via React's
// `useSyncExternalStore`, so a stock adjustment on one tab instantly updates
// the Low Stock view, an incoming receipt bumps stock levels, and logging
// wastage deducts from the same item — all without prop drilling.

import { useMemo, useSyncExternalStore } from 'react';
import {
  authorize,
  authorizeSeparation,
  getCurrentActor,
  type InventoryPermission,
} from '@/lib/inventory-permissions';
import { getCurrency, setNotifications, type PosNotification } from '@/lib/pos-store';
import { logActivity } from '@/lib/audit-store';
import { actorName } from '@/lib/session-store';
import { formatCurrency } from '@/lib/payment-logic';

/* ---------------------------------- Types --------------------------------- */

export type ItemCategory =
  | 'Produce'
  | 'Meat'
  | 'Dairy'
  | 'Dry Goods'
  | 'Beverages'
  | 'Cleaning'
  | 'Equipment'
  | 'Spices';

export type ItemUnit =
  | 'kg'
  | 'ltr'
  | 'L'
  | 'other'
  | 'pcs'
  | 'g'
  | 'ml'
  | 'box'
  | 'pack'
  | 'mg'
  | 'oz'
  | 'lb'
  | 'gal'
  | 'floz'
  | 'dozen'
  | 'bottle'
  | 'can'
  | 'jar'
  | 'bag'
  | 'roll'
  | 'sheet'
  | 'bunch'
  | 'tray'
  | 'crate'
  | 'portion';

export type ItemStatus = 'In Stock' | 'Low Stock' | 'Out of Stock' | 'Expired';

/**
 * Whether an item is only ever consumed inside recipes (`Ingredient`, cost
 * only) or is bought and re-sold to customers (`Purchasable`, has a sell price
 * and can be surfaced at the till). This drives both the Add/Edit Item form and
 * how the item shows up downstream (recipe picker vs. cashier catalogue).
 */
export type ItemType = 'Ingredient' | 'Purchasable';

export interface InventoryItem {
  id: number;
  sku: string;
  name: string;
  category: ItemCategory;
  unit: ItemUnit;
  /** Physical on-hand = Σ open-batch qtyRemaining. Kept in lock-step with `onHand`. */
  currentStock: number;
  /**
   * Rule 13 derived balance — always recomputed from the batch ledger by
   * `recalcItemBalance`, never edited directly. `available` is what drives
   * low-stock / reorder indicators; `currentStock` stays equal to `onHand`.
   */
  onHand?: number;
  reserved?: number;
  allocated?: number;
  quarantined?: number;
  available?: number;
  parLevel: number;
  reorderPoint: number;
  unitCost: number;
  totalValue: number;
  preferredSupplierId: number;
  location: string;
  expiryDate: string | null;
  lastUpdated: string;
  status: ItemStatus;
  notes: string;
  /** Ingredient (cost only) vs. Purchasable (bought & sold to customers). */
  itemType: ItemType;
  /** Customer-facing sell price; only meaningful for Purchasable items. */
  sellPrice: number | null;
  /** When true (and Purchasable), the item is offered on the POS/cashier. */
  visibleInPos: boolean;
  /**
   * Legacy field — the approval gate was removed at the user's request. Every
   * item is 'Approved' and nothing sets 'Pending' or 'Rejected' anymore.
   */
  approvalStatus?: 'Pending' | 'Approved' | 'Rejected';
  /** Who approved or rejected the item (audit trail). */
  approvedBy?: string;
  /** ISO timestamp of when the item was approved or rejected. */
  approvedAt?: string;
}

export interface Supplier {
  id: number;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  address: string;
  rating: number;
  paymentTerms: string;
  leadTime: number;
  categories: string[];
  active: boolean;
  totalOrders: number;
  totalSpend: number;
  /** Amount billed-but-unpaid. Rises when goods are received against this supplier. */
  outstanding: number;
  /**
   * Owner-set ceiling for how much this supplier may be owed at once. A new PO
   * is checked against `outstanding + poAmount` before it can be confirmed.
   * `0` means no limit is set (e.g. prepaid suppliers) — credit is never blocked.
   */
  creditLimit: number;
}

export type PaymentMethod = 'Cash' | 'Bank Transfer' | 'Cheque' | 'Card';

/**
 * A payment the owner records against a supplier. Optionally earmarked against
 * one or more receiving logs (GRNs) it settles. Credited on the supplier ledger
 * and subtracted from the supplier's outstanding balance.
 */
export interface SupplierPayment {
  id: number;
  supplierId: number;
  amount: number;
  method: PaymentMethod;
  date: string;
  /**
   * Exact moment the receipt was recorded (ISO timestamp). Used to lock a
   * receipt from edits/deletion 5 minutes after it was generated. Optional so
   * historical/seeded payments (which have none) are treated as already locked.
   */
  createdAt?: string;
  reference: string;
  /** Receiving-log ids this payment is earmarked against (may be empty). */
  linkedReceiptIds: number[];
  /** Exact purchase line this payment settles first (PO + item), when known. */
  poId?: number | null;
  itemId?: number | null;
  notes: string;
}

/**
 * A Restock Request is the FRONT of the procurement chain — the demand signal
 * raised before any Purchase Order exists. It records that an item needs to be
 * bought (from a low-stock alert, a manual request, or a newly-added item),
 * carries its own status flow, and — once converted — links FORWARD to the PO
 * it spawned (`purchaseOrderId`). Every downstream record (PO → GRN → Batch →
 * ledger) then carries `restockRequestId` back to here, so the whole chain is
 * navigable in both directions by stable id.
 */
export type RestockStatus =
  | 'Requested'
  | 'Approved'
  | 'Ordered'
  | 'Partially Received'
  | 'Received'
  | 'Over Fulfilled'
  | 'Closed with Shortfall'
  | 'Cancelled';

/** Why a restock request was raised. */
export type RestockReason = 'Low Stock' | 'Manual' | 'New Item';

export interface RestockRequest {
  id: number;
  requestNumber: string;
  itemId: number;
  itemName: string;
  qtyRequested: number;
  unit: string;
  /** Estimated unit cost at request time (from the item's stored cost). */
  estUnitCost: number;
  reason: RestockReason;
  status: RestockStatus;
  /** Preferred supplier carried through to the PO when converted. */
  supplierId: number;
  createdAt: string;
  createdBy: string;
  notes: string;
  /** Forward link: the PO this request was converted into (null until ordered). */
  purchaseOrderId: number | null;
  /** Idempotency guard — a request with the same key is never created twice. */
  sourceKey?: string;
}

export type POStatus =
  | 'Draft'
  | 'Sent'
  | 'Acknowledged'
  | 'Partially Received'
  | 'Received'
  | 'Over Received'
  | 'Cancelled';

export interface POItem {
  itemId: number;
  itemName: string;
  qtyOrdered: number;
  /** Cumulative ACCEPTED quantity, net of returns — the derived value every
      existing received/return/status calculation reads. Kept in lock-step with
      `qtyAccepted`. */
  qtyReceived: number;
  /**
   * Establishing the ACCEPTED basis (distinct from Demanded):
   * units the supplier PHYSICALLY delivered across every receipt (accepted +
   * rejected). A historical fact — never rolled back by returns.
   */
  qtyDelivered?: number;
  /**
   * Units ACCEPTED into stock, net of supplies returned to the supplier. THE
   * accepted-basis number every return / due / bill / wastage calculation must
   * derive from — never from qtyOrdered (demand). Mirrored by `qtyReceived`.
   */
  qtyAccepted?: number;
  unitCost: number;
  total: number;
  /**
   * Rule 17 — pending quantity the supplier can no longer deliver, cancelled and
   * closed off. Outstanding/pending = qtyOrdered − qtyReceived − qtyCancelled.
   * Cancelling pending NEVER reverses stock already received (received batches
   * are preserved). Defaults to 0.
   */
  qtyCancelled?: number;
  /** Why the remaining quantity was closed (rule 17), and when. */
  closureReason?: string;
  closedAt?: string;
}

export interface PurchaseOrder {
  id: number;
  poNumber: string;
  supplierId: number;
  items: POItem[];
  status: POStatus;
  totalCost: number;
  createdAt: string;
  expectedDelivery: string;
  notes: string;
  /** How this demand was raised: restocking an existing item, or procuring a
   *  newly-added item. Drives the batch tag shown in the procurement table. */
  kind?: 'restock' | 'new';
  /** Back-link to the Restock Request that spawned this PO (null for ad-hoc POs). */
  restockRequestId?: number | null;
  /** Set true by a receipt that delivered MORE than was ordered (over-receipt). */
  overReceived?: boolean;
  /** When an authorized user reopened this PO after it was Fully Received, so
   *  further receipts can be logged against it. Presence marks the audit trail. */
  reopenedAt?: string;
  reopenedBy?: string;
  /** Rule 16 — ordered-quantity amendment history (never destructive). */
  amendments?: POAmendment[];
  /** Rule 19 — optimistic-locking version. Bumped on every mutation so a stale
   *  writer (double-click / concurrent user) is rejected instead of clobbering. */
  version?: number;
}

/** Rule 16 — a single logged amendment to a PO's ordered quantities. */
export interface POAmendment {
  id: number;
  at: string;
  by: string;
  /** Supervisor who approved the amendment (required for approved/sent POs). */
  approvedBy?: string | null;
  reason: string;
  lines: { itemId: number; itemName: string; fromOrdered: number; toOrdered: number }[];
}

export interface ReceivedItem {
  itemId: number;
  itemName: string;
  /** Actual physical quantity delivered (never silently reduced to the order). */
  qtyReceived: number;
  /** Units accepted into stock = qtyReceived − qtyRejected. The batch uses this. */
  qtyAccepted?: number;
  /** Excess / faulty units rejected or returned to the supplier (not stocked). */
  qtyRejected?: number;
  unitCost: number;
  condition: 'Good' | 'Damaged';
  /** Forward link: the stock batch created from this received line. */
  batchId?: number | null;
}

export interface ReceivingLog {
  id: number;
  receiptNumber: string;
  poId: number | null;
  supplierId: number;
  dateReceived: string;
  items: ReceivedItem[];
  condition: 'Good' | 'Damaged' | 'Partial';
  receivedBy: string;
  notes: string;
  /** Back-link up the chain: the restock request this receipt ultimately serves. */
  restockRequestId?: number | null;
  /** True when this receipt was corrected after the fact (see correctReceipt). */
  corrected?: boolean;
  /**
   * When true, Damaged lines on this receipt were added to stock but LEFT OUT of
   * the supplier payable at accrual time. Persisted so any derived billing (e.g.
   * the Procurement tab) can reproduce the exact payable and stay in lock-step
   * with the supplier's outstanding balance.
   */
  excludeDamagedFromPayable?: boolean;
}

/**
 * A logged delivery attempt that did NOT result in an inventory receipt — the
 * "receiving nothing" case (nothing turned up, everything was rejected at the
 * door, wrong goods, driver no-show, etc.). It records the supplier's account of
 * the visit for the audit trail WITHOUT creating a GRN, a stock batch, or moving
 * any stock, and WITHOUT touching the linked PO's status (it stays pending). It
 * is deliberately NOT a `ReceivingLog`, so nothing downstream treats it as
 * received goods.
 */
export interface DeliveryAttempt {
  id: number;
  attemptNumber: string;
  /** Linked PO (kept pending), or null for an ad-hoc supplier visit. */
  poId: number | null;
  supplierId: number;
  date: string;
  recordedBy: string;
  /** Supplier / receiver notes explaining why nothing was received. */
  notes: string;
  /** Exact moment the attempt was logged (ISO timestamp). */
  createdAt: string;
}

/**
 * Pickable expense categories: the finance list first, then the eight this store has
 * always accepted so rows written before this change — and the `Payroll` line each payroll
 * run posts — keep working. Any other string is legal, because a custom category becomes a
 * selectable one the moment a line uses it; that is why no new store field is needed for one.
 */
export const EXPENSE_CATEGORIES = [
  'Electricity Bills',
  'Gas Bills',
  'Water Bills',
  'Internet Bills',
  'Rent',
  'Maintenance and Repairs',
  'Cleaning Supplies',
  'Transportation',
  'Fuel',
  'Packaging',
  'Marketing and Advertising',
  'Office Supplies',
  'Equipment',
  'Staff Welfare',
  'Government Fees and Taxes',
  'Miscellaneous Expenses',
  'Utilities',
  'Supplies',
  'Maintenance',
  'Marketing',
  'Payroll',
  'Insurance',
  'Other',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number] | (string & {});

/**
 * A managed expense picklist entry. Retiring one hides it from the picker while
 * every line already written against it keeps its name, so history never moves.
 */
export interface ExpenseCategoryDef {
  name: string;
  active: boolean;
}

/** The picklist a device starts with: the compile-time list, all live. */
export const seedExpenseCategories = (): ExpenseCategoryDef[] =>
  EXPENSE_CATEGORIES.map((name) => ({ name, active: true }));

/** Payment status. Non-paid, supplier-linked expenses add to that supplier's outstanding. */
export type ExpenseStatus = 'Paid' | 'Pending' | 'Overdue';

export interface Expense {
  id: number;
  date: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  paymentMethod: 'Cash' | 'Card' | 'Bank Transfer' | 'Check';
  approvedBy: string;
  vendor: string;
  /** Optional supplier link. Linked expenses roll into that supplier's billed / outstanding balance. */
  supplierId?: number | null;
  status: ExpenseStatus;
}

/**
 * A movement in the petty float — the cash box, not the till drawer.
 *
 * A Payout also writes an ordinary Expense line, because that is the same money
 * seen twice: the float records where the note left, the expense records what it
 * bought. Keeping one write behind the other is what stops the P&L counting a
 * carton of milk twice, and it is why a payout's amount is never editable here —
 * correcting one means deleting the movement, which takes its expense line with
 * it, and logging it again.
 */
export interface PettyMovement {
  id: number;
  date: string;
  kind: 'Opening' | 'Top-up' | 'Payout';
  /** Always positive; `kind` carries the direction. */
  amount: number;
  description: string;
  /** Category a payout posts under; defaults to 'Petty cash'. */
  category?: string;
  vendor?: string;
  by: string;
  /** The expense line this payout posted, so deleting the movement can undo it. */
  expenseId?: number | null;
}

/**
 * A declared bank credit for a period's card and online volume. There is no bank
 * feed in this app, so the credit is typed in by the owner and the screen's job
 * is to show how far it sits from what the volume and the MDR say it should be.
 */
export interface BankSettlement {
  id: number;
  /** Inclusive ISO day window the credit covers. */
  from: string;
  to: string;
  bank: string;
  reference: string;
  /** What the bank actually paid in. */
  credited: number;
  /** Merchant discount rate charged on the volume, as a percent. */
  mdrPct: number;
  note?: string;
  declaredAt: string;
  by: string;
}

export type WastageReason =
  | 'Expired'
  | 'Damaged'
  | 'Spillage'
  | 'Overproduction'
  | 'Theft/Loss'
  | 'Staff Meal/Comp'
  | 'Other';

/** The single reason whose cost is tracked separately from true wastage. */
export const COMP_REASON: WastageReason = 'Staff Meal/Comp';

export const WASTAGE_REASONS: WastageReason[] = [
  'Expired',
  'Damaged',
  'Spillage',
  'Overproduction',
  'Theft/Loss',
  'Staff Meal/Comp',
  'Other',
];

/**
 * A single received lot of a stock item, each with its own cost and expiry.
 * Stock on hand for an item equals the sum of `qtyRemaining` across its open
 * batches, and deductions (wastage, sales) consume the oldest batch first
 * (FIFO) so cost impact is booked against the actual lot being used up.
 */
export interface ItemBatch {
  id: number;
  itemId: number;
  batchNo: string;
  receivedDate: string;
  expiryDate: string | null;
  qtyReceived: number;
  qtyRemaining: number;
  /** Landed cost per unit for this specific lot. */
  unitCost: number;
  /** Back-links up the chain (null for seed/opening/adjustment lots). */
  sourceReceiptId?: number | null;
  poId?: number | null;
  restockRequestId?: number | null;
  /** Received in damaged condition (carried through from the receipt line). */
  damaged?: boolean;
  /**
   * Spec §2/§6 — receiving lifecycle of the lot itself, distinct from the
   * consumption lifecycle (Sealed/Open/Closed) derived in the UI:
   *   • `Pending`            — placeholder booked when the PO was raised. Carries
   *                            the demanded qty but 0 on-hand, so it is excluded
   *                            from stock value/available until the GRN confirms.
   *   • `Partially Received` — some units confirmed, PO left open for a top-up.
   *   • `Received`           — fully confirmed; qty and value are locked in.
   * Absent = a legacy/seed/adjustment lot that is effectively `Received`.
   */
  receiptStatus?: 'Pending' | 'Partially Received' | 'Received';
  /**
   * Demanded qty for this lot, ADJUSTED to the accepted basis at GRN time:
   * minus the shortfall on short deliveries, plus the surplus on
   * over-deliveries — so a full batch return always returns exactly what was
   * accepted (never the PO's original ordered quantity).
   */
  demandedQty?: number;
  /**
   * Rule 13 encumbrances — portions of `qtyRemaining` (physical on-hand) that
   * are NOT freely available. All default to 0. `available` is always derived,
   * never stored: available = qtyRemaining − reserved − allocated − quarantined.
   */
  /** Committed to open sale orders / holds but not yet consumed. */
  reserved?: number;
  /** Earmarked for in-flight transfers / production draws. */
  allocated?: number;
  /** On hold and not sellable (damaged, QA hold, expired-pending-writeoff). */
  quarantined?: number;
  /**
   * Rule 15 — editable batch metadata. These may be changed directly (with an
   * audit trail); QUANTITY may NOT — it only moves through a typed adjustment
   * (GRN correction, return, damage, stock-count, transfer, consumption reversal).
   */
  supplierLotNumber?: string;
  /** Storage location for this lot (rule 15 editable metadata). */
  location?: string;
  /** Rule 19 — optimistic-locking version, bumped on every batch mutation. */
  version?: number;
}

/** Rule 15 — one audited change to a batch's editable metadata. */
export interface BatchEdit {
  id: number;
  batchId: number;
  at: string;
  by: string;
  field: 'expiryDate' | 'supplierLotNumber' | 'location';
  from: string | null;
  to: string | null;
  reason: string;
}

/**
 * Rule 15 — the only ways a batch's QUANTITY may change. A raw edit is never
 * allowed; every quantity movement is one of these typed adjustments and each
 * carries a reason and maps to an inventory-ledger transaction type.
 */
export type BatchAdjustmentType =
  | 'GRN Correction'
  | 'Return to Supplier'
  | 'Damage Adjustment'
  | 'Stock-count Adjustment'
  | 'Transfer'
  | 'Consumption Reversal';

/** Rule 18 — how a supplier return is being settled. */
export type ReturnResolution = 'Credit' | 'Replacement';

/** Rule 18 — lifecycle of a supplier return / its credit or replacement. */
export type ReturnStatus =
  | 'Credit Pending'
  | 'Credit Received'
  | 'Replacement Pending'
  | 'Replaced'
  | 'Closed';

/** Rule 18 — what a return line draws out of its lot. */
export type ReturnLineMode =
  /** Free unused stock only — reserved/allocated holds stay put (classic return). */
  | 'unused'
  /** Everything still physically on hand, releasing reserved/allocated holds as it leaves. */
  | 'remaining'
  /** The whole lot as received — the already-used portion is credited on paper (no stock draw). */
  | 'full'
  /** Only the already-used portion — a paper credit with no stock movement. */
  | 'used';

/** One returned lot within a supplier return, tied to its original batch. */
export interface SupplierReturnLine {
  itemId: number;
  itemName: string;
  /** The batch this stock is drawn back out of (rule 18 references the batch). */
  batchId: number;
  qty: number;
  unitCost: number;
  /** How the line was drawn (defaults to 'unused' for older records). */
  mode?: ReturnLineMode;
  /** Portion of `qty` credited but NOT drawn from stock (already consumed) — 'full' mode only. */
  paperQty?: number;
  /** Condition of the returned goods — tags the return for wastage / supplier sync. */
  condition?: 'Good' | 'Damaged' | 'Expired';
}

/**
 * Rule 18 — a full or partial return of received goods to the supplier. It
 * references the original GRN and batch, reduces available batch quantity via a
 * negative stock transaction, and updates PO / restock reporting WITHOUT
 * deleting the original receipt history. Credit or replacement status is tracked
 * to completion; a replacement delivery creates a new GRN + batch.
 */
export interface SupplierReturn {
  id: number;
  returnNumber: string;
  /** Original GRN this stock came in on (never deleted). */
  receiptId: number;
  receiptNumber: string;
  poId: number | null;
  supplierId: number;
  date: string;
  createdBy: string;
  reason: string;
  lines: SupplierReturnLine[];
  resolution: ReturnResolution;
  status: ReturnStatus;
  /** Value credited back against the supplier payable (Σ qty × unitCost). */
  creditAmount: number;
  /** Forward link to the replacement GRN once the supplier redelivers. */
  replacementReceiptId?: number | null;
  notes: string;
}

/** How much of each batch a wastage entry consumed (for FIFO cost + reversal). */
export interface BatchConsumption {
  batchId: number;
  qty: number;
  unitCost: number;
}

export interface WastageLog {
  id: number;
  date: string;
  itemId: number;
  itemName: string;
  category: string;
  qtyWasted: number;
  unit: string;
  costImpact: number;
  reason: WastageReason;
  reportedBy: string;
  notes: string;
  /** True for "Staff Meal/Comp" — excluded from the wastage cost total. */
  comped: boolean;
  /** FIFO breakdown of the batches this entry drew down (empty for seed rows). */
  consumed: BatchConsumption[];
  /**
   * Supplier claim raised for this wastage (e.g. goods that arrived damaged /
   * short-dated). The `amount` is credited back against that supplier's
   * outstanding payable — reversed if the wastage entry is deleted. Null when
   * the loss was absorbed and not charged back to a supplier.
   */
  claim?: { supplierId: number; amount: number } | null;
  /** Idempotency key — a repeat call with the same key is a no-op. */
  clientRef?: string;
}

export type MovementType =
  | 'Purchase'
  | 'Wastage'
  | 'Manual Adjust'
  | 'Order Deduction'
  | 'Return'
  | 'Production';

export interface StockMovement {
  id: number;
  itemId: number;
  date: string;
  type: MovementType;
  qtyChange: number;
  balanceAfter: number;
  reason: string;
  user: string;
}

/* --------------------- Inventory Transaction Ledger ----------------------- */
//
// The Inventory Transaction Ledger is the centralized, auditable HISTORY layer
// for every stock movement in the module. It does NOT replace the batch ledger:
// batches remain the single source of truth for on-hand quantity and FIFO cost,
// and this ledger records — consistently and traceably — what each movement did
// (how much moved, from/to what balance, at what cost, against which reference).
//
// Every entry is written through `recordInventoryTransaction`, carries a
// reference back to the source operation (receipt / wastage / sale / adjustment)
// and an optional `sourceKey` so the same source operation can never be recorded
// twice.

/** Every kind of stock movement the ledger can represent. */
export type InventoryTxnType =
  | 'OPENING_BALANCE'
  | 'PURCHASE_RECEIPT'
  | 'SALE_CONSUMPTION'
  | 'RECIPE_CONSUMPTION'
  | 'WASTAGE'
  | 'STOCK_ADJUSTMENT_IN'
  | 'STOCK_ADJUSTMENT_OUT'
  | 'STOCK_COUNT_VARIANCE'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'PRODUCTION_IN'
  | 'PRODUCTION_OUT'
  | 'RETURN_TO_SUPPLIER'
  | 'SUPPLIER_CLAIM'
  | 'MANUAL_CORRECTION';

/** What the transaction can be traced back to. */
export type InventoryTxnRefType =
  | 'PurchaseOrder'
  | 'Receipt'
  | 'Wastage'
  | 'Sale'
  | 'Adjustment'
  | 'Return'
  | 'SupplierClaim'
  | 'Transfer'
  | 'Production'
  | 'Opening'
  | 'None';

/** Human-readable labels for each transaction type (used by the ledger view). */
export const INVENTORY_TXN_LABEL: Record<InventoryTxnType, string> = {
  OPENING_BALANCE: 'Opening Balance',
  PURCHASE_RECEIPT: 'Purchase Receipt',
  SALE_CONSUMPTION: 'Sale Consumption',
  RECIPE_CONSUMPTION: 'Recipe Consumption',
  WASTAGE: 'Wastage',
  STOCK_ADJUSTMENT_IN: 'Adjustment In',
  STOCK_ADJUSTMENT_OUT: 'Adjustment Out',
  STOCK_COUNT_VARIANCE: 'Stock Count Variance',
  TRANSFER_IN: 'Transfer In',
  TRANSFER_OUT: 'Transfer Out',
  PRODUCTION_IN: 'Production In',
  PRODUCTION_OUT: 'Production Out',
  RETURN_TO_SUPPLIER: 'Return to Supplier',
  SUPPLIER_CLAIM: 'Supplier Claim',
  MANUAL_CORRECTION: 'Manual Correction',
};

/**
 * A single auditable inventory movement. `quantity` is signed (negative =
 * stock leaving), and `previousBalance`/`newBalance` capture the item's on-hand
 * running balance around this movement so the ledger reads like a bank
 * statement. `batchId` links to the specific lot when the movement is
 * batch-level (null for aggregate / non-batch movements).
 */
export interface InventoryTransaction {
  id: number;
  itemId: number;
  itemName: string;
  batchId: number | null;
  locationId: string | null;
  type: InventoryTxnType;
  quantity: number;
  unit: string;
  unitCost: number;
  totalCost: number;
  previousBalance: number;
  newBalance: number;
  referenceType: InventoryTxnRefType;
  referenceId: string | null;
  reason: string;
  supplierId: number | null;
  userId: string;
  timestamp: string;
  notes: string;
  /** Idempotency guard — a txn with the same sourceKey is never recorded twice. */
  sourceKey?: string;
  /**
   * Explicit lineage links so the ledger row can resolve its full chain
   * (restock → PO → receipt → batch → item) by stable id, never by name. Only
   * populated for movements that originate from the procurement chain.
   */
  chain?: LineageChain;
}

/** Stable-id links tying a record to the rest of the procurement chain. */
export interface LineageChain {
  restockRequestId?: number | null;
  purchaseOrderId?: number | null;
  receiptId?: number | null;
  batchId?: number | null;
  itemId?: number | null;
}

/** The kind of record a lineage lookup is anchored on. */
export type LineageAnchorType =
  | 'restock'
  | 'po'
  | 'receipt'
  | 'batch'
  | 'item'
  | 'transaction';

/** A pointer to one record in the chain — the starting point for resolution. */
export interface LineageAnchor {
  type: LineageAnchorType;
  id: number;
}

/**
 * The fully-resolved procurement chain around an anchor, walked in BOTH
 * directions by stable id: the demand (`request`), the order (`purchaseOrder`),
 * every goods receipt, every stock batch, the item itself, and every ledger
 * transaction that touches the chain. Any hop with no link resolves to `null`
 * / an empty array so a partially-linked (seed) record still renders cleanly.
 */
export interface ResolvedLineage {
  anchor: LineageAnchor;
  request: RestockRequest | null;
  purchaseOrder: PurchaseOrder | null;
  receipts: ReceivingLog[];
  batches: ItemBatch[];
  item: InventoryItem | null;
  transactions: InventoryTransaction[];
}

/* ------------------------------ Audit trail (§23) ------------------------- */

/**
 * Spec §23 — every restricted procurement action writes ONE immutable
 * {@link AuditEvent}. These map 1:1 to the events the spec requires an audit
 * for. Rows are append-only: a reversal (e.g. a correction) is itself a new
 * event, never an edit or delete of an existing one.
 */
export type AuditAction =
  | 'RESTOCK_CREATED'
  | 'PO_CREATED'
  | 'PO_APPROVED'
  | 'PO_AMENDED'
  | 'GRN_CREATED'
  | 'PARTIAL_RECEIPT'
  | 'OVER_RECEIPT_APPROVED'
  | 'DELIVERY_VARIANCE'
  | 'BATCH_CREATED'
  | 'QTY_CORRECTION'
  | 'DAMAGE_OR_REJECTION'
  | 'RETURN_TO_SUPPLIER'
  | 'CANCELLATION'
  | 'STOCK_ADJUSTMENT'
  | 'PAR_LEVEL_SET';

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  RESTOCK_CREATED: 'Restock request created',
  PO_CREATED: 'Purchase order created',
  PO_APPROVED: 'Purchase order approved / sent',
  PO_AMENDED: 'Purchase order amended',
  GRN_CREATED: 'Goods received (GRN)',
  PARTIAL_RECEIPT: 'Partial receipt',
  OVER_RECEIPT_APPROVED: 'Over-receipt approved',
  DELIVERY_VARIANCE: 'Delivery variance (over / short)',
  BATCH_CREATED: 'Batch created',
  QTY_CORRECTION: 'Quantity correction',
  DAMAGE_OR_REJECTION: 'Damage / rejection',
  RETURN_TO_SUPPLIER: 'Return to supplier',
  CANCELLATION: 'Cancellation',
  STOCK_ADJUSTMENT: 'Stock adjustment',
  PAR_LEVEL_SET: 'Par / reorder level set',
};

/** What kind of record an audit event is anchored to (for cross-navigation). */
export type AuditSourceType =
  | 'restock'
  | 'po'
  | 'receipt'
  | 'batch'
  | 'return'
  | 'item'
  | 'supplier';

/**
 * Spec §23 — a single immutable audit event. Stores the old value, new value,
 * numeric difference, reason, the source record it belongs to, the acting user,
 * and both a calendar date and an exact ISO timestamp. `chain` carries the
 * stable-id procurement links so the event stays navigable to every related
 * record without name matching.
 */
export interface AuditEvent {
  id: number;
  action: AuditAction;
  /** One-line plain-English description of what happened. */
  summary: string;
  /** The field/metric that changed, when the event represents a value change. */
  field?: string;
  oldValue: string | number | null;
  newValue: string | number | null;
  /** newValue − oldValue when both are numeric; otherwise null. */
  difference: number | null;
  reason: string;
  /** The record this event belongs to (type + id + human-readable reference). */
  source: { type: AuditSourceType; id: number; ref: string };
  /** Full procurement chain links (by stable id) for cross-navigation. */
  chain?: LineageChain;
  user: string;
  /** Calendar date (YYYY-MM-DD). */
  date: string;
  /** Exact moment the event was recorded (ISO timestamp). */
  timestamp: string;
}

/** A single ingredient line inside a saved recipe (quantity in recipe units). */
export interface RecipeLine {
  itemId: number;
  qty: number;
}

/**
 * A persisted recipe. Recipes are costed live off inventory (see the Recipes
 * screen), but persisting them here lets other parts of the module reason about
 * them — e.g. blocking deletion of an inventory item that an active recipe still
 * depends on, and linking a recipe to the product it is sold as.
 */
export interface InventoryRecipe {
  id: number;
  name: string;
  /** Name of the catalogue product this recipe is sold as (may be empty). */
  linkedProduct: string;
  /**
   * The specific product VARIANT (size/option, e.g. "Small" / "Medium" / "F1")
   * this recipe belongs to. A recipe is keyed by product + variant, so each
   * size consumes its OWN ingredient quantities. Empty string means the product
   * has no variants (a single, size-less product).
   */
  variant: string;
  sellingPrice: number;
  lines: RecipeLine[];
  active: boolean;
}

export interface InventoryState {
  items: InventoryItem[];
  suppliers: Supplier[];
  /** Demand signals at the front of the procurement chain (Restock Requests tab). */
  restockRequests: RestockRequest[];
  purchaseOrders: PurchaseOrder[];
  receipts: ReceivingLog[];
  /** Logged delivery attempts that received nothing (no GRN, no stock impact). */
  deliveryAttempts: DeliveryAttempt[];
  /** Rule 18 — supplier returns raised against received GRNs / batches. */
  returns: SupplierReturn[];
  /** Rule 15 — audit trail of batch-metadata edits. */
  batchEdits: BatchEdit[];
  expenses: Expense[];
  wastage: WastageLog[];
  batches: ItemBatch[];
  movements: StockMovement[];
  /** Centralized auditable movement history (see recordInventoryTransaction). */
  transactions: InventoryTransaction[];
  recipes: InventoryRecipe[];
  payments: SupplierPayment[];
  /**
   * Per-order sale-deduction ledger, keyed by order id. Each entry stores the
   * exact FIFO batch draw a paid order consumed, so a later reversal can put
   * those same quantities back into their original batches.
   */
  saleDeductions: Record<string, SaleDeductionLine[]>;
  /** Physical stock counts (see the Stock Count module). */
  stockCounts: StockCount[];
  /** Thresholds that flag a count line's variance as "significant". */
  stockCountSettings: StockCountSettings;
  /** Physical inventory locations (see the Multi-Location module). */
  locations: InventoryLocation[];
  /** Inter-location stock transfers (see the Stock Transfer module). */
  transfers: StockTransfer[];
  /** Preparation/production recipes (raw ingredients → a prepared output item). */
  productionRecipes: ProductionRecipe[];
  /** Completed production/prep runs (see the Production module). */
  productionBatches: ProductionBatch[];
  /**
   * Rule 23 — the append-only audit trail. Every restricted procurement action
   * (PO create/approve, GRN, correction, return, cancellation, adjustment, …)
   * writes one immutable {@link AuditEvent} here. Rows are NEVER edited or
   * removed; a reversal is itself a new event.
   */
  auditEvents: AuditEvent[];
  /** Managed expense picklist (Finance ▸ Categories). */
  expenseCategories: ExpenseCategoryDef[];
  /** Petty float movements (Finance ▸ Petty Cash). */
  pettyMovements: PettyMovement[];
  /** Declared bank credits for card/online volume (Finance ▸ Settlement). */
  settlements: BankSettlement[];
}

/** Payment-terms string → number of credit days ("Net 30" → 30, "Prepaid" → 0). */
export function termDays(terms: string): number {
  if (/prepaid/i.test(terms)) return 0;
  const m = terms.match(/(\d+)/);
  return m ? Number(m[1]) : 30;
}

/** Add `days` to an ISO date (yyyy-mm-dd) and return an ISO date. */
function addDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/* ------------------------------- Utilities -------------------------------- */

export const LOCATIONS = [
  'Walk-in Fridge',
  'Walk-in Freezer',
  'Dry Storage A',
  'Dry Storage B',
  'Storage C',
  'Bar',
];

export const ITEM_CATEGORIES: ItemCategory[] = [
  'Produce',
  'Meat',
  'Dairy',
  'Dry Goods',
  'Beverages',
  'Cleaning',
  'Equipment',
  'Spices',
];

export const ITEM_UNITS: ItemUnit[] = [
  'kg',
  'g',
  'L',
  'ml',
  'pcs',
  'box',
  'pack',
  'other',
];

const today = () => new Date().toISOString().slice(0, 10);

/** Recompute derived fields (status + totalValue) for a single item. */
export function deriveItem(item: InventoryItem): InventoryItem {
  const totalValue = +(item.currentStock * item.unitCost).toFixed(2);
  let status: ItemStatus;
  if (item.expiryDate && item.expiryDate < today()) status = 'Expired';
  else if (item.currentStock === 0) status = 'Out of Stock';
  else if (item.currentStock <= item.reorderPoint) status = 'Low Stock';
  else status = 'In Stock';
  // Manual / non-batch paths carry no encumbrances: all on-hand is available.
  // Batch-backed mutations override this via `recalcItemBalance`.
  return {
    ...item,
    totalValue,
    status,
    onHand: item.currentStock,
    available: item.currentStock,
    reserved: 0,
    allocated: 0,
    quarantined: 0,
  };
}

/* ------------------------------ Batch helpers ----------------------------- */

/** Whole days from today until `iso` (negative = already past). */
export function daysUntil(iso: string): number {
  const a = new Date(today() + 'T00:00:00').getTime();
  const b = new Date(iso + 'T00:00:00').getTime();
  return Math.round((b - a) / 86_400_000);
}

/**
 * Order batches for consumption: earliest expiry first (undated lots last),
 * tie-broken by received date then id. This is the FIFO order wastage and
 * sales draw stock down in.
 */
export function orderBatchesFifo(batches: ItemBatch[]): ItemBatch[] {
  return [...batches].sort((a, b) => {
    if (a.expiryDate && b.expiryDate) {
      if (a.expiryDate !== b.expiryDate) return a.expiryDate < b.expiryDate ? -1 : 1;
    } else if (a.expiryDate && !b.expiryDate) return -1;
    else if (!a.expiryDate && b.expiryDate) return 1;
    if (a.receivedDate !== b.receivedDate) return a.receivedDate < b.receivedDate ? -1 : 1;
    return a.id - b.id;
  });
}

/* ------------------------- Rule 13: batch balances ------------------------ */
//
// A batch's physical on-hand is `qtyRemaining`. Encumbrances carve pieces out of
// it: `reserved` (committed to orders), `allocated` (in-flight transfers /
// production) and `quarantined` (not sellable). A batch received `damaged` is
// treated as FULLY quarantined regardless of an explicit hold. Availability is
// ALWAYS derived here — it is never stored on the batch.

/** Quarantined (unsellable) quantity of a batch — damaged lots are fully held. */
export function batchQuarantinedQty(b: ItemBatch): number {
  if (b.qtyRemaining <= 0) return 0;
  if (b.damaged) return b.qtyRemaining;
  return +Math.min(b.qtyRemaining, Math.max(0, b.quarantined ?? 0)).toFixed(3);
}

/** Freely-available quantity of a batch = onHand − reserved − allocated − quarantined. */
export function batchAvailableQty(b: ItemBatch): number {
  if (b.qtyRemaining <= 0) return 0;
  const enc =
    Math.max(0, b.reserved ?? 0) +
    Math.max(0, b.allocated ?? 0) +
    batchQuarantinedQty(b);
  return +Math.max(0, b.qtyRemaining - enc).toFixed(3);
}

/**
 * Rule 18 — quantity of a batch that may be RETURNED TO THE SUPPLIER.
 *
 * This is deliberately DIFFERENT from `batchAvailableQty`. A supplier return is
 * most often used to send back DAMAGED / QUARANTINED (defective, QA-hold,
 * expired-pending-writeoff) goods, so those units MUST be returnable — they are
 * NOT subtracted here. What genuinely cannot be returned is stock that is
 * physically gone (already consumed, so out of `qtyRemaining`) or is promised
 * elsewhere and therefore not ours to hand back:
 *   • `reserved`  — committed to open sale orders / holds
 *   • `allocated` — earmarked for in-flight transfers / production draws
 *
 *   returnable = qtyRemaining − reserved − allocated   (includes quarantined/damaged)
 *
 * Freeing a reservation/allocation later makes those units returnable again.
 */
export function batchReturnableQty(b: ItemBatch): number {
  if (b.qtyRemaining <= 0) return 0;
  const committed = Math.max(0, b.reserved ?? 0) + Math.max(0, b.allocated ?? 0);
  return +Math.max(0, b.qtyRemaining - committed).toFixed(3);
}

/** The full derived balance breakdown for a set of an item's open batches. */
export interface StockBalance {
  onHand: number;
  reserved: number;
  allocated: number;
  quarantined: number;
  available: number;
  /** Weighted-average landed cost across on-hand quantity. */
  unitCost: number;
  /** Rule 13: value the freely-available stock only (availableQty × batchCost). */
  totalValue: number;
}

/** Derive the rule-13 balance from an item's open batches (source of truth). */
export function deriveStockBalance(batches: ItemBatch[], fallbackCost = 0): StockBalance {
  const open = batches.filter((b) => b.qtyRemaining > 0);
  const onHand = +open.reduce((s, b) => s + b.qtyRemaining, 0).toFixed(3);
  const reserved = +open.reduce((s, b) => s + Math.max(0, b.reserved ?? 0), 0).toFixed(3);
  const allocated = +open.reduce((s, b) => s + Math.max(0, b.allocated ?? 0), 0).toFixed(3);
  const quarantined = +open.reduce((s, b) => s + batchQuarantinedQty(b), 0).toFixed(3);
  const available = +open.reduce((s, b) => s + batchAvailableQty(b), 0).toFixed(3);
  const onHandValue = open.reduce((s, b) => s + b.qtyRemaining * b.unitCost, 0);
  const unitCost = onHand > 0 ? +(onHandValue / onHand).toFixed(2) : fallbackCost;
  const totalValue = +open.reduce((s, b) => s + batchAvailableQty(b) * b.unitCost, 0).toFixed(2);
  return { onHand, reserved, allocated, quarantined, available, unitCost, totalValue };
}

/**
 * True-FIFO cost, the way a real cook actually uses stock: what the *next* unit
 * pulled off the shelf costs — i.e. the unit cost of the oldest open lot, NOT a
 * whole-stock weighted average. When no lots are open it falls back to the
 * item's stored cost. `batches` is passed in (rather than read from module
 * state) so callers inside React stay reactive to the live batch ledger.
 */
export function fifoNextUnitCost(
  batches: ItemBatch[],
  itemId: number,
  fallback: number,
): number {
  const open = orderBatchesFifo(batches.filter((b) => b.itemId === itemId && b.qtyRemaining > 0));
  return open.length ? open[0].unitCost : fallback;
}

/**
 * True-FIFO cost of drawing `qty` (in the item's own bulk unit, e.g. kg/ltr)
 * from its open lots, oldest first — exactly the lots that would be consumed if
 * this were made right now. When the draw spans lots at different prices the
 * cost blends ONLY what is actually taken from each (never the whole-stock
 * average); if stock is momentarily short the shortfall is costed at the newest
 * open lot, or the item's stored cost when nothing is open.
 *
 * Returns the total `cost`, the effective `unitCost` (cost / qty), the per-lot
 * `drawn` breakdown, and `shortBy` (how much could not be met from stock).
 */
export function fifoDrawCost(
  batches: ItemBatch[],
  itemId: number,
  qty: number,
  fallback: number,
): { cost: number; unitCost: number; drawn: BatchConsumption[]; shortBy: number } {
  const open = orderBatchesFifo(batches.filter((b) => b.itemId === itemId && b.qtyRemaining > 0));
  let remaining = qty;
  let cost = 0;
  const drawn: BatchConsumption[] = [];
  for (const b of open) {
    if (remaining <= 0) break;
    const take = Math.min(b.qtyRemaining, remaining);
    if (take <= 0) continue;
    drawn.push({ batchId: b.id, qty: +take.toFixed(3), unitCost: b.unitCost });
    cost += take * b.unitCost;
    remaining = +(remaining - take).toFixed(4);
  }
  const shortBy = +Math.max(0, remaining).toFixed(3);
  if (shortBy > 0) {
    const shortfallCost = open.length ? open[open.length - 1].unitCost : fallback;
    cost += shortBy * shortfallCost;
  }
  const unitCost = qty > 0 ? +(cost / qty).toFixed(4) : 0;
  return { cost: +cost.toFixed(2), unitCost, drawn, shortBy };
}

/* -------------------------------- Seed data ------------------------------- */

function seedSuppliers(): Supplier[] {
  return [
    { id: 1, name: 'Fresh Valley Farms', contactPerson: 'Imran Sheikh', email: 'sales@freshvalley.pk', phone: '+92 300 1234567', address: 'Plot 45, Sabzi Mandi, Lahore', rating: 5, paymentTerms: 'Net 15', leadTime: 1, categories: ['Produce', 'Dairy'], active: true, totalOrders: 42, totalSpend: 685000, outstanding: 48200, creditLimit: 100000 },
    { id: 2, name: 'Premium Meats Co.', contactPerson: 'Bilal Ahmed', email: 'orders@premiummeats.pk', phone: '+92 321 9876543', address: '12-C Industrial Area, Karachi', rating: 4, paymentTerms: 'Net 30', leadTime: 2, categories: ['Meat'], active: true, totalOrders: 31, totalSpend: 1240000, outstanding: 156000, creditLimit: 170000 },
    { id: 3, name: 'Metro Dry Goods', contactPerson: 'Sana Malik', email: 'info@metrodry.pk', phone: '+92 333 4567890', address: 'Warehouse 7, Ring Road, Islamabad', rating: 4, paymentTerms: 'Net 30', leadTime: 3, categories: ['Dry Goods', 'Spices'], active: true, totalOrders: 27, totalSpend: 430000, outstanding: 0, creditLimit: 80000 },
    { id: 4, name: 'AquaPure Beverages', contactPerson: 'Hamza Tariq', email: 'supply@aquapure.pk', phone: '+92 345 1122334', address: '88 Beverage Lane, Faisalabad', rating: 3, paymentTerms: 'Prepaid', leadTime: 2, categories: ['Beverages'], active: true, totalOrders: 18, totalSpend: 265000, outstanding: 0, creditLimit: 0 },
    { id: 5, name: 'CleanCo Supplies', contactPerson: 'Ayesha Noor', email: 'hello@cleanco.pk', phone: '+92 301 5566778', address: '3rd Floor, Gulberg, Lahore', rating: 4, paymentTerms: 'Net 15', leadTime: 4, categories: ['Cleaning', 'Equipment'], active: false, totalOrders: 9, totalSpend: 95000, outstanding: 0, creditLimit: 50000 },
  ];
}

function seedItems(): InventoryItem[] {
  const raw: Omit<InventoryItem, 'totalValue' | 'status' | 'itemType' | 'sellPrice' | 'visibleInPos' | 'approvalStatus'>[] = [
    { id: 1, sku: 'PRD-001', name: 'Tomatoes', category: 'Produce', unit: 'kg', currentStock: 42, parLevel: 60, reorderPoint: 20, unitCost: 120, preferredSupplierId: 1, location: 'Walk-in Fridge', expiryDate: '2026-08-18', lastUpdated: '2026-08-08', notes: '' },
    { id: 2, sku: 'PRD-002', name: 'Onions', category: 'Produce', unit: 'kg', currentStock: 15, parLevel: 80, reorderPoint: 25, unitCost: 90, preferredSupplierId: 1, location: 'Dry Storage A', expiryDate: null, lastUpdated: '2026-08-07', notes: 'Rising price this week' },
    { id: 3, sku: 'PRD-003', name: 'Green Chilies', category: 'Produce', unit: 'kg', currentStock: 0, parLevel: 15, reorderPoint: 5, unitCost: 200, preferredSupplierId: 1, location: 'Walk-in Fridge', expiryDate: null, lastUpdated: '2026-08-06', notes: '' },
    { id: 4, sku: 'MET-001', name: 'Chicken (Whole)', category: 'Meat', unit: 'kg', currentStock: 68, parLevel: 100, reorderPoint: 40, unitCost: 480, preferredSupplierId: 2, location: 'Walk-in Freezer', expiryDate: '2026-08-14', lastUpdated: '2026-08-08', notes: '' },
    { id: 5, sku: 'MET-002', name: 'Beef (Boneless)', category: 'Meat', unit: 'kg', currentStock: 22, parLevel: 60, reorderPoint: 25, unitCost: 1100, preferredSupplierId: 2, location: 'Walk-in Freezer', expiryDate: '2026-08-12', lastUpdated: '2026-08-07', notes: '' },
    { id: 6, sku: 'MET-003', name: 'Mutton', category: 'Meat', unit: 'kg', currentStock: 12, parLevel: 40, reorderPoint: 15, unitCost: 1600, preferredSupplierId: 2, location: 'Walk-in Freezer', expiryDate: '2026-08-11', lastUpdated: '2026-08-06', notes: '' },
    { id: 7, sku: 'DRY-001', name: 'Basmati Rice', category: 'Dry Goods', unit: 'kg', currentStock: 140, parLevel: 150, reorderPoint: 50, unitCost: 260, preferredSupplierId: 3, location: 'Dry Storage A', expiryDate: null, lastUpdated: '2026-08-05', notes: '' },
    { id: 8, sku: 'DRY-002', name: 'All-Purpose Flour', category: 'Dry Goods', unit: 'kg', currentStock: 35, parLevel: 80, reorderPoint: 30, unitCost: 140, preferredSupplierId: 3, location: 'Dry Storage B', expiryDate: null, lastUpdated: '2026-08-04', notes: '' },
    { id: 9, sku: 'DRY-003', name: 'Cooking Oil', category: 'Dry Goods', unit: 'ltr', currentStock: 8, parLevel: 40, reorderPoint: 15, unitCost: 580, preferredSupplierId: 3, location: 'Dry Storage B', expiryDate: null, lastUpdated: '2026-08-08', notes: '' },
    { id: 10, sku: 'DAI-001', name: 'Milk', category: 'Dairy', unit: 'ltr', currentStock: 24, parLevel: 50, reorderPoint: 20, unitCost: 200, preferredSupplierId: 1, location: 'Walk-in Fridge', expiryDate: '2026-08-10', lastUpdated: '2026-08-08', notes: '' },
    { id: 11, sku: 'DAI-002', name: 'Yogurt', category: 'Dairy', unit: 'kg', currentStock: 18, parLevel: 30, reorderPoint: 12, unitCost: 260, preferredSupplierId: 1, location: 'Walk-in Fridge', expiryDate: '2026-08-13', lastUpdated: '2026-08-07', notes: '' },
    { id: 12, sku: 'DAI-003', name: 'Butter', category: 'Dairy', unit: 'kg', currentStock: 6, parLevel: 20, reorderPoint: 8, unitCost: 1400, preferredSupplierId: 1, location: 'Walk-in Fridge', expiryDate: '2026-09-01', lastUpdated: '2026-08-06', notes: '' },
    { id: 13, sku: 'BEV-001', name: 'Cola (1.5L)', category: 'Beverages', unit: 'pcs', currentStock: 96, parLevel: 120, reorderPoint: 48, unitCost: 130, preferredSupplierId: 4, location: 'Storage C', expiryDate: '2026-12-01', lastUpdated: '2026-08-05', notes: '' },
    { id: 14, sku: 'BEV-002', name: 'Mineral Water (500ml)', category: 'Beverages', unit: 'pcs', currentStock: 30, parLevel: 200, reorderPoint: 60, unitCost: 35, preferredSupplierId: 4, location: 'Storage C', expiryDate: null, lastUpdated: '2026-08-08', notes: '' },
    { id: 15, sku: 'BEV-003', name: 'Fresh Lime', category: 'Beverages', unit: 'kg', currentStock: 4, parLevel: 12, reorderPoint: 5, unitCost: 240, preferredSupplierId: 1, location: 'Bar', expiryDate: '2026-08-15', lastUpdated: '2026-08-07', notes: '' },
    { id: 16, sku: 'SPC-001', name: 'Red Chili Powder', category: 'Spices', unit: 'kg', currentStock: 9, parLevel: 15, reorderPoint: 5, unitCost: 700, preferredSupplierId: 3, location: 'Dry Storage B', expiryDate: null, lastUpdated: '2026-08-03', notes: '' },
    { id: 17, sku: 'SPC-002', name: 'Turmeric', category: 'Spices', unit: 'kg', currentStock: 3, parLevel: 10, reorderPoint: 4, unitCost: 520, preferredSupplierId: 3, location: 'Dry Storage B', expiryDate: null, lastUpdated: '2026-08-02', notes: '' },
    { id: 18, sku: 'SPC-003', name: 'Garam Masala', category: 'Spices', unit: 'g', currentStock: 2400, parLevel: 3000, reorderPoint: 1000, unitCost: 3, preferredSupplierId: 3, location: 'Dry Storage B', expiryDate: null, lastUpdated: '2026-08-01', notes: '' },
    { id: 19, sku: 'CLN-001', name: 'Dish Soap', category: 'Cleaning', unit: 'ltr', currentStock: 14, parLevel: 20, reorderPoint: 6, unitCost: 420, preferredSupplierId: 5, location: 'Storage C', expiryDate: null, lastUpdated: '2026-07-30', notes: '' },
    { id: 20, sku: 'EQP-001', name: 'Takeaway Boxes', category: 'Equipment', unit: 'box', currentStock: 5, parLevel: 25, reorderPoint: 10, unitCost: 950, preferredSupplierId: 5, location: 'Storage C', expiryDate: null, lastUpdated: '2026-08-04', notes: 'Order in bulk' },
    // Prepared / produced items. These are made in-house by the Production module
    // (raw ingredients → prepared output) and start with zero stock: they only
    // ever gain stock from a completed production run, never from a supplier.
    { id: 21, sku: 'PRP-001', name: 'Marinated Chicken', category: 'Meat', unit: 'kg', currentStock: 0, parLevel: 20, reorderPoint: 6, unitCost: 0, preferredSupplierId: 2, location: 'Walk-in Freezer', expiryDate: null, lastUpdated: '2026-08-08', notes: 'Prepared in-house' },
    { id: 22, sku: 'PRP-002', name: 'Pizza Dough', category: 'Dry Goods', unit: 'kg', currentStock: 0, parLevel: 15, reorderPoint: 5, unitCost: 0, preferredSupplierId: 3, location: 'Dry Storage B', expiryDate: null, lastUpdated: '2026-08-08', notes: 'Prepared in-house' },
    { id: 23, sku: 'PRP-003', name: 'Prepared Curry Sauce', category: 'Produce', unit: 'ltr', currentStock: 0, parLevel: 12, reorderPoint: 4, unitCost: 0, preferredSupplierId: 1, location: 'Walk-in Fridge', expiryDate: null, lastUpdated: '2026-08-08', notes: 'Prepared in-house' },
  ];
  return raw.map((r) => {
    // Beverages are bought and re-sold as-is, so they seed as visible,
    // Purchasable items with a modest retail markup; everything else is an
    // Ingredient used only for recipe costing.
    const purchasable = r.category === 'Beverages';
    return deriveItem({
      ...r,
      totalValue: 0,
      status: 'In Stock',
      itemType: purchasable ? 'Purchasable' : 'Ingredient',
      sellPrice: purchasable ? +(r.unitCost * 1.5).toFixed(0) : null,
      visibleInPos: purchasable,
      // All seed/existing items are auto-approved so the Recipe builder and
      // POS continue to work without disruption.
      approvalStatus: 'Approved',
    });
  });
}

/**
 * Build the whole procurement chain and the opening stock ledger together, so
 * every batch that backs on-hand stock traces to a real GRN → PO → supplier and
 * shows up across Stock Levels, Procurement and Suppliers:
 *
 *   • A handful of RECENT purchase orders (draft / partially-received / fully
 *     received) with the GRNs that booked their batches — the "live" activity.
 *   • An OPENING STOCK load: every other on-hand item, grouped by its preferred
 *     supplier into one received PO + GRN dated before the recent activity, so
 *     baseline stock is attributed to a supplier instead of floating unlinked.
 *
 * Each received line books exactly one batch, and that batch carries its
 * `poId` / `sourceReceiptId` / `restockRequestId` links directly (so
 * `reconcileLineage` leaves them untouched). Batch `qtyRemaining` equals the
 * item's on-hand quantity, keeping the Rule-13 balance in lock-step.
 */
function buildSeededInventory(items: InventoryItem[]): {
  purchaseOrders: PurchaseOrder[];
  receipts: ReceivingLog[];
  restockRequests: RestockRequest[];
  batches: ItemBatch[];
} {
  const byId = new Map(items.map((i) => [i.id, i]));
  const item = (id: number) => byId.get(id)!;

  const batches: ItemBatch[] = [];
  let batchSeq = 1;

  // Seed a little Rule-13 encumbrance variety so the availability breakdown
  // isn't uniformly "all available" — deterministic, driven by the item id.
  const encumber = (it: InventoryItem, qtyRemaining: number): Partial<ItemBatch> => {
    if (qtyRemaining <= 0) return {};
    if (it.expiryDate) {
      const reserved = it.id % 2 === 0 ? +Math.min(qtyRemaining, Math.floor(qtyRemaining * 0.2)).toFixed(2) : 0;
      const allocated = it.id % 3 === 0 ? +Math.min(Math.max(0, qtyRemaining - reserved), Math.floor(qtyRemaining * 0.25)).toFixed(2) : 0;
      return { reserved, allocated };
    }
    const quarantined = it.id % 4 === 0 ? +Math.min(qtyRemaining, Math.floor(qtyRemaining * 0.15)).toFixed(2) : 0;
    return { quarantined };
  };

  const addBatch = (o: {
    itemId: number; receivedDate: string; unitCost: number;
    qtyReceived: number; qtyRemaining: number;
    poId: number | null; sourceReceiptId: number; restockRequestId: number | null;
  }): ItemBatch => {
    const it = item(o.itemId);
    const b: ItemBatch = {
      id: batchSeq++, itemId: o.itemId, batchNo: `${it.sku}-B1`,
      receivedDate: o.receivedDate, expiryDate: it.expiryDate,
      qtyReceived: +o.qtyReceived.toFixed(2), qtyRemaining: +o.qtyRemaining.toFixed(2),
      unitCost: o.unitCost, sourceReceiptId: o.sourceReceiptId, poId: o.poId,
      restockRequestId: o.restockRequestId, receiptStatus: 'Received',
      ...encumber(it, o.qtyRemaining),
    };
    batches.push(b);
    return b;
  };

  const poLine = (itemId: number, qtyOrdered: number, qtyReceived: number): POItem => {
    const it = item(itemId);
    return { itemId, itemName: it.name, qtyOrdered, qtyReceived, unitCost: it.unitCost, total: +(qtyOrdered * it.unitCost).toFixed(2) };
  };
  const rcptLine = (itemId: number, qtyReceived: number, batchId: number): ReceivedItem => {
    const it = item(itemId);
    return { itemId, itemName: it.name, qtyReceived, unitCost: it.unitCost, condition: 'Good', batchId };
  };

  const purchaseOrders: PurchaseOrder[] = [];
  const receipts: ReceivingLog[] = [];
  const restockRequests: RestockRequest[] = [];

  /* --------------------------- Recent activity ---------------------------- */
  purchaseOrders.push(
    {
      id: 1, poNumber: 'PO-2026-0041', supplierId: 2, status: 'Partially Received',
      createdAt: '2026-08-06', expectedDelivery: '2026-08-10', notes: 'Weekly meat restock',
      kind: 'restock', restockRequestId: 1,
      items: [poLine(5, 40, 30), poLine(6, 25, 18)], totalCost: 84000,
    },
    {
      id: 2, poNumber: 'PO-2026-0042', supplierId: 3, status: 'Partially Received',
      createdAt: '2026-08-05', expectedDelivery: '2026-08-09', notes: 'Oil short on delivery',
      kind: 'restock', restockRequestId: 3,
      items: [poLine(8, 60, 60), poLine(9, 40, 20)], totalCost: 31600,
    },
    {
      id: 3, poNumber: 'PO-2026-0043', supplierId: 1, status: 'Draft',
      createdAt: '2026-08-08', expectedDelivery: '2026-08-11', notes: 'Produce top-up',
      kind: 'restock', restockRequestId: 4,
      items: [poLine(2, 70, 0), poLine(3, 15, 0)], totalCost: 9300,
    },
    {
      id: 4, poNumber: 'PO-2026-0040', supplierId: 4, status: 'Received',
      createdAt: '2026-08-01', expectedDelivery: '2026-08-03', notes: '',
      kind: 'restock', restockRequestId: 6,
      items: [poLine(13, 96, 96)], totalCost: 12480,
    },
  );

  // Receipt 1 — cola (PO 4), fully received.
  {
    const b = addBatch({ itemId: 13, receivedDate: '2026-08-03', unitCost: item(13).unitCost, qtyReceived: 96, qtyRemaining: item(13).currentStock, poId: 4, sourceReceiptId: 1, restockRequestId: 6 });
    receipts.push({ id: 1, receiptNumber: 'RCP-2026-0029', poId: 4, supplierId: 4, dateReceived: '2026-08-03', condition: 'Good', receivedBy: 'Faisal (Store)', notes: '', restockRequestId: 6, items: [rcptLine(13, 96, b.id)] });
  }
  // Receipt 2 — flour full + oil short (PO 2).
  {
    const bf = addBatch({ itemId: 8, receivedDate: '2026-08-07', unitCost: item(8).unitCost, qtyReceived: 60, qtyRemaining: item(8).currentStock, poId: 2, sourceReceiptId: 2, restockRequestId: 3 });
    const bo = addBatch({ itemId: 9, receivedDate: '2026-08-07', unitCost: item(9).unitCost, qtyReceived: 20, qtyRemaining: item(9).currentStock, poId: 2, sourceReceiptId: 2, restockRequestId: 3 });
    receipts.push({ id: 2, receiptNumber: 'RCP-2026-0031', poId: 2, supplierId: 3, dateReceived: '2026-08-07', condition: 'Partial', receivedBy: 'Faisal (Store)', notes: 'Oil short by 20 ltr', restockRequestId: 3, items: [rcptLine(8, 60, bf.id), rcptLine(9, 20, bo.id)] });
  }
  // Receipt 3 — milk, direct receive (no PO).
  {
    const b = addBatch({ itemId: 10, receivedDate: '2026-08-08', unitCost: item(10).unitCost, qtyReceived: 24, qtyRemaining: item(10).currentStock, poId: null, sourceReceiptId: 3, restockRequestId: null });
    receipts.push({ id: 3, receiptNumber: 'RCP-2026-0033', poId: null, supplierId: 1, dateReceived: '2026-08-08', condition: 'Good', receivedBy: 'Adnan (Store)', notes: 'Direct receive', restockRequestId: null, items: [rcptLine(10, 24, b.id)] });
  }
  // Receipt 4 — beef + mutton (PO 1), partial.
  {
    const bb = addBatch({ itemId: 5, receivedDate: '2026-08-08', unitCost: item(5).unitCost, qtyReceived: 30, qtyRemaining: item(5).currentStock, poId: 1, sourceReceiptId: 4, restockRequestId: 1 });
    const bm = addBatch({ itemId: 6, receivedDate: '2026-08-08', unitCost: item(6).unitCost, qtyReceived: 18, qtyRemaining: item(6).currentStock, poId: 1, sourceReceiptId: 4, restockRequestId: 2 });
    receipts.push({ id: 4, receiptNumber: 'RCP-2026-0030', poId: 1, supplierId: 2, dateReceived: '2026-08-08', condition: 'Good', receivedBy: 'Faisal (Store)', notes: 'Weekly meat delivery', restockRequestId: 1, items: [rcptLine(5, 30, bb.id), rcptLine(6, 18, bm.id)] });
  }

  // Restock requests (demand signals) that spawned the recent POs.
  const mkReq = (
    id: number, itemId: number, qtyRequested: number, reason: RestockReason,
    status: RestockStatus, createdAt: string, purchaseOrderId: number | null, notes = '',
  ): void => {
    const it = item(itemId);
    restockRequests.push({
      id, requestNumber: `RSR-2026-${String(id).padStart(4, '0')}`, itemId,
      itemName: it.name, qtyRequested, unit: it.unit, estUnitCost: it.unitCost,
      reason, status, supplierId: it.preferredSupplierId, createdAt, createdBy: 'System',
      notes, purchaseOrderId,
    });
  };
  mkReq(1, 5, 40, 'Low Stock', 'Ordered', '2026-08-06', 1, 'Weekly meat restock');
  mkReq(2, 6, 25, 'Low Stock', 'Ordered', '2026-08-06', 1, 'Weekly meat restock');
  mkReq(3, 9, 40, 'Low Stock', 'Partially Received', '2026-08-05', 2, '');
  mkReq(4, 2, 70, 'Low Stock', 'Ordered', '2026-08-08', 3, 'Produce top-up');
  mkReq(5, 3, 15, 'Low Stock', 'Ordered', '2026-08-08', 3, 'Produce top-up');
  mkReq(6, 13, 96, 'Low Stock', 'Received', '2026-08-01', 4, '');
  mkReq(7, 17, 10, 'Low Stock', 'Requested', '2026-08-08', null, 'Turmeric running low');

  /* ------------------------- Opening stock load --------------------------- */
  // Every remaining on-hand item, grouped by preferred supplier into one
  // received PO + GRN so all opening stock traces back to a supplier.
  const recentBacked = new Set([5, 6, 8, 9, 10, 13]);
  const openingItems = items.filter((it) => it.currentStock > 0 && !recentBacked.has(it.id));
  const OPEN_DATE = '2026-07-20';
  const bySupplier = new Map<number, InventoryItem[]>();
  for (const it of openingItems) {
    const arr = bySupplier.get(it.preferredSupplierId) ?? [];
    arr.push(it);
    bySupplier.set(it.preferredSupplierId, arr);
  }
  let openId = 101; // PO id === receipt id, kept ≥ 100 so they read as historical/settled.
  let openNo = 20;  // document number suffix (PO-2026-00xx / RCP-2026-00xx).
  for (const supplierId of [...bySupplier.keys()].sort((a, b) => a - b)) {
    const group = bySupplier.get(supplierId)!;
    const id = openId++;
    const suffix = String(openNo++).padStart(4, '0');
    const lines: POItem[] = [];
    const rcptItems: ReceivedItem[] = [];
    for (const it of group) {
      const qty = it.currentStock;
      const b = addBatch({ itemId: it.id, receivedDate: OPEN_DATE, unitCost: it.unitCost, qtyReceived: qty, qtyRemaining: qty, poId: id, sourceReceiptId: id, restockRequestId: null });
      lines.push(poLine(it.id, qty, qty));
      rcptItems.push(rcptLine(it.id, qty, b.id));
    }
    purchaseOrders.push({
      id, poNumber: `PO-2026-${suffix}`, supplierId, status: 'Received',
      createdAt: OPEN_DATE, expectedDelivery: OPEN_DATE, notes: 'Opening stock load',
      kind: 'restock', restockRequestId: null, items: lines,
      totalCost: +lines.reduce((s, l) => s + l.total, 0).toFixed(2),
    });
    receipts.push({
      id, receiptNumber: `RCP-2026-${suffix}`, poId: id, supplierId, dateReceived: OPEN_DATE,
      condition: 'Good', receivedBy: 'System (Opening)', notes: 'Opening balance',
      restockRequestId: null, items: rcptItems,
    });
  }

  return { purchaseOrders, receipts, restockRequests, batches };
}

/**
 * Recompute each supplier's headline figures from the seeded procurement so the
 * Suppliers tab reflects real linked data rather than hand-typed totals:
 *   • `totalOrders` — number of POs raised on the supplier.
 *   • `totalSpend`  — lifetime value of goods actually received from them.
 *   • `outstanding` — value of the recent (on-credit) GRNs still owed; opening
 *     loads (receipt id ≥ 100) are treated as settled and prepaid suppliers
 *     never carry a balance.
 */
/**
 * Accepted quantity for a received line = qtyAccepted (received − rejected),
 * falling back to qtyReceived for legacy/seeded lines that predate the
 * accepted/rejected split. Rejected units are refused at the door, so they are
 * never stocked and never billed.
 */
export function receiptLineAccepted(line: ReceivedItem): number {
  return line.qtyAccepted ?? line.qtyReceived;
}

/**
 * Canonical value a receipt bills to the supplier = Σ(accepted × unitCost),
 * dropping damaged lines when the receipt was flagged to exclude damaged goods
 * from the payable. THE single source of truth for a receipt's billed value, so
 * the AP ledger, procurement billing and supplier balances all reconcile with
 * the outstanding accrued in `receiveGoods`.
 */
export function receiptPayable(r: ReceivingLog): number {
  return +r.items
    .reduce((t, it) => {
      if (r.excludeDamagedFromPayable && it.condition === 'Damaged') return t;
      return t + receiptLineAccepted(it) * it.unitCost;
    }, 0)
    .toFixed(2);
}

function deriveSupplierAggregates(
  suppliers: Supplier[],
  purchaseOrders: PurchaseOrder[],
  receipts: ReceivingLog[],
): Supplier[] {
  const receiptValue = (r: ReceivingLog) => receiptPayable(r);
  return suppliers.map((s) => {
    const totalOrders = purchaseOrders.filter((p) => p.supplierId === s.id).length;
    const supplierReceipts = receipts.filter((r) => r.supplierId === s.id);
    const totalSpend = +supplierReceipts.reduce((t, r) => t + receiptValue(r), 0).toFixed(0);
    const outstanding = s.paymentTerms === 'Prepaid'
      ? 0
      : +supplierReceipts.filter((r) => r.id < 100).reduce((t, r) => t + receiptValue(r), 0).toFixed(0);
    return { ...s, totalOrders, totalSpend, outstanding };
  });
}

function seedReceipts(): ReceivingLog[] {
  return [
    {
      id: 1, receiptNumber: 'RCP-2026-0031', poId: 4, supplierId: 4, dateReceived: '2026-08-03', condition: 'Good', receivedBy: 'Faisal (Store)', notes: '',
      items: [{ itemId: 13, itemName: 'Cola (1.5L)', qtyReceived: 96, unitCost: 130, condition: 'Good' }],
    },
    {
      id: 2, receiptNumber: 'RCP-2026-0032', poId: 2, supplierId: 3, dateReceived: '2026-08-07', condition: 'Partial', receivedBy: 'Faisal (Store)', notes: 'Oil short by 20 ltr',
      items: [
        { itemId: 8, itemName: 'All-Purpose Flour', qtyReceived: 60, unitCost: 140, condition: 'Good' },
        { itemId: 9, itemName: 'Cooking Oil', qtyReceived: 20, unitCost: 580, condition: 'Good' },
      ],
    },
    {
      id: 3, receiptNumber: 'RCP-2026-0033', poId: null, supplierId: 1, dateReceived: '2026-08-08', condition: 'Good', receivedBy: 'Adnan (Store)', notes: 'Direct receive',
      items: [{ itemId: 10, itemName: 'Milk', qtyReceived: 24, unitCost: 200, condition: 'Good' }],
    },
    {
      id: 4, receiptNumber: 'RCP-2026-0030', poId: 1, supplierId: 2, dateReceived: '2026-06-05', condition: 'Good', receivedBy: 'Faisal (Store)', notes: 'June meat delivery',
      items: [
        { itemId: 5, itemName: 'Beef (Boneless)', qtyReceived: 60, unitCost: 1100, condition: 'Good' },
        { itemId: 6, itemName: 'Mutton', qtyReceived: 30, unitCost: 1600, condition: 'Good' },
      ],
    },
  ];
}

function seedSupplierPayments(): SupplierPayment[] {
  // Nothing is invented here: a payment the owner did not record must not show up
  // as vendor cash on the Financials screen.
  return [];
}

function seedWastage(): WastageLog[] {
  // Historical entries: they already sit behind the current stock counts, so
  // they carry no `consumed` breakdown and never reverse batch quantities.
  const row = (
    id: number, date: string, itemId: number, itemName: string, category: string,
    qtyWasted: number, unit: string, costImpact: number, reason: WastageReason,
    reportedBy: string, notes: string,
  ): WastageLog => ({
    id, date, itemId, itemName, category, qtyWasted, unit, costImpact, reason,
    reportedBy, notes, comped: reason === COMP_REASON, consumed: [],
  });
  return [
    row(1, '2026-08-08', 3, 'Green Chilies', 'Produce', 3, 'kg', 552, 'Spillage', 'Chef', ''),
    row(2, '2026-08-07', 10, 'Milk', 'Dairy', 4, 'ltr', 736, 'Expired', 'Store', 'Past date'),
    row(3, '2026-08-06', 1, 'Tomatoes', 'Produce', 5, 'kg', 552, 'Damaged', 'Chef', ''),
    row(4, '2026-08-06', 4, 'Chicken (Whole)', 'Meat', 2, 'kg', 883, 'Overproduction', 'Chef', 'Extra portions'),
    row(5, '2026-08-05', 12, 'Butter', 'Dairy', 0.5, 'kg', 700, 'Staff Meal/Comp', 'Manager', 'Staff lunch'),
    row(6, '2026-08-05', 15, 'Fresh Lime', 'Beverages', 1.5, 'kg', 331, 'Damaged', 'Bar', ''),
    row(7, '2026-08-04', 5, 'Beef (Boneless)', 'Meat', 1, 'kg', 1012, 'Theft/Loss', 'Manager', 'Unaccounted'),
    row(8, '2026-08-03', 4, 'Chicken (Whole)', 'Meat', 1.5, 'kg', 662, 'Staff Meal/Comp', 'Manager', 'Comped meal'),
  ];
}

/**
 * Derive opening batches from the seeded items so stock is lot-tracked from the
 * start. Perishable items (those with an expiry) open with two batches at
 * slightly different costs and expiries — the older/cheaper one is consumed
 * first under FIFO — while non-perishables open with a single batch. The sum of
 * a batch group always equals the item's `currentStock`.
 */
function seedBatches(items: InventoryItem[]): ItemBatch[] {
  const batches: ItemBatch[] = [];
  let id = 1;
  for (const item of items) {
    if (item.currentStock <= 0) continue;
    if (item.expiryDate) {
      const qtyA = +(item.currentStock * 0.4).toFixed(2);
      const qtyB = +(item.currentStock - qtyA).toFixed(2);
      // A few older lots carry an allocation (earmarked for a transfer/production).
      const allocated = item.id % 3 === 0 ? +Math.min(qtyA, Math.floor(qtyA * 0.25)).toFixed(2) : 0;
      // Some newer lots have stock reserved against open orders.
      const reserved = item.id % 2 === 0 ? +Math.min(qtyB, Math.floor(qtyB * 0.2)).toFixed(2) : 0;
      batches.push({
        id: id++, itemId: item.id, batchNo: `${item.sku}-B1`,
        receivedDate: addDays(item.lastUpdated, -12), expiryDate: item.expiryDate,
        qtyReceived: qtyA, qtyRemaining: qtyA, unitCost: +(item.unitCost * 0.92).toFixed(2),
        allocated,
      });
      batches.push({
        id: id++, itemId: item.id, batchNo: `${item.sku}-B2`,
        receivedDate: addDays(item.lastUpdated, -3), expiryDate: addDays(item.expiryDate, 12),
        qtyReceived: qtyB, qtyRemaining: qtyB, unitCost: item.unitCost,
        reserved,
      });
    } else {
      // Some non-perishable lots hold a quarantined (QA-hold) portion.
      const quarantined = item.id % 4 === 0 ? +Math.min(item.currentStock, Math.floor(item.currentStock * 0.15)).toFixed(2) : 0;
      batches.push({
        id: id++, itemId: item.id, batchNo: `${item.sku}-B1`,
        receivedDate: addDays(item.lastUpdated, -5), expiryDate: null,
        qtyReceived: item.currentStock, qtyRemaining: item.currentStock, unitCost: item.unitCost,
        quarantined,
      });
    }
  }
  return batches;
}

function seedMovements(): StockMovement[] {
  return [
    { id: 1, itemId: 13, date: '2026-08-03', type: 'Purchase', qtyChange: 96, balanceAfter: 96, reason: 'PO-2026-0040 received', user: 'Faisal (Store)' },
    { id: 2, itemId: 8, date: '2026-08-07', type: 'Purchase', qtyChange: 60, balanceAfter: 35, reason: 'PO-2026-0042 received', user: 'Faisal (Store)' },
    { id: 3, itemId: 9, date: '2026-08-07', type: 'Purchase', qtyChange: 20, balanceAfter: 8, reason: 'PO-2026-0042 partial', user: 'Faisal (Store)' },
    { id: 4, itemId: 10, date: '2026-08-08', type: 'Purchase', qtyChange: 24, balanceAfter: 24, reason: 'Direct receive', user: 'Adnan (Store)' },
    { id: 5, itemId: 3, date: '2026-08-08', type: 'Wastage', qtyChange: -3, balanceAfter: 0, reason: 'Spoilage', user: 'Chef' },
    { id: 6, itemId: 10, date: '2026-08-07', type: 'Wastage', qtyChange: -4, balanceAfter: 24, reason: 'Expired', user: 'Store' },
    { id: 7, itemId: 1, date: '2026-08-06', type: 'Wastage', qtyChange: -5, balanceAfter: 42, reason: 'Spoilage', user: 'Chef' },
    { id: 8, itemId: 4, date: '2026-08-05', type: 'Wastage', qtyChange: -2, balanceAfter: 68, reason: 'Overproduction', user: 'Chef' },
    { id: 9, itemId: 15, date: '2026-08-04', type: 'Wastage', qtyChange: -1.5, balanceAfter: 4, reason: 'Damaged', user: 'Bar' },
    { id: 10, itemId: 2, date: '2026-08-07', type: 'Order Deduction', qtyChange: -10, balanceAfter: 15, reason: 'Kitchen consumption', user: 'System' },
    { id: 11, itemId: 5, date: '2026-08-07', type: 'Order Deduction', qtyChange: -8, balanceAfter: 22, reason: 'Kitchen consumption', user: 'System' },
    { id: 12, itemId: 7, date: '2026-08-05', type: 'Manual Adjust', qtyChange: -5, balanceAfter: 140, reason: 'Stock count correction', user: 'Manager' },
    { id: 13, itemId: 6, date: '2026-08-06', type: 'Order Deduction', qtyChange: -6, balanceAfter: 12, reason: 'Kitchen consumption', user: 'System' },
    { id: 14, itemId: 9, date: '2026-08-08', type: 'Order Deduction', qtyChange: -12, balanceAfter: 8, reason: 'Kitchen consumption', user: 'System' },
    { id: 15, itemId: 20, date: '2026-08-04', type: 'Manual Adjust', qtyChange: -3, balanceAfter: 5, reason: 'Damaged in storage', user: 'Store' },
  ];
}

function seedRecipes(): InventoryRecipe[] {
  return [
    // A couple of starter recipes so the Recipes screen has saved entries and
    // the delete-guard has something to protect against. Item ids map to the
    // seeded inventory (1 Tomatoes, 2 Onions, 4 Chicken, 16 Red Chili Powder).
    {
      id: 1,
      name: 'Chicken Karahi Base',
      linkedProduct: 'Chicken Karahi (Full)',
      variant: '',
      sellingPrice: 950,
      active: true,
      lines: [
        { itemId: 4, qty: 500 },
        { itemId: 1, qty: 200 },
        { itemId: 2, qty: 150 },
        { itemId: 16, qty: 20 },
      ],
    },
  ];
}

/**
 * Seed a handful of Restock Requests that map onto the seeded Purchase Orders,
 * so the front of the chain has history from the start. Requests point FORWARD
 * to their PO via `purchaseOrderId`; `reconcileLineage` then stamps the matching
 * PO's `restockRequestId` back-link and normalizes each request's status from
 * its PO. One request (Turmeric) is left un-converted to show the pre-PO state.
 */
function seedRestockRequests(items: InventoryItem[]): RestockRequest[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const mk = (
    id: number,
    itemId: number,
    qtyRequested: number,
    reason: RestockReason,
    status: RestockStatus,
    createdAt: string,
    purchaseOrderId: number | null,
    notes = '',
  ): RestockRequest => {
    const item = byId.get(itemId);
    return {
      id,
      requestNumber: `RSR-2026-${String(id).padStart(4, '0')}`,
      itemId,
      itemName: item?.name ?? `Item #${itemId}`,
      qtyRequested,
      unit: item?.unit ?? '',
      estUnitCost: item?.unitCost ?? 0,
      reason,
      status,
      supplierId: item?.preferredSupplierId ?? 0,
      createdAt,
      createdBy: 'System',
      notes,
      purchaseOrderId,
    };
  };
  return [
    mk(1, 5, 40, 'Low Stock', 'Ordered', '2026-08-06', 1, 'Weekly meat restock'),
    mk(2, 6, 25, 'Low Stock', 'Ordered', '2026-08-06', 1, 'Weekly meat restock'),
    mk(3, 9, 40, 'Low Stock', 'Partially Received', '2026-08-05', 2, ''),
    mk(4, 2, 70, 'Low Stock', 'Ordered', '2026-08-08', 3, 'Produce top-up'),
    mk(5, 3, 15, 'Low Stock', 'Ordered', '2026-08-08', 3, 'Produce top-up'),
    mk(6, 13, 96, 'Low Stock', 'Received', '2026-08-01', 4, ''),
    mk(7, 17, 10, 'Low Stock', 'Requested', '2026-08-08', null, 'Turmeric running low'),
  ];
}

/**
 * Derive a restock request's status from the state of the PO it was converted
 * into — the single rule that keeps request status in sync with what has
 * actually been ordered/received. Cancelled requests stay cancelled.
 */
function deriveRestockStatus(request: RestockRequest, po: PurchaseOrder | undefined): RestockStatus {
  if (request.status === 'Cancelled') return 'Cancelled';
  // Rule 17 — "Closed with Shortfall" is a terminal decision and is never
  // re-derived away by a later sync.
  if (request.status === 'Closed with Shortfall') return 'Closed with Shortfall';
  if (!po) return request.status;
  if (po.status === 'Cancelled') return 'Approved';
  const line = po.items.find((i) => i.itemId === request.itemId);
  if (!line) return 'Ordered';
  if (line.qtyReceived <= 0) return 'Ordered';
  if (line.qtyReceived > line.qtyOrdered) return 'Over Fulfilled';
  if (line.qtyReceived >= line.qtyOrdered) return 'Received';
  // Line pending was cancelled/closed while still short → shortfall closure.
  const cancelled = line.qtyCancelled ?? 0;
  if (cancelled > 0 && +(line.qtyReceived + cancelled).toFixed(2) >= line.qtyOrdered) {
    return 'Closed with Shortfall';
  }
  return 'Partially Received';
}

/**
 * One-time reconciliation that BACKFILLS stable-id lineage links across the
 * seeded records so old data navigates exactly like freshly-created data:
 *   • batch  → its receipt (`sourceReceiptId`), PO (`poId`) and request
 *     (`restockRequestId`), matched by itemId + received date + unit cost;
 *   • receipt line → the batch it created (`batchId`);
 *   • receipt → the restock request it serves (via its PO);
 *   • ledger PURCHASE_RECEIPT/OPENING rows → a resolved `chain`;
 *   • PO → its restock request back-link, and request status ← PO state.
 * Best-effort and non-destructive: unmatched records simply keep null links.
 */
function reconcileLineage(s: InventoryState): InventoryState {
  const poById = new Map(s.purchaseOrders.map((p) => [p.id, p]));

  // 1. PO ← restock request back-link (first request that points at each PO).
  const requestByPo = new Map<number, RestockRequest>();
  for (const r of s.restockRequests) {
    if (r.purchaseOrderId != null && !requestByPo.has(r.purchaseOrderId)) {
      requestByPo.set(r.purchaseOrderId, r);
    }
  }
  const purchaseOrders = s.purchaseOrders.map((po) => {
    const req = requestByPo.get(po.id);
    return req ? { ...po, restockRequestId: po.restockRequestId ?? req.id } : po;
  });
  const poByIdLinked = new Map(purchaseOrders.map((p) => [p.id, p]));

  // 2. Batch → receipt / PO / request, and remember each line's created batch.
  const batches = [...s.batches];
  const lineBatch = new Map<string, number>(); // `${receiptId}:${itemId}` → batchId
  for (const receipt of s.receipts) {
    const po = receipt.poId != null ? poByIdLinked.get(receipt.poId) : undefined;
    const restockRequestId = po?.restockRequestId ?? null;
    for (const line of receipt.items) {
      const idx = batches.findIndex(
        (b) =>
          b.itemId === line.itemId &&
          b.sourceReceiptId == null &&
          b.receivedDate === receipt.dateReceived &&
          Math.abs(b.unitCost - line.unitCost) < 0.5,
      );
      if (idx >= 0) {
        batches[idx] = {
          ...batches[idx],
          sourceReceiptId: receipt.id,
          poId: receipt.poId ?? null,
          restockRequestId,
          damaged: line.condition === 'Damaged',
        };
        lineBatch.set(`${receipt.id}:${line.itemId}`, batches[idx].id);
      }
    }
  }

  // 3. Receipt → restock request + receipt line → batch forward links.
  const receipts = s.receipts.map((receipt) => {
    const po = receipt.poId != null ? poByIdLinked.get(receipt.poId) : undefined;
    return {
      ...receipt,
      restockRequestId: receipt.restockRequestId ?? po?.restockRequestId ?? null,
      items: receipt.items.map((line) => ({
        ...line,
        batchId: line.batchId ?? lineBatch.get(`${receipt.id}:${line.itemId}`) ?? null,
      })),
    };
  });

  // 4. Ledger rows → resolved chain (from their batch's now-known links).
  const batchById = new Map(batches.map((b) => [b.id, b]));
  const transactions = s.transactions.map((t) => {
    if (t.chain || t.batchId == null) return t;
    const b = batchById.get(t.batchId);
    if (!b) return t;
    return {
      ...t,
      chain: {
        restockRequestId: b.restockRequestId ?? null,
        purchaseOrderId: b.poId ?? null,
        receiptId: b.sourceReceiptId ?? null,
        batchId: b.id,
        itemId: b.itemId,
      } as LineageChain,
    };
  });

  // 5. Normalize restock request status from its linked PO.
  const restockRequests = s.restockRequests.map((r) => ({
    ...r,
    status: deriveRestockStatus(r, r.purchaseOrderId != null ? poById.get(r.purchaseOrderId) : undefined),
  }));

  return { ...s, purchaseOrders, batches, receipts, transactions, restockRequests };
}

/* ------------------------------- The store -------------------------------- */

/**
 * Seed the inventory transaction ledger with one OPENING_BALANCE entry per
 * seeded batch. Without this the ledger would open empty even though the module
 * ships with on-hand stock (from seeded batches), leaving that starting stock
 * unauditable. Each item's entries carry a running balance (previous → new) in
 * batch received-date order so the ledger reads like a bank statement from the
 * very first movement. These are history-only rows — they never mutate batches
 * or item stock, which remain the source of truth.
 */
function seedOpeningTransactions(
  items: InventoryItem[],
  batches: ItemBatch[],
): InventoryTransaction[] {
  const itemById = new Map(items.map((i) => [i.id, i]));
  const running = new Map<number, number>();
  const ordered = [...batches].sort((a, b) => {
    if (a.receivedDate !== b.receivedDate) return a.receivedDate < b.receivedDate ? -1 : 1;
    return a.id - b.id;
  });
  const rows: InventoryTransaction[] = [];
  let id = 1;
  for (const b of ordered) {
    const item = itemById.get(b.itemId);
    if (!item || b.qtyReceived <= 0) continue;
    const prev = running.get(b.itemId) ?? 0;
    const next = +(prev + b.qtyReceived).toFixed(3);
    running.set(b.itemId, next);
    rows.push({
      id: id++,
      itemId: b.itemId,
      itemName: item.name,
      batchId: b.id,
      locationId: item.location ?? null,
      type: 'OPENING_BALANCE',
      quantity: +b.qtyReceived.toFixed(3),
      unit: item.unit,
      unitCost: +b.unitCost.toFixed(4),
      totalCost: +(b.qtyReceived * b.unitCost).toFixed(2),
      previousBalance: prev,
      newBalance: next,
      referenceType: 'Opening',
      referenceId: b.batchNo,
      reason: 'Opening stock balance',
      supplierId: item.preferredSupplierId ?? null,
      userId: 'System',
      timestamp: `${b.receivedDate}T00:00:00`,
      notes: 'Seeded opening balance',
      sourceKey: `opening:batch:${b.id}`,
    });
  }
  // Newest first, matching how recordInventoryTransaction prepends live entries.
  return rows.reverse();
}

// The Stock Levels tab is live, so its underlying data is seeded: stock items,
// their suppliers, and the recipes that reference them (used for the "used in"
// list and the delete-blocking check). The remaining inventory tabs are still
// placeholders, so their collections stay empty until each is built out.
// Build a FRESH, fully-seeded state tree. Extracted into a function (rather
// than an inline object) so the §25 test harness can rebuild an identical
// pristine store between cases via `resetInventoryStore()` — every run starts
// from the same deterministic baseline.
function buildInitialState(): InventoryState {
  const seededItems = seedItems();
  // Build stock lots and the procurement chain (POs / GRNs / restock requests)
  // together so every batch traces to a receipt → PO → supplier, then derive
  // each supplier's headline totals from that same chain.
  const { purchaseOrders, receipts, restockRequests, batches: seededBatches } =
    buildSeededInventory(seededItems);
  const suppliers = deriveSupplierAggregates(seedSuppliers(), purchaseOrders, receipts);
  return reconcileLineage({
    items: seededItems,
    suppliers,
    restockRequests,
    purchaseOrders,
    receipts,
    deliveryAttempts: [],
    returns: [],
    batchEdits: [],
    expenses: [],
    wastage: seedWastage(),
    batches: seededBatches,
    movements: [],
    transactions: seedOpeningTransactions(seededItems, seededBatches),
    recipes: seedRecipes(),
    payments: seedSupplierPayments(),
    saleDeductions: {},
    stockCounts: [],
    stockCountSettings: { varianceValueThreshold: 1000, varianceQtyThreshold: 5 },
    locations: seedLocations(),
    transfers: [],
    productionRecipes: seedProductionRecipes(),
    productionBatches: [],
    expenseCategories: seedExpenseCategories(),
    pettyMovements: [],
    settlements: [],
    auditEvents: [],
  });
}

let state: InventoryState = buildInitialState();

const listeners = new Set<() => void>();

/* ------------------------------- Persistence -------------------------------
 *
 * This module used to be memory-only: every write — a supplier payment included —
 * lived until the page reloaded. It now follows the same contract as `pos-store`
 * and `crm-store`: hydrate once from one key, persist on every notify, and mirror
 * writes made in another tab through the `storage` event.
 *
 * `pos:inventory-state-v1` exists in some browsers but nothing in this tree writes
 * it, so its shape is unknown; this store deliberately uses v2 rather than hydrating
 * a blob it cannot validate.
 */
const INVENTORY_STATE_KEY = 'pos:inventory-state-v2';

/** True only while applying another tab's write, so the echo is not re-persisted. */
let applyingRemote = false;

function persistState() {
  if (typeof window === 'undefined' || applyingRemote) return;
  try {
    window.localStorage.setItem(INVENTORY_STATE_KEY, JSON.stringify(state));
  } catch {
    /* quota or private mode — the tab keeps working from memory */
  }
}

/**
 * Stored blobs are merged key by key rather than replacing the state, so a
 * collection added to the module after a device last saved keeps its built-in
 * default instead of hydrating to `undefined` and throwing on first read.
 */
function mergeStored(parsed: Record<string, unknown>) {
  const merged: InventoryState = { ...state };
  for (const key of Object.keys(merged) as (keyof InventoryState)[]) {
    const value = parsed[key as string];
    if (value !== undefined) Object.assign(merged, { [key]: value });
  }
  state = merged;
}

function onRemoteWrite(e: StorageEvent) {
  if (e.key !== INVENTORY_STATE_KEY || !e.newValue) return;
  try {
    const parsed = JSON.parse(e.newValue);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    mergeStored(parsed);
    applyingRemote = true;
    try {
      listeners.forEach((l) => l());
    } finally {
      applyingRemote = false;
    }
  } catch {
    /* ignore a malformed cross-tab payload */
  }
}

function hydrateState() {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(INVENTORY_STATE_KEY);
    if (!raw) {
      // First run on this device: write the built-in state so it becomes the
      // managed copy every Inventory tab edits from now on.
      persistState();
    } else {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) mergeStored(parsed);
    }
  } catch {
    /* malformed storage — keep the built-in state rather than blanking the module */
  }
  window.addEventListener('storage', onRemoteWrite);
}

hydrateState();

// Rule 13: every item's displayed balance is derived from its batch ledger.
// Recompute the full breakdown (onHand / reserved / allocated / quarantined /
// available / value) once at startup — AFTER hydration, so what is shown is the
// stored ledger, not the seed it replaced — and before any receipt or correction
// runs. `recalcItemBalance` is hoisted.
state.items.forEach((i) => recalcItemBalance(i.id));

// Statuses are recalculated, so the shortage feed can now be brought in line with
// them — every item already Low / Out of Stock gets its alert, not only the ones
// that cross while somebody is watching.
syncStockAlerts();

function emit() {
  state = { ...state };
  persistState();
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const nextId = (rows: { id: number }[]) =>
  rows.reduce((max, r) => Math.max(max, r.id), 0) + 1;

/* --------------------- Inventory transaction recorder --------------------- */

/** Fields a caller supplies; the rest are derived from the item / defaults. */
export interface RecordTxnInput {
  itemId: number;
  type: InventoryTxnType;
  /** Signed quantity — negative when stock leaves. */
  quantity: number;
  previousBalance: number;
  newBalance: number;
  referenceType: InventoryTxnRefType;
  referenceId?: string | null;
  reason?: string;
  batchId?: number | null;
  locationId?: string | null;
  unit?: string;
  unitCost?: number;
  /** Explicit line total; defaults to |quantity| × unitCost when omitted. */
  totalCost?: number;
  supplierId?: number | null;
  userId?: string;
  timestamp?: string;
  notes?: string;
  /** When set, a duplicate source operation with the same key is ignored. */
  sourceKey?: string;
  /** Explicit lineage links (restock → PO → receipt → batch) for traceability. */
  chain?: LineageChain;
}

/**
 * THE single entry point for appending to the inventory transaction ledger.
 *
 * This is the audit/history layer — it never mutates stock, batches, or
 * balances (its callers already did that against the batch ledger, the source
 * of truth). It only records what happened, consistently, with a traceable
 * reference. Does NOT emit; the calling action emits once after its mutations.
 *
 * Idempotency: if `sourceKey` is provided and a transaction with that key
 * already exists, nothing is recorded and `null` is returned — so re-processing
 * the same receipt / sale / refund can never create duplicate ledger entries.
 */
export function recordInventoryTransaction(input: RecordTxnInput): InventoryTransaction | null {
  if (input.sourceKey && state.transactions.some((t) => t.sourceKey === input.sourceKey)) {
    return null;
  }
  const item = state.items.find((i) => i.id === input.itemId);
  const quantity = +Number(input.quantity || 0).toFixed(3);
  const unitCost = +Number(input.unitCost ?? item?.unitCost ?? 0).toFixed(4);
  const totalCost =
    input.totalCost != null
      ? +Number(input.totalCost).toFixed(2)
      : +(Math.abs(quantity) * unitCost).toFixed(2);
  const txn: InventoryTransaction = {
    id: nextId(state.transactions),
    itemId: input.itemId,
    itemName: item?.name ?? `Item #${input.itemId}`,
    batchId: input.batchId ?? null,
    locationId: input.locationId ?? item?.location ?? null,
    type: input.type,
    quantity,
    unit: input.unit ?? item?.unit ?? '',
    unitCost,
    totalCost,
    previousBalance: +Number(input.previousBalance || 0).toFixed(3),
    newBalance: +Number(input.newBalance || 0).toFixed(3),
    referenceType: input.referenceType,
    referenceId: input.referenceId ?? null,
    reason: input.reason ?? '',
    supplierId: input.supplierId ?? null,
    userId: input.userId ?? 'System',
    timestamp: input.timestamp ?? new Date().toISOString(),
    notes: input.notes ?? '',
    sourceKey: input.sourceKey,
    chain: input.chain,
  };
  state.transactions = [txn, ...state.transactions];
  return txn;
}

/* --------------------------- Audit recorder (§23) ------------------------- */

/** Fields a caller supplies; id / difference / date / timestamp are derived. */
interface RecordAuditInput {
  action: AuditAction;
  summary: string;
  field?: string;
  oldValue?: string | number | null;
  newValue?: string | number | null;
  /** Override the computed numeric difference (rarely needed). */
  difference?: number | null;
  reason: string;
  source: { type: AuditSourceType; id: number; ref: string };
  chain?: LineageChain;
  user: string;
  /** Timestamp to stamp the event with (defaults to now). */
  at?: string;
}

/**
 * Append ONE immutable audit event (spec §23). This never emits on its own —
 * the calling mutation flushes with its own `emit()` — so a single business
 * action and its audit trail land atomically in the same notification.
 */
function recordAuditEvent(input: RecordAuditInput): AuditEvent {
  const now = input.at ? new Date(input.at) : new Date();
  const timestamp = Number.isNaN(now.getTime()) ? new Date().toISOString() : now.toISOString();
  const oldValue = input.oldValue ?? null;
  const newValue = input.newValue ?? null;
  const difference =
    input.difference !== undefined
      ? input.difference
      : typeof oldValue === 'number' && typeof newValue === 'number'
        ? +(newValue - oldValue).toFixed(4)
        : null;
  const event: AuditEvent = {
    id: nextId(state.auditEvents),
    action: input.action,
    summary: input.summary,
    field: input.field,
    oldValue,
    newValue,
    difference,
    reason: input.reason,
    source: input.source,
    chain: input.chain,
    user: input.user,
    date: timestamp.slice(0, 10),
    timestamp,
  };
  state.auditEvents = [event, ...state.auditEvents];
  return event;
}

/**
 * Permission gate used by restricted mutations (spec §22). Returns a structured
 * failure the mutation bubbles up as a field-level error; on denial it also
 * writes nothing (no side effects, no partial state).
 */
function guard(perm: InventoryPermission): { ok: true } | { ok: false; reason: string } {
  const res = authorize(perm);
  return res.ok ? { ok: true } : { ok: false, reason: res.reason ?? 'Not permitted' };
}

/**
 * Permission + separation-of-duties gate (spec §22). On top of the permission
 * check, when SoD is enabled the acting user may not approve/correct a record
 * they themselves originated (`originatingUser`).
 */
function guardSeparation(
  perm: InventoryPermission,
  originatingUser: string | null | undefined,
): { ok: true } | { ok: false; reason: string } {
  const res = authorizeSeparation(perm, originatingUser);
  return res.ok ? { ok: true } : { ok: false, reason: res.reason ?? 'Not permitted' };
}

/* --------------------------------- Actions -------------------------------- */

/** Apply a stock delta to an item, recompute status/value and log a movement. */
export function adjustStock(
  itemId: number,
  qtyChange: number,
  type: MovementType,
  reason: string,
  user = actorName(),
) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return;
  const prevStock = item.currentStock;
  const newStock = Math.max(0, +(item.currentStock + qtyChange).toFixed(2));
  // Log what ACTUALLY moved, not what was requested — the 0-floor clamps
  // overshoots, and an audit row whose quantity disagrees with its balance
  // math would make the trail drift from reality.
  const actualDelta = +(newStock - prevStock).toFixed(2);
  const updated = deriveItem({ ...item, currentStock: newStock, lastUpdated: today() });
  state.items = state.items.map((i) => (i.id === itemId ? updated : i));
  state.movements = [
    {
      id: nextId(state.movements),
      itemId,
      date: today(),
      type,
      qtyChange: actualDelta,
      balanceAfter: newStock,
      reason,
      user,
    },
    ...state.movements,
  ];
  // The quantity that actually moved, matching the movement row above — a reason
  // string alone would not let anyone reconstruct the balance.
  logActivity(
    'Stock adjusted',
    `${item.name} · ${actualDelta > 0 ? '+' : ''}${actualDelta} · ${type} · ${reason}`,
    { module: 'inventory', severity: 'warning' },
  );
  recordInventoryTransaction({
    itemId,
    type: qtyChange >= 0 ? 'STOCK_ADJUSTMENT_IN' : 'STOCK_ADJUSTMENT_OUT',
    quantity: actualDelta,
    previousBalance: prevStock,
    newBalance: newStock,
    referenceType: 'Adjustment',
    reason,
    userId: user,
  });
  emit();
}

/* --------------------------- Batch-backed stock --------------------------- */

/** An item's open (non-empty) batches from the store. */
function openBatchesFor(itemId: number): ItemBatch[] {
  return state.batches.filter((b) => b.itemId === itemId && b.qtyRemaining > 0);
}

/**
 * Open batches for an item PLUS a synthetic opening lot covering any on-hand
 * quantity that isn't yet represented by a real batch. Items added through the
 * Add-item / bulk-import forms carry `currentStock` with NO batch until their
 * first batch-level mutation (receipt/adjustment), so a read-only availability
 * check that looked only at real batches would see an in-stock item as empty
 * and wrongly block its sale. This makes the sale PREVIEW treat that un-batched
 * stock as available. Read-only: never mutates state, and the synthetic lot
 * (negative id) is never committed — `applySaleDeduction` calls
 * `ensureOpeningBatch` first so the real drawdown always hits real batches.
 */
function virtualOpenBatchesFor(itemId: number): ItemBatch[] {
  const open = openBatchesFor(itemId);
  const item = state.items.find((i) => i.id === itemId);
  if (!item || item.currentStock <= 0) return open;
  const batched = +open.reduce((s, b) => s + b.qtyRemaining, 0).toFixed(2);
  const shortfall = +(item.currentStock - batched).toFixed(2);
  if (shortfall <= 0) return open;
  return [
    ...open,
    {
      id: -itemId,
      itemId,
      batchNo: `${item.sku}-OPEN`,
      receivedDate: item.lastUpdated,
      expiryDate: item.expiryDate,
      qtyReceived: shortfall,
      qtyRemaining: shortfall,
      unitCost: item.unitCost,
    },
  ];
}

/**
 * Guarantee an item's on-hand quantity is represented by real batches before a
 * batch-level mutation. Items created through the Add/Bulk-import forms (and
 * legacy direct receipts) carry `currentStock` without any batch; this
 * materializes that shortfall as an opening lot so the batch ledger and
 * `currentStock` can never drift once the item is restocked or adjusted.
 */
function ensureOpeningBatch(itemId: number) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item || item.currentStock <= 0) return;
  const batched = +openBatchesFor(itemId).reduce((s, b) => s + b.qtyRemaining, 0).toFixed(2);
  if (batched >= item.currentStock) return;
  const seq = state.batches.filter((b) => b.itemId === itemId).length + 1;
  const qty = +(item.currentStock - batched).toFixed(2);
  state.batches = [
    ...state.batches,
    {
      id: nextId(state.batches),
      itemId,
      batchNo: `${item.sku}-B${seq}`,
      receivedDate: item.lastUpdated,
      expiryDate: item.expiryDate,
      qtyReceived: qty,
      qtyRemaining: qty,
      unitCost: item.unitCost,
    },
  ];
}

/**
 * THE single rule-13 recalculation. Re-derives an item's whole balance from its
 * open batches (the source of truth) and writes it back to the item:
 *   • onHand  = Σ batch.qtyRemaining  (kept in `currentStock` too)
 *   • reserved / allocated / quarantined = Σ their batch encumbrances
 *   • available = Σ (qtyRemaining − reserved − allocated − quarantined)
 *   • unitCost  = weighted-average landed cost across on-hand quantity
 *   • totalValue = Σ (batchAvailableQty × batchUnitCost)   ← available, per spec
 *   • status / low-stock / reorder are driven by AVAILABLE, not physical on-hand
 * Never mutates the item's displayed total without going through the batches.
 * Returns the updated item (or undefined if the item is gone).
 */
/** One alert per item + status, so the crossing path and the startup backfill
    below can never raise the same shortage twice. */
function stockAlertId(item: InventoryItem): string {
  return `stock-${item.id}-${item.status === 'Out of Stock' ? 'out' : 'low'}`;
}

function buildStockAlert(item: InventoryItem): PosNotification {
  const outOfStock = item.status === 'Out of Stock';
  return {
    id: stockAlertId(item),
    type: outOfStock ? 'reorder-out' : 'reorder-low',
    title: outOfStock ? `Out of stock: ${item.name}` : `Low stock: ${item.name}`,
    message: outOfStock
      ? `${item.name} has run out. Reorder level is ${item.reorderPoint} ${item.unit} — raise a purchase order.`
      : `${item.name} has dropped to ${item.available} ${item.unit}, at or below its reorder level of ${item.reorderPoint} ${item.unit}. Time to reorder.`,
    timestamp: Date.now(),
    read: false,
  };
}

/**
 * Push a "time to reorder" notification into the shared notifications feed the
 * moment an item crosses its reorder level on the way DOWN — i.e. it was
 * healthy (In Stock) and has now fallen to Low Stock or Out of Stock. This is
 * purely a notification: it changes no stock, raises no PO, and is scoped to the
 * alert feed only. Firing strictly on the downward crossing means it never
 * repeats while the item sits at a low level, and never fires during startup /
 * reset recalcs (where the status doesn't actually change).
 */
function notifyReorderCrossing(
  prev: InventoryItem,
  next: InventoryItem,
): void {
  if (typeof window === 'undefined') return;
  const wasHealthy = prev.status !== 'Low Stock' && prev.status !== 'Out of Stock';
  const nowNeedsReorder = next.status === 'Low Stock' || next.status === 'Out of Stock';
  if (!wasHealthy || !nowNeedsReorder) return;
  const notification = buildStockAlert(next);
  setNotifications((prevList) =>
    prevList.some((n) => n.id === notification.id) ? prevList : [notification, ...prevList],
  );
}

/**
 * The crossing notifier only fires for items that fall while the app is open, so a
 * till sitting on a shortage it inherited shows nothing in the Notifications tab.
 * Raise one alert per item that is Low Stock or Out of Stock right now — the ids are
 * stable, so a reload never duplicates them and the feed matches the Inventory screen.
 */
function syncStockAlerts(): void {
  if (typeof window === 'undefined') return;
  const short = state.items.filter(
    (i) => i.status === 'Low Stock' || i.status === 'Out of Stock',
  );
  if (short.length === 0) return;
  setNotifications((prev) => {
    const have = new Set(prev.map((n) => n.id));
    const added = short.map(buildStockAlert).filter((a) => !have.has(a.id));
    return added.length === 0 ? prev : [...added, ...prev];
  });
}

export function recalcItemBalance(itemId: number): InventoryItem | undefined {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return undefined;

  const hasBatches = state.batches.some((b) => b.itemId === itemId);
  // No batch ledger yet (form-added / opening stock): treat physical on-hand as
  // fully available with no encumbrances — mirrors `deriveItem`.
  if (!hasBatches) {
    const updated = deriveItem({ ...item, lastUpdated: today() });
    state.items = state.items.map((i) => (i.id === itemId ? updated : i));
    notifyReorderCrossing(item, updated);
    return updated;
  }

  const bal = deriveStockBalance(openBatchesFor(itemId), item.unitCost);
  let status: ItemStatus;
  if (item.expiryDate && item.expiryDate < today()) status = 'Expired';
  else if (bal.available <= 0) status = 'Out of Stock';
  else if (bal.available <= item.reorderPoint) status = 'Low Stock';
  else status = 'In Stock';

  const updated: InventoryItem = {
    ...item,
    currentStock: bal.onHand,
    onHand: bal.onHand,
    reserved: bal.reserved,
    allocated: bal.allocated,
    quarantined: bal.quarantined,
    available: bal.available,
    unitCost: bal.unitCost,
    totalValue: bal.totalValue,
    status,
    lastUpdated: today(),
  };
  state.items = state.items.map((i) => (i.id === itemId ? updated : i));
  notifyReorderCrossing(item, updated);
  return updated;
}

/**
 * Re-derive an item from its batches AND log a stock movement. Thin wrapper over
 * `recalcItemBalance` (the shared recalc) so every receipt / correction / draw
 * updates the balance and the audit trail together, and Stock Levels, Low Stock,
 * the cashier and reports never disagree.
 */
function syncItemFromBatches(
  itemId: number,
  type: MovementType,
  qtyChange: number,
  reason: string,
  user: string,
) {
  const before = state.items.find((i) => i.id === itemId)?.currentStock ?? 0;
  const updated = recalcItemBalance(itemId);
  if (!updated) return;
  // Movement logs what ACTUALLY moved (the recalc may clamp/round), not the
  // requested delta — keeps the audit trail consistent with balances.
  const actual = +(updated.currentStock - before).toFixed(2);
  state.movements = [
    { id: nextId(state.movements), itemId, date: today(), type, qtyChange: actual, balanceAfter: updated.currentStock, reason, user },
    ...state.movements,
  ];
}

export interface RestockLot {
  qty: number;
  unitCost: number;
  expiryDate: string | null;
  supplierId: number;
}

/**
 * Receive a new lot of an item: append a real batch (its own cost + expiry,
 * consumed FIFO later) and re-derive the item. Unlike the old UI-only overlay
 * this persists — every tab and the cashier see the new stock and the updated
 * weighted-average cost immediately.
 */
/**
 * One-shot procurement: raise a Sent PO for the given supplier and immediately
 * receive it in full. This is THE single entry point for "stock came in from a
 * supplier" — used by Restock and by opening stock on a new item — so every
 * such event flows through the same paper trail: a PO appears in the
 * Procurement tab, a receipt is logged, the supplier is billed (outstanding +
 * totalSpend), and batches are created for FIFO wastage/sales. Stock never
 * enters "for free". Returns the created PO.
 */
export function procureAndReceive(input: {
  supplierId: number;
  receivedBy?: string;
  notes?: string;
  /** How this demand was raised — a new item's opening stock or a restock. */
  kind?: 'restock' | 'new';
  items: {
    itemId: number;
    itemName: string;
    qty: number;
    unitCost: number;
    expiryDate?: string | null;
  }[];
}): PurchaseOrder {
  const lines = input.items.filter((l) => l.qty > 0);
  const po = createPurchaseOrder({
    supplierId: input.supplierId,
    items: lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qtyOrdered: l.qty,
      unitCost: l.unitCost,
    })),
    expectedDelivery: today(),
    notes: input.notes ?? '',
    status: 'Sent',
    kind: input.kind ?? 'restock',
  });
  receiveGoods({
    poId: po.id,
    supplierId: input.supplierId,
    dateReceived: today(),
    receivedBy: input.receivedBy ?? actorName(),
    notes: input.notes ?? '',
    items: lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qtyReceived: l.qty,
      unitCost: l.unitCost,
      condition: 'Good' as const,
      expiryDate: l.expiryDate,
    })),
  });
  return po;
}

/**
 * Raise a purchase order WITHOUT receiving it. This is the front half of the
 * procurement cycle: a restock or a new item's opening stock creates a live
 * `Sent` PO that lands in the Procurement tab with its batch number reserved
 * and its full quantity still outstanding. No stock is added and no supplier is
 * billed yet — that only happens when the user opens the receiving worksheet on
 * that PO and confirms the GRN (receiveGoods), which is what books the batch
 * into Stock Levels. This keeps the demand → PO → receive → batch flow honest
 * instead of adding stock "for free" the instant a restock is entered.
 */
export function procurePending(input: {
  supplierId: number;
  notes?: string;
  /** How this demand was raised — a new item's opening stock or a restock. */
  kind?: 'restock' | 'new';
  items: {
    itemId: number;
    itemName: string;
    qty: number;
    unitCost: number;
    expiryDate?: string | null;
  }[];
}): PurchaseOrder {
  const lines = input.items.filter((l) => l.qty > 0);
  return createPurchaseOrder({
    supplierId: input.supplierId,
    items: lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qtyOrdered: l.qty,
      unitCost: l.unitCost,
    })),
    expectedDelivery: today(),
    notes: input.notes ?? '',
    status: 'Sent',
    kind: input.kind ?? 'restock',
  });
}

export function restockItem(itemId: number, lot: RestockLot, user = actorName()) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item || lot.qty <= 0) return;
  // A restock raises a real, pending purchase order — it does NOT add stock on
  // its own. procurePending creates a Sent PO that shows up in the Procurement
  // tab with its batch reserved and its full quantity still outstanding. The
  // stock only lands (as a new FIFO batch in Stock Levels) once the user opens
  // that PO's receiving worksheet and confirms the GRN, where they can record a
  // full / partial / over / nothing delivery and the price is trued up there.
  procurePending({
    supplierId: lot.supplierId ?? item.preferredSupplierId,
    kind: 'restock',
    notes: 'Restock from Stock Levels',
    items: [
      {
        itemId,
        itemName: item.name,
        qty: lot.qty,
        unitCost: lot.unitCost,
        expiryDate: lot.expiryDate,
      },
    ],
  });
}

/**
 * Manually correct on-hand quantity (stock-take, found stock, shrinkage). A
 * positive change books a correction lot; a negative change draws the oldest
 * batches down FIFO. When adding stock the caller may pass the ACTUAL unit cost
 * (price) of that lot — e.g. found stock bought at a different price — so the
 * item's weighted-average cost and total value true up exactly like a receipt.
 * If no cost is supplied (or it is invalid) the current average cost is used, so
 * a plain quantity correction never changes the price. The item is re-derived
 * either way and a Manual Adjust movement records who/why for the audit trail.
 */
export function adjustStockManual(
  itemId: number,
  qtyChange: number,
  reason: string,
  user = actorName(),
  unitCost?: number,
) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item || qtyChange === 0) return;
  const prevStock = item.currentStock;
  ensureOpeningBatch(itemId);
  let adjBatchId: number | null = null;
  let consumedNote = '';
  if (qtyChange > 0) {
    // Use the supplied price when it is a valid, non-negative number; otherwise
    // fall back to the item's current average cost (price-neutral correction).
    const lotCost =
      typeof unitCost === 'number' && Number.isFinite(unitCost) && unitCost >= 0
        ? +unitCost.toFixed(2)
        : item.unitCost;
    const seq = state.batches.filter((b) => b.itemId === itemId).length + 1;
    adjBatchId = nextId(state.batches);
    state.batches = [
      ...state.batches,
      {
        id: adjBatchId,
        itemId,
        batchNo: `${item.sku}-ADJ${seq}`,
        receivedDate: today(),
        expiryDate: null,
        qtyReceived: qtyChange,
        qtyRemaining: qtyChange,
        unitCost: lotCost,
      },
    ];
  } else {
    const { consumed } = previewWastageDraw(itemId, -qtyChange);
    const drawn = new Map(consumed.map((c) => [c.batchId, c.qty]));
    state.batches = state.batches.map((b) =>
      drawn.has(b.id) ? { ...b, qtyRemaining: +(b.qtyRemaining - (drawn.get(b.id) ?? 0)).toFixed(2) } : b,
    );
    if (consumed.length === 1 && consumed[0].batchId > 0) adjBatchId = consumed[0].batchId;
    else if (consumed.length > 1) consumedNote = `FIFO lots: ${consumed.map((c) => `#${c.batchId}×${c.qty}`).join(', ')}`;
  }
  syncItemFromBatches(itemId, 'Manual Adjust', qtyChange, reason, user);
  const newStock = state.items.find((i) => i.id === itemId)?.currentStock ?? prevStock;
  recordInventoryTransaction({
    itemId,
    batchId: adjBatchId,
    type: qtyChange > 0 ? 'STOCK_ADJUSTMENT_IN' : 'STOCK_ADJUSTMENT_OUT',
    quantity: +(newStock - prevStock).toFixed(2),
    previousBalance: prevStock,
    newBalance: newStock,
    referenceType: 'Adjustment',
    referenceId: `ADJ-${itemId}-${Date.now()}`,
    reason,
    userId: user,
    notes: consumedNote,
  });
  recordAuditEvent({
    action: 'STOCK_ADJUSTMENT',
    summary: `Stock adjustment for ${item.name}: ${prevStock} → ${newStock} (${qtyChange > 0 ? '+' : ''}${qtyChange} ${item.unit})`,
    field: 'currentStock',
    oldValue: prevStock,
    newValue: newStock,
    reason,
    source: { type: 'item', id: itemId, ref: item.sku },
    chain: { itemId, batchId: adjBatchId },
    user,
  });
  emit();
}

/* ------------------------------ Item CRUD --------------------------------- */

/** Category → SKU prefix, matching the shipped seed SKUs (PRD-001, MET-001…). */
const SKU_PREFIX: Record<string, string> = {
  Produce: 'PRD',
  Meat: 'MET',
  Dairy: 'DAI',
  'Dry Goods': 'DRY',
  Beverages: 'BEV',
  Cleaning: 'CLN',
  Equipment: 'EQP',
  Spices: 'SPC',
};

/** The SKU prefix for a category — mapped for known ones, first 3 letters else. */
export function skuPrefixFor(category: string): string {
  return SKU_PREFIX[category] ?? category.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase();
}

/**
 * A fresh, unique SKU for a category: `<PREFIX>-<3-digit next>`, where the
 * number is one past the highest existing number already using that prefix.
 */
export function generateSku(category: string): string {
  const prefix = skuPrefixFor(category);
  const max = state.items.reduce((m, i) => {
    const match = i.sku.match(new RegExp(`^${prefix}-(\\d+)$`));
    return match ? Math.max(m, Number(match[1])) : m;
  }, 0);
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

export interface SaveItemInput {
  id?: number;
  name: string;
  sku: string;
  category: ItemCategory;
  unit: ItemUnit;
  itemType: ItemType;
  /** Purchase Price Per Unit → unitCost. */
  unitCost: number;
  /** Sell Price → sellPrice (kept only for Purchasable items). */
  sellPrice?: number | null;
  preferredSupplierId: number;
  /** Opening Stock (units) → currentStock. */
  openingStock: number;
  /** Low Stock Threshold (units) → reorderPoint. */
  reorderPoint: number;
  /** Visibility in POS toggle → visibleInPos. */
  visibleInPos: boolean;
}

/**
 * Create (no id) or update (id present) an inventory item. Runs `deriveItem` so
 * status/totalValue never drift, and on create logs an "Opening Balance"
 * movement. Emits so every tab and the cashier update instantly.
 */
export function saveItem(input: SaveItemInput): InventoryItem {
  const purchasable = input.itemType === 'Purchasable';
  const sellPrice = purchasable ? (input.sellPrice ?? 0) : null;

  if (input.id) {
    const existing = state.items.find((i) => i.id === input.id);
    if (!existing) throw new Error(`Item ${input.id} not found`);
    const updated = deriveItem({
      ...existing,
      name: input.name,
      sku: input.sku,
      category: input.category,
      unit: input.unit,
      itemType: input.itemType,
      unitCost: input.unitCost,
      sellPrice,
      preferredSupplierId: input.preferredSupplierId,
      currentStock: input.openingStock,
      reorderPoint: input.reorderPoint,
      visibleInPos: purchasable ? input.visibleInPos : false,
      lastUpdated: today(),
    });
    state.items = state.items.map((i) => (i.id === input.id ? updated : i));
    emit();
    return updated;
  }

  const id = nextId(state.items);
  const supplierExists = state.suppliers.some((s) => s.id === input.preferredSupplierId);
  // Opening stock is treated as a real purchase from the preferred supplier, so
  // it flows through the same PO → receive → batch cycle as a restock. The item
  // starts at 0 and a pending PO is raised; the batch is only booked once that
  // PO is received in Procurement — otherwise the quantity would be counted
  // twice (once as opening stock, once again on receipt).
  const billOpeningStock = input.openingStock > 0 && supplierExists;
  // Reorder Level is optional on the form. When it is left blank (0) but the item
  // is stocked with an opening quantity, fall back to a sensible default derived
  // from that quantity so the item still participates in the normal low-stock →
  // reorder cycle — i.e. it behaves exactly like an item that had a reorder level
  // set. An explicitly entered reorder level is always honoured untouched.
  const effectiveReorder =
    input.reorderPoint > 0
      ? input.reorderPoint
      : input.openingStock > 0
        ? Math.max(1, Math.ceil(input.openingStock / 2))
        : 0;
  const created = deriveItem({
    id,
    sku: input.sku,
    name: input.name,
    category: input.category,
    unit: input.unit,
    currentStock: billOpeningStock ? 0 : input.openingStock,
    parLevel: Math.max(effectiveReorder, input.openingStock),
    reorderPoint: effectiveReorder,
    unitCost: input.unitCost,
    totalValue: 0,
    preferredSupplierId: input.preferredSupplierId,
    location: 'Dry Storage A',
    expiryDate: null,
    lastUpdated: today(),
    status: 'In Stock',
    notes: '',
    itemType: input.itemType,
    sellPrice,
    visibleInPos: purchasable ? input.visibleInPos : false,
    // The approval gate is removed — every item is immediately approved, so it
    // appears in the Recipe builder and everywhere else without any sign-off.
    approvalStatus: 'Approved',
  });
  state.items = [...state.items, created];

  if (billOpeningStock) {
    // Raise a pending Sent PO for the opening stock. It shows in Procurement and
    // is only booked into Stock Levels once the user receives it there.
    procurePending({
      supplierId: input.preferredSupplierId,
      kind: 'new',
      notes: `Opening stock for ${input.name}`,
      items: [
        {
          itemId: id,
          itemName: input.name,
          qty: input.openingStock,
          unitCost: input.unitCost,
        },
      ],
    });
    return state.items.find((i) => i.id === id) ?? created;
  }

  // No supplier / no opening stock: record a plain Opening Balance movement so
  // the item's history still starts from its first count.
  state.movements = [
    {
      id: nextId(state.movements),
      itemId: id,
      date: today(),
      type: 'Manual Adjust',
      qtyChange: input.openingStock,
      balanceAfter: input.openingStock,
      reason: 'Opening Balance',
      user: actorName(),
    },
    ...state.movements,
  ];
  emit();
  return created;
}

export interface UpdateParLevelsInput {
  itemId: number;
  /** Target stock level (units) the shelf is restocked up to. */
  parLevel: number;
  /** The trigger at which the item is treated as Low Stock and reordered. */
  reorderPoint: number;
  reason: string;
  user?: string;
}

/**
 * Rule 15's metadata rule, applied to the reorder policy: `parLevel` used to be
 * write-once at item create, so it silently froze at whatever the item was
 * opened with. This is the only sanctioned setter for both thresholds. It moves
 * no stock — it re-runs `deriveItem` so status/available never drift, and writes
 * one audited event per changed field.
 */
export function updateItemParLevels(input: UpdateParLevelsInput): MutationResult {
  const item = state.items.find((i) => i.id === input.itemId);
  if (!item) return { ok: false, reason: 'Item not found' };
  if (!input.reason?.trim()) return { ok: false, reason: 'A reason is required' };

  const parLevel = +Number(input.parLevel ?? 0).toFixed(3);
  const reorderPoint = +Number(input.reorderPoint ?? 0).toFixed(3);
  if (!Number.isFinite(parLevel) || !Number.isFinite(reorderPoint)) {
    return { ok: false, reason: 'Par level and reorder level must be numbers' };
  }
  if (parLevel < 0 || reorderPoint < 0) {
    return { ok: false, reason: 'Par level and reorder level cannot be negative' };
  }
  if (reorderPoint > parLevel) {
    return { ok: false, reason: 'The reorder level cannot sit above the par level' };
  }

  const parChanged = parLevel !== (item.parLevel ?? 0);
  const reorderChanged = reorderPoint !== item.reorderPoint;
  if (!parChanged && !reorderChanged) return { ok: true };

  const user = input.user ?? actorName();
  const updated = deriveItem({ ...item, parLevel, reorderPoint });
  state.items = state.items.map((i) => (i.id === item.id ? updated : i));

  if (parChanged) {
    recordAuditEvent({
      action: 'PAR_LEVEL_SET',
      summary: `Par level for ${item.name}: ${item.parLevel} → ${parLevel} ${item.unit}`,
      field: 'parLevel',
      oldValue: item.parLevel,
      newValue: parLevel,
      reason: input.reason.trim(),
      source: { type: 'item', id: item.id, ref: item.sku },
      user,
    });
  }
  if (reorderChanged) {
    recordAuditEvent({
      action: 'PAR_LEVEL_SET',
      summary: `Reorder level for ${item.name}: ${item.reorderPoint} → ${reorderPoint} ${item.unit}`,
      field: 'reorderPoint',
      oldValue: item.reorderPoint,
      newValue: reorderPoint,
      reason: input.reason.trim(),
      source: { type: 'item', id: item.id, ref: item.sku },
      user,
    });
  }
  emit();
  return { ok: true };
}

export interface DeleteItemResult {
  ok: boolean;
  /** When blocked, the product/recipe name that still depends on the item. */
  blockedBy?: string;
}

/** The first active recipe that still uses the given item, if any. */
export function recipeUsingItem(itemId: number): InventoryRecipe | undefined {
  return state.recipes.find((r) => r.active && r.lines.some((l) => l.itemId === itemId));
}

/**
 * Delete an item. Blocked when an active recipe still depends on it (the caller
 * is told which product) unless `force` is set to confirm the cascade.
 */
export function deleteItem(id: number, force = false): DeleteItemResult {
  const blocker = recipeUsingItem(id);
  if (blocker && !force) {
    return { ok: false, blockedBy: blocker.linkedProduct || blocker.name };
  }
  state.items = state.items.filter((i) => i.id !== id);
  emit();
  return { ok: true };
}

/* ------------------------------- Recipes ---------------------------------- */

export interface SaveRecipeInput {
  id?: number;
  name: string;
  linkedProduct: string;
  /** Product variant (size/option) this recipe is for; '' when size-less. */
  variant?: string;
  sellingPrice: number;
  lines: RecipeLine[];
}

/** Create or update a persisted recipe, then notify subscribers. */
export function saveRecipe(input: SaveRecipeInput): InventoryRecipe {
  const variant = (input.variant ?? '').trim();
  if (input.id) {
    let saved!: InventoryRecipe;
    state.recipes = state.recipes.map((r) => {
      if (r.id !== input.id) return r;
      saved = { ...r, ...input, variant, id: r.id };
      return saved;
    });
    emit();
    return saved;
  }
  const created: InventoryRecipe = {
    id: nextId(state.recipes),
    name: input.name,
    linkedProduct: input.linkedProduct,
    variant,
    sellingPrice: input.sellingPrice,
    lines: input.lines,
    active: true,
  };
  state.recipes = [created, ...state.recipes];
  emit();
  return created;
}

/** Canonical variant normalization for size aliases (S -> small, M -> medium, etc.) */
function normalizeVariant(v?: string): string {
  const s = (v ?? '').trim().toLowerCase();
  if (s === 's' || s === 'small') return 'small';
  if (s === 'm' || s === 'med' || s === 'medium') return 'medium';
  if (s === 'l' || s === 'large') return 'large';
  if (s === 'xl' || s === 'x-large' || s === 'extra large' || s === 'extralarge') return 'x-large';
  return s;
}

/**
 * Resolve the active recipe for a specific product + variant. Matching is
 * case-insensitive on the product name and normalized on the variant (handling
 * both full names like 'Small' and aliases like 'S'), so each size draws its OWN
 * recipe and a product/variant with no saved recipe returns undefined.
 */
export function recipeFor(
  recipes: InventoryRecipe[],
  productName: string,
  variant?: string,
): InventoryRecipe | undefined {
  const pn = (productName ?? '').trim().toLowerCase();
  if (!pn) return undefined;
  const targetVar = normalizeVariant(variant);
  return recipes.find(
    (r) =>
      r.active &&
      r.linkedProduct.trim().toLowerCase() === pn &&
      normalizeVariant(r.variant) === targetVar,
  );
}

export function deleteRecipe(id: number) {
  state.recipes = state.recipes.filter((r) => r.id !== id);
  emit();
}

/* --------------------- Product rename/delete cascades --------------------- */
// Recipes link to products by NAME (`linkedProduct`), not id. Without these
// cascades a product rename would orphan its recipes (till sale of the renamed
// product would find no recipe and the checkout would block with "No Recipe
// Found"), and a product delete would leave its recipes active forever — where
// a future product re-created with the same name silently inherits the stale
// ingredient list and the till deducts the OLD recipe.

/** Point every recipe of `from` at the renamed product `to`. Case-insensitive. */
export function renameRecipesForProduct(from: string, to: string): number {
  const fromKey = (from ?? '').trim().toLowerCase();
  const toName = (to ?? '').trim();
  if (!fromKey || !toName || fromKey === toName.toLowerCase()) return 0;
  let count = 0;
  state.recipes = state.recipes.map((r) => {
    if (r.linkedProduct.trim().toLowerCase() !== fromKey) return r;
    count++;
    return { ...r, linkedProduct: toName };
  });
  if (count) emit();
  return count;
}

/** Re-key a product's recipes after a variant-label rename (S → Regular etc). */
export function renameVariantInRecipes(
  productName: string,
  fromVariant: string,
  toVariant: string,
): number {
  const key = (productName ?? '').trim().toLowerCase();
  const fromKey = normalizeVariant(fromVariant);
  const to = (toVariant ?? '').trim();
  if (!key || !fromKey) return 0;
  let count = 0;
  state.recipes = state.recipes.map((r) => {
    if (!r.active || r.linkedProduct.trim().toLowerCase() !== key) return r;
    if (normalizeVariant(r.variant) !== fromKey) return r;
    count++;
    return { ...r, variant: to };
  });
  if (count) emit();
  return count;
}

/**
 * Cascade a product delete: deactivate its recipes (not delete — the history
 * stays in the Recipes tab, and `recipeFor` only reads active recipes, so a
 * product later re-created with the same name cannot silently inherit a stale
 * ingredient list). Returns the number deactivated.
 */
export function deactivateRecipesForProduct(productName: string): number {
  const key = (productName ?? '').trim().toLowerCase();
  if (!key) return 0;
  let count = 0;
  state.recipes = state.recipes.map((r) => {
    if (!r.active || r.linkedProduct.trim().toLowerCase() !== key) return r;
    count++;
    return { ...r, active: false };
  });
  if (count) emit();
  return count;
}

/* -------------------------- Sale-deduction engine ------------------------- */
//
// Turns a paid till order into a real inventory drawdown: every sold line
// resolves its per-VARIANT recipe, the recipe quantities are multiplied by the
// units sold and converted from recipe units (g/ml/pcs) to the ingredient's
// bulk stock unit (kg/ltr/pcs), and the result is drawn FIFO — oldest lot
// first, costed at each lot's real price — mirroring the wastage
// drawdown/reversal pattern above so the two never diverge.

/**
 * Recipe unit → bulk stock unit divisor. Recipes measure kg/ltr items in their
 * smaller unit (grams / millilitres), everything else is 1:1. This matches the
 * conversion the Recipes builder uses when costing a line.
 */
export function recipeUnitDivisor(unit: ItemUnit): number {
  return unit === 'kg' || unit === 'ltr' ? 1000 : 1;
}

/** One ingredient's resolved draw for a whole order (aggregated across lines). */
export interface SaleDeductionLine {
  itemId: number;
  itemName: string;
  unit: ItemUnit;
  /** Bulk qty the order needs (Σ recipe qty × units sold ÷ conversion). */
  qtyRequired: number;
  /** Bulk qty currently on hand across open batches. */
  available: number;
  /** How much of `qtyRequired` cannot be met from stock (0 when fully covered). */
  shortBy: number;
  /** FIFO cost of the draw, blended across the exact lots consumed. */
  cost: number;
  /** Per-batch breakdown actually drawn (used to commit and to reverse). */
  drawn: BatchConsumption[];
}

export interface SaleShortage {
  itemId: number;
  itemName: string;
  unit: ItemUnit;
  shortBy: number;
}

export interface SaleDeductionPreview {
  lines: SaleDeductionLine[];
  totalCost: number;
  hasShortage: boolean;
  shortages: SaleShortage[];
  /** Sold lines that require a recipe but have none defined yet. */
  missingRecipes: { name: string }[];
  /** True when any recipe-required line has no recipe (blocks the sale). */
  hasMissingRecipe: boolean;
}

/** A single sold line the engine can deduct from (carries its variant). */
export interface SaleOrderLine {
  /** Catalogue product name, matched to a recipe's `linkedProduct`. */
  productName?: string;
  /** Fallback display name (e.g. "Chicken Tikka (Large)") if productName absent. */
  name?: string;
  /** Variant/size the line was sold as; '' for size-less products. */
  variant?: string;
  /** Units of this line sold. */
  quantity: number;
  /** Deals/bundles resolve their contents per-component (each component's own
   *  recipe or purchasable item) instead of needing a deal-level recipe. */
  isDeal?: boolean;
  /** When this line is a deal, the itemized components inside it to deduct. */
  dealComponents?: { productName?: string; name: string; variant?: string; quantity: number }[];
}

export interface SaleOrder {
  id: string | number;
  items: SaleOrderLine[];
}

/**
 * Find the Purchasable stock item a till product is re-sold as-is (e.g. a
 * bottled drink that is its own finished-good stock line). Matching is done on
 * the same product name the Recipes builder links to (`linkedProduct`), so a
 * purchasable product with no saved recipe still deducts its own inventory
 * item directly instead of slipping through with zero deduction. Non-purchasable
 * products return undefined and must be deducted via a recipe instead.
 */
function purchasableItemFor(productName: string): InventoryItem | undefined {
  const key = (productName ?? '').trim().toLowerCase();
  if (!key) return undefined;
  return state.items.find(
    (i) => i.itemType === 'Purchasable' && i.name.trim().toLowerCase() === key,
  );
}

/** Add a bulk-unit demand to the aggregated order demand (recipe lines + direct sales). */
function addRequiredBulkDemand(required: Map<number, number>, itemId: number, bulkQty: number) {
  if (!Number.isFinite(bulkQty) || bulkQty <= 0) return;
  required.set(itemId, +((required.get(itemId) ?? 0) + bulkQty).toFixed(4));
}

/**
 * Resolve the recipe a deal component deducts through (its own product recipe,
 * falling back to the composite display name). MUST stay in lockstep with
 * Case 1 of `aggregateSaleDemand` — the guard and the deduction engine share
 * this one chain, so the component that "deducts nothing" is always the exact
 * component the missing-recipe guard flags. They can never disagree.
 */
function resolveDealComponentRecipe(
  comp: { productName?: string; name: string; variant?: string },
): InventoryRecipe | undefined {
  const compName = comp.productName ?? comp.name ?? '';
  let recipe = recipeFor(state.recipes, compName, comp.variant);
  if (!recipe && comp.name && comp.name !== comp.productName) {
    recipe = recipeFor(state.recipes, comp.name, comp.variant);
  }
  return recipe;
}

/**
 * Compute the aggregated per-ingredient bulk demand for an order by resolving
 * each sold line's per-variant recipe. When a line is a Deal/Combo, each
 * individual product component inside the deal is resolved to its own recipe.
 * A sold line with NO recipe that matches a Purchasable stock item (a product
 * bought ready-made and re-sold as-is) is deducted as that item directly — 1
 * till unit = 1 bulk unit of the item's own stock.
 */
function aggregateSaleDemand(order: SaleOrder): Map<number, number> {
  const required = new Map<number, number>();
  for (const line of order.items ?? []) {
    const lineUnits = Number(line.quantity) || 0;
    if (lineUnits <= 0) continue;

    // Case 1: Deal line with itemized product components
    if (line.dealComponents && line.dealComponents.length > 0) {
      for (const comp of line.dealComponents) {
        const compUnits = (Number(comp.quantity) || 1) * lineUnits;
        if (compUnits <= 0) continue;
        const compName = comp.productName ?? comp.name ?? '';
        const recipe = resolveDealComponentRecipe(comp);
        if (recipe) {
          for (const rl of recipe.lines) {
            const item = state.items.find((i) => i.id === rl.itemId);
            if (!item) continue;
            addRequiredBulkDemand(required, rl.itemId, (rl.qty * compUnits) / recipeUnitDivisor(item.unit));
          }
        } else {
          // No recipe — a purchasable component is its own stock item, deduct it directly.
          const direct = purchasableItemFor(compName);
          if (direct) addRequiredBulkDemand(required, direct.id, compUnits);
        }
      }
      continue;
    }

    // Case 2: Standard individual menu product
    const productName = line.productName ?? line.name ?? '';
    let recipe = recipeFor(state.recipes, productName, line.variant);
    if (!recipe && line.name && line.name !== line.productName) {
      recipe = recipeFor(state.recipes, line.name, line.variant);
    }
    if (recipe) {
      for (const rl of recipe.lines) {
        const item = state.items.find((i) => i.id === rl.itemId);
        if (!item) continue;
        addRequiredBulkDemand(required, rl.itemId, (rl.qty * lineUnits) / recipeUnitDivisor(item.unit));
      }
    } else {
      // No recipe — a purchasable product is its own stock item, deduct it
      // directly (1 till unit = 1 bulk unit of the item's own stock).
      const direct = purchasableItemFor(productName);
      if (direct) addRequiredBulkDemand(required, direct.id, lineUnits);
    }
  }
  return required;
}

/**
 * Preview the FIFO drawdown a paid order would cause WITHOUT mutating state.
 * Returns the per-ingredient batch breakdown and cost, and flags any ingredient
 * that would go negative (`shortages`) so checkout can block the sale.
 */
export function previewSaleDeduction(order: SaleOrder): SaleDeductionPreview {
  const required = aggregateSaleDemand(order);
  const lines: SaleDeductionLine[] = [];
  for (const [itemId, qtyRequired] of Array.from(required.entries())) {
    const item = state.items.find((i) => i.id === itemId);
    if (!item || qtyRequired <= 0) continue;
    // Draw against a VIRTUAL batch list so un-batched on-hand stock (items
    // added via the form that never received a batch) counts as available.
    const virtual = virtualOpenBatchesFor(itemId);
    const draw = fifoDrawCost(virtual, itemId, qtyRequired, item.unitCost);
    const available = +virtual.reduce((s, b) => s + b.qtyRemaining, 0).toFixed(3);
    lines.push({
      itemId,
      itemName: item.name,
      unit: item.unit,
      qtyRequired: +qtyRequired.toFixed(3),
      available,
      shortBy: draw.shortBy,
      cost: draw.cost,
      drawn: draw.drawn,
    });
  }
  const shortages: SaleShortage[] = lines
    .filter((l) => l.shortBy > 0)
    .map((l) => ({ itemId: l.itemId, itemName: l.itemName, unit: l.unit, shortBy: l.shortBy }));

  // A product-bearing line with no way to deduct stock cannot be sold: every
  // sellable product must be resolvable to a recipe OR (for a purchasable,
  // re-sold-as-is product) to its own Purchasable stock item. Deals are NOT
  // exempt — each product component inside a deal is checked the same way
  // (its own recipe, or its own purchasable item), and a deal that carries no
  // itemized components at all (it would deduct nothing) is flagged under the
  // deal's own name. Every unresolved entry surfaces at the till as its OWN
  // separate "No Recipe Found" toast, keyed by that product's name.
  //
  // The resolution chain mirrors `aggregateSaleDemand` exactly (component:
  // `productName ?? name` recipe → `name` recipe → direct purchasable), so
  // the component that "deducts nothing" is always the exact component that
  // gets flagged here — the guard and the deduction engine never disagree.
  const missingRecipes: { name: string }[] = [];
  for (const line of order.items ?? []) {
    const units = Number(line.quantity) || 0;
    if (units <= 0) continue;
    const key = (line.productName ?? line.name ?? '').trim();
    // --- Deal line: guard every product component inside the deal ---
    if (line.isDeal) {
      const comps = line.dealComponents ?? [];
      if (comps.length === 0) {
        // No itemized components → the deal deducts nothing at all.
        if (key && !missingRecipes.some((m) => m.name === key)) missingRecipes.push({ name: key });
        continue;
      }
      for (const comp of comps) {
        const compUnits = (Number(comp.quantity) || 1) * units;
        if (compUnits <= 0) continue;
        const compKey = (comp.productName ?? comp.name ?? '').trim();
        if (!compKey) continue; // truly unidentifiable component — no name to key a deduction
        const resolvedViaRecipe = !!resolveDealComponentRecipe(comp);
        // A purchasable component is its own stock item, so it can be deducted
        // without a recipe — matching the direct fallback in `aggregateSaleDemand`.
        const resolvedViaDirect = !!purchasableItemFor(compKey);
        if (!resolvedViaRecipe && !resolvedViaDirect) {
          if (!missingRecipes.some((m) => m.name === compKey)) missingRecipes.push({ name: compKey });
        }
      }
      continue;
    }
    // --- Regular product line ---
    if (!key) continue; // truly unidentifiable line — no name to key a deduction
    const resolvedViaRecipe = !!recipeFor(state.recipes, line.productName ?? line.name ?? '', line.variant);
    // A purchasable product is its own stock item, so it can be deducted
    // without a recipe — matching the direct fallback in `aggregateSaleDemand`.
    const resolvedViaDirect = !!purchasableItemFor(key);
    if (!resolvedViaRecipe && !resolvedViaDirect) {
      const label = line.name || (line.variant ? `${key} (${line.variant})` : key);
      if (!missingRecipes.some((m) => m.name === label)) missingRecipes.push({ name: label });
    }
  }

  return {
    lines,
    totalCost: +lines.reduce((s, l) => s + l.cost, 0).toFixed(2),
    hasShortage: shortages.length > 0,
    shortages,
    missingRecipes,
    hasMissingRecipe: missingRecipes.length > 0,
  };
}

/**
 * Commit the drawdown for a paid order: this is the step that actually
 * "minuses" stock. Draws the previewed FIFO quantities out of their batches,
 * logs an Order Deduction movement per ingredient, and stores the exact
 * breakdown keyed by order id so the sale can later be reversed lot-for-lot.
 * Returns the preview it applied.
 */
export function applySaleDeduction(order: SaleOrder, user = 'System'): SaleDeductionPreview {
  // IDEMPOTENCY GUARD — consume inventory EXACTLY ONCE per finalized sale.
  // The order id is the idempotency key: if this order was already committed
  // (its per-order batch breakdown is on record), a repeat call (checkout
  // retry, duplicate event, double-submit) is a no-op that returns the draw
  // already applied — it must never draw stock down a second time. Note the
  // audit ledger is separately deduped by `sourceKey` in
  // `recordInventoryTransaction`; this guard protects the batch/stock mutation
  // itself, which that dedupe does not cover.
  const existingKey = String(order.id);
  const already = state.saleDeductions[existingKey];
  if (already && already.length) {
    const shortages: SaleShortage[] = already
      .filter((l) => l.shortBy > 0)
      .map((l) => ({ itemId: l.itemId, itemName: l.itemName, unit: l.unit, shortBy: l.shortBy }));
    return {
      lines: already,
      totalCost: +already.reduce((s, l) => s + l.cost, 0).toFixed(2),
      hasShortage: shortages.length > 0,
      shortages,
      missingRecipes: [],
      hasMissingRecipe: false,
    };
  }

  // Materialize any un-batched on-hand stock into a real opening lot BEFORE
  // previewing, so the committed drawdown always draws from real batch ids
  // (never the synthetic preview-only lot) and can be reversed lot-for-lot.
  for (const itemId of Array.from(aggregateSaleDemand(order).keys())) ensureOpeningBatch(itemId);
  const preview = previewSaleDeduction(order);
  const orderRef = `ORD-${String(order.id)}`;
  const ref = `Sale ${orderRef}`;
  for (const line of preview.lines) {
    const prevStock = state.items.find((i) => i.id === line.itemId)?.currentStock ?? 0;
    const drawn = new Map(line.drawn.map((c) => [c.batchId, c.qty]));
    state.batches = state.batches.map((b) =>
      drawn.has(b.id)
        ? { ...b, qtyRemaining: +(b.qtyRemaining - (drawn.get(b.id) ?? 0)).toFixed(3) }
        : b,
    );
    const actual = +line.drawn.reduce((s, c) => s + c.qty, 0).toFixed(3);
    if (actual > 0) adjustStockSilently(line.itemId, -actual, 'Order Deduction', ref, user);
    // Audit ledger: one RECIPE_CONSUMPTION entry per lot drawn for this sale,
    // so a sale can be traced to the exact batches and cost it consumed.
    let running = prevStock;
    line.drawn.forEach((c) => {
      if (c.qty <= 0) return;
      const prev = running;
      running = +(running - c.qty).toFixed(3);
      recordInventoryTransaction({
        itemId: line.itemId,
        batchId: c.batchId > 0 ? c.batchId : null,
        type: 'RECIPE_CONSUMPTION',
        quantity: -c.qty,
        unitCost: c.unitCost,
        totalCost: +(c.qty * c.unitCost).toFixed(2),
        previousBalance: prev,
        newBalance: running,
        referenceType: 'Sale',
        referenceId: orderRef,
        reason: 'Sold / recipe consumption',
        userId: user,
        sourceKey: `sale:${order.id}:item:${line.itemId}:batch:${c.batchId}`,
      });
    });
  }
  state.saleDeductions = { ...state.saleDeductions, [String(order.id)]: preview.lines };
  emit();
  return preview;
}

/**
 * Reverse a previously-applied sale drawdown: restore the exact consumed
 * quantities to their originating batches and log a Return movement per
 * ingredient. Used when an order is REVERSED (returned) — refunds deliberately
 * do NOT call this, since refunded food is assumed already made.
 */
export function reverseSaleDeduction(orderId: string | number, user = 'System') {
  const key = String(orderId);
  const lines = state.saleDeductions[key];
  if (!lines || !lines.length) return;
  const orderRef = `ORD-${key}`;
  const ref = `Reversed sale ${orderRef}`;
  for (const line of lines) {
    const prevStock = state.items.find((i) => i.id === line.itemId)?.currentStock ?? 0;
    const back = new Map(line.drawn.map((c) => [c.batchId, c.qty]));
    state.batches = state.batches.map((b) =>
      back.has(b.id)
        ? { ...b, qtyRemaining: +(b.qtyRemaining + (back.get(b.id) ?? 0)).toFixed(3) }
        : b,
    );
    const actual = +line.drawn.reduce((s, c) => s + c.qty, 0).toFixed(3);
    if (actual > 0) adjustStockSilently(line.itemId, actual, 'Return', ref, user);
    // Audit ledger: restore entries put the exact quantities back into their lots.
    let running = prevStock;
    line.drawn.forEach((c) => {
      if (c.qty <= 0) return;
      const prev = running;
      running = +(running + c.qty).toFixed(3);
      recordInventoryTransaction({
        itemId: line.itemId,
        batchId: c.batchId > 0 ? c.batchId : null,
        type: 'MANUAL_CORRECTION',
        quantity: c.qty,
        unitCost: c.unitCost,
        totalCost: +(c.qty * c.unitCost).toFixed(2),
        previousBalance: prev,
        newBalance: running,
        referenceType: 'Return',
        referenceId: orderRef,
        reason: 'Reversed sale — stock restored',
        userId: user,
        sourceKey: `sale-reversal:${key}:item:${line.itemId}:batch:${c.batchId}`,
      });
    });
  }
  const next = { ...state.saleDeductions };
  delete next[key];
  state.saleDeductions = next;
  emit();
}

/**
 * Mark ingredients consumed by a completed cashier refund as wastage. A refund
 * does not restore stock: the food was already prepared, so only the existing
 * sale-deduction ledger is reclassified for reporting.
 */
export function recordRefundWastage(
  orderId: string | number,
  refundKey?: string,
  quantityRatio = 1,
  user = actorName(),
) {
  const orderKey = String(orderId);
  const marker = refundKey ?? `order-${orderKey}`;
  if (state.wastage.some((entry) => entry.notes.includes(`[REFUND:${marker}]`))) return;

  const lines = state.saleDeductions[orderKey];
  if (!lines?.length) return;
  const ratio = Math.min(1, Math.max(0, quantityRatio));
  if (ratio <= 0) return;

  const now = new Date().toISOString();
  const additions = lines
    .map((line, index): WastageLog | null => {
      const consumed = line.drawn
        .map((draw) => ({ ...draw, qty: +(draw.qty * ratio).toFixed(3) }))
        .filter((draw) => draw.qty > 0);
      const qtyWasted = +consumed.reduce((sum, draw) => sum + draw.qty, 0).toFixed(3);
      if (qtyWasted <= 0) return null;
      const item = state.items.find((candidate) => candidate.id === line.itemId);
      return {
        id: nextId(state.wastage),
        date: now,
        itemId: line.itemId,
        itemName: line.itemName,
        category: item?.category ?? 'Ingredient',
        qtyWasted,
        unit: line.unit,
        costImpact: +consumed.reduce((sum, draw) => sum + draw.qty * draw.unitCost, 0).toFixed(2),
        reason: 'Other',
        reportedBy: user,
        notes: `Refunded recipe ingredient for order ${orderKey} [REFUND:${marker}]${index ? '' : ''}`,
        comped: false,
        consumed,
      } satisfies WastageLog;
    })
    .filter((entry): entry is WastageLog => entry !== null);

  if (additions.length) {
    state.wastage = [...additions, ...state.wastage];
    // Audit ledger: a refund reclassifies already-consumed sale stock as
    // wastage — it does NOT move stock again (the sale already drew it down), so
    // the running balance is left unchanged and the note makes that explicit.
    additions.forEach((entry) => {
      const stock = state.items.find((i) => i.id === entry.itemId)?.currentStock ?? 0;
      recordInventoryTransaction({
        itemId: entry.itemId,
        type: 'WASTAGE',
        quantity: -entry.qtyWasted,
        unit: entry.unit,
        totalCost: entry.costImpact,
        previousBalance: stock,
        newBalance: stock,
        referenceType: 'Sale',
        referenceId: orderKey,
        reason: 'Refund — recipe ingredient',
        userId: user,
        notes: `Reclassified as wastage on refund (stock already consumed at sale) [REFUND:${marker}]`,
        sourceKey: `refund-wastage:${marker}:item:${entry.itemId}`,
      });
    });
    emit();
  }
}

export function saveSupplier(input: Omit<Supplier, 'id' | 'totalOrders' | 'totalSpend' | 'outstanding'> & { id?: number }): Supplier {
  let saved: Supplier;
  if (input.id) {
    state.suppliers = state.suppliers.map((s) =>
      s.id === input.id ? { ...s, ...input, id: s.id } : s,
    );
    saved = state.suppliers.find((s) => s.id === input.id)!;
  } else {
    saved = { ...input, id: nextId(state.suppliers), totalOrders: 0, totalSpend: 0, outstanding: 0 };
    state.suppliers = [...state.suppliers, saved];
  }
  emit();
  return saved;
}

export function setSupplierActive(id: number, active: boolean) {
  state.suppliers = state.suppliers.map((s) => (s.id === id ? { ...s, active } : s));
  emit();
}

export function deleteSupplier(id: number) {
  state.suppliers = state.suppliers.filter((s) => s.id !== id);
  emit();
}

/* -------------------- Supplier payments & credit control ------------------ */

export interface RecordPaymentInput {
  supplierId: number;
  amount: number;
  method: PaymentMethod;
  reference: string;
  notes: string;
  linkedReceiptIds?: number[];
  /** Earmark this payment to one exact purchase line (PO + item). */
  poId?: number | null;
  itemId?: number | null;
  /** Defaults to today. */
  date?: string;
}

/**
 * Record a full or partial payment against a supplier. Payments are stored as
 * their own records and subtracted from the supplier's outstanding on read
 * (see computeSupplierBalance), so the ledger and every balance stay in sync
 * with zero drift — the stored `outstanding` is never mutated here.
 */
export function recordSupplierPayment(input: RecordPaymentInput): SupplierPayment {
  const payment: SupplierPayment = {
    id: nextId(state.payments),
    supplierId: input.supplierId,
    amount: +input.amount.toFixed(2),
    method: input.method,
    date: input.date ?? today(),
    createdAt: new Date().toISOString(),
    reference: input.reference,
    linkedReceiptIds: input.linkedReceiptIds ?? [],
    poId: input.poId ?? null,
    itemId: input.itemId ?? null,
    notes: input.notes,
  };
  state.payments = [payment, ...state.payments];
  emit();
  return payment;
}

/**
 * Delete a recorded supplier payment (a generated receipt). Balances, ledgers
 * and per-line Paid/Balance are all derived on read, so removing the record
 * instantly restores the outstanding amount everywhere with zero drift.
 */
/** How long a generated payment receipt stays undoable. */
export const PAYMENT_UNDO_WINDOW_MS = 5 * 60 * 1000;

/**
 * A receipt locks 5 minutes after it is generated and can no longer be removed.
 * Missing `createdAt` (historical records) counts as already locked. Owned here so
 * the UI can say *why* undo is gone instead of calling `deleteSupplierPayment` into
 * a silent no-op.
 */
export function isPaymentLocked(p: Pick<SupplierPayment, 'createdAt'>, now = Date.now()): boolean {
  const created = p.createdAt ? Date.parse(p.createdAt) : NaN;
  return !Number.isFinite(created) || now - created > PAYMENT_UNDO_WINDOW_MS;
}

export function deleteSupplierPayment(id: number) {
  const target = state.payments.find((p) => p.id === id);
  if (target && isPaymentLocked(target)) return;
  state.payments = state.payments.filter((p) => p.id !== id);
  emit();
}

export interface CreditCheck {
  /** Within limit (or no limit set) — the PO is allowed without approval. */
  ok: boolean;
  outstanding: number;
  creditLimit: number;
  poAmount: number;
  /** outstanding + poAmount. */
  projected: number;
  /** projected / creditLimit (0 when no limit). */
  utilization: number;
  /** projected exceeds the limit — block or require owner approval. */
  overLimit: boolean;
  /** >= 90% of the limit but not over — warn. */
  nearLimit: boolean;
  /** No credit limit set (creditLimit <= 0) — never blocked. */
  unlimited: boolean;
}

/** Check a prospective PO amount against a supplier's remaining credit. */
export function checkCredit(supplierId: number, poAmount: number): CreditCheck {
  const supplier = state.suppliers.find((s) => s.id === supplierId);
  const creditLimit = supplier?.creditLimit ?? 0;
  const outstanding = computeSupplierBalance(state.suppliers, state.expenses, state.payments, supplierId).outstanding;
  const projected = +(outstanding + poAmount).toFixed(2);
  const unlimited = creditLimit <= 0;
  const utilization = unlimited ? 0 : projected / creditLimit;
  const overLimit = !unlimited && projected > creditLimit;
  const nearLimit = !unlimited && !overLimit && utilization >= 0.9;
  return { ok: !overLimit, outstanding, creditLimit, poAmount, projected, utilization, overLimit, nearLimit, unlimited };
}

export type LedgerTxnType = 'Opening' | 'GRN' | 'Expense' | 'Payment';

export interface LedgerEntry {
  id: string;
  date: string;
  type: LedgerTxnType;
  ref: string;
  description: string;
  /** Increases the payable (goods received / billed). */
  debit: number;
  /** Reduces the payable (payment made). */
  credit: number;
  balanceAfter: number;
  /** Due date for debit entries, derived from the supplier's payment terms. */
  dueDate?: string;
  /** Debit is past its due date and still contributes to an unpaid balance. */
  overdue?: boolean;
}

/**
 * Build a chronological accounts-payable ledger for a supplier: GRN and unpaid
 * expense debits, payment credits, and a synthetic opening balance for any
 * historical payable not represented by a stored receipt. The final running
 * balance always equals `computeSupplierBalance(...).outstanding`.
 */
export function buildSupplierLedger(
  suppliers: Supplier[],
  receipts: ReceivingLog[],
  expenses: Expense[],
  payments: SupplierPayment[],
  supplierId: number,
): LedgerEntry[] {
  const supplier = suppliers.find((s) => s.id === supplierId);
  if (!supplier) return [];
  const terms = supplier.paymentTerms;

  type Raw = Omit<LedgerEntry, 'balanceAfter' | 'overdue'>;
  const raw: Raw[] = [];

  // GRN debits from receiving logs (Σ qty × cost per receipt).
  const supplierReceipts = receipts.filter((r) => r.supplierId === supplierId);
  let receiptTotal = 0;
  supplierReceipts.forEach((r) => {
    const amount = receiptPayable(r);
    receiptTotal += amount;
    raw.push({
      id: `grn-${r.id}`,
      date: r.dateReceived,
      type: 'GRN',
      ref: r.receiptNumber,
      description: `Goods received (${r.items.length} item${r.items.length === 1 ? '' : 's'})`,
      debit: amount,
      credit: 0,
      dueDate: addDays(r.dateReceived, termDays(terms)),
    });
  });

  // Opening balance: any stored receiving payable not covered by seeded GRNs.
  const openingDiff = +(supplier.outstanding - receiptTotal).toFixed(2);
  if (openingDiff > 0.5) {
    const openingDate = '2026-07-25';
    raw.push({
      id: 'opening',
      date: openingDate,
      type: 'Opening',
      ref: 'OPENING',
      description: 'Opening payable balance',
      debit: openingDiff,
      credit: 0,
      dueDate: addDays(openingDate, termDays(terms)),
    });
  }

  // Unpaid supplier-linked expenses as debits.
  expenses
    .filter((e) => e.supplierId === supplierId && e.status !== 'Paid')
    .forEach((e) => {
      raw.push({
        id: `exp-${e.id}`,
        date: e.date,
        type: 'Expense',
        ref: `EXP-${String(e.id).padStart(4, '0')}`,
        description: e.description || e.category,
        debit: e.amount,
        credit: 0,
        dueDate: addDays(e.date, termDays(terms)),
      });
    });

  // Payment credits.
  payments
    .filter((p) => p.supplierId === supplierId)
    .forEach((p) => {
      raw.push({
        id: `pay-${p.id}`,
        date: p.date,
        type: 'Payment',
        ref: p.reference || `PAY-${String(p.id).padStart(4, '0')}`,
        description: `Payment · ${p.method}`,
        debit: 0,
        credit: p.amount,
      });
    });

  // Sort chronologically (Opening first on ties), then compute running balance.
  raw.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.type === 'Opening') return -1;
    if (b.type === 'Opening') return 1;
    return 0;
  });

  const now = today();
  const finalUnpaid = computeSupplierBalance(suppliers, expenses, payments, supplierId).outstanding > 0;
  let balance = 0;
  return raw.map((e) => {
    balance = +(balance + e.debit - e.credit).toFixed(2);
    const overdue = e.debit > 0 && !!e.dueDate && e.dueDate < now && finalUnpaid;
    return { ...e, balanceAfter: balance, overdue };
  });
}

export interface SupplierAlert {
  supplierId: number;
  name: string;
  kind: 'overdue' | 'near-limit' | 'over-limit';
  detail: string;
  amount: number;
}

/** Derive credit/payment alerts across all suppliers. */
export function computeSupplierAlerts(
  suppliers: Supplier[],
  receipts: ReceivingLog[],
  expenses: Expense[],
  payments: SupplierPayment[],
): SupplierAlert[] {
  const now = today();
  const alerts: SupplierAlert[] = [];
  suppliers.forEach((s) => {
    const bal = computeSupplierBalance(suppliers, expenses, payments, s.id);
    if (bal.outstanding <= 0) return;

    // Overdue: any ledger debit past its due date while a balance remains.
    const ledger = buildSupplierLedger(suppliers, receipts, expenses, payments, s.id);
    const overdue = ledger.filter((e) => e.overdue);
    if (overdue.length > 0) {
      const oldest = overdue.reduce((a, b) => (a.dueDate! < b.dueDate! ? a : b));
      alerts.push({
        supplierId: s.id,
        name: s.name,
        kind: 'overdue',
        detail: `Payment overdue since ${oldest.dueDate}`,
        amount: bal.outstanding,
      });
    }

    // Credit utilization: near (>=90%) or over the limit.
    if (s.creditLimit > 0) {
      const util = bal.outstanding / s.creditLimit;
      if (bal.outstanding > s.creditLimit) {
        alerts.push({ supplierId: s.id, name: s.name, kind: 'over-limit', detail: `Over credit limit (${Math.round(util * 100)}% used)`, amount: bal.outstanding });
      } else if (util >= 0.9) {
        alerts.push({ supplierId: s.id, name: s.name, kind: 'near-limit', detail: `Credit limit ${Math.round(util * 100)}% used`, amount: bal.outstanding });
      }
    }
  });
  // Overdue first, then over-limit, then near-limit; largest balance first within a kind.
  const order = { overdue: 0, 'over-limit': 1, 'near-limit': 2 } as const;
  return alerts.sort((a, b) => (order[a.kind] - order[b.kind]) || (b.amount - a.amount));
}

/* --------------------------- Restock Requests ----------------------------- */

export interface NewRestockInput {
  itemId: number;
  qtyRequested: number;
  reason?: RestockReason;
  supplierId?: number;
  notes?: string;
  createdBy?: string;
  /** Idempotency guard — a request with the same key is ignored if one exists. */
  sourceKey?: string;
}

/**
 * Raise a Restock Request — the FRONT of the procurement chain. This is what
 * Low Stock and manual reorders create BEFORE any PO exists. Idempotent: when a
 * `sourceKey` is supplied and a live (non-cancelled) request already carries it,
 * the existing request is returned instead of a duplicate being created — this
 * guards against double-submitting the same reorder.
 */
export function createRestockRequest(input: NewRestockInput): RestockRequest {
  if (input.sourceKey) {
    const dupe = state.restockRequests.find(
      (r) => r.sourceKey === input.sourceKey && r.status !== 'Cancelled',
    );
    if (dupe) return dupe;
  }
  const item = state.items.find((i) => i.id === input.itemId);
  const id = nextId(state.restockRequests);
  const year = new Date().getFullYear();
  const req: RestockRequest = {
    id,
    requestNumber: `RSR-${year}-${String(id).padStart(4, '0')}`,
    itemId: input.itemId,
    itemName: item?.name ?? `Item #${input.itemId}`,
    qtyRequested: +Number(input.qtyRequested || 0).toFixed(2),
    unit: item?.unit ?? '',
    estUnitCost: item?.unitCost ?? 0,
    reason: input.reason ?? 'Manual',
    status: 'Requested',
    supplierId: input.supplierId ?? item?.preferredSupplierId ?? 0,
    createdAt: today(),
    createdBy: input.createdBy ?? actorName(),
    notes: input.notes ?? '',
    purchaseOrderId: null,
    sourceKey: input.sourceKey,
  };
  state.restockRequests = [req, ...state.restockRequests];
  recordAuditEvent({
    action: 'RESTOCK_CREATED',
    summary: `Restock request ${req.requestNumber} raised for ${req.qtyRequested} ${req.unit} of ${req.itemName}`,
    field: 'qtyRequested',
    oldValue: 0,
    newValue: req.qtyRequested,
    reason: req.reason,
    source: { type: 'restock', id: req.id, ref: req.requestNumber },
    chain: { restockRequestId: req.id, itemId: req.itemId },
    user: req.createdBy,
    at: req.createdAt,
  });
  emit();
  return req;
}

/** Approve a requested restock (Requested → Approved). No-op otherwise. */
export function approveRestockRequest(id: number) {
  const req = state.restockRequests.find((r) => r.id === id);
  if (!req || req.status !== 'Requested') return;
  state.restockRequests = state.restockRequests.map((r) =>
    r.id === id && r.status === 'Requested' ? { ...r, status: 'Approved' } : r,
  );
  recordAuditEvent({
    action: 'PO_APPROVED',
    summary: `Restock request ${req.requestNumber} approved`,
    field: 'status',
    oldValue: 'Requested',
    newValue: 'Approved',
    reason: 'Restock approved for ordering',
    source: { type: 'restock', id: req.id, ref: req.requestNumber },
    chain: { restockRequestId: req.id, itemId: req.itemId },
    user: getCurrentActor().user,
  });
  emit();
}

/**
 * Cancel a restock request. Blocked once it has been converted into a PO that is
 * anything other than a still-cancellable draft/sent order with no receipts —
 * callers should cancel the PO first (which cascades back here). Returns whether
 * the cancel was applied.
 */
export function cancelRestockRequest(id: number): { ok: boolean; reason?: string } {
  const req = state.restockRequests.find((r) => r.id === id);
  if (!req) return { ok: false, reason: 'Request not found' };
  if (req.status === 'Cancelled') return { ok: true };
  if (req.purchaseOrderId != null) {
    const po = state.purchaseOrders.find((p) => p.id === req.purchaseOrderId);
    if (po && po.status !== 'Cancelled' && po.items.some((it) => it.qtyReceived > 0)) {
      return { ok: false, reason: 'Goods already received against the linked PO — correct or return them first.' };
    }
  }
  state.restockRequests = state.restockRequests.map((r) =>
    r.id === id ? { ...r, status: 'Cancelled' } : r,
  );
  emit();
  return { ok: true };
}

/**
 * Convert an approved/requested restock into a Purchase Order — the request →
 * PO hop of the chain. Creates a single-line PO carrying the request's item,
 * quantity and supplier, stamps the request's forward `purchaseOrderId` link and
 * flips it to `Ordered`. Idempotent: if the request already has a live PO it is
 * returned instead of ordering twice. Returns the PO (or null if not convertible).
 */
export function convertRestockToPO(
  id: number,
  opts: { status?: 'Draft' | 'Sent'; expectedDelivery?: string } = {},
): PurchaseOrder | null {
  const req = state.restockRequests.find((r) => r.id === id);
  if (!req || req.status === 'Cancelled' || req.qtyRequested <= 0) return null;
  if (req.purchaseOrderId != null) {
    const existing = state.purchaseOrders.find((p) => p.id === req.purchaseOrderId);
    if (existing && existing.status !== 'Cancelled') return existing;
  }
  const item = state.items.find((i) => i.id === req.itemId);
  const po = createPurchaseOrder({
    supplierId: req.supplierId || item?.preferredSupplierId || 0,
    items: [
      {
        itemId: req.itemId,
        itemName: req.itemName,
        qtyOrdered: req.qtyRequested,
        unitCost: item?.unitCost ?? req.estUnitCost,
      },
    ],
    expectedDelivery: opts.expectedDelivery ?? today(),
    notes: `From restock ${req.requestNumber}`,
    status: opts.status ?? 'Sent',
    kind: 'restock',
    restockRequestId: req.id,
  });
  // createPurchaseOrder emitted; fold the request update into the next emit.
  state.restockRequests = state.restockRequests.map((r) =>
    r.id === id ? { ...r, status: 'Ordered', purchaseOrderId: po.id } : r,
  );
  emit();
  return po;
}

/**
 * Re-derive every restock request's status from its linked PO. Called after any
 * receipt / correction / cancellation so request status can never drift from
 * what the PO actually reflects (linked-record synchronization).
 */
function syncRestockRequestsFromPOs() {
  const poById = new Map(state.purchaseOrders.map((p) => [p.id, p]));
  state.restockRequests = state.restockRequests.map((r) => {
    const po = r.purchaseOrderId != null ? poById.get(r.purchaseOrderId) : undefined;
    const status = deriveRestockStatus(r, po);
    return status === r.status ? r : { ...r, status };
  });
}

/**
 * Keep every PO line's outstanding-demand placeholder lot correct so Stock
 * Levels always shows what is still to be delivered as "N on order" (spec §2).
 * The placeholder is booked when the PO is created (demandedQty = qtyOrdered);
 * this re-points it whenever a line's received/cancelled quantity changes:
 *   • outstanding = ordered − cancelled − received > 0 → the FIRST placeholder
 *     of the line carries exactly the outstanding quantity (extras are zeroed);
 *     if none exists yet (e.g. a receipt correction lowered the received qty,
 *     or a return clawed stock back), a fresh placeholder is booked;
 *   • outstanding ≤ 0 (fully delivered / over-delivered / line closed short) →
 *     any stale placeholder is removed so no phantom "on order" lingers.
 * Lots that actually hold stock are never touched.
 */
function syncPODemandPlaceholders(poId: number) {
  const po = state.purchaseOrders.find((p) => p.id === poId);
  if (!po || po.status === 'Cancelled') return;
  po.items.forEach((it) => {
    // If this line's received goods were returned for Credit, the order was credited
    // and no phantom demand placeholder should linger on order in Stock Levels.
    const returnedCreditQty = state.returns
      .filter((r) => r.poId === poId && r.resolution === 'Credit')
      .reduce((s, r) => s + r.lines.filter((l) => l.itemId === it.itemId && l.mode !== 'used').reduce((a, l) => a + l.qty, 0), 0);
    const isReturnedForCredit = returnedCreditQty > 0 && it.qtyReceived <= 0;
    const outstanding = isReturnedForCredit
      ? 0
      : +Math.max(0, it.qtyOrdered - (it.qtyCancelled ?? 0) - it.qtyReceived).toFixed(2);
    const placeholders = state.batches.filter(
      (b) => b.poId === poId && b.itemId === it.itemId && b.receiptStatus === 'Pending',
    );
    if (outstanding <= 0) {
      if (placeholders.length > 0) {
        state.batches = state.batches.filter((b) => !placeholders.some((p) => p.id === b.id));
      }
      return;
    }
    if (placeholders.length > 0) {
      state.batches = state.batches.map((b) =>
        placeholders.some((p) => p.id === b.id)
          ? { ...b, demandedQty: b.id === placeholders[0].id ? outstanding : 0, version: nextVersion(b.version) }
          : b,
      );
      return;
    }
    const item = state.items.find((i) => i.id === it.itemId);
    if (!item) return;
    const seq = state.batches.filter((b) => b.itemId === it.itemId).length + 1;
    state.batches = [
      ...state.batches,
      {
        id: nextId(state.batches),
        itemId: it.itemId,
        batchNo: `${item.sku}-B${seq}`,
        receivedDate: '',
        expiryDate: null,
        qtyReceived: 0,
        qtyRemaining: 0,
        unitCost: it.unitCost,
        poId,
        restockRequestId: po.restockRequestId ?? null,
        receiptStatus: 'Pending',
        demandedQty: outstanding,
      },
    ];
  });
}

interface NewPOInput {
  supplierId: number;
  items: { itemId: number; itemName: string; qtyOrdered: number; unitCost: number }[];
  expectedDelivery: string;
  notes: string;
  status: 'Draft' | 'Sent';
  kind?: 'restock' | 'new';
  /** Back-link to the restock request this PO fulfils (chain traceability). */
  restockRequestId?: number | null;
}

export function createPurchaseOrder(input: NewPOInput): PurchaseOrder {
  const id = nextId(state.purchaseOrders);
  const year = new Date().getFullYear();
  const seq = String(40 + id).padStart(4, '0');
  const items: POItem[] = input.items.map((i) => ({
    itemId: i.itemId,
    itemName: i.itemName,
    qtyOrdered: i.qtyOrdered,
    qtyReceived: 0,
    qtyDelivered: 0,
    qtyAccepted: 0,
    unitCost: i.unitCost,
    total: +(i.qtyOrdered * i.unitCost).toFixed(2),
  }));
  const po: PurchaseOrder = {
    id,
    poNumber: `PO-${year}-${seq}`,
    supplierId: input.supplierId,
    items,
    status: input.status,
    totalCost: items.reduce((s, i) => s + i.total, 0),
    createdAt: today(),
    expectedDelivery: input.expectedDelivery,
    notes: input.notes,
    kind: input.kind ?? 'restock',
    restockRequestId: input.restockRequestId ?? null,
  };
  state.purchaseOrders = [po, ...state.purchaseOrders];
  // Spec §2 — as soon as the PO exists, book a `Pending` placeholder batch per
  // line so the incoming demand is visible on the item in Stock Levels. It holds
  // 0 on-hand (qtyRemaining = 0) so every stock/value calc that filters
  // `qtyRemaining > 0` ignores it until the GRN is confirmed in Receiving.
  po.items.forEach((line) => {
    const item = state.items.find((i) => i.id === line.itemId);
    if (!item) return;
    const seq = state.batches.filter((b) => b.itemId === line.itemId).length + 1;
    state.batches = [
      ...state.batches,
      {
        id: nextId(state.batches),
        itemId: line.itemId,
        batchNo: `${item.sku}-B${seq}`,
        receivedDate: '',
        expiryDate: null,
        qtyReceived: 0,
        qtyRemaining: 0,
        unitCost: line.unitCost,
        poId: po.id,
        restockRequestId: po.restockRequestId ?? null,
        receiptStatus: 'Pending',
        demandedQty: line.qtyOrdered,
      },
    ];
  });
  recordAuditEvent({
    action: 'PO_CREATED',
    summary: `Purchase order ${po.poNumber} created (${po.items.length} line${po.items.length === 1 ? '' : 's'}, total ${po.totalCost})`,
    field: 'totalCost',
    oldValue: 0,
    newValue: po.totalCost,
    reason: po.notes || `New ${po.kind ?? 'restock'} order`,
    source: { type: 'po', id: po.id, ref: po.poNumber },
    chain: { restockRequestId: po.restockRequestId ?? null, purchaseOrderId: po.id },
    user: getCurrentActor().user,
    at: po.createdAt,
  });
  emit();
  return po;
}

/**
 * Reorder the undelivered shortfall of one PO line. When a receipt closes with
 * fewer units than were ordered (received < ordered), this raises a NEW Sent PO
 * for exactly the missing quantity — same item, same supplier, same unit cost —
 * so the shortage is chased instead of silently absorbed. The new PO carries a
 * structured note back-referencing the original, which is also used to detect
 * an already-raised reorder so the same shortfall can never be ordered twice.
 * Returns the new PO, or null when there is nothing to reorder.
 */
export function reorderShortfall(poId: number, itemId: number): PurchaseOrder | null {
  const po = state.purchaseOrders.find((p) => p.id === poId);
  const line = po?.items.find((i) => i.itemId === itemId);
  if (!po || !line) return null;
  const shortfall = +(line.qtyOrdered - line.qtyReceived).toFixed(2);
  if (shortfall <= 0) return null;
  // Guard: a live reorder for this exact PO line already exists.
  if (findShortfallReorder(state.purchaseOrders, po.poNumber, itemId)) return null;
  return createPurchaseOrder({
    supplierId: po.supplierId,
    items: [{ itemId: line.itemId, itemName: line.itemName, qtyOrdered: shortfall, unitCost: line.unitCost }],
    expectedDelivery: today(),
    notes: `Shortfall reorder of ${po.poNumber} (item #${itemId}): ${shortfall} undelivered`,
    status: 'Sent',
    kind: 'restock',
  });
}

/** The live (not cancelled) reorder PO already raised for a given PO line, if any. */
export function findShortfallReorder(
  pos: PurchaseOrder[],
  poNumber: string,
  itemId: number,
): PurchaseOrder | undefined {
  return pos.find(
    (p) =>
      p.status !== 'Cancelled' &&
      p.notes.startsWith(`Shortfall reorder of ${poNumber} (item #${itemId})`),
  );
}

export function sendPurchaseOrder(id: number) {
  const po = state.purchaseOrders.find((p) => p.id === id);
  if (!po || po.status !== 'Draft') return;
  state.purchaseOrders = state.purchaseOrders.map((p) =>
    p.id === id && p.status === 'Draft' ? { ...p, status: 'Sent' } : p,
  );
  recordAuditEvent({
    action: 'PO_APPROVED',
    summary: `Purchase order ${po.poNumber} approved and sent to supplier`,
    field: 'status',
    oldValue: 'Draft',
    newValue: 'Sent',
    reason: 'Order approved for transmission',
    source: { type: 'po', id: po.id, ref: po.poNumber },
    chain: { restockRequestId: po.restockRequestId ?? null, purchaseOrderId: po.id },
    user: getCurrentActor().user,
  });
  emit();
}

/**
 * Cancel a PO and cascade the change up the chain. Blocked once any goods have
 * been received against it (received > 0 on any line) — those must be corrected
 * or returned first, so a cancellation can never orphan real stock. On success
 * the linked restock request is rolled back to `Approved` (re-orderable) via
 * `syncRestockRequestsFromPOs`. Returns whether the cancel was applied.
 */
export function cancelPurchaseOrder(id: number): { ok: boolean; reason?: string } {
  const po = state.purchaseOrders.find((p) => p.id === id);
  if (!po) return { ok: false, reason: 'PO not found' };
  if (po.status === 'Cancelled') return { ok: true };
  const g = guard('cancel_po_balance');
  if (!g.ok) return { ok: false, reason: g.reason };
  if (po.items.some((it) => it.qtyReceived > 0)) {
    return { ok: false, reason: 'Goods already received against this PO — correct or return them before cancelling.' };
  }
  // Drop the `Pending` placeholder batches booked when this PO was raised — no
  // goods were received (guarded above), so they carry no stock or value.
  state.batches = state.batches.filter(
    (b) => !(b.poId === id && b.receiptStatus === 'Pending'),
  );
  state.purchaseOrders = state.purchaseOrders.map((p) =>
    p.id === id ? { ...p, status: 'Cancelled' } : p,
  );
  recordAuditEvent({
    action: 'CANCELLATION',
    summary: `Purchase order ${po.poNumber} cancelled`,
    field: 'status',
    oldValue: po.status,
    newValue: 'Cancelled',
    reason: 'Remaining PO balance cancelled',
    source: { type: 'po', id: po.id, ref: po.poNumber },
    chain: { restockRequestId: po.restockRequestId ?? null, purchaseOrderId: po.id },
    user: getCurrentActor().user,
  });
  syncRestockRequestsFromPOs();
  emit();
  return { ok: true };
}

/**
 * Reopen a Fully Received PO so further receipts can be logged against it.
 * This is the authorized-user override for rule 7: a `Received` PO is locked
 * out of the receiving screen, and reopening returns it to `Acknowledged`
 * (a receivable state) while stamping an audit trail (`reopenedAt`/`reopenedBy`).
 * Line quantities are untouched, so the linked restock request stays Fulfilled
 * (its status derives from received-vs-ordered qty, not the PO status).
 * A 'Received' OR 'Over Received' PO can be reopened — both are fully settled.
 */
export function reopenPurchaseOrder(id: number, by = 'Authorized user'): { ok: boolean; reason?: string } {
  const po = state.purchaseOrders.find((p) => p.id === id);
  if (!po) return { ok: false, reason: 'PO not found' };
  if (po.status !== 'Received' && po.status !== 'Over Received') {
    return { ok: false, reason: 'Only a Fully Received (or Over Received) PO can be reopened.' };
  }
  state.purchaseOrders = state.purchaseOrders.map((p) =>
    p.id === id ? { ...p, status: 'Acknowledged', reopenedAt: today(), reopenedBy: by } : p,
  );
  syncRestockRequestsFromPOs();
  emit();
  return { ok: true };
}

interface ReceiveInput {
  poId: number | null;
  supplierId: number;
  dateReceived: string;
  receivedBy: string;
  notes: string;
  items: {
    itemId: number;
    itemName: string;
    /** Actual physical quantity delivered — recorded as-is, never reduced to the order. */
    qtyReceived: number;
    /** Excess / faulty units rejected or returned (kept out of stock). Defaults to 0. */
    qtyRejected?: number;
    unitCost: number;
    condition: 'Good' | 'Damaged';
    /** Expiry for this specific received lot. Falls back to the item's expiry when omitted. */
    expiryDate?: string | null;
  }[];
  /** When true, Damaged lines still add stock but are left OUT of the supplier payable. */
  excludeDamagedFromPayable?: boolean;
}

export interface ReceiveResult {
  ok: boolean;
  /** True when an identical receipt already existed and this call was ignored. */
  duplicate: boolean;
  /** True when any line delivered more than the PO had outstanding (over-receipt). */
  overReceived: boolean;
  /** Positive over-receipt variance against the order (Σ max(0, received − ordered)). */
  overVariance?: number;
  receipt: ReceivingLog | null;
  receiptNumber: string | null;
  /** Field-level reason when the receipt was rejected (validation / permission). */
  reason?: string;
}

/**
 * Stable signature of a receipt attempt (poId + date + sorted item lines). Used
 * to guard against a double-submitted GRN — the same goods can't be received
 * twice by an accidental re-click / retry.
 */
function receiptSignature(input: ReceiveInput): string {
  const lines = [...input.items]
    .filter((l) => l.qtyReceived > 0)
    .map((l) => `${l.itemId}:${l.qtyReceived}:${l.unitCost}:${l.condition}`)
    .sort()
    .join('|');
  return `po:${input.poId ?? 'none'}|date:${input.dateReceived}|${lines}`;
}

/**
 * Create a receiving log (GRN), add stock, and roll the whole chain forward.
 *
 * Receiving is the primary way stock enters the system, so it MUST feed the same
 * batch ledger every other path uses: each received line appends a real batch at
 * that line's own landed cost + expiry (consumed FIFO later by wastage and
 * sales), and the item's on-hand quantity and weighted-average cost are then
 * re-derived from its open batches.
 *
 * Chain integration (this function is the GRN → Batch → Stock → Ledger hop):
 *   • each new batch is stamped with `sourceReceiptId`, `poId` and
 *     `restockRequestId` (resolved from the linked PO) — back-links up the chain;
 *   • each receipt line records the `batchId` it created — a forward link;
 *   • each ledger row carries an explicit `chain` so it resolves lineage by id;
 *   • the linked PO rolls forward and its restock request status is re-synced;
 *   • over-receipts (received > outstanding) flag the PO instead of being hidden;
 *   • a duplicate GRN (same signature) is ignored (idempotent).
 */
export function receiveGoods(input: ReceiveInput): ReceiveResult {
  const fail = (reason: string, duplicate = false, receipt: ReceivingLog | null = null): ReceiveResult => ({
    ok: false,
    duplicate,
    overReceived: false,
    receipt,
    receiptNumber: receipt?.receiptNumber ?? null,
    reason,
  });

  // §22 — the acting user must hold the receiving permission.
  const g = guard('receive_goods');
  if (!g.ok) return fail(g.reason);

  // §21 — field-level validation BEFORE anything is written. Nothing mutates
  // until every line passes, so a bad receipt never leaves partial state.
  for (const line of input.items) {
    if (!Number.isFinite(line.qtyReceived)) return fail(`Received quantity for ${line.itemName} is not a valid number.`);
    if (line.qtyReceived < 0) return fail(`Received quantity for ${line.itemName} cannot be negative.`);
    const rejected = line.qtyRejected ?? 0;
    if (rejected < 0) return fail(`Rejected quantity for ${line.itemName} cannot be negative.`);
    // Accepted + rejected can never exceed what physically arrived.
    if (+rejected.toFixed(4) > +line.qtyReceived.toFixed(4)) {
      return fail(`Accepted plus rejected exceeds the physical receipt for ${line.itemName}.`);
    }
    // Expiry, when provided for the lot, must not predate the receipt date.
    if (line.expiryDate && line.expiryDate < input.dateReceived) {
      return fail(`Expiry date for ${line.itemName} is before the receipt date.`);
    }
  }
  // At least one line must carry a positive received quantity — an all-zero
  // delivery is logged via recordDeliveryAttempt, never as a GRN.
  if (!input.items.some((l) => l.qtyReceived > 0)) {
    return fail('All received quantities are zero — nothing to receive.');
  }
  // A cancelled or closed PO can no longer take receipts.
  if (input.poId != null) {
    const target = state.purchaseOrders.find((p) => p.id === input.poId);
    if (target && (target.status === 'Cancelled' || target.status === 'Received' || target.status === 'Over Received')) {
      return fail(`PO ${target.poNumber} is ${target.status.toLowerCase()} and cannot receive further goods.`);
    }
  }

  // Duplicate-submission guard: identical receipt signature already logged.
  const signature = receiptSignature(input);
  const dupe = state.receipts.find((r) => receiptSignatureOf(r) === signature);
  if (dupe) {
    return { ok: false, duplicate: true, overReceived: false, receipt: dupe, receiptNumber: dupe.receiptNumber, reason: 'An identical GRN has already been submitted.' };
  }

  const rid = nextId(state.receipts);
  const year = new Date().getFullYear();
  const receiptNumber = `RCP-${year}-${String(30 + rid).padStart(4, '0')}`;
  const anyDamaged = input.items.some((i) => i.condition === 'Damaged');

  // Resolve the chain context up-front so every batch/line/ledger row can carry
  // its links. restockRequestId flows PO → receipt → batch.
  const linkedPO = input.poId != null ? state.purchaseOrders.find((p) => p.id === input.poId) : undefined;
  const restockRequestId = linkedPO?.restockRequestId ?? null;
  const lineBatchId = new Map<number, number>(); // itemId → created batchId

  // Add a real batch + re-derive the item for every received line. Damaged lines
  // still add stock — condition is a flag, not a gate.
  input.items.forEach((line) => {
    // Units that actually enter stock AND become payable = physically received
    // minus those refused at the door (rejected). Rejected units are neither
    // stocked nor billed — they are only recorded on the GRN for the audit
    // trail. A fully-rejected line therefore creates no batch and no stock.
    const accepted = +Math.max(0, line.qtyReceived - (line.qtyRejected ?? 0)).toFixed(2);
    if (accepted <= 0) return;
    const item = state.items.find((i) => i.id === line.itemId);
    if (!item) return;
    const prevStock = item.currentStock;
    // Materialize any un-batched opening stock first so the ledger and
    // currentStock can never drift once this receipt is applied.
    ensureOpeningBatch(line.itemId);
    // Spec §5/§6 — reconcile against the PO line to decide whether this lot is
    // now fully or partially received (a shortfall leaves the PO open).
    const poLine = linkedPO?.items.find((i) => i.itemId === line.itemId);
    const demanded = poLine?.qtyOrdered ?? accepted;
    const totalReceived = +((poLine?.qtyReceived ?? 0) + accepted).toFixed(2);
    const nextReceiptStatus: 'Partially Received' | 'Received' =
      totalReceived + 1e-6 >= demanded ? 'Received' : 'Partially Received';
    // First GRN against this PO line consumes the *virgin* `Pending` placeholder
    // booked at PO time (spec §2 → §6: same lot flips Pending → Received, keeping
    // the PO link intact). Virgin = never received into (no source receipt, no
    // date). Placeholders recycled from supplier-returned lots are NOT consumed:
    // they keep carrying the outstanding demand while the new delivery lands as
    // its own fresh lot. Later top-up deliveries likewise land as fresh lots.
    const pendingBatch = state.batches.find(
      (b) =>
        b.poId === input.poId &&
        b.itemId === line.itemId &&
        b.receiptStatus === 'Pending' &&
        b.sourceReceiptId == null &&
        !b.receivedDate,
    );
    const seq = state.batches.filter((b) => b.itemId === line.itemId).length + 1;
    const newBatchId = pendingBatch ? pendingBatch.id : nextId(state.batches);
    lineBatchId.set(line.itemId, newBatchId);
    if (pendingBatch) {
      state.batches = state.batches.map((b) =>
        b.id === pendingBatch.id
          ? {
              ...b,
              receivedDate: input.dateReceived,
              expiryDate: line.expiryDate === undefined ? item.expiryDate : line.expiryDate,
              qtyReceived: accepted,
              qtyRemaining: accepted,
              unitCost: line.unitCost,
              sourceReceiptId: rid,
              restockRequestId,
              damaged: line.condition === 'Damaged',
              receiptStatus: nextReceiptStatus,
              // Demanded qty adjusted to the ACCEPTED basis — minus the shortfall
              // on short deliveries, plus the surplus on over-deliveries — so a
              // full batch return always returns exactly what was accepted.
              demandedQty: accepted,
              version: nextVersion(b.version),
            }
          : b,
      );
    } else {
      state.batches = [
        ...state.batches,
        {
          id: newBatchId,
          itemId: line.itemId,
          batchNo: `${item.sku}-B${seq}`,
          receivedDate: input.dateReceived,
          expiryDate: line.expiryDate === undefined ? item.expiryDate : line.expiryDate,
          qtyReceived: accepted,
          qtyRemaining: accepted,
          unitCost: line.unitCost,
          sourceReceiptId: rid,
          poId: input.poId,
          restockRequestId,
          damaged: line.condition === 'Damaged',
          receiptStatus: nextReceiptStatus,
          demandedQty: accepted,
        },
      ];
    }
    syncItemFromBatches(line.itemId, 'Purchase', accepted, `${receiptNumber} received`, input.receivedBy);
    const newStock = state.items.find((i) => i.id === line.itemId)?.currentStock ?? prevStock;
    recordInventoryTransaction({
      itemId: line.itemId,
      batchId: newBatchId,
      type: 'PURCHASE_RECEIPT',
      quantity: accepted,
      unitCost: line.unitCost,
      previousBalance: prevStock,
      newBalance: newStock,
      referenceType: 'Receipt',
      referenceId: receiptNumber,
      reason: `${receiptNumber} received`,
      supplierId: input.supplierId,
      userId: input.receivedBy,
      timestamp: input.dateReceived,
      notes: line.condition === 'Damaged' ? 'Received in damaged condition' : '',
      sourceKey: `receipt:${receiptNumber}:item:${line.itemId}`,
      chain: {
        restockRequestId,
        purchaseOrderId: input.poId,
        receiptId: rid,
        batchId: newBatchId,
        itemId: line.itemId,
      },
    });
    const auditChain: LineageChain = {
      restockRequestId,
      purchaseOrderId: input.poId,
      receiptId: rid,
      batchId: newBatchId,
      itemId: line.itemId,
    };
    recordAuditEvent({
      action: 'BATCH_CREATED',
      summary: `Batch ${item.sku}-B${seq} created from ${receiptNumber} (${accepted} ${item.unit})`,
      field: 'qtyReceived',
      oldValue: 0,
      newValue: accepted,
      reason: `Goods received on ${receiptNumber}`,
      source: { type: 'batch', id: newBatchId, ref: `${item.sku}-B${seq}` },
      chain: auditChain,
      user: input.receivedBy,
      at: input.dateReceived,
    });
    // Spec — Auto-Calculation Engine + Audit Log: when the delivered quantity
    // against a PO line differs from what was ordered, log the reconciled cost
    // variance. Captures PO number, date, ordered qty, cumulative received qty,
    // unit cost and the net cost impact (Δqty × unitCost, signed: + over / − short).
    if (linkedPO && poLine && Math.abs(totalReceived - demanded) > 1e-6) {
      const qtyDelta = +(totalReceived - demanded).toFixed(2);
      const netCostImpact = +(qtyDelta * line.unitCost).toFixed(2);
      const over = qtyDelta > 0;
      recordAuditEvent({
        action: 'DELIVERY_VARIANCE',
        summary: `${linkedPO.poNumber} — ${item.name}: ${over ? 'over-delivery' : 'short-delivery'} ${over ? '+' : ''}${qtyDelta} ${item.unit} (ordered ${demanded}, received ${totalReceived} @ ${line.unitCost}); net cost impact ${over ? '+' : ''}${netCostImpact}`,
        field: 'qtyReceived',
        oldValue: demanded,
        newValue: totalReceived,
        reason: `${over ? 'Over' : 'Short'}-delivery reconciled on ${receiptNumber}: total cost adjusted by ${over ? '+' : ''}${netCostImpact} (${qtyDelta} × ${line.unitCost})`,
        source: { type: 'po', id: linkedPO.id, ref: linkedPO.poNumber },
        chain: auditChain,
        user: input.receivedBy,
        at: input.dateReceived,
      });
    }

    // Damage / rejection is its own audited event (§23).
    const rejectedQty = line.qtyRejected ?? 0;
    if (line.condition === 'Damaged' || rejectedQty > 0) {
      recordAuditEvent({
        action: 'DAMAGE_OR_REJECTION',
        summary: `${line.itemName} on ${receiptNumber}: ${line.condition === 'Damaged' ? 'received damaged' : 'units rejected'}${rejectedQty > 0 ? ` (${rejectedQty} rejected)` : ''}`,
        field: 'qtyRejected',
        oldValue: 0,
        newValue: rejectedQty,
        reason: line.condition === 'Damaged' ? 'Goods arrived in damaged condition' : 'Units rejected at receiving',
        source: { type: 'receipt', id: rid, ref: receiptNumber },
        chain: auditChain,
        user: input.receivedBy,
        at: input.dateReceived,
      });
    }
  });

  // Supplier payable = Σ(accepted × unitCost), where accepted = received −
  // rejected. Rejected units were refused at the door, so the supplier is never
  // billed for them. Damaged qty can optionally be excluded from the payable
  // while still having been added to stock above.
  const payable = +input.items
    .map((line) => ({ line, accepted: +Math.max(0, line.qtyReceived - (line.qtyRejected ?? 0)).toFixed(2) }))
    .filter(({ line, accepted }) => accepted > 0 && !(input.excludeDamagedFromPayable && line.condition === 'Damaged'))
    .reduce((s, { line, accepted }) => s + accepted * line.unitCost, 0)
    .toFixed(2);
  if (payable > 0) {
    state.suppliers = state.suppliers.map((s) =>
      s.id === input.supplierId
        ? { ...s, outstanding: +(s.outstanding + payable).toFixed(2), totalSpend: +(s.totalSpend + payable).toFixed(2), totalOrders: s.totalOrders + 1 }
        : s,
    );
  }

  // Roll the linked PO forward. Detect over-receipt (delivered more than ordered).
  let condition: ReceivingLog['condition'] = anyDamaged ? 'Damaged' : 'Good';
  let overReceived = false;
  if (input.poId != null) {
    state.purchaseOrders = state.purchaseOrders.map((po) => {
      if (po.id !== input.poId) return po;
      const items = po.items.map((it) => {
        const line = input.items.find((l) => l.itemId === it.itemId);
        if (!line) return it;
        // Only accepted units count toward fulfilling the ordered quantity;
        // rejected units leave the balance outstanding on the PO. `qtyDelivered`
        // records the GROSS that physically arrived (accepted + rejected) and is
        // never reduced by later returns; `qtyAccepted` mirrors `qtyReceived`
        // (accepted into stock, net of returns).
        const accepted = +Math.max(0, line.qtyReceived - (line.qtyRejected ?? 0)).toFixed(2);
        const delivered = +Number(line.qtyReceived).toFixed(2);
        return {
          ...it,
          qtyReceived: +(it.qtyReceived + accepted).toFixed(2),
          qtyAccepted: +((it.qtyAccepted ?? it.qtyReceived) + accepted).toFixed(2),
          qtyDelivered: +((it.qtyDelivered ?? it.qtyReceived) + delivered).toFixed(2),
        };
      });
      overReceived = items.some((it) => it.qtyReceived > it.qtyOrdered);
      const allReceived = items.every((it) => it.qtyReceived >= it.qtyOrdered);
      const anyReceived = items.some((it) => it.qtyReceived > 0);
      // Over-receipt is surfaced in the status itself, not just the flag: only
      // when EVERY line is settled AND at least one delivered strictly more
      // than ordered does the PO read 'Over Received' (a mixed PO with one
      // over line and one still-short line stays 'Partially Received').
      const status: POStatus = allReceived
        ? overReceived
          ? 'Over Received'
          : 'Received'
        : anyReceived
          ? 'Partially Received'
          : po.status;
      if (!allReceived && anyReceived && !anyDamaged) condition = 'Partial';
      return { ...po, items, status, overReceived: po.overReceived || overReceived };
    });
    // Re-point the outstanding-demand placeholders (e.g. a recycled placeholder's
    // demand shrinks as later deliveries land; a fully-covered line drops it).
    syncPODemandPlaceholders(input.poId);
    // Keep the restock request status in lock-step with the PO.
    syncRestockRequestsFromPOs();
  }

  const receipt: ReceivingLog = {
    id: rid,
    receiptNumber,
    poId: input.poId,
    supplierId: input.supplierId,
    dateReceived: input.dateReceived,
    items: input.items
      .filter((i) => i.qtyReceived > 0)
      .map((i) => ({
        itemId: i.itemId,
        itemName: i.itemName,
        qtyReceived: i.qtyReceived,
        // §20 — persist the accepted/rejected split recorded on the receiving
        // worksheet. Accepted = the quantity that entered stock (this batch);
        // rejected = units refused at the door and never stocked.
        qtyAccepted: +Math.max(0, i.qtyReceived - (i.qtyRejected ?? 0)).toFixed(2),
        qtyRejected: i.qtyRejected ?? 0,
        unitCost: i.unitCost,
        condition: i.condition,
        batchId: lineBatchId.get(i.itemId) ?? null,
      })),
    condition,
    receivedBy: input.receivedBy,
    notes: input.notes,
    restockRequestId,
    excludeDamagedFromPayable: input.excludeDamagedFromPayable ?? false,
  };
  state.receipts = [receipt, ...state.receipts];

  const totalReceived = +receipt.items.reduce((s, i) => s + i.qtyReceived, 0).toFixed(2);
  // Widening cast: `condition` is narrowed to 'Good' | 'Damaged' here because its
  // 'Partial' assignment happens inside the PO map callback above, which TS flow
  // analysis does not fold back into this scope. Behavior is unchanged.
  const partial = (condition as ReceivingLog['condition']) === 'Partial' || (input.poId != null && !overReceived &&
    state.purchaseOrders.find((p) => p.id === input.poId)?.status === 'Partially Received');
  recordAuditEvent({
    action: partial ? 'PARTIAL_RECEIPT' : 'GRN_CREATED',
    summary: `${receiptNumber} recorded — ${totalReceived} unit(s) across ${receipt.items.length} line(s)${partial ? ' (partial)' : ''}`,
    field: 'qtyReceived',
    oldValue: 0,
    newValue: totalReceived,
    reason: input.notes || (partial ? 'Partial delivery received' : 'Goods received against order'),
    source: { type: 'receipt', id: rid, ref: receiptNumber },
    chain: { restockRequestId, purchaseOrderId: input.poId, receiptId: rid },
    user: input.receivedBy,
    at: input.dateReceived,
  });
  emit();
  return { ok: true, duplicate: false, overReceived, overVariance: undefined, receipt, receiptNumber };
}

export interface DeliveryAttemptInput {
  poId: number | null;
  supplierId: number;
  date: string;
  recordedBy: string;
  notes: string;
}

/**
 * Log a delivery attempt where NOTHING was received (spec §9 "receiving
 * nothing"). This is the deliberate counterpart to `receiveGoods`: it records
 * the supplier's account of the visit for the audit trail but performs NONE of
 * the inventory side effects — it does not
 *   • create a GRN / receiving log,
 *   • create a stock batch,
 *   • change any stock level or weighted-average cost,
 *   • write a PURCHASE_RECEIPT (or any) inventory transaction,
 *   • touch the supplier payable, or
 *   • advance the linked PO's status (it stays pending / unchanged).
 * The notes are stored as a supplier note, never as an inventory receipt.
 */
export function recordDeliveryAttempt(input: DeliveryAttemptInput): DeliveryAttempt {
  const id = nextId(state.deliveryAttempts);
  const year = new Date().getFullYear();
  const attempt: DeliveryAttempt = {
    id,
    attemptNumber: `DA-${year}-${String(id).padStart(4, '0')}`,
    poId: input.poId,
    supplierId: input.supplierId,
    date: input.date,
    recordedBy: input.recordedBy,
    notes: input.notes.trim(),
    createdAt: new Date().toISOString(),
  };
  state.deliveryAttempts = [attempt, ...state.deliveryAttempts];
  emit();
  return attempt;
}

/** Recompute a stored receipt's signature (mirror of receiptSignature) for dedupe. */
function receiptSignatureOf(r: ReceivingLog): string {
  const lines = [...r.items]
    .filter((l) => l.qtyReceived > 0)
    .map((l) => `${l.itemId}:${l.qtyReceived}:${l.unitCost}:${l.condition}`)
    .sort()
    .join('|');
  return `po:${r.poId ?? 'none'}|date:${r.dateReceived}|${lines}`;
}

/**
 * Re-derive a PO's per-line `qtyReceived` (and its status / over-receipt flag)
 * from the SUM of every receipt logged against it. Used after a correction so
 * the PO can never drift from what the receipts actually record. Never touches a
 * cancelled PO's status.
 */
function recomputePOReceivedFromReceipts(poId: number) {
  const poReceipts = state.receipts.filter((r) => r.poId === poId);
  // Supplier returns booked against this PO permanently claw received quantity
  // back — a later receipt correction must never resurrect stock that has
  // physically gone back to the supplier.
  const returnedByItem = new Map<number, number>();
  state.returns
    .filter((rt) => rt.poId === poId)
    .forEach((rt) => rt.lines.forEach((l) => returnedByItem.set(l.itemId, +((returnedByItem.get(l.itemId) ?? 0) + l.qty).toFixed(2))));
  state.purchaseOrders = state.purchaseOrders.map((po) => {
    if (po.id !== poId) return po;
    const items = po.items.map((it) => {
        const accepted = +poReceipts
          .reduce(
            (sum, r) => sum + r.items.filter((l) => l.itemId === it.itemId).reduce((a, l) => a + receiptLineAccepted(l), 0),
            0,
          )
          .toFixed(2);
        const delivered = +poReceipts
          .reduce(
            (sum, r) => sum + r.items.filter((l) => l.itemId === it.itemId).reduce((a, l) => a + l.qtyReceived, 0),
            0,
          )
          .toFixed(2);
      const returned = returnedByItem.get(it.itemId) ?? 0;
      return {
        ...it,
        qtyReceived: +Math.max(0, accepted - returned).toFixed(2),
        qtyAccepted: +Math.max(0, accepted - returned).toFixed(2),
        qtyDelivered: delivered,
      };
    });
    const overReceived = items.some((it) => it.qtyReceived > it.qtyOrdered);
    const allReceived = items.every((it) => it.qtyReceived >= it.qtyOrdered);
    const anyReceived = items.some((it) => it.qtyReceived > 0);
    const status: POStatus =
      po.status === 'Cancelled'
        ? 'Cancelled'
        : allReceived
          ? overReceived
            ? 'Over Received'
            : 'Received'
          : anyReceived
            ? 'Partially Received'
            : po.status === 'Draft'
              ? 'Draft'
              : 'Sent';
    return { ...po, items, status, overReceived };
  });
  // Receipts changed → re-point the line's outstanding-demand placeholder
  // (a lowered correction re-books demand; a raised one may drop it).
  syncPODemandPlaceholders(poId);
}

/** A single line correction applied to an already-logged receipt. */
export interface ReceiptCorrection {
  itemId: number;
  /** New received quantity for the line (omit to leave unchanged). */
  newQty?: number;
  /** New landed unit cost for the line (omit to leave unchanged). */
  newUnitCost?: number;
  /** Why the correction is being made (recorded on the §23 audit event). */
  reason?: string;
  }

export interface CorrectReceiptResult {
  ok: boolean;
  reason?: string;
}

/**
 * Correct an already-logged receipt after the fact and cascade the change all
 * the way down the chain:
 *   • adjusts the received line's qty / unit cost;
 *   • cascades to the batch it created (qtyReceived / qtyRemaining / unitCost),
 *     preserving whatever has ALREADY been consumed from that lot;
 *   • re-derives the item's on-hand stock and weighted-average cost;
 *   • writes a MANUAL_CORRECTION ledger txn carrying the full chain;
 *   • rolls the linked PO's received quantities + status back consistently and
 *     re-syncs the restock request;
 *   • adjusts the supplier payable by the net value delta.
 *
 * Guarded: a line can never be corrected BELOW the quantity already consumed
 * from its batch (that stock is already gone), and negatives are rejected.
 */
export function correctReceipt(
  receiptId: number,
  corrections: ReceiptCorrection[],
  user = actorName(),
): CorrectReceiptResult {
  const receipt = state.receipts.find((r) => r.id === receiptId);
  if (!receipt) return { ok: false, reason: 'Receipt not found' };

  // §22 — correcting a GRN needs the permission, and under separation of duties
  // the person who received it may not also correct it.
  const g = guardSeparation('correct_grn', receipt.receivedBy);
  if (!g.ok) return { ok: false, reason: g.reason };

  // Validate every correction up-front so nothing is applied on a bad input.
  for (const c of corrections) {
    const line = receipt.items.find((l) => l.itemId === c.itemId);
    if (!line) return { ok: false, reason: 'Line is not on this receipt' };
    if (c.newQty != null && c.newQty < 0) return { ok: false, reason: 'Quantity cannot be negative' };
    if (c.newUnitCost != null && c.newUnitCost < 0) return { ok: false, reason: 'Unit cost cannot be negative' };
    if (c.newQty != null && line.batchId != null) {
      const batch = state.batches.find((b) => b.id === line.batchId);
      if (batch) {
        const consumed = +(batch.qtyReceived - batch.qtyRemaining).toFixed(2);
        // The correction targets the physical received qty; only the accepted
        // portion (physical − rejected) ever entered the batch, so compare that.
        const newAccepted = +Math.max(0, c.newQty - (line.qtyRejected ?? 0)).toFixed(2);
        if (newAccepted < consumed) {
          return {
            ok: false,
            reason: `Cannot reduce below ${consumed} ${''} already consumed from this lot — return or adjust that stock first.`,
          };
        }
      }
    }
  }

  const affected = new Set<number>();
  let payableDelta = 0;

  const newItems = receipt.items.map((line) => {
    const c = corrections.find((x) => x.itemId === line.itemId);
    if (!c) return line;
    const oldQty = line.qtyReceived;
    const oldCost = line.unitCost;
    const rejected = line.qtyRejected ?? 0;
    const oldAccepted = receiptLineAccepted(line);
    const newQty = c.newQty != null ? +Number(c.newQty).toFixed(2) : oldQty;
    const newCost = c.newUnitCost != null ? +Number(c.newUnitCost).toFixed(2) : oldCost;
    if (newQty === oldQty && newCost === oldCost) return line;
    // Only the accepted portion (physical − rejected) is stocked and billed.
    const newAccepted = +Math.max(0, newQty - rejected).toFixed(2);
    affected.add(line.itemId);
    // Cascade to the batch, keeping already-consumed qty intact.
    if (line.batchId != null) {
      state.batches = state.batches.map((b) => {
        if (b.id !== line.batchId) return b;
        const consumed = +(b.qtyReceived - b.qtyRemaining).toFixed(2);
        return {
          ...b,
          qtyReceived: newAccepted,
          qtyRemaining: +Math.max(0, newAccepted - consumed).toFixed(2),
          unitCost: newCost,
        };
      });
    }
    payableDelta += newAccepted * newCost - oldAccepted * oldCost;
    return { ...line, qtyReceived: newQty, qtyAccepted: newAccepted, unitCost: newCost };
  });

  if (affected.size === 0) return { ok: true };

  state.receipts = state.receipts.map((r) =>
    r.id === receiptId ? { ...r, items: newItems, corrected: true } : r,
  );

  // Re-derive each affected item from its batches + record the correction.
  affected.forEach((itemId) => {
    const prev = state.items.find((i) => i.id === itemId)?.currentStock ?? 0;
    syncItemFromBatches(itemId, 'Manual Adjust', 0, `${receipt.receiptNumber} corrected`, user);
    const newStock = state.items.find((i) => i.id === itemId)?.currentStock ?? prev;
    const line = newItems.find((l) => l.itemId === itemId)!;
    recordInventoryTransaction({
      itemId,
      batchId: line.batchId ?? null,
      type: 'MANUAL_CORRECTION',
      quantity: +(newStock - prev).toFixed(2),
      unitCost: line.unitCost,
      previousBalance: prev,
      newBalance: newStock,
      referenceType: 'Receipt',
      referenceId: receipt.receiptNumber,
      reason: `Correction of ${receipt.receiptNumber}`,
      supplierId: receipt.supplierId,
      userId: user,
      chain: {
        restockRequestId: receipt.restockRequestId ?? null,
        purchaseOrderId: receipt.poId ?? null,
        receiptId: receipt.id,
        batchId: line.batchId ?? null,
        itemId,
      },
    });
    const oldLine = receipt.items.find((l) => l.itemId === itemId);
    recordAuditEvent({
      action: 'QTY_CORRECTION',
      summary: `${line.itemName} on ${receipt.receiptNumber} corrected from ${oldLine?.qtyReceived ?? 0} to ${line.qtyReceived}`,
      field: 'qtyReceived',
      oldValue: oldLine?.qtyReceived ?? 0,
      newValue: line.qtyReceived,
      reason: corrections.find((c) => c.itemId === itemId)?.reason ?? 'GRN quantity correction',
      source: { type: 'receipt', id: receipt.id, ref: receipt.receiptNumber },
      chain: {
        restockRequestId: receipt.restockRequestId ?? null,
        purchaseOrderId: receipt.poId ?? null,
        receiptId: receipt.id,
        batchId: line.batchId ?? null,
        itemId,
      },
      user,
    });
  });

  // Roll the PO + restock request back in step with the corrected receipts.
  if (receipt.poId != null) {
    recomputePOReceivedFromReceipts(receipt.poId);
    syncRestockRequestsFromPOs();
  }

  // Adjust the supplier payable by the net value change (floored at 0).
  const delta = +payableDelta.toFixed(2);
  if (delta !== 0) {
    state.suppliers = state.suppliers.map((s) =>
      s.id === receipt.supplierId
        ? {
            ...s,
            outstanding: +Math.max(0, s.outstanding + delta).toFixed(2),
            totalSpend: +Math.max(0, s.totalSpend + delta).toFixed(2),
          }
        : s,
    );
  }

  emit();
  return { ok: true };
}

/* ------------------------------ Lineage resolution ------------------------ */

/** Slices of state the pure lineage resolver needs (kept prop-free for reuse). */
interface LineageSlices {
  restockRequests: RestockRequest[];
  purchaseOrders: PurchaseOrder[];
  receipts: ReceivingLog[];
  batches: ItemBatch[];
  items: InventoryItem[];
  transactions: InventoryTransaction[];
}

/**
 * Resolve the FULL procurement chain around any anchor, purely and by stable
 * id (never by name matching). Given a request, PO, receipt, batch, item or
 * ledger transaction, it walks up to the demand signal and down to the ledger,
 * collecting every linked record so the Lineage drawer can render — and let the
 * user traverse — the whole chain in both directions.
 */
export function resolveLineage(s: LineageSlices, anchor: LineageAnchor): ResolvedLineage {
  const empty: ResolvedLineage = {
    anchor,
    request: null,
    purchaseOrder: null,
    receipts: [],
    batches: [],
    item: null,
    transactions: [],
  };

  const byId = <T extends { id: number }>(arr: T[], id: number | null | undefined) =>
    id == null ? undefined : arr.find((x) => x.id === id);

  let requestId: number | null = null;
  let poId: number | null = null;
  let itemId: number | null = null;
  const receiptIds = new Set<number>();
  const batchIds = new Set<number>();
  const expandItem = anchor.type === 'item';

  // Seed the known ids from the anchor record.
  if (anchor.type === 'restock') {
    const r = byId(s.restockRequests, anchor.id);
    if (!r) return empty;
    requestId = r.id;
    poId = r.purchaseOrderId ?? null;
    itemId = r.itemId;
  } else if (anchor.type === 'po') {
    const p = byId(s.purchaseOrders, anchor.id);
    if (!p) return empty;
    poId = p.id;
    requestId = p.restockRequestId ?? null;
    if (p.items.length === 1) itemId = p.items[0].itemId;
  } else if (anchor.type === 'receipt') {
    const rc = byId(s.receipts, anchor.id);
    if (!rc) return empty;
    receiptIds.add(rc.id);
    poId = rc.poId ?? null;
    requestId = rc.restockRequestId ?? null;
    if (rc.items.length === 1) itemId = rc.items[0].itemId;
  } else if (anchor.type === 'batch') {
    const b = byId(s.batches, anchor.id);
    if (!b) return empty;
    batchIds.add(b.id);
    itemId = b.itemId;
    poId = b.poId ?? null;
    requestId = b.restockRequestId ?? null;
    if (b.sourceReceiptId != null) receiptIds.add(b.sourceReceiptId);
  } else if (anchor.type === 'item') {
    itemId = anchor.id;
  } else if (anchor.type === 'transaction') {
    const t = byId(s.transactions, anchor.id);
    if (!t) return empty;
    itemId = t.chain?.itemId ?? t.itemId;
    requestId = t.chain?.restockRequestId ?? null;
    poId = t.chain?.purchaseOrderId ?? null;
    if (t.chain?.receiptId != null) receiptIds.add(t.chain.receiptId);
    if (t.chain?.batchId != null) batchIds.add(t.chain.batchId);
    else if (t.batchId != null) batchIds.add(t.batchId);
  }

  // For an item anchor, gather all of the item's batches and their receipts so
  // the whole procurement history for that item is available.
  if (expandItem && itemId != null) {
    for (const b of s.batches.filter((x) => x.itemId === itemId)) {
      batchIds.add(b.id);
      if (b.sourceReceiptId != null) receiptIds.add(b.sourceReceiptId);
      if (poId == null && b.poId != null) poId = b.poId;
      if (requestId == null && b.restockRequestId != null) requestId = b.restockRequestId;
    }
  }

  // Fill missing up/down links between request and PO.
  if (poId == null && requestId != null) {
    const r = byId(s.restockRequests, requestId);
    if (r?.purchaseOrderId != null) poId = r.purchaseOrderId;
  }
  if (requestId == null && poId != null) {
    const p = byId(s.purchaseOrders, poId);
    if (p?.restockRequestId != null) requestId = p.restockRequestId;
    else {
      const r = s.restockRequests.find((x) => x.purchaseOrderId === poId);
      if (r) requestId = r.id;
    }
  }

  const request = byId(s.restockRequests, requestId) ?? null;
  const purchaseOrder = byId(s.purchaseOrders, poId) ?? null;
  if (itemId == null && request) itemId = request.itemId;
  if (itemId == null && purchaseOrder && purchaseOrder.items.length === 1) {
    itemId = purchaseOrder.items[0].itemId;
  }

  // Receipts: anchored ones plus any tied to the PO / request.
  const receipts = s.receipts.filter(
    (rc) =>
      receiptIds.has(rc.id) ||
      (poId != null && rc.poId === poId) ||
      (requestId != null && rc.restockRequestId === requestId),
  );
  receipts.forEach((rc) => rc.items.forEach((l) => l.batchId != null && batchIds.add(l.batchId)));

  // Batches: anchored / receipt-created / PO- or request-linked.
  const batches = s.batches.filter(
    (b) =>
      batchIds.has(b.id) ||
      (poId != null && b.poId === poId) ||
      (requestId != null && b.restockRequestId === requestId) ||
      receipts.some((rc) => rc.id === b.sourceReceiptId),
  );
  batches.forEach((b) => batchIds.add(b.id));

  const item = byId(s.items, itemId) ?? null;

  // Transactions whose chain (or batch) touches any known link.
  const transactions = s.transactions.filter((t) => {
    const c = t.chain;
    if (c) {
      if (requestId != null && c.restockRequestId === requestId) return true;
      if (poId != null && c.purchaseOrderId === poId) return true;
      if (receipts.some((rc) => rc.id === c.receiptId)) return true;
      if (c.batchId != null && batchIds.has(c.batchId)) return true;
    }
    if (t.batchId != null && batchIds.has(t.batchId)) return true;
    return false;
  });

  return { anchor, request, purchaseOrder, receipts, batches, item, transactions };
}

// Internal: mutate stock without emitting (used inside a batch, then one emit).
function adjustStockSilently(itemId: number, qtyChange: number, type: MovementType, reason: string, user: string) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return;
  const newStock = Math.max(0, +(item.currentStock + qtyChange).toFixed(2));
  const updated = deriveItem({ ...item, currentStock: newStock, lastUpdated: today() });
  state.items = state.items.map((i) => (i.id === itemId ? updated : i));
  state.movements = [
    { id: nextId(state.movements), itemId, date: today(), type, qtyChange, balanceAfter: newStock, reason, user },
    ...state.movements,
  ];
}

export function saveExpense(input: Omit<Expense, 'id'> & { id?: number }) {
  // Normalize the optional supplier link so an unset value is always stored as null.
  const record = { ...input, supplierId: input.supplierId ?? null };
  if (record.id) {
    state.expenses = state.expenses.map((e) => (e.id === record.id ? { ...e, ...record, id: e.id } : e));
  } else {
    state.expenses = [{ ...record, id: nextId(state.expenses) }, ...state.expenses];
  }
  // Supplier balances are derived on read (see selectSupplierBalance), so linking,
  // editing, or deleting a supplier-linked expense reflects on that supplier live —
  // no manual outstanding adjustment needed, and the numbers can never drift.
  emit();
}

export function deleteExpense(id: number) {
  state.expenses = state.expenses.filter((e) => e.id !== id);
  emit();
}

/* ------------------------- Finance: categories ---------------------------- */

export interface SaveExpenseCategoryInput {
  /** The name to store. Pass `previousName` to rename an existing one. */
  name: string;
  previousName?: string;
  active?: boolean;
  user?: string;
}

/**
 * Add or rename a managed expense category.
 *
 * A rename rewrites every expense line carrying the old name, so the P&L never
 * splits one real cost across two spellings. It is deliberately not available
 * when the target name already exists — merging two categories silently would
 * move money between lines the owner never touched, so that stays a retire plus
 * a re-entry.
 */
export function saveExpenseCategory(input: SaveExpenseCategoryInput): MutationResult {
  const name = input.name.trim();
  if (!name) return { ok: false, reason: 'A category needs a name' };
  const previous = (input.previousName ?? '').trim();
  const lower = name.toLowerCase();
  /** Another picklist entry already answers to this name, case-insensitively. */
  const clash = (self?: ExpenseCategoryDef) =>
    state.expenseCategories.some((c) => c !== self && c.name.toLowerCase() === lower);

  if (!previous) {
    if (clash()) return { ok: false, reason: 'That category already exists' };
    state.expenseCategories = [...state.expenseCategories, { name, active: input.active ?? true }];
    emit();
    return { ok: true };
  }

  if (previous === name) return { ok: true };
  const self = state.expenseCategories.find((c) => c.name === previous);
  if (!self) return { ok: false, reason: `No category called ${previous}` };
  if (clash(self)) return { ok: false, reason: 'Another category already uses that name' };

  state.expenseCategories = state.expenseCategories.map((c) =>
    c === self ? { ...c, name, active: input.active ?? c.active } : c,
  );
  state.expenses = state.expenses.map((e) =>
    e.category === previous ? { ...e, category: name } : e,
  );
  emit();
  return { ok: true };
}

/** Retire or restore a category. Retiring hides it from the picker only. */
export function setExpenseCategoryActive(name: string, active: boolean): MutationResult {
  const found = state.expenseCategories.find((c) => c.name === name);
  if (!found) return { ok: false, reason: 'No category with that name' };
  if (active) {
    state.expenseCategories = state.expenseCategories.map((c) => (c.name === name ? { ...c, active: true } : c));
    emit();
    return { ok: true };
  }
  const live = state.expenseCategories.filter((c) => c.active && c.name !== name).length;
  if (live === 0) return { ok: false, reason: 'Retire at least one category so the picker is never empty' };
  state.expenseCategories = state.expenseCategories.map((c) => (c.name === name ? { ...c, active: false } : c));
  emit();
  return { ok: true };
}

/* -------------------------- Finance: petty cash --------------------------- */

export interface SavePettyInput {
  date: string;
  kind: 'Opening' | 'Top-up' | 'Payout';
  /** Always positive; `kind` carries the direction. */
  amount: number;
  description: string;
  /** Category a payout posts under; defaults to 'Petty cash'. */
  category?: string;
  vendor?: string;
  user?: string;
}

/**
 * Log one movement of the petty float.
 *
 * A Payout writes an ordinary Expense line in the same call, because the float is
 * a payment channel, not a second profit and loss: the milk has to appear in the
 * expense report exactly once. Opening and top-up post nothing — they move money
 * between the bank and the box, which is not a cost.
 */
export function savePettyMovement(input: SavePettyInput): MutationResult {
  if (!input.date) return { ok: false, reason: 'Pick the day the money moved' };
  const amount = +Number(input.amount ?? 0).toFixed(3);
  if (!(amount > 0)) return { ok: false, reason: 'A float movement needs an amount above zero' };
  const description = input.description.trim();
  if (!description) return { ok: false, reason: 'Say what the money was for' };

  if (input.kind === 'Payout') {
    const category = (input.category || 'Petty cash').trim();
    if (!state.expenseCategories.some((c) => c.name.toLowerCase() === category.toLowerCase())) {
      state.expenseCategories = [...state.expenseCategories, { name: category, active: true }];
    }
    saveExpense({
      date: input.date,
      category,
      description,
      amount,
      paymentMethod: 'Cash',
      approvedBy: input.user ?? actorName(),
      vendor: (input.vendor || 'Petty float').trim(),
      supplierId: null,
      status: 'Paid',
    });
    // saveExpense prepends, so the line it just wrote is the head of the list.
    const posted = state.expenses[0];
    const id = nextId(state.pettyMovements);
    state.pettyMovements = [
      { id, date: input.date, kind: 'Payout', amount, description, category, vendor: input.vendor?.trim() || 'Petty float', by: input.user ?? actorName(), expenseId: posted?.id ?? null },
      ...state.pettyMovements,
    ];
    emit();
    return { ok: true };
  }

  const id = nextId(state.pettyMovements);
  state.pettyMovements = [
    { id, date: input.date, kind: input.kind, amount, description, by: input.user ?? actorName() },
    ...state.pettyMovements,
  ];
  emit();
  return { ok: true };
}

/**
 * Remove a float movement. A payout takes its expense line with it, so undoing a
 * mistyped payout cannot leave an orphan cost behind in the P&L.
 */
export function deletePettyMovement(id: number): MutationResult {
  const found = state.pettyMovements.find((m) => m.id === id);
  if (!found) return { ok: false, reason: 'Movement not found' };
  state.pettyMovements = state.pettyMovements.filter((m) => m.id !== id);
  if (found.kind === 'Payout' && found.expenseId != null) {
    state.expenses = state.expenses.filter((e) => e.id !== found.expenseId);
  }
  emit();
  return { ok: true };
}

/* ------------------------- Finance: settlement ---------------------------- */

export interface SaveSettlementInput {
  id?: number;
  from: string;
  to: string;
  bank: string;
  reference: string;
  /** What the bank actually credited for the window. */
  credited: number;
  /** Merchant discount rate as a percent of the deposited volume. */
  mdrPct: number;
  note?: string;
  user?: string;
}

/** Declare (or correct) what the bank paid in for a window's card/online volume. */
export function saveSettlement(input: SaveSettlementInput): MutationResult {
  if (!input.from || !input.to) return { ok: false, reason: 'Pick the days the credit covers' };
  if (input.to < input.from) return { ok: false, reason: 'The end day cannot sit before the start day' };
  if (!input.bank.trim()) return { ok: false, reason: 'Name the bank the credit landed in' };
  if (!input.reference.trim()) return { ok: false, reason: 'Quote the bank reference so the credit is traceable' };
  const credited = +Number(input.credited ?? 0).toFixed(2);
  if (!Number.isFinite(credited)) return { ok: false, reason: 'The credited amount must be a number' };
  const mdrPct = +Number(input.mdrPct ?? 0).toFixed(3);
  if (!(mdrPct >= 0 && mdrPct <= 100)) return { ok: false, reason: 'MDR is a percent between 0 and 100' };

  if (input.id) {
    const found = state.settlements.find((s) => s.id === input.id);
    if (!found) return { ok: false, reason: 'Settlement not found' };
    state.settlements = state.settlements.map((s) =>
      s.id === input.id
        ? { ...s, from: input.from, to: input.to, bank: input.bank.trim(), reference: input.reference.trim(), credited, mdrPct, note: input.note?.trim() || undefined }
        : s,
    );
    emit();
    return { ok: true };
  }

  const dupe = state.settlements.find((s) => s.reference.trim().toLowerCase() === input.reference.trim().toLowerCase());
  if (dupe) return { ok: false, reason: `Reference ${dupe.reference} is already declared` };

  const id = nextId(state.settlements);
  state.settlements = [
    {
      id,
      from: input.from,
      to: input.to,
      bank: input.bank.trim(),
      reference: input.reference.trim(),
      credited,
      mdrPct,
      note: input.note?.trim() || undefined,
      declaredAt: new Date().toISOString(),
      by: input.user ?? actorName(),
    },
    ...state.settlements,
  ];
  emit();
  return { ok: true };
}

export function deleteSettlement(id: number): MutationResult {
  if (!state.settlements.some((s) => s.id === id)) return { ok: false, reason: 'Settlement not found' };
  state.settlements = state.settlements.filter((s) => s.id !== id);
  emit();
  return { ok: true };
}

interface WastageInput {
  itemId: number;
  qtyWasted: number;
  reason: WastageReason;
  reportedBy: string;
  notes: string;
  /**
   * Optional batch to draw from first. When set, that batch is consumed before
   * falling back to FIFO order for any remainder; when omitted, pure FIFO
   * (oldest expiry first) applies.
   */
  batchId?: number;
  /**
   * Idempotency key: a repeat call with the same key is a no-op, so a
   * double-click / double event can never draw stock down twice.
   */
  clientRef?: string;
  /**
   * When set, the wastage cost is charged back to this supplier as a claim,
   * reducing their outstanding payable (used for goods that arrived damaged or
   * short-dated). Typically the item's preferred supplier.
   */
  claimSupplierId?: number;
}

/**
 * Preview the FIFO draw-down for a prospective wastage entry without mutating
 * state — used by the log form to show which batches would be consumed and the
 * resulting cost impact before the user commits.
 */
  export function previewWastageDraw(
  itemId: number,
  qty: number,
  batchId?: number,
  ): { consumed: BatchConsumption[]; costImpact: number; shortBy: number } {
  // Include opening stock that has not been materialized into a batch yet, so
  // wastage availability always matches Stock Levels/currentStock.
  const open = virtualOpenBatchesFor(itemId);
  const ordered = orderBatchesFifo(open);
  if (batchId) {
    const idx = ordered.findIndex((b) => b.id === batchId);
    if (idx > 0) ordered.unshift(ordered.splice(idx, 1)[0]);
  }
  let remaining = qty;
  const consumed: BatchConsumption[] = [];
  for (const b of ordered) {
    if (remaining <= 0) break;
    const take = Math.min(b.qtyRemaining, remaining);
    if (take <= 0) continue;
    consumed.push({ batchId: b.id, qty: +take.toFixed(2), unitCost: b.unitCost });
    remaining = +(remaining - take).toFixed(2);
  }
  const costImpact = +consumed.reduce((s, c) => s + c.qty * c.unitCost, 0).toFixed(2);
  return { consumed, costImpact, shortBy: +Math.max(0, remaining).toFixed(2) };
}

/**
 * Log wastage: deduct stock via FIFO from the oldest batch(es), booking cost
 * impact against each consumed batch's own cost, then record the entry and a
 * negative stock movement. "Staff Meal/Comp" entries are flagged `comped` so
 * the UI can keep them out of the true wastage cost total.
 */
  export function logWastage(input: WastageInput) {
  const item = state.items.find((i) => i.id === input.itemId);
  if (!item) return;
  // Idempotency guard — same module convention as the sale-deduction key and
  // the GRN signature: a repeat submission (double-click, duplicate event)
  // with the same clientRef must never draw stock down a second time.
  if (input.clientRef && state.wastage.some((w) => w.clientRef === input.clientRef)) return;
  if (!Number.isFinite(input.qtyWasted) || input.qtyWasted <= 0) return;

  // Materialize unbatched opening stock before committing the FIFO draw. This
  // keeps wastage deductions linked to the same batch ledger used by inventory.
  ensureOpeningBatch(input.itemId);
  const { consumed, costImpact } = previewWastageDraw(input.itemId, input.qtyWasted, input.batchId);
  const actualQty = +consumed.reduce((s, c) => s + c.qty, 0).toFixed(2);
  if (actualQty <= 0) return;

  // Draw the consumed quantities out of their batches.
  const drawn = new Map(consumed.map((c) => [c.batchId, c.qty]));
  state.batches = state.batches.map((b) =>
    drawn.has(b.id) ? { ...b, qtyRemaining: +(b.qtyRemaining - (drawn.get(b.id) ?? 0)).toFixed(2) } : b,
  );

  // Optional supplier claim: charge this wastage cost back to a supplier by
  // crediting it against their outstanding payable (the same balance receiving
  // accrues). Capped at what is currently owed so the payable never goes
  // negative, and the exact amount applied is stored on the entry for reversal.
  let claim: WastageLog['claim'] = null;
  if (input.claimSupplierId && costImpact > 0) {
    const supplier = state.suppliers.find((s) => s.id === input.claimSupplierId);
    if (supplier) {
      const applied = +Math.min(costImpact, supplier.outstanding).toFixed(2);
      if (applied > 0) {
        state.suppliers = state.suppliers.map((s) =>
          s.id === supplier.id ? { ...s, outstanding: +(s.outstanding - applied).toFixed(2) } : s,
        );
        claim = { supplierId: supplier.id, amount: applied };
      }
    }
  }

  const prevStock = item.currentStock;
  const wastageId = nextId(state.wastage);
  const wastageRef = `WST-${wastageId}`;
  state.wastage = [
    {
      id: wastageId,
      date: today(),
      itemId: item.id,
      itemName: item.name,
      category: item.category,
      qtyWasted: actualQty,
      unit: item.unit,
      costImpact,
      reason: input.reason,
      reportedBy: input.reportedBy,
      notes: input.notes,
      comped: input.reason === COMP_REASON,
      consumed,
      claim,
      clientRef: input.clientRef,
    },
    ...state.wastage,
  ];
  adjustStockSilently(item.id, -actualQty, 'Wastage', input.reason, input.reportedBy);
  // Audit ledger: one WASTAGE transaction per consumed lot so each draw is
  // traceable to its batch and cost, with a running item balance across the FIFO
  // draw. `comped` (Staff Meal) is noted but still recorded as a movement.
  let running = prevStock;
  consumed.forEach((c) => {
    const prev = running;
    running = +(running - c.qty).toFixed(3);
    recordInventoryTransaction({
      itemId: item.id,
      batchId: c.batchId > 0 ? c.batchId : null,
      type: 'WASTAGE',
      quantity: -c.qty,
      unitCost: c.unitCost,
      totalCost: +(c.qty * c.unitCost).toFixed(2),
      previousBalance: prev,
      newBalance: running,
      referenceType: 'Wastage',
      referenceId: wastageRef,
      reason: input.reason,
      supplierId: claim?.supplierId ?? null,
      userId: input.reportedBy,
      notes: input.reason === COMP_REASON ? 'Staff meal / comp (excluded from wastage cost)' : input.notes,
      sourceKey: `wastage:${wastageId}:batch:${c.batchId}`,
    });
  });
  // A supplier claim is a financial charge-back, not a stock move — recorded at
  // zero quantity so it is traceable in the ledger alongside the wastage.
  if (claim) {
    recordInventoryTransaction({
      itemId: item.id,
      type: 'SUPPLIER_CLAIM',
      quantity: 0,
      unitCost: 0,
      totalCost: claim.amount,
      previousBalance: running,
      newBalance: running,
      referenceType: 'SupplierClaim',
      referenceId: wastageRef,
      reason: `Supplier claim for ${input.reason.toLowerCase()}`,
      supplierId: claim.supplierId,
      userId: input.reportedBy,
      notes: `Credited ${getCurrency().symbol} ${claim.amount} against supplier payable`,
      sourceKey: `wastage-claim:${wastageId}`,
    });
  }
  emit();
}

export function deleteWastage(id: number) {
  const log = state.wastage.find((w) => w.id === id);
  state.wastage = state.wastage.filter((w) => w.id !== id);
  if (log && log.consumed.length) {
    const itemBefore = state.items.find((i) => i.id === log.itemId);
    const prevStock = itemBefore?.currentStock ?? 0;
    // Restore each consumed quantity to its originating batch, then to stock.
    const back = new Map(log.consumed.map((c) => [c.batchId, c.qty]));
    state.batches = state.batches.map((b) =>
      back.has(b.id) ? { ...b, qtyRemaining: +(b.qtyRemaining + (back.get(b.id) ?? 0)).toFixed(2) } : b,
    );
    adjustStockSilently(log.itemId, log.qtyWasted, 'Wastage', `Reversed: ${log.reason}`, log.reportedBy);
    const newStock = state.items.find((i) => i.id === log.itemId)?.currentStock ?? prevStock;
    // Audit ledger: record the reversal as a correction that restores stock, one
    // entry per lot it puts quantity back into. Traces to the original wastage.
    let running = prevStock;
    log.consumed.forEach((c) => {
      const prev = running;
      running = +(running + c.qty).toFixed(3);
      recordInventoryTransaction({
        itemId: log.itemId,
        batchId: c.batchId > 0 ? c.batchId : null,
        type: 'MANUAL_CORRECTION',
        quantity: c.qty,
        unitCost: c.unitCost,
        totalCost: +(c.qty * c.unitCost).toFixed(2),
        previousBalance: prev,
        newBalance: running,
        referenceType: 'Wastage',
        referenceId: `WST-${log.id}`,
        reason: `Reversed wastage: ${log.reason}`,
        userId: log.reportedBy,
        notes: 'Wastage entry deleted — stock restored',
        sourceKey: `wastage-reversal:${log.id}:batch:${c.batchId}`,
      });
    });
  }
  // Reverse any supplier claim: put the credited amount back onto the supplier's
  // outstanding payable so deleting the wastage cleanly undoes the charge-back.
  if (log && log.claim) {
    state.suppliers = state.suppliers.map((s) =>
      s.id === log.claim!.supplierId ? { ...s, outstanding: +(s.outstanding + log.claim!.amount).toFixed(2) } : s,
    );
    recordInventoryTransaction({
      itemId: log.itemId,
      type: 'SUPPLIER_CLAIM',
      quantity: 0,
      unitCost: 0,
      totalCost: log.claim.amount,
      previousBalance: 0,
      newBalance: 0,
      referenceType: 'SupplierClaim',
      referenceId: `WST-${log.id}`,
      reason: 'Reversed supplier claim',
      supplierId: log.claim.supplierId,
      userId: log.reportedBy,
      notes: `Restored ${getCurrency().symbol} ${log.claim.amount} to supplier payable`,
      sourceKey: `wastage-claim-reversal:${log.id}`,
    });
  }
  emit();
}

/* ------------------------------ Stock Count ------------------------------- */
//
// Physical Stock Count: staff/manager physically count on-hand stock and the
// system compares it with expected (system) stock. A count is a point-in-time
// snapshot — `expectedQty` is frozen per line when the count is created, so
// later movements never rewrite what was expected during the count. Approval
// is the ONLY thing that touches stock: it books one STOCK_COUNT_VARIANCE
// transaction per non-zero line through the SAME batch + audit ledger every
// other movement uses (never silently). The existing Stock Adjustment path
// (`adjustStockManual`) is left completely untouched.

export type StockCountStatus =
  | 'Draft'
  | 'In Progress'
  | 'Submitted'
  | 'Approved'
  | 'Rejected'
  | 'Cancelled';

/** What the count covers when it is created. */
export type StockCountScope = 'full' | 'category' | 'items';

export interface StockCountLine {
  itemId: number;
  itemName: string;
  category: string;
  /** Set only for batch-level lines; null for aggregate item-level lines. */
  batchId: number | null;
  batchNo: string | null;
  expectedQty: number; // frozen system stock at creation
  countedQty: number; // physical count entered by staff
  varianceQty: number; // counted − expected (derived, stored on submit/approve)
  unit: string;
  unitCost: number; // weighted-avg (item) or lot cost (batch) at creation
  varianceValue: number; // varianceQty × unitCost (signed)
  reason: string;
  notes: string;
}

export interface StockCount {
  id: number;
  countNumber: string;
  locationId: string; // 'All Locations' or a specific location
  scope: StockCountScope;
  batchLevel: boolean;
  status: StockCountStatus;
  createdBy: string;
  assignedTo: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  notes: string;
  lines: StockCountLine[];
}

export interface StockCountSettings {
  /** Abs variance value (Rs) at/above which a line is flagged significant. */
  varianceValueThreshold: number;
  /** Abs variance quantity at/above which a line is flagged significant. */
  varianceQtyThreshold: number;
}

export const ALL_LOCATIONS = 'All Locations';

/** Distinct locations currently in use across items (for count scoping). */
export function inventoryLocations(): string[] {
  return Array.from(new Set(state.items.map((i) => i.location).filter(Boolean))).sort();
}

/** counted − expected, to the same precision the store keeps stock at. */
export function lineVarianceQty(line: Pick<StockCountLine, 'countedQty' | 'expectedQty'>): number {
  return +(line.countedQty - line.expectedQty).toFixed(2);
}

/** Signed variance value = variance qty × unit cost. */
export function lineVarianceValue(line: Pick<StockCountLine, 'countedQty' | 'expectedQty' | 'unitCost'>): number {
  return +(lineVarianceQty(line) * line.unitCost).toFixed(2);
}

/** A line is "significant" (needs extra scrutiny) if it crosses either threshold. */
export function isSignificantVariance(
  line: Pick<StockCountLine, 'countedQty' | 'expectedQty' | 'unitCost'>,
  settings: StockCountSettings,
): boolean {
  return (
    Math.abs(lineVarianceQty(line)) >= settings.varianceQtyThreshold ||
    Math.abs(lineVarianceValue(line)) >= settings.varianceValueThreshold
  );
}

/** The set of items a count covers, honouring scope + location. */
function stockCountTargetItems(input: CreateStockCountInput): InventoryItem[] {
  let items = state.items.slice();
  if (input.locationId && input.locationId !== ALL_LOCATIONS) {
    items = items.filter((i) => i.location === input.locationId);
  }
  if (input.scope === 'category') {
    const set = new Set(input.categories ?? []);
    items = items.filter((i) => set.has(i.category));
  } else if (input.scope === 'items') {
    const set = new Set(input.itemIds ?? []);
    items = items.filter((i) => set.has(i.id));
  }
  return items;
}

/** Build the frozen count lines (item-level, or one per open batch). */
function buildStockCountLines(items: InventoryItem[], batchLevel: boolean): StockCountLine[] {
  const lines: StockCountLine[] = [];
  for (const item of items) {
    if (batchLevel) {
      const open = openBatchesFor(item.id);
      if (open.length > 0) {
        for (const b of open) {
          lines.push({
            itemId: item.id,
            itemName: item.name,
            category: item.category,
            batchId: b.id,
            batchNo: b.batchNo,
            expectedQty: +b.qtyRemaining.toFixed(2),
            countedQty: +b.qtyRemaining.toFixed(2),
            varianceQty: 0,
            unit: item.unit,
            unitCost: b.unitCost,
            varianceValue: 0,
            reason: '',
            notes: '',
          });
        }
        continue;
      }
    }
    // Item-level line (also the fallback for a batch-level count on an item
    // whose on-hand stock isn't represented by any open batch yet).
    lines.push({
      itemId: item.id,
      itemName: item.name,
      category: item.category,
      batchId: null,
      batchNo: null,
      expectedQty: +item.currentStock.toFixed(2),
      countedQty: +item.currentStock.toFixed(2),
      varianceQty: 0,
      unit: item.unit,
      unitCost: item.unitCost,
      varianceValue: 0,
      reason: '',
      notes: '',
    });
  }
  return lines;
}

function nextCountNumber(): string {
  const d = today().replace(/-/g, '');
  const seq = state.stockCounts.length + 1;
  return `SC-${d}-${String(seq).padStart(3, '0')}`;
}

export interface CreateStockCountInput {
  locationId: string;
  scope: StockCountScope;
  categories?: string[];
  itemIds?: number[];
  batchLevel?: boolean;
  assignedTo?: string;
  createdBy?: string;
  notes?: string;
}

/** Create a Draft count capturing expected quantities as a frozen snapshot. */
export function createStockCount(input: CreateStockCountInput): StockCount {
  const items = stockCountTargetItems(input);
  const batchLevel = !!input.batchLevel;
  const count: StockCount = {
    id: nextId(state.stockCounts),
    countNumber: nextCountNumber(),
    locationId: input.locationId || ALL_LOCATIONS,
    scope: input.scope,
    batchLevel,
    status: 'Draft',
    createdBy: input.createdBy ?? actorName(),
    assignedTo: input.assignedTo ?? (input.createdBy ?? actorName()),
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null,
    approvedBy: null,
    approvedAt: null,
    notes: input.notes ?? '',
    lines: buildStockCountLines(items, batchLevel),
  };
  state.stockCounts = [count, ...state.stockCounts];
  emit();
  return count;
}

/** True while a count can still be edited (before it is finalized). */
function isEditableCount(status: StockCountStatus): boolean {
  return status === 'Draft' || status === 'In Progress';
}

/** Save physical counts / per-line reason+notes. Auto-advances Draft → In Progress. */
export function saveStockCountLines(
  id: number,
  lines: { itemId: number; batchId: number | null; countedQty: number; reason?: string; notes?: string }[],
) {
  const count = state.stockCounts.find((c) => c.id === id);
  if (!count || !isEditableCount(count.status)) return; // locked after finalize
  const patch = new Map(lines.map((l) => [`${l.itemId}:${l.batchId ?? 'x'}`, l]));
  const nextLines = count.lines.map((line) => {
    const p = patch.get(`${line.itemId}:${line.batchId ?? 'x'}`);
    if (!p) return line;
    const countedQty = +Number(p.countedQty ?? line.countedQty).toFixed(2);
    const merged = { ...line, countedQty, reason: p.reason ?? line.reason, notes: p.notes ?? line.notes };
    return { ...merged, varianceQty: lineVarianceQty(merged), varianceValue: lineVarianceValue(merged) };
  });
  const now = new Date().toISOString();
  state.stockCounts = state.stockCounts.map((c) =>
    c.id === id
      ? { ...c, lines: nextLines, status: c.status === 'Draft' ? 'In Progress' : c.status, startedAt: c.startedAt ?? now }
      : c,
  );
  emit();
}

/** Update count-level metadata (assignee / notes) while still editable. */
export function updateStockCountMeta(id: number, patch: { assignedTo?: string; notes?: string }) {
  const count = state.stockCounts.find((c) => c.id === id);
  if (!count || !isEditableCount(count.status)) return;
  state.stockCounts = state.stockCounts.map((c) =>
    c.id === id
      ? { ...c, assignedTo: patch.assignedTo ?? c.assignedTo, notes: patch.notes ?? c.notes }
      : c,
  );
  emit();
}

/** Submit a count for manager review (freezes variances, no stock change yet). */
export function submitStockCount(id: number) {
  const count = state.stockCounts.find((c) => c.id === id);
  if (!count || !isEditableCount(count.status)) return;
  const now = new Date().toISOString();
  const lines = count.lines.map((l) => ({ ...l, varianceQty: lineVarianceQty(l), varianceValue: lineVarianceValue(l) }));
  state.stockCounts = state.stockCounts.map((c) =>
    c.id === id ? { ...c, lines, status: 'Submitted', completedAt: now, startedAt: c.startedAt ?? now } : c,
  );
  emit();
}

/**
 * Approve a submitted count. This is the ONLY step that changes stock: each
 * non-zero line is booked as a STOCK_COUNT_VARIANCE through the batch ledger
 * (surplus → a new count lot at avg cost; shortage → FIFO draw; batch-level →
 * that specific lot) and the audit ledger. Idempotent: guarded by status AND by
 * a per-line `sourceKey`, so a duplicate approval can never double-apply.
 */
export function approveStockCount(id: number, approver = 'Manager') {
  const count = state.stockCounts.find((c) => c.id === id);
  if (!count) return;
  if (count.status === 'Approved') return; // already applied — no-op
  if (count.status !== 'Submitted') return; // only submitted counts can be approved

  count.lines.forEach((line, idx) => {
    const variance = lineVarianceQty(line);
    if (variance === 0) return;
    const item = state.items.find((i) => i.id === line.itemId);
    if (!item) return;
    const prevStock = item.currentStock;
    ensureOpeningBatch(line.itemId);
    let txnBatchId: number | null = null;

    if (line.batchId != null && line.batchId > 0 && state.batches.some((b) => b.id === line.batchId)) {
      // BATCH-LEVEL: correct that exact lot's remaining quantity.
      txnBatchId = line.batchId;
      state.batches = state.batches.map((b) =>
        b.id === line.batchId ? { ...b, qtyRemaining: Math.max(0, +(b.qtyRemaining + variance).toFixed(2)) } : b,
      );
    } else if (variance > 0) {
      // SURPLUS: book a new count lot at the item's current average cost.
      const seq = state.batches.filter((b) => b.itemId === line.itemId).length + 1;
      txnBatchId = nextId(state.batches);
      state.batches = [
        ...state.batches,
        {
          id: txnBatchId,
          itemId: line.itemId,
          batchNo: `${item.sku}-CNT${seq}`,
          receivedDate: today(),
          expiryDate: null,
          qtyReceived: variance,
          qtyRemaining: variance,
          unitCost: item.unitCost,
        },
      ];
    } else {
      // SHORTAGE: draw the missing quantity down the oldest batches FIFO.
      const { consumed } = previewWastageDraw(line.itemId, -variance);
      const drawn = new Map(consumed.map((c) => [c.batchId, c.qty]));
      state.batches = state.batches.map((b) =>
        drawn.has(b.id) ? { ...b, qtyRemaining: +(b.qtyRemaining - (drawn.get(b.id) ?? 0)).toFixed(2) } : b,
      );
      if (consumed.length === 1 && consumed[0].batchId > 0) txnBatchId = consumed[0].batchId;
    }

    syncItemFromBatches(line.itemId, 'Manual Adjust', variance, `Stock count ${count.countNumber}`, approver);
    const newStock = state.items.find((i) => i.id === line.itemId)?.currentStock ?? prevStock;
    recordInventoryTransaction({
      itemId: line.itemId,
      batchId: txnBatchId && txnBatchId > 0 ? txnBatchId : null,
      type: 'STOCK_COUNT_VARIANCE',
      quantity: variance,
      unitCost: line.unitCost,
      totalCost: +Math.abs(variance * line.unitCost).toFixed(2),
      previousBalance: prevStock,
      newBalance: newStock,
      referenceType: 'Adjustment',
      referenceId: count.countNumber,
      reason: line.reason || `Stock count variance (${count.countNumber})`,
      userId: approver,
      notes: line.notes,
      sourceKey: `stockcount:${count.id}:line:${idx}`,
    });
  });

  const now = new Date().toISOString();
  const lines = count.lines.map((l) => ({ ...l, varianceQty: lineVarianceQty(l), varianceValue: lineVarianceValue(l) }));
  state.stockCounts = state.stockCounts.map((c) =>
    c.id === id
      ? { ...c, lines, status: 'Approved', approvedBy: approver, approvedAt: now, completedAt: c.completedAt ?? now }
      : c,
  );
  emit();
}

/** Reject a submitted count — recorded, no stock change. */
export function rejectStockCount(id: number, approver = 'Manager', reason = '') {
  const count = state.stockCounts.find((c) => c.id === id);
  if (!count || count.status !== 'Submitted') return;
  const now = new Date().toISOString();
  state.stockCounts = state.stockCounts.map((c) =>
    c.id === id
      ? {
          ...c,
          status: 'Rejected',
          approvedBy: approver,
          approvedAt: now,
          notes: reason ? `${c.notes ? c.notes + ' — ' : ''}Rejected: ${reason}` : c.notes,
        }
      : c,
  );
  emit();
}

/** Cancel a count that has not yet been approved. No stock change. */
export function cancelStockCount(id: number) {
  const count = state.stockCounts.find((c) => c.id === id);
  if (!count || count.status === 'Approved' || count.status === 'Cancelled') return;
  state.stockCounts = state.stockCounts.map((c) => (c.id === id ? { ...c, status: 'Cancelled' } : c));
  logActivity('Stock count cancelled', `Count #${count.id} · was ${count.status}`, {
    module: 'inventory',
    severity: 'warning',
  });
  emit();
}

export interface StockCountStats {
  lineCount: number;
  countedLines: number;
  totalVarianceValue: number; // net signed
  shortageValue: number; // positive magnitude of negative variances
  surplusValue: number; // positive magnitude of positive variances
  shortageQty: number;
  surplusQty: number;
  significantCount: number;
  topVariances: StockCountLine[]; // by abs variance value, desc
}

/** Aggregate variance report for a single count. */
export function computeStockCountStats(count: StockCount, settings: StockCountSettings): StockCountStats {
  let totalVarianceValue = 0;
  let shortageValue = 0;
  let surplusValue = 0;
  let shortageQty = 0;
  let surplusQty = 0;
  let significantCount = 0;
  let countedLines = 0;
  for (const l of count.lines) {
    const vq = lineVarianceQty(l);
    const vv = lineVarianceValue(l);
    if (l.countedQty !== l.expectedQty) countedLines += 1;
    totalVarianceValue += vv;
    if (vq < 0) {
      shortageQty += -vq;
      shortageValue += -vv;
    } else if (vq > 0) {
      surplusQty += vq;
      surplusValue += vv;
    }
    if (isSignificantVariance(l, settings)) significantCount += 1;
  }
  const topVariances = count.lines
    .filter((l) => lineVarianceQty(l) !== 0)
    .sort((a, b) => Math.abs(lineVarianceValue(b)) - Math.abs(lineVarianceValue(a)))
    .slice(0, 5);
  return {
    lineCount: count.lines.length,
    countedLines,
    totalVarianceValue: +totalVarianceValue.toFixed(2),
    shortageValue: +shortageValue.toFixed(2),
    surplusValue: +surplusValue.toFixed(2),
    shortageQty: +shortageQty.toFixed(2),
    surplusQty: +surplusQty.toFixed(2),
    significantCount,
    topVariances,
  };
}

/** Update the significance thresholds. */
export function updateStockCountSettings(patch: Partial<StockCountSettings>) {
  state.stockCountSettings = { ...state.stockCountSettings, ...patch };
  emit();
}

/* ---------------------------- Multi-Location ------------------------------ */
//
// Multi-location inventory. Each item keeps ONE home `location` (its existing
// string field) that holds all of its on-hand stock — so a single-location
// restaurant is already the default location and existing stock is never
// touched. Per-location quantity is DERIVED, never a second source of truth:
// an item's stock starts fully allocated to its home location and is then
// shifted by COMPLETED transfers only. Because every transfer moves the same
// quantity OUT of its source and INTO its destination, the sum across all
// locations always equals the item's batch-backed `currentStock` — there is no
// double counting, and sales / wastage / counts keep working on the item total
// exactly as before. Transfers post TRANSFER_OUT + TRANSFER_IN to the same
// audit ledger every other movement uses, and never mutate item totals or
// batch quantities (so batch identity is preserved through a move).

export type LocationType =
  | 'STORE'
  | 'KITCHEN'
  | 'FREEZER'
  | 'FRIDGE'
  | 'BAR'
  | 'PREP'
  | 'COUNTER'
  | 'OTHER';

export const LOCATION_TYPES: LocationType[] = [
  'STORE',
  'KITCHEN',
  'FREEZER',
  'FRIDGE',
  'BAR',
  'PREP',
  'COUNTER',
  'OTHER',
];

export interface InventoryLocation {
  id: string;
  name: string;
  code: string;
  type: LocationType;
  active: boolean;
  description: string;
}

/** Stable slug id for a location, derived from its name (the item join key). */
export function slugLocation(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Best-guess location type from a free-text location name. */
function inferLocationType(name: string): LocationType {
  const n = name.toLowerCase();
  if (n.includes('freezer')) return 'FREEZER';
  if (n.includes('fridge') || n.includes('chiller') || n.includes('cold')) return 'FRIDGE';
  if (n.includes('bar')) return 'BAR';
  if (n.includes('prep')) return 'PREP';
  if (n.includes('counter') || n.includes('front')) return 'COUNTER';
  if (n.includes('kitchen')) return 'KITCHEN';
  if (n.includes('store') || n.includes('storage') || n.includes('dry')) return 'STORE';
  return 'OTHER';
}

/** Short code from a location name (initials of words, padded from letters). */
function locationCode(name: string): string {
  const words = name.replace(/[^a-zA-Z0-9 ]/g, ' ').trim().split(/\s+/);
  const initials = words.map((w) => w[0]).join('').toUpperCase();
  return (initials.length >= 2 ? initials : name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()).slice(0, 4);
}

/**
 * Seed structured location records from the distinct locations already in use
 * by the seeded items (via the shared LOCATIONS list). This backs the existing
 * free-text locations with real records WITHOUT moving a single unit of stock.
 */
function seedLocations(): InventoryLocation[] {
  return LOCATIONS.map((name) => ({
    id: slugLocation(name),
    name,
    code: locationCode(name),
    type: inferLocationType(name),
    active: true,
    description: '',
  }));
}

/** The home location id where an item's stock lives before any transfer. */
export function itemHomeLocationId(item: InventoryItem): string {
  return slugLocation(item.location || (LOCATIONS[0] ?? 'default'));
}

/**
 * Per-location on-hand for a single item: full stock at its home location,
 * shifted by COMPLETED transfers (source −qty, destination +qty). The values
 * sum to the item's `currentStock`, so this never introduces a second truth.
 */
export function computeItemLocationStock(
  item: InventoryItem,
  transfers: StockTransfer[],
): Record<string, number> {
  const home = itemHomeLocationId(item);
  const map: Record<string, number> = { [home]: +item.currentStock.toFixed(2) };
  for (const t of transfers) {
    if (t.status !== 'Completed') continue;
    for (const l of t.lines) {
      if (l.itemId !== item.id) continue;
      map[t.sourceLocationId] = +(((map[t.sourceLocationId] ?? 0) - l.qty)).toFixed(2);
      map[t.destinationLocationId] = +(((map[t.destinationLocationId] ?? 0) + l.qty)).toFixed(2);
    }
  }
  return map;
}

/** On-hand quantity of an item at one location (floored at 0 for display). */
export function itemStockAtLocation(
  item: InventoryItem,
  locationId: string,
  transfers: StockTransfer[],
): number {
  return Math.max(0, computeItemLocationStock(item, transfers)[locationId] ?? 0);
}

/** In-flight (not yet completed) transfer quantity in/out of a location. */
export function locationTransferFlow(
  locationId: string,
  transfers: StockTransfer[],
): { incoming: number; outgoing: number } {
  const inFlight: TransferStatus[] = ['Pending', 'Approved', 'In Transit'];
  let incoming = 0;
  let outgoing = 0;
  for (const t of transfers) {
    if (!inFlight.includes(t.status)) continue;
    const qty = t.lines.reduce((s, l) => s + l.qty, 0);
    if (t.sourceLocationId === locationId) outgoing += qty;
    if (t.destinationLocationId === locationId) incoming += qty;
  }
  return { incoming: +incoming.toFixed(2), outgoing: +outgoing.toFixed(2) };
}

/** The four headline metrics the Stock Levels location filter shows. */
export interface LocationStockSummary {
  totalStock: number;
  locationStock: number;
  incoming: number;
  outgoing: number;
}

export function computeLocationStockSummary(
  items: InventoryItem[],
  transfers: StockTransfer[],
  locationId: string,
): LocationStockSummary {
  const totalStock = +items.reduce((s, i) => s + i.currentStock, 0).toFixed(2);
  const locationStock = +items
    .reduce((s, i) => s + itemStockAtLocation(i, locationId, transfers), 0)
    .toFixed(2);
  const { incoming, outgoing } = locationTransferFlow(locationId, transfers);
  return { totalStock, locationStock, incoming, outgoing };
}

/* ------------------------------ Location CRUD ----------------------------- */

/** Create or update a location. New locations are keyed by their slug id. */
export function saveLocation(
  input: Omit<InventoryLocation, 'id'> & { id?: string },
): InventoryLocation {
  const name = input.name.trim();
  const record: InventoryLocation = {
    id: input.id ?? slugLocation(name),
    name,
    code: (input.code || locationCode(name)).trim().toUpperCase(),
    type: input.type,
    active: input.active,
    description: input.description.trim(),
  };
  const exists = state.locations.some((l) => l.id === record.id);
  state.locations = exists
    ? state.locations.map((l) => (l.id === record.id ? { ...l, ...record } : l))
    : [...state.locations, record];
  emit();
  return record;
}

/** Activate / deactivate a location (inactive ones are hidden from new transfers). */
export function setLocationActive(id: string, active: boolean) {
  state.locations = state.locations.map((l) => (l.id === id ? { ...l, active } : l));
  emit();
}

/* ------------------------------ Stock Transfer ---------------------------- */

export type TransferStatus =
  | 'Draft'
  | 'Pending'
  | 'Approved'
  | 'In Transit'
  | 'Completed'
  | 'Cancelled';

export interface TransferLine {
  itemId: number;
  itemName: string;
  /** Set for a batch-specific transfer; null moves item-level stock. */
  batchId: number | null;
  batchNo: string | null;
  qty: number;
  unit: string;
  unitCost: number;
}

export interface StockTransfer {
  id: number;
  transferNumber: string;
  sourceLocationId: string;
  destinationLocationId: string;
  status: TransferStatus;
  reason: string;
  requestedBy: string;
  approvedBy: string | null;
  createdAt: string;
  approvedAt: string | null;
  dispatchedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  notes: string;
  lines: TransferLine[];
}

function nextTransferNumber(): string {
  const d = today().replace(/-/g, '');
  const seq = state.transfers.length + 1;
  return `TR-${d}-${String(seq).padStart(3, '0')}`;
}

export interface CreateTransferLineInput {
  itemId: number;
  qty: number;
  batchId?: number | null;
}

export interface CreateTransferInput {
  sourceLocationId: string;
  destinationLocationId: string;
  lines: CreateTransferLineInput[];
  reason?: string;
  requestedBy?: string;
  notes?: string;
}

/** Build a resolved transfer line from a lightweight input. */
function buildTransferLine(input: CreateTransferLineInput): TransferLine | null {
  const item = state.items.find((i) => i.id === input.itemId);
  if (!item) return null;
  const qty = +Number(input.qty || 0).toFixed(2);
  if (qty <= 0) return null;
  const batch =
    input.batchId != null ? state.batches.find((b) => b.id === input.batchId) ?? null : null;
  return {
    itemId: item.id,
    itemName: item.name,
    batchId: batch ? batch.id : null,
    batchNo: batch ? batch.batchNo : null,
    qty,
    unit: item.unit,
    unitCost: batch ? batch.unitCost : item.unitCost,
  };
}

/** Create a Draft transfer. Source and destination must differ. */
export function createStockTransfer(input: CreateTransferInput): StockTransfer | null {
  if (!input.sourceLocationId || !input.destinationLocationId) return null;
  if (input.sourceLocationId === input.destinationLocationId) return null;
  const lines = input.lines
    .map(buildTransferLine)
    .filter((l): l is TransferLine => l !== null);
  if (lines.length === 0) return null;
  const transfer: StockTransfer = {
    id: nextId(state.transfers),
    transferNumber: nextTransferNumber(),
    sourceLocationId: input.sourceLocationId,
    destinationLocationId: input.destinationLocationId,
    status: 'Draft',
    reason: input.reason ?? '',
    requestedBy: input.requestedBy ?? actorName(),
    approvedBy: null,
    createdAt: new Date().toISOString(),
    approvedAt: null,
    dispatchedAt: null,
    completedAt: null,
    cancelledAt: null,
    notes: input.notes ?? '',
    lines,
  };
  state.transfers = [transfer, ...state.transfers];
  emit();
  return transfer;
}

/** Edit a Draft transfer's lines / metadata (locked once submitted). */
export function updateStockTransfer(
  id: number,
  patch: Partial<Pick<CreateTransferInput, 'lines' | 'reason' | 'requestedBy' | 'notes' | 'sourceLocationId' | 'destinationLocationId'>>,
) {
  const t = state.transfers.find((x) => x.id === id);
  if (!t || t.status !== 'Draft') return;
  const lines = patch.lines
    ? patch.lines.map(buildTransferLine).filter((l): l is TransferLine => l !== null)
    : t.lines;
  state.transfers = state.transfers.map((x) =>
    x.id === id
      ? {
          ...x,
          sourceLocationId: patch.sourceLocationId ?? x.sourceLocationId,
          destinationLocationId: patch.destinationLocationId ?? x.destinationLocationId,
          reason: patch.reason ?? x.reason,
          requestedBy: patch.requestedBy ?? x.requestedBy,
          notes: patch.notes ?? x.notes,
          lines,
        }
      : x,
  );
  emit();
}

/** Draft → Pending (request submitted for approval). */
export function submitStockTransfer(id: number) {
  const t = state.transfers.find((x) => x.id === id);
  if (!t || t.status !== 'Draft') return;
  state.transfers = state.transfers.map((x) => (x.id === id ? { ...x, status: 'Pending' } : x));
  emit();
}

/** Pending → Approved (manager authorization). No stock change yet. */
export function approveStockTransfer(id: number, approver = 'Manager') {
  const t = state.transfers.find((x) => x.id === id);
  if (!t || t.status !== 'Pending') return;
  state.transfers = state.transfers.map((x) =>
    x.id === id ? { ...x, status: 'Approved', approvedBy: approver, approvedAt: new Date().toISOString() } : x,
  );
  emit();
}

/** Approved → In Transit (goods have left the source location). */
export function dispatchStockTransfer(id: number) {
  const t = state.transfers.find((x) => x.id === id);
  if (!t || t.status !== 'Approved') return;
  state.transfers = state.transfers.map((x) =>
    x.id === id ? { ...x, status: 'In Transit', dispatchedAt: new Date().toISOString() } : x,
  );
  emit();
}

/**
 * Complete a transfer: the ONLY step that posts to the ledger. Each line books
 * a TRANSFER_OUT (source) and TRANSFER_IN (destination). The item total never
 * changes (a move is net-zero), so previous/new balance are both the current
 * total — this is what stops any double counting. Per-line `sourceKey` makes
 * completion idempotent. Batch identity is preserved: batches are untouched,
 * and a batch-specific line carries its `batchId` onto both ledger rows.
 */
export function completeStockTransfer(id: number, user = actorName()): boolean {
  const t = state.transfers.find((x) => x.id === id);
  if (!t) return false;
  if (t.status === 'Completed') return false;
  if (t.status !== 'In Transit' && t.status !== 'Approved') return false;

  // Source availability gate — previously the one stock-out path that posted
  // without validating. The derived per-location projection only counts
  // COMPLETED transfers, so this transfer's own outflow is not yet subtracted
  // and the check is against real availability. In-flight transfers from the
  // same source validate sequentially: the first completion updates the
  // projection for the next. Overtyped lines are rejected, not clamped — same
  // policy as production/wastage, which block impossible draws.
  for (const line of t.lines) {
    const item = state.items.find((i) => i.id === line.itemId);
    if (!item) continue;
    const atSource = computeItemLocationStock(item, state.transfers)[t.sourceLocationId] ?? 0;
    if (line.qty > +atSource.toFixed(2) + 1e-9) return false;
  }

  const srcName = state.locations.find((l) => l.id === t.sourceLocationId)?.name ?? t.sourceLocationId;
  const dstName = state.locations.find((l) => l.id === t.destinationLocationId)?.name ?? t.destinationLocationId;

  t.lines.forEach((line, idx) => {
    const item = state.items.find((i) => i.id === line.itemId);
    if (!item) return;
    const balance = item.currentStock; // total is unchanged by a location move
    const value = +Math.abs(line.qty * line.unitCost).toFixed(2);
    recordInventoryTransaction({
      itemId: line.itemId,
      batchId: line.batchId,
      type: 'TRANSFER_OUT',
      quantity: -line.qty,
      unit: line.unit,
      unitCost: line.unitCost,
      totalCost: value,
      previousBalance: balance,
      newBalance: balance,
      locationId: srcName,
      referenceType: 'Transfer',
      referenceId: t.transferNumber,
      reason: t.reason || `Transfer to ${dstName}`,
      userId: user,
      notes: t.notes,
      sourceKey: `transfer:${t.id}:out:${idx}`,
    });
    recordInventoryTransaction({
      itemId: line.itemId,
      batchId: line.batchId,
      type: 'TRANSFER_IN',
      quantity: line.qty,
      unit: line.unit,
      unitCost: line.unitCost,
      totalCost: value,
      previousBalance: balance,
      newBalance: balance,
      locationId: dstName,
      referenceType: 'Transfer',
      referenceId: t.transferNumber,
      reason: t.reason || `Transfer from ${srcName}`,
      userId: user,
      notes: t.notes,
      sourceKey: `transfer:${t.id}:in:${idx}`,
    });
  });

  const now = new Date().toISOString();
  state.transfers = state.transfers.map((x) =>
    x.id === id ? { ...x, status: 'Completed', completedAt: now, dispatchedAt: x.dispatchedAt ?? now } : x,
  );
  emit();
  return true;
}

/** Cancel a transfer any time before it is Completed. No stock change. */
export function cancelStockTransfer(id: number) {
  const t = state.transfers.find((x) => x.id === id);
  if (!t || t.status === 'Completed' || t.status === 'Cancelled') return;
  state.transfers = state.transfers.map((x) =>
    x.id === id ? { ...x, status: 'Cancelled', cancelledAt: new Date().toISOString() } : x,
  );
  logActivity('Stock transfer cancelled', `Transfer #${t.id} · was ${t.status}`, {
    module: 'inventory',
    severity: 'warning',
  });
  emit();
}

/* ------------------------------- Production ------------------------------- */
//
// The Production / Prep module converts raw ingredients into prepared inventory
// (e.g. Raw Chicken -> Marinated Chicken; Flour + Oil -> Pizza Dough). A run:
//   1. picks a preparation recipe (raw input lines -> one prepared output item),
//   2. scales the recipe to the planned output quantity,
//   3. computes the FIFO ingredient requirement + input cost,
//   4. validates stock is sufficient (impossible runs are blocked, not silently
//      allowed to go negative),
//   5. consumes raw inventory FIFO (one PRODUCTION_OUT ledger row per lot),
//   6. creates a NEW output batch on the prepared item at the derived cost/unit
//      (one PRODUCTION_IN ledger row),
//   7. books yield% and cost-per-output-unit, fully traceable back to the exact
//      lots it consumed.

export interface ProductionRecipeLine {
  itemId: number;
  /** Quantity in recipe units (g/ml/pcs) for one full batch of `outputQty`. */
  qty: number;
}

export interface ProductionRecipe {
  id: number;
  name: string;
  /** The prepared stock item this recipe produces. */
  outputItemId: number;
  /** Standard/expected output per batch, in the output item's bulk unit. */
  outputQty: number;
  lines: ProductionRecipeLine[];
  active: boolean;
}

/** One consumed-ingredient line captured on a completed production batch. */
export interface ProductionLine {
  itemId: number;
  itemName: string;
  unit: ItemUnit;
  /** Bulk qty the run required (recipe qty scaled + unit-converted). */
  requiredQty: number;
  /** Bulk qty actually drawn from stock. */
  actualQty: number;
  /** Blended FIFO unit cost of the draw. */
  unitCost: number;
  /** FIFO cost of the draw. */
  totalCost: number;
  /** Per-lot FIFO breakdown consumed (batch traceability). */
  drawn: BatchConsumption[];
}

export type ProductionStatus = 'Completed' | 'Cancelled';

export interface ProductionBatch {
  id: number;
  batchNumber: string;
  recipeId: number | null;
  outputItemId: number;
  outputItemName: string;
  plannedQty: number;
  actualQty: number;
  unit: ItemUnit;
  /** actualQty / plannedQty × 100 (output realised vs planned). */
  yieldPct: number;
  locationId: string | null;
  createdBy: string;
  approvedBy: string;
  createdAt: string;
  completedAt: string | null;
  status: ProductionStatus;
  lines: ProductionLine[];
  /** Σ line.totalCost — total raw input cost. */
  inputCost: number;
  /** inputCost / actualQty. */
  costPerOutputUnit: number;
  /** The batch id created on the output item (source-production trace). */
  outputBatchId: number | null;
  expiryDate: string | null;
  notes: string;
}

function seedProductionRecipes(): ProductionRecipe[] {
  return [
    {
      id: 1,
      name: 'Marinated Chicken',
      outputItemId: 21,
      outputQty: 10, // 10 kg per standard batch
      active: true,
      // Item ids: 4 Chicken(kg), 16 Red Chili Powder(kg), 17 Turmeric(kg), 9 Cooking Oil(ltr)
      lines: [
        { itemId: 4, qty: 8000 }, // 8 kg chicken
        { itemId: 16, qty: 150 }, // 150 g chili powder
        { itemId: 17, qty: 100 }, // 100 g turmeric
        { itemId: 9, qty: 500 }, //  500 ml oil
      ],
    },
    {
      id: 2,
      name: 'Pizza Dough',
      outputItemId: 22,
      outputQty: 5, // 5 kg per standard batch
      active: true,
      // 8 Flour(kg), 9 Cooking Oil(ltr)
      lines: [
        { itemId: 8, qty: 4000 }, // 4 kg flour
        { itemId: 9, qty: 200 }, //  200 ml oil
      ],
    },
    {
      id: 3,
      name: 'Prepared Curry Sauce',
      outputItemId: 23,
      outputQty: 8, // 8 ltr per standard batch
      active: true,
      // 1 Tomatoes(kg), 2 Onions(kg), 9 Oil(ltr), 16 Chili(kg), 17 Turmeric(kg)
      lines: [
        { itemId: 1, qty: 4000 },
        { itemId: 2, qty: 2000 },
        { itemId: 9, qty: 700 },
        { itemId: 16, qty: 120 },
        { itemId: 17, qty: 80 },
      ],
    },
  ];
}

export interface ProductionPreviewLine {
  itemId: number;
  itemName: string;
  unit: ItemUnit;
  /** Bulk qty required to make `plannedQty` of the output. */
  requiredQty: number;
  /** Bulk qty currently on hand across the item's open batches. */
  available: number;
  /** How much of `requiredQty` cannot be met from stock (0 when covered). */
  shortBy: number;
  /** Blended FIFO unit cost of the draw. */
  unitCost: number;
  /** FIFO cost of the draw. */
  totalCost: number;
  /** Per-lot FIFO breakdown that would be consumed. */
  drawn: BatchConsumption[];
}

export interface ProductionPreview {
  recipeId: number | null;
  outputItemId: number;
  outputItemName: string;
  unit: ItemUnit;
  plannedQty: number;
  lines: ProductionPreviewLine[];
  inputCost: number;
  /** inputCost / plannedQty (projected cost per output unit). */
  costPerOutputUnit: number;
  hasShortage: boolean;
  shortages: { itemId: number; itemName: string; unit: ItemUnit; shortBy: number }[];
  /** True when the run can be committed (qty > 0, has lines, no shortage). */
  valid: boolean;
}

/**
 * Pure projection of what producing `plannedQty` of a recipe's output would
 * require and cost, drawn FIFO from the passed-in batches. Read-only: never
 * mutates state, so the create screen can preview live as the quantity changes.
 */
export function computeProductionPreview(
  recipe: ProductionRecipe,
  plannedQty: number,
  items: InventoryItem[],
  batches: ItemBatch[],
): ProductionPreview {
  const outputItem = items.find((i) => i.id === recipe.outputItemId);
  const qty = +Number(plannedQty || 0).toFixed(3);
  const scale = recipe.outputQty > 0 && qty > 0 ? qty / recipe.outputQty : 0;
  const lines: ProductionPreviewLine[] = recipe.lines.map((rl) => {
    const item = items.find((i) => i.id === rl.itemId);
    const unit = item?.unit ?? 'pcs';
    const bulkReq = +((rl.qty * scale) / recipeUnitDivisor(unit)).toFixed(4);
    const draw = fifoDrawCost(batches, rl.itemId, bulkReq, item?.unitCost ?? 0);
    const available = +batches
      .filter((b) => b.itemId === rl.itemId && b.qtyRemaining > 0)
      .reduce((s, b) => s + b.qtyRemaining, 0)
      .toFixed(3);
    return {
      itemId: rl.itemId,
      itemName: item?.name ?? `Item #${rl.itemId}`,
      unit,
      requiredQty: bulkReq,
      available,
      shortBy: draw.shortBy,
      unitCost: draw.unitCost,
      totalCost: draw.cost,
      drawn: draw.drawn,
    };
  });
  const inputCost = +lines.reduce((s, l) => s + l.totalCost, 0).toFixed(2);
  const shortages = lines
    .filter((l) => l.shortBy > 0)
    .map((l) => ({ itemId: l.itemId, itemName: l.itemName, unit: l.unit, shortBy: l.shortBy }));
  return {
    recipeId: recipe.id,
    outputItemId: recipe.outputItemId,
    outputItemName: outputItem?.name ?? '',
    unit: outputItem?.unit ?? 'pcs',
    plannedQty: qty,
    lines,
    inputCost,
    costPerOutputUnit: qty > 0 ? +(inputCost / qty).toFixed(2) : 0,
    hasShortage: shortages.length > 0,
    shortages,
    valid: qty > 0 && recipe.lines.length > 0 && shortages.length === 0,
  };
}

export interface CreateProductionInput {
  recipeId: number;
  plannedQty: number;
  /** Actual output produced; defaults to plannedQty. Drives yield% + cost/unit. */
  actualQty?: number;
  locationId?: string | null;
  expiryDate?: string | null;
  createdBy?: string;
  approvedBy?: string;
  notes?: string;
}

export interface CreateProductionResult {
  ok: boolean;
  batch?: ProductionBatch;
  preview: ProductionPreview | null;
  error?: string;
}

/**
 * Commit a production run: consume the raw inputs FIFO and create the prepared
 * output batch, all through the shared batch/ledger source of truth. Blocks any
 * run that would require more stock than is on hand (returns ok:false with the
 * shortage preview) so production can never create impossible quantities.
 */
export function createProductionBatch(
  input: CreateProductionInput,
  user = actorName(),
): CreateProductionResult {
  const recipe = state.productionRecipes.find((r) => r.id === input.recipeId);
  if (!recipe) return { ok: false, preview: null, error: 'Preparation recipe not found' };

  const plannedQty = +Number(input.plannedQty || 0).toFixed(3);
  if (plannedQty <= 0) {
    return { ok: false, preview: null, error: 'Enter a production quantity greater than zero' };
  }

  // Materialize any un-batched on-hand for the inputs so the drawdown hits real
  // lots (and can be traced lot-for-lot), never a synthetic preview-only lot.
  for (const rl of recipe.lines) ensureOpeningBatch(rl.itemId);

  const preview = computeProductionPreview(recipe, plannedQty, state.items, state.batches);
  if (preview.hasShortage) {
    return { ok: false, preview, error: 'Not enough raw stock to produce this quantity' };
  }

  const outputItem = state.items.find((i) => i.id === recipe.outputItemId);
  if (!outputItem) return { ok: false, preview, error: 'Output item not found' };

  const seq = state.productionBatches.length + 1;
  const year = new Date().getFullYear();
  const batchId = nextId(state.productionBatches);
  const batchNumber = `PRD-${year}-${String(seq).padStart(4, '0')}`;
  const nowIso = new Date().toISOString();
  const actualQty = +Number(input.actualQty ?? plannedQty).toFixed(3);

  // 1) CONSUME raw inventory FIFO — mutate batches, log a Production movement and
  //    one PRODUCTION_OUT ledger row per lot drawn.
  const consumedLines: ProductionLine[] = [];
  for (const pl of preview.lines) {
    const prevStock = state.items.find((i) => i.id === pl.itemId)?.currentStock ?? 0;
    const drawn = new Map(pl.drawn.map((c) => [c.batchId, c.qty]));
    state.batches = state.batches.map((b) =>
      drawn.has(b.id)
        ? { ...b, qtyRemaining: +(b.qtyRemaining - (drawn.get(b.id) ?? 0)).toFixed(3) }
        : b,
    );
    const actualDrawn = +pl.drawn.reduce((s, c) => s + c.qty, 0).toFixed(3);
    if (actualDrawn > 0) {
      adjustStockSilently(pl.itemId, -actualDrawn, 'Production', `${batchNumber} production input`, user);
    }
    let running = prevStock;
    pl.drawn.forEach((c) => {
      if (c.qty <= 0) return;
      const prev = running;
      running = +(running - c.qty).toFixed(3);
      recordInventoryTransaction({
        itemId: pl.itemId,
        batchId: c.batchId > 0 ? c.batchId : null,
        type: 'PRODUCTION_OUT',
        quantity: -c.qty,
        unit: pl.unit,
        unitCost: c.unitCost,
        totalCost: +(c.qty * c.unitCost).toFixed(2),
        previousBalance: prev,
        newBalance: running,
        referenceType: 'Production',
        referenceId: batchNumber,
        reason: `Consumed for ${recipe.name}`,
        userId: user,
        sourceKey: `production:${batchId}:out:${pl.itemId}:${c.batchId}`,
      });
    });
    consumedLines.push({
      itemId: pl.itemId,
      itemName: pl.itemName,
      unit: pl.unit,
      requiredQty: pl.requiredQty,
      actualQty: actualDrawn,
      unitCost: pl.unitCost,
      totalCost: pl.totalCost,
      drawn: pl.drawn,
    });
  }

  const inputCost = +consumedLines.reduce((s, l) => s + l.totalCost, 0).toFixed(2);
  const costPerOutputUnit = actualQty > 0 ? +(inputCost / actualQty).toFixed(2) : 0;

  // 2) CREATE the output batch on the prepared item (its cost = input cost per
  //    output unit) and log one PRODUCTION_IN ledger row.
  let outputBatchId: number | null = null;
  if (actualQty > 0) {
    ensureOpeningBatch(recipe.outputItemId);
    const prevOut = state.items.find((i) => i.id === recipe.outputItemId)?.currentStock ?? 0;
    const outSeq = state.batches.filter((b) => b.itemId === recipe.outputItemId).length + 1;
    outputBatchId = nextId(state.batches);
    state.batches = [
      ...state.batches,
      {
        id: outputBatchId,
        itemId: recipe.outputItemId,
        batchNo: `${outputItem.sku}-P${outSeq}`,
        receivedDate: today(),
        expiryDate: input.expiryDate ?? null,
        qtyReceived: actualQty,
        qtyRemaining: actualQty,
        unitCost: costPerOutputUnit,
      },
    ];
    syncItemFromBatches(recipe.outputItemId, 'Production', actualQty, `${batchNumber} produced`, user);
    const newOut = state.items.find((i) => i.id === recipe.outputItemId)?.currentStock ?? prevOut;
    recordInventoryTransaction({
      itemId: recipe.outputItemId,
      batchId: outputBatchId,
      type: 'PRODUCTION_IN',
      quantity: actualQty,
      unit: outputItem.unit,
      unitCost: costPerOutputUnit,
      totalCost: inputCost,
      previousBalance: prevOut,
      newBalance: newOut,
      referenceType: 'Production',
      referenceId: batchNumber,
      reason: `Produced via ${recipe.name}`,
      userId: user,
      sourceKey: `production:${batchId}:in`,
    });
  }

  const yieldPct = plannedQty > 0 ? +((actualQty / plannedQty) * 100).toFixed(1) : 0;

  const batch: ProductionBatch = {
    id: batchId,
    batchNumber,
    recipeId: recipe.id,
    outputItemId: recipe.outputItemId,
    outputItemName: outputItem.name,
    plannedQty,
    actualQty,
    unit: outputItem.unit,
    yieldPct,
    locationId: input.locationId ?? itemHomeLocationId(outputItem),
    createdBy: user,
    approvedBy: input.approvedBy ?? '',
    createdAt: nowIso,
    completedAt: nowIso,
    status: 'Completed',
    lines: consumedLines,
    inputCost,
    costPerOutputUnit,
    outputBatchId,
    expiryDate: input.expiryDate ?? null,
    notes: input.notes ?? '',
  };
  state.productionBatches = [batch, ...state.productionBatches];
  emit();
  return { ok: true, batch, preview };
}

/* --------------------------------- Hooks ---------------------------------- */

function useStore<T>(selector: (s: InventoryState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(state),
    () => selector(state),
  );
}

export const useInventoryItems = () => useStore((s) => s.items);
/** Whole-state snapshot: re-renders on every inventory write. For consumers that
 *  derive from more than one collection (the till's sale guard reads recipes AND
 *  stock) and so cannot list a dependency per collection. */
export const useInventoryState = () => useStore((s) => s);
export const useSuppliers = () => useStore((s) => s.suppliers);
export const usePurchaseOrders = () => useStore((s) => s.purchaseOrders);
export const useReceipts = () => useStore((s) => s.receipts);
export const useDeliveryAttempts = () => useStore((s) => s.deliveryAttempts);
export const useExpenses = () => useStore((s) => s.expenses);
/** Managed expense picklist; the Finance ▸ Categories tab is the only writer. */
export const useExpenseCategories = () => useStore((s) => s.expenseCategories);
/** Petty float movements — money in (opening, top-up) and out (payout). */
export const usePettyMovements = () => useStore((s) => s.pettyMovements);
/** Declared bank credits for card/online volume (Finance ▸ Settlement). */
export const useSettlements = () => useStore((s) => s.settlements);
export const useWastage = () => useStore((s) => s.wastage);
export const useBatches = () => useStore((s) => s.batches);
export const useMovements = () => useStore((s) => s.movements);
export const useTransactions = () => useStore((s) => s.transactions);
export const useRecipes = () => useStore((s) => s.recipes);
export const useSupplierPayments = () => useStore((s) => s.payments);
export const useStockCounts = () => useStore((s) => s.stockCounts);
export const useStockCountSettings = () => useStore((s) => s.stockCountSettings);
export const useInventoryLocations = () => useStore((s) => s.locations);
export const useStockTransfers = () => useStore((s) => s.transfers);
export const useProductionRecipes = () => useStore((s) => s.productionRecipes);
export const useProductionBatches = () => useStore((s) => s.productionBatches);
export const useRestockRequests = () => useStore((s) => s.restockRequests);

/** Count of OPEN restock requests (anything not yet fully received or cancelled). */
export const useRestockRequestCount = () =>
  useStore(
    (s) => s.restockRequests.filter((r) => r.status !== 'Received' && r.status !== 'Cancelled').length,
  );

/**
 * Reactive full-chain lineage around an anchor. Recomputes whenever any record
 * along the chain changes, so the Lineage drawer always reflects live state.
 * Pass `null` to resolve nothing (e.g. while the drawer is closed).
 */
export function useResolvedLineage(anchor: LineageAnchor | null): ResolvedLineage | null {
  const restockRequests = useRestockRequests();
  const purchaseOrders = usePurchaseOrders();
  const receipts = useReceipts();
  const batches = useBatches();
  const items = useInventoryItems();
  const transactions = useTransactions();
  return useMemo(
    () =>
      anchor
        ? resolveLineage({ restockRequests, purchaseOrders, receipts, batches, items, transactions }, anchor)
        : null,
    [anchor, restockRequests, purchaseOrders, receipts, batches, items, transactions],
  );
}

/** Count of items that need attention (Low Stock or Out of Stock). */
export const useLowStockCount = () =>
  useStore((s) => s.items.filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock').length);

/* ---------------------------- Supplier balance ---------------------------- */

export interface SupplierBalance {
  /** Outstanding accrued from received goods (the stored base on the supplier). */
  fromReceiving: number;
  /** Total billed via supplier-linked expenses (all linked, regardless of status). */
  billedExpenses: number;
  /** Unpaid portion of linked expenses (status !== 'Paid'). */
  outstandingExpenses: number;
  /** Total paid to the supplier via recorded payments. */
  paid: number;
  /** Gross payable before payments = receiving + unpaid linked expenses. */
  billed: number;
  /** Effective outstanding = receiving + unpaid linked expenses ��� payments (floored at 0). */
  outstanding: number;
}

/**
 * Pure derivation of a supplier's balance: base receiving payable plus any
 * unpaid linked expenses, minus recorded payments. Derived (never mutated) so
 * linking / editing an expense or recording a payment keeps every view in sync
 * with zero drift.
 */
export function computeSupplierBalance(
  suppliers: Supplier[],
  expenses: Expense[],
  payments: SupplierPayment[],
  supplierId: number,
): SupplierBalance {
  const fromReceiving = suppliers.find((s) => s.id === supplierId)?.outstanding ?? 0;
  const linked = expenses.filter((e) => e.supplierId === supplierId);
  const billedExpenses = +linked.reduce((sum, e) => sum + e.amount, 0).toFixed(2);
  const outstandingExpenses = +linked
    .filter((e) => e.status !== 'Paid')
    .reduce((sum, e) => sum + e.amount, 0)
    .toFixed(2);
  const paid = +payments
    .filter((p) => p.supplierId === supplierId)
    .reduce((sum, p) => sum + p.amount, 0)
    .toFixed(2);
  const billed = +(fromReceiving + outstandingExpenses).toFixed(2);
  return {
    fromReceiving,
    billedExpenses,
    outstandingExpenses,
    paid,
    billed,
    outstanding: +Math.max(0, billed - paid).toFixed(2),
  };
}

/** Reactive supplier balance: receiving payable + unpaid linked expenses − payments. */
export function useSupplierBalance(supplierId: number): SupplierBalance {
  const suppliers = useSuppliers();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  return useMemo(
    () => computeSupplierBalance(suppliers, expenses, payments, supplierId),
    [suppliers, expenses, payments, supplierId],
  );
}

/* ----------------------- Per-receipt (GRN) settlement --------------------- */

export interface ReceiptSettlement {
  receiptId: number;
  /** Canonical accepted-value bill for this GRN (= receiptPayable). */
  billed: number;
  /** Amount of this GRN considered paid after deterministic allocation. */
  paid: number;
  /** Remaining balance = max(0, billed − paid). */
  balance: number;
}

/**
 * Deterministic allocation of a supplier's payments across their GRNs, so every
 * screen agrees on how much of each receipt is paid. This is the single source
 * of truth for per-receipt Paid / Balance — it replaces the two divergent
 * ad-hoc computations that previously lived in the Receiving drawer (gross
 * qty × cost) and the Payments ledger (PO-date FIFO of the supplier's *total*
 * paid), which made a freshly received GRN show up as randomly full / half /
 * part paid.
 *
 *   • billed  = receiptPayable(r) — accepted units × cost, damaged-aware. Never
 *               gross, so it always matches what receiveGoods accrued onto the
 *               supplier's outstanding balance.
 *   • paid    = payments EARMARKED to this receipt first (oldest GRN first when
 *               a payment is linked to several), then any unlinked money and any
 *               earmarked overflow applied oldest-GRN-first (FIFO).
 *   • balance = max(0, billed − paid).
 *
 * Σ paid across a supplier's receipts = min(Σ billed, Σ payments), so it
 * reconciles with computeSupplierBalance and a brand-new GRN is only ever shown
 * as paid when the supplier genuinely has payment credit to spare.
 */
export function computeReceiptSettlements(
  receipts: ReceivingLog[],
  payments: SupplierPayment[],
  supplierId: number,
): Map<number, ReceiptSettlement> {
  // Oldest GRN first (stable tie-break on id) so FIFO allocation is deterministic.
  const mine = receipts
    .filter((r) => r.supplierId === supplierId)
    .slice()
    .sort((a, b) =>
      a.dateReceived !== b.dateReceived ? (a.dateReceived < b.dateReceived ? -1 : 1) : a.id - b.id,
    );
  const supplierPayments = payments.filter((p) => p.supplierId === supplierId);

  const billed = new Map<number, number>();
  const paid = new Map<number, number>();
  for (const r of mine) {
    billed.set(r.id, receiptPayable(r));
    paid.set(r.id, 0);
  }

  const room = (id: number) => +((billed.get(id) ?? 0) - (paid.get(id) ?? 0)).toFixed(2);
  const applyTo = (id: number, amount: number): number => {
    const take = Math.min(room(id), amount);
    if (take <= 0) return 0;
    paid.set(id, +((paid.get(id) ?? 0) + take).toFixed(2));
    return take;
  };

  // Only payments EXPLICITLY earmarked to a GRN settle that GRN. A general /
  // unlinked supplier payment (e.g. a prepayment or "part payment against
  // outstanding") is NOT auto-applied to any receipt: doing so used to dump the
  // floating credit onto the supplier's OLDEST open GRN, so a freshly received
  // FIRST batch came out silently paid / half-paid while later batches stayed
  // open. Every receipt now starts unpaid and is only ever marked paid once the
  // user records a payment against it in Receipt Details. (Unlinked money still
  // reduces the supplier's overall balance via computeSupplierBalance.)
  for (const p of supplierPayments) {
    let remaining = p.amount;
    const linked = p.linkedReceiptIds ?? [];
    if (linked.length === 0) continue;
    for (const r of mine) {
      if (remaining <= 0) break;
      if (linked.includes(r.id)) remaining = +(remaining - applyTo(r.id, remaining)).toFixed(2);
    }
  }

  const out = new Map<number, ReceiptSettlement>();
  for (const r of mine) {
    const b = billed.get(r.id) ?? 0;
    const pd = paid.get(r.id) ?? 0;
    out.set(r.id, { receiptId: r.id, billed: b, paid: pd, balance: +Math.max(0, b - pd).toFixed(2) });
  }
  return out;
}

/** Reactive per-receipt settlement map for one supplier. */
export function useReceiptSettlements(supplierId: number): Map<number, ReceiptSettlement> {
  const receipts = useReceipts();
  const payments = useSupplierPayments();
  return useMemo(
    () => computeReceiptSettlements(receipts, payments, supplierId),
    [receipts, payments, supplierId],
  );
}

/** Reactive supplier ledger (chronological AP statement) for one supplier. */
export function useSupplierLedger(supplierId: number): LedgerEntry[] {
  const suppliers = useSuppliers();
  const receipts = useReceipts();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  return useMemo(
    () => buildSupplierLedger(suppliers, receipts, expenses, payments, supplierId),
    [suppliers, receipts, expenses, payments, supplierId],
  );
}

/** Reactive credit/payment alerts across all suppliers. */
export function useSupplierAlerts(): SupplierAlert[] {
  const suppliers = useSuppliers();
  const receipts = useReceipts();
  const expenses = useExpenses();
  const payments = useSupplierPayments();
  return useMemo(
    () => computeSupplierAlerts(suppliers, receipts, expenses, payments),
    [suppliers, receipts, expenses, payments],
  );
}

/* ============================================================================
 * Rules 15–19 — batch editing, PO amendments, cancellation/closure, returns,
 * and duplicate/concurrency protection.
 *
 * Every action below recalculates from the persisted batch ledger on the server
 * side (never trusting a browser-supplied total, rule 19), bumps an optimistic
 * `version` so a stale / double-clicked writer is rejected instead of clobbering
 * (rule 19), and records a typed, reasoned inventory transaction for the audit
 * trail. None of them delete history.
 * ========================================================================== */

/** Rule 19 — bump an optimistic-locking version. */
function nextVersion(v?: number): number {
  return (v ?? 0) + 1;
}

/** Result shape shared by the guarded mutations below. */
export interface MutationResult {
  ok: boolean;
  reason?: string;
  /** Set when a mutation was blocked only because approval is required (rule 16). */
  requiresApproval?: boolean;
}

/* ------------------------------- Rule 15 --------------------------------- */

export interface EditBatchMetaInput {
  batchId: number;
  /** `undefined` leaves the field unchanged; `null` clears an expiry. */
  expiryDate?: string | null;
  supplierLotNumber?: string;
  location?: string;
  reason: string;
  user?: string;
  /** Rule 19 — reject the edit if the batch changed since it was read. */
  expectedVersion?: number;
}

/**
 * Rule 15 — edit a batch's METADATA (expiry, supplier lot number, storage
 * location) with a full audit trail. Quantity is deliberately NOT editable here:
 * a quantity change must go through `adjustBatchQuantity` (a typed adjustment) or
 * `returnToSupplier`. Each changed field appends a `BatchEdit` record.
 */
export function editBatchMetadata(input: EditBatchMetaInput): MutationResult {
  const batch = state.batches.find((b) => b.id === input.batchId);
  if (!batch) return { ok: false, reason: 'Batch not found' };
  if (!input.reason?.trim()) return { ok: false, reason: 'A reason is required' };
  if (input.expectedVersion != null && (batch.version ?? 0) !== input.expectedVersion) {
    return { ok: false, reason: 'This batch was changed elsewhere — reload and try again.' };
  }
  const at = new Date().toISOString();
  const by = input.user ?? actorName();
  const edits: BatchEdit[] = [];
  const patch: Partial<ItemBatch> = {};
  const track = (
    field: BatchEdit['field'],
    from: string | null,
    to: string | null,
  ) => {
    if (String(from ?? '') === String(to ?? '')) return;
    edits.push({ id: nextId([...state.batchEdits, ...edits]), batchId: batch.id, at, by, field, from, to, reason: input.reason.trim() });
  };
  if (input.expiryDate !== undefined) {
    track('expiryDate', batch.expiryDate ?? null, input.expiryDate ?? null);
    patch.expiryDate = input.expiryDate;
  }
  if (input.supplierLotNumber !== undefined) {
    track('supplierLotNumber', batch.supplierLotNumber ?? null, input.supplierLotNumber || null);
    patch.supplierLotNumber = input.supplierLotNumber;
  }
  if (input.location !== undefined) {
    track('location', batch.location ?? null, input.location || null);
    patch.location = input.location;
  }
  if (edits.length === 0) return { ok: true };
  state.batches = state.batches.map((b) =>
    b.id === batch.id ? { ...b, ...patch, version: nextVersion(b.version) } : b,
  );
  state.batchEdits = [...edits.reverse(), ...state.batchEdits];
  emit();
  return { ok: true };
}

export interface AdjustBatchInput {
  batchId: number;
  type: BatchAdjustmentType;
  /** Signed change to on-hand qty for this lot (negative removes, positive adds). */
  qtyChange: number;
  reason: string;
  user?: string;
  expectedVersion?: number;
}

/** Map a typed batch adjustment to its ledger transaction type (rule 15). */
function txnTypeForAdjustment(type: BatchAdjustmentType, qtyChange: number): InventoryTxnType {
  switch (type) {
    case 'GRN Correction':
      return 'MANUAL_CORRECTION';
    case 'Return to Supplier':
      return 'RETURN_TO_SUPPLIER';
    case 'Damage Adjustment':
      return qtyChange >= 0 ? 'STOCK_ADJUSTMENT_IN' : 'STOCK_ADJUSTMENT_OUT';
    case 'Stock-count Adjustment':
      return 'STOCK_COUNT_VARIANCE';
    case 'Transfer':
      return qtyChange >= 0 ? 'TRANSFER_IN' : 'TRANSFER_OUT';
    case 'Consumption Reversal':
      return 'STOCK_ADJUSTMENT_IN';
  }
}

/**
 * Rule 15 — change a batch's QUANTITY, but ONLY through one of the sanctioned
 * typed adjustments, each with a reason and a mapped transaction type. A raw
 * direct edit is impossible: callers pick a `BatchAdjustmentType`, the change is
 * recalculated against the persisted lot on hand, and it is logged to the ledger.
 * Returns are routed to `returnToSupplier` so their GRN/credit trail is captured.
 */
export function adjustBatchQuantity(input: AdjustBatchInput): MutationResult {
  const batch = state.batches.find((b) => b.id === input.batchId);
  if (!batch) return { ok: false, reason: 'Batch not found' };
  if (!input.reason?.trim()) return { ok: false, reason: 'A reason is required' };
  if (input.type === 'Return to Supplier') {
    return { ok: false, reason: 'Use Return to Supplier so the GRN and credit are recorded.' };
  }
  const qtyChange = +Number(input.qtyChange || 0).toFixed(3);
  if (qtyChange === 0) return { ok: false, reason: 'Quantity change cannot be zero' };
  if (input.expectedVersion != null && (batch.version ?? 0) !== input.expectedVersion) {
    return { ok: false, reason: 'This batch was changed elsewhere — reload and try again.' };
  }
  const newRemaining = +(batch.qtyRemaining + qtyChange).toFixed(3);
  if (newRemaining < 0) {
    return { ok: false, reason: `Cannot reduce below zero — only ${batch.qtyRemaining} on hand in this lot.` };
  }
  if (input.type === 'Consumption Reversal') {
    if (qtyChange <= 0) return { ok: false, reason: 'A consumption reversal must add stock back.' };
    const consumed = +(batch.qtyReceived - batch.qtyRemaining).toFixed(3);
    if (qtyChange > consumed) {
      return { ok: false, reason: `Only ${consumed} was consumed from this lot — cannot reverse more.` };
    }
  }
  const item = state.items.find((i) => i.id === batch.itemId);
  const prev = item?.currentStock ?? 0;
  // A GRN correction restates what was actually received, so its received qty
  // moves with the change; every other type is a later movement on the lot.
  state.batches = state.batches.map((b) => {
    if (b.id !== batch.id) return b;
    return {
      ...b,
      qtyRemaining: newRemaining,
      qtyReceived:
        input.type === 'GRN Correction'
          ? +Math.max(newRemaining, b.qtyReceived + qtyChange).toFixed(3)
          : b.qtyReceived,
      version: nextVersion(b.version),
    };
  });
  syncItemFromBatches(batch.itemId, 'Manual Adjust', qtyChange, `${input.type}: ${input.reason.trim()}`, input.user ?? actorName());
  const newStock = state.items.find((i) => i.id === batch.itemId)?.currentStock ?? prev;
  recordInventoryTransaction({
    itemId: batch.itemId,
    batchId: batch.id,
    type: txnTypeForAdjustment(input.type, qtyChange),
    quantity: qtyChange,
    unitCost: batch.unitCost,
    previousBalance: prev,
    newBalance: newStock,
    referenceType: 'Adjustment',
    reason: `${input.type}: ${input.reason.trim()}`,
    userId: input.user ?? actorName(),
    chain: {
      restockRequestId: batch.restockRequestId ?? null,
      purchaseOrderId: batch.poId ?? null,
      receiptId: batch.sourceReceiptId ?? null,
      batchId: batch.id,
      itemId: batch.itemId,
    },
  });
  emit();
  return { ok: true };
}

/* ------------------------------- Rule 16 --------------------------------- */

export interface AmendPOLine {
  itemId: number;
  newQtyOrdered: number;
}

export interface AmendPOInput {
  poId: number;
  lines: AmendPOLine[];
  reason: string;
  by?: string;
  /** Supervisor sign-off — required to amend an approved / sent PO. */
  approvedBy?: string | null;
  expectedVersion?: number;
}

/**
 * Rule 16 — amend a PO's ordered quantities after receiving has begun.
 *   • ordered can never drop below what has already been received
 *     (newOrderedQuantity ≥ totalReceivedQuantity);
 *   • increasing ordered raises the pending quantity, decreasing it recalculates
 *     pending — pending is always derived (ordered − received − cancelled);
 *   • the full amendment (from/to per line) is retained as history;
 *   • amending anything past Draft (an approved / sent PO) requires approval.
 */
export function amendPurchaseOrder(input: AmendPOInput): MutationResult {
  const po = state.purchaseOrders.find((p) => p.id === input.poId);
  if (!po) return { ok: false, reason: 'PO not found' };
  if (po.status === 'Cancelled') return { ok: false, reason: 'Cannot amend a cancelled PO.' };
  const gc = guard('create_purchase_order');
  if (!gc.ok) return { ok: false, reason: gc.reason };
  if (!input.reason?.trim()) return { ok: false, reason: 'A reason is required' };
  if (input.expectedVersion != null && (po.version ?? 0) !== input.expectedVersion) {
    return { ok: false, reason: 'This PO was changed elsewhere — reload and try again.' };
  }
  for (const l of input.lines) {
    const line = po.items.find((i) => i.itemId === l.itemId);
    if (!line) return { ok: false, reason: 'A line is not on this PO' };
    const nq = +Number(l.newQtyOrdered).toFixed(2);
    if (nq < 0) return { ok: false, reason: 'Ordered quantity cannot be negative' };
    if (nq < line.qtyReceived) {
      return { ok: false, reason: `Ordered (${nq}) cannot be below already received (${line.qtyReceived}) for ${line.itemName}.` };
    }
  }
  const needsApproval = po.status !== 'Draft';
  if (needsApproval && !input.approvedBy) {
    return { ok: false, requiresApproval: true, reason: 'Amending a sent PO requires supervisor approval.' };
  }
  if (needsApproval) {
    const ga = guard('approve_purchase_order');
    if (!ga.ok) return { ok: false, reason: ga.reason };
  }
  const amendmentLines: POAmendment['lines'] = [];
  const items = po.items.map((it) => {
    const l = input.lines.find((x) => x.itemId === it.itemId);
    if (!l) return it;
    const to = +Number(l.newQtyOrdered).toFixed(2);
    if (to === it.qtyOrdered) return it;
    amendmentLines.push({ itemId: it.itemId, itemName: it.itemName, fromOrdered: it.qtyOrdered, toOrdered: to });
    return { ...it, qtyOrdered: to, total: +(to * it.unitCost).toFixed(2) };
  });
  if (amendmentLines.length === 0) return { ok: true };
  const amendment: POAmendment = {
    id: (po.amendments?.length ?? 0) + 1,
    at: today(),
    by: input.by ?? actorName(),
    approvedBy: input.approvedBy ?? null,
    reason: input.reason.trim(),
    lines: amendmentLines,
  };
  const anyReceived = items.some((it) => it.qtyReceived > 0);
  const allSettled = items.every((it) => +(it.qtyReceived + (it.qtyCancelled ?? 0)).toFixed(2) >= it.qtyOrdered);
  const overReceived = items.some((it) => it.qtyReceived > it.qtyOrdered);
  const status: POStatus = allSettled
    ? overReceived
      ? 'Over Received'
      : 'Received'
    : anyReceived
      ? 'Partially Received'
      : po.status === 'Draft'
        ? 'Draft'
        : 'Sent';
  state.purchaseOrders = state.purchaseOrders.map((p) =>
    p.id === po.id
      ? {
          ...p,
          items,
          totalCost: +items.reduce((s, i) => s + i.total, 0).toFixed(2),
          status,
          overReceived,
          amendments: [...(p.amendments ?? []), amendment],
          version: nextVersion(p.version),
        }
      : p,
  );
  amendmentLines.forEach((al) => {
    recordAuditEvent({
      action: 'PO_AMENDED',
      summary: `${po.poNumber} line "${al.itemName}" ordered qty amended ${al.fromOrdered} → ${al.toOrdered}`,
      field: 'qtyOrdered',
      oldValue: al.fromOrdered,
      newValue: al.toOrdered,
      reason: amendment.reason,
      source: { type: 'po', id: po.id, ref: po.poNumber },
      chain: { restockRequestId: po.restockRequestId ?? null, purchaseOrderId: po.id, itemId: al.itemId },
      user: amendment.by,
      at: amendment.at,
    });
  });
  syncRestockRequestsFromPOs();
  emit();
  return { ok: true };
}

/* ------------------------------- Rule 17 --------------------------------- */

/**
 * Rule 17 — the supplier can't deliver the remaining quantity of a PO line, so
 * close it: cancel the pending amount (ordered − received − alreadyCancelled),
 * record the reason, PRESERVE previously received batches (stock is untouched),
 * and mark the linked restock request "Closed with Shortfall" when demand
 * remains. Cancelling pending NEVER reverses stock already received.
 */
export function closePOLineShortfall(
  poId: number,
  itemId: number,
  reason: string,
  by = actorName(),
): MutationResult {
  const po = state.purchaseOrders.find((p) => p.id === poId);
  const line = po?.items.find((i) => i.itemId === itemId);
  if (!po || !line) return { ok: false, reason: 'PO line not found' };
  if (po.status === 'Cancelled') return { ok: false, reason: 'PO is cancelled' };
  if (!reason?.trim()) return { ok: false, reason: 'A reason is required' };
  const pending = +(line.qtyOrdered - line.qtyReceived - (line.qtyCancelled ?? 0)).toFixed(2);
  if (pending <= 0) return { ok: false, reason: 'Nothing pending to close on this line.' };
  const items = po.items.map((it) =>
    it.itemId === itemId
      ? { ...it, qtyCancelled: +((it.qtyCancelled ?? 0) + pending).toFixed(2), closureReason: reason.trim(), closedAt: today() }
      : it,
  );
  const settled = items.every((it) => +(it.qtyReceived + (it.qtyCancelled ?? 0)).toFixed(2) >= it.qtyOrdered);
  const anyReceived = items.some((it) => it.qtyReceived > 0);
  const overReceived = items.some((it) => it.qtyReceived > it.qtyOrdered);
  const status: POStatus = settled
    ? overReceived
      ? 'Over Received'
      : anyReceived
        ? 'Received'
        : 'Cancelled'
    : 'Partially Received';
  state.purchaseOrders = state.purchaseOrders.map((p) =>
    p.id === poId ? { ...p, items, status, version: nextVersion(p.version) } : p,
  );
  // The cancelled amount is no longer demand — drop/shrink the placeholder.
  syncPODemandPlaceholders(poId);
  // Mark the linked restock request Closed with Shortfall when demand remains.
  if (po.restockRequestId != null) {
    state.restockRequests = state.restockRequests.map((r) => {
      if (r.id !== po.restockRequestId) return r;
      const short = line.qtyReceived < r.qtyRequested;
      return short ? { ...r, status: 'Closed with Shortfall' } : r;
    });
  }
  emit();
  return { ok: true };
}

/**
 * Rule 17 — raise a NEW PO for a line's closed shortfall, linked back to the
 * ORIGINAL restock request for traceability. Idempotent against an existing live
 * shortfall reorder for the same line. Returns the new PO, or null.
 */
export function createShortfallPO(poId: number, itemId: number): PurchaseOrder | null {
  const po = state.purchaseOrders.find((p) => p.id === poId);
  const line = po?.items.find((i) => i.itemId === itemId);
  if (!po || !line) return null;
  const cancelled = line.qtyCancelled ?? 0;
  if (cancelled <= 0) return null;
  if (findShortfallReorder(state.purchaseOrders, po.poNumber, itemId)) return null;
  return createPurchaseOrder({
    supplierId: po.supplierId,
    items: [{ itemId: line.itemId, itemName: line.itemName, qtyOrdered: cancelled, unitCost: line.unitCost }],
    expectedDelivery: today(),
    notes: `Shortfall reorder of ${po.poNumber} (item #${itemId}): ${cancelled} closed short`,
    status: 'Sent',
    kind: 'restock',
    restockRequestId: po.restockRequestId ?? null,
  });
}

/* ------------------------------- Rule 18 --------------------------------- */

export interface ReturnToSupplierInput {
  /** Original GRN the returned stock came in on. */
  receiptId: number;
  lines: { itemId: number; batchId: number; qty: number; mode?: ReturnLineMode; paperQty?: number; condition?: 'Good' | 'Damaged' | 'Expired' }[];
  reason: string;
  resolution: ReturnResolution;
  createdBy?: string;
  notes?: string;
}

export interface ReturnResult extends MutationResult {
  ret?: SupplierReturn;
}

/**
 * Rule 18 — return received goods to the supplier (full or partial). Each line
 * references its original GRN + batch, reduces that batch's available quantity
 * via a negative RETURN_TO_SUPPLIER transaction, and credits the supplier
 * payable — WITHOUT deleting the original receipt. PO / restock reporting is
 * rolled back by the returned quantity. Returns above available batch stock are
 * blocked. Credit or replacement status is tracked; a replacement is received
 * later via `receiveReplacementForReturn`, creating a fresh GRN + batch.
 */
export function returnToSupplier(input: ReturnToSupplierInput): ReturnResult {
  const receipt = state.receipts.find((r) => r.id === input.receiptId);
  if (!receipt) return { ok: false, reason: 'Receipt not found' };
  const g = guard('return_to_supplier');
  if (!g.ok) return { ok: false, reason: g.reason };
  // Reason is optional — a return can be raised purely by picking a batch +
  // quantity. Fall back to a default so the trail still reads sensibly.
  const returnReason = input.reason?.trim() || 'Returned to supplier';
  const active = input.lines.filter((l) => +Number(l.qty || 0).toFixed(3) > 0);
  if (active.length === 0) return { ok: false, reason: 'Nothing to return' };
  for (const l of active) {
    const batch = state.batches.find((b) => b.id === l.batchId);
    if (!batch) return { ok: false, reason: 'A return line has no matching batch' };
    // Mode caps — what this line MAY draw depends on how it draws:
    //   unused    → free stock only (reserved/allocated stays promised)
    //   remaining → everything still physically on hand (holds release as it leaves)
    //   full      → the whole lot AS RECEIVED (the used portion is paper credit)
    // 'full' is capped at what has not ALREADY been returned for this batch, so
    // repeated full-batch returns can never credit the same units twice.
    const mode = l.mode ?? 'unused';
    const priorReturned = state.returns.reduce(
      (s, rt) => s + rt.lines.filter((rl) => rl.batchId === l.batchId).reduce((a, rl) => a + rl.qty, 0),
      0,
    );
    // Portion already consumed but never credited — the 'used'/'full' paper pool.
    // Measured against EVERY prior return on this batch, physical AND paper:
    // units already paper-credited by an earlier 'used' return must not be
    // creditable a second time.
    const usedNotCredited = +Math.max(0, batch.qtyReceived - priorReturned - batch.qtyRemaining).toFixed(3);
    const cap =
      mode === 'full'
        ? +(batch.qtyReceived - priorReturned).toFixed(3)
        : mode === 'used'
          ? usedNotCredited
          : mode === 'remaining'
            ? batch.qtyRemaining
            : batchReturnableQty(batch);
    if (+Number(l.qty).toFixed(3) > cap) {
      return {
        ok: false,
        reason:
          mode === 'full'
            ? `Cannot return ${l.qty} — batch ${batch.batchNo} was only received as ${batch.qtyReceived} (full-batch cap).`
            : mode === 'used'
              ? `Cannot return ${l.qty} — only ${cap} of batch ${batch.batchNo} has been used but not yet credited.`
              : mode === 'remaining'
                ? `Cannot return ${l.qty} — only ${cap} remains on hand in batch ${batch.batchNo}.`
                : `Cannot return ${l.qty} — only ${cap} returnable in batch ${batch.batchNo} (reserved/allocated stock cannot be returned).`,
      };
    }
  }
  const id = nextId(state.returns);
  const year = new Date().getFullYear();
  const returnNumber = `RET-${year}-${String(id).padStart(4, '0')}`;
  const by = input.createdBy ?? actorName();
  const retLines: SupplierReturnLine[] = [];
  let creditAmount = 0;

  active.forEach((l) => {
    const batch = state.batches.find((b) => b.id === l.batchId)!;
    const qty = +Number(l.qty).toFixed(3);
    const mode = l.mode ?? 'unused';
    // Paper portion = credited but NOT drawn from stock: the whole line for
    // 'used' mode, the already-consumed share for 'full' mode (defaults to
    // whatever of the lot is no longer on hand).
    const paperQty =
      mode === 'used'
        ? qty
        : mode === 'full'
          ? +Math.min(l.paperQty ?? Math.max(0, qty - batch.qtyRemaining), qty).toFixed(3)
          : 0;
    const physical = +Math.min(qty - paperQty, batch.qtyRemaining).toFixed(3);
    const item = state.items.find((i) => i.id === l.itemId);
    if (physical > 0) {
      const prev = item?.currentStock ?? 0;
      state.batches = state.batches.map((b) => {
        if (b.id !== batch.id) return b;
        const next = { ...b, qtyRemaining: +(b.qtyRemaining - physical).toFixed(3), version: nextVersion(b.version) };
        if (mode === 'remaining') {
          // Everything on hand leaves — reserved/allocated holds release with it.
          next.reserved = 0;
          next.allocated = 0;
        }
        return next;
      });
      syncItemFromBatches(l.itemId, 'Return', -physical, `${returnNumber} returned to supplier`, by);
      const newStock = state.items.find((i) => i.id === l.itemId)?.currentStock ?? prev;
      recordInventoryTransaction({
        itemId: l.itemId,
        batchId: batch.id,
        type: 'RETURN_TO_SUPPLIER',
        quantity: -physical,
        unitCost: batch.unitCost,
        previousBalance: prev,
        newBalance: newStock,
        referenceType: 'Return',
        referenceId: returnNumber,
        reason: mode === 'unused' ? returnReason : `${returnReason} (${mode})`,
        supplierId: receipt.supplierId,
        userId: by,
        sourceKey: `return:${returnNumber}:item:${l.itemId}:batch:${batch.id}`,
        chain: {
          restockRequestId: receipt.restockRequestId ?? null,
          purchaseOrderId: receipt.poId ?? null,
          receiptId: receipt.id,
          batchId: batch.id,
          itemId: l.itemId,
        },
      });
    }
    // Condition of the returned goods — drives the wastage/supplier sync
    // (Damaged / Expired lots are tagged as such, not silently treated as good).
    const condition: 'Good' | 'Damaged' | 'Expired' =
      l.condition ??
      (batch.damaged ? 'Damaged' : batch.expiryDate && batch.expiryDate < today() ? 'Expired' : 'Good');
    creditAmount += qty * batch.unitCost;
    retLines.push({ itemId: l.itemId, itemName: item?.name ?? `Item #${l.itemId}`, batchId: batch.id, qty, unitCost: batch.unitCost, mode, paperQty: paperQty > 0 ? paperQty : undefined, condition });
  });

  creditAmount = +creditAmount.toFixed(2);
  // Credit the full value of the returned batch back to the supplier account.
  // `outstanding` is allowed to go NEGATIVE on purpose: if the batch was already
  // paid there is nothing left to net off, so the credit becomes money the
  // supplier owes back (a refund / credit balance). This is what makes
  // "return the batch = money back" true even for a fully paid batch.
  // `totalSpend` is a lifetime figure and is never taken below zero.
  state.suppliers = state.suppliers.map((s) =>
    s.id === receipt.supplierId
      ? { ...s, outstanding: +(s.outstanding - creditAmount).toFixed(2), totalSpend: +Math.max(0, s.totalSpend - creditAmount).toFixed(2) }
      : s,
  );
  const ret: SupplierReturn = {
    id,
    returnNumber,
    receiptId: receipt.id,
    receiptNumber: receipt.receiptNumber,
    poId: receipt.poId,
    supplierId: receipt.supplierId,
    date: today(),
    createdBy: by,
    reason: returnReason,
    lines: retLines,
    resolution: input.resolution,
    status: input.resolution === 'Credit' ? 'Credit Pending' : 'Replacement Pending',
    creditAmount,
    replacementReceiptId: null,
    notes: input.notes ?? '',
  };
  state.returns = [ret, ...state.returns];

  // Roll the PO's received quantities back by what was returned (reporting only —
  // the receipt history is preserved). Then re-sync the restock request.
  if (receipt.poId != null) {
    state.purchaseOrders = state.purchaseOrders.map((po) => {
      if (po.id !== receipt.poId) return po;
      const items = po.items.map((it) => {
        // Paper-only 'used' credits never un-receive anything — the goods were
        // delivered and consumed on site; only physical send-backs roll the PO.
        // A return may be fanned across SEVERAL lots of the same item (multi-GRN
        // deliveries), so EVERY physical return line for the item counts — not
        // just the first one found.
        const physical = retLines
          .filter((x) => x.itemId === it.itemId && x.mode !== 'used')
          .reduce((s, x) => s + x.qty, 0);
        return physical > 0
          ? {
              ...it,
              qtyReceived: +Math.max(0, it.qtyReceived - physical).toFixed(2),
              qtyAccepted: +Math.max(0, (it.qtyAccepted ?? it.qtyReceived) - physical).toFixed(2),
              // qtyDelivered is the physical-delivery total and is never rolled back.
            }
          : it;
      });
      const anyReceived = items.some((it) => it.qtyReceived > 0);
      // Units returned for REPLACEMENT (physical modes) are still owed BACK by
      // the supplier against this PO — from THIS return and from any earlier
      // return whose replacement has not landed yet. While that debt is open
      // the line is NOT settled, even when qtyReceived already covers the
      // demand: the PO must stay receivable, otherwise the replacement GRN is
      // refused ("PO is received and cannot receive further goods") and the
      // returned quantity could never come back.
      const replacementOwed = new Map<number, number>();
      if (input.resolution === 'Replacement') {
        for (const x of retLines) {
          if (x.mode === 'used') continue;
          replacementOwed.set(x.itemId, (replacementOwed.get(x.itemId) ?? 0) + x.qty);
        }
      }
      for (const rt of state.returns) {
        if (rt.poId !== receipt.poId || rt.resolution !== 'Replacement' || rt.status !== 'Replacement Pending') continue;
        for (const x of rt.lines) {
          if (x.mode === 'used') continue;
          replacementOwed.set(x.itemId, (replacementOwed.get(x.itemId) ?? 0) + x.qty);
        }
      }
      const allSettled = items.every(
        (it) =>
          +(it.qtyReceived + (it.qtyCancelled ?? 0)).toFixed(2) >= it.qtyOrdered &&
          (replacementOwed.get(it.itemId) ?? 0) <= 0,
      );
      const overReceived = items.some((it) => it.qtyReceived > it.qtyOrdered);
      const status: POStatus = po.status === 'Cancelled' ? 'Cancelled' : allSettled ? (overReceived ? 'Over Received' : 'Received') : anyReceived ? 'Partially Received' : po.status === 'Draft' ? 'Draft' : 'Sent';
      return { ...po, items, status, version: nextVersion(po.version) };
    });
    // Re-sync demand placeholders (without mutating historical received batches)
    syncPODemandPlaceholders(receipt.poId);
    syncRestockRequestsFromPOs();
  }
  const returnedQty = +retLines.reduce((s, l) => s + l.qty, 0).toFixed(3);
  recordAuditEvent({
    action: 'RETURN_TO_SUPPLIER',
    summary: `${returnNumber} — ${returnedQty} unit(s) returned to supplier against ${receipt.receiptNumber} (${ret.resolution})`,
    field: 'qtyReturned',
    oldValue: 0,
    newValue: returnedQty,
    reason: ret.reason,
    source: { type: 'return', id: ret.id, ref: returnNumber },
    chain: {
      restockRequestId: receipt.restockRequestId ?? null,
      purchaseOrderId: receipt.poId ?? null,
      receiptId: receipt.id,
    },
    user: by,
  });
  emit();
  return { ok: true, ret };
}

/** Rule 18 — mark a credit-resolution return as credited by the supplier. */
export function markReturnCredited(returnId: number): MutationResult {
  const ret = state.returns.find((r) => r.id === returnId);
  if (!ret) return { ok: false, reason: 'Return not found' };
  if (ret.resolution !== 'Credit') return { ok: false, reason: 'This return is settled by replacement, not credit.' };
  if (ret.status === 'Credit Received') return { ok: true };
  state.returns = state.returns.map((r) => (r.id === returnId ? { ...r, status: 'Credit Received' } : r));
  emit();
  return { ok: true };
}

export interface ReplacementInput {
  returnId: number;
  receivedBy?: string;
  unitCost?: number;
  expiryDate?: string | null;
}

export interface ReplacementResult extends MutationResult {
  receiptNumber?: string;
}

/**
 * Rule 18 — receive the supplier's replacement delivery for a return. Creates a
 * NEW GRN + batch (via `receiveGoods`, so it flows through the same batch/ledger
 * path and restores the PO's received quantity), then marks the return Replaced.
 */
export function receiveReplacementForReturn(input: ReplacementInput): ReplacementResult {
  const ret = state.returns.find((r) => r.id === input.returnId);
  if (!ret) return { ok: false, reason: 'Return not found' };
  if (ret.resolution !== 'Replacement') return { ok: false, reason: 'This return is settled by credit, not replacement.' };
  if (ret.status === 'Replaced') return { ok: false, reason: 'Replacement already received.' };
  const res = receiveGoods({
    poId: ret.poId,
    supplierId: ret.supplierId,
    dateReceived: today(),
    receivedBy: input.receivedBy ?? actorName(),
    notes: `Replacement for return ${ret.returnNumber}`,
    items: ret.lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      qtyReceived: l.qty,
      unitCost: input.unitCost ?? l.unitCost,
      condition: 'Good' as const,
      expiryDate: input.expiryDate,
    })),
  });
  if (!res.ok || !res.receipt) {
    return { ok: false, reason: res.duplicate ? 'An identical replacement GRN already exists.' : 'Failed to create the replacement receipt.' };
  }
  state.returns = state.returns.map((r) =>
    r.id === input.returnId ? { ...r, status: 'Replaced', replacementReceiptId: res.receipt!.id } : r,
  );
  emit();
  return { ok: true, receiptNumber: res.receiptNumber ?? undefined };
}

/* --------------------------------- Hooks ---------------------------------- */

/** Rule 18 — reactive supplier-return log. */
export const useSupplierReturns = () => useStore((s) => s.returns);
/** Rule 15 — reactive batch-metadata edit audit trail. */
export const useBatchEdits = () => useStore((s) => s.batchEdits);

/* ------------------------- §25 test-harness surface ----------------------- */
//
// A tiny, non-reactive window onto the store used ONLY by the automated
// goods-receipt workflow tests (spec §25). `getInventoryState()` returns the
// live snapshot so an assertion can read any slice (POs, receipts, batches,
// items, ledger, audit) after an action, and `resetInventoryStore()` rebuilds
// the pristine seeded baseline so every test case runs in isolation. Neither
// touches production behaviour — the UI never calls these.

/** Read the current store snapshot (non-reactive) — for tests / debugging. */
export function getInventoryState(): InventoryState {
  return state;
}

/** Rebuild the fully-seeded baseline and notify subscribers. */
export function resetInventoryStore(): void {
  state = buildInitialState();
  state.items.forEach((i) => recalcItemBalance(i.id));
  emit();
}
