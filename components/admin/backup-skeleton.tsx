'use client';

/**
 * Backup — shimmer skeleton.
 *
 * Placeholder shown while the real Backup screen content is not rendered:
 * mirrors the live page's layout (KPI strip → pipeline + schedule → storage
 * dashboard → history table → restore panel) using the shared premium
 * shimmer from `components/ui/skeleton` / globals.css.
 *
 * Purely presentational — no store, no state. The real screen lives in
 * `backup-tab.tsx` and swaps back in via one render line in admin-panel.
 */

import { memo } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

const BackupSkeleton = memo(function BackupSkeleton() {
  return (
    <div className="flex animate-in flex-col gap-5 fade-in duration-300" role="status" aria-busy="true" aria-label="Loading backup">
      {/* KPI strip */}
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-5 w-24" />
            </div>
          </div>
        ))}
      </div>

      {/* Pipeline + schedule */}
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {/* Create backup — 4-step pipeline */}
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-6 w-20 rounded-full" />
          </div>
          <div className="mt-5 space-y-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-9 w-9 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
                <Skeleton className={`h-5 w-5 shrink-0 rounded-full ${i > 1 ? 'opacity-40' : ''}`} />
              </div>
            ))}
          </div>
          <div className="mt-5 flex items-center gap-3">
            <Skeleton className="h-2 flex-1 rounded-full" />
            <Skeleton className="h-3 w-10" />
          </div>
          <Skeleton className="mt-5 h-11 w-full rounded-lg" />
        </div>

        {/* Schedule, retention & encryption */}
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <Skeleton className="h-5 w-44" />
          <div className="mt-5 space-y-4">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="flex items-center justify-between rounded-lg border border-gray-100 p-3">
                <div className="min-w-0 space-y-1.5">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-3 w-44" />
                </div>
                <Skeleton className="h-6 w-11 shrink-0 rounded-full" />
              </div>
            ))}
            <div className="flex gap-2 pt-1">
              <Skeleton className="h-9 flex-1 rounded-lg" />
              <Skeleton className="h-9 flex-1 rounded-lg" />
            </div>
          </div>
        </div>
      </div>

      {/* Storage dashboard */}
      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-24" />
        </div>
        <Skeleton className="mt-4 h-3 w-full rounded-full" />
        <div className="mt-3 flex gap-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>

      {/* Backup history table */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-100 p-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-9 w-28 rounded-lg" />
        </div>
        <div className="grid gap-4 border-b border-gray-100 p-4" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
          {[...Array(5)].map((_, i) => (
            <Skeleton key={i} className="h-3.5 w-3/4" />
          ))}
        </div>
        {[...Array(5)].map((_, r) => (
          <div
            key={r}
            className="grid items-center gap-4 border-b border-gray-50 p-4 last:border-b-0"
            style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}
          >
            {[...Array(5)].map((_, c) => (
              <Skeleton key={c} className={`h-4 ${c === 0 ? 'w-4/5' : 'w-3/5'}`} />
            ))}
          </div>
        ))}
      </div>

      {/* Restore panel */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-5">
        <div className="flex items-start gap-3">
          <Skeleton className="h-9 w-9 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </div>
          <Skeleton className="hidden h-10 w-56 shrink-0 rounded-lg sm:block" />
        </div>
      </div>

      {/* Storage note */}
      <div className="flex items-center gap-2 px-1">
        <Skeleton className="h-3.5 w-3.5 shrink-0" />
        <Skeleton className="h-3 w-96 max-w-full" />
      </div>
    </div>
  );
});

export default BackupSkeleton;
