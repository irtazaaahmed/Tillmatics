import type { Metadata, Viewport } from 'next';
import React from 'react';
import { Analytics } from '@vercel/analytics/next';
import { TooltipProvider } from '@/components/ui/tooltip';
import { StandaloneThemeToggle } from '@/components/admin/theme-toggle';
import { ThemeSync } from '@/hooks/useThemeChoice';
import { ErpTableTagWidthSync } from '@/components/erp-table-tag-width-sync';
import { DemoPurgeGate } from '@/components/demo-purge-gate';
import { DesktopStorageSync } from '@/lib/desktop-storage-sync';
import './globals.css';

const siteUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'Restaurant Management & POS ERP System',
    template: '%s | Restaurant Management POS',
  },
  description:
    'Comprehensive enterprise restaurant management platform with real-time POS cashiering, inventory tracking, fleet dispatch, supplier financial ledgers, and live kitchen order display.',
  applicationName: 'Restaurant POS ERP',
  authors: [{ name: 'Restaurant OS Engineering' }],
  generator: 'Next.js 16',
  keywords: [
    'Restaurant POS',
    'Point of Sale',
    'Inventory Management',
    'Kitchen Display System (KDS)',
    'Fleet Logistics',
    'Supplier Ledger',
    'Restaurant ERP',
    'Cashier Terminal',
    'Real-time Analytics',
    'Procurement Status',
  ],
  creator: 'Restaurant OS',
  publisher: 'Restaurant OS',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: siteUrl,
    title: 'Restaurant Management & POS ERP System',
    description:
      'Enterprise-grade restaurant operations platform with live order synchronization, inventory control, and fleet logistics.',
    siteName: 'Restaurant Management POS',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Restaurant Management & POS ERP System',
    description:
      'Enterprise restaurant management platform with real-time POS, inventory, fleet logistics, and analytics.',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  icons: {
    icon: [
      {
        url: '/icon-light-32x32.png',
        media: '(prefers-color-scheme: light)',
      },
      {
        url: '/icon-dark-32x32.png',
        media: '(prefers-color-scheme: dark)',
      },
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
    ],
    apple: '/apple-icon.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: 'cover',
  colorScheme: 'light',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#09090b' },
  ],
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      name: 'Restaurant Management POS & ERP System',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web, Windows, macOS, iOS, Android',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      description:
        'All-in-one restaurant operations platform with POS cashiering, table management, KDS, inventory tracking, fleet dispatch, and automated financial ledgers.',
    },
    {
      '@type': 'WebSite',
      name: 'Restaurant Management POS',
      url: siteUrl,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${siteUrl}/inventory?search={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="light bg-background" suppressHydrationWarning>
      <head>
        <link
          rel="preload"
          href="/fonts/pxiEyp8kv8JHgFVrJJfecg.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link rel="stylesheet" href="/fonts/fonts.css" />
        {/* Apply light mode before first paint, including previously saved dark sessions. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var root=document.documentElement;root.classList.remove('dark');root.classList.add('light');})();`,
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body className="font-sans antialiased bg-background text-foreground">
        <DesktopStorageSync>
          <ThemeSync />
          {process.env.NODE_ENV !== 'production' && <DemoPurgeGate />}
          <ErpTableTagWidthSync />
          <StandaloneThemeToggle />
          <TooltipProvider>
            {children}
            {process.env.NODE_ENV === 'production' && process.env.VERCEL === '1' && <Analytics />}
          </TooltipProvider>
        </DesktopStorageSync>
      </body>
    </html>
  );
}
