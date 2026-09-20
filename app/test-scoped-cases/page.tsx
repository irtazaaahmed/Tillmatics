'use client';

import React from 'react';
import { ReceiptPaymentDisplay } from '@/components/cashier/ReceiptPaymentDisplay';
import {
  TEST_CASE_A_UNPAID_REVERSED,
  TEST_CASE_B_UNPAID_REFUNDED,
} from '@/__tests__/ReceiptPaymentDisplay.qa.test';

export default function TestScopedCasesPage() {
  const cases = [
    { name: 'Case A: UNPAID + REVERSED', order: TEST_CASE_A_UNPAID_REVERSED() },
    { name: 'Case B: UNPAID + REFUNDED', order: TEST_CASE_B_UNPAID_REFUNDED() },
  ];

  return (
    <div className="min-h-screen bg-gray-100 p-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-8 text-gray-900">
          Scoped Cases — Unpaid + Reversed / Unpaid + Refunded
        </h1>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {cases.map(({ name, order }) => (
            <div key={order.id} className="bg-white rounded-lg shadow-lg p-6 border-t-4 border-blue-500">
              <div className="mb-4">
                <h2 className="text-lg font-bold text-gray-900">{name}</h2>
                <p className="text-sm text-gray-500">Order: {order.orderNumber}</p>
              </div>
              <ReceiptPaymentDisplay order={order} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
