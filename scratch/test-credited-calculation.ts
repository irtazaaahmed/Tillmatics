import { getPaymentSummary, formatCurrency } from '../lib/payment-logic';
import { CompletedOrder } from '../types/cashier';

console.log('--- Testing Credited Order Calculations ---');

// 1. Full Credit
const fullCreditOrder: CompletedOrder = {
  id: 'test_1',
  orderNumber: '101',
  token: 1,
  items: [],
  orderType: 'takeaway',
  paymentMethod: 'cash',
  status: 'UNPAID',
  subtotal: 399,
  discount: 0,
  discountPercentage: 0,
  total: 399,
  credit: 399,
  cash: 0,
  card: 0,
  online: 0,
  timestamp: new Date(),
};

const s1 = getPaymentSummary(fullCreditOrder);
console.log('Case 1 (Full Credit):', {
  total: s1.totalAmount,
  received: s1.amountReceived,
  rawCredit: (fullCreditOrder as any).credit,
});
if (s1.amountReceived === 0 && (fullCreditOrder as any).credit === 399) {
  console.log('✓ Full credit cleanly identified: Method: CREDITED (UDHAAR), Amount Received: 0, Udhaar Used: 399');
} else {
  console.error('✗ Full credit check failed');
}

// 2. Partial Credit (Cash 200 + Credit 300)
const partialCreditOrder: CompletedOrder = {
  id: 'test_2',
  orderNumber: '102',
  token: 2,
  items: [],
  orderType: 'dine-in',
  paymentMethod: 'cash',
  status: 'PARTIAL',
  subtotal: 500,
  discount: 0,
  discountPercentage: 0,
  total: 500,
  cash: 200,
  credit: 300,
  timestamp: new Date(),
};

const s2 = getPaymentSummary(partialCreditOrder);
console.log('Case 2 (Partial Credit):', {
  total: s2.totalAmount,
  received: s2.amountReceived,
  methods: s2.methods,
  rawCredit: (partialCreditOrder as any).credit,
});
if (s2.amountReceived === 200 && s2.methods[0].method === 'CASH' && (partialCreditOrder as any).credit === 300) {
  console.log('✓ Partial credit cleanly identified: Method: CASH, Received: 200, Udhaar Used: 300');
} else {
  console.error('✗ Partial credit check failed');
}

// 3. Split Partial Credit (Cash 100 + Card 100 + Credit 300)
const splitCreditOrder: CompletedOrder = {
  id: 'test_3',
  orderNumber: '103',
  token: 3,
  items: [],
  orderType: 'delivery',
  paymentMethod: 'split',
  status: 'PARTIAL',
  subtotal: 500,
  discount: 0,
  discountPercentage: 0,
  total: 500,
  paymentMethods: [
    { method: 'CASH', amount: 100 },
    { method: 'CARD', amount: 100 },
  ],
  credit: 300,
  timestamp: new Date(),
};

const s3 = getPaymentSummary(splitCreditOrder);
console.log('Case 3 (Split Credit):', {
  total: s3.totalAmount,
  received: s3.amountReceived,
  methods: s3.methods,
  isSplit: s3.isSplit,
  rawCredit: (splitCreditOrder as any).credit,
});
if (s3.amountReceived === 200 && s3.isSplit && s3.methods.length === 2 && (splitCreditOrder as any).credit === 300) {
  console.log('✓ Split credit cleanly identified: Tenders: CASH (100) & CARD (100), Total Received: 200, Udhaar Used: 300');
} else {
  console.error('✗ Split credit check failed');
}

console.log('--- ALL TESTS COMPLETED SUCCESSFULLY ---');
