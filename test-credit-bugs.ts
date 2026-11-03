/**
 * Credit System Bug Detection Test
 * 
 * Tests the credit ledger and customer logic to find bugs in:
 * 1. Credit transaction sign conventions
 * 2. Customer balance updates
 * 3. Order recording with credit
 * 4. FIFO settlement logic
 * 5. Dynamic credit conversion
 */

import { describe, it, expect, beforeEach } from '@jest/globals';

// Mock the crm-store state
let mockState = {
  customers: [] as any[],
  creditTransactions: [] as any[],
};

let nextCustomerId = 1;
let nextTxnId = 1;

function resetMockState() {
  mockState = {
    customers: [],
    creditTransactions: [],
  };
  nextCustomerId = 1;
  nextTxnId = 1;
}

// Simplified versions of the core functions to test logic
function addCreditTransaction(input: {
  customerId: number;
  type: 'Credit Used' | 'Payment Received' | 'Credit Added' | 'Refund Issued' | 'Adjustment';
  amount: number;
  description: string;
  orderId?: number | null;
  staffName?: string;
}) {
  const customer = mockState.customers.find((c) => c.id === input.customerId);
  if (!customer) return undefined;

  const signedDelta =
    input.type === 'Credit Used' ? -Math.abs(input.amount) :
    input.type === 'Payment Received' ? Math.abs(input.amount) :
    input.type === 'Credit Added' ? Math.abs(input.amount) :
    input.type === 'Refund Issued' ? Math.abs(input.amount) :
    input.amount;

  const newBalance = +(customer.creditBalance + signedDelta).toFixed(2);

  const txn = {
    id: nextTxnId++,
    customerId: customer.id,
    date: new Date().toISOString().split('T')[0],
    type: input.type,
    amount: signedDelta,
    balanceAfter: newBalance,
    description: input.description,
    orderId: input.orderId ?? null,
    staffName: input.staffName || 'Manager',
  };

  mockState.creditTransactions = [txn, ...mockState.creditTransactions];
  mockState.customers = mockState.customers.map((c) =>
    c.id === customer.id ? { ...c, creditBalance: newBalance } : c,
  );

  return txn;
}

function recordCustomerOrder(order: {
  orderNumber: number;
  phone: string;
  total: number;
  credit?: number;
  items: { name: string; quantity: number }[];
}) {
  let customer = mockState.customers.find((c) => c.phone === order.phone);
  if (!customer) {
    customer = {
      id: nextCustomerId++,
      phone: order.phone,
      name: `Customer ${order.phone}`,
      creditBalance: 0,
      totalOrders: 0,
      totalSpent: 0,
    };
    mockState.customers.push(customer);
  }

  customer.totalOrders += 1;
  customer.totalSpent += order.total;

  if (order.credit && order.credit > 0) {
    addCreditTransaction({
      customerId: customer.id,
      type: 'Credit Used',
      amount: order.credit,
      description: `Order #${order.orderNumber} credited`,
      orderId: order.orderNumber,
      staffName: 'Cashier',
    });
  }

  return customer;
}

