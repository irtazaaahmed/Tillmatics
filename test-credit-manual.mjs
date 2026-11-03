/**
 * Manual Credit System Bug Detection
 * Run with: node test-credit-manual.mjs
 */

const mockState = {
  customers: [],
  creditTransactions: [],
};

let nextCustomerId = 1;
let nextTxnId = 1;

function addCreditTransaction(input) {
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

function assert(condition, message) {
  if (!condition) {
    console.error(`❌ FAIL: ${message}`);
    return false;
  }
  console.log(`✓ PASS: ${message}`);
  return true;
}

function resetState() {
  mockState.customers = [];
  mockState.creditTransactions = [];
  nextCustomerId = 1;
  nextTxnId = 1;
}

console.log('\n=== CREDIT SYSTEM BUG DETECTION ===\n');

let totalTests = 0;
let passedTests = 0;

// TEST 1: Credit Used makes balance negative
console.log('\n📋 TEST 1: Credit Used Sign Convention');
resetState();
const customer1 = {
  id: nextCustomerId++,
  phone: '03001111111',
  name: 'Test Customer',
  creditBalance: 0,
};
mockState.customers.push(customer1);

addCreditTransaction({
  customerId: customer1.id,
  type: 'Credit Used',
  amount: 500,
  description: 'Order #1 credited',
  orderId: 1,
});

const updated1 = mockState.customers.find((c) => c.id === customer1.id);
console.log(`  Initial balance: 0`);
console.log(`  After Credit Used Rs 500: ${updated1.creditBalance}`);
totalTests++;
if (assert(updated1.creditBalance === -500, 'Balance should be -500 (customer owes money)')) passedTests++;

// TEST 2: Payment Received reduces debt
console.log('\n📋 TEST 2: Payment Received Sign Convention');
resetState();
const customer2 = {
  id: nextCustomerId++,
  phone: '03002222222',
  name: 'Test Customer',
  creditBalance: -500,
};
mockState.customers.push(customer2);

addCreditTransaction({
  customerId: customer2.id,
  type: 'Payment Received',
  amount: 300,
  description: 'Partial payment',
});

const updated2 = mockState.customers.find((c) => c.id === customer2.id);
console.log(`  Initial balance: -500 (owes Rs 500)`);
console.log(`  After Payment Received Rs 300: ${updated2.creditBalance}`);
totalTests++;
if (assert(updated2.creditBalance === -200, 'Balance should be -200 (debt reduced)')) passedTests++;

// TEST 3: Dynamic Conversion Flow
console.log('\n📋 TEST 3: Dynamic UNPAID→CREDITED Conversion');
resetState();
const customer3 = {
  id: nextCustomerId++,
  phone: '03003333333',
  name: 'Test Customer',
  creditBalance: 0,
};
mockState.customers.push(customer3);

console.log(`  Step 1: UNPAID order created (no transaction)`);
console.log(`  Step 2: Convert in Order History - write Credit Used`);
addCreditTransaction({
  customerId: customer3.id,
  type: 'Credit Used',
  amount: 1000,
  description: 'Order #1 converted to credit',
  orderId: 1,
});

let updated3 = mockState.customers.find((c) => c.id === customer3.id);
console.log(`    After Credit Used Rs 1000: ${updated3.creditBalance}`);
totalTests++;
if (assert(updated3.creditBalance === -1000, 'Balance should be -1000 after conversion')) passedTests++;

console.log(`  Step 3: Apply payment - write Payment Received`);
addCreditTransaction({
  customerId: customer3.id,
  type: 'Payment Received',
  amount: 600,
  description: 'Order #1 credit settled',
  orderId: 1,
});

updated3 = mockState.customers.find((c) => c.id === customer3.id);
console.log(`    After Payment Received Rs 600: ${updated3.creditBalance}`);
totalTests++;
if (assert(updated3.creditBalance === -400, 'Balance should be -400 (Rs 400 still owed)')) passedTests++;
totalTests++;
if (assert(mockState.creditTransactions.length === 2, 'Should have 2 transactions')) passedTests++;

// TEST 4: Overpayment creates prepaid credit
console.log('\n📋 TEST 4: Overpayment Handling');
resetState();
const customer4 = {
  id: nextCustomerId++,
  phone: '03004444444',
  name: 'Test Customer',
  creditBalance: -500,
};
mockState.customers.push(customer4);

addCreditTransaction({
  customerId: customer4.id,
  type: 'Payment Received',
  amount: 700,
  description: 'Overpayment',
});

const updated4 = mockState.customers.find((c) => c.id === customer4.id);
console.log(`  Initial balance: -500 (owes Rs 500)`);
console.log(`  After Payment Rs 700: ${updated4.creditBalance}`);
totalTests++;
if (assert(updated4.creditBalance === 200, 'Balance should be +200 (prepaid credit)')) passedTests++;

// TEST 5: Full payment zeros balance
console.log('\n📋 TEST 5: Full Payment (Zero Balance)');
resetState();
const customer5 = {
  id: nextCustomerId++,
  phone: '03005555555',
  name: 'Test Customer',
  creditBalance: -750,
};
mockState.customers.push(customer5);

addCreditTransaction({
  customerId: customer5.id,
  type: 'Payment Received',
  amount: 750,
  description: 'Full payment',
});

const updated5 = mockState.customers.find((c) => c.id === customer5.id);
console.log(`  Initial balance: -750`);
console.log(`  After Payment Rs 750: ${updated5.creditBalance}`);
totalTests++;
if (assert(updated5.creditBalance === 0, 'Balance should be 0 (fully paid)')) passedTests++;

// TEST 6: Transaction sequence integrity
console.log('\n📋 TEST 6: Transaction History Integrity');
resetState();
const customer6 = {
  id: nextCustomerId++,
  phone: '03006666666',
  name: 'Test Customer',
  creditBalance: 0,
};
mockState.customers.push(customer6);

addCreditTransaction({ customerId: customer6.id, type: 'Credit Used', amount: 500, description: 'Order #1', orderId: 1 });
addCreditTransaction({ customerId: customer6.id, type: 'Payment Received', amount: 200, description: 'Payment 1' });
addCreditTransaction({ customerId: customer6.id, type: 'Credit Used', amount: 300, description: 'Order #2', orderId: 2 });
addCreditTransaction({ customerId: customer6.id, type: 'Payment Received', amount: 400, description: 'Payment 2' });

const txns = mockState.creditTransactions.filter(t => t.customerId === customer6.id);
console.log(`  Transaction sequence:`);
txns.reverse().forEach(t => {
  console.log(`    ${t.type.padEnd(20)} ${String(t.amount).padStart(6)} → Balance: ${t.balanceAfter}`);
});

// Expected: 0 → -500 → -300 → -600 → -200
totalTests++;
if (assert(txns[3].balanceAfter === -500, 'After txn 1: -500')) passedTests++;
totalTests++;
if (assert(txns[2].balanceAfter === -300, 'After txn 2: -300')) passedTests++;
totalTests++;
if (assert(txns[1].balanceAfter === -600, 'After txn 3: -600')) passedTests++;
totalTests++;
if (assert(txns[0].balanceAfter === -200, 'After txn 4: -200')) passedTests++;

// SUMMARY
console.log('\n' + '='.repeat(50));
console.log(`RESULTS: ${passedTests}/${totalTests} tests passed`);
if (passedTests === totalTests) {
  console.log('✅ ALL TESTS PASSED - No bugs detected in credit logic');
} else {
  console.log(`❌ ${totalTests - passedTests} BUGS FOUND`);
}
console.log('='.repeat(50) + '\n');

process.exit(passedTests === totalTests ? 0 : 1);
