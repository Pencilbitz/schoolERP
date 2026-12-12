import { CalendarDays, LayoutGrid, Link2, Network, Users } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import {
  DashboardBoard,
  type BoardWidget,
  type GalleryFamily,
} from '@/components/dashboard/board';
import { DashTabs } from '@/components/dashboard/dash-tabs';
import { EventRail } from '@/components/dashboard/event-rail';
import { DashBand, DashField, GlassPanel } from '@/components/dashboard/glass';
import { HomeHero, type HeroChip } from '@/components/dashboard/home-hero';
import { PathRail } from '@/components/dashboard/path-rail';
import { QuickActions } from '@/components/dashboard/quick-actions';
import { MyApprovalsPanels } from '@/components/dashboard/my-approvals';
import { QuickLinksPanel } from '@/components/dashboard/quick-links';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { boardWidgets, permittedFamilies, sourcesFor } from '@/features/dashboard/access';
import { parseWindow } from '@/features/dashboard/analysis';
import { loadMyApprovals } from '@/features/dashboard/approvals';
import { getFoldedSections } from '@/features/dashboard/folds';
import { getDashboardLayout } from '@/features/dashboard/layout';
import { actionsFor, pathsFor } from '@/features/dashboard/paths';
import { loadQuickLinks } from '@/features/dashboard/quick-links';
import { renderWidget } from '@/features/dashboard/render';
import { loadBoardData } from '@/features/dashboard/sources';
import {
  dashboardTabs,
  parseView,
  storageKeyFor,
  widgetsInView,
} from '@/features/dashboard/views';
import { getMyFaceAccess } from '@/features/face/access';
import { MyFaceCard } from '@/features/face/components/my-face-card';
import { getAcademicYear } from '@/lib/academic-year';
import { canView } from '@/lib/auth/permissions';
import { requireTenant } from '@/lib/auth/session';
import { shouldOfferSetup } from '@/features/setup-wizard/status';
import { formatNumber } from '@/lib/format';
import { schoolHour } from '@/lib/school-time';

export const metadata: Metadata = { title: 'My Dashboard' };

/**
 * Every member of staff's own dashboard, cut six ways.
 *
 * ── What this is, and what the other one is ────────────────────────────────
 * `/dashboard/admin` is the school in one screen: every module's figures in a
 * fixed, considered order, for the people whose job is the school. This is the
 * opposite premise. It is one PERSON's screen — the widgets on it are the ones
 * their grants allow, the arrangement is theirs, and two colleagues opening it
 * side by side should see two different pages.
 *
 * ── Views ──────────────────────────────────────────────────────────────────
 * `?view=` picks the cut: General, Academics, Administration, Management,
 * Operations, People. Each is a full board with its own gallery and its own
 * saved arrangement — see `views.ts` for why one board was not enough. A view
 * whose modules this reader has no grant in is not offered as a tab.
 *
 * ── The bands ──────────────────────────────────────────────────────────────
 *   1. Who you are and where you are.       the hero and the tabs
 *   2. What is waiting on you.              the approvals — General only
 *   3. Your own morning.                    the personal rail — General only
 *   4. Where else you may go.               the paths and the quick actions
 *   5. What you asked to be shown.          the board
 *
 * Only band 5 is arrangeable. The rest are about ACCESS and about the reader
 * rather than about figures, so there is nothing in them to reorder — and a
 * dashboard whose "where do I go next" strip can be dragged to the bottom is
 * one where a new member of staff never finds it.
 *
 * ── Why the personal rail is on General alone ──────────────────────────────
 * It is the only band that is about the READER rather than the school, and it
 * costs three queries nobody asked for. Repeating it on Operations would put
 * somebody's leave balance above the fuel figures they came to look at, and
 * charge every view for it. General is the tab people land on; the rail belongs
 * there and nowhere else.
 *
 * ── Every query on this page is earned twice ───────────────────────────────
 * A widget is loaded when it is on the reader's board AND their grants allow
 * it. Nothing else is fetched. See `access.ts` and `sources.ts` — this page
 * only assembles.
 */
