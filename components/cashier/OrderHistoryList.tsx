import React, { memo } from 'react';
import { CompletedOrder } from '@/types/cashier';

interface OrderHistoryListProps {
  orders: CompletedOrder[];
  onOrderClick: (order: CompletedOrder) => void;
  onRefund: (index: number) => void;
  loading?: boolean;
}

const StatusBadge = memo(({ status }: { status: string }) => {
  let bgColor = 'bg-yellow-600';

  if (status === 'PAID') {
    bgColor = 'bg-green-600';
  } else if (status === 'REVERSED') {
    bgColor = 'bg-orange-600';
  } else if (status === 'REFUNDED' || status === 'DELETED') {
    bgColor = 'bg-red-600';
  } else if (status === 'UNPAID') {
    bgColor = 'bg-yellow-600';
  } else if (status === 'PARTIAL') {
    bgColor = 'bg-blue-600';
  }

  return (
    <span className={`${bgColor} text-white px-2.5 py-1.5 text-[10px] font-semibold rounded uppercase`}>
      {status}
    </span>
  );
});

StatusBadge.displayName = 'StatusBadge';

const OrderCard = memo(({ 
  order, 
  index, 
  onOrderClick, 
  onRefund 
}: { 
  order: CompletedOrder; 
  index: number;
  onOrderClick: (order: CompletedOrder) => void;
  onRefund: (index: number) => void;
}) => {
  return (
    <div
      onClick={() => onOrderClick(order)}
      className="p-3 rounded border border-gray-200 hover:bg-gray-50 hover:shadow-md cursor-pointer transition-all"
    >
      <div className="flex justify-between items-start gap-4 mb-2">
        <div>
          <p className="font-bold text-gray-900">{order.orderNumber}</p>
          <p className="text-xs text-gray-500">{order.customerName || 'No customer'}</p>
        </div>
        <p className="font-bold text-gray-900">Rs{order.total.toFixed(2)}</p>
      </div>

      <div className="flex gap-2 items-center flex-wrap">
        <span className="px-2.5 py-1.5 bg-black text-white text-[10px] font-semibold rounded uppercase">
          {order.orderType.toUpperCase()}
        </span>
        {order.status !== 'REVERSED' && order.status !== 'DELETED' && order.status !== 'REFUNDED' && (
          <span className="px-2.5 py-1.5 bg-black text-white text-[10px] font-semibold rounded uppercase">
            {order.paymentMethod.toUpperCase()}
          </span>
        )}
        <StatusBadge status={order.status} />

        {order.status !== 'DELETED' && order.status !== 'REFUNDED' && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRefund(index);
            }}
            className="ml-auto px-2 py-1.5 rounded border border-gray-300 text-red-600 hover:bg-red-50 transition-colors text-xs font-semibold"
          >
            Refund
          </button>
        )}
      </div>
    </div>
  );
});

OrderCard.displayName = 'OrderCard';

export const OrderHistoryList = memo(({
  orders,
  onOrderClick,
  onRefund,
  loading = false,
}: OrderHistoryListProps) => {
  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <p className="text-gray-500">Loading orders...</p>
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-gray-400">
        <p className="font-semibold">No orders found</p>
        <p className="text-sm">Create and complete an order to see it here</p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3">
      {orders.map((order, index) => (
        <OrderCard
          key={`${order.orderNumber}-${index}`}
          order={order}
          index={index}
          onOrderClick={onOrderClick}
          onRefund={onRefund}
        />
      ))}
    </div>
  );
});

OrderHistoryList.displayName = 'OrderHistoryList';
