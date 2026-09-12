import assert from 'assert';
import {
  findCustomerByPhone,
  searchCustomers,
  recordCustomerOrder,
  reverseCustomerOrder,
  getCreditTransactions,
  addCreditTransaction,
} from '../lib/crm-store';

console.log('--- Starting Credit Logic Verification ---');

// 1. Search customers with 3-4 digits
const results = searchCustomers('0101');
assert(results.length > 0, 'Should match customer with 0101');
const matched = results[0];
console.log('✓ Found customer by 4 digits:', matched.name, matched.phone, 'Credit:', matched.creditBalance);

// 2. Lookup by phone
const found = findCustomerByPhone('0101');
assert(found !== undefined, 'findCustomerByPhone should match suffix 0101');
console.log('✓ findCustomerByPhone resolved:', found?.phone);

// 3. Record order with credit
const initialBal = matched.creditBalance;
const creditOwed = 150;
const orderNum = 9991;

const updatedCust = recordCustomerOrder({
  orderNumber: orderNum,
  phone: matched.phone,
  total: 500,
  credit: creditOwed,
  items: [{ name: 'Test Pizza', quantity: 2 }],
  orderType: 'takeaway',
  staffName: 'Test Cashier',
});

assert(updatedCust !== undefined, 'Customer must be updated');
assert.strictEqual(
  updatedCust.creditBalance,
  +(initialBal - creditOwed).toFixed(2),
  'Credit balance should decrease by creditOwed (more debt)'
);
console.log('✓ Order with credit recorded. New balance:', updatedCust.creditBalance);

// 4. Verify credit transactions ledger has proper BP-00000 format
const txns = getCreditTransactions();
const latestTxn = txns[0];
assert(latestTxn.orderId === orderNum, 'Txn orderId should match');
assert(latestTxn.description.includes(`BP-09991`), `Description must contain BP-09991, got: ${latestTxn.description}`);
console.log('✓ Credit transaction format verified:', latestTxn.description);

// 5. Test settling credit via addCreditTransaction
const settleTxn = addCreditTransaction({
  customerId: updatedCust.id,
  type: 'Payment Received',
  amount: creditOwed,
  description: `Payment for Order #BP-${String(orderNum).padStart(5, '0')}`,
  orderId: orderNum,
  staffName: 'Admin',
});
assert(settleTxn !== undefined, 'Settlement transaction must succeed');
const settledCust = findCustomerByPhone(matched.phone);
assert.strictEqual(
  settledCust?.creditBalance,
  initialBal,
  'Credit balance should return to initial balance after payment'
);
console.log('✓ Payment settlement in ledger verified. Balance restored to:', settledCust?.creditBalance);

const newPhone = '03999999999';
const newCust = recordCustomerOrder({
  orderNumber: 9992,
  phone: newPhone,
  total: 350,
  credit: 100,
  items: [{ name: 'Test Burger', quantity: 1 }],
  orderType: 'dine-in',
});
assert(newCust !== undefined, 'New customer should be created');
assert.strictEqual(newCust.name, 'Customer ...9999', `Expected Customer ...9999, got ${newCust.name}`);
console.log('✓ Anonymous customer created with clean suffix name:', newCust.name);

// 7. Verify searchCustomers finds 0316
const search0316 = searchCustomers('0316');
assert(search0316.length > 0, 'searchCustomers(0316) should find 03164604708');
assert.strictEqual(search0316[0].phone, '03164604708');
console.log('✓ searchCustomers("0316") matches saved phone:', search0316[0].phone);

console.log('--- ALL CREDIT LOGIC CHECKS PASSED SUCCESSFULLY ---');
