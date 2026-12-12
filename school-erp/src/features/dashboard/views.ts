import {
  BarChart3,
  Building2,
  GraduationCap,
  LayoutGrid,
  Truck,
  Wallet,
} from '@/components/icons';
import type { AppIcon } from '@/components/icon-set';

import { can, isAdminRole, type AccessContext, type PageKey } from '@/lib/auth/permissions';

import { WIDGET_CATALOGUE, type WidgetDef, type WidgetFamilyId } from './catalogue';

/**
 * The dashboard, cut six ways.
 *
 * ── Why one board was not enough ───────────────────────────────────────────
 * The personal board answered "what do I need this morning", and it answered it
 * well for somebody with three grants. For a head with all of them it became
 * seventy-one widgets competing for one page, and the only tool for that was
 * the reader's own patience in switching things off. A board that has to be
 * curated before it is useful is a board most people never curate.
 *
 * Views are the cut. Each is a normal board — same catalogue, same gallery,
 * same drag-and-drop — pointed at a different question, with its OWN saved
 * arrangement. "Administration" and "Academics" can both carry the attendance
 * trend without one of them having to give it up, because they are two boards
 * rather than two halves of one.
 *
 * ── What a view actually is ────────────────────────────────────────────────
 * Three things, and nothing else: which families the gallery offers, which
 * widgets a fresh board opens with, and where the arrangement is stored. There
 * is no per-view widget code — a view cannot show anything the catalogue does
 * not already have, and adding a widget to the catalogue makes it available to
 * every view whose families include it.
 *
 * ── Tabs are links, and absent ones are absent ─────────────────────────────
 * A view whose families this reader has no grant in is not rendered as a
 * disabled tab. A teacher opening the dashboard sees three tabs, not six with
 * three greyed out — the same rule the quick paths follow, for the same reason.
 */

export interface DashboardView {
  /** Also the `?view=` value and the layout cookie's suffix. Permanent. */
  id: string;
  label: string;
  /** One line under the hero, saying what this cut is for. */
  blurb: string;
  icon: AppIcon;
  /** Which of the catalogue's families this view's gallery offers. */
  families: readonly WidgetFamilyId[];
  /**
   * What a fresh board in this view opens with.
   *
   * Named explicitly rather than taken from the catalogue's `starter` flag,
   * because "a good default board" is a different answer per view: the fee
   * trend leads Administration and has no business leading Academics. The flag
   * still decides the default for the General view, which is the one that has
   * to work before anybody has chosen anything.
   */
  starters?: readonly string[];
  /**
   * Carries the personal rail — quick links, the reader's own attendance, and
   * the month's events. Exactly one view has it; see the note in `page.tsx`.
   */
  personal?: boolean;
}

export const DASHBOARD_VIEWS: readonly DashboardView[] = [
  {
    id: 'general',
    label: 'General',
    blurb: 'Your own morning: where you were, what is waiting, and where you go next.',
    icon: LayoutGrid,
    families: [
      'attendance',
      'fees',
      'students',
      'staff',
      'admission',
      'exams',
      'communication',
      'transport',
      'library',
      'inventory',
      'payroll',
      'school',
    ],
    personal: true,
  },
  {
    id: 'academics',
    label: 'Academics',
    blurb: 'What is being taught, who is in the room, and what it came to.',
    icon: GraduationCap,
    families: ['exams', 'attendance', 'students', 'school'],
    starters: [
      'att-rate',
      'exam-count',
      'stu-total',
      'att-register',
      'att-trend',
      'exam-class',
      'exam-pass',
      'exam-entry',
      'stu-class',
      'att-worst',
    ],
  },
  {
    id: 'administration',
    label: 'Administration',
    blurb: 'The desk work, covering money received, applicants processed, and the queues behind both.',
    icon: Building2,
    families: ['fees', 'admission', 'communication', 'students', 'staff', 'school'],
    starters: [
      'fee-collected',
      'fee-pending',
      'fee-today',
      'adm-total',
      'fee-hub',
      // `fee-demand` is deliberately NOT here. The hub's own target bar already
      // reads "Challaned ₹29,000 — 50%", and two dials on one screen is two
      // leads and therefore none. It stays in the gallery for anybody who wants
      // the demand figure on its own.
      'fee-split',
      'adm-pipeline',
      'adm-conversion',
      'adm-followups',
      'school-worklist',
      'comm-notices',
    ],
  },
  {
    id: 'management',
    label: 'Management',
    blurb: 'The school as a whole, covering the money, the people, and what the figures show.',
    icon: BarChart3,
    families: ['fees', 'students', 'staff', 'admission', 'exams', 'payroll', 'school'],
    starters: [
      'stu-total',
      'staff-total',
      'fee-collected',
      'fee-pending',
      'school-headcount',
      'school-attrition',
      'school-accounts',
      'fee-trend',
      'exam-class',
      'school-findings',
      'pay-trend',
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    blurb: 'The things the school runs and holds, including buses, books, stock and payroll.',
    icon: Truck,
    families: ['transport', 'library', 'inventory', 'payroll', 'school'],
    starters: [
      'inv-value',
      'lib-overdue',
      'trn-fleet',
      'trn-load',
      'trn-paperwork',
      'trn-economy',
      'inv-health',
      'inv-low',
      'lib-circulation',
      'pay-latest',
      'pay-coverage',
    ],
  },
  {
    id: 'people',
    label: 'People',
    blurb: 'Every student and every employee, showing who joined, who left, and whose birthday or anniversary is due.',
    icon: Wallet,
    families: ['students', 'staff', 'admission', 'school'],
    starters: [
      'stu-total',
      'staff-total',
      'school-headcount',
      'school-attrition',
      'school-celebrations',
      'school-accounts',
      'stu-health',
      'staff-health',
      'stu-class',
      'staff-dept',
      'stu-gender',
    ],
  },
] as const;

export const VIEW_BY_ID: Record<string, DashboardView> = Object.fromEntries(
  DASHBOARD_VIEWS.map((view) => [view.id, view]),
);

export const DEFAULT_VIEW = DASHBOARD_VIEWS[0];

/** Reads `?view=` without trusting it. Anything else is General. */
export function parseView(raw: string | string[] | undefined): DashboardView {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value && VIEW_BY_ID[value]) || DEFAULT_VIEW;
}

