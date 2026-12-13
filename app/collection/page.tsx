'use client';

import { useBrand } from '@/lib/brand-store';
import { collectionTickets } from '@/lib/collection-display';
import { useDisplayFeed } from '@/components/displays/use-display-feed';

export default function CollectionDisplayPage() {
  const brand = useBrand();
  const feed = useDisplayFeed('pos:orders');
  const tickets = collectionTickets(feed.value, feed.now);
  const unavailable = feed.failed || (feed.value !== null && !Array.isArray(feed.value));
  return <main className="flex h-svh min-h-0 flex-col overflow-hidden bg-neutral-950 p-4 text-white sm:p-8">
    <header className="mb-5 flex shrink-0 flex-wrap items-baseline justify-between gap-2">
      <h1 className="break-words text-2xl font-semibold sm:text-3xl">{brand.name}</h1>
      <p className="text-sm text-white/60" role="status">{unavailable ? 'Order updates unavailable — please ask at the counter' : "This terminal's takeaway orders"}</p>
    </header>
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
      {(['preparing', 'ready'] as const).map(stage => {
        const rows = tickets.filter(ticket => ticket.stage === stage);
        return <section key={stage} aria-label={stage === 'ready' ? 'Ready for collection' : 'Preparing'} className={`flex min-h-0 flex-col rounded-2xl border ${stage === 'ready' ? 'border-emerald-600/50 bg-emerald-950/40' : 'border-white/15 bg-white/5'}`}>
          <h2 className="shrink-0 border-b border-white/10 p-4 text-xl font-semibold">{stage === 'ready' ? 'Ready for collection' : 'Preparing'} <span className="ml-2 text-sm text-white/50">{rows.length}</span></h2>
          <ul className="grid min-h-0 content-start gap-3 overflow-y-auto p-4 [grid-template-columns:repeat(auto-fit,minmax(110px,1fr))]" aria-live="polite">
            {!rows.length && <li className="col-span-full py-8 text-center text-white/50">{unavailable ? 'Please ask at the counter' : stage === 'ready' ? 'Your number will appear here when ready' : 'No orders waiting'}</li>}
            {rows.map(ticket => <li key={ticket.id} className="rounded-xl bg-black/30 p-3 text-center"><strong className="block break-all text-4xl tabular-nums">#{ticket.number}</strong><span className="mt-2 block text-xs text-white/45">{new Date(ticket.placedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></li>)}
          </ul>
        </section>;
      })}
    </div>
    <p className="mt-4 shrink-0 text-center text-sm text-white/50">Please collect your order when its number appears in Ready.</p>
  </main>;
}
