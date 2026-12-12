import Link from 'next/link';
import {
  ArrowUpRight,
  BarChart3,
  FileSpreadsheet,
  FileText,
  IdCard,
  LogOut,
  Settings2,
  UsersRound,
  CalendarClock,
  type AppIcon,
} from '@/components/icon-set';

import { canView, type AccessContext, type PageKey } from '@/lib/auth/permissions';

/**
 * The rest of the student module, one click from the roll.
 *
 * ── Why the hub needed this ────────────────────────────────────────────────
 * The screen is called Student Hub and was a filter bar and a list: the only
 * thing you could do from it was open a child. Everything else the office does
 * with students — print a sheet of identity cards, issue a bonafide letter,
 * start a transfer certificate, upload a spreadsheet of new admissions, look at
 * who is leaving — existed only as rows in the sidebar's Students section,
 * which is collapsed on a laptop and invisible the moment somebody has scrolled
 * into the list.
 *
 * So the desks are named on the hub itself. This is not a second navigation:
 * every entry here is the same href the sidebar carries, gated on the same
 * grant, so a clerk who cannot open Letters is not shown Letters in either
 * place.
 *
 * ── Why pills and not tiles ────────────────────────────────────────────────
 * Nine tiles above a filter bar and a table would push the roll below the fold
 * on a laptop, which trades one problem for a worse one — the list is what
 * people came for. A wrapped row of pills is the same nine doors in two lines,
 * and it is the shape the settings hub's jump bar already uses, so it reads as
 * navigation rather than as content.
 */

const DESKS: { href: string; label: string; icon: AppIcon; page: PageKey }[] = [
  { href: '/students/dashboard', label: 'Dashboard', icon: BarChart3, page: 'students' },
  { href: '/students/family', label: 'Siblings', icon: UsersRound, page: 'students' },
  { href: '/students/id-cards', label: 'Identity cards', icon: IdCard, page: 'students' },
  {
    href: '/students/letters',
    label: 'Letters',
    icon: FileText,
    page: 'student_letters',
  },
  { href: '/students/exits', label: 'Exits & TC', icon: LogOut, page: 'students' },
  {
    href: '/students/leave',
    label: 'Student leave',
    icon: CalendarClock,
    page: 'student_leave',
  },
  { href: '/students/reports', label: 'Reports', icon: BarChart3, page: 'students' },
  {
    // One screen, both directions — it imports a sheet and exports the register
    // it would write into, which is why the label does not say "import".
    href: '/bulk-upload?entity=student',
    label: 'Bulk upload',
    icon: FileSpreadsheet,
    page: 'students',
  },
  {
    // Once a year, and it rewrites a whole session's enrolment — but the person
    // looking for it is looking at the roll, which is why the sidebar names it
    // here too. Gated on `promotion` exactly as the route is.
    href: '/settings/promotion',
    label: 'Promotion',
    icon: ArrowUpRight,
    page: 'promotion',
  },
  {
    // Last, and the only one that leaves the module: it is where you go when
    // the roll is not doing what you expected, not part of the day's work.
    href: '/settings/students',
    label: 'Student settings',
    icon: Settings2,
    page: 'students',
  },
];

export function StudentHubDesks({ ctx }: { ctx: AccessContext }) {
  const desks = DESKS.filter((desk) => canView(ctx, desk.page));
  if (desks.length === 0) return null;

  return (
    <nav aria-label="Student desks" className="flex flex-wrap gap-1.5">
      {desks.map((desk) => (
        <Link
          key={desk.href}
          href={desk.href}
          /* Ten chips, all in the viewport, none of them the reason the page
             was opened. A mounted <Link> is prefetched, so leaving this on made
             one visit to the roster fetch the whole module. Server component,
             so there is no hover prefetch to fall back to — see
             `@/components/layout/hover-prefetch` for the client-side version. */
          prefetch={false}
          className="group inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <desk.icon className="size-3.5" aria-hidden />
          {desk.label}
          <ArrowUpRight
            className="size-3 opacity-0 transition-opacity group-hover:opacity-70"
            aria-hidden
          />
        </Link>
      ))}
    </nav>
  );
}
