import { cookies } from 'next/headers';
import { Suspense, type ReactNode } from 'react';

import { AppHeader } from '@/components/layout/app-header';
import { NavTrailRecorder } from '@/components/layout/nav-trail';
import { PageTrailProvider } from '@/components/layout/page-trail-context';
import { LinkTally } from '@/components/dashboard/link-tally';
import { TablePins } from '@/components/layout/table-pins';
import { AppRail } from '@/components/layout/app-rail';
import { getAcademicYear } from '@/lib/academic-year';
import { canView } from '@/lib/auth/permissions';
import { listSavedAccounts } from '@/lib/auth/account-vault';
import { brandingForHost } from '@/features/auth/branding';
import { countMyDoors } from '@/lib/auth/doors';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { unreadCount } from '@/features/notifications/actions';
import { getTenantSettings } from '@/features/settings/queries';
import { hiddenPages } from '@/features/settings/modules';
import { TenantTheme } from '@/components/layout/tenant-theme';
import { ChatPresenceProvider } from '@/features/chat/presence-provider';
import { PermissionAsk } from '@/features/communication/permission-ask';
import { PushBanner } from '@/features/communication/push-banner';
import { PushSync } from '@/features/communication/push-sync';
import { NotificationLive } from '@/features/communication/notification-live';
import { NavBadgesProvider } from '@/features/communication/nav-badges';
import { cn } from '@/lib/utils';
import { PRIMARY_NAV } from '@/lib/navigation';
import { RAIL_COOKIE, parseNavPrefs, resolveNav } from '@/lib/navigation-prefs';
import { LazyAppDock } from '@/components/layout/app-dock-lazy';
import { ScreenDialogIcon } from '@/components/layout/screen-dialog-icon';
import { StaffAccessBanner } from '@/features/internal-staff/staff-banner';

