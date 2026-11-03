# Dynamic Credit Conversion - Test Guide

This guide walks through testing the dynamic credit system where UNPAID orders convert to CREDITED when paid through Order History.

## What Was Implemented

### Order Creation (Cashier Screen)
- **Credit Button**: Creates order with `credit = total`, writes "Credit Used" to ledger, shows blue CREDITED badge
- **Pay Now (no amount)**: Creates order with `credit = 0`, NO ledger entry, shows red UNPAID badge

### Order History Payment Modal
- **Dynamic Conversion**: When paying an UNPAID order (credit=0) that has a customer phone:
  1. Sets `credit = pendingAmount` and `originalCredit = pendingAmount`
  2. Writes "Credit Used" transaction to ledger
  3. Applies payment and writes "Payment Received" transaction
  4. Order changes from red UNPAID badge to blue CREDITED badge
  5. Receipt shows credit lines after conversion

## Test Procedure

### Test 1: Create UNPAID Order

1. **Login as Cashier** (PIN: 111111)

2. **Add Customer with Phone**
   - Click "Customer" button
   - Enter name: "Test Customer"
   - Enter phone: "03001234567"

3. **Add Product to Cart**
   - Click any product (e.g., Espresso)
   - Verify it appears in cart

4. **Create UNPAID Order**
   - Click "Checkout"
   - Payment modal opens
   - **DO NOT enter any amount** in the cash field
   - Click "Pay Now" button
   - Order is created

5. **Verify UNPAID Status**
   - Order appears in right panel history
   - Should show **red UNPAID badge** (not blue CREDITED)
   - Note the order number (e.g., BP-00001)

### Test 2: Verify Receipt (UNPAID)

1. **View Receipt**
   - Click on the order in history panel
   - Drawer opens on right
   - Click "View Receipt" button

2. **Check Receipt Content**
   - Should show payment details
   - **Should NOT show any credit lines** (no "Credit Used", no "Total Credit Balance")
   - Status should be UNPAID
   - Click outside to close

### Test 3: Check Credit Ledger (Before Conversion)

1. **Logout and Login as Admin** (PIN: 999999)

2. **Open Credit Ledger**
   - Click "CRM" in sidebar
   - Click "Credit Ledger" tab

3. **Verify NO Transactions**
   - Search for customer phone: 03001234567
   - **Should show NO transactions** for this order yet
   - Credit balance should be 0

### Test 4: Convert UNPAID to CREDITED

1. **Open Order History**
   - Click "Order History" in sidebar
   - Find the order (BP-00001)
   - Should show **red UNPAID badge** in table

2. **Click Order Row**
   - Order drawer opens on right
   - Shows order details
   - Shows pending amount

3. **Pay Through Order History**
   - Click "PAY NOW" button in drawer
   - Payment modal opens
   - **DO NOT enter any amount** (or enter partial amount)
   - Click "Pay Now" to submit

4. **Verify CREDITED Status**
   - Modal closes
   - Order in table should now show **blue CREDITED badge** (changed from red UNPAID)
   - Drawer should update to show credit information

### Test 5: Verify Credit Ledger (After Conversion)

1. **Return to Credit Ledger**
   - Click "CRM" → "Credit Ledger"
   - Search for customer: 03001234567

2. **Verify TWO Transactions**
   - **Transaction 1**: "Credit Used" - amount equals original order total
     - Description: "Order #[number] converted to credit in Order History"
   - **Transaction 2**: "Payment Received" - amount equals payment received
     - Description: "Order #[number] credit settled in Order History"

3. **Check Credit Balance**
   - Customer's credit balance should reflect remaining unpaid amount
   - If full payment: balance = 0
   - If partial payment: balance = (total - payment)

### Test 6: Verify Receipt (After Conversion)

1. **Return to Order History**
   - Click "Order History"
   - Find the same order
   - Click to open drawer

2. **View Receipt**
   - Click "View Receipt"
   - **Receipt should now show credit lines**:
     - "Credit Used: Rs [amount]"
     - "Credit Paid: Rs [amount]"
     - "Total Credit Balance: Rs [remaining]"

3. **Verify Receipt Status**
   - If fully paid: status shows PAID
   - If partially paid: status shows PARTIAL, remaining amount displayed

## Expected Results Summary

### Before Payment in Order History
- ✓ Order shows red UNPAID badge
- ✓ Receipt has NO credit lines
- ✓ Credit Ledger has NO transactions for this order
- ✓ Order.credit = 0

### After Payment in Order History
- ✓ Order shows blue CREDITED badge (converted dynamically)
- ✓ Receipt shows credit lines with amounts
- ✓ Credit Ledger shows TWO transactions:
  - "Credit Used" (conversion)
  - "Payment Received" (settlement)
- ✓ Order.credit = remaining amount
- ✓ Order.originalCredit = total amount
- ✓ Order.paidCredit = payment amount

## Code Changes

Modified `components/operations/order-history.tsx` - `settlePayment` function (lines ~196-280):

1. **Detection Logic** (after line 223):
   ```typescript
   const wasUnpaidNoCredit = target && target.status === 'UNPAID' && (target.credit == null || target.credit === 0);
   const phone = target ? ((target as any).customerPhone || ...) : null;
   ```

2. **Pre-Payment Conversion** (writes "Credit Used" to ledger):
   ```typescript
   if (wasUnpaidNoCredit && phone && pendingOf > 0) {
     addCreditTransaction({
       type: 'Credit Used',
       amount: pendingOf,
       description: `Order #${target.orderNumber} converted to credit in Order History`,
       ...
     });
   }
   ```

3. **Order Update** (sets credit fields):
   ```typescript
   const needsConversion = wasUnpaidNoCredit && phone && pendingOf > 0;
   const settled = {
     ...o,
     credit: needsConversion ? remaining : (o.credit != null ? remaining : undefined),
     originalCredit: needsConversion ? pendingOf : (o as any).originalCredit,
     paidCredit: ((o.paidCredit as number) ?? 0) + (needsConversion || o.credit != null ? applied : 0),
   };
   ```

4. **Post-Payment Transaction** (writes "Payment Received"):
   ```typescript
   const hadOrGotCredit = (target && target.credit != null && target.credit > 0) || wasUnpaidNoCredit;
   if (target && hadOrGotCredit && applied > 0 && phone) {
     addCreditTransaction({
       type: 'Payment Received',
       amount: applied,
       ...
     });
   }
   ```

## Notes

- **Phone Number Required**: Conversion only works for orders with a customer phone (credit ledger tracks dues per customer)
- **FIFO Settlement**: When using "Pay Bill" in customer drawer, oldest credit orders are settled first
- **Receipt Paths**: Changes affect all three receipt displays:
  1. Direct printer (ESC/POS)
  2. Settings preview
  3. On-screen display in order drawer
- **Badge Logic**: Blue CREDITED badge shows when `status === 'UNPAID' && (credit > 0 || paidCredit > 0 || paymentMethod === 'credit')`
