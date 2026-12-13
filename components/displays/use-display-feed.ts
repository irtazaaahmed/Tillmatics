'use client';

import { useEffect, useState } from 'react';

/** Read-only local feed: no store hydration, default records or mutation APIs. */
export function useDisplayFeed(key: string) {
  const [feed, setFeed] = useState<{ value: unknown; failed: boolean; now: number }>({ value: null, failed: false, now: 0 });
  useEffect(() => {
    const read = () => {
      try {
        const raw = localStorage.getItem(key);
        if (raw && raw.length > 8_000_000) throw new Error('Display feed too large');
        setFeed({ value: raw ? JSON.parse(raw) : null, failed: false, now: Date.now() });
      } catch { setFeed({ value: null, failed: true, now: Date.now() }); }
    };
    const changed = (event: StorageEvent) => { if (event.key === key || event.key === null) read(); };
    read();
    window.addEventListener('storage', changed);
    const timer = setInterval(read, 2000);
    return () => { window.removeEventListener('storage', changed); clearInterval(timer); };
  }, [key]);
  return feed;
}
