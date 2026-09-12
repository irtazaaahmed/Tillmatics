import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Operations, Live Orders & Kitchen Control',
  description:
    'Live floor order management, table status, kitchen display flow, held orders, and refunds management.',
  openGraph: {
    title: 'Operations, Live Orders & Kitchen Control | Restaurant POS',
    description:
      'Manage live dine-in, takeaway, and delivery orders with integrated kitchen order display.',
  },
};

export default function OperationsLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
