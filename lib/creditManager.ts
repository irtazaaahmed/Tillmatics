/**
 * Credit Management Utilities
 * Handles credit tracking for unpaid orders across all order types
 */

export interface CreditTransaction {
  orderId: string;
  amount: number;
  type: 'add' | 'deduct';
  date: string;
  description: string;
}

export interface CustomerCredit {
  customerId: string;
  totalCredit: number;
  transactions: CreditTransaction[];
}

/**
 * Calculate remaining credit for partial payment
 */
export const calculateRemainingCredit = (
  billAmount: number,
  cashPaid: number,
  onlinePaid: number,
  cardPaid: number
): number => {
  const totalPaid = cashPaid + onlinePaid + cardPaid;
  const remaining = billAmount - totalPaid;
  return remaining > 0 ? remaining : 0;
};

/**
 * Apply credit to payment
 */
export const applyCredit = (
  billAmount: number,
  payments: { cash: number; online: number; card: number },
  availableCredit: number
): { appliedCredit: number; remainingBill: number } => {
  const totalPaid = payments.cash + payments.online + payments.card;
  const remaining = billAmount - totalPaid;

  if (remaining <= 0) {
    return { appliedCredit: 0, remainingBill: 0 };
  }

  const creditToApply = Math.min(remaining, availableCredit);
  return {
    appliedCredit: creditToApply,
    remainingBill: remaining - creditToApply,
  };
};

/**
 * Track credit for unpaid orders
 */
export const addCreditTransaction = (
  customerId: string,
  orderId: string,
  amount: number,
  description: string
): CreditTransaction => {
  return {
    orderId,
    amount,
    type: 'add',
    date: new Date().toISOString(),
    description,
  };
};

/**
 * Deduct credit when customer pays later
 */
export const deductCredit = (
  customerId: string,
  orderId: string,
  amount: number,
  description: string
): CreditTransaction => {
  return {
    orderId,
    amount,
    type: 'deduct',
    date: new Date().toISOString(),
    description,
  };
};

/**
 * Get total credit balance
 */
export const getTotalCredit = (transactions: CreditTransaction[]): number => {
  return transactions.reduce((total, txn) => {
    return txn.type === 'add' ? total + txn.amount : total - txn.amount;
  }, 0);
};

/**
 * Validate credit availability
 */
export const validateCreditAvailability = (
  requiredAmount: number,
  availableCredit: number
): boolean => {
  return availableCredit >= requiredAmount;
};
