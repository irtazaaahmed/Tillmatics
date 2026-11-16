'use client';

import React, { useState } from 'react';
import ConditionalForm from '@/components/shared/ConditionalForm';

type FormValues = Record<string, string | boolean>;

export default function ConditionalFormDemo() {
  const [lastSubmission, setLastSubmission] = useState<FormValues | null>(null);

  const formFields = [
    {
      id: 'orderType',
      label: 'Order Type',
      type: 'select' as const,
      options: [
        { value: 'dine-in', label: 'Dine In' },
        { value: 'takeaway', label: 'Takeaway' },
        { value: 'delivery', label: 'Delivery' },
      ],
      requiredWhen: () => true, // Always required
      errorText: 'Please select an order type.',
    },
    {
      id: 'tableNumber',
      label: 'Table Number',
      type: 'select' as const,
      options: [
        { value: '1', label: 'Table 1' },
        { value: '2', label: 'Table 2' },
        { value: '3', label: 'Table 3' },
        { value: '4', label: 'Table 4' },
        { value: '5', label: 'Table 5' },
      ],
      requiredWhen: (values: FormValues) => values.orderType === 'dine-in',
      errorText: 'Please select a table for dine-in orders.',
    },
    {
      id: 'deliveryAddress',
      label: 'Delivery Address',
      type: 'textarea' as const,
      placeholder: 'Enter your full delivery address',
      requiredWhen: (values: FormValues) => values.orderType === 'delivery',
      errorText: 'Please enter an address for delivery orders.',
    },
    {
      id: 'specialInstructions',
      label: 'Special Instructions',
      type: 'textarea' as const,
      placeholder: 'Any special requests?',
      requiredWhen: () => false, // Always optional
      errorText: '',
    },
    {
      id: 'agreeToTerms',
      label: 'I agree to the terms and conditions',
      type: 'checkbox' as const,
      requiredWhen: (values: FormValues) => values.orderType === 'delivery',
      errorText: 'You must agree to terms for delivery orders.',
    },
  ];

  const handleSubmit = (data: FormValues) => {
    setLastSubmission(data);
    console.log('[v0] Form submitted with data:', data);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 p-8">
      <div className="max-w-6xl mx-auto">
        <div className="mb-12">
          <h1 className="text-4xl font-bold text-gray-900 mb-2">Conditional Form Demo</h1>
          <p className="text-gray-600">
            Select an order type to see how fields conditionally appear and require validation.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Form */}
          <div className="bg-white rounded-lg shadow-md p-8">
            <ConditionalForm fields={formFields} onSubmit={handleSubmit} title="Order Form" />
          </div>

          {/* Instructions & Last Submission */}
          <div className="space-y-6">
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-6">
              <h3 className="text-lg font-semibold text-blue-900 mb-3">How it works:</h3>
              <ul className="space-y-2 text-sm text-blue-800">
                <li>
                  <strong>Order Type</strong> — Always required
                </li>
                <li>
                  <strong>Table Number</strong> — Only required when &quot;Dine In&quot; is selected
                </li>
                <li>
                  <strong>Delivery Address</strong> — Only required when &quot;Delivery&quot; is selected
                </li>
                <li>
                  <strong>Terms Agreement</strong> — Only required when &quot;Delivery&quot; is selected
                </li>
                <li>
                  <strong>Special Instructions</strong> — Always optional
                </li>
              </ul>
            </div>

            {lastSubmission && (
              <div className="bg-green-50 border border-green-200 rounded-lg p-6">
                <h3 className="text-lg font-semibold text-green-900 mb-3">Last Submission:</h3>
                <pre className="bg-white p-3 rounded border border-green-100 text-xs text-gray-800 overflow-x-auto">
                  {JSON.stringify(lastSubmission, null, 2)}
                </pre>
              </div>
            )}

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-6">
              <h3 className="text-lg font-semibold text-amber-900 mb-3">Validation Rules:</h3>
              <ul className="space-y-2 text-sm text-amber-800">
                <li>✓ Fields only show errors after first submit attempt</li>
                <li>✓ Errors disappear when condition is no longer met</li>
                <li>✓ Validation updates live as you change values</li>
                <li>✓ Submit is blocked until all required fields are valid</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
