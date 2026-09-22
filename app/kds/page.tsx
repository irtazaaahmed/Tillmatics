'use client';

import { useState } from 'react';
import KdsBoard from '@/components/kds/kds-board';
import { setKdsSplit, updateScreen, useKdsScreens, useKdsSplit } from '@/lib/kds-store';
import { actorName, useSession } from '@/lib/session-store';
import { cn } from '@/lib/utils';

/**
 * One physical display showing several stations at once, separated by the dashed
 * divider the reference uses. Each pane is a real board: bumping a ticket in one
 * updates every other pane that shows it, because they all read the same orders.
 */
export default function KdsHome() {
  const screens = useKdsScreens();
  const split = useKdsSplit();
  const session = useSession();
  const [picking, setPicking] = useState(false);

  const shown = split.map((id) => screens.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s);
  const by = (name: string) => (session ? actorName() : `${name} (no sign-in)`);

  return (
    <div className="flex h-screen flex-col bg-gray-100">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-3 py-2">
        <h1 className="text-[14px] font-bold">Kitchen Display</h1>
        <span className="text-[11px] text-gray-500">
          {shown.length} screen{shown.length === 1 ? '' : 's'} on this display
        </span>
        <button
          type="button"
          onClick={() => setPicking((p) => !p)}
          className="ml-auto rounded-md border border-gray-200 px-2.5 py-1 text-[12px] font-semibold text-gray-700 hover:bg-gray-50"
        >
          {picking ? 'Done' : 'Choose screens'}
        </button>
      </header>

      {picking && (
        <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-gray-200 bg-white px-3 pb-2">
          {screens.map((s) => {
            const on = split.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                onClick={() => setKdsSplit(on ? split.filter((x) => x !== s.id) : [...split, s.id])}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors',
                  on ? 'bg-indigo-700 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
                )}
              >
                {s.name}
              </button>
            );
          })}
          <p className="w-full text-[11px] text-gray-500">
            Every pane below shares the same order data, so a ticket bumped here disappears from the other pane at the
            same moment.
          </p>
        </div>
      )}

      {/* Panes keep a real screen's width instead of dividing the viewport by the
          number of stations — five stations must not mean five unusable columns.
          The row scrolls sideways, snapping one pane into view at a time. */}
      <div className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden">
        {shown.map((screen, i) => (
          <div
            key={screen.id}
            className={cn(
              'flex w-[min(100vw,1180px)] shrink-0 snap-start flex-col',
              i > 0 && 'border-l-2 border-dashed border-gray-400',
            )}
          >
            <KdsBoard screen={screen} by={by(screen.name)} embedded />
            <button
              type="button"
              onClick={() => updateScreen(screen.id, { dark: !screen.dark })}
              className="shrink-0 border-t border-gray-200 bg-white px-2 py-1 text-left text-[11px] text-gray-500 hover:bg-gray-50"
            >
              {screen.name} · {screen.display.menuType === 'partial' ? `${screen.display.menus.length} menu(s)` : 'full menu'} · {screen.dark ? 'dark' : 'light'}
            </button>
          </div>
        ))}
        {!shown.length && (
          <div className="m-auto text-center">
            <p className="text-[13px] font-semibold text-gray-700">No screens on this display</p>
            <p className="mt-1 text-[12px] text-gray-500">Choose at least one station above.</p>
          </div>
        )}
      </div>
    </div>
  );
}
