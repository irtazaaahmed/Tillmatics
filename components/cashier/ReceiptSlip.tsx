'use client';

import Image from 'next/image';
import { useBrand } from '@/lib/brand-store';
import { useReceiptSections, type ReceiptSectionId } from '@/lib/receipt-sections';
import { ReceiptPaymentDisplay } from '@/components/cashier/ReceiptPaymentDisplay';
import type { CompletedOrder } from '@/types/cashier';
import { getCurrency } from '@/lib/pos-store';

/**
 * The receipt the cashier screen shows — and prints. Lifted out of
 * `cashier-screen.tsx` verbatim so Settings → Receipt can preview this exact
 * layout instead of a second, drifting template.
 *
 * The till keeps its own `<div ref={receiptPrintRef}>` wrapper and prints that subtree
 * alone; the token stack is a SIBLING of it now, so printing the customer receipt no
 * longer prints the kitchen tickets with it. This component renders a fragment, not a box.
 */

/** The two footer marks, used until the owner uploads their own in Settings. */
const DEFAULT_PAYMENT_IMAGE =
  'https://hebbkx1anhila5yf.public.blob.vercel-storage.com/FBR-WCHjbTsMc0rZz30ntwRzrcstACibPX.png';
const DEFAULT_QR_IMAGE =
  'https://hebbkx1anhila5yf.public.blob.vercel-storage.com/QR%20SCAN-BVxVyNTiL42DSz5nW6yoeICQoODhdH.png';

/** An owner's upload is a `data:` URL, and the app renders those with a plain
 *  `<img>` everywhere else (products, combos, the logo tiles) — keeping them off
 *  the Next optimizer also keeps the print iframe from fetching a URL it cannot
 *  resolve. Hosted defaults still go through `next/image`. */
function FooterImage({ src, alt, size }: { src: string; alt: string; size: number }) {
  return src.startsWith('data:') ? (
    <img src={src} alt={alt} width={size} height={size} />
  ) : (
    <Image src={src} alt={alt} width={size} height={size} />
  );
}

/** `completed` = a settled order (history or just-paid); `draft` = the live ticket.
 *  The two use different containers and only the draft prints item notes. */
export type ReceiptSlipMode = 'completed' | 'draft';

export interface ReceiptSlipItem {
  id: string | number;
  name: string;
  quantity: number;
  price: number | string;
  total: number | string;
  notes?: string;
}

export interface ReceiptSlipModel {
  mode: ReceiptSlipMode;
  /** Number or numeric string — the slip pads it, exactly as the till always did. */
  invoiceNumber: string | number;
  /** Pre-formatted by the caller — the slip never parses a date. */
  dateLabel: string;
  timeLabel: string;
  statusLabel: string;
  tokenNumber: string | number;
  orderType: 'dine-in' | 'takeaway' | 'delivery';
  tableNumber?: string | number | null;
  riderName?: string;
  waiterName?: string;
  /** Already shortened ("...4567") or a name — printed as given. */
  customerLabel?: string;
  deliveryAddress?: string;
  deliveryPhone?: string;
  takeawayPhone?: string;
  takeawayAddress?: string;
  items: ReceiptSlipItem[];
  subtotal?: number;
  tax: { rate: number; amount: number };
  deliveryFee?: number | string;
  discount?: { type: 'percentage' | 'fixed'; value: number; amount: number };
  grandTotal?: number;
  paymentOrder?: CompletedOrder | null;
}