/**
 * Where a view's arrangement is stored.
 *
 * One cookie per view, so rearranging Academics cannot disturb Administration.
 * The slug must satisfy `saveDashboardLayout`'s own check — lower case, digits
 * and hyphens — which every view id above does by construction.
 */
export function storageKeyFor(view: DashboardView): string {
  return `board-${view.id}`;
}

/* -------------------------------------------------------------------------- */
/* Which views this reader actually has                                        */
/* -------------------------------------------------------------------------- */

/** The widgets a view offers, before the reader's grants are applied. */
export function widgetsInView(view: DashboardView): WidgetDef[] {
  const families = new Set<string>(view.families);
  return WIDGET_CATALOGUE.filter((widget) => families.has(widget.family));
}

/**
 * The family every view carries, and which therefore proves nothing.
 *
 * `school` holds the cross-cutting panels — the findings, the worklist, the
 * head count, the celebrations — and every view lists it so those are always
 * available to add. Its widgets are gated on the `dashboard` grant, which
 * anybody reading this page already holds by definition.
 *
 * So it must be excluded when deciding whether a view is worth OFFERING.
 * Counting it, a teacher with no transport, library, inventory or payroll
 * grant was shown an Operations tab that opened on "0 of 6 panels" — six
 * widgets that have nothing to do with operations, on a board named after a
 * job they do not do.
 */
const SHARED_FAMILY: WidgetFamilyId = 'school';

/**
 * The views worth showing this reader.
 *
 * A view survives if their grants allow at least one widget in one of its
 * SUBJECT families — the modules it is named after, not the shared extras every
 * view carries. General always survives: it is the landing tab and it carries
 * the personal rail, which is about the reader rather than about any module.
 */
export function viewsFor(ctx: AccessContext): DashboardView[] {
  return DASHBOARD_VIEWS.filter((view) => {
    if (view.personal) return true;

    const subject = new Set<string>(
      view.families.filter((family) => family !== SHARED_FAMILY),
    );

    return WIDGET_CATALOGUE.some(
      (widget) =>
        subject.has(widget.family) && can(ctx, widget.page, widget.action ?? 'view'),
    );
  });
}

/* -------------------------------------------------------------------------- */
/* The tab strip                                                               */
/* -------------------------------------------------------------------------- */

export interface DashboardTab {
  href: string;
  label: string;
  icon: AppIcon;
  /** True for the tab the reader is standing on. */
  current: boolean;
}

/**
 * Every board this reader holds, in one strip.
 *
 * The six views, then the school overview for an administrator. The overview is
 * a separate ROUTE rather than a seventh view because it is a different kind of
 * page — fixed bands, its own arrangement, figures for modules the reader may
 * not personally work in — and pretending otherwise would mean one board that
 * behaves differently depending on which tab produced it.
 */
export function dashboardTabs(
  ctx: AccessContext,
  role: string,
  current: { view?: DashboardView; admin?: boolean },
): DashboardTab[] {
  const tabs: DashboardTab[] = viewsFor(ctx).map((view) => ({
    href: view.id === DEFAULT_VIEW.id ? '/dashboard' : `/dashboard?view=${view.id}`,
    label: view.label,
    icon: view.icon,
    current: !current.admin && current.view?.id === view.id,
  }));

  if (isAdminRole(role) && can(ctx, 'dashboard' as PageKey)) {
    tabs.push({
      href: '/dashboard/admin',
      label: 'School Overview',
      icon: Building2,
      current: current.admin === true,
    });
  }

  return tabs;
}
