'use client';

import { useBrand } from '@/lib/brand-store';
import { CUSTOMER_DISPLAY_KEY, parseCustomerDisplay, visibleCustomerDisplay } from '@/lib/customer-display';
import { useDisplayFeed } from '@/components/displays/use-display-feed';

export default function PoleDisplayPage() {
  const brand = useBrand();
  const feed = useDisplayFeed(CUSTOMER_DISPLAY_KEY);
  const parsed = parseCustomerDisplay(feed.value);
  const unavailable = feed.failed || (feed.value !== null && !parsed);
  const bill = visibleCustomerDisplay(parsed, feed.now);
  const money = (amount: number) => new Intl.NumberFormat('en-PK', { style: 'currency', currency: bill?.currency || 'PKR', maximumFractionDigits: 2 }).format(amount);
  const hasItems = bill && bill.view !== 'idle' && bill.items.length > 0;
  return (
    <main className="flex h-svh min-h-0 flex-col overflow-hidden bg-neutral-950 p-4 text-white sm:p-8">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
        <h1 className="min-w-0 break-words text-xl font-semibold sm:text-3xl">{brand.name}</h1>
        <span role="status" className="text-sm text-white/60">{unavailable ? 'Display unavailable — ask your cashier' : bill ? 'Connected to cashier' : 'Waiting for cashier'}</span>
      </header>
      {!hasItems ? <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
        <h2 className="text-3xl font-semibold sm:text-5xl">Welcome</h2>
        <p className="max-w-lg text-lg text-white/60">Your bill will appear here when your cashier starts an order.</p>
      </div> : <>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 py-4">
          <h2 className="text-xl font-semibold">{bill.view === 'receipt' ? 'Your receipt' : 'Your order'}</h2>
          {bill.orderNumber !== undefined && <span className="text-sm text-white/60">Order #{bill.orderNumber}{bill.tokenNumber ? ` · Token ${bill.tokenNumber}` : ''}</span>}
        </div>
        <ol className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-2" aria-label="Your items">
          {bill.items.map((item, index) => <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 border-b border-white/10 pb-3 text-lg sm:text-2xl">
            <span className="min-w-0 break-words"><span className="mr-3 text-white/50">{item.quantity}×</span>{item.name}</span>
            <span className="max-w-[45vw] break-all text-right tabular-nums">{money(item.total)}</span>
          </li>)}
        </ol>
        <footer className="mt-4 shrink-0 border-t border-white/20 pt-4">
          <dl className="space-y-1 text-sm text-white/70 sm:text-base">
            <div className="flex justify-between gap-4"><dt>Subtotal</dt><dd>{money(bill.subtotal)}</dd></div>
            {bill.discount > 0 && <div className="flex justify-between gap-4"><dt>Discount</dt><dd>−{money(bill.discount)}</dd></div>}
            {bill.tax > 0 && <div className="flex justify-between gap-4"><dt>Tax</dt><dd>{money(bill.tax)}</dd></div>}
            {bill.service > 0 && <div className="flex justify-between gap-4"><dt>Additional charges</dt><dd>{money(bill.service)}</dd></div>}
            <div className="flex flex-wrap items-baseline justify-between gap-3 pt-3 text-2xl font-bold text-white sm:text-4xl"><dt>Total</dt><dd className="break-all tabular-nums">{money(bill.total)}</dd></div>
          </dl>
          <p className="mt-3 text-center text-sm text-white/65" role="status">{bill.view === 'cart' ? 'Please check your items with the cashier.' : bill.status === 'PAID' ? 'Payment recorded. Thank you!' : bill.status === 'PARTIAL' ? 'Partial payment recorded. Please check the balance with your cashier.' : 'Awaiting payment.'}</p>
        </footer>
      </>}
    </main>
  );
}
