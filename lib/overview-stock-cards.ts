import type { InventoryItem, InventoryTransaction } from '@/lib/inventory-store';

export const STOCK_CARD_ROWS = 5;

export function topStockValue(items: InventoryItem[], limit = STOCK_CARD_ROWS): InventoryItem[] {
  return [...items]
    .sort((a, b) => b.totalValue - a.totalValue || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export function recentMovements(txns: InventoryTransaction[], limit = STOCK_CARD_ROWS): InventoryTransaction[] {
  return [...txns]
    .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0) || b.id - a.id)
    .slice(0, limit);
}

export function lowStockRows(items: InventoryItem[], limit = STOCK_CARD_ROWS): InventoryItem[] {
  const rank = (i: InventoryItem) => (i.status === 'Out of Stock' ? 0 : 1);
  const depth = (i: InventoryItem) => (i.reorderPoint > 0 ? i.currentStock / i.reorderPoint : 0);
  return items
    .filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock')
    .sort((a, b) => rank(a) - rank(b) || depth(a) - depth(b) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export function movementDirection(t: InventoryTransaction): 'In' | 'Out' | 'Neutral' {
  if (t.quantity < 0) return 'Out';
  if (t.quantity > 0) return 'In';
  return 'Neutral';
}

/** Seed rows carry the location NAME in `locationId`; live writes carry the slug id. */
export function movementLocation(t: InventoryTransaction, locations: { id: string; name: string }[]): string {
  if (!t.locationId) return '—';
  return locations.find((l) => l.id === t.locationId || l.name === t.locationId)?.name ?? t.locationId;
}