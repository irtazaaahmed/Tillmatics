'use client';

import { usePathname } from 'next/navigation';
import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';

const InternalBootstrap = dynamic(() => import('@/components/internal-bootstrap'), { ssr: false });

/** Do not even import internal stores on public monitors: some hydrate on import. */
export function DisplayRouteBoundary({ children }: { children: ReactNode }) {
  const path = usePathname();
  return path === '/pole' || path === '/collection' ? children : <InternalBootstrap>{children}</InternalBootstrap>;
}
