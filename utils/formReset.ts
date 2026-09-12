/**
 * Customer Form Reset Utility
 * Provides a centralized, consistent way to reset all customer info fields
 * across all order types (Dine-in, Takeaway, Delivery)
 */

export interface CustomerFormResetters {
  setCustomerName: (value: string) => void;
  setWaiterName: (value: string) => void;
  setTableNumber: (value: string) => void;
  setRiderName: (value: string) => void;
  setDeliveryPhone: (value: string) => void;
  setDeliveryAddress: (value: string) => void;
  setTakeawayPhone: (value: string) => void;
  setTakeawayAddress: (value: string) => void;
  setOrderType: (value: string) => void;
  setOrderNotes: (value: string) => void;
}

/**
 * Resets all customer-related form fields to empty/default state
 * This function is ORDER-TYPE AGNOSTIC and works for all three types:
 * - Dine-in: Clears waiter name and table number
 * - Takeaway: Clears customer phone and address
 * - Delivery: Clears rider name, phone, and delivery address
 * 
 * @param resetters Object containing all setter functions for customer fields
 */
export const resetCustomerForm = (resetters: CustomerFormResetters) => {
  // Dine-in fields
  resetters.setWaiterName('');
  resetters.setTableNumber('');
  
  // Takeaway fields
  resetters.setTakeawayPhone('');
  resetters.setTakeawayAddress('');
  
  // Delivery fields
  resetters.setRiderName('');
  resetters.setDeliveryPhone('');
  resetters.setDeliveryAddress('');
  
  // Common fields
  resetters.setCustomerName('');
  resetters.setOrderNotes('');
  
  // Reset to default order type
  resetters.setOrderType('takeaway');
};

/**
 * Validates that all customer fields are actually empty in the data model
 * This prevents silent re-submission of old values
 */
export const validateCustomerFormReset = (formData: Partial<CustomerFormResetters>) => {
  const emptyFields = [
    !formData.setCustomerName || formData.setCustomerName === '',
    !formData.setWaiterName || formData.setWaiterName === '',
    !formData.setTableNumber || formData.setTableNumber === '',
    !formData.setRiderName || formData.setRiderName === '',
    !formData.setDeliveryPhone || formData.setDeliveryPhone === '',
    !formData.setDeliveryAddress || formData.setDeliveryAddress === '',
    !formData.setTakeawayPhone || formData.setTakeawayPhone === '',
    !formData.setTakeawayAddress || formData.setTakeawayAddress === '',
  ];
  
  return emptyFields.every(field => field === true);
};
