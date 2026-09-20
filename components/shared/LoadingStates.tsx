import React, { memo } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

export const LoadingSpinner = memo(() => (
  <div className="flex items-center justify-center">
    <div className="w-8 h-8 border-4 border-gray-200 border-t-black rounded-full animate-spin" />
  </div>
));

LoadingSpinner.displayName = 'LoadingSpinner';

export const OrderEntrySkeletonLoader = memo(() => (
  <div className="space-y-3 p-4">
    {[...Array(3)].map((_, i) => (
      <Skeleton key={i} className="h-16 w-full rounded-lg" />
    ))}
  </div>
));

OrderEntrySkeletonLoader.displayName = 'OrderEntrySkeletonLoader';

export const OrderHistorySkeletonLoader = memo(() => (
  <div className="space-y-3 p-3">
    {[...Array(5)].map((_, i) => (
      <Skeleton key={i} className="h-24 w-full rounded-lg" />
    ))}
  </div>
));

OrderHistorySkeletonLoader.displayName = 'OrderHistorySkeletonLoader';

export const ProductListSkeletonLoader = memo(() => (
  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 p-3">
    {[...Array(8)].map((_, i) => (
      <div key={i} className="rounded-xl border border-gray-100 bg-white p-3 shadow-xs space-y-2">
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    ))}
  </div>
));

ProductListSkeletonLoader.displayName = 'ProductListSkeletonLoader';

export const ReceiptSkeletonLoader = memo(() => (
  <div className="p-6 space-y-4 rounded-xl border border-gray-100 bg-white shadow-xs">
    <Skeleton className="h-6 w-1/3" />
    <div className="space-y-2.5 pt-2">
      {[...Array(6)].map((_, i) => (
        <div key={i} className="flex justify-between items-center">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-1/4" />
        </div>
      ))}
    </div>
    <div className="pt-4 border-t border-gray-100 space-y-2">
      <div className="flex justify-between">
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-5 w-1/4" />
      </div>
      <Skeleton className="h-10 w-full rounded-lg" />
    </div>
  </div>
));

ReceiptSkeletonLoader.displayName = 'ReceiptSkeletonLoader';

/* =========================================================================
   COMPREHENSIVE DASHBOARD SKELETON
   ========================================================================= */
export const DashboardSkeleton = memo(() => (
  <div className="flex flex-col gap-6 p-4 sm:p-6 w-full animate-fadeIn">
    {/* KPI stat grid */}
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {[...Array(4)].map((_, i) => (
        <div key={i} className="rounded-xl border border-gray-100 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-7 w-7 rounded-md" />
          </div>
          <Skeleton className="h-7 w-28" />
          <Skeleton className="h-3 w-16" />
        </div>
      ))}
    </div>

    {/* Charts and Tables */}
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 rounded-xl border border-gray-100 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-8 w-24 rounded-md" />
        </div>
        <Skeleton className="h-[280px] w-full rounded-lg" />
      </div>
      <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-xs space-y-4">
        <Skeleton className="h-5 w-28" />
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="flex items-center justify-between py-1.5">
              <div className="flex items-center gap-3">
                <Skeleton className="h-9 w-9 rounded-full" />
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-24" />
                  <Skeleton className="h-3 w-16" />
                </div>
              </div>
              <Skeleton className="h-4 w-12" />
            </div>
          ))}
        </div>
      </div>
    </div>
  </div>
));

DashboardSkeleton.displayName = 'DashboardSkeleton';

/* =========================================================================
   MODULAR TABLE SKELETON
   ========================================================================= */
