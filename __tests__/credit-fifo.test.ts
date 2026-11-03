import assert from 'node:assert/strict';
import {
  allocatePaymentToFifo,
  settleCustomerBill,
  upsertCustomer,
  getCreditTransactions,
  type FifoOrder,
} from '../lib/crm-store.ts';

console.log('Running credit-fifo self-check...');

const baseOrders: FifoOrder[] = [
  {
    orderNumber: 101,
    createdAt: 1000,
    status: 'UNPAID',
    customerPhone: '03001234567',
    total: 1000,
    credit: 1000,
  },
  {
    orderNumber: 102,
    createdAt: 2000,
    status: 'UNPAID',
    customerPhone: '03001234567',
    total: 2000,
    credit: 2000,
  },
  {
    orderNumber: 103,
    createdAt: 3000,
    status: 'UNPAID',
    customerPhone: '03001234567',
    total: 3000,
    credit: 3000,
  },
  {
    orderNumber: 104,
    createdAt: 4000,
    status: 'UNPAID',
    customerPhone: '03119999999', // Different customer
    total: 500,
    credit: 500,
  },
];

// Test 1: FIFO partial settlement (4000 applied across 1000, 2000, 3000)
{
  const res = allocatePaymentToFifo(baseOrders, '03001234567', 4000);
  assert.equal(res.allocations.length, 3, 'Should settle across 3 orders');
  assert.equal(res.excess, 0, 'Excess should be 0');

  const o1 = res.updatedOrders.find((o) => o.orderNumber === 101);
  const o2 = res.updatedOrders.find((o) => o.orderNumber === 102);
  const o3 = res.updatedOrders.find((o) => o.orderNumber === 103);
  const o4 = res.updatedOrders.find((o) => o.orderNumber === 104);

  assert.equal(o1?.status, 'PAID', 'Order 101 should be PAID');
  assert.equal(o1?.credit, 0, 'Order 101 credit should be 0');
  assert.equal(o1?.paidCredit, 1000, 'Order 101 paidCredit should be 1000');

  assert.equal(o2?.status, 'PAID', 'Order 102 should be PAID');
  assert.equal(o2?.credit, 0, 'Order 102 credit should be 0');
  assert.equal(o2?.paidCredit, 2000, 'Order 102 paidCredit should be 2000');

  assert.equal(o3?.status, 'PARTIAL', 'Order 103 should be PARTIAL');
  assert.equal(o3?.credit, 2000, 'Order 103 remaining credit should be 2000');
  assert.equal(o3?.paidCredit, 1000, 'Order 103 paidCredit should be 1000');

  assert.equal(o4?.status, 'UNPAID', 'Other customer order 104 must remain UNPAID');
  assert.equal(o4?.credit, 500, 'Other customer order 104 credit must be untouched');
}

// Test 2: Overpayment (7000 applied to 6000 owed)
{
  const res = allocatePaymentToFifo(baseOrders, '03001234567', 7000);
  assert.equal(res.excess, 1000, 'Excess should be 1000');

  const o1 = res.updatedOrders.find((o) => o.orderNumber === 101);
  const o2 = res.updatedOrders.find((o) => o.orderNumber === 102);
  const o3 = res.updatedOrders.find((o) => o.orderNumber === 103);

  assert.equal(o1?.status, 'PAID');
  assert.equal(o2?.status, 'PAID');
  assert.equal(o3?.status, 'PAID');
  assert.equal(o3?.credit, 0);
  assert.equal(o3?.paidCredit, 3000);
}

// Test 3: Zero or negative payment
{
  const resZero = allocatePaymentToFifo(baseOrders, '03001234567', 0);
  assert.equal(resZero.allocations.length, 0);
  assert.equal(resZero.excess, 0);

  const resNeg = allocatePaymentToFifo(baseOrders, '03001234567', -50);
  assert.equal(resNeg.allocations.length, 0);
  assert.equal(resNeg.excess, 0);
}

// Test 4: settleCustomerBill — FIFO allocation + ledger rows in one call
{
  const cust = upsertCustomer({ phone: '03001234567', name: 'FIFO Tester' });
  const res = settleCustomerBill({
    customerId: cust.id,
    orders: baseOrders,
    amount: 4000,
    staffName: 'Tester',
    description: 'Bill payment (test)',
  });
  assert.equal(res.settled, true, 'Should settle');
  assert.equal(res.result.allocations.length, 3, 'FIFO across 3 orders');

  const o1 = res.result.updatedOrders.find((o) => o.orderNumber === 101);
  const o3 = res.result.updatedOrders.find((o) => o.orderNumber === 103);
  assert.equal(o1?.status, 'PAID', 'Oldest order cleared first');
  assert.equal(o3?.status, 'PARTIAL', 'Newest order left partial');
  assert.equal(o3?.credit, 2000, 'Remaining credit on partial order');

  const txns = getCreditTransactions().filter((t) => t.customerId === cust.id);
  assert.equal(txns.length, 1, 'Exactly one ledger row for an exact payment');
  assert.equal(txns[0].type, 'Payment Received');
  assert.ok(txns[0].description.includes('#101'), 'Ledger row lists settled orders');
}

// Test 5: settleCustomerBill — overpayment excess becomes prepaid credit
{
  const cust = upsertCustomer({ phone: '03001234567' }); // same debtor as test 4
  const before = getCreditTransactions().filter((t) => t.customerId === cust.id).length;
  const res = settleCustomerBill({ customerId: cust.id, orders: baseOrders, amount: 7000 });
  assert.equal(res.settled, true);
  assert.equal(res.result.excess, 1000, 'Excess over the 6000 owed');
  res.result.updatedOrders.forEach((o) => {
    if (o.orderNumber !== 104) assert.equal(o.status, 'PAID', 'All debtor orders cleared');
  });
  const txns = getCreditTransactions().filter((t) => t.customerId === cust.id);
  assert.equal(txns.length, before + 2, 'Payment Received + excess Credit Added');
  assert.equal(txns[0].type, 'Credit Added', 'Newest row is the excess credit');
  assert.equal(txns[1].type, 'Payment Received');
}

// Test 6: settleCustomerBill — payment with nothing owed is balance-only credit
{
  const cust = upsertCustomer({ phone: '03007777777', name: 'Excess Tester' });
  const res = settleCustomerBill({ customerId: cust.id, orders: baseOrders, amount: 500 });
  assert.equal(res.settled, false, 'No orders for this phone — nothing settled');
  const txns = getCreditTransactions().filter((t) => t.customerId === cust.id);
  assert.equal(txns.length, 1);
  assert.equal(txns[0].type, 'Credit Added', 'Payment without outstanding orders is prepaid credit');
}

console.log('✓ All credit-fifo tests passed successfully!');
