'use client';

import type { ReactNode } from 'react';
import { Analytics } from '@vercel/analytics/next';
import { TooltipProvider } from '@/components/ui/tooltip';
import { StandaloneThemeToggle } from '@/components/admin/theme-toggle';
import { ThemeSync } from '@/hooks/useThemeChoice';
import { ErpTableTagWidthSync } from '@/components/erp-table-tag-width-sync';
import { DemoPurgeGate } from '@/components/demo-purge-gate';
import { DesktopStorageSync } from '@/lib/desktop-storage-sync';

export default function InternalBootstrap({ children }: { children: ReactNode }) {
  return <DesktopStorageSync>
    <ThemeSync />
    {process.env.NODE_ENV !== 'production' && <DemoPurgeGate />}
    <ErpTableTagWidthSync />
    <StandaloneThemeToggle />
    <TooltipProvider>{children}{process.env.NODE_ENV === 'production' && process.env.VERCEL === '1' && <Analytics />}</TooltipProvider>
  </DesktopStorageSync>;
}
