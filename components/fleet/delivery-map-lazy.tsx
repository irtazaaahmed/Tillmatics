'use client';

import dynamic from 'next/dynamic'

// Same reasoning as fleet-map-lazy.tsx: a dynamic() call inside a module Fast
// Refresh re-executes hands back a new component type, which remounts Leaflet
// onto the container node its previous instance still owns, and MapContainer
// throws "Map container is being reused by another instance". Keeping the
// dynamic() here, in a module nothing else hot-reloads, avoids it. Leaflet also
// touches window at import, hence ssr: false.
export default dynamic(() => import('./delivery-map'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center rounded-xl border border-border bg-muted/40 text-xs text-muted-foreground">
      Loading map…
    </div>
  ),
})
