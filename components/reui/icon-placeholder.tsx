'use client';

/**
 * ReUI's registry blocks ship a multi-library icon placeholder (`lucide`, `tabler`,
 * `phosphor`…) pointing at a scaffold path this repo never had. `components.json` declares
 * `iconLibrary: lucide`, so the placeholder resolves only its `lucide` name and renders
 * nothing when that icon is absent — the blocks keep their badge layout either way.
 */

import * as Lucide from 'lucide-react';

export function IconPlaceholder({
  lucide,
  className,
  ...rest
}: { lucide?: string; className?: string } & Record<string, unknown>) {
  const Icon = (Lucide as unknown as Record<string, React.ComponentType<{ className?: string }>>)[lucide ?? ''];
  return Icon ? <Icon className={className} /> : null;
}
