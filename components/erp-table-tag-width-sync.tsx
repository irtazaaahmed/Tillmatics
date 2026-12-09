'use client';

import { useEffect } from 'react';

const TAG_SELECTOR =
  'span:is([class*="bg-gray-"],[class*="bg-neutral-"],[class*="bg-slate-"],[class*="bg-emerald-"],[class*="bg-green-"],[class*="bg-blue-"],[class*="bg-sky-"],[class*="bg-indigo-"],[class*="bg-purple-"],[class*="bg-violet-"],[class*="bg-pink-"],[class*="bg-rose-"],[class*="bg-cyan-"],[class*="bg-teal-"],[class*="bg-amber-"],[class*="bg-yellow-"],[class*="bg-orange-"],[class*="bg-red-"])[class*="rounded-"]:not([class*="h-1"]):not([class*="h-2"]):not([class*="h-6"]):not([class*="h-7"]):not([class*="h-8"]):not([class*="h-9"]):not([class*="w-full"]):not([class*="bg-black"]):not(:has(> svg)):not(:has(> img)):not(:empty)';

let activeInstances = 0;

/**
 * Equalizes tag/badge widths per column across all tables (ERP tables and
 * modal tables) so every tag in a column matches the natural width of the
 * widest tag in that column.
 */
export function ErpTableTagWidthSync() {
  useEffect(() => {
    if (activeInstances > 0) {
      activeInstances += 1;
      return () => {
        activeInstances = Math.max(0, activeInstances - 1);
      };
    }
    activeInstances += 1;

    let rafId: number | null = null;

    const syncTables = () => {
      rafId = null;
      const tables = document.querySelectorAll<HTMLTableElement>('table');
      tables.forEach((table) => {
        const rows = table.querySelectorAll<HTMLTableRowElement>(':scope > tbody > tr');
        if (!rows.length) return;

        const byCol = new Map<number, HTMLElement[]>();
        rows.forEach((row) => {
          const cells = row.querySelectorAll<HTMLTableCellElement>(':scope > td:not([colspan])');
          cells.forEach((cell) => {
            const tags = cell.querySelectorAll<HTMLElement>(TAG_SELECTOR);
            if (!tags.length) return;
            const col = cell.cellIndex;
            let list = byCol.get(col);
            if (!list) {
              list = [];
              byCol.set(col, list);
            }
            tags.forEach((tag) => {
              list!.push(tag);
            });
          });
        });

        if (!byCol.size) return;

        // 1. Ensure inline-flex layout and clear previous min-width to measure natural widths.
        byCol.forEach((tags) => {
          tags.forEach((tag) => {
            tag.style.setProperty('display', 'inline-flex', 'important');
            tag.style.setProperty('align-items', 'center', 'important');
            tag.style.setProperty('justify-content', 'center', 'important');
            tag.style.setProperty('text-align', 'center', 'important');
            tag.style.setProperty('white-space', 'nowrap', 'important');
            tag.style.setProperty('min-width', 'auto', 'important');
            tag.style.removeProperty('--erp-tag-col-w');
          });
        });

        // 2. Measure the widest tag per column.
        const maxByCol = new Map<number, number>();
        byCol.forEach((tags, col) => {
          let maxW = 0;
          tags.forEach((tag) => {
            const w = tag.getBoundingClientRect().width;
            if (w > maxW) maxW = w;
          });
          if (maxW > 0) {
            maxByCol.set(col, Math.ceil(maxW));
          }
        });

        // 3. Apply the column's max width directly to every tag in that column.
        maxByCol.forEach((maxW, col) => {
          const tags = byCol.get(col);
          if (!tags) return;
          const val = `${maxW}px`;
          tags.forEach((tag) => {
            tag.style.setProperty('--erp-tag-col-w', val);
            tag.style.setProperty('min-width', val, 'important');
          });
        });
      });
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(syncTables);
    };

    scheduleSync();
    document.fonts?.ready.then(scheduleSync).catch(() => {});

    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    window.addEventListener('resize', scheduleSync, { passive: true });

    return () => {
      activeInstances = Math.max(0, activeInstances - 1);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', scheduleSync);
    };
  }, []);

  return null;
}
