'use client';

import { catalogProductsSnapshot } from '@/lib/pos-products';

/**
 * Direct receipt printer for SPEEDX-200 series POS terminals with 80mm thermal
 * printers. Uses a hidden iframe so NO popup window is ever shown — the
 * receipt is rendered off-screen and contentWindow.print() sends it straight
 * to the system default printer. The iframe is removed after the print job
 * completes (or a short safety timeout if the browser never fires afterprint).
 *
 * Structure matches the "Brothers Food" FBR-style receipt: header, invoice
 * info, token number, product table, totals, payment status, footer with QR.
 */

export interface DirectReceiptData {
  orderNumber: number;
  tokenNumber: number;
  businessDate?: string;
  // Same item shape the category-token printer consumes, so deal lines keep
  // their dealItems/dealComponents metadata end to end (see TokenSourceItem).
  items: TokenSourceItem[];
  subtotal: number;
  discount?: { type: 'percentage' | 'fixed'; value: number; amount: number };
  tax?: { name: string; rate: number; amount: number };
  total: number;
  cash: number;
  online: number;
  card: number;
  credit: number;
  change: number;
  orderType: 'dine-in' | 'takeaway' | 'delivery';
  paymentMethod: 'cash' | 'card' | 'online' | 'split';
  status: 'PAID' | 'UNPAID' | 'PARTIAL';
  timestamp: string;
  tableNumber?: string;
  waiterName?: string;
  customerName?: string;
  riderName?: string;
  businessName?: string;
  businessTagline?: string;
  businessPhone?: string;
  businessAddress?: string;
  taxNumber?: string;
  deliveryFee?: number;
  deliveryAddress?: string;
  deliveryPhone?: string;
  /** Customer's total outstanding credit (udhaar) across ALL their orders.
   *  Positive = owed; printed under the per-order Credit line. */
  customerCreditBalance?: number;
}

/**
 * The till item shape widened with the optional deal metadata the category-token
 * expansion reads. Real runtime order items carry these fields — the punch
 * snapshot preserves them — same access the live recipe/stock guard uses.
 */
type TokenSourceItem = {
  name: string;
  quantity: number;
  price: number;
  total?: number;
  notes?: string;
  category?: string;
  dealItems?: string[];
  dealComponents?: { productName?: string; name: string; variant?: string; quantity: number }[];
};

/**
 * Resolve a deal component's catalog category from the LIVE editable catalog
 * (Active products only — the same set that can be sold at the till, so the
 * category always matches what the cashier grid shows). Exact name first,
 * then a fallback that strips a trailing "(Variant)" suffix, else 'General'.
 */
function categoryForComponent(productName: string): string {
  const catalog = catalogProductsSnapshot();
  const norm = (s: string) => s.trim().toLowerCase();
  const find = (n: string) => catalog.find((p) => norm(p.name) === norm(n));
  const exact = find(productName);
  if (exact) return exact.category || 'General';
  const base = productName.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (base && base !== productName) {
    const viaBase = find(base);
    if (viaBase) return viaBase.category || 'General';
  }
  return 'General';
}

/**
 * Expand an order's lines into category-token lines: EVERY regular product is
 * kept verbatim, while each DEAL line is itemized into its components and each
 * component lands under its OWN catalog category — the SAME category-wise
 * token the bill already prints for ordinary items. Deals with no itemized
 * components stay a single line in their own category (unchanged behaviour).
 */
export function expandCategoryTokenItems(items: TokenSourceItem[]): TokenSourceItem[] {
  const out: TokenSourceItem[] = [];
  for (const it of items) {
    const comps = it.dealComponents;
    if (comps && comps.length > 0) {
      for (const comp of comps) {
        const key = (comp.productName ?? comp.name ?? '').trim();
        if (!key) continue;
        out.push({
          name: comp.name || key,
          // Component qty × how many times the deal itself was added to the order.
          quantity: (Number(comp.quantity) || 1) * it.quantity,
          // Components carry no standalone price on the token — the deal is
          // billed as one line; the token only tells the kitchen what to make.
          price: 0,
          total: 0,
          category: categoryForComponent(key),
        });
      }
    } else {
      out.push({
        name: it.name,
        quantity: it.quantity,
        price: it.price,
        total: it.total,
        notes: it.notes,
        category: it.category,
      });
    }
  }
  return out;
}

