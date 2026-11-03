'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { getCurrency } from '@/lib/pos-store';

interface ReceiptItem {
  name: string;
  quantity: number;
  price: number;
  total?: number;
  notes?: string;
  category?: string;
}

interface ReceiptData {
  orderNumber: number;
  tokenNumber: number;
  businessDate?: string;
  items: ReceiptItem[];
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
}

interface CategorySlipConfig {
  categories: {
    name: string;
    items: string[];
  }[];
  generateSeparateSlips: boolean;
}

interface PrintReceiptProps {
  data: ReceiptData | null;
  isOpen: boolean;
  onClose: () => void;
  categoryConfig?: CategorySlipConfig;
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

export default function PrintReceipt({ data, isOpen, onClose, categoryConfig }: PrintReceiptProps) {
  const [printing, setPrinting] = useState(false);
  const [printingPreview, setPrintingPreview] = useState(false);
  const receiptRef = useRef<HTMLDivElement>(null);

  const detectPrinterWidth = (): number => {
    if (typeof window === 'undefined') return 80;
    try {
      const stored = localStorage.getItem('printer-width-mm');
      if (stored === '80' || stored === '58') return Number(stored);
    } catch {}
    const ua = navigator.userAgent || '';
    if (/SPEEDX-?200/i.test(ua)) return 80;
    return 80;
  };

  const groupedItems = useMemo(() => {
    if (!categoryConfig?.generateSeparateSlips) return null;
    return categoryConfig.categories.map(cat => ({
      ...cat,
      items: data?.items.filter(item => cat.items.includes(item.name)) || []
    })).filter(group => group.items.length > 0);
  }, [data?.items, categoryConfig]);

  const printCategorySlips = () => {
    if (!data) return;
    setPrinting(true);

    const widthMm = detectPrinterWidth();
    const printableMm = widthMm - 6;

    groupedItems?.forEach((group, idx) => {
      setTimeout(() => {
        const slipWindow = window.open('', '_blank', `width=${Math.round(widthMm * 4)},height=400`);
        if (!slipWindow) return;

        const slipHTML = [
          '<!DOCTYPE html>',
          '<html>',
          '<head>',
          '<title>Token Slip - ' + data.orderNumber + '</title>',
          '<style>',
          '@page { size: ' + widthMm + 'mm auto; margin: 0; }',
          'html, body { margin: 0; padding: 0; background: #fff; color: #000; }',
          'body { font-family: "Courier New", monospace; font-size: 10px; line-height: 1.2; width: ' + printableMm + 'mm; }',
          '.slip { padding: 2mm 1mm; }',
          '.header { text-align: center; margin-bottom: 3px; border-bottom: 1px dashed #000; padding-bottom: 3px; }',
          '.title { font-weight: bold; font-size: 12px; }',
          '.info { font-size: 8px; margin: 1px 0; }',
          '.items { margin: 3px 0; }',
          '.item-row { display: flex; justify-content: space-between; margin: 2px 0; font-size: 9px; }',
          '.footer { text-align: center; margin-top: 3px; font-size: 8px; border-top: 1px dashed #000; padding-top: 3px; }',
          '</style>',
          '</head>',
          '<body>',
          '<div class="slip">',
          '<div class="header">',
          '<div class="title">' + group.name.toUpperCase() + ' SLIP</div>',
          '<div class="info">Invoice: ORD-' + String(data.orderNumber).padStart(5, '0') + '</div>',
          '<div class="info">Token: ' + data.tokenNumber + '</div>',
          '<div class="info">Date: ' + formatDate(data.timestamp) + '</div>',
          '<div class="info">Time: ' + formatTime(data.timestamp) + '</div>',
          '</div>',
          '<div class="items">',
          group.items.map(item =>
            '<div class="item-row">' +
              '<span>' + item.name + '</span>' +
              '<span>x' + item.quantity + '</span>' +
            '</div>'
          ).join(''),
          '</div>',
          '<div class="footer">',
          '<div>Order #: ' + data.orderNumber + ' | Token: ' + data.tokenNumber + '</div>',
          '<div>Thank you!</div>',
          '</div>',
          '</div>',
          '</body>',
          '</html>'
        ].join('\n');

        slipWindow.document.open();
        slipWindow.document.write(slipHTML);
        slipWindow.document.close();

        setTimeout(() => {
          slipWindow.print();
          setTimeout(() => slipWindow.close(), 500);
        }, 300);
      }, idx * 1000);
    });

    setTimeout(() => {
      setPrinting(false);
    }, (groupedItems?.length || 0) * 1000 + 500);
  };

  const printCombinedReceipt = () => {
    if (!data) return;
    setPrinting(true);

    const widthMm = detectPrinterWidth();
    const printableMm = widthMm - 6;
    const orderLabel = 'ORD-' + String(data.orderNumber).padStart(5, '0');

    const itemRows = data.items
      .map((it) => {
        const lineTotal = it.total ?? it.price * it.quantity;
        return (
          '<div class="item-row">' +
            '<div class="item-name">' + it.name + '</div>' +
            '<div class="item-detail">' +
              '<span>' + it.quantity + ' x ' + getCurrency().symbol + ' ' + it.price.toFixed(2) + '</span>' +
              '<span class="item-total">' + getCurrency().symbol + ' ' + lineTotal.toFixed(2) + '</span>' +
            '</div>' +
            (it.notes ? '<div class="note"> > ' + it.notes + '</div>' : '') +
          '</div>'
        );
      })
      .join('');

    const discountRow = data.discount
      ? '<div class="row"><span>Discount (' + (data.discount.type === 'percentage' ? data.discount.value + '%' : getCurrency().symbol + data.discount.value) + ')</span><span>-' + getCurrency().symbol + ' ' + data.discount.amount.toFixed(2) + '</span></div>'
      : '';
    const taxRow = data.tax
      ? '<div class="row"><span>' + data.tax.name + ' (' + data.tax.rate + '%)</span><span>' + getCurrency().symbol + ' ' + data.tax.amount.toFixed(2) + '</span></div>'
      : '<div class="row"><span>GST (0%)</span><span>' + getCurrency().symbol + ' 0</span></div>';

    const paymentRows = [
      data.cash > 0 ? '<div class="row"><span>Cash</span><span>' + getCurrency().symbol + ' ' + data.cash.toFixed(2) + '</span></div>' : '',
      data.card > 0 ? '<div class="row"><span>Card</span><span>' + getCurrency().symbol + ' ' + data.card.toFixed(2) + '</span></div>' : '',
      data.online > 0 ? '<div class="row"><span>Online</span><span>' + getCurrency().symbol + ' ' + data.online.toFixed(2) + '</span></div>' : '',
      data.credit > 0 ? '<div class="row"><span>Credit</span><span>' + getCurrency().symbol + ' ' + data.credit.toFixed(2) + '</span></div>' : '',
      data.change > 0 ? '<div class="row"><span>Change</span><span>' + getCurrency().symbol + ' ' + data.change.toFixed(2) + '</span></div>' : '',
    ].join('');

    const receiptHTML = [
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
      '  body { font-family: "Rubik", sans-serif; }',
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
          (data.tableNumber ? '<div class="row"><span>Table:</span><span>' + data.tableNumber + '</span></div>' : '') +
          (data.waiterName ? '<div class="row"><span>Waiter:</span><span>' + data.waiterName + '</span></div>' : '') +
          (data.customerName ? '<div class="row"><span>Customer:</span><span>' + data.customerName + '</span></div>' : '') +
          (data.riderName ? '<div class="row"><span>Rider:</span><span>' + data.riderName + '</span></div>' : ''),
        '</div>',
        '<div class="divider"></div>',
        '<div class="center" style="margin: 6px 0 4px;">',
          '<div class="token-label">TOKEN NUMBER</div>',
          '<div class="token-value">' + String(data.tokenNumber).padStart(2, '0') + '</div>',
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
          '<div class="row"><span>Subtotal</span><span>' + getCurrency().symbol + ' ' + data.subtotal.toFixed(2) + '</span></div>',
          (data.discount ? '<div class="row"><span>Disc (' + (data.discount.type === 'percentage' ? data.discount.value + '%' : getCurrency().symbol + ' ' + data.discount.value) + ')</span><span>-' + getCurrency().symbol + ' ' + data.discount.amount.toFixed(2) + '</span></div>' : ''),
          taxRow,
          '<div style="border-top: 1px dashed #000; margin: 2px 0;"></div>',
          '<div class="row" style="font-size: 12px; font-weight: bold;"><span>TOTAL</span><span>' + getCurrency().symbol + ' ' + data.total.toFixed(2) + '</span></div>',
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

    const printWindow = window.open('', '_blank', `width=${Math.round(widthMm * 4)},height=800`);
    if (!printWindow) {
      setPrinting(false);
      return;
    }

    printWindow.document.open();
    printWindow.document.write(receiptHTML);
    printWindow.document.close();

    setTimeout(() => {
      printWindow.print();
      setTimeout(() => {
        printWindow.close();
        setPrinting(false);
      }, 500);
    }, 300);
  };

  const handlePrintCombined = () => {
    printCombinedReceipt();
  };

  const handlePrintCategorySlips = () => {
    printCategorySlips();
  };

  if (!isOpen || !data) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-sm mx-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        {/* Receipt Preview */}
        <div 
          ref={receiptRef}
          id="receipt-content" 
          className="p-4"
          style={{ width: '288px', fontFamily: 'monospace', fontSize: '11px' }}
        >
          {/* Header */}
          <div className="text-center mb-3">
            <div className="w-10 h-10 mx-auto bg-black rounded-full flex items-center justify-center mb-1">
              <span className="text-white font-bold text-lg">B</span>
            </div>
            <h2 className="text-sm font-bold">BistroOS</h2>
            <p className="text-[9px]">123 Restaurant Street, City</p>
            <p className="text-[9px]">Tel: +92 300 1234567</p>
            <p className="text-[9px]">NTN: 1234567-8</p>
          </div>

          <div className="border-t border-dashed border-black my-2" />

          {/* Order Info */}
          <div className="text-[10px] mb-2">
            <div className="flex justify-between">
              <span>Order:</span>
              <span>ORD-{String(data.orderNumber).padStart(5, '0')}</span>
            </div>
            <div className="flex justify-between">
              <span>Token:</span>
              <span>{data.tokenNumber}</span>
            </div>
            <div className="flex justify-between">
              <span>Date:</span>
              <span>{formatDate(data.timestamp)}</span>
            </div>
            <div className="flex justify-between">
              <span>Type:</span>
              <span>{data.orderType.toUpperCase()}</span>
            </div>
            {data.tableNumber && (
              <div className="flex justify-between">
                <span>Table:</span>
                <span>{data.tableNumber}</span>
              </div>
            )}
            {data.waiterName && (
              <div className="flex justify-between">
                <span>Waiter:</span>
                <span>{data.waiterName}</span>
              </div>
            )}
            {data.customerName && (
              <div className="flex justify-between">
                <span>Customer:</span>
                <span>{data.customerName}</span>
              </div>
            )}
            {data.riderName && (
              <div className="flex justify-between">
                <span>Rider:</span>
                <span>{data.riderName}</span>
              </div>
            )}
          </div>

          <div className="border-t border-dashed border-black my-2" />

          {/* Items */}
          <div className="mb-2">
            <div className="grid grid-cols-3 text-[9px] font-bold border-b border-dashed border-black pb-1 mb-1">
              <span>ITEM</span>
              <span className="text-center">QTY</span>
              <span className="text-right">TOTAL</span>
            </div>
            {data.items.map((item, idx) => (
              <div key={idx} className="mb-1">
                <div className="text-[10px]">{item.name}</div>
                <div className="flex justify-between text-[9px]">
                  <span>{item.quantity} x {getCurrency().symbol} {item.price.toFixed(2)}</span>
                  <span>{getCurrency().symbol} {(item.price * item.quantity).toFixed(2)}</span>
                </div>
                {item.notes && (
                  <div className="text-[8px] text-gray-500 ml-1">
                    &gt; {item.notes}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="border-t border-dashed border-black my-2" />

          {/* Totals */}
          <div className="text-[10px]">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{getCurrency().symbol} {data.subtotal.toFixed(2)}</span>
            </div>
            {data.discount && (
              <div className="flex justify-between">
                <span>Disc ({data.discount.type === 'percentage' ? data.discount.value + '%' : getCurrency().symbol + ' ' + data.discount.value})</span>
                <span>-{getCurrency().symbol} {data.discount.amount.toFixed(2)}</span>
              </div>
            )}
            {data.tax && (
              <div className="flex justify-between">
                <span>{data.tax.name} ({data.tax.rate}%)</span>
                <span>{getCurrency().symbol} {data.tax.amount.toFixed(2)}</span>
              </div>
            )}
            <div className="border-t border-dashed border-black my-1" />
            <div className="flex justify-between font-bold text-[12px]">
              <span>TOTAL</span>
              <span>{getCurrency().symbol} {data.total.toFixed(2)}</span>
            </div>
            <div className="border-t border-dashed border-black my-1" />
            {data.cash > 0 && (
              <div className="flex justify-between">
                <span>Cash</span>
                <span>{getCurrency().symbol} {data.cash.toFixed(2)}</span>
              </div>
            )}
            {data.card > 0 && (
              <div className="flex justify-between">
                <span>Card</span>
                <span>{getCurrency().symbol} {data.card.toFixed(2)}</span>
              </div>
            )}
            {data.online > 0 && (
              <div className="flex justify-between">
                <span>Online</span>
                <span>{getCurrency().symbol} {data.online.toFixed(2)}</span>
              </div>
            )}
            {data.credit > 0 && (
              <div className="flex justify-between">
                <span>Credit</span>
                <span>{getCurrency().symbol} {data.credit.toFixed(2)}</span>
              </div>
            )}
            {data.change > 0 && (
              <div className="flex justify-between">
                <span>Change</span>
                <span>{getCurrency().symbol} {data.change.toFixed(2)}</span>
              </div>
            )}
          </div>

          <div className="border-t border-dashed border-black my-2" />

          {/* Footer */}
          <div className="text-center text-[9px]">
            <p className="font-bold">Thank you for visiting!</p>
            <p>Please visit again</p>
            <p className="text-[8px] text-gray-500 mt-1">
              Printer: BistroOS (80mm)
            </p>
          </div>
        </div>

        {/* Action Buttons - TWO BUTTONS */}
        <div className="p-4 border-t border-gray-200 space-y-3">
          {/* Category Token Slips Button */}
          {categoryConfig?.generateSeparateSlips && groupedItems && groupedItems.length > 0 && (
            <button
              onClick={handlePrintCategorySlips}
              disabled={printing}
              className="w-full py-3 px-4 bg-blue-600 text-white rounded-lg font-semibold text-sm flex items-center justify-center gap-2 hover:bg-blue-700 transition-colors disabled:bg-gray-400"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              {printing ? 'Printing...' : `Print Category Slips (${groupedItems.length} slips)`}
            </button>
          )}

          {/* Combined Detailed Receipt Button */}
          <button
            onClick={handlePrintCombined}
            disabled={printing}
            className="w-full py-3 px-4 bg-black text-white rounded-lg font-semibold text-sm flex items-center justify-center gap-2 hover:bg-gray-900 transition-colors disabled:bg-gray-400"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            {printing ? 'Printing...' : 'Print Detailed Receipt'}
          </button>

          {/* Close Button */}
          <button
            onClick={onClose}
            className="w-full py-3 px-4 border-2 border-gray-200 rounded-lg font-semibold text-sm text-gray-700 hover:bg-gray-50 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export default PrintReceipt;