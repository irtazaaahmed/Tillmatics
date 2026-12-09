'use client';

import React, { useState } from 'react';
import { getCurrency } from '@/lib/pos-store';

/** Receipt parts that Settings → Receipt can switch off. */
export type ReceiptSectionId =
  | 'header'
  | 'orderInfo'
  | 'items'
  | 'subtotal'
  | 'discount'
  | 'tax'
  | 'total'
  | 'payments'
  | 'footer';

interface ReceiptTemplateProps {
  data: {
    orderNumber: number;
    tokenNumber: number;
    businessDate?: string;
    items: Array<{
      name: string;
      quantity: number;
      price: number;
      total?: number;
      notes?: string;
    }>;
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
    receiptNumber?: number;
    /** Customer's total outstanding credit (udhaar) across ALL their orders.
     *  Positive = owed; shown under the per-order Credit line. */
    customerCreditBalance?: number;
  };
  isPreview?: boolean;
  hiddenSections?: ReceiptSectionId[];
  onClose?: () => void;
  onPrintComplete?: () => void;
}

/** The receipt payload — reused by the Settings → Receipt live preview. */
export type ReceiptTemplateData = ReceiptTemplateProps['data'];

function Divider() {
  return <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/**
 * Thermal receipt template (288px / 80mm class).
 * Rendered inline as a hidden print target, or as a responsive preview
 * modal when `isPreview` is set. The global print stylesheet in
 * app/globals.css hides everything except `.receipt-template` while
 * printing, so this markup is what ends up on paper.
 */
export function ReceiptTemplate({
  data,
  hiddenSections = [],
  isPreview = false,
  onClose = () => {},
  onPrintComplete,
}: ReceiptTemplateProps) {
  const [printing, setPrinting] = useState(false);

  /** Every section is on unless the Settings → Receipt toggle turned it off. */
  const show = (id: ReceiptSectionId) => !hiddenSections.includes(id);

  const detectPrinterType = (): string => {
    if (typeof window === 'undefined') return 'standard';
    const ua = navigator.userAgent || '';
    if (/SPEEDX-?200/i.test(ua)) return 'SPEEDX-200';
    if (/80mm/i.test(ua)) return '80mm';
    if (/58mm/i.test(ua)) return '58mm';
    return 'standard';
  };

  const getPrintableWidth = (): number => {
    const type = detectPrinterType();
    if (type === '58mm') return 58;
    return 80;
  };

  const formatDate = (iso: string): string => {
    try {
      const d = new Date(iso);
      return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return iso;
    }
  };

  const formatTime = (iso: string): string => {
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    } catch {
      return iso;
    }
  };

  const handlePrint = () => {
    setPrinting(true);
    // Simulated print completion (physical printing is handled by the
    // direct-printer service); mirrors the original behaviour.
    setTimeout(() => {
      setPrinting(false);
      onPrintComplete?.();
    }, 1500);
  };

  /** Any sub-total row on screen — keeps TOTAL's divider from doubling up. */
  const totalRowsVisible =
    show('subtotal') || (show('discount') && !!data.discount) || (show('tax') && !!data.tax);

  const receipt = (
    <div
      className="receipt-template"
      style={{
        width: '288px',
        maxWidth: '100%',
        padding: '12px',
        fontFamily: 'monospace',
        fontSize: '11px',
        backgroundColor: 'white',
        color: '#000',
        border: '1px solid #ccc',
        borderRadius: '8px',
        boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
      }}
    >
      {show('header') && (
        <>
          {/* Header */}
          <div className="text-center" style={{ marginBottom: '6px' }}>
            <h2 style={{ fontSize: '14px', fontWeight: 'bold', margin: 0 }}>
              {data.businessName || 'BistroOS'}
            </h2>
            {data.businessTagline && <p style={{ fontSize: '9px', margin: 0 }}>{data.businessTagline}</p>}
            <p style={{ fontSize: '9px', margin: 0 }}>
              {data.businessAddress || '123 Restaurant Street, City'}
            </p>
            <p style={{ fontSize: '9px', margin: 0 }}>Tel: {data.businessPhone || '+92 300 1234567'}</p>
            <p style={{ fontSize: '9px', margin: 0 }}>{data.taxNumber || 'NTN: 1234567-8'}</p>
          </div>

          <Divider />
        </>
      )}

      {show('orderInfo') && (
        <>
          {/* Order Info */}
          <div style={{ marginBottom: '4px' }}>
            <Row label="Order:" value={`BP-${String(data.orderNumber).padStart(5, '0')}`} />
            <Row label="Token:" value={String(data.tokenNumber)} />
            <Row label="Date:" value={`${formatDate(data.timestamp)} ${formatTime(data.timestamp)}`} />
            <Row label="Type:" value={data.orderType.toUpperCase()} />
            {data.tableNumber && <Row label="Table:" value={data.tableNumber} />}
            {data.waiterName && <Row label="Waiter:" value={data.waiterName} />}
            {data.customerName && <Row label="Customer:" value={data.customerName} />}
            {data.riderName && <Row label="Rider:" value={data.riderName} />}
          </div>

          <Divider />
        </>
      )}

      {show('items') && (
        <>
          {/* Items */}
          <div style={{ marginBottom: '4px' }}>
            <div className="grid grid-cols-[1fr_auto_auto_auto] text-[9px] font-bold" style={{ gap: '8px' }}>
              <span>ITEM</span>
              <span>QTY</span>
              <span>PRICE</span>
              <span>TOTAL</span>
            </div>
            <div style={{ borderTop: '1px dashed #000', margin: '2px 0' }} />
            {data.items.map((item, index) => (
              <div key={index}>
                <div className="flex justify-between py-1">
                  <div className="flex-1 text-[11px]">{item.name}</div>
                  <span className="text-center text-[9px]" style={{ width: '28px' }}>
                    {item.quantity}
                  </span>
                  <span className="text-right text-[9px]" style={{ width: '56px' }}>
                    {getCurrency().symbol} {item.price.toFixed(2)}
                  </span>
                  <span className="text-right text-[9px]" style={{ width: '56px' }}>
                    {getCurrency().symbol} {(item.total ?? item.price * item.quantity).toFixed(2)}
                  </span>
                </div>
                {item.notes && (
                  <div className="text-[8px] text-gray-500" style={{ marginLeft: '4px' }}>
                    &gt; {item.notes}
                  </div>
                )}
              </div>
            ))}
          </div>

          <Divider />
        </>
      )}

      {show('subtotal') && (
        <div className="flex justify-between text-[11px]" style={{ marginTop: '2px' }}>
          <span>Subtotal</span>
          <span>{getCurrency().symbol} {data.subtotal.toFixed(2)}</span>
        </div>
      )}
      {show('discount') && data.discount && (
        <div className="flex justify-between text-[10px]">
          <span>
            Disc (
            {data.discount.type === 'percentage' ? `${data.discount.value}%` : `${getCurrency().symbol} ${data.discount.value}`})
          </span>
          <span>- {getCurrency().symbol} {data.discount.amount.toFixed(2)}</span>
        </div>
      )}
      {show('tax') && data.tax && (
        <div className="flex justify-between text-[10px]">
          <span>
            {data.tax.name} ({data.tax.rate}%)
          </span>
          <span>{getCurrency().symbol} {data.tax.amount.toFixed(2)}</span>
        </div>
      )}

      {totalRowsVisible && <Divider />}

      {show('total') && (
        <div className="flex justify-between text-[12px] font-bold">
          <span>TOTAL</span>
          <span>{getCurrency().symbol} {data.total.toFixed(2)}</span>
        </div>
      )}

      {show('payments') && (
        <>
          {/* Payments */}
          <div style={{ borderTop: '2px solid #000', padding: '4px 0', marginTop: '4px' }}>
            {data.cash > 0 && <Row label="Cash" value={`${getCurrency().symbol} ${data.cash.toFixed(2)}`} />}
            {data.card > 0 && <Row label="Card" value={`${getCurrency().symbol} ${data.card.toFixed(2)}`} />}
            {data.online > 0 && <Row label="Online" value={`${getCurrency().symbol} ${data.online.toFixed(2)}`} />}
            {data.credit > 0 && <Row label="Credit" value={`${getCurrency().symbol} ${data.credit.toFixed(2)}`} />}
            {(data.customerCreditBalance ?? 0) > 0 && (
              <Row label="Total Credit (All Orders)" value={`${getCurrency().symbol} ${(data.customerCreditBalance as number).toFixed(2)}`} />
            )}
            {data.change > 0 && <Row label="Change" value={`${getCurrency().symbol} ${data.change.toFixed(2)}`} />}
          </div>

          <Divider />
        </>
      )}

      {show('footer') && (
        /* Footer */
        <div className="text-center text-[9px]">
          <p className="font-bold">Thank you for visiting!</p>
          <p className="text-gray-500">Please visit again</p>
          {data.receiptNumber !== undefined && (
            <p className="text-[8px] text-gray-500">Receipt #{data.receiptNumber}</p>
          )}
          <p className="text-[8px] text-gray-500">
            Printer: {detectPrinterType()} ({getPrintableWidth()}mm)
          </p>
        </div>
      )}
    </div>
  );

  if (!isPreview) return receipt;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4">
      <div className="flex h-[min(770px,88vh)] w-full max-w-md flex-col items-center gap-3 overflow-y-auto rounded-xl bg-white p-4 shadow-2xl">
        <div className="flex w-full items-center justify-between">
          <span className="text-sm font-semibold">
            {printing ? 'Printing…' : 'Receipt Preview'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100"
          >
            Close
          </button>
        </div>
        {receipt}
        <button
          type="button"
          onClick={handlePrint}
          disabled={printing}
          className="w-full rounded-lg bg-black py-2.5 text-sm font-semibold text-white hover:bg-gray-900 disabled:opacity-60"
        >
          {printing ? 'Printing…' : 'Print Receipt'}
        </button>
      </div>
    </div>
  );
}

export default ReceiptTemplate;