function detectPrinterWidth(): number {
  if (typeof window === 'undefined') return 80;
  try {
    const stored = localStorage.getItem('printer-width-mm');
    if (stored === '80' || stored === '58') return Number(stored);
  } catch {}
  const ua = navigator.userAgent || '';
  if (/SPEEDX-?200/i.test(ua)) return 80;
  return 80;
}

function pad(n: number, w: number): string {
  return String(n).padStart(w, '0');
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return iso;
  }
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return iso;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c] as string));
}

function buildReceiptHTML(data: DirectReceiptData, widthMm: number): string {
  const printableMm = widthMm - 6;
  const orderLabel = 'BP-' + pad(data.orderNumber, 5);

  const itemRows = data.items
    .map((it) => {
      const lineTotal = it.total ?? it.price * it.quantity;
      return (
        '<div class="item-row">' +
          '<div style="font-size: 10px;">' + escapeHtml(it.name) + '</div>' +
          '<div class="item-detail">' +
            '<span>' + it.quantity + ' x Rs ' + it.price.toFixed(2) + '</span>' +
            '<span class="item-total">Rs ' + lineTotal.toFixed(2) + '</span>' +
          '</div>' +
          (it.notes ? '<div class="note"> > ' + escapeHtml(it.notes) + '</div>' : '') +
        '</div>'
      );
    })
    .join('');

  const discountRow = data.discount
    ? '<div class="row"><span>Discount (' + (data.discount.type === 'percentage' ? data.discount.value + '%' : 'Rs' + data.discount.value) + ')</span><span>-Rs ' + data.discount.amount.toFixed(2) + '</span></div>'
    : '';
  const taxRow = data.tax
    ? '<div class="row"><span>' + escapeHtml(data.tax.name) + ' (' + data.tax.rate + '%)</span><span>Rs ' + data.tax.amount.toFixed(2) + '</span></div>'
    : '<div class="row"><span>GST (0%)</span><span>Rs 0</span></div>';

  const paymentRows = [
    data.cash > 0 ? '<div class="row"><span>Cash</span><span>Rs ' + data.cash.toFixed(2) + '</span></div>' : '',
    data.card > 0 ? '<div class="row"><span>Card</span><span>Rs ' + data.card.toFixed(2) + '</span></div>' : '',
    data.online > 0 ? '<div class="row"><span>Online</span><span>Rs ' + data.online.toFixed(2) + '</span></div>' : '',
    data.credit > 0 ? '<div class="row"><span>Credit</span><span>Rs ' + data.credit.toFixed(2) + '</span></div>' : '',
    (data.customerCreditBalance ?? 0) > 0 ? '<div class="row"><span>Total Credit (All Orders)</span><span>Rs ' + (data.customerCreditBalance as number).toFixed(2) + '</span></div>' : '',
    data.change > 0 ? '<div class="row"><span>Change</span><span>Rs ' + data.change.toFixed(2) + '</span></div>' : '',
  ].join('');

  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<title>Receipt ' + orderLabel + '</title>',
    '<style>',
    '@import url("https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;600;700&display=swap");',
    '@page { size: ' + widthMm + 'mm auto; margin: 0; }',
    'html, body { margin: 0; padding: 0; background: #fff; color: #000; }',
    'body { font-family: "Rubik", sans-serif; font-size: 11px; line-height: 1.35; width: ' + printableMm + 'mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }',
    '.receipt { padding: 2mm 1mm; }',
    '.center { text-align: center; }',
    '.right { text-align: right; }',
    '.row { display: flex; justify-content: space-between; }',
    '.divider { border-top: 1px dashed #000; margin: 4px 0; }',
    '.double-border { border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 1px 0; margin: 2px 0; }',
    '.item-row { margin-bottom: 4px; }',
    '.item-name { word-break: break-word; font-size: 10px; }',
    '.text-center { text-align: center; }',
    '.text-right { text-align: right; }',
    '.note { font-size: 8px; color: #666; margin-top: 2px; padding-left: 8px; }',
    '.header-title { font-size: 14px; font-weight: bold; margin: 0; }',
    '.header-info { font-size: 9px; margin: 0; }',
    '.header-tagline { font-size: 9px; margin: 0 0 4px; }',
    '.token-label { font-size: 10px; letter-spacing: 1.5px; margin-bottom: 0; }',
    '.token-value { font-size: 28px; font-weight: bold; margin-top: 2px; }',
    '.section-header { display: grid; grid-template-columns: 1fr auto auto; gap: 4px; font-size: 9px; font-weight: bold; margin-bottom: 2px; }',
    '.item-detail { display: flex; justify-content: space-between; font-size: 9px; }',
    '.item-total { font-size: 10px; font-weight: 600; }',
    '.footer-text { font-size: 9px; text-align: center; margin: 4px 0; }',
    '.footer-text.bold { font-weight: bold; }',
    '.footer-text.small { font-size: 8px; color: #999; margin-top: 4px; }',
    '.powered-text { font-size: 9px; text-align: center; color: #666; }',
    '.powered-text strong { color: #000; font-weight: bold; }',
    '.qr-container { display: flex; gap: 24px; justify-content: center; margin-top: 8px; }',
    '.qr-img { width: 90px; height: 90px; }',
    '.logo-img { width: 40px; height: 40px; margin: 0 auto 4px; }',
    '@media print {',
    '  .logo-img img { -webkit-print-color-adjust: exact; print-color-adjust: exact; display: block; }',
    '  body { font-family: "Courier New", monospace; }',
    '}',
    '</style>',
    '</head>',
      '<body>',
    '<div class="receipt">',
    '<div class="center" style="margin-bottom: 6px;">',
      '<img class="logo-img" src="data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#000"/><text x="20" y="26" font-family="Rubik,sans-serif" font-size="20" font-weight="bold" fill="#fff" text-anchor="middle">B</text></svg>') + '" alt="Logo" />',
      '<h2 class="header-title">BistroOS</h2>',
      '<p class="header-info">123 Restaurant Street, City</p>',
      '<p class="header-info">Tel: +92 300 1234567</p>',
      '<p class="header-info">NTN: 1234567-8</p>',
    '</div>',
    '<div class="divider"></div>',
      '<div style="font-size: 10px; margin-bottom: 4px;">',
        '<div class="row"><span>Order:</span><span>' + orderLabel + '</span></div>',
        '<div class="row"><span>Token:</span><span>' + data.tokenNumber + '</span></div>',
        '<div class="row"><span>Date:</span><span>' + formatDate(data.timestamp) + '</span></div>',
        '<div class="row"><span>Type:</span><span>' + data.orderType.toUpperCase() + '</span></div>',
        (data.tableNumber ? '<div class="row"><span>Table:</span><span>' + escapeHtml(data.tableNumber) + '</span></div>' : '') +
        (data.waiterName ? '<div class="row"><span>Waiter:</span><span>' + escapeHtml(data.waiterName) + '</span></div>' : '') +
        (data.customerName ? '<div class="row"><span>Customer:</span><span>' + escapeHtml(data.customerName) + '</span></div>' : '') +
        (data.riderName ? '<div class="row"><span>Rider:</span><span>' + escapeHtml(data.riderName) + '</span></div>' : ''),
      '</div>',
      '<div class="divider"></div>',
      '<div class="center" style="margin: 6px 0 4px;">',
        '<div class="token-label">TOKEN NUMBER</div>',
        '<div class="token-value">' + pad(data.tokenNumber, 2) + '</div>',
      '</div>',
      '<div class="divider"></div>',
      '<div style="margin-bottom: 4px;">',
        '<div class="section-header">',
          '<span>ITEM</span>',
          '<span class="text-center">QTY</span>',
          '<span class="text-right">TOTAL</span>',
        '</div>',
        '<div style="border-top: 1px dashed #000; margin-bottom: 2px;"></div>',
        itemRows,
      '</div>',
      '<div class="divider"></div>',
      '<div style="font-size: 10px;">',
        '<div class="row"><span>Subtotal</span><span>Rs ' + data.subtotal.toFixed(2) + '</span></div>',
        (data.discount ? '<div class="row"><span>Disc (' + (data.discount.type === 'percentage' ? data.discount.value + '%' : 'Rs ' + data.discount.value) + ')</span><span>-Rs ' + data.discount.amount.toFixed(2) + '</span></div>' : ''),
        taxRow,
        '<div style="border-top: 1px dashed #000; margin: 2px 0;"></div>',
        '<div class="row" style="font-size: 12px; font-weight: bold;"><span>TOTAL</span><span>Rs ' + data.total.toFixed(2) + '</span></div>',
        '<div class="divider"></div>',
        paymentRows,
      '</div>',
      '<div class="divider"></div>',
      '<div class="footer-text bold">Thank you for visiting!</div>',
      '<div class="footer-text">Please visit again</div>',
      '<div class="footer-text small">Printer: ' + (data.businessName || 'BistroOS') + ' (80mm)</div>',
    '</div>',
    '</body>',
    '</html>',
  ].join('\n');
}

