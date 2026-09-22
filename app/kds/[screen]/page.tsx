'use client';

import { useParams } from 'next/navigation';
import KdsBoard from '@/components/kds/kds-board';
import { useKdsScreens } from '@/lib/kds-store';
import { actorName, useSession } from '@/lib/session-store';

export default function KdsScreenPage() {
  const params = useParams<{ screen: string }>();
  const screens = useKdsScreens();
  const session = useSession();

  const screen = screens.find((s) => s.id === params?.screen);
  if (!screens.length) return null;
  if (!screen) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-neutral-950 p-8 text-center text-white">
        <div>
          <h1 className="text-[18px] font-bold">This screen no longer exists</h1>
          <p className="mt-2 text-[13px] text-white/50">
            It was deleted from Admin ▸ Kitchen Display. Re-open the station from the list at <code>/kds</code>.
          </p>
        </div>
      </main>
    );
  }
  // Bumps are attributed to whoever the till signed in as; a kitchen window that
  // was opened cold has no session, and is logged as the station itself.
  return <KdsBoard screen={screen} by={session ? actorName() : `${screen.name} (no sign-in)`} />;
}
