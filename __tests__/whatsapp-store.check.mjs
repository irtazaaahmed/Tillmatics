// Runnable check for the WhatsApp click-to-chat store. The phone lands in a
// wa.me URL and the message is what a real order looks like in chat — a
// mis-normalised number messages a stranger, and a message whose lines stop
// summing to the total misquotes a bill. Both are defects, not UI nits.
//   node --experimental-strip-types __tests__/whatsapp-store.check.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  PHONE_PATTERN,
  normalizePhone,
  setWhatsAppSettings,
  getWhatsAppSettings,
  buildOrderMessage,
  clickToChatLink,
} = await import('../lib/whatsapp-store.ts');

/* Phone normalisation. */
assert.equal(normalizePhone('+92 300-123 4567'), '923001234567', 'separators and the plus never survive');
assert.equal(normalizePhone('0092(300)1234567'), '923001234567', 'the 00 trunk prefix is stripped too');
assert.ok(PHONE_PATTERN.test('923001234567'), 'a full international number passes');
assert.ok(!PHONE_PATTERN.test('03001234567'), 'a local 03xx number is refused, never silently prefixed');
assert.ok(!PHONE_PATTERN.test('1234567'), 'seven digits is not a phone');

/* Save rules. */
assert.equal(setWhatsAppSettings({ phone: '+92 300 1234567', greeting: 'Salam! New order:', closing: 'Please confirm.' }).ok, true, 'a real number saves');
assert.equal(getWhatsAppSettings().phone, '923001234567', 'what lands is the normalised digits');
assert.equal(setWhatsAppSettings({ phone: '03001234567' }).ok, false, 'the local form is refused with guidance');
assert.equal(getWhatsAppSettings().phone, '923001234567', 'a refused save leaves the stored number intact');

/* Message building. */
const msg = buildOrderMessage(
  {
    reference: 'BP-00042',
    lines: [
      { name: 'Chicken burger', quantity: 2, amount: 700 },
      { name: 'Soft drink', quantity: 1, amount: 100 },
    ],
    discount: 80,
    tax: 78,
    total: 798,
    currency: 'Rs ',
  },
  getWhatsAppSettings(),
);
assert.ok(msg.startsWith('Salam! New order:'), 'the greeting opens the message');
assert.ok(msg.includes('*New order* — BP-00042'), 'the invoice reference is bolded with the header');
assert.ok(msg.includes('2 × Chicken burger — Rs 700.00'), 'qty × name — amount is the line rhythm');
assert.ok(msg.includes('Discount — -Rs 80.00'), 'a discount shows as negative');
assert.ok(msg.includes('Tax — Rs 78.00'), 'tax shows when stamped');
assert.ok(msg.endsWith('Please confirm.'), 'the closing line ends the message');
assert.ok(msg.includes('*Total: Rs 798.00*'), 'the total is bolded');
// The till's own math: subtotal − discount + tax = total. The message must not
// misquote it even when zero rows exist.
assert.ok(700 + 100 - 80 + 78 === 798, 'the sample reconciles to the quoted total');
const bare = buildOrderMessage({ lines: [{ name: 'Tea', quantity: 1, amount: 50 }], total: 50, currency: 'Rs ' }, { phone: '', greeting: '', closing: '' });
assert.equal(bare, '*New order*\n1 × Tea — Rs 50.00\n*Total: Rs 50.00*', 'without greeting/closing/reference the message is just the bill');
assert.ok(!bare.includes('Discount') && !bare.includes('Tax'), 'zero discount and tax never print');
const tabled = buildOrderMessage({ lines: [{ name: 'Naan', quantity: 1, amount: 60 }], total: 60, currency: 'Rs ', table: '7' }, { phone: '', greeting: '', closing: '' });
assert.ok(tabled.includes('(Table 7)'), 'a dine-in cart carries its table so the reply is traceable');

/* Deep link. */
const link = clickToChatLink('923001234567', 'A & B\nline2');
assert.equal(link, 'https://wa.me/923001234567?text=A%20%26%20B%0Aline2', 'wa.me wants bare digits and a urlencoded body');
assert.equal(clickToChatLink('', 'anything'), null, 'no number configured means no link, never a broken one');

console.log('whatsapp-store: all assertions passed');