function renderFakeQR(): string {
  const cells: string[] = [];
  const seed = (i: number, j: number) => ((i * 7 + j * 13 + (i * j) % 5) % 7) < 3;
  for (let i = 0; i < 21; i++) {
    for (let j = 0; j < 21; j++) {
      const cornerTL = i < 7 && j < 7;
      const cornerTR = i < 7 && j > 13;
      const cornerBL = i > 13 && j < 7;
      const isFinder = (cornerTL || cornerTR || cornerBL) && (
        i === 0 || i === 6 || i === 13 || i === 14 || i === 20 ||
        j === 0 || j === 6 || j === 13 || j === 14 || j === 20
      );
      const inner = cornerTL ? (i > 1 && i < 5 && j > 1 && j < 5)
        : cornerTR ? (i > 1 && i < 5 && j > 15 && j < 19)
        : cornerBL ? (i > 15 && i < 19 && j > 1 && j < 5)
        : seed(i, j);
      if (isFinder || inner) {
        cells.push('<rect x="' + j + '" y="' + i + '" width="1" height="1" fill="#000"/>');
      }
    }
  }
  return (
    '<svg viewBox="0 0 21 21" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:100%">' +
    '<rect width="21" height="21" fill="#fff"/>' +
    cells.join('') +
    '</svg>'
  );
}