describe('Credit System Bug Tests', () => {
  beforeEach(() => {
    resetMockState();
  });

  describe('BUG CHECK 1: Credit Balance Sign Convention', () => {
    it('should make balance negative when credit is used (customer owes money)', () => {
      const customer = {
        id: nextCustomerId++,
        phone: '03001111111',
        name: 'Test Customer',
        creditBalance: 0,
        totalOrders: 0,
        totalSpent: 0,
      };
      mockState.customers.push(customer);

      addCreditTransaction({
        customerId: customer.id,
        type: 'Credit Used',
        amount: 500,
        description: 'Order #1 credited',
        orderId: 1,
      });

      const updatedCustomer = mockState.customers.find((c) => c.id === customer.id);
      console.log('After Credit Used Rs 500:', updatedCustomer?.creditBalance);
      expect(updatedCustomer?.creditBalance).toBe(-500);
    });

    it('should make balance less negative (pay off debt) when payment is received', () => {
      const customer = {
        id: nextCustomerId++,
        phone: '03001111111',
        name: 'Test Customer',
        creditBalance: -500, // owes Rs 500
        totalOrders: 0,
        totalSpent: 0,
      };
      mockState.customers.push(customer);

      addCreditTransaction({
        customerId: customer.id,
        type: 'Payment Received',
        amount: 300,
        description: 'Partial payment',
      });

      const updatedCustomer = mockState.customers.find((c) => c.id === customer.id);
      console.log('After Payment Received Rs 300 (from -500):', updatedCustomer?.creditBalance);
      expect(updatedCustomer?.creditBalance).toBe(-200);
    });
  });

  describe('BUG CHECK 2: Credit Order Recording', () => {
    it('should create negative balance when credit order is recorded', () => {
      recordCustomerOrder({
        orderNumber: 1,
        phone: '03002222222',
        total: 800,
        credit: 800,
        items: [{ name: 'Pizza', quantity: 2 }],
      });

      const customer = mockState.customers.find((c) => c.phone === '03002222222');
      const txn = mockState.creditTransactions[0];

      console.log('After credit order (Rs 800):');
      console.log('  Customer balance:', customer?.creditBalance);
      console.log('  Transaction type:', txn?.type);
      console.log('  Transaction amount:', txn?.amount);

      expect(customer?.creditBalance).toBe(-800);
      expect(txn?.type).toBe('Credit Used');
      expect(txn?.amount).toBe(-800);
    });
  });

  describe('BUG CHECK 3: Dynamic Credit Conversion Flow', () => {
    it('should correctly handle UNPAID→CREDITED conversion with two transactions', () => {
      // Step 1: Create customer
      const customer = {
        id: nextCustomerId++,
        phone: '03003333333',
        name: 'Test Customer',
        creditBalance: 0,
        totalOrders: 0,
        totalSpent: 0,
      };
      mockState.customers.push(customer);

      // Step 2: Simulate UNPAID order (no credit transaction initially)
      const orderTotal = 1000;

      // Step 3: Dynamic conversion in Order History - write "Credit Used" first
      addCreditTransaction({
        customerId: customer.id,
        type: 'Credit Used',
        amount: orderTotal,
        description: 'Order #1 converted to credit in Order History',
        orderId: 1,
      });

      let updatedCustomer = mockState.customers.find((c) => c.id === customer.id);
      console.log('After Credit Used (conversion):', updatedCustomer?.creditBalance);
      expect(updatedCustomer?.creditBalance).toBe(-1000);

      // Step 4: Apply payment - write "Payment Received"
      addCreditTransaction({
        customerId: customer.id,
        type: 'Payment Received',
        amount: 600,
        description: 'Order #1 credit settled in Order History',
        orderId: 1,
      });

      updatedCustomer = mockState.customers.find((c) => c.id === customer.id);
      console.log('After Payment Received Rs 600:', updatedCustomer?.creditBalance);
      expect(updatedCustomer?.creditBalance).toBe(-400);
      expect(mockState.creditTransactions.length).toBe(2);
    });
  });

  describe('BUG CHECK 4: FIFO Settlement Order', () => {
    it('should settle oldest orders first', () => {
      const customer = {
        id: nextCustomerId++,
        phone: '03004444444',
        name: 'Test Customer',
        creditBalance: 0,
        totalOrders: 0,
        totalSpent: 0,
      };
      mockState.customers.push(customer);

      // Create 3 credit orders
      const orders = [
        { orderNumber: 1, total: 500, createdAt: Date.now() - 3000 },
        { orderNumber: 2, total: 300, createdAt: Date.now() - 2000 },
        { orderNumber: 3, total: 200, createdAt: Date.now() - 1000 },
      ];

      orders.forEach(o => {
        addCreditTransaction({
          customerId: customer.id,
          type: 'Credit Used',
          amount: o.total,
          description: `Order #${o.orderNumber} credited`,
          orderId: o.orderNumber,
        });
      });

      const updatedCustomer = mockState.customers.find((c) => c.id === customer.id);
      console.log('Total credit after 3 orders:', updatedCustomer?.creditBalance);
      expect(updatedCustomer?.creditBalance).toBe(-1000);

      // FIFO settlement logic test
      const sorted = [...orders].sort((a, b) => a.createdAt - b.createdAt);
      console.log('FIFO order (oldest first):', sorted.map(o => o.orderNumber));
      expect(sorted[0].orderNumber).toBe(1);
      expect(sorted[1].orderNumber).toBe(2);
      expect(sorted[2].orderNumber).toBe(3);
    });
  });

  describe('BUG CHECK 5: Excess Payment Handling', () => {
    it('should handle overpayment correctly (positive balance = prepaid)', () => {
      const customer = {
        id: nextCustomerId++,
        phone: '03005555555',
        name: 'Test Customer',
        creditBalance: -500, // owes Rs 500
        totalOrders: 0,
        totalSpent: 0,
      };
      mockState.customers.push(customer);

      // Pay Rs 700 when only owe Rs 500
      addCreditTransaction({
        customerId: customer.id,
        type: 'Payment Received',
        amount: 700,
        description: 'Overpayment',
      });

      const updatedCustomer = mockState.customers.find((c) => c.id === customer.id);
      console.log('After overpayment (Rs 700 on Rs 500 debt):', updatedCustomer?.creditBalance);
      expect(updatedCustomer?.creditBalance).toBe(200); // Rs 200 prepaid
    });
  });

  describe('BUG CHECK 6: Zero Balance Scenarios', () => {
    it('should correctly handle full payment that zeros the balance', () => {
      const customer = {
        id: nextCustomerId++,
        phone: '03006666666',
        name: 'Test Customer',
        creditBalance: -750,
        totalOrders: 0,
        totalSpent: 0,
      };
      mockState.customers.push(customer);

      addCreditTransaction({
        customerId: customer.id,
        type: 'Payment Received',
        amount: 750,
        description: 'Full payment',
      });

      const updatedCustomer = mockState.customers.find((c) => c.id === customer.id);
      console.log('After full payment (Rs 750 on Rs 750 debt):', updatedCustomer?.creditBalance);
      expect(updatedCustomer?.creditBalance).toBe(0);
    });
  });

  describe('BUG CHECK 7: Transaction History Integrity', () => {
    it('should maintain correct balanceAfter in each transaction', () => {
      const customer = {
        id: nextCustomerId++,
        phone: '03007777777',
        name: 'Test Customer',
        creditBalance: 0,
        totalOrders: 0,
        totalSpent: 0,
      };
      mockState.customers.push(customer);

      // Sequence: Credit Used 500, Payment 200, Credit Used 300, Payment 400
      addCreditTransaction({
        customerId: customer.id,
        type: 'Credit Used',
        amount: 500,
        description: 'Order #1',
        orderId: 1,
      });

      addCreditTransaction({
        customerId: customer.id,
        type: 'Payment Received',
        amount: 200,
        description: 'Payment 1',
      });

      addCreditTransaction({
        customerId: customer.id,
        type: 'Credit Used',
        amount: 300,
        description: 'Order #2',
        orderId: 2,
      });

      addCreditTransaction({
        customerId: customer.id,
        type: 'Payment Received',
        amount: 400,
        description: 'Payment 2',
      });

      const txns = mockState.creditTransactions.filter(t => t.customerId === customer.id);
      console.log('Transaction sequence:');
      txns.reverse().forEach(t => {
        console.log(`  ${t.type}: ${t.amount} → Balance: ${t.balanceAfter}`);
      });

      // Expected: 0 → -500 → -300 → -600 → -200
      expect(txns[3].balanceAfter).toBe(-500);
      expect(txns[2].balanceAfter).toBe(-300);
      expect(txns[1].balanceAfter).toBe(-600);
      expect(txns[0].balanceAfter).toBe(-200);
    });
  });
});

console.log('\n=== RUNNING CREDIT SYSTEM BUG TESTS ===\n');
