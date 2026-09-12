import { useState, useCallback } from 'react';
import { CompletedOrder } from '@/types/cashier';

export const useUIState = () => {
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showPaymentHistoryModal, setShowPaymentHistoryModal] = useState(false);
  const [selectedHistoryOrder, setSelectedHistoryOrder] = useState<CompletedOrder | null>(null);
  const [paymentHistoryOrder, setPaymentHistoryOrder] = useState<(CompletedOrder & { index: number }) | null>(null);
  const [historyPaymentAmount, setHistoryPaymentAmount] = useState('');
  const [historyPaymentMethod, setHistoryPaymentMethod] = useState<'cash' | 'card' | 'online'>('cash');

  // Open payment modal
  const openPaymentModal = useCallback(() => {
    setShowPaymentModal(true);
  }, []);

  // Close payment modal
  const closePaymentModal = useCallback(() => {
    setShowPaymentModal(false);
    setHistoryPaymentAmount('');
    setHistoryPaymentMethod('cash');
  }, []);

  // Open history modal
  const openHistoryModal = useCallback(() => {
    setShowHistoryModal(true);
  }, []);

  // Close history modal
  const closeHistoryModal = useCallback(() => {
    setShowHistoryModal(false);
    setSelectedHistoryOrder(null);
  }, []);

  // Open payment history modal
  const openPaymentHistoryModal = useCallback((order: CompletedOrder & { index: number }) => {
    setPaymentHistoryOrder(order);
    setShowPaymentHistoryModal(true);
    setHistoryPaymentAmount('');
    setHistoryPaymentMethod('cash');
  }, []);

  // Close payment history modal
  const closePaymentHistoryModal = useCallback(() => {
    setShowPaymentHistoryModal(false);
    setPaymentHistoryOrder(null);
    setHistoryPaymentAmount('');
    setHistoryPaymentMethod('cash');
  }, []);

  // View order receipt
  const viewOrderReceipt = useCallback((order: CompletedOrder) => {
    setSelectedHistoryOrder(order);
  }, []);

  // Close receipt
  const closeReceipt = useCallback(() => {
    setSelectedHistoryOrder(null);
  }, []);

  return {
    // State
    showPaymentModal,
    showHistoryModal,
    showPaymentHistoryModal,
    selectedHistoryOrder,
    paymentHistoryOrder,
    historyPaymentAmount,
    historyPaymentMethod,
    // Setters
    setShowPaymentModal,
    setShowHistoryModal,
    setShowPaymentHistoryModal,
    setSelectedHistoryOrder,
    setPaymentHistoryOrder,
    setHistoryPaymentAmount,
    setHistoryPaymentMethod,
    // Actions
    openPaymentModal,
    closePaymentModal,
    openHistoryModal,
    closeHistoryModal,
    openPaymentHistoryModal,
    closePaymentHistoryModal,
    viewOrderReceipt,
    closeReceipt,
  };
};