/**
 * The authenticated shell. Resolves the tenant once and filters navigation by
 * the caller's grants, so a destination the user cannot open is never rendered.
 *
 * The academic year is resolved here too and passed down rather than looked up
 * again: the sidebar's switcher, the header's read-only badge and the page's own
 * query all have to agree about which year is on screen, and one resolution per
 * request is what makes that true rather than likely.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();

  /**
   * The address is resolved ALONGSIDE the rest, not in front of it.
   *
   * This was `await brandingForHost()` on its own line, and everything below
   * waited for it — on a tenant subdomain that is an RPC round trip
   * (`school_by_subdomain`), paid by every page in the product before any of
   * the six queries under it had been issued.
   *
   * Only `countMyDoors` needs the answer, so only `countMyDoors` waits: the
   * promise is started here, the door count is chained onto it, and the chain
   * joins the group below as one more member. The serial pair becomes one wait
   * of whichever is slower, and on the common address — where `brandingForHost`
   * returns null without touching the database — it costs nothing at all.
   */
  const hostSchoolPromise = brandingForHost();

  /**
   * The session is one of the things awaited here, not the gate in front of
   * them.
   *
   * These four used to run in a `Promise.all` that began only once
   * `requireTenant()` had come back — which made them a second round trip
   * stacked behind the session's own, ~160ms that nothing was waiting on.
   *
   * Only `unreadCount()` actually needs the session, and it resolves it through
   * the same `cache()`d `getSession()` this line awaits, so it costs nothing
   * extra to start it now. The academic year and the portal flag never needed
   * it at all: they are scoped by RLS from the cookie, not by anything computed
   * here. Starting all five together collapses two waits into one.
   */
  const [session, unread, year, admission, accounts, doorCount, settings] =
    await Promise.all([
    requireTenant(),
    // Server-rendered so the badge is correct on first paint; the bell polls after.
    unreadCount(),
    getAcademicYear(),
    // One column, so the sidebar can say whether the public form is actually
    // accepting applications rather than advertising a closed door.
    supabase.from('admission_settings').select('portal_enabled').maybeSingle(),
    // The other logins this browser is holding. A cookie read — no round trip —
    // so it joins the group rather than gating anything.
    listSavedAccounts(),
    // The address may narrow this: on a tenant subdomain the switch offers only
    // that school's doors, never a list of schools the address must not admit
    // exists. `brandingForHost()` is null on the common address.
    hostSchoolPromise.then((hostSchool) => countMyDoors(hostSchool?.id ?? null)),
    /**
     * The tenant's own settings — its theme, and which modules it has switched
     * off. A member of THIS group rather than a line above it: `getTenantSettings`
     * is `cache()`d, so the settings screens below re-read it for free, and
     * awaited alongside the other six it adds no wave of its own.
     */
    getTenantSettings(),
  ]);

  /**
   * The access context the SHELL uses.
   *
   * `hidden` is what makes a module switch mean something: every navigation
   * surface under this layout decides what to draw through `canView`, so one
   * list of switched-off pages removes a module from the rail, the dock, the
   * header's grid, the module flyouts and the settings index together. Pages
   * build their own context from the session and are unaffected — see the note
   * on `AccessContext.hidden`.
   */
  const ctx = {
    role: session.role,
    permissions: session.permissions,
    hidden: hiddenPages(settings?.features),
  };
  const navItems = PRIMARY_NAV.filter((item) => canView(ctx, item.page));

  /**
   * The menu this person actually asked for.
   *
   * Read off the profile row the session was already holding — no query, no
   * extra await — and applied to the list AFTER the permission filter above,
   * which is the property that makes a user-writable preference safe: it can
   * only reorder, hide and regroup what `canView` has already allowed through.
   * See `lib/navigation-prefs.ts`.
   */
  const navPrefs = parseNavPrefs(session.profile.nav_prefs);
  // Expanded or icons-only — see `RAIL_COOKIE`. Read here so the page is laid
  // out at the right width on first paint; the rail flips `data-rail` below.
  const railOpen = (await cookies()).get(RAIL_COOKIE)?.value === 'open';
  const nav = resolveNav(navItems, navPrefs);

  const portalOpen = admission.data?.portal_enabled ?? false;

  return (
    <ChatPresenceProvider schoolId={session.schoolId} profileId={session.userId}>
    {/* The menu's red counts — chat, notices, messages — kept live. */}
    <NavBadgesProvider profileId={session.userId} schoolId={session.schoolId}>
    {/* Every popup on a screen wears that screen's menu icon in its header
        tile unless it names its own — see `ScreenDialogIcon`. */}
    <ScreenDialogIcon>
    {/* Refreshes this browser's push token on every sign-in, and prompts for
        nothing — a browser that has not already allowed notifications is left
        alone. Renders no markup. See `push-sync.tsx` for why the registration
        could not stay on the Settings button alone. */}
    <PushSync />
    <PermissionAsk />
    {/* And the other half: a notification that lands while this tab is open
        pops up here and now, rather than waiting for the reader to navigate.
        Push wakes a closed browser; this reaches somebody already looking. */}
    <NotificationLive profileId={session.userId} />
    {/* The school's colours, before anything that wears them. Emits nothing at
        all for a tenant still on the shipped palette. */}
    <TenantTheme theme={settings?.theme} />
    <div className="app-canvas group/canvas flex min-h-dvh" data-rail={railOpen ? 'open' : 'closed'}>
      {/* The menu is joined to the window's left edge and to the header: no
          gap, no rounding. Its right border and the header's bottom border are
          the two lines that divide the shell.

          `fixed`, not `sticky`: sticky only sticks while its containing block
          (this flex row) is at least as tall as the viewport, which made the
          rail scroll away on any page short enough — or laid out oddly enough
          — for that stretch to fail. Pinning it to the viewport directly means
          there is no containing-block chain for a future layout change to
          break; `inset-y-0` gives it a definite height on its own, so `h-full`
          in AppRail resolves without help from flex stretch. */}
      {/* `z-30`: the header is z-40 and must stay above the rail's flyout
          panel, which is the whole reason the panel starts below it (see
          app-rail.tsx). The rail itself never overlaps the header — they sit
          in separate columns — but sharing the stacking context keeps both
          rules in one place. */}
      {nav.mode === 'rail' && (
        <aside className="fixed inset-y-0 left-0 z-30 hidden lg:block">
          <AppRail
            schoolName={session.school.name}
            schoolCode={session.school.code}
            logoUrl={session.school.logo_url}
            items={nav.items}
            year={year}
            access={ctx}
            portalOpen={portalOpen}
            defaultExpanded={railOpen}
          />
        </aside>
      )}

      {/* The dock is fixed to the viewport and hidden below `lg`, exactly like
          the rail — on a phone both shapes give way to the header's sheet,
          because a magnifying dock needs a pointer and a grid of tiles needs a
          screen. */}
      {nav.mode === 'dock' && (
        <LazyAppDock items={nav.items} year={year} access={ctx} />
      )}

      {/* The left inset is the rail's width and belongs to the rail. The bottom
          one is the dock's height: it is fixed over the page, so without this
          the last row of every table in the product sits underneath it. Grid
          mode reserves neither, which is its whole argument.

          `--app-dock-inset` is that same height, published for the one thing
          padding cannot help: a `sticky bottom-0` bar inside the page. Padding
          moves where the CONTENT ends; a stuck element measures the viewport,
          so it parks itself under a dock that is `fixed` and `z-30` and wins.
          A page with a save bar reads the variable instead of the mode, and
          only the layout has to know the dock's height. Zero in the other two
          modes, and zero below `lg` in all three, because that is where the
          dock gives way to the header's sheet. */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col [--app-dock-inset:0px]',
          // Mirrors the rail's two widths — see WIDTH_* in app-rail.tsx.
          nav.mode === 'rail' &&
            'transition-[padding] duration-200 ease-out lg:pl-[4.25rem] lg:group-data-[rail=open]/canvas:pl-[15.5rem]',
          nav.mode === 'dock' && 'lg:pb-[5.5rem] lg:[--app-dock-inset:5.5rem]',
        )}
      >
        {/* The page panel (2026-12-15): the header and the page as one rounded
            sheet floating on the navy frame, as in VisionBitz. See `.shell-panel`. */}
        <div className="shell-panel flex min-w-0 flex-1 flex-col">
        <AppHeader
          schoolName={session.school.name}
          schoolCode={session.school.code}
          logoUrl={session.school.logo_url}
          navItems={nav.items}
          navGroups={nav.groups}
          navPrefs={navPrefs}
          userId={session.userId}
          accounts={accounts}
          userName={session.profile.full_name ?? session.email ?? 'User'}
          userEmail={session.email}
          userRole={session.role}
          roleNames={session.roleNames}
          doorCount={doorCount}
          unreadNotifications={unread.ok ? unread.data : 0}
          year={year}
          access={ctx}
        />
        <main className="workspace-content min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 2xl:px-10 3xl:px-12">
          {/* One way out, in one place, on every page. The rail says where you
              can go; this says where you came from — and it is resolved from the
              address rather than from history, so it means the same thing
              whether the page was opened from the menu, from a search result or
              from a link somebody pasted. See `lib/route-parent.ts`. */}
          {/* The band. It used to stop at 100rem (1600px), which meant a 1080p
                desk left 300px of empty glass down each side and a 1440p one
                left nearly 900px — the page did not get bigger, it just got
                more distant, and every card in it read as small. It fills the
                window now and only stops at 4K, where a line of table text
                genuinely does need an end. */}
          <div className="mx-auto w-full max-w-[160rem] space-y-5">
            {/* Lets a page's own header name the records in the trail the
                bar used to draw. With the provider mounted a page header
                hands its crumbs here instead of drawing a breadcrumb of
                its own, so no page shows a trail. Renders no DOM. */}
            <PageTrailProvider>
            {/* Suspense because the trail recorder reads the query string. Every route under
                this shell is dynamic today (auth reads cookies), so this costs nothing —
                but without it, the day any page here becomes statically renderable, an
                unwrapped `useSearchParams` would silently deopt the WHOLE page to client
                rendering, and it would present as a mystery, not as a back-arrow bug. */}
            <Suspense fallback={null}>
              <NavTrailRecorder />
              {/* Counts where this person goes, so the dashboard's Quick Links
                  panel can offer it back. Renders nothing; shares the trail
                  recorder's Suspense boundary because it reads the pathname
                  the same way. */}
              <LinkTally />
            </Suspense>
            {/* Keeps a wide table's name column on screen while the rest
                scrolls sideways. Renders nothing; see its own note. */}
            <TablePins />
            <PushBanner />
            <StaffAccessBanner schoolName={session.school.name} />
            {children}
            </PageTrailProvider>
          </div>
        </main>
        </div>
      </div>
    </div>
    </ScreenDialogIcon>
    </NavBadgesProvider>
    </ChatPresenceProvider>
  );
}
