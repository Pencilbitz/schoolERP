import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';

import { Eye } from '@/components/icons';
import { ChatPresenceProvider } from '@/features/chat/presence-provider';
import { NotificationLive } from '@/features/communication/notification-live';
import { NavBadgesProvider } from '@/features/communication/nav-badges';
import { PermissionAsk } from '@/features/communication/permission-ask';
import { PushBanner } from '@/features/communication/push-banner';
import { PushSync } from '@/features/communication/push-sync';
import { ParentHeader } from '@/app/(parent)/parent-header';
import { ParentAppStrip } from '@/app/(parent)/parent-apps';
import { PARENT_NAV } from '@/app/(parent)/parent-nav';
import { unreadCount } from '@/features/notifications/actions';
import { listSavedAccounts } from '@/lib/auth/account-vault';
import { brandingForHost } from '@/features/auth/branding';
import { countMyDoors } from '@/lib/auth/doors';
import { parentCan, type ParentPageKey } from '@/lib/auth/parent-permissions';
import { requireParentPortal } from '@/lib/auth/parent-session';
import { createClient } from '@/lib/supabase/server';
import { publicStorageUrl } from '@/lib/storage/public';
import { BackLink } from '@/components/layout/back-link';
import { NavTrailRecorder } from '@/components/layout/nav-trail';
import { PageTrailProvider } from '@/components/layout/page-trail-context';
import { OtherYearBanner } from '@/app/(parent)/year-switcher';
import styles from '@/app/(parent)/parent-portal.module.css';

/**
 * The family's shell — an APP, not a copy of the staff desk.
 *
 * ── What this used to be, and why it changed ───────────────────────────────
 * It was `(dashboard)/layout.tsx` almost verbatim: a floating rail of glyphs
 * down the left, a hamburger sheet below `lg`, and a 100rem content column. The
 * reasoning was that a parent and a clerk are looking at one product and it
 * should not change shape between them, and for the HEADER and the components
 * inside the page that still holds — they are the same objects here.
 *
 * The MENU is where it stopped holding. A rail is furniture you pay rent on all
 * day to save a navigation you make forty times; a family makes one a week, on a
 * phone, to answer one question, and a rail charges them a door in front of a
 * door to do it. So the menu is not chrome in this shell any more — it is the
 * front page. `ParentApps` puts twelve app icons on the canvas at `/parent` and
 * a scrolling strip of the same icons under the header everywhere else, which is
 * the arrangement a parent already knows from the device in their hand.
 *
 * Three things follow from that and are deliberate: there is no `aside` (the
 * launcher replaces it), the header carries no hamburger (there is nothing left
 * behind it), and the page is laid out phone-first — a single column that the
 * grid widens into three on a desktop, rather than a desktop table that a phone
 * has to squeeze.
 *
 * What is unchanged: the child and year switchers in the header, the bell, and
 * the absence of global search — a family has twelve pages, not a hundred, and a
 * palette to find them would be furniture of exactly the kind this shell just
 * removed.
 *
 * ── One resolution per request ─────────────────────────────────────────────
 * Same discipline as the staff shell: the session, the school and the saved
 * accounts are awaited together rather than in sequence, and
 * `getParentPortalSession` is `cache()`d so the page inside this layout re-uses
 * it instead of asking again.
 */
export default async function ParentPortalLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();

  // `listSavedAccounts` is a cookie read — no round trip — so it joins the group
  // rather than gating anything, exactly as it does in the dashboard shell.
  const hostSchool = await brandingForHost();

  const [session, { data: school }, accounts, doorCount, unread] = await Promise.all([
    requireParentPortal(),
    supabase.from('schools').select('name, logo_url').maybeSingle(),
    listSavedAccounts(),
  // The address may narrow this: on a tenant subdomain the switch offers only
  // that school's doors, never a list of schools the address must not admit
  // exists. `brandingForHost()` is null on the common address.
    countMyDoors(hostSchool?.id ?? null),
    unreadCount(),
  ]);

  const allowed: ParentPageKey[] = PARENT_NAV.filter((item) =>
    parentCan({ role: session.role, permissions: session.permissions }, item.key),
  ).map((item) => item.key);

  const schoolName = school?.name ?? 'School';

  return (
    <ChatPresenceProvider schoolId={session.schoolId} profileId={session.userId}>
    <NavBadgesProvider profileId={session.userId} schoolId={session.schoolId}>
      <div className="app-canvas flex min-h-dvh flex-col">
        <div className="flex min-w-0 flex-1 flex-col">
          {session.isAdminPreview && (
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 bg-primary px-4 py-2 text-center text-xs font-medium text-primary-foreground">
              <Eye className="size-3.5 shrink-0" aria-hidden />
              You are viewing the parent pages as a school admin.
              <Link href="/dashboard" className="underline underline-offset-2">
                Back to dashboard
              </Link>
            </div>
          )}

          <ParentHeader
            schoolName={schoolName}
            logoUrl={publicStorageUrl('logos', school?.logo_url)}
            childOptions={session.children.map((child) => ({
              id: child.id,
              first_name: child.first_name,
              last_name: child.last_name,
              class_name: child.class_name,
              section: child.section,
              photo_url: child.photo_url,
              relation: child.relation,
            }))}
            activeChildId={session.activeChild?.id ?? null}
            years={session.years}
            activeYearId={session.activeYear?.id ?? null}
            accounts={accounts}
            userId={session.userId}
            userName={session.guardian?.full_name ?? session.fullName ?? 'My account'}
            userRole={session.role}
            doorCount={doorCount}
            initialUnread={unread.ok ? unread.data : 0}
          />

          {/* The menu, on every page that is not the home screen — which draws
              its own, larger. It sits ABOVE `main` because it is sticky under
              the header and must not scroll inside the column's padding. */}
          <ParentAppStrip allowed={allowed} />

          <main className={`workspace-content min-w-0 flex-1 py-4 sm:py-5 ${styles.content}`}>
            <div className={`space-y-4 sm:space-y-5 ${styles.frame}`}>
              <PageTrailProvider>
              {/* Suspense because `BackLink` and the trail recorder read the query string. Every route under
                  this shell is dynamic today (auth reads cookies), so this costs nothing —
                  but without it, the day any page here becomes statically renderable, an
                  unwrapped `useSearchParams` would silently deopt the WHOLE page to client
                  rendering, and it would present as a mystery, not as a back-arrow bug. */}
              <Suspense fallback={null}>
                <NavTrailRecorder />
                <BackLink home="/parent" />
              </Suspense>
              {/*
                Above the page, not inside it: an attendance table for last
                September is the same component as one for this September, and
                the difference — settled, unactionable, historical — is exactly
                what has to be said before any of it is read.
              */}
              {session.isReadOnlyYear && session.activeYear && (
                <OtherYearBanner
                  year={session.activeYear.name}
                  classLabel={session.activeYear.classLabel}
                  tense={session.activeYear.tense === 'future' ? 'future' : 'past'}
                />
              )}
              <PushBanner />
              {children}
              </PageTrailProvider>
            </div>
          </main>
        </div>
      </div>
      {/*
        The two islands the family shell was missing.

        Both were mounted in the staff shell alone, which is why a parent who
        had allowed notifications on their phone's browser still had no row in
        `device_tokens` and still saw no toast when a notice arrived — the
        registration refresh and the realtime listener simply did not run on
        any page they could open. A family is the audience most of this product
        pushes TO, so this is the shell that needed them most.
      */}
      <PushSync />
      <PermissionAsk />
      <NotificationLive profileId={session.userId} />
    </NavBadgesProvider>
    </ChatPresenceProvider>
  );
}
