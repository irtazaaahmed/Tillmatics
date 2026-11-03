'use client';

import KitchenScreen from '@/components/foh/kitchen-screen';

/**
 * KDS route — mounts the Kitchen Display Screen directly. The `[screen]` segment
 * lets several kitchen displays open their own tab (e.g. /kds/main, /kds/grill).
 * Nothing in the app links here, so it is reachable only by typing the URL, and
 * it has no logout and no settings drawer of its own — the admin sidebar's
 * Front of House → Kitchen Display entry is the wired path.
 */
export default function KdsScreenPage() {
  return (
    <div className="h-screen w-full">
      <KitchenScreen />
    </div>
  );
}
