import { useState, useCallback, useMemo } from 'react';
import { OrderItem, CompletedOrder } from '@/types/cashier';

export const useOrderState = () => {
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [completedOrders, setCompletedOrders] = useState<CompletedOrder[]>([]);
  const [orderCounter, setOrderCounter] = useState(1);
  const [tokenNumber, setTokenNumber] = useState(1);
  const [customerName, setCustomerName] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState<{ type: 'percentage' | 'fixed'; value: number } | null>(null);

  // Calculate totals
  const subtotal = useMemo(() => {
    return orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  }, [orderItems]);

  const discountAmount = useMemo(() => {
    if (!appliedDiscount) return 0;
    return appliedDiscount.type === 'percentage'
      ? (subtotal * appliedDiscount.value) / 100
      : appliedDiscount.value;
  }, [subtotal, appliedDiscount]);

  const total = useMemo(() => {
    return Math.max(0, subtotal - discountAmount);
  }, [subtotal, discountAmount]);

  // Add item to order
  const addItem = useCallback((item: OrderItem) => {
    setOrderItems(prev => {
      const existing = prev.find(i => i.id === item.id);
      if (existing) {
        return prev.map(i =>
          i.id === item.id ? { ...i, quantity: i.quantity + item.quantity } : i
        );
      }
      return [...prev, item];
    });
  }, []);

  // Remove item from order
  const removeItem = useCallback((itemId: string) => {
    setOrderItems(prev => prev.filter(i => i.id !== itemId));
  }, []);

  // Update item quantity
  const updateItemQuantity = useCallback((itemId: string, quantity: number) => {
    if (quantity <= 0) {
      removeItem(itemId);
      return;
    }
    setOrderItems(prev =>
      prev.map(i => (i.id === itemId ? { ...i, quantity } : i))
    );
  }, [removeItem]);

  // Clear order
  const clearOrder = useCallback(() => {
    setOrderItems([]);
    setAppliedDiscount(null);
    setCustomerName('');
  }, []);

  // Add discount
  const applyDiscount = useCallback(
    (type: 'percentage' | 'fixed', value: number) => {
      if (type === 'percentage' && value > 100) return;
      if (type === 'fixed' && value > subtotal) return;
      setAppliedDiscount({ type, value });
    },
    [subtotal]
  );

  return {
    // State
    orderItems,
    completedOrders,
    orderCounter,
    tokenNumber,
    customerName,
    appliedDiscount,
    subtotal,
    discountAmount,
    total,
    // Setters
    setOrderItems,
    setCompletedOrders,
    setOrderCounter,
    setTokenNumber,
    setCustomerName,
    // Actions
    addItem,
    removeItem,
    updateItemQuantity,
    clearOrder,
    applyDiscount,
  };
};
