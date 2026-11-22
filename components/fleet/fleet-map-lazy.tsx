'use client'

import dynamic from 'next/dynamic'

// Lives here rather than in the screens that use it: a dynamic() call inside a
// module Fast Refresh re-executes hands back a new component type, which remounts
// Leaflet onto the container node its previous instance still owns, and MapContainer
// throws "Map container is being reused by another instance".
export default dynamic(() => import('./fleet-map'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[#f1f3f5] text-xs text-gray-400 dark:bg-[#262626]">
      Loading map…
    </div>
  ),
})