/**
 * Sends the receipt directly to the system default printer.
 * Uses a HIDDEN iframe so NO popup window is ever shown — the receipt is
 * rendered off-screen and the iframe's contentWindow.print() sends it
 * straight to the OS default printer. On a POS terminal with silent print
 * configured, this prints immediately without any user interaction.
 *
 * For SPEEDX-200 / 80mm thermal printers, tries Web Serial API first to
 * send ESC/POS commands directly (NO browser print dialog), then falls
 * back to the hidden iframe + window.print() approach.
 */
export async function directPrintReceipt(data: DirectReceiptData): Promise<void> {
  const widthMm = detectPrinterWidth();

  // 1) Try Web Serial API — sends raw ESC/POS bytes directly to the printer.
  //    This BYPASSES the browser print dialog entirely on supported browsers.
  if (await tryWebSerialPrint(data, widthMm)) {
    return;
  }

  // 2) Fallback: hidden iframe + contentWindow.print(). On Chrome with
  //    --kiosk-printing this prints silently; otherwise the OS print dialog
  //    appears briefly before the job is sent to the default printer.
  printViaHiddenIframe(data, widthMm);
}

/**
 * Try to print via Web Serial API (Chrome/Edge on HTTPS or localhost).
 * Returns true if the job was sent successfully, false if Web Serial
 * is unavailable, no printer is connected, or the user denied access.
 */
