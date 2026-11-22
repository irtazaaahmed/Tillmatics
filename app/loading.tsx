import React from 'react';
import { DashboardSkeleton } from '@/components/shared/LoadingStates';
import { Skeleton } from '@/components/ui/skeleton';

export default function RootLoading() {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#fafafa] dark:bg-[#171717]">
      {/* Sidebar Skeleton */}
      <aside className="hidden md:flex w-64 flex-col border-r border-gray-100 bg-white p-4 justify-between shrink-0">
        <div className="space-y-6">
          {/* Logo / Brand Skeleton */}
          <div className="flex items-center gap-3 px-2">
            <Skeleton className="h-9 w-9 rounded-xl" />
            <div className="space-y-1.5 flex-1">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-16" />
            </div>
          </div>

          {/* Navigation item skeletons */}
          <div className="space-y-2 pt-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-2 py-2">
                <Skeleton className="h-5 w-5 rounded-md" />
                <Skeleton className="h-4 w-28 rounded-md" />
              </div>
            ))}
          </div>
        </div>

        {/* Footer / User Profile Skeleton */}
        <div className="flex items-center gap-3 px-2 pt-4 border-t border-gray-100">
          <Skeleton className="h-9 w-9 rounded-full" />
          <div className="space-y-1 flex-1">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-2.5 w-14" />
          </div>
        </div>
      </aside>

      {/* Main Content Skeleton */}
      <main className="flex-1 flex flex-col overflow-y-auto">
        {/* Header Bar */}
        <header className="h-16 border-b border-gray-100 bg-white px-6 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <Skeleton className="h-6 w-36" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
          <div className="flex items-center gap-3">
            <Skeleton className="h-9 w-48 rounded-lg" />
            <Skeleton className="h-9 w-9 rounded-lg" />
            <Skeleton className="h-9 w-24 rounded-lg" />
          </div>
        </header>

        {/* Dynamic Skeleton Content */}
        <div className="flex-1 p-6">
          <DashboardSkeleton />
        </div>
      </main>
    </div>
  );
}
