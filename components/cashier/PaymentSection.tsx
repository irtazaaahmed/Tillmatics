import React, { memo } from 'react';
import { getCurrency } from '@/lib/pos-store';

interface PaymentSectionProps {
  orderTotal: number;
  paymentMethod: 'cash' | 'card' | 'online' | 'split';
  onPaymentMethodChange: (method: 'cash' | 'card' | 'online' | 'split') => void;
  
  // Cash payment
  cashReceived: string;
  onCashReceivedChange: (value: string) => void;
  change: number;
  
  // Split payment
  splitCash: string;
  splitOnline: string;
  splitCard: string;
  onSplitChange: (type: 'cash' | 'online' | 'card', value: string) => void;
  
  creditBalance: number;
  isPaymentComplete: boolean;
  onProceed: () => void;
}

export const PaymentSection = memo(({
  orderTotal,
  paymentMethod,
  onPaymentMethodChange,
  cashReceived,
  onCashReceivedChange,
  change,
  splitCash,
  splitOnline,
  splitCard,
  onSplitChange,
  creditBalance,
  isPaymentComplete,
  onProceed,
}: PaymentSectionProps) => {
  return (
    <div className="p-4 space-y-4">
      {/* Payment Method Selection */}
      <div className="grid grid-cols-2 gap-2">
        {(['cash', 'card', 'online', 'split'] as const).map(method => (
          <button
            key={method}
            onClick={() => onPaymentMethodChange(method)}
            className={`py-2 px-3 rounded font-semibold text-sm transition-all ${
              paymentMethod === method
                ? 'bg-blue-600 text-white shadow-lg'
                : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
            }`}
          >
            {method.toUpperCase()}
          </button>
        ))}
      </div>

      {/* Payment Method Details */}
      <div className="space-y-3 p-3 bg-gray-50 rounded border border-gray-200">
        {paymentMethod === 'cash' && (
          <>
            <div>
              <label className="text-sm font-semibold text-gray-700">Cash Received (Rs)</label>
              <input
                type="number"
                value={cashReceived}
                onChange={(e) => onCashReceivedChange(e.target.value)}
                className="w-full mt-1 px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="0.00"
                step="0.01"
              />
            </div>
            {parseFloat(cashReceived) > 0 && (
              <div className="p-2 bg-blue-50 rounded text-sm">
                <p className="text-gray-600">Order Total: {getCurrency().symbol} {orderTotal.toFixed(2)}</p>
                <p className="font-semibold text-blue-600">Change: {getCurrency().symbol} {change.toFixed(2)}</p>
              </div>
            )}
          </>
        )}

        {paymentMethod === 'split' && (
          <div className="space-y-2">
            {['Cash', 'Online', 'Card'].map((label, idx) => {
              const type = label.toLowerCase() as 'cash' | 'online' | 'card';
              const value = type === 'cash' ? splitCash : type === 'online' ? splitOnline : splitCard;
              return (
                <div key={type}>
                  <label className="text-xs font-semibold text-gray-700">{label} (Rs)</label>
                  <input
                    type="number"
                    value={value}
                    onChange={(e) => onSplitChange(type, e.target.value)}
                    className="w-full mt-0.5 px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="0.00"
                    step="0.01"
                  />
                </div>
              );
            })}
            <div className="p-2 bg-blue-50 rounded text-sm mt-2">
              <p className="text-gray-600">Total: {getCurrency().symbol} {(parseFloat(splitCash) + parseFloat(splitOnline) + parseFloat(splitCard) || 0).toFixed(2)}</p>
              <p className="font-semibold text-blue-600">Due: {getCurrency().symbol} {orderTotal.toFixed(2)}</p>
            </div>
          </div>
        )}

        {paymentMethod === 'card' && (
          <p className="text-sm text-gray-600 p-2 bg-blue-50 rounded">
            Payment will be processed via card terminal. Proceed to complete transaction.
          </p>
        )}

        {paymentMethod === 'online' && (
          <p className="text-sm text-gray-600 p-2 bg-blue-50 rounded">
            Payment will be collected via online transfer. Proceed to generate payment link.
          </p>
        )}
      </div>

      {/* Credit Balance */}
      {creditBalance > 0 && (
        <div className="p-2 bg-yellow-50 border border-yellow-200 rounded text-sm">
          <p className="text-gray-700">Customer Credit: <span className="font-semibold">{getCurrency().symbol} {creditBalance.toFixed(2)}</span></p>
        </div>
      )}

      {/* Proceed Button */}
      <button
        onClick={onProceed}
        disabled={!isPaymentComplete}
        className={`w-full py-3 rounded font-bold text-white transition-all ${
          isPaymentComplete
            ? 'bg-green-600 hover:bg-green-700 cursor-pointer'
            : 'bg-gray-400 cursor-not-allowed opacity-50'
        }`}
      >
        Complete Payment
      </button>
    </div>
  );
});

PaymentSection.displayName = 'PaymentSection';
