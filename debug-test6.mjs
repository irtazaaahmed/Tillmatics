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
    type: input.type,
    amount: signedDelta,
    balanceAfter: newBalance,
    description: input.description,
  };

  mockState.creditTransactions = [txn, ...mockState.creditTransactions];
  mockState.customers = mockState.customers.map((c) =>
    c.id === customer.id ? { ...c, creditBalance: newBalance } : c,
  );

  return txn;
}

const customer = {
  id: nextCustomerId++,
  phone: '03006666666',
  name: 'Test Customer',
  creditBalance: 0,
};
mockState.customers.push(customer);

console.log('\nStarting balance:', customer.creditBalance);

const txn1 = addCreditTransaction({ customerId: customer.id, type: 'Credit Used', amount: 500, description: 'Order #1' });
console.log('After Credit Used 500:', txn1.balanceAfter, '(expected: -500)');

const txn2 = addCreditTransaction({ customerId: customer.id, type: 'Payment Received', amount: 200, description: 'Payment 1' });
console.log('After Payment 200:', txn2.balanceAfter, '(expected: -300)');

const txn3 = addCreditTransaction({ customerId: customer.id, type: 'Credit Used', amount: 300, description: 'Order #2' });
console.log('After Credit Used 300:', txn3.balanceAfter, '(expected: -600)');

const txn4 = addCreditTransaction({ customerId: customer.id, type: 'Payment Received', amount: 400, description: 'Payment 2' });
console.log('After Payment 400:', txn4.balanceAfter, '(expected: -200)');

console.log('\nTransaction array (newest first):');
mockState.creditTransactions.forEach((t, i) => {
  console.log(`  [${i}] ${t.type} → Balance: ${t.balanceAfter}`);
});

const txns = mockState.creditTransactions.filter(t => t.customerId === customer.id);
console.log('\nReversed (oldest first):');
txns.reverse().forEach((t, i) => {
  console.log(`  [${i}] ${t.type} → Balance: ${t.balanceAfter}`);
});

console.log('\nAccessing by index:');
console.log('txns[0]:', txns[0].type, txns[0].balanceAfter);
console.log('txns[1]:', txns[1].type, txns[1].balanceAfter);
console.log('txns[2]:', txns[2].type, txns[2].balanceAfter);
console.log('txns[3]:', txns[3].type, txns[3].balanceAfter);
