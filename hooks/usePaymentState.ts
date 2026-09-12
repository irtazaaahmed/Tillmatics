import { useState, useCallback, useMemo } from 'react';

export const usePaymentState = (orderTotal: number) => {
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'online' | 'split'>('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [splitCash, setSplitCash] = useState('');
  const [splitOnline, setSplitOnline] = useState('');
  const [splitCard, setSplitCard] = useState('');
  const [creditBalance, setCreditBalance] = useState(0);

  // Calculate totals for split payment
  const splitTotal = useMemo(() => {
    const cash = parseFloat(splitCash) || 0;
    const online = parseFloat(splitOnline) || 0;
    const card = parseFloat(splitCard) || 0;
    return cash + online + card;
  }, [splitCash, splitOnline, splitCard]);

  // Calculate change
  const change = useMemo(() => {
    const cash = parseFloat(cashReceived) || 0;
    return Math.max(0, cash - orderTotal);
  }, [cashReceived, orderTotal]);

  // Check if payment is complete
  const isPaymentComplete = useMemo(() => {
    if (paymentMethod === 'cash') {
      const cash = parseFloat(cashReceived) || 0;
      return cash >= orderTotal;
    }
    if (paymentMethod === 'split') {
      return splitTotal >= orderTotal;
    }
    // Card and online are considered complete (would be verified with payment gateway)
    return true;
  }, [paymentMethod, cashReceived, splitTotal, orderTotal]);

  // Reset payment
  const resetPayment = useCallback(() => {
    setPaymentMethod('cash');
    setCashReceived('');
    setSplitCash('');
    setSplitOnline('');
    setSplitCard('');
    setCreditBalance(0);
  }, []);

  // Add credit
  const addCredit = useCallback((amount: number) => {
    if (amount > 0) {
      setCreditBalance(prev => prev + amount);
    }
  }, []);

  // Clear credit
  const clearCredit = useCallback(() => {
    setCreditBalance(0);
  }, []);

  return {
    // State
    paymentMethod,
    cashReceived,
    splitCash,
    splitOnline,
    splitCard,
    creditBalance,
    change,
    splitTotal,
    isPaymentComplete,
    // Setters
    setPaymentMethod,
    setCashReceived,
    setSplitCash,
    setSplitOnline,
    setSplitCard,
    setCreditBalance,
    // Actions
    resetPayment,
    addCredit,
    clearCredit,
  };
};
