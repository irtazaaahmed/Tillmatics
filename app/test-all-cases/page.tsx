'use client';

import React from 'react';
import { ReceiptPaymentDisplay } from '@/components/cashier/ReceiptPaymentDisplay';
import { dummyOrders } from '@/lib/dummyOrders';
import { getCurrency } from '@/lib/pos-store';

export default function TestAllCasesPage() {
  const caseNames = [
    'Case 1: UNPAID',
    'Case 2: FULLY PAID',
    'Case 3: PARTIALLY PAID',
    'Case 4: OVERPAID',
    'Case 5: PARTIALLY PAID + FULLY REVERSED',
    'Case 6: PARTIALLY PAID + FULLY REFUNDED',
    'Case 7: FULLY PAID + FULLY REVERSED',
    'Case 8: FULLY PAID + FULLY REFUNDED',
    'Case 9: FULLY PAID + PARTIALLY REVERSED',
    'Case 10: FULLY PAID + PARTIALLY REFUNDED',
    'Case 11: PARTIALLY PAID + PARTIALLY REVERSED',
    'Case 12: PARTIALLY PAID + PARTIALLY REFUNDED',
    'Case 13: MULTIPLE METHODS (SPLIT)',
  ];

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <div className="max-w-6xl mx-auto">
        <h1 className="text-4xl font-bold mb-2 text-gray-900">Payment Display Test - All 13 Cases</h1>
        <p className="text-gray-600 mb-12 text-lg">
          Each card below shows one of the 13 implemented payment display cases
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {dummyOrders.map((order, index) => (
            <div key={order.id} className="bg-white rounded-lg shadow-lg p-6 border-t-4 border-blue-500">
              <div className="mb-4">
                <h2 className="text-lg font-bold text-gray-900">{caseNames[index]}</h2>
                <p className="text-sm text-gray-500">Order: {order.orderNumber}</p>
              </div>

              <div className="mb-4 p-2 bg-blue-50 rounded text-sm text-gray-700">
                <p>
                  Total: <span className="font-semibold">{getCurrency().symbol} {order.total.toFixed(2)}</span>
                </p>
                <p>
                  Amount Received:{' '}
                  <span className="font-semibold">{getCurrency().symbol} {(order.amountReceived || 0).toFixed(2)}</span>
                </p>
              </div>

              <ReceiptPaymentDisplay order={order} />
            </div>
          ))}
        </div>

        <div className="mt-16 bg-white rounded-lg shadow p-8">
          <h2 className="text-2xl font-bold text-gray-900 mb-4">Test Data Summary</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {dummyOrders.map((order, index) => (
              <div key={order.id} className="p-3 bg-gray-50 rounded border border-gray-200">
                <p className="font-semibold text-gray-900">
                  Case {index + 1}: {order.orderNumber}
                </p>
                <p className="text-xs text-gray-600 mt-1">
                  Status:{' '}
                  {order.reversalStatus !== 'NONE'
                    ? `REVERSED (${order.reversalStatus})`
                    : order.refundStatus !== 'NONE'
                    ? `REFUNDED (${order.refundStatus})`
                    : order.status}
                </p>
                <p className="text-xs text-gray-600">
                  {order.amountReceived === 0 && 'No payment received'}
                  {order.amountReceived === order.total &&
                    order.reversalStatus === 'NONE' &&
                    order.refundStatus === 'NONE' &&
                    'Full payment'}
                  {order.amountReceived !== undefined &&
                    order.amountReceived > 0 &&
                    order.amountReceived < order.total &&
                    'Partial payment'}
                  {order.amountReceived !== undefined && order.amountReceived > order.total && 'Overpaid'}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