async function tryWebSerialPrint(data: DirectReceiptData, widthMm: number): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as any;
  if (!nav.serial || typeof nav.serial.requestPort !== 'function') return false;

  try {
    // Remember whether we've already paired with a port. If yes, reuse it
    // without showing the chooser again. If not, prompt the user once.
    let port: any;
    const savedPortInfo = (() => {
      try { return JSON.parse(localStorage.getItem('pos-serial-port') || 'null'); } catch { return null; }
    })();
    if (savedPortInfo) {
      const ports = await nav.serial.getPorts();
      port = ports.find((p: any) => p.getInfo && JSON.stringify(p.getInfo()) === savedPortInfo);
    }
    if (!port) {
      port = await nav.serial.requestPort();
      try { localStorage.setItem('pos-serial-port', JSON.stringify(port.getInfo())); } catch {}
    }

    await port.open({ baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
    const writer = port.writable.getWriter();
    const bytes = buildESCPOSBytes(data, widthMm);
    await writer.write(bytes);
    try { writer.releaseLock(); } catch {}
    try { await port.close(); } catch {}
    return true;
  } catch {
    return false;
  }
}

/**
 * Hidden iframe fallback. Creates a 0x0 off-screen iframe with the receipt
 * HTML, calls contentWindow.print() on it, and removes the iframe when done.
 * No JavaScript popup window is created.
 */
function printViaHiddenIframe(data: DirectReceiptData, widthMm: number): void {
  const html = buildReceiptHTML(data, widthMm);

  document.querySelectorAll('iframe[data-pos-print]').forEach((n) => n.remove());

  const iframe = document.createElement('iframe');
  iframe.setAttribute('data-pos-print', '1');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const cleanup = () => { try { iframe.remove(); } catch {} };

  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (!win) { cleanup(); return; }
    let printed = false;
    const doPrint = () => {
      if (printed) return;
      printed = true;
      try { win.focus(); win.print(); } catch {}
      setTimeout(cleanup, 2000);
    };
    win.addEventListener('afterprint', () => setTimeout(cleanup, 200));
    setTimeout(doPrint, 200);
  };

  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
  }
}

/* ----------------------------------------------------------------- ESC/POS --- */

const ESC = 0x1B;
const GS = 0x1D;
const FS = 0x1C;

function escpos(bytes: number[]): Uint8Array {
  return new Uint8Array(bytes);
}

/**
 * Build a raw ESC/POS byte stream for an 80mm thermal printer using the same
 * Brothers Food receipt layout matching the cashier screen. Sends the job 
 * directly to the printer when used with Web Serial API — no browser print dialog.
 */