export const TableSkeleton = memo(({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) => (
  <div className="w-full rounded-xl border border-gray-100 bg-white overflow-hidden shadow-xs">
    {/* Table Header */}
    <div className="p-4 border-b border-gray-100 flex items-center justify-between gap-4">
      <Skeleton className="h-9 w-64 rounded-lg" />
      <div className="flex gap-2">
        <Skeleton className="h-9 w-24 rounded-lg" />
        <Skeleton className="h-9 w-24 rounded-lg" />
      </div>
    </div>
    {/* Table Body */}
    <div className="p-4 space-y-3">
      {/* Header row */}
      <div className="grid gap-4 py-2 border-b border-gray-100" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {[...Array(cols)].map((_, i) => (
          <Skeleton key={i} className="h-4 w-3/4" />
        ))}
      </div>
      {/* Data rows */}
      {[...Array(rows)].map((_, r) => (
        <div key={r} className="grid gap-4 py-3 border-b border-gray-50 items-center" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {[...Array(cols)].map((_, c) => (
            <Skeleton key={c} className="h-4 w-4/5" />
          ))}
        </div>
      ))}
    </div>
  </div>
));

TableSkeleton.displayName = 'TableSkeleton';

/* =========================================================================
   INVENTORY VIEW SKELETON
   ========================================================================= */
export const InventorySkeleton = memo(() => (
  <div className="flex flex-col gap-6 p-4 sm:p-6 w-full animate-fadeIn">
    {/* Tabs Bar */}
    <div className="flex items-center justify-between border-b border-gray-100 pb-3">
      <div className="flex gap-2">
        {[...Array(6)].map((_, i) => (
          <Skeleton key={i} className="h-9 w-24 rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-9 w-32 rounded-lg" />
    </div>
    {/* Stats row */}
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {[...Array(4)].map((_, i) => (
        <Skeleton key={i} className="h-20 w-full rounded-xl" />
      ))}
    </div>
    {/* Table */}
    <TableSkeleton rows={7} cols={6} />
  </div>
));

InventorySkeleton.displayName = 'InventorySkeleton';

/* =========================================================================
   FLEET & LOGISTICS SKELETON
   ========================================================================= */
export const FleetSkeleton = memo(() => (
  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 p-4 sm:p-6 w-full h-[calc(100vh-120px)] animate-fadeIn">
    <div className="lg:col-span-2 rounded-xl border border-gray-100 bg-white p-4 shadow-xs relative overflow-hidden flex flex-col">
      <div className="flex justify-between items-center mb-4">
        <Skeleton className="h-6 w-36" />
        <Skeleton className="h-8 w-28 rounded-lg" />
      </div>
      <Skeleton className="h-full w-full rounded-lg" />
    </div>
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-xs space-y-4">
      <Skeleton className="h-6 w-32" />
      <div className="space-y-3">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="rounded-lg border border-gray-100 p-3 space-y-2">
            <div className="flex justify-between">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-12 rounded-full" />
            </div>
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        ))}
      </div>
    </div>
  </div>
));

FleetSkeleton.displayName = 'FleetSkeleton';

/* =========================================================================
   CASHIER POS SKELETON
   ========================================================================= */
export const CashierSkeleton = memo(() => (
  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 w-full h-[calc(100vh-60px)] animate-fadeIn">
    {/* Left Categories & Items */}
    <div className="lg:col-span-8 flex flex-col gap-4">
      <div className="flex gap-2 overflow-x-auto pb-2">
        {[...Array(6)].map((_, i) => (
          <Skeleton key={i} className="h-10 w-28 rounded-xl shrink-0" />
        ))}
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-3 flex-1 overflow-hidden">
        {[...Array(12)].map((_, i) => (
          <div key={i} className="rounded-xl border border-gray-100 bg-white p-3 space-y-2 flex flex-col justify-between">
            <Skeleton className="h-24 w-full rounded-lg" />
            <div className="space-y-1">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3.5 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
    {/* Right Order Cart */}
    <div className="lg:col-span-4 rounded-xl border border-gray-100 bg-white p-4 shadow-xs flex flex-col justify-between">
      <div className="space-y-4">
        <div className="flex justify-between items-center pb-3 border-b border-gray-100">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-6 w-16" />
        </div>
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="flex justify-between items-center">
              <div className="space-y-1">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-16" />
              </div>
              <Skeleton className="h-4 w-14" />
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-3 pt-4 border-t border-gray-100">
        <div className="flex justify-between">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-24" />
        </div>
        <Skeleton className="h-12 w-full rounded-xl" />
      </div>
    </div>
  </div>
));

CashierSkeleton.displayName = 'CashierSkeleton';

interface LoadingOverlayProps {
  message?: string;
  show: boolean;
}

export const LoadingOverlay = memo(({ message = 'Processing...', show }: LoadingOverlayProps) => {
  if (!show) return null;

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 animate-fadeIn">
      <div className="bg-white rounded-2xl p-8 flex flex-col items-center gap-4 shadow-2xl border border-gray-100">
        <LoadingSpinner />
        <p className="text-gray-900 font-semibold text-sm">{message}</p>
      </div>
    </div>
  );
});

LoadingOverlay.displayName = 'LoadingOverlay';

interface ErrorMessageProps {
  message: string;
  onDismiss?: () => void;
}

export const ErrorMessage = memo(({ message, onDismiss }: ErrorMessageProps) => (
  <div className="p-4 bg-red-50/80 border border-red-200/80 rounded-xl flex items-start gap-3 mb-4 animate-fadeIn">
    <span className="text-red-600 text-lg flex-shrink-0">⚠️</span>
    <div className="flex-1">
      <p className="text-red-700 font-medium text-sm">{message}</p>
    </div>
    {onDismiss && (
      <button
        onClick={onDismiss}
        className="text-red-500 hover:text-red-700 text-xl font-bold flex-shrink-0 leading-none"
      >
        ×
      </button>
    )}
  </div>
));

ErrorMessage.displayName = 'ErrorMessage';

interface SuccessMessageProps {
  message: string;
  onDismiss?: () => void;
}

export const SuccessMessage = memo(({ message, onDismiss }: SuccessMessageProps) => (
  <div className="p-4 bg-emerald-50/80 border border-emerald-200/80 rounded-xl flex items-start gap-3 mb-4 animate-fadeIn">
    <span className="text-emerald-600 text-lg flex-shrink-0">✓</span>
    <div className="flex-1">
      <p className="text-emerald-700 font-medium text-sm">{message}</p>
    </div>
    {onDismiss && (
      <button
        onClick={onDismiss}
        className="text-emerald-500 hover:text-emerald-700 text-xl font-bold flex-shrink-0 leading-none"
      >
        ×
      </button>
    )}
  </div>
));

SuccessMessage.displayName = 'SuccessMessage';
