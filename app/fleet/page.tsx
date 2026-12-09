import type { Metadata } from 'next';
import React from 'react';
import FleetCommand from '@/components/fleet/fleet-command';

export const metadata: Metadata = {
  title: 'Rider Fleet Command Center',
  description: 'Live delivery fleet operations, rider dispatch, and real-time order tracking.',
};

const FONT_STYLE: React.CSSProperties & { '--font-rms': string } = {
  fontFamily: "'Poppins', sans-serif",
  '--font-rms': "'Poppins', sans-serif",
};

export default function FleetPage() {
  return (
    <div style={FONT_STYLE}>
      <FleetCommand />
    </div>
  );
}