function buildESCPOSBytes(data: DirectReceiptData, widthMm: number): Uint8Array {
  const parts: number[] = [];
  const push = (b: number[]) => parts.push(...b);
  const pushStr = (s: string) => { for (let i = 0; i < s.length; i++) parts.push(s.charCodeAt(i) & 0xFF); };

  // Initialize printer
  push([ESC, 0x40]);
  // Set to standard ASCII mode
  push([ESC, 0x21, 0x00]);
  // Set line spacing
  push([ESC, 0x33, 0x20]);

  // Center for header
  push([ESC, 0x61, 0x01]); // center align

  // Logo placeholder (using B character)
  push([ESC, 0x45, 0x01]); // bold on
  push([GS, 0x21, 0x11]); // 2x width, 2x height
  pushStr('B');
  push([0x0A]);
  push([GS, 0x21, 0x00]); // normal size
  pushStr('BROTHERS FOOD\n');
  push([ESC, 0x45, 0x00]); // bold off
  pushStr('"Halal Affordable Quality"\n');
  push([0x0A]);

  // Divider
  push([ESC, 0x61, 0x00]); // left align
  pushStr('--------------------------------\n');

  // Invoice info
  const orderLabel = 'BP-' + pad(data.orderNumber, 5);
  pushStr('Invoice #        ' + orderLabel + '\n');
  pushStr('Date             ' + formatDate(data.timestamp) + '\n');
  pushStr('Time             ' + formatTime(data.timestamp) + '\n');
  pushStr('Status           ' + data.status + '\n');
  pushStr('--------------------------------\n');

  // Token number (centered, bold, large)
  push([ESC, 0x61, 0x01]); // center
  push([ESC, 0x45, 0x01]); // bold
  pushStr('TOKEN NUMBER\n');
  push([GS, 0x21, 0x22]); // 2x width
  pushStr(pad(data.tokenNumber, 2) + '\n');
  push([GS, 0x21, 0x00]); // normal size
  push([ESC, 0x45, 0x00]); // bold off
  pushStr('--------------------------------\n');

  // Type & Customer Info
  push([ESC, 0x61, 0x00]); // left align
  const orderTypeLabel =
    data.orderType === 'dine-in' ? 'Dine In' :
    data.orderType === 'takeaway' ? 'Takeaway' : 'Delivery';
  pushStr('Type: ' + orderTypeLabel + '\n');
  if (data.tableNumber) pushStr('Table # ' + data.tableNumber.replace(/\D/g, '').padStart(2, '0') + '\n');
  if (data.customerName && data.orderType !== 'delivery') pushStr('Customer Name: ' + data.customerName + '\n');
  if (data.waiterName) pushStr('Waiter: ' + data.waiterName + '\n');
  if (data.riderName && data.orderType === 'delivery') pushStr('Rider: ' + data.riderName + '\n');
  if (data.orderType === 'delivery') {
    pushStr('Address: ' + (data.deliveryAddress || '-') + '\n');
    pushStr('Ph No: ' + (data.deliveryPhone || '-') + '\n');
  }
  pushStr('--------------------------------\n');

  // Items header
  push([ESC, 0x45, 0x01]); // bold
  pushStr('PRODUCT        QTY  RATE    TOTAL\n');
  push([ESC, 0x45, 0x00]); // normal
  pushStr('--------------------------------\n');

  // Items
  for (const it of data.items) {
    const name = (it.name || '').length > 14 ? it.name.substring(0, 14) : (it.name || '').padEnd(14);
    const qty = String(it.quantity).padStart(3);
    const rate = ('Rs' + it.price.toFixed(2)).padStart(7);
    const total = ('Rs' + ((it.total ?? it.price * it.quantity)).toFixed(2)).padStart(8);
    pushStr(name + ' ' + qty + ' ' + rate + ' ' + total + '\n');
    if (it.notes) pushStr('  > ' + it.notes + '\n');
  }
  pushStr('--------------------------------\n');

  // Totals
  pushStr('Subtotal            Rs ' + data.subtotal.toFixed(2) + '\n');
  if (data.tax) {
    pushStr((data.tax.name + ' (' + data.tax.rate + '%)').padEnd(20) + ' Rs ' + data.tax.amount.toFixed(2) + '\n');
  } else {
    pushStr('GST (0%)            Rs 0\n');
  }
  if (data.deliveryFee && data.deliveryFee > 0) {
    pushStr('Delivery Fee        Rs ' + data.deliveryFee.toFixed(2) + '\n');
  }
  if (data.discount) {
    const label = data.discount.type === 'percentage'
      ? 'Discount (' + data.discount.value + '%)'
      : 'Discount';
    pushStr(label.padEnd(20) + ' -Rs ' + data.discount.amount.toFixed(2) + '\n');
  }
  pushStr('================================\n');
  push([ESC, 0x45, 0x01]); // bold
  pushStr('Grand Total         Rs ' + data.total.toFixed(2) + '\n');
  push([ESC, 0x45, 0x00]); // normal
  pushStr('--------------------------------\n');

  // Payment breakdown - matching ReceiptPaymentDisplay logic
  const isSplit = data.paymentMethod === 'split' || (data.cash > 0 && data.card > 0) || (data.cash > 0 && data.online > 0) || (data.card > 0 && data.online > 0);
  if (isSplit) {
    const methods = [];
    if (data.cash > 0) methods.push({ method: 'CASH', amount: data.cash });
    if (data.card > 0) methods.push({ method: 'CARD', amount: data.card });
    if (data.online > 0) methods.push({ method: 'ONLINE', amount: data.online });
    methods.forEach((m, i) => {
      pushStr(('Payment Method ' + (i + 1)).padEnd(20) + ' ' + m.method + ' \u2014 Rs ' + m.amount.toFixed(2) + '\n');
    });
  } else {
    const method = data.paymentMethod === 'cash' ? 'CASH' : data.paymentMethod === 'card' ? 'CARD' : data.paymentMethod === 'online' ? 'ONLINE' : 'CASH';
    const received = data.cash + data.card + data.online;
    pushStr('Payment Method      ' + method + '\n');
    pushStr('Amount Received     Rs ' + received.toFixed(2) + '\n');
    if (data.change > 0) {
      pushStr('Change              Rs ' + data.change.toFixed(2) + '\n');
    }
    if (data.credit > 0) {
      pushStr('Credit              Rs ' + data.credit.toFixed(2) + '\n');
    }
    if (data.status === 'UNPAID' && data.credit > 0) {
      pushStr('Amount Due          Rs ' + data.credit.toFixed(2) + '\n');
    }
    if ((data.customerCreditBalance ?? 0) > 0) {
      pushStr('All Orders Credit'.padEnd(20) + ' Rs ' + (data.customerCreditBalance as number).toFixed(2) + '\n');
    }
  }
  pushStr('--------------------------------\n');

  // Footer
  push([ESC, 0x61, 0x01]); // center
  pushStr('Thank you for choosing Brother Food!\n');
  pushStr('Powered by dev2desk\n');
  pushStr('FBR POS INVOICING SYSTEM\n');
  push([0x0A, 0x0A, 0x0A, 0x0A]);
  // Cut paper
  push([GS, 0x56, 0x00]);
  return new Uint8Array(parts);
}

