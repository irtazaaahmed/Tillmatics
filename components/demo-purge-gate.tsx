'use client';

import { useEffect } from 'react';
import { purgeAllDemoData } from '@/lib/demo-data';
import { seedAllDummyData } from '@/lib/dummy-seed';

/**
 * Runs the one-time removal of everything an older build shipped as demo data.
 * Mounted in the root layout so every entry point (till, admin, /operations)
 * passes through it once per device; the stores re-read through their own
 * cross-tab listeners, so the purged lists disappear from an open screen too.
 */
export function DemoPurgeGate() {
  useEffect(() => {
    purgeAllDemoData();
    seedAllDummyData();
  }, []);

  return null;
}
