import { useState, useCallback, useMemo } from 'react';
import { CompletedOrder } from '@/types/cashier';

export const useFilterState = (orders: CompletedOrder[]) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'PAID' | 'UNPAID' | 'REVERSED'>('all');

  // Filter and search orders
  const filteredOrders = useMemo(() => {
    let result = [...orders];

    // Filter by status
    if (filterStatus !== 'all') {
      result = result.filter(order => {
        if (filterStatus === 'REVERSED') return order.isReversed;
        if (filterStatus === 'PAID') return order.paymentStatus === 'PAID';
        if (filterStatus === 'UNPAID') return order.paymentStatus === 'UNPAID';
        return true;
      });
    }

    // Search by order number, customer name, or phone
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      result = result.filter(order => 
        order.orderNumber.toLowerCase().includes(query) ||
        order.customerName?.toLowerCase().includes(query) ||
        order.takeawayPhone?.includes(query) ||
        order.deliveryPhone?.includes(query)
      );
    }

    return result.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [orders, searchQuery, filterStatus]);

  // Clear filters
  const clearFilters = useCallback(() => {
    setSearchQuery('');
    setFilterStatus('all');
  }, []);

  // Statistics
  const stats = useMemo(() => {
    return {
      total: orders.length,
      paid: orders.filter(o => o.paymentStatus === 'PAID').length,
      unpaid: orders.filter(o => o.paymentStatus === 'UNPAID').length,
      reversed: orders.filter(o => o.isReversed).length,
      totalAmount: orders.reduce((sum, o) => sum + (o.paymentStatus === 'PAID' ? o.total : 0), 0),
    };
  }, [orders]);

  return {
    // State
    searchQuery,
    filterStatus,
    filteredOrders,
    stats,
    // Setters
    setSearchQuery,
    setFilterStatus,
    // Actions
    clearFilters,
  };
};
