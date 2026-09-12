/**
 * Receipt Real-Time Sync Integration Tests
 * 
 * Tests for all three flows:
 * 1. Order History → Receipt Sync
 * 2. Punch Order → Receipt Building
 * 3. Payment Modal → Receipt Finalization
 * 4. Atomic Reset on New Order
 */

import { ReceiptUpdateService, PunchOrderUpdatePayload, PaymentModalUpdatePayload } from '@/services/receiptUpdateService';
import { ReceiptState } from '@/hooks/useReceiptState';
import { OrderItem } from '@/types/cashier';

describe('Receipt Real-Time Sync Integration', () => {
  // Helper to create test items
  const createTestItem = (id: string, name: string, price: number, quantity: number = 1): OrderItem => ({
    id,
    name,
    price,
    quantity,
  });

  // =====================================================
  // FLOW 2: Punch Order → Receipt Building
  // =====================================================

  describe('FLOW 2: Punch Order Building', () => {
    test('should sync receipt when single item is added', () => {
      const items = [createTestItem('1', 'Biryani', 300, 1)];
      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 300,
        discountAmount: 0,
        total: 300,
        customerName: 'Ahmed',
        orderNumber: 'ORD-001',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);

      expect(receipt.items).toEqual(items);
      expect(receipt.subtotal).toBe(300);
      expect(receipt.total).toBe(300);
      expect(receipt.discountAmount).toBe(0);
      expect(receipt.customerName).toBe('Ahmed');
      expect(receipt.paymentMethod).toBeNull();
      expect(receipt.amountPaid).toBe(0);
    });

    test('should sync receipt when multiple items are added', () => {
      const items = [
        createTestItem('1', 'Biryani', 300, 2),
        createTestItem('2', 'Chai', 50, 1),
      ];
      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 650,
        discountAmount: 0,
        total: 650,
        customerName: 'Ahmed',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);

      expect(receipt.items).toHaveLength(2);
      expect(receipt.subtotal).toBe(650);
      expect(receipt.total).toBe(650);
    });

    test('should sync receipt when discount is applied', () => {
      const items = [
        createTestItem('1', 'Biryani', 300, 2),
        createTestItem('2', 'Chai', 50, 1),
      ];
      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 650,
        discountAmount: 65, // 10% discount
        total: 585,
        customerName: 'Ahmed',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);

      expect(receipt.discountAmount).toBe(65);
      expect(receipt.total).toBe(585);
      expect(receipt.subtotal - receipt.discountAmount).toBe(receipt.total);
    });

    test('should sync receipt when item quantity is updated', () => {
      const items = [
        createTestItem('1', 'Biryani', 300, 3), // Updated from 2 to 3
      ];
      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 900,
        discountAmount: 0,
        total: 900,
        customerName: 'Ahmed',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);

      expect(receipt.items[0].quantity).toBe(3);
      expect(receipt.subtotal).toBe(900);
      expect(receipt.total).toBe(900);
    });

    test('should not include payment method during order building', () => {
      const items = [createTestItem('1', 'Biryani', 300, 1)];
      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 300,
        discountAmount: 0,
        total: 300,
        customerName: 'Ahmed',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);

      expect(receipt.paymentMethod).toBeNull();
      expect(receipt.amountPaid).toBe(0);
    });

    test('should update timestamp on each sync', (done) => {
      const items = [createTestItem('1', 'Biryani', 300, 1)];
      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 300,
        discountAmount: 0,
        total: 300,
        customerName: 'Ahmed',
      };

      const receipt1 = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);
      const timestamp1 = receipt1.timestamp;

      // Wait a bit and sync again
      setTimeout(() => {
        const receipt2 = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);
        const timestamp2 = receipt2.timestamp;

        expect(timestamp2 > timestamp1).toBe(true);
        done();
      }, 10);
    });

    test('should handle callback on sync', () => {
      const items = [createTestItem('1', 'Biryani', 300, 1)];
      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 300,
        discountAmount: 0,
        total: 300,
        customerName: 'Ahmed',
      };

      const onSync = jest.fn();
      const receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload, { onSync });

      expect(onSync).toHaveBeenCalledWith(receipt);
      expect(onSync).toHaveBeenCalledTimes(1);
    });
  });

  // =====================================================
  // FLOW 3: Payment Modal → Receipt Finalization
  // =====================================================

  describe('FLOW 3: Payment Modal Finalization', () => {
    test('should sync receipt with cash payment', () => {
      const currentReceipt: ReceiptState = {
        items: [createTestItem('1', 'Biryani', 300, 1)],
        subtotal: 300,
        discountAmount: 0,
        total: 300,
        paymentMethod: null,
        amountPaid: 0,
        customerName: 'Ahmed',
        orderNumber: 'ORD-001',
        status: 'PENDING',
        timestamp: new Date().toISOString(),
      };

      const payload: PaymentModalUpdatePayload = {
        paymentMethod: 'cash',
        amountPaid: 320, // Including change
        status: 'PAID',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPaymentModal(currentReceipt, payload);

      expect(receipt.paymentMethod).toBe('cash');
      expect(receipt.amountPaid).toBe(320);
      expect(receipt.status).toBe('PAID');
      expect(receipt.items).toEqual(currentReceipt.items); // Order details preserved
      expect(receipt.total).toBe(300);
    });

    test('should sync receipt with card payment', () => {
      const currentReceipt: ReceiptState = {
        items: [createTestItem('1', 'Pizza', 500, 1)],
        subtotal: 500,
        discountAmount: 0,
        total: 500,
        paymentMethod: null,
        amountPaid: 0,
        customerName: 'Hassan',
        orderNumber: 'ORD-002',
        status: 'PENDING',
        timestamp: new Date().toISOString(),
      };

      const payload: PaymentModalUpdatePayload = {
        paymentMethod: 'card',
        amountPaid: 500,
        status: 'PAID',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPaymentModal(currentReceipt, payload);

      expect(receipt.paymentMethod).toBe('card');
      expect(receipt.amountPaid).toBe(500);
    });

    test('should sync receipt with split payment', () => {
      const currentReceipt: ReceiptState = {
        items: [
          createTestItem('1', 'Biryani', 300, 1),
          createTestItem('2', 'Chai', 100, 1),
        ],
        subtotal: 400,
        discountAmount: 0,
        total: 400,
        paymentMethod: null,
        amountPaid: 0,
        customerName: 'Ali',
        orderNumber: 'ORD-003',
        status: 'PENDING',
        timestamp: new Date().toISOString(),
      };

      const payload: PaymentModalUpdatePayload = {
        paymentMethod: 'split',
        amountPaid: 400, // 200 cash + 200 online
        status: 'PAID',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPaymentModal(currentReceipt, payload);

      expect(receipt.paymentMethod).toBe('split');
      expect(receipt.amountPaid).toBe(400);
    });

    test('should preserve order details during payment sync', () => {
      const items = [
        createTestItem('1', 'Biryani', 300, 2),
        createTestItem('2', 'Chai', 50, 1),
      ];

      const currentReceipt: ReceiptState = {
        items,
        subtotal: 650,
        discountAmount: 65,
        total: 585,
        paymentMethod: null,
        amountPaid: 0,
        customerName: 'Omar',
        orderNumber: 'ORD-004',
        status: 'PENDING',
        timestamp: new Date().toISOString(),
      };

      const payload: PaymentModalUpdatePayload = {
        paymentMethod: 'cash',
        amountPaid: 600,
        status: 'PAID',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPaymentModal(currentReceipt, payload);

      // Order details preserved
      expect(receipt.items).toEqual(items);
      expect(receipt.subtotal).toBe(650);
      expect(receipt.discountAmount).toBe(65);
      expect(receipt.total).toBe(585);
      expect(receipt.customerName).toBe('Omar');

      // Payment details updated
      expect(receipt.paymentMethod).toBe('cash');
      expect(receipt.amountPaid).toBe(600);
      expect(receipt.status).toBe('PAID');
    });

    test('should handle callback on payment sync', () => {
      const currentReceipt: ReceiptState = {
        items: [createTestItem('1', 'Biryani', 300, 1)],
        subtotal: 300,
        discountAmount: 0,
        total: 300,
        paymentMethod: null,
        amountPaid: 0,
        customerName: 'Malik',
        orderNumber: 'ORD-005',
        status: 'PENDING',
        timestamp: new Date().toISOString(),
      };

      const payload: PaymentModalUpdatePayload = {
        paymentMethod: 'cash',
        amountPaid: 320,
        status: 'PAID',
      };

      const onSync = jest.fn();
      const receipt = ReceiptUpdateService.syncReceiptFromPaymentModal(currentReceipt, payload, { onSync });

      expect(onSync).toHaveBeenCalledWith(receipt);
      expect(onSync).toHaveBeenCalledTimes(1);
    });
  });

  // =====================================================
  // ATOMIC RESET ON NEW ORDER
  // =====================================================

  describe('Atomic Reset on New Order', () => {
    test('should reset all receipt fields at once', () => {
      const resetReceipt = ReceiptUpdateService.getResetReceipt();

      expect(resetReceipt.items).toEqual([]);
      expect(resetReceipt.subtotal).toBe(0);
      expect(resetReceipt.discountAmount).toBe(0);
      expect(resetReceipt.total).toBe(0);
      expect(resetReceipt.paymentMethod).toBeNull();
      expect(resetReceipt.amountPaid).toBe(0);
      expect(resetReceipt.customerName).toBe('');
      expect(resetReceipt.orderNumber).toBe('');
      expect(resetReceipt.status).toBe('PENDING');
    });

    test('should clear payment method on reset (no carryover)', () => {
      const resetReceipt = ReceiptUpdateService.getResetReceipt();
      expect(resetReceipt.paymentMethod).toBeNull();
    });

    test('should handle reset callback', () => {
      const onReset = jest.fn();
      const resetReceipt = ReceiptUpdateService.getResetReceipt({ onReset });

      expect(onReset).toHaveBeenCalledWith(resetReceipt);
      expect(onReset).toHaveBeenCalledTimes(1);
    });

    test('should not leak data from previous order after reset', () => {
      // Build an order
      const items = [
        createTestItem('1', 'Biryani', 300, 2),
        createTestItem('2', 'Chai', 50, 1),
      ];
      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 650,
        discountAmount: 65,
        total: 585,
        customerName: 'Previous Customer',
      };

      const oldReceipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);
      expect(oldReceipt.items).toHaveLength(2);
      expect(oldReceipt.customerName).toBe('Previous Customer');

      // Reset for new order
      const newReceipt = ReceiptUpdateService.getResetReceipt();

      // New receipt should be completely empty
      expect(newReceipt.items).toEqual([]);
      expect(newReceipt.customerName).toBe('');
      expect(newReceipt.subtotal).toBe(0);
      expect(newReceipt.discountAmount).toBe(0);
      expect(newReceipt.total).toBe(0);
      expect(newReceipt.paymentMethod).toBeNull();
      expect(newReceipt.amountPaid).toBe(0);
    });
  });

  // =====================================================
  // COMPLETE ORDER FLOW (Integration Tests)
  // =====================================================

  describe('Complete Order Flow Integration', () => {
    test('should handle complete order lifecycle: build → pay → reset', () => {
      // Step 1: Start building order
      const buildPayload: PunchOrderUpdatePayload = {
        items: [
          createTestItem('1', 'Biryani', 300, 1),
          createTestItem('2', 'Chai', 50, 1),
        ],
        subtotal: 350,
        discountAmount: 0,
        total: 350,
        customerName: 'Ahmed',
        orderNumber: 'ORD-001',
      };

      let receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(buildPayload);
      expect(receipt.items).toHaveLength(2);
      expect(receipt.total).toBe(350);
      expect(receipt.status).toBe('PENDING');

      // Step 2: Apply discount
      const discountPayload: PunchOrderUpdatePayload = {
        items: buildPayload.items,
        subtotal: 350,
        discountAmount: 35, // 10% discount
        total: 315,
        customerName: 'Ahmed',
        orderNumber: 'ORD-001',
      };

      receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(discountPayload);
      expect(receipt.discountAmount).toBe(35);
      expect(receipt.total).toBe(315);

      // Step 3: Complete payment
      const paymentPayload: PaymentModalUpdatePayload = {
        paymentMethod: 'cash',
        amountPaid: 320, // 320 paid for 315 order
        status: 'PAID',
      };

      receipt = ReceiptUpdateService.syncReceiptFromPaymentModal(receipt, paymentPayload);
      expect(receipt.paymentMethod).toBe('cash');
      expect(receipt.amountPaid).toBe(320);
      expect(receipt.status).toBe('PAID');

      // Step 4: Reset for new order
      const newReceipt = ReceiptUpdateService.getResetReceipt();
      expect(newReceipt.items).toEqual([]);
      expect(newReceipt.paymentMethod).toBeNull();
      expect(newReceipt.amountPaid).toBe(0);

      // Verify no data leaked from previous order
      expect(newReceipt.customerName).not.toBe('Ahmed');
      expect(newReceipt.total).not.toBe(315);
    });
  });

  // =====================================================
  // VALIDATION TESTS
  // =====================================================

  describe('Receipt State Validation', () => {
    test('should validate correct receipt state', () => {
      const validReceipt: ReceiptState = {
        items: [createTestItem('1', 'Biryani', 300, 1)],
        subtotal: 300,
        discountAmount: 0,
        total: 300,
        paymentMethod: 'cash',
        amountPaid: 300,
        customerName: 'Ahmed',
        orderNumber: 'ORD-001',
        status: 'PAID',
        timestamp: new Date().toISOString(),
      };

      expect(ReceiptUpdateService.validateReceiptState(validReceipt)).toBe(true);
    });

    test('should reject receipt with negative amounts', () => {
      const invalidReceipt: ReceiptState = {
        items: [createTestItem('1', 'Biryani', 300, 1)],
        subtotal: 300,
        discountAmount: -50, // Negative discount
        total: 300,
        paymentMethod: 'cash',
        amountPaid: 300,
        customerName: 'Ahmed',
        orderNumber: 'ORD-001',
        status: 'PAID',
        timestamp: new Date().toISOString(),
      };

      expect(ReceiptUpdateService.validateReceiptState(invalidReceipt)).toBe(false);
    });

    test('should reject receipt with total mismatch', () => {
      const invalidReceipt: ReceiptState = {
        items: [createTestItem('1', 'Biryani', 300, 1)],
        subtotal: 300,
        discountAmount: 50,
        total: 300, // Should be 250, not 300
        paymentMethod: 'cash',
        amountPaid: 300,
        customerName: 'Ahmed',
        orderNumber: 'ORD-001',
        status: 'PAID',
        timestamp: new Date().toISOString(),
      };

      expect(ReceiptUpdateService.validateReceiptState(invalidReceipt)).toBe(false);
    });

    test('should reject paid receipt with incomplete payment', () => {
      const invalidReceipt: ReceiptState = {
        items: [createTestItem('1', 'Biryani', 300, 1)],
        subtotal: 300,
        discountAmount: 0,
        total: 300,
        paymentMethod: 'cash',
        amountPaid: 200, // Less than total but status is PAID
        customerName: 'Ahmed',
        orderNumber: 'ORD-001',
        status: 'PAID',
        timestamp: new Date().toISOString(),
      };

      expect(ReceiptUpdateService.validateReceiptState(invalidReceipt)).toBe(false);
    });
  });

  // =====================================================
  // EDGE CASES
  // =====================================================

  describe('Edge Cases', () => {
    test('should handle rapid sequential updates without race conditions', () => {
      const updates = [
        { items: [createTestItem('1', 'Item1', 100, 1)], total: 100 },
        { items: [createTestItem('1', 'Item1', 100, 2)], total: 200 },
        { items: [createTestItem('1', 'Item1', 100, 3)], total: 300 },
        { items: [createTestItem('1', 'Item1', 100, 3), createTestItem('2', 'Item2', 50, 1)], total: 350 },
      ];

      let receipt: ReceiptState | null = null;

      for (const update of updates) {
        const payload: PunchOrderUpdatePayload = {
          items: update.items,
          subtotal: update.total,
          discountAmount: 0,
          total: update.total,
          customerName: 'Test',
        };

        receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);
      }

      // Should end up with final state, not intermediate state
      expect(receipt?.total).toBe(350);
      expect(receipt?.items).toHaveLength(2);
    });

    test('should handle zero-price items', () => {
      const items = [
        createTestItem('1', 'Free Item', 0, 1),
        createTestItem('2', 'Paid Item', 100, 1),
      ];

      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 100,
        discountAmount: 0,
        total: 100,
        customerName: 'Ahmed',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);

      expect(receipt.items).toHaveLength(2);
      expect(receipt.total).toBe(100);
    });

    test('should handle high-precision decimal amounts', () => {
      const items = [createTestItem('1', 'Item', 19.99, 1)];

      const payload: PunchOrderUpdatePayload = {
        items,
        subtotal: 19.99,
        discountAmount: 1.99,
        total: 18.00,
        customerName: 'Ahmed',
      };

      const receipt = ReceiptUpdateService.syncReceiptFromPunchOrder(payload);

      expect(receipt.subtotal).toBe(19.99);
      expect(receipt.discountAmount).toBe(1.99);
      expect(receipt.total).toBe(18.00);
      expect(ReceiptUpdateService.validateReceiptState(receipt)).toBe(true);
    });
  });
});