export function ReceiptSlip({
  mode,
  invoiceNumber,
  dateLabel,
  timeLabel,
  statusLabel,
  tokenNumber,
  orderType,
  tableNumber,
  riderName,
  waiterName,
  customerLabel,
  deliveryAddress,
  deliveryPhone,
  takeawayPhone,
  takeawayAddress,
  items,
  subtotal,
  tax,
  deliveryFee,
  discount,
  grandTotal,
  paymentOrder = null,
}: ReceiptSlipModel) {
  const completed = mode === 'completed';
  const brand = useBrand();
  const sections = useReceiptSections();
  const show = (id: ReceiptSectionId) => sections[id];
  const typeLabel =
    orderType === 'dine-in' ? 'Dine In' : orderType === 'takeaway' ? 'Takeaway' : 'Delivery';
  const tableLabel = tableNumber
    ? String(String(tableNumber).replace(/\D/g, '')).padStart(2, '0')
    : '-';
  const hasItems = items.length > 0;

  return (
    <>
      {/* Store Branding — the block itself goes once all three parts are off, so a
          hidden logo cannot leave an empty bordered strip behind. */}
      {(show('logo') || show('businessName') || show('tagline')) && (
        <div className="p-2 text-center border-b-2 border-black mx-2 mt-2 px-2">
          {show('logo') && (
            <div className="mb-1">
              <Image
                src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/bro%20food-lpfl4fSz3d69nbbkHys7noMoXxbSvE.png"
                alt="Logo"
                width={40}
                height={40}
                className="mx-auto"
              />
            </div>
          )}
          {show('businessName') && (
            /* Uppercased because the literal this replaces was — the printed
               header keeps its look whatever case the owner typed. */
            <h2 className="font-bold text-[10px]">{brand.name.toUpperCase()}</h2>
          )}
          {show('tagline') && (
            <p className="text-[10px] text-black">&quot;{brand.tagline}&quot;</p>
          )}
        </div>
      )}

      {/* Order details — invoice rows, token, customer block */}
      {(show('invoice') || show('token') || show('customerInfo')) && (
        <>
          {show('invoice') && (
            <div className="p-2 border-b-2 border-black mb-0.5 mt-1 mx-2">
            <div className="text-[11px] space-y-1 font-semibold">
              <div className="flex justify-between">
                <span>Invoice #</span>
                <span className="font-semibold tabular-nums">
                  {`BP-${String(invoiceNumber).padStart(5, '0')}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Date</span>
                <span className="font-semibold tabular-nums">{dateLabel}</span>
              </div>
              <div className="flex justify-between">
                <span>Time</span>
                <span className="font-semibold tabular-nums">{timeLabel}</span>
              </div>
              <div className="flex justify-between">
                <span>Status</span>
                <span className="font-semibold tabular-nums">{statusLabel}</span>
              </div>
            </div>
          </div>
          )}

          {/* Token Number */}
          {show('token') && (
            <div className="border-b-2 border-black mb-0.5 mx-2">
              <div className="p-1 text-center pb-1 pt-1">
                <p className="text-[11px] text-black font-semibold mb-0">TOKEN NUMBER</p>
                <p className="text-[11px] font-bold">{String(tokenNumber).padStart(2, '0')}</p>
              </div>
            </div>
          )}

          {/* Order Type & Customer Info */}
          {show('customerInfo') && (completed ? (
            <div className="p-2 mx-2 space-y-1 border-b-2 border-black">
              <div className="flex justify-between text-[11px] text-black font-semibold">
                <span>Type: {typeLabel}</span>
                {orderType === 'delivery' && <span>Rider: {riderName || '-'}</span>}
                {orderType === 'dine-in' && <span>Table # {tableLabel}</span>}
              </div>
              {orderType === 'dine-in' && (
                <div className="flex justify-between text-[11px] text-black font-semibold">
                  <span>Waiter: {waiterName || '-'}</span>
                  {customerLabel && <span>Customer: {customerLabel}</span>}
                </div>
              )}
              {orderType === 'delivery' && (
                <div className="flex justify-between text-[11px] text-black font-semibold">
                  <span>Address: {deliveryAddress || '-'}</span>
                  <span>Ph No: {deliveryPhone || '-'}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="p-2 mx-2 space-y-1 border-b-2 border-black">
              <div className="flex justify-between text-[11px] text-black font-semibold">
                <span>Type: {typeLabel}</span>
                <span>
                  {orderType === 'delivery'
                    ? `Rider : ${riderName}`
                    : orderType === 'dine-in'
                      ? `Table # ${tableLabel}`
                      : `Customer: ${customerLabel ?? '-'}`}
                </span>
              </div>
              {orderType === 'delivery' && (
                <div className="flex justify-between text-[11px] text-black font-semibold">
                  <span>Address: {deliveryAddress || '-'}</span>
                  <span>Ph No: {deliveryPhone || '-'}</span>
                </div>
              )}
              {orderType === 'takeaway' && takeawayPhone && (
                <div className="flex justify-between text-[11px] text-black font-semibold">
                  <span>Ph No: {takeawayPhone}</span>
                  {takeawayAddress && <span>Address: {takeawayAddress}</span>}
                </div>
              )}
            </div>
          ))}
        </>
      )}

      {(show('productHeader') || show('items')) && (
        <>
          {/* Product Header */}
          {show('productHeader') && (
            <div className="p-2 border-b-2 border-black mx-2">
              <div
                className="text-[11px] font-semibold text-black grid gap-1"
                style={{ gridTemplateColumns: '2fr 0.5fr 0.75fr 0.75fr' }}
              >
                <span>PRODUCT</span>
                <span className="text-center">QTY</span>
                <span className="text-center">RATE</span>
                <span className="text-right">TOTAL</span>
              </div>
            </div>
          )}

          {/* Product Items */}
          {show('items') && hasItems ? (
            <div
              className={
                completed
                  ? 'border-b-2 border-black flex-1 overflow-y-auto mx-2'
                  : 'space-y-0 mb-2 mx-2'
              }
            >
              {items.map((item, index) => (
                <div key={item.id}>
                  <div
                    className={`py-1 px-2 ${index < items.length - 1 ? 'border-b-2 border-black' : ''}`}
                  >
                    <div
                      className="text-[11px] font-semibold grid gap-1"
                      style={{ gridTemplateColumns: '2fr 0.5fr 0.75fr 0.75fr' }}
                    >
                      <span className="font-semibold">{item.name}</span>
                      <span className="text-center font-semibold">{item.quantity}</span>
                      <span className="text-center font-semibold">Rs{item.price}</span>
                      <span className="text-right font-semibold">Rs{item.total}</span>
                    </div>
                    {!completed && item.notes && (
                      <div className="text-[11px] text-gray-600 mt-0.5">Notes({item.notes})</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </>
      )}

      {/* Subtotal */}
      {show('subtotal') && hasItems && subtotal != null ? (
        <div
          className={
            completed
              ? 'py-0.5 px-2 mx-2 space-y-1'
              : 'py-0.5 px-2 mx-2 border-t-2 border-black'
          }
        >
          <div className="text-[11px] font-semibold flex justify-between">
            <span>Subtotal</span>
            <span>{getCurrency().symbol} {Math.floor(subtotal)}</span>
          </div>
        </div>
      ) : null}

      {/* GST — the rate the till actually charged. Displayed amounts are rounded
          like every other line on this slip; the stored figure keeps its paise. */}
      {show('tax') && (
        <div className="py-0.5 px-2 mx-2">
          <div className="text-[11px] font-semibold flex justify-between">
            <span>GST ({tax.rate}%)</span>
            <span>{getCurrency().symbol} {Math.round(tax.amount)}</span>
          </div>
        </div>
      )}

      {/* Delivery Fee */}
      {show('deliveryFee') && deliveryFee != null && Number(deliveryFee) > 0 ? (
        <div className="py-0.5 px-2 mx-2">
          <div className="text-[11px] font-semibold flex justify-between">
            <span>Delivery Fee</span>
            <span>{getCurrency().symbol} {deliveryFee}</span>
          </div>
        </div>
      ) : null}

      {/* Discount */}
      {show('discount') && discount ? (
        <div className="py-0.5 px-2 mx-2">
          <div className="text-[11px] font-semibold flex justify-between text-black">
            <span>
              Discount {discount.type === 'percentage' ? `(${discount.value}%)` : ''}
            </span>
            <span>- {getCurrency().symbol} {Math.floor(discount.amount)}</span>
          </div>
        </div>
      ) : null}

      {/* Grand Total */}
      {show('total') && hasItems && grandTotal != null ? (
        <div className="p-2 border-t-2 border-b-2 border-black mx-2">
          <div className="text-[11px] font-semibold flex justify-between">
            <span>Grand Total</span>
            <span>{getCurrency().symbol} {Math.floor(grandTotal)}</span>
          </div>
        </div>
      ) : null}

      {/* Payment Method - Unified Receipt Display Component */}
      {show('payments') && paymentOrder && <ReceiptPaymentDisplay order={paymentOrder} />}

      {/* Footer Message — four separate switches, so the block itself goes only when
          all four are off. This is what hid the FBR mark and the QR image: the block
          still checked the retired `footer` key, which no longer exists in the record. */}
      {(show('thankYou') || show('poweredBy') || show('fbrLogo') || show('qrCode')) && (
        <div className="px-2 py-0.5 text-[10px] space-y-1 flex flex-col justify-center">
          {show('thankYou') && (
            <p className="font-semibold mt-0.5 text-center">Thank you for choosing {brand.name}!</p>
          )}
          {show('poweredBy') && (
            <p className="text-gray-600 text-[10px] mt-0.5 text-center">
              Powered by <span className="text-black font-semibold">dev2desk</span>
            </p>
          )}
          {(show('fbrLogo') || show('qrCode')) && (
            <div className="flex gap-8 items-center justify-center py-1">
              {show('fbrLogo') && (
                /* Owner's payment-method image when Settings ▸ Receipt has one; the
                   hosted mark is only the fallback, so nothing changes until upload. */
                <FooterImage
                  src={brand.paymentImage || DEFAULT_PAYMENT_IMAGE}
                  alt="Payment method"
                  size={90}
                />
              )}
              {show('qrCode') && (
                <FooterImage src={brand.qrImage || DEFAULT_QR_IMAGE} alt="QR Code" size={110} />
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

export default ReceiptSlip;
