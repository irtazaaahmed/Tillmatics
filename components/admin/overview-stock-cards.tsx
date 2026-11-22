'use client';

import { Bell, Package, RefreshCw, type LucideIcon } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMoney } from '@/lib/pos-store';
import type { InventoryItem, InventoryTransaction } from '@/lib/inventory-store';
import { lowStockRows, movementDirection, movementLocation, recentMovements, topStockValue } from '@/lib/overview-stock-cards';

const STOCK_CELL = 'px-3 py-2 first:pl-4 last:pr-4';
const STOCK_HEAD_ROW = 'border-b border-gray-100 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400';
const STOCK_BODY_ROW = 'border-b border-gray-100 text-[12px] text-gray-700 last:border-0 dark:text-gray-300';

function StockCard({ icon: Icon, title, caption, children }: { icon: LucideIcon; title: string; caption: string; children: React.ReactNode }) {
  return (
    <Card className="gap-0 overflow-hidden pt-0 pb-0">
      <CardHeader className="flex flex-row items-center gap-2 px-4 py-2.5">
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-orange-500" />
        <CardTitle className="text-[13px] font-bold text-black dark:text-white">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-0 pb-0">{children}</CardContent>
      <p className="bg-[#fff3eb] px-4 py-2 text-[10px] text-gray-500 dark:bg-[#2b2119]">{caption}</p>
    </Card>
  );
}

function StockCardEmpty({ colSpan, text }: { colSpan: number; text: string }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-6 text-center text-[11px] text-gray-400">{text}</td>
    </tr>
  );
}

export function StockValueCard({ items }: { items: InventoryItem[] }) {
  const rows = topStockValue(items);
  return (
    <StockCard icon={Package} title="Top 5 Products by Stock Value" caption="Shows the top 5 products with the highest inventory value.">
      <table className="w-full">
        <thead>
          <tr className={STOCK_HEAD_ROW}>
            <th className={STOCK_CELL}>#</th>
            <th className={STOCK_CELL}>Product Name</th>
            <th className={STOCK_CELL}>Category</th>
            <th className={`${STOCK_CELL} text-right`}>Stock Qty</th>
            <th className={`${STOCK_CELL} text-right`}>Stock Value</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i, n) => (
            <tr key={i.id} className={STOCK_BODY_ROW}>
              <td className={STOCK_CELL}>{n + 1}</td>
              <td className={`${STOCK_CELL} font-medium text-black dark:text-white`}>{i.name}</td>
              <td className={STOCK_CELL}>{i.category}</td>
              <td className={`${STOCK_CELL} text-right tabular-nums`}>{i.currentStock}<span className="ml-1 text-gray-400">{i.unit}</span></td>
              <td className={`${STOCK_CELL} text-right font-semibold tabular-nums text-black dark:text-white`}>{formatMoney(i.totalValue)}</td>
            </tr>
          ))}
          {!rows.length && <StockCardEmpty colSpan={5} text="No stock items yet" />}
        </tbody>
      </table>
    </StockCard>
  );
}

export function StockMovementCard({ txns, locations }: { txns: InventoryTransaction[]; locations: { id: string; name: string }[] }) {
  const rows = recentMovements(txns);
  return (
    <StockCard icon={RefreshCw} title="Recent Stock Movement" caption="Tracks the latest inventory movements (in/out).">
      <table className="w-full">
        <thead>
          <tr className={STOCK_HEAD_ROW}>
            <th className={STOCK_CELL}>Date</th>
            <th className={STOCK_CELL}>Product</th>
            <th className={STOCK_CELL}>Type</th>
            <th className={STOCK_CELL}>Qty</th>
            <th className={STOCK_CELL}>Location</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const dir = movementDirection(t);
            return (
              <tr key={t.id} className={STOCK_BODY_ROW}>
                <td className={`${STOCK_CELL} whitespace-nowrap`}>{new Date(t.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                <td className={`${STOCK_CELL} font-medium text-black dark:text-white`}>{t.itemName}</td>
                <td className={STOCK_CELL}>
                  <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${dir === 'In' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>{dir}</span>
                </td>
                <td className={`${STOCK_CELL} tabular-nums`}>{Math.abs(t.quantity)}<span className="ml-1 text-gray-400">{t.unit}</span></td>
                <td className={STOCK_CELL}>{movementLocation(t, locations)}</td>
              </tr>
            );
          })}
          {!rows.length && <StockCardEmpty colSpan={5} text="No stock movements yet" />}
        </tbody>
      </table>
    </StockCard>
  );
}

export function LowStockCard({ items }: { items: InventoryItem[] }) {
  const rows = lowStockRows(items);
  return (
    <StockCard icon={Bell} title="Low Stock Alert" caption="Lists products that are below the reorder level.">
      <table className="w-full">
        <thead>
          <tr className={STOCK_HEAD_ROW}>
            <th className={STOCK_CELL}>Product Name</th>
            <th className={`${STOCK_CELL} text-center`}>Current Stock</th>
            <th className={`${STOCK_CELL} text-center`}>Reorder Level</th>
            <th className={`${STOCK_CELL} text-right`}>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.id} className={STOCK_BODY_ROW}>
              <td className={`${STOCK_CELL} font-medium text-black dark:text-white`}>{i.name}</td>
              <td className={`${STOCK_CELL} text-center tabular-nums`}>{i.currentStock}<span className="ml-1 text-gray-400">{i.unit}</span></td>
              <td className={`${STOCK_CELL} text-center tabular-nums`}>{i.reorderPoint}</td>
              <td className={`${STOCK_CELL} text-right`}>
                <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${i.status === 'Out of Stock' ? 'bg-red-500 text-white' : 'bg-amber-100 text-amber-600'}`}>{i.status}</span>
              </td>
            </tr>
          ))}
          {!rows.length && <StockCardEmpty colSpan={4} text="Nothing below its reorder level" />}
        </tbody>
      </table>
    </StockCard>
  );
}