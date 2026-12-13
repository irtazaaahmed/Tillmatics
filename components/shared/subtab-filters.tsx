'use client';

import type { ReactNode } from 'react';

export function SubtabFilters({ children }: { children: ReactNode }) {
  return <div role="group" aria-label="Filters" className="contents">{children}</div>;
}
