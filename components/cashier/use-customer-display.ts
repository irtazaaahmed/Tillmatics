'use client';

import { useEffect, useRef } from 'react';
import { CUSTOMER_DISPLAY_KEY, RECEIPT_VISIBLE_MS, publicCustomerSnapshot, type CustomerDisplayInput } from '@/lib/customer-display';

export function useCustomerDisplay(input: CustomerDisplayInput) {
  const source = JSON.stringify(input);
  const current = useRef({ source, expiresAt: null as number | null });
  useEffect(() => {
    current.current = { source, expiresAt: input.view === 'receipt' ? Date.now() + RECEIPT_VISIBLE_MS : null };
  }, [source, input.view]);
  useEffect(() => {
    // A display lease is not a credential; LAN HTTP may lack randomUUID.
    const session = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    let claimed = false;
    const publish = () => {
      try {
        // A second cashier instance takes ownership; an older tab cannot
        // overwrite its ticket or erase it when that older tab closes.
        if (claimed && JSON.parse(localStorage.getItem(CUSTOMER_DISPLAY_KEY) || 'null')?.owner !== session) return;
        const { source: latest, expiresAt } = current.current;
        localStorage.setItem(CUSTOMER_DISPLAY_KEY, JSON.stringify(publicCustomerSnapshot(JSON.parse(latest), session, Date.now(), expiresAt)));
        claimed = true;
      } catch { /* The public screen reports an unavailable/stale connection. */ }
    };
    publish();
    const timer = setInterval(publish, 10_000);
    window.addEventListener('customer-display:update', publish);
    return () => {
      clearInterval(timer);
      window.removeEventListener('customer-display:update', publish);
      try {
        if (JSON.parse(localStorage.getItem(CUSTOMER_DISPLAY_KEY) || 'null')?.owner === session) localStorage.removeItem(CUSTOMER_DISPLAY_KEY);
      } catch { /* No business data is stored here. */ }
    };
  }, []);
  useEffect(() => { window.dispatchEvent(new Event('customer-display:update')); }, [source]);
}