/**
 * Detects the SPEEDX-200 printer type. Returns the width in mm.
 * Stores the detected width in localStorage for future use.
 */
export function detectAndStorePrinter(): number {
  const width = detectPrinterWidth();
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem('printer-width-mm', String(width)); } catch {}
  }
  return width;
}

/**
 * Group items by category for token printing
 */
function groupItemsByCategory(items: DirectReceiptData['items']): Map<string, typeof items> {
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    const cat = item.category || 'General';
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat)!.push(item);
  }
  return groups;
}

/**
 * Build category-wise token HTML (one token per category)
 * Format: BROTHERS PIZZA / PICKUP TOKEN / BP-00090-SHAWARMAS / SHAWARMA box / items
 */
function buildCategoryTokenHTML(
  data: DirectReceiptData,
  widthMm: number,
  category: string,
  items: typeof data.items
): string {
  const printableMm = widthMm - 6;
  const orderLabel = 'BP-' + pad(data.orderNumber, 5);
  const tokenLabel = orderLabel + '-' + category.toUpperCase();

  const itemRows = items
    .map((it) => {
      const hasPrice = it.price && it.price > 0;
      const lineTotal = it.total ?? it.price * it.quantity;
      return (
        '<div class="item-row">' +
          '<div style="font-size: 10px;">' + escapeHtml(it.name) + '</div>' +
          (hasPrice
            ? '<div class="item-detail">' +
                '<span>' + it.quantity + ' x Rs ' + it.price.toFixed(2) + '</span>' +
                '<span class="item-total">Rs ' + lineTotal.toFixed(2) + '</span>' +
              '</div>'
            : '<div class="item-detail"><span>x ' + it.quantity + '</span></div>') +
          (it.notes ? '<div class="note"> > ' + escapeHtml(it.notes) + '</div>' : '') +
        '</div>'
      );
    })
    .join('');

  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<title>Token ' + tokenLabel + '</title>',
    '<style>',
    '@import url("https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;600;700&display=swap");',
    '@page { size: ' + widthMm + 'mm auto; margin: 0; }',
    'html, body { margin: 0; padding: 0; background: #fff; color: #000; }',
    'body { font-family: "Rubik", sans-serif; font-size: 11px; line-height: 1.35; width: ' + printableMm + 'mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }',
    '.receipt { padding: 2mm 1mm; }',
    '.center { text-align: center; }',
    '.right { text-align: right; }',
    '.row { display: flex; justify-content: space-between; }',
    '.divider { border-top: 1px dashed #000; margin: 4px 0; }',
    '.item-row { margin-bottom: 4px; }',
    '.text-center { text-align: center; }',
    '.text-right { text-align: right; }',
    '.note { font-size: 8px; color: #666; margin-top: 2px; padding-left: 8px; }',
    '.token-title { font-size: 11px; letter-spacing: 1px; margin: 0; }',
    '.token-value { font-size: 32px; font-weight: bold; margin: 4px 0; letter-spacing: 1px; }',
    '.category-box { border: 2px solid #000; border-radius: 8px; padding: 6px 16px; margin: 8px auto; display: inline-block; font-size: 18px; font-weight: bold; }',
    '.section-header { display: grid; grid-template-columns: 1fr auto; gap: 4px; font-size: 9px; font-weight: bold; margin-bottom: 2px; }',
    '.item-detail { display: flex; justify-content: space-between; font-size: 9px; }',
    '.item-total { font-size: 10px; font-weight: 600; }',
    '.footer-text { font-size: 9px; text-align: center; margin: 4px 0; }',
    '.footer-text.bold { font-weight: bold; }',
    '.footer-text.small { font-size: 8px; color: #999; margin-top: 4px; }',
    '@media print {',
    '  body { font-family: "Courier New", monospace; }',
    '}',
    '</style>',
    '</head>',
    '<body>',
    '<div class="receipt">',
    '<div class="center" style="margin-bottom: 6px;">',
'<h2 class="token-title" style="font-size: 13px; font-weight: bold; color: #000;">BROTHERS FOOD</h2>',
                  '</div>',
                  '<div class="divider"></div>',
                  '<div class="center" style="margin: 6px 0;">',
                  '<div class="token-title" style="font-size: 10px; font-weight: bold; color: #e00000;">PICKUP TOKEN</div>',
                  '<div class="token-value" style="font-size: 32px; font-weight: bold; color: #000;">' + tokenLabel + '</div>',
                  '</div>',
    '<div class="divider"></div>',
    '<div class="center" style="margin: 6px 0;">',
    '<span class="category-box">' + escapeHtml(category.toUpperCase()) + '</span>',
    '</div>',
    '<div class="divider"></div>',
    '<div style="margin-bottom: 4px;">',
    '<div class="section-header">',
    '<span>ITEM</span>',
    '<span class="text-center">QTY</span>',
    '</div>',
    '<div style="border-top: 1px dashed #000; margin-bottom: 2px;"></div>',
    itemRows,
    '</div>',
    '<div class="divider"></div>',
    '<div class="footer-text bold">Thank you!</div>',
    '<div class="footer-text small">Kitchen Token</div>',
    '</div>',
    '</body>',
    '</html>',
  ].join('\n');
}

