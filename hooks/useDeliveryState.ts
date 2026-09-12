import { useState, useCallback } from 'react';

export const useDeliveryState = () => {
  const [orderType, setOrderType] = useState<'takeaway' | 'delivery' | 'dine-in'>('takeaway');
  
  // Delivery
  const [deliveryFee, setDeliveryFee] = useState('');
  const [riderName, setRiderName] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  
  // Takeaway
  const [takeawayPhone, setTakeawayPhone] = useState('');
  const [takeawayAddress, setTakeawayAddress] = useState('');
  
  // Dine-in
  const [tableNumber, setTableNumber] = useState('');
  const [waiterName, setWaiterName] = useState('');

  // Reset all location fields
  const resetLocationFields = useCallback(() => {
    setDeliveryFee('');
    setRiderName('');
    setDeliveryPhone('');
    setDeliveryAddress('');
    setTakeawayPhone('');
    setTakeawayAddress('');
    setTableNumber('');
    setWaiterName('');
  }, []);

  // Reset specific type fields based on order type
  const resetByOrderType = useCallback((type: 'takeaway' | 'delivery' | 'dine-in') => {
    resetLocationFields();
  }, [resetLocationFields]);

  // Get location data based on order type
  const getLocationData = useCallback(() => {
    switch (orderType) {
      case 'delivery':
        return {
          deliveryFee: parseFloat(deliveryFee) || 0,
          riderName,
          deliveryPhone,
          deliveryAddress,
        };
      case 'takeaway':
        return {
          takeawayPhone,
          takeawayAddress,
        };
      case 'dine-in':
        return {
          tableNumber,
          waiterName,
        };
    }
  }, [orderType, deliveryFee, riderName, deliveryPhone, deliveryAddress, takeawayPhone, takeawayAddress, tableNumber, waiterName]);

  return {
    // State
    orderType,
    deliveryFee,
    riderName,
    deliveryPhone,
    deliveryAddress,
    takeawayPhone,
    takeawayAddress,
    tableNumber,
    waiterName,
    // Setters
    setOrderType,
    setDeliveryFee,
    setRiderName,
    setDeliveryPhone,
    setDeliveryAddress,
    setTakeawayPhone,
    setTakeawayAddress,
    setTableNumber,
    setWaiterName,
    // Actions
    resetLocationFields,
    resetByOrderType,
    getLocationData,
  };
};