export default async function MyDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string | string[]; view?: string | string[] }>;
}) {
  const session = await requireTenant();
  // A school with no academic year, classes or terms yet: its administrator
  // is walked through setting them up first (see features/setup-wizard).
  if (await shouldOfferSetup(session)) redirect('/getting-started');
  const ctx = { role: session.role, permissions: session.permissions };
  const firstName = (session.profile.full_name ?? 'there').split(' ')[0];

  /*
   * No dashboard grant at all.
   *
   * Rare but real — a school can switch the module off for a role, and the
   * person still has to land somewhere after signing in. The sidebar is the
   * whole of their application, so the page says so and gets out of the way.
   */
  if (!canView(ctx, 'dashboard')) {
    return (
      <DashField>
        <HomeHero
          greeting={greetingNow()}
          name={firstName}
          schoolName={session.school.name}
          role={session.roleNames[0]}
          caption="Choose a module from the menu to begin."
          chips={[]}
          logoUrl={session.school.logo_url}
        />
        <GlassPanel tone="neutral">
          <EmptyState
            icon={LayoutGrid}
            title="No dashboard for your role"
            description="Your role does not include the dashboard. Everything you do have access to is in the menu on the left."
            className="py-12"
          />
        </GlassPanel>
      </DashField>
    );
  }

  const params = await searchParams;
  const view = parseView(params.view);
  const period = parseWindow(params.period);

  const year = await getAcademicYear();
  const activeSession = year.selected;
  const sessionId = activeSession?.id ?? null;

  /* ---------------------------------------------------------------------- */
  /* The board, and only what the board costs                                */
  /* ---------------------------------------------------------------------- */

  const storageKey = storageKeyFor(view);
  const [saved, folded] = await Promise.all([getDashboardLayout(storageKey), getFoldedSections()]);

  /*
   * The view narrows the catalogue before the grants do.
   *
   * `boardWidgets` decides order and what is switched off; the view decides
   * which widgets are candidates at all. Both filters run before anything is
   * loaded, so a reader on Operations never pays for the admission RPC even
   * though their grants would allow it on another tab.
   */
  const inView = new Set(widgetsInView(view).map((widget) => widget.id));
  const placed = boardWidgets(ctx, saved, {
    inView,
    starters: view.starters,
  });

  const [data, quickLinks, approvals, face] = await Promise.all([
    loadBoardData(ctx, sessionId, sourcesFor(placed), session.userId, session.schoolId),
    view.personal ? loadQuickLinks(ctx) : Promise.resolve(null),
    view.personal
      ? loadMyApprovals(ctx, session.userId, session.schoolId)
      : Promise.resolve(null),
    // The reader's own face panel (0646). Null — and nothing drawn — for a
    // school with face attendance off, which is every school by default.
    view.personal ? getMyFaceAccess() : Promise.resolve(null),
  ]);

  const scope = { ctx, data, sessionName: activeSession?.name ?? null, period };

  /*
   * Rendered here, passed to the client grid as opaque nodes.
   *
   * The panels stay server components — they hold the queries, the currency
   * formatting and the charts — so making the board draggable costs one client
   * boundary around the grid rather than pulling all of that across it.
   *
   * ── A panel with nothing to say ────────────────────────────────────────
   * A starter this reader never chose is dropped without a word: the default
   * board is the design's opinion, and a first-time reader met by six "nothing
   * to show" cards would think the application was broken rather than that
   * their school had not marked the register.
   *
   * A widget they went into the gallery for is different — if it fails to
   * appear, the gallery says it is on the board and the board does not have it.
   * Those get a card that says so.
   *
   * `chosen` excludes starters by what they ARE rather than by whether the
   * cookie names them: the first drag writes the whole arrangement down, so a
   * plain `saved.order.includes(id)` would flip every starter's behaviour the
   * moment somebody nudged one card.
   */
  const chosen = (id: string, starter: boolean) => !starter && saved.order.includes(id);

  const rendered: BoardWidget[] = placed
    .map((widget): BoardWidget => {
      const node = renderWidget(widget.id, scope);
      return {
        id: widget.id,
        title: widget.title,
        span: widget.span,
        kpi: widget.kpi,
        node:
          node ??
          (chosen(widget.id, widget.starter === true) ? (
            <GlassPanel className="h-full" title={widget.title} description={widget.blurb}>
              <EmptyState
                icon={widget.icon}
                title="Nothing to show yet"
                description="This panel has no figures for the year you are looking at. It stays on your board and fills in as soon as there are."
                className="h-full py-8"
              />
            </GlassPanel>
          ) : null),
      };
    })
    .filter((widget) => widget.node !== null);

  /*
   * The gallery: every widget this view offers that the reader's grants allow.
   *
   * Metadata only — no icons and no React — because it crosses the client
   * boundary. A widget the reader may not have is not in this list at all, so
   * the picker has no refusable rows and the client never learns the name of a
   * panel it could not have drawn.
   */
  const families: GalleryFamily[] = permittedFamilies(ctx)
    .map(({ family, widgets }) => ({
      id: family.id,
      label: family.label,
      blurb: family.blurb,
      tone: family.tone,
      widgets: widgets
        .filter((widget) => inView.has(widget.id))
        .map((widget) => ({
          id: widget.id,
          title: widget.title,
          blurb: widget.blurb,
          span: widget.span,
        })),
    }))
    .filter((group) => group.widgets.length > 0);

  /* ---------------------------------------------------------------------- */
  /* Where else this reader may go                                           */
  /* ---------------------------------------------------------------------- */

  const paths = pathsFor(ctx);
  const actions = actionsFor(ctx);
  const tabs = dashboardTabs(ctx, session.role, { view });

  const heroChips: HeroChip[] = [
    { icon: CalendarDays, label: 'Academic year', value: activeSession?.name ?? 'Not set up' },
    ...(canView(ctx, 'students') && data.stats
      ? [
          { icon: Users, label: 'On the roll', value: formatNumber(data.stats.students ?? 0) },
          { icon: Network, label: 'Classes', value: formatNumber(data.stats.classes ?? 0) },
        ]
      : []),
  ];

  return (
    <DashField>
      <HomeHero
        greeting={greetingNow()}
        name={firstName}
        schoolName={session.school.name}
        // The first role named, not all of them. A person holding three roles in
        // one school gets a band that reads as a list of jobs rather than as a
        // greeting; the header already shows every hat they are wearing.
        role={session.roleNames[0]}
        tabs={<DashTabs tabs={tabs} />}
        caption={
          activeSession
            ? `${view.blurb} ${activeSession.name}${year.isHistorical ? ' — a closed year, read only' : ''}.`
            : 'No academic year is set up yet, so most panels have nothing to describe.'
        }
        chips={heroChips}
        logoUrl={session.school.logo_url}
        profileHref={canView(ctx, 'settings') ? '/settings/school-profile' : undefined}
      />

      {!activeSession && canView(ctx, 'academics') && (
        <GlassPanel tone="warning">
          <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">No active academic session</p>
              <p className="text-sm text-muted-foreground">
                Classes, admissions, attendance and fees are linked to a school year. Add a year to see the details.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/settings/academic-sessions">Set up a session</Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      {/* ── Band 2 — what is waiting on you ──────────────────────────────────
          First after the greeting, and fixed rather than on the board: a new
          board widget lands at the bottom of every arranged board, and a queue
          other people are blocked on should not depend on the reader having
          dragged it up. General only, for the same reason as the rail below. */}
      {approvals && (
        <DashBand
          title="Approvals"
          description="What is waiting on your decision, and where the requests you raised stand."
          foldKey="home-approvals"
          folded={folded.has('home-approvals')}
        >
          <MyApprovalsPanels approvals={approvals} />
        </DashBand>
      )}

      {/* ── Band 3 — your own morning ────────────────────────────────────────
          Three columns on a wide screen, the same shape the rail has in every
          school ERP that has one: what you open, where you were, what is next.
          General only — see the note above. */}
      {view.personal && quickLinks && (
        <DashBand
          title="Your morning"
          description="Your shortcuts, your own register, and what the school has coming up."
          foldKey="home-morning"
          folded={folded.has('home-morning')}
        >
          {/* Face attendance first, full width: punching in is the first thing
              somebody does in a morning, and it needs the camera's width. */}
          {face && <MyFaceCard access={face} schoolId={session.schoolId} className="mb-4" />}

          {/* Two columns, not three. The calendar is about as tall as the
              other two together, so it takes the right-hand column on its own
              and Quick links and Events stack on the left. Three across left a
              hole under both short cards, and stretching them to the calendar
              put ~400px of blank under "Nothing on the calendar". The rows are
              `auto 1fr`: whichever side ends short stretches the last card on
              it (Events, or the calendar) so both columns end level. */}
          <div className="grid gap-4 xl:grid-cols-2 xl:grid-rows-[auto_1fr]">
            <GlassPanel
              title="Quick links"
              description="Built from the pages you visit, plus any you pin."
              aside={<Link2 className="size-4 text-muted-foreground" aria-hidden />}
              className="xl:col-start-1 xl:row-start-1"
            >
              <QuickLinksPanel
                frequent={quickLinks.frequent.map(stripIcon)}
                favourites={quickLinks.favourites.map(stripIcon)}
                available={quickLinks.available.map(stripIcon)}
              />
            </GlassPanel>

            {/* A wrapper, because the widget is rendered by the registry and
                takes no class. It fills both rows and its panel fills it. */}
            <div className="flex flex-col *:flex-1 xl:col-start-2 xl:row-span-2 xl:row-start-1">
              {renderWidget('my-attendance', scope) ?? (
                <GlassPanel title="My attendance" description="Your own month.">
                  <EmptyState
                    title="No register yet"
                    description="Your attendance appears here once your staff record is marked."
                    className="py-8"
                  />
                </GlassPanel>
              )}
            </div>

            <GlassPanel
              title="Events"
              description="Holidays and events across the weeks ahead."
              more={{ href: '/academics/calendar', label: 'School calendar' }}
              className="xl:col-start-1 xl:row-start-2"
            >
              <EventRail events={data.extras?.events ?? []} />
            </GlassPanel>
          </div>
        </DashBand>
      )}

      {/* ── Band 4 — where else you may go ───────────────────────────────────
          Both halves are gated, and on different grants: the paths on `view`,
          because opening a dashboard to read it is what view means, and the
          actions on `edit`, because a shortcut to a screen that will refuse the
          write is worse than no shortcut. */}
      {(paths.length > 0 || actions.length > 0) && (
        <DashBand
          title="Jump back in"
          description="The dashboards your access opens, and the things you start most often."
          foldKey="home-paths"
          folded={folded.has('home-paths')}
        >
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <PathRail paths={paths} />
            {actions.length > 0 && (
              <GlassPanel
                title="Quick actions"
                description="One click to the screen, not to the menu."
                className="h-full"
              >
                <QuickActions actions={actions} />
              </GlassPanel>
            )}
          </div>
        </DashBand>
      )}

      {/* ── Band 5 — the board ───────────────────────────────────────────────
          `placed` rather than `rendered` for the id list: a panel with no
          figures today drew nothing and took no cell, but it is still on this
          reader's board and must stay in the saved order. See `placedIds`. */}
      <DashBand
        title={`${view.label} board`}
        description="Only you see this arrangement. Add a widget from any module your access covers."
        // One key for the board on every view rather than one per view: the
        // reader who folds it away has decided they are here for the bands
        // above, and that is not a decision they want to take six times.
        foldKey="home-board"
        folded={folded.has('home-board')}
      >
        <DashboardBoard
          storageKey={storageKey}
          widgets={rendered}
          placedIds={placed.map((widget) => widget.id)}
          families={families}
          removed={saved.hidden}
          spans={saved.spans}
        />
      </DashBand>
    </DashField>
  );
}

/**
 * The picker is a client component, so a Lucide icon cannot travel to it as a
 * prop — it would be a bare function crossing the boundary. The rows carry a
 * generic glyph instead; see the note in `quick-links.tsx`.
 */
function stripIcon(link: { href: string; label: string; section?: string }) {
  return { href: link.href, label: link.label, section: link.section };
}

/**
 * The greeting, on the school's clock rather than the server's.
 *
 * A dashboard rendered in a UTC region greets an Indian school with "Good
 * evening" at half past ten in the morning. `schoolHour` is the same offset
 * every date on this page is bucketed by.
 */
function greetingNow(): string {
  const hour = schoolHour();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}
