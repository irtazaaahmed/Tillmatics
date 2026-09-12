import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Fleet & Delivery Dispatch Command',
  description:
    'Live GPS rider tracking, automated order assignment, dispatch routing, and real-time delivery status monitoring.',
  openGraph: {
    title: 'Fleet & Delivery Dispatch Command | Restaurant POS',
    description:
      'Real-time delivery fleet command center with live driver tracking and dispatch management.',
  },
};

export default function FleetLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
