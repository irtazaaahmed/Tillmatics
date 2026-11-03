import React, { memo, useMemo } from 'react';
import { OrderItem } from '@/types/cashier';
import { getCurrency } from '@/lib/pos-store';

interface OrderEntryProps {
  items: OrderItem[];
  subtotal: number;
  discountAmount: number;
  total: number;
  onRemoveItem: (itemId: string) => void;
  onUpdateQuantity: (itemId: string, quantity: number) => void;
  onAddDiscount?: () => void;
}

export const OrderEntry = memo(({
  items,
  subtotal,
  discountAmount,
  total,
  onRemoveItem,
  onUpdateQuantity,
  onAddDiscount,
}: OrderEntryProps) => {
  const isEmpty = items.length === 0;

  if (isEmpty) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-gray-400 py-8">
        <p>No items added</p>
        <p className="text-sm">Select items to start creating an order</p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="space-y-2 p-4">
        {items.map(item => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-3 p-3 bg-gray-50 rounded border border-gray-200 hover:bg-gray-100 transition-colors"
          >
            <div className="flex-1 min-w-0">
              <p className="font-medium text-sm truncate">{item.name}</p>
              <p className="text-xs text-gray-600">{getCurrency().symbol} {item.price.toFixed(2)}</p>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => onUpdateQuantity(item.id, item.quantity - 1)}
                className="px-2 py-1 rounded bg-gray-200 hover:bg-gray-300 text-sm transition-colors"
              >
                −
              </button>
              <span className="w-8 text-center font-semibold text-sm">{item.quantity}</span>
              <button
                onClick={() => onUpdateQuantity(item.id, item.quantity + 1)}
                className="px-2 py-1 rounded bg-gray-200 hover:bg-gray-300 text-sm transition-colors"
              >
                +
              </button>
            </div>

            <p className="font-semibold text-sm min-w-20 text-right">
              {getCurrency().symbol} {(item.price * item.quantity).toFixed(2)}
            </p>

            <button
              onClick={() => onRemoveItem(item.id)}
              className="px-2 py-1 text-red-600 hover:bg-red-50 rounded transition-colors"
              aria-label="Remove item"
            >
              ×
            </button>
          </div>
        ))}
      </div>

      {/* Summary */}
      <div className="border-t border-gray-200 p-4 space-y-2 bg-gray-50">
        <div className="flex justify-between text-sm">
          <span className="text-gray-600">Subtotal</span>
          <span className="font-semibold">{getCurrency().symbol} {subtotal.toFixed(2)}</span>
        </div>

        {discountAmount > 0 && (
          <div className="flex justify-between text-sm text-green-600">
            <span>Discount</span>
            <span className="font-semibold">-{getCurrency().symbol} {discountAmount.toFixed(2)}</span>
          </div>
        )}

        <div className="flex justify-between text-base font-bold border-t border-gray-300 pt-2">
          <span>Total</span>
          <span className="text-blue-600">{getCurrency().symbol} {total.toFixed(2)}</span>
        </div>

        {onAddDiscount && (
          <button
            onClick={onAddDiscount}
            className="w-full mt-3 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors text-sm font-semibold"
          >
            Add Discount
          </button>
        )}
      </div>
    </div>
  );
});

OrderEntry.displayName = 'OrderEntry';
