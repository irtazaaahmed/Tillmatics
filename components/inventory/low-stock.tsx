'use client';

// Low Stock / Reorder view.
//
// Purely derived from the shared Inventory store via `useInventoryItems()` — it
// keeps NO copy of the data and NO seed arrays. It simply reads every item with
// status "Low Stock" or "Out of Stock" and computes suggested reorder
// quantities live, so it reacts instantly to sales, wastage, receiving and
// edits made anywhere else in the module. All writes go through store actions
// (`createPurchaseOrder`) which run `deriveItem` and notify subscribers, so no
// number ever drifts.

import { useMemo, useState } from 'react';
import { AlertTriangle, PackageX, Wallet, Truck, ShoppingCart, ClipboardCheck, ArrowRight } from 'lucide-react';
import {
  useInventoryItems,
  useSuppliers,
  createPurchaseOrder,
  createRestockRequest,
  type InventoryItem,
} from '@/lib/inventory-store';
import { CreatePOModal } from '@/components/inventory/procurement';
import {
  Badge,
  Button,
  Card,
  EmptyPanel,
  STATUS_BADGE,
  TabLink,
  goToInventoryTab,
  money,
  useToast,
  ActionCell,
  ActionIconBtn,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';

/** Suggested reorder quantity to bring an item back up to its par level. */
const suggestedQty = (item: InventoryItem) => Math.max(0, item.parLevel - item.currentStock);

/* Deliberate, fixed column widths so every column sizes predictably instead of
   stretching to fit content. Mirrors the table-fixed + colgroup technique used
   by Stock Levels / Procurement / Receiving so all inventory tables read alike.
   Columns: Item · Current · Reorder Point · Par Level · Preferred Supplier ·
   Suggested Reorder Qty · Actions */
const LOW_COL_WIDTHS = [240, 96, 128, 104, 200, 168, 216];
const LOW_TABLE_MIN_WIDTH = LOW_COL_WIDTHS.reduce((a, b) => a + b, 0);
function LowColGroup() {
  return (
    <colgroup>
      {LOW_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

export default function LowStock() {
  const items = useInventoryItems();
  const suppliers = useSuppliers();
  const toast = useToast();
  const [poItem, setPoItem] = useState<InventoryItem | null>(null);

  // Raise a Restock Request at the FRONT of the chain (not a PO directly), so a
  // low-stock reorder starts as demand that can then be approved and converted
  // to a PO. Idempotent per item — re-clicking won't raise a duplicate request.
  const raiseRequest = (item: InventoryItem) => {
    const req = createRestockRequest({
      itemId: item.id,
      qtyRequested: Math.max(1, suggestedQty(item)),
      reason: 'Low Stock',
      sourceKey: `lowstock:item:${item.id}`,
    });
    toast.push(`${req.requestNumber} raised for ${item.name}`, 'success');
  };

  // Every item that needs attention, worst-stocked first. Derived only.
  const lowItems = useMemo(
    () =>
      items
        .filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock')
        .sort((a, b) => a.currentStock - b.currentStock),
    [items],
  );

  const kpis = useMemo(() => {
    const outOfStock = lowItems.filter((i) => i.status === 'Out of Stock').length;
    const estReorderCost = lowItems.reduce((sum, i) => sum + suggestedQty(i) * i.unitCost, 0);
    const suppliersAffected = new Set(lowItems.map((i) => i.preferredSupplierId)).size;
    return { belowReorder: lowItems.length, outOfStock, estReorderCost, suppliersAffected };
  }, [lowItems]);

  const supplierName = (id: number) => suppliers.find((s) => s.id === id)?.name ?? '—';

  // "Reorder All": group low items by preferred supplier and raise one draft PO
  // per supplier, passing item ids + suggested qty straight into Procurement.
  const reorderAll = () => {
    const bySupplier = new Map<number, InventoryItem[]>();
    lowItems.forEach((item) => {
      if (suggestedQty(item) <= 0) return;
      const list = bySupplier.get(item.preferredSupplierId) ?? [];
      list.push(item);
      bySupplier.set(item.preferredSupplierId, list);
    });
    if (bySupplier.size === 0) return;

    bySupplier.forEach((groupItems, supplierId) => {
      createPurchaseOrder({
        supplierId,
        status: 'Draft',
        expectedDelivery: 'TBD',
        notes: 'Auto-generated from Low Stock reorder',
        items: groupItems.map((i) => ({
          itemId: i.id,
          itemName: i.name,
          qtyOrdered: suggestedQty(i),
          unitCost: i.unitCost,
        })),
      });
    });

    toast.push(
      `${bySupplier.size} draft PO${bySupplier.size > 1 ? 's' : ''} created across ${bySupplier.size} supplier${bySupplier.size > 1 ? 's' : ''}`,
    );
  };

  if (lowItems.length === 0) {
    return (
      <div className="flex flex-col gap-5">
        <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Items Below Reorder" value="0" delta="" positive hint="At or under reorder point" icon={AlertTriangle} />
          <StatCard label="Out of Stock" value="0" delta="" positive hint="Zero on hand" icon={PackageX} />
          <StatCard label="Est. Reorder Cost" value={money(0)} delta="" positive hint="To restock to par" icon={Wallet} />
          <StatCard label="Suppliers Affected" value="0" delta="" positive hint="Distinct preferred suppliers" icon={Truck} />
        </div>
        <Card className="overflow-hidden">
          <div className="inv-no-scrollbar overflow-x-auto">
            <table data-erp-table="true" className="w-full table-fixed border-collapse text-sm" style={{ minWidth: LOW_TABLE_MIN_WIDTH }}>
              <LowColGroup />
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[13px] text-white/90 shadow-sm">
                  {['Item', 'Current', 'Reorder Point', 'Par Level', 'Preferred Supplier', 'Suggested Reorder Qty', 'Actions'].map((h) => (
                    <th key={h} className={`text-[11px] whitespace-nowrap px-3 py-3 font-normal ${h === 'Actions' ? 'text-right' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td colSpan={7} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="All items well stocked" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 px-4 pb-6 pt-4">
            <TabLink onClick={() => goToInventoryTab('stock')}>
              View Stock Levels
              <ArrowRight className="h-3.5 w-3.5" />
            </TabLink>
            <TabLink onClick={() => goToInventoryTab('procurement')}>
              Procurement
              <ArrowRight className="h-3.5 w-3.5" />
            </TabLink>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      {/* KPIs */}
      <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Items Below Reorder" value={String(kpis.belowReorder)} delta="" positive hint="At or under reorder point" icon={AlertTriangle} />
        <StatCard label="Out of Stock" value={String(kpis.outOfStock)} delta="" positive hint="Zero on hand" icon={PackageX} />
        <StatCard label="Est. Reorder Cost" value={money(kpis.estReorderCost)} delta="" positive hint="To restock to par" icon={Wallet} />
        <StatCard label="Suppliers Affected" value={String(kpis.suppliersAffected)} delta="" positive hint="Distinct preferred suppliers" icon={Truck} />
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <span className="text-[13px] font-semibold text-gray-500">
          {lowItems.length} item{lowItems.length > 1 ? 's' : ''} need reordering
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <TabLink onClick={() => goToInventoryTab('restock')}>
            Restock Requests
            <ArrowRight className="h-3.5 w-3.5" />
          </TabLink>
          <Button onClick={reorderAll}>
            <ShoppingCart className="h-3.5 w-3.5" />
            Reorder All
          </Button>
        </div>
      </div>
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        <div className="inv-no-scrollbar overflow-x-auto">
          <table data-erp-table="true" className="w-full table-fixed border-collapse text-sm" style={{ minWidth: LOW_TABLE_MIN_WIDTH }}>
            <LowColGroup />
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[13px] text-white/90 shadow-sm">
                {['Item', 'Current', 'Reorder Point', 'Par Level', 'Preferred Supplier', 'Suggested Reorder Qty', 'Actions'].map((h) => (
                  <th key={h} className={`text-[11px] whitespace-nowrap px-3 py-3 font-normal ${h === 'Actions' ? 'text-right' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lowItems.map((item) => {
                const qty = suggestedQty(item);
                return (
                  <tr key={item.id} className="group border-b border-gray-100 last:border-0 hover:bg-gray-50/60">
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-normal text-gray-900" title={item.name}>{item.name}</span>
                        <Badge className={`shrink-0 ${STATUS_BADGE[item.status]}`}>{item.status}</Badge>
                      </div>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 tabular-nums text-gray-900">{item.currentStock} <span className="font-normal text-gray-400">{item.unit}</span></td>
                    <td className="text-[13px] font-normal px-3 py-2.5 tabular-nums text-gray-500">{item.reorderPoint}</td>
                    <td className="text-[13px] font-normal px-3 py-2.5 tabular-nums text-gray-500">{item.parLevel}</td>
                    <td className="text-[13px] font-normal truncate px-3 py-2.5 text-gray-600" title={supplierName(item.preferredSupplierId)}>{supplierName(item.preferredSupplierId)}</td>
                    <td className="text-[13px] font-normal px-3 py-2.5 tabular-nums text-gray-900">{qty} <span className="font-normal text-gray-400">{item.unit}</span></td>
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <ActionCell alwaysVisible>
                        <ActionIconBtn label="Raise a restock request" onClick={() => raiseRequest(item)}>
                          <ClipboardCheck />
                          Request
                        </ActionIconBtn>
                        <ActionIconBtn label="Create purchase order" tone="primary" onClick={() => setPoItem(item)}>
                          <ShoppingCart />
                          Create PO
                        </ActionIconBtn>
                      </ActionCell>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {poItem && (
        <CreatePOModal
          prefill={{ item: poItem, qty: Math.max(1, suggestedQty(poItem)) }}
          onClose={() => setPoItem(null)}
        />
      )}
    </div>
  );
}
