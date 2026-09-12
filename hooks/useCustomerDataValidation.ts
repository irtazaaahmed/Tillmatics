import { useState, useEffect } from 'react';

/**
 * Hook to validate that customer form data is properly reset after order submission
 * Prevents silent re-submission of previous customer details
 */
export const useCustomerDataValidation = (customerData: {
  customerName: string;
  waiterName: string;
  tableNumber: string;
  riderName: string;
  deliveryPhone: string;
  deliveryAddress: string;
  takeawayPhone: string;
  takeawayAddress: string;
  orderType: string;
}) => {
  const [isDataClean, setIsDataClean] = useState(true);

  useEffect(() => {
    // Check if all customer fields are empty after order submission
    const allFieldsEmpty = 
      !customerData.customerName &&
      !customerData.waiterName &&
      !customerData.tableNumber &&
      !customerData.riderName &&
      !customerData.deliveryPhone &&
      !customerData.deliveryAddress &&
      !customerData.takeawayPhone &&
      !customerData.takeawayAddress;

    setIsDataClean(allFieldsEmpty);
  }, [customerData]);

  return {
    isDataClean,
    // Log warning if data is not clean
    validateBeforeSubmit: () => {
      if (!isDataClean) {
        console.warn('[v0] Warning: Customer data is not clean before new order submission. Some fields may have residual data.');
        return false;
      }
      return true;
    }
  };
};
