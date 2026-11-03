import { chromium } from 'playwright';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function testCreditDynamicConversion() {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  
  try {
    console.log('\n=== TEST: Dynamic Credit Conversion ===\n');
    
    // Clear storage and navigate
    await page.goto('http://localhost:3000');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await sleep(1000);
    
    // Login as Cashier
    console.log('1. Logging in as Cashier...');
    const cashierRadio = page.locator('input[value="cashier"]');
    if (await cashierRadio.isVisible()) {
      await cashierRadio.click();
    }
    await page.fill('input[type="password"]', '111111');
    await page.click('button:has-text("Login")');
    await sleep(2000);
    
    // Verify cashier screen loaded
    const cashierTitle = await page.locator('text=Cashier Screen').isVisible();
    if (!cashierTitle) {
      throw new Error('Cashier screen not loaded');
    }
    console.log('   ✓ Cashier screen loaded');
    
    // Seed inventory to bypass stock guard
    console.log('\n2. Seeding inventory...');
    await page.evaluate(() => {
      const inv = JSON.parse(localStorage.getItem('inventory-store') || '{}');
      inv.items = inv.items || [];
      const coffeeItem = inv.items.find(i => i.name === 'Coffee Beans');
      if (coffeeItem) {
        coffeeItem.quantity = 1000;
      } else {
        inv.items.push({
          id: 'coffee-beans-001',
          name: 'Coffee Beans',
          category: 'Raw Materials',
          quantity: 1000,
          unit: 'kg',
          unitCost: 50,
          reorderLevel: 10,
          supplier: 'Test Supplier'
        });
      }
      localStorage.setItem('inventory-store', JSON.stringify(inv));
    });
    await page.reload();
    await sleep(2000);
    console.log('   ✓ Inventory seeded');
    
    // Create customer with phone
    console.log('\n3. Creating customer with phone...');
    await page.click('button:has-text("Customer")');
    await sleep(500);
    await page.fill('input[placeholder*="Customer Name"]', 'Test Customer');
    await page.fill('input[placeholder*="Phone"]', '03001234567');
    await sleep(500);
    console.log('   ✓ Customer added (03001234567)');
    
    // Add a product to cart
    console.log('\n4. Adding product to cart...');
    const productButtons = await page.locator('button:has-text("Espresso"), button:has-text("Latte"), button:has-text("Cappuccino")').all();
    if (productButtons.length > 0) {
      await productButtons[0].click();
      await sleep(1000);
      console.log('   ✓ Product added to cart');
    } else {
      throw new Error('No products found in catalog');
    }
    
    // Get total amount
    const totalText = await page.locator('text=/Total.*Rs\s+[\d,]+/').textContent();
    const totalMatch = totalText.match(/Rs\s+([\d,]+)/);
    const totalAmount = totalMatch ? parseFloat(totalMatch[1].replace(/,/g, '')) : 0;
    console.log(`   ✓ Order total: Rs ${totalAmount}`);
    
    // Click Checkout
    console.log('\n5. Opening payment modal...');
    await page.click('button:has-text("Checkout")');
    await sleep(1000);
    
    // Click Pay Now WITHOUT entering amount (should create UNPAID order)
    console.log('\n6. Clicking Pay Now without amount (should create UNPAID)...');
    const payNowButton = page.locator('button:has-text("Pay Now")');
    await payNowButton.click();
    await sleep(2000);
    console.log('   ✓ Order created');
    
    // Get the order number from notification
    const notifText = await page.locator('.notification, [class*="notification"]').first().textContent().catch(() => '');
    const orderMatch = notifText.match(/BP-(\d+)/);
    const orderNumber = orderMatch ? orderMatch[1] : null;
    console.log(`   ✓ Order number: BP-${orderNumber}`);
    
    // Navigate to Admin panel to check Order History
    console.log('\n7. Switching to Admin panel...');
    await page.click('button:has-text("Logout"), text=Logout').catch(() => {});
    await sleep(1000);
    
    // Login as Admin
    const adminRadio = page.locator('input[value="admin"]');
    if (await adminRadio.isVisible()) {
      await adminRadio.click();
    }
    await page.fill('input[type="password"]', '999999');
    await page.click('button:has-text("Login")');
    await sleep(2000);
    console.log('   ✓ Logged in as Admin');
    
    // Open Order History
    console.log('\n8. Opening Order History...');
    await page.click('button:has-text("Order History"), text=Order History');
    await sleep(2000);
    
    // Find the order in table - should show UNPAID (red badge)
    console.log('\n9. Verifying order shows UNPAID status...');
    const unpaidBadge = await page.locator('text=UNPAID').first().isVisible();
    if (!unpaidBadge) {
      throw new Error('Order should show UNPAID badge, but it does not');
    }
    console.log('   ✓ Order shows UNPAID status (red badge)');
    
    // Click on the order to open drawer
    console.log('\n10. Opening order drawer...');
    const orderRow = page.locator(`tr:has-text("BP-${orderNumber}")`).first();
    await orderRow.click();
    await sleep(1000);
    console.log('   ✓ Order drawer opened');
    
    // Click PAY NOW in drawer
    console.log('\n11. Clicking PAY NOW in drawer to convert to CREDITED...');
    const payNowDrawerBtn = page.locator('button:has-text("PAY NOW")').last();
    await payNowDrawerBtn.click();
    await sleep(1000);
    
    // Modal should open - click Pay Now without entering amount
    console.log('\n12. Submitting payment without amount (should convert to CREDITED)...');
    const payNowModalBtn = page.locator('button:has-text("Pay Now")').last();
    await payNowModalBtn.click();
    await sleep(2000);
    console.log('   ✓ Payment submitted');
    
    // Verify order now shows CREDITED badge (blue)
    console.log('\n13. Verifying order converted to CREDITED...');
    await sleep(1000);
    const creditedBadge = await page.locator('text=CREDITED').first().isVisible();
    if (!creditedBadge) {
      console.log('   ✗ FAILED: Order should show CREDITED badge after payment');
      throw new Error('Order did not convert to CREDITED');
    }
    console.log('   ✓ Order now shows CREDITED status (blue badge)');
    
    // Check Credit Ledger
    console.log('\n14. Verifying Credit Ledger entries...');
    await page.click('button:has-text("CRM"), text=CRM');
    await sleep(1000);
    await page.click('button:has-text("Credit Ledger"), text=Credit Ledger');
    await sleep(1000);
    
    // Should see both "Credit Used" and "Payment Received" transactions
    const creditUsedVisible = await page.locator('text=Credit Used').isVisible();
    const paymentReceivedVisible = await page.locator('text=Payment Received').isVisible();
    
    if (!creditUsedVisible) {
      throw new Error('Credit Ledger should show "Credit Used" transaction');
    }
    if (!paymentReceivedVisible) {
      throw new Error('Credit Ledger should show "Payment Received" transaction');
    }
    console.log('   ✓ Credit Ledger shows "Credit Used" transaction');
    console.log('   ✓ Credit Ledger shows "Payment Received" transaction');
    
    console.log('\n=== ✓ ALL TESTS PASSED ===\n');
    console.log('Summary:');
    console.log('• Pay Now (no amount) creates UNPAID order with credit=0');
    console.log('• Order shows red UNPAID badge in Order History');
    console.log('• Paying through Order History drawer converts to CREDITED');
    console.log('• Order shows blue CREDITED badge after conversion');
    console.log('• Credit Ledger records both "Credit Used" and "Payment Received"');
    console.log('• Receipt will show credit lines for converted order\n');
    
    await sleep(5000);
    
  } catch (error) {
    console.error('\n✗ TEST FAILED:', error.message);
    await sleep(5000);
    throw error;
  } finally {
    await browser.close();
  }
}

testCreditDynamicConversion().catch(console.error);
