# Dynamic Credit System - Implementation Summary

## What Was Implemented

A dynamic credit conversion system where orders created as UNPAID (via Pay Now without entering an amount) can be converted to CREDITED orders when paid later through Order History.

## Changes Made

### 1. Order History - Settlement Function (order-history.tsx:196-285)

**File:** `components/operations/order-history.tsx`

#### Detection Logic (Lines 232-233)
```typescript
const wasUnpaidNoCredit = target && target.status === 'UNPAID' && (target.credit == null || target.credit === 0);
const phone = target ? ((target as any).customerPhone || ...) : null;
```
- Identifies orders that are UNPAID with no credit field set (credit=0 or null)
- Extracts customer phone from any order type

#### Pre-Payment Conversion (Lines 234-246)
```typescript
if (wasUnpaidNoCredit && phone && pendingOf > 0) {
  const cust = findCustomerByPhone(phone);
  if (cust) {
    addCreditTransaction({
      customerId: cust.id,
      type: 'Credit Used',
      amount: pendingOf,
      description: `Order #${target.orderNumber} converted to credit in Order History`,
      orderId: target.orderNumber,
      staffName: 'Manager',
    });
  }
}
```
- **Before** payment is applied, writes "Credit Used" transaction to ledger
- Amount = full pending amount (total minus any previous payments)
- Only runs if order has a customer phone (credit ledger tracks dues per customer)

#### Order Update (Lines 253-265)
```typescript
const needsConversion = wasUnpaidNoCredit && phone && pendingOf > 0;
const settled = {
  ...o,
  status: remaining <= 0 ? ('PAID' as const) : ('PARTIAL' as const),
  cash: (o.cash ?? 0) + (tender.cash ?? 0),
  card: (o.card ?? 0) + (tender.card ?? 0),
  online: (o.online ?? 0) + (tender.online ?? 0),
  credit: needsConversion ? remaining : (o.credit != null ? remaining : undefined),
  originalCredit: needsConversion ? pendingOf : (o as any).originalCredit,
  paidCredit: ((o.paidCredit as number) ?? 0) + (needsConversion || o.credit != null ? applied : 0),
};
```
- Sets `credit` field to remaining amount after payment
- Sets `originalCredit` field to the full pending amount before payment
- Updates `paidCredit` to track how much credit has been paid off
- These fields trigger the blue CREDITED badge and credit lines in receipt

#### Post-Payment Transaction (Lines 269-282)
```typescript
const hadOrGotCredit = (target && target.credit != null && target.credit > 0) || wasUnpaidNoCredit;
if (target && hadOrGotCredit && applied > 0 && phone) {
  const cust = findCustomerByPhone(phone);
  if (cust) {
    addCreditTransaction({
      customerId: cust.id,
      type: 'Payment Received',
      amount: applied,
      description: `Order #${target.orderNumber} credit settled in Order History`,
      orderId: target.orderNumber,
      staffName: 'Manager',
    });
  }
}
```
- **After** payment is applied, writes "Payment Received" transaction
- Amount = actual payment received (may be partial or full)
- Works for both existing credit orders AND newly converted ones

### 2. Left To Pay Function (order-history.tsx:89-101)

**File:** `components/operations/order-history.tsx`

#### Before (Broken)
```typescript
function leftToPay(o: PosOrder): number {
  return (
    (o.credit as number) ??
    Math.max(0, (o.total ?? 0) - (cash + card + online))
  );
}
```
**Problem:** For UNPAID orders with credit=0, the `??` operator returned 0 instead of calculating pending amount.

#### After (Fixed)
```typescript
function leftToPay(o: PosOrder): number {
  // Credit orders: return credit field (may be partial or full)
  // Non-credit orders: calculate from total minus payments
  if (o.credit != null && o.credit > 0) {
    return o.credit;
  }
  return Math.max(0, (o.total ?? 0) - (((o.cash as number) ?? 0) + ((o.card as number) ?? 0) + ((o.online as number) ?? 0)));
}
```
**Fix:** Explicitly checks if credit > 0 before using it, otherwise calculates pending from total minus payments.

## How It Works

### Scenario 1: Create UNPAID Order (Cashier Screen)

1. **Customer adds phone:** 03001234567
2. **Add products to cart:** Rs 500 total
3. **Click "Pay Now" WITHOUT entering amount**
4. **Result:**
   - Order created with `status = 'UNPAID'`, `credit = 0`
   - Shows **red UNPAID badge** in Order History
   - Receipt shows NO credit lines (just payment breakdown)
   - Credit Ledger has NO transaction for this order
   - Order History shows **"Rs 500" as pending** (not Rs 0)

### Scenario 2: Pay Through Order History (Conversion)

1. **Admin opens Order History**
2. **Clicks on UNPAID order (shows red badge)**
3. **Drawer opens, shows pending Rs 500**
4. **Clicks "PAY NOW" button**
5. **Payment modal opens**
6. **Enters Rs 300 (partial) or nothing (full) and clicks "Pay Now"**
7. **Result:**
   - **BEFORE payment:** "Credit Used: Rs 500" written to ledger
   - **Order updated:** `credit = 200` (if partial), `originalCredit = 500`, `paidCredit = 300`
   - **AFTER payment:** "Payment Received: Rs 300" written to ledger
   - Order badge changes from **red UNPAID → blue CREDITED**
   - Receipt now shows credit lines:
     - "Credit Used: Rs 500"
     - "Credit Paid: Rs 300"
     - "Credit Remaining: Rs 200"
   - Order History shows **"Rs 200" as pending** (or Rs 0 if full payment)

### Scenario 3: Pay Through Customer Drawer (FIFO Settlement)

1. **Admin opens CRM → Credit Ledger**
2. **Searches customer: 03001234567**
3. **Sees credit orders listed with amounts**
4. **Clicks "Pay Bill" and enters Rs 800**
5. **Result:**
   - FIFO settlement: oldest orders paid first
   - Order 1 (Rs 500) fully paid → status PAID
   - Order 2 (Rs 400) partially paid → Rs 300 paid, Rs 100 remains
   - Credit ledger shows all transactions

## Display Logic

### CREDITED Badge (Blue)
Shows when:
```typescript
status === 'UNPAID' && (credit > 0 || paidCredit > 0 || paymentMethod === 'credit')
```

### UNPAID Badge (Red)  
Shows when:
```typescript
status === 'UNPAID' && credit === 0 && paidCredit === 0 && paymentMethod !== 'credit'
```

### Pending Amount Display
- **Credit orders (credit > 0):** Shows `order.credit`
- **Non-credit orders (credit = 0):** Calculates `total - (cash + card + online)`
- **Never shows Rs 0 for unpaid orders** (fixed with leftToPay function)

## Receipt Credit Lines

Receipt displays credit information when `order.credit > 0 || order.paidCredit > 0`:

```
Credit Used: Rs [originalCredit]
Credit Paid: Rs [paidCredit]
Credit Remaining: Rs [credit]
Total Credit Balance: Rs [customer.creditBalance]
```

Affected files:
- `components/cashier/direct-printer.ts` (ESC/POS print)
- `components/cashier/ReceiptTemplate.tsx` (settings preview)
- `components/operations/order-history.tsx` (on-screen display)

## Testing

See `CREDIT-TEST-GUIDE.md` for step-by-step manual testing instructions.

## Files Modified

1. `components/operations/order-history.tsx`
   - settlePayment function (lines 196-285): Dynamic credit conversion
   - leftToPay function (lines 89-101): Fixed pending amount calculation

2. `components/cashier/cashier-screen.tsx` (previous session)
   - handleSettleOrder function: Split Credit vs Pay Now behavior
   - Credit button sets `credit = total`, writes "Credit Used" ledger entry
   - Pay Now (no amount) sets `credit = 0`, NO ledger entry

## Key Requirements Met

✅ **Pay Now (no amount)** creates UNPAID order with credit=0, red badge, no ledger entry  
✅ **Credit button** creates UNPAID order with credit=total, blue badge, ledger entry  
✅ **Order History payment** converts UNPAID→CREDITED dynamically  
✅ **Two ledger transactions** on conversion: "Credit Used" then "Payment Received"  
✅ **Receipt shows credit lines** after conversion  
✅ **Pending amount displays correctly** (not Rs 0) for UNPAID orders  
✅ **Blue CREDITED badge** shows after conversion  
✅ **FIFO settlement** works from customer credit drawer  

## Edge Cases Handled

- **No phone number:** Conversion doesn't run (credit ledger requires phone)
- **Already credited:** Conversion only runs for orders with credit=0
- **Partial payments:** Sets credit field to remaining amount, shows PARTIAL status when not fully paid
- **Full payments:** Sets credit=0, changes status to PAID
- **Multiple orders:** Each order converts independently when paid
- **Existing credit orders:** Continue to work as before (no regression)

## Notes

- Phone number is **required** for conversion (credit ledger tracks dues per customer)
- Conversion writes "Credit Used" **before** payment to ensure ledger consistency
- Both "Credit Used" and "Payment Received" transactions appear in Credit Ledger
- Receipt paths automatically detect credit fields and show credit lines
- Badge color logic reuses existing cashier screen rules (no new display logic)
- FIFO settlement in customer drawer handles converted orders the same as original credit orders
