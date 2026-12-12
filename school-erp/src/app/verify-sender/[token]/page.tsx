import { CircleCheck, TriangleAlert } from '@/components/icons';
import type { Metadata } from 'next';

import { redeemSenderVerification } from '@/features/school/sender-verification';

export const metadata: Metadata = { title: 'Confirm sender address' };

/**
 * The page the verification link opens.
 *
 * ── Why it is outside every layout the app has ────────────────────────────
 * Whoever opens this is reading the school office mailbox, and is very often
 * not a user of this application — no session, no school, no idea what the
 * sidebar is for. Rendering it inside the dashboard shell would put a nav they
 * cannot use around the one sentence they came for, and rendering it inside the
 * auth shell would imply they are supposed to sign in. It is a standalone page
 * that says one thing and stops.
 *
 * ── Why redeeming happens here rather than in a route handler ─────────────
 * A GET that changes state is normally a mistake, and here it is the entire
 * design: the only thing a mail client can do is follow a link. The token is
 * single-use and dies in an hour, so the usual objection — that something will
 * replay it — costs nothing the second time. `dynamic` is forced because a
 * cached render of this page would be a cached side effect.
 */
export const dynamic = 'force-dynamic';

export default async function VerifySenderPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const outcome = await redeemSenderVerification(token);

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg items-center px-6">
      <div className="w-full rounded-none border bg-card p-8 shadow-sm">
        {outcome.ok ? (
          <>
            <CircleCheck className="size-10 text-success" aria-hidden />
            <h1 className="mt-4 text-xl font-semibold tracking-tight">Address confirmed</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              <strong>{outcome.address}</strong> is confirmed as a mailbox {outcome.schoolName} can
              read. Replies from parents will reach you here.
            </p>
            {/*
              Said plainly, and on the page somebody actually reads rather than
              only on the settings screen. Confirming the mailbox and getting a
              provider to RELAY as it are different problems, and a school that
              conflated them would keep wondering why the From line is wrong.
            */}
            <p className="mt-4 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              This confirms that you can open this mailbox. Your email provider may show a different sender address on outgoing messages.
            </p>
            <p className="mt-6 text-sm text-muted-foreground">
              Nothing else to do. You can close this page.
            </p>
          </>
        ) : (
          <>
            <TriangleAlert className="size-10 text-warning-foreground" aria-hidden />
            <h1 className="mt-4 text-xl font-semibold tracking-tight">
              {outcome.reason === 'expired' ? 'That link has expired' : 'That link did not work'}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {outcome.reason === 'expired'
                ? 'The link works for one hour. For a new link, go to Settings → School profile and select Verify.'
                : outcome.reason === 'changed'
                  ? 'The school email address changed after we sent this link. Select Verify to send a link to the new address.'
                  : 'This link may have been used, or the email address may have changed. Go to Settings → School profile and select Verify to send a new link.'}
            </p>
          </>
        )}
      </div>
    </main>
  );
}
