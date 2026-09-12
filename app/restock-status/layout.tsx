import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Restock Status & Auto-Replenishment',
  description:
    'Track restock requests, batch replenishment, threshold triggers, and fulfillment alerts.',
};

export default function RestockStatusLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