/**
 * Print category-wise tokens (one token per category, batched together)
 */
export async function printCategoryTokens(data: DirectReceiptData): Promise<void> {
  const widthMm = detectPrinterWidth();
  // Itemize every DEAL line into its components (each under its own catalog
  // category) so deals get the SAME category-wise tokens as regular items.
  const groups = groupItemsByCategory(expandCategoryTokenItems(data.items));

  // Build all token HTML in one page
  const tokenPages: string[] = [];
  for (const [category, items] of Array.from(groups.entries())) {
    const html = buildCategoryTokenHTML(data, widthMm, category, items);
    tokenPages.push(html);
  }

  // Combine all tokens into a single print job (no delay between prints)
  if (tokenPages.length > 0) {
    const combinedHTML = tokenPages.map(html => html).join('<div style="page-break-after: always;"></div>');
    await printViaHiddenIframeHTML(combinedHTML);
  }
}

/**
 * Print via hidden iframe with custom HTML
 */
function printViaHiddenIframeHTML(html: string): Promise<void> {
  return new Promise((resolve) => {
    document.querySelectorAll('iframe[data-pos-print]').forEach((n) => n.remove());

    const iframe = document.createElement('iframe');
    iframe.setAttribute('data-pos-print', '1');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const cleanup = () => { try { iframe.remove(); } catch {} };

    iframe.onload = () => {
      const win = iframe.contentWindow;
      if (!win) { cleanup(); resolve(); return; }
      let printed = false;
      const doPrint = () => {
        if (printed) return;
        printed = true;
        try { win.focus(); win.print(); } catch {}
        setTimeout(cleanup, 2000);
        setTimeout(resolve, 2000);
      };
      win.addEventListener('afterprint', () => setTimeout(cleanup, 200));
      setTimeout(doPrint, 200);
    };

    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
    }
  });
}
