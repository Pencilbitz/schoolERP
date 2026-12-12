import type { Metadata, Viewport } from 'next';
import { ShieldCheck } from '@/components/icon-set';

import { getKioskByToken } from '@/features/face/kiosk/queries';
import { KioskScreen } from '@/features/face/kiosk/components/kiosk-screen';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Face attendance',
  robots: { index: false, follow: false },
  // The link's key is in the path. Nothing on this page links out, and this
  // keeps it that way for anything that ever does.
  referrer: 'no-referrer',
};

export const viewport: Viewport = {
  themeColor: '#03110d',
};

/**
 * The face kiosk (0646 §20): a tablet at the school gate or the staffroom
 * door, opened on the link the office made in Attendance → Face kiosks.
 *
 * ── Why it is outside every layout the app has ────────────────────────────
 * Nobody signs in here. The dashboard shell would wrap a sidebar nobody can
 * use round a camera, and the sign-in shell would suggest somebody should sign
 * in. It sits under the root layout alone, full screen, like `/verify-sender`.
 *
 * Public to the middleware; the key in the path is the credential, and a
 * wrong or switched-off one gets the message below rather than a 404 — the
 * person looking at it is standing at a door, not debugging a URL.
 */
export default async function KioskPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kiosk = await getKioskByToken(token);

  if (!kiosk) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#03110d] p-6 text-center text-white">
        <div className="max-w-md space-y-4">
          <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-white/10">
            <ShieldCheck className="size-8 text-white/80" aria-hidden />
          </span>
          <h1 className="text-2xl font-semibold">This kiosk link does not work</h1>
          <p className="text-white/70">
            It may have been switched off or replaced. Ask the office for the current kiosk link,
            then open it on this screen.
          </p>
        </div>
      </main>
    );
  }

  return <KioskScreen token={token} kiosk={kiosk} />;
}
