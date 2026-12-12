import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';

import { Eye } from '@/components/icons';
import { PortalAccountMenu } from '@/features/auth/portal-account-menu';
import { listSavedAccounts } from '@/lib/auth/account-vault';
import { brandingForHost } from '@/features/auth/branding';
import { countMyDoors } from '@/lib/auth/doors';
import { requireStudentPortal, studentSessionCan } from '@/lib/auth/student-session';
import { ALL_PARENT_PAGE_KEYS } from '@/lib/auth/parent-permissions';
import { fullName } from '@/lib/format';
import { ChatPresenceProvider } from '@/features/chat/presence-provider';
import { NotificationLive } from '@/features/communication/notification-live';
import { NavBadgesProvider } from '@/features/communication/nav-badges';
import { PermissionAsk } from '@/features/communication/permission-ask';
import { PushBanner } from '@/features/communication/push-banner';
import { PushSync } from '@/features/communication/push-sync';
import { PortalMobileNav, PortalSidebar } from '@/app/(student)/portal-sidebar';
import { BackLink } from '@/components/layout/back-link';
import { NavTrailRecorder } from '@/components/layout/nav-trail';
import { PageTrailProvider } from '@/components/layout/page-trail-context';

/**
 * The parent/student self-service shell.
 *
 * A fixed rail rather than the staff dashboard's permission-gated module tree
 * (`@/components/layout/app-sidebar`) — a parent profile holds no `role_id` to
 * be gated by in the first place (see `requireStudentPortal`), and the
 * destinations a family needs never grow past Dashboard, Leave, Calendar and
 * Chat. Same floating-card shape as the staff shell on desktop
 * (`src/app/(dashboard)/layout.tsx`), collapsing to a sheet below `lg`.
 */
export default async function StudentPortalLayout({ children }: { children: ReactNode }) {
  // The other logins on this device travel with the session — a cookie read,
  // so it joins rather than gates.
  const hostSchool = await brandingForHost();

  const [session, accounts, doorCount] = await Promise.all([
    requireStudentPortal(),
    listSavedAccounts(),
  // The address may narrow this: on a tenant subdomain the switch offers only
  // that school's doors, never a list of schools the address must not admit
  // exists. `brandingForHost()` is null on the common address.
    countMyDoors(hostSchool?.id ?? null),
  ]);

  // The rail's own filter. Computed here rather than inside the rail because
  // the grants live on the session, and a `'use client'` module cannot read one.
  const allowed = ALL_PARENT_PAGE_KEYS.filter((key) => studentSessionCan(session, key));

  return (
    <ChatPresenceProvider schoolId={session.schoolId} profileId={session.userId}>
    <NavBadgesProvider profileId={session.userId} schoolId={session.schoolId}>
    <div className="app-canvas flex min-h-dvh bg-background">
      <aside className="hidden shrink-0 py-3 pl-3 lg:block">
        <div className="sticky top-3 h-[calc(100dvh-1.5rem)] overflow-hidden rounded-2xl border border-sidebar-border shadow-md">
          <PortalSidebar allowed={[...allowed]} />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {session.isAdminPreview && (
          <div className="flex items-center justify-center gap-1.5 bg-primary px-4 py-1.5 text-center text-xs font-medium text-primary-foreground">
            <Eye className="size-3.5 shrink-0" aria-hidden />
            You are viewing the student pages as a school admin.
          </div>
        )}

        <header className="border-b border-border bg-surface">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <PortalMobileNav allowed={[...allowed]} />
              <Link href="/my" className="min-w-0">
                {session.student ? (
                  <>
                    <p className="truncate text-sm font-semibold tracking-tight">
                      {fullName(session.student.first_name, session.student.last_name)}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[session.student.class_name, session.student.section].filter(Boolean).join(' · ') || 'Student portal'}
                    </p>
                  </>
                ) : (
                  <p className="truncate text-sm font-semibold tracking-tight">Student portal</p>
                )}
              </Link>
            </div>

            <div className="flex items-center gap-2">
              {session.isAdminPreview && (
                <Link
                  href="/dashboard"
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
                >
                  Back to dashboard
                </Link>
              )}
              <PortalAccountMenu
                accounts={accounts}
                currentUserId={session.userId}
                currentName={
                  session.student
                    ? fullName(session.student.first_name, session.student.last_name)
                    : 'My account'
                }
                currentEmail={null}
                currentRole={session.role}
                currentSchoolName={null}
                doorCount={doorCount}
              />
            </div>
          </div>
        </header>

        <main className="workspace-content mx-auto w-full min-w-0 max-w-3xl flex-1 space-y-4 px-4 py-6">
          {/* Suspense because `BackLink` and the trail recorder read the query string. Every route under
              this shell is dynamic today (auth reads cookies), so this costs nothing —
              but without it, the day any page here becomes statically renderable, an
              unwrapped `useSearchParams` would silently deopt the WHOLE page to client
              rendering, and it would present as a mystery, not as a back-arrow bug. */}
          <PageTrailProvider>
          <Suspense fallback={null}>
            <NavTrailRecorder />
            <BackLink home="/my" />
          </Suspense>
          <PushBanner />
          {children}
          </PageTrailProvider>
        </main>
      </div>
    </div>
    {/* Same omission as the family shell carried: neither the registration
        refresh nor the realtime listener ran on any page a student could
        open. See `(parent)/parent/layout.tsx` for the full note. */}
    <PushSync />
    <PermissionAsk />
    <NotificationLive profileId={session.userId} />
    </NavBadgesProvider>
    </ChatPresenceProvider>
  );
}
