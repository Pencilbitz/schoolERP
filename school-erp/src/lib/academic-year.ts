import 'server-only';

import { cache } from 'react';
import { cookies } from 'next/headers';

import type { PageKey } from '@/lib/auth/permissions';
import { getPageSession } from '@/lib/auth/page-session';
import { createClient } from '@/lib/supabase/server';

/**
 * The academic year the whole app is looking at.
 *
 * Every module in a school ERP is filed under a year: a student is enrolled in
 * one, attendance is marked in one, a fee structure belongs to one. Until now
 * each page picked its own — a `?session=` parameter here, `is_active` there —
 * so opening Students in 2024-25 and then clicking Fees silently put you back in
 * the current year. One selection, held in a cookie, is read by every page.
 *
 * A cookie rather than a URL parameter because the choice has to survive
 * navigation to a page that knows nothing about it, and rather than local
 * storage because the pages are server-rendered: the server has to know the year
 * before it queries, or the first paint shows the wrong one.
 */

export const YEAR_COOKIE = 'erp_ay';
export const SIDEBAR_COOKIE = 'erp_sidebar';

export interface AcademicYearOption {
  id: string;
  name: string;
  is_active: boolean;
  start_date: string | null;
  end_date: string | null;
}

export interface AcademicYearContext {
  /** Newest first — the order a year picker should offer them in. */
  years: AcademicYearOption[];
  selected: AcademicYearOption | null;
  active: AcademicYearOption | null;
  /**
   * The selected year is BEHIND the school's current one. Records inside it are
   * history: readable everywhere, writable nowhere — see `isYearLocked`.
   *
   * Strictly behind. Until 0482 this was "not the active year", which is a test
   * a FUTURE year passes exactly as a past one does — so the moment a school
   * created next year, every year-locked page refused to write to it and the
   * message called it closed. Preparing next year's fee setup was impossible
   * without first marking next year active, which made the year the school was
   * actually teaching read-only instead.
   */
  isHistorical: boolean;
  /**
   * The selected year has not started yet.
   *
   * Writable, because everything a school does in a future year is preparation:
   * next year's fee heads, next year's class list, the admissions being taken
   * for it now, and the promotions that move children into it. What stops the
   * genuinely nonsensical cases is not this flag but the guards that already
   * exist — `saveAttendanceSchema` refuses any date after today whatever year
   * is selected, and it refused them before this flag existed.
   */
  isFuture: boolean;
}

/**
 * Where `selected` sits relative to `active`, by start date.
 *
 * Returns null when it cannot be told — a year with no start date, which the
 * schema permits. That case is deliberately treated as HISTORICAL by the caller
 * rather than as future: it preserves exactly the behaviour that shipped, so an
 * undated year cannot silently become writable. A school that wants to prepare
 * next year gives it dates, which the year form already asks for.
 */
function yearOrder(
  selected: AcademicYearOption | null,
  active: AcademicYearOption | null,
): 'before' | 'same' | 'after' | null {
  if (!selected || !active) return null;
  if (selected.id === active.id) return 'same';
  if (!selected.start_date || !active.start_date) return null;
  if (selected.start_date < active.start_date) return 'before';
  if (selected.start_date > active.start_date) return 'after';
  // Two different years starting on the same day is a data problem, not a
  // question this function can answer. Treated as unknown, so locked.
  return null;
}

/**
 * `cache()` so a render that touches the sidebar, the header and three panels
 * resolves the year once, the same way `getSession()` does.
 */
export const getAcademicYear = cache(async (): Promise<AcademicYearContext> => {
  /**
   * The list comes off the session payload, not a request of its own.
   *
   * `my_page_session()` (0376) already selects the caller's years, scoped by
   * `active_school_id()` — the same narrowing RLS applied to the query below —
   * because this was the fifth sequential round trip on the critical path of
   * every page, and the year picker is rendered by the shell on all of them.
   * `getPageSession` is `cache()`d, so whichever of this and `getSession()`
   * runs first pays and the other reads the resolved payload for free. That
   * matters: the dashboard shell awaits them together in one `Promise.all`, so
   * neither can be relied on to go first.
   */
  const { payload, error } = await getPageSession();

  let years = (payload?.years ?? []) as AcademicYearOption[];

  /**
   * Fall back rather than fail.
   *
   * A year list that cannot be read should not take the page down with it —
   * `getSession()` is the caller that treats this error as fatal, and it has
   * already done so by the time anything renders. The direct query is also
   * still the right answer for any caller with no session payload at all.
   */
  if (!payload || error) {
    const supabase = await createClient();
    // RLS scopes this to the caller's school, so a cookie carrying another
    // tenant's year id simply finds no match and falls back to the active one.
    const { data } = await supabase
      .from('academic_sessions')
      .select('id, name, is_active, start_date, end_date')
      .order('start_date', { ascending: false, nullsFirst: false });
    years = (data ?? []) as AcademicYearOption[];
  }

  const active = years.find((year) => year.is_active) ?? null;

  const cookieStore = await cookies();
  const wanted = cookieStore.get(YEAR_COOKIE)?.value ?? null;
  const selected = years.find((year) => year.id === wanted) ?? active ?? years[0] ?? null;

  const order = yearOrder(selected, active);

  return {
    years,
    selected,
    active,
    // A school with no year marked active has nothing to be historical against;
    // calling that read-only would lock the whole app over a missing flag. An
    // order that cannot be determined is treated as behind, which is what
    // shipped before there was a distinction.
    isHistorical: Boolean(active && selected && selected.id !== active.id && order !== 'after'),
    isFuture: order === 'after',
  };
});

/**
 * The modules whose records belong to a year, and are therefore read-only while
 * a past year is selected.
 *
 * Configuration is deliberately absent. Locking Settings would mean that
 * selecting 2024-25 also locked the screen that marks a year active, so the way
 * out of the lock would be inside it. And correcting last year's class list or
 * fee heads is a legitimate thing an administrator opens that page to do — it is
 * the records, not the setup, that must not drift after a year closes.
 */
const YEAR_LOCKED_PAGES = new Set<PageKey>([
  'students',
  'student_letters',
  'admissions',
  'admission_fees',
  'attendance',
  // A result belongs to the year it was sat in. Once that year closes the
  // marks are history: a report card already sent home cannot be quietly
  // re-keyed from a session nobody is teaching any more.
  'exams',
  'fees',
  'promotion',
]);

/**
 * Is this page's data read-only while a past year is selected?
 *
 * ── This set is the product's rule, not the browser's ──────────────────────
 * `requirePage` is the only place the lock is ENFORCED, and it is reached only
 * by a web server action. Nothing below it repeats the question: the policies
 * generated by `apply_tenant_rls` are `school_id = current_school_id() and
 * can_access(page, …)` with no year term at all, and the guards on the marks
 * and attendance tables test the exam's or the register's own status instead.
 *
 * So any client that writes straight to a table or an RPC — the Flutter app
 * does, for both the register and the marks board — carries the lock itself or
 * does not have it. It did not: a teacher could switch the year chip to a
 * closed session, get a live Save button, and key attendance and marks into a
 * year this file declares history. The web never could, which made it look
 * like a rule and not like a convention.
 *
 * Changing that is not a change to this function. Either the client asks the
 * same question before it writes, or the refusal moves down into the database
 * where no surface can skip it; stated here because this set is where the
 * answer is written down, and a second copy of it that drifts is worse than
 * none.
 *
 * ── Part of it has moved down (0615) ───────────────────────────────────────
 * `attendance`, `exam_marks` and `exam_remarks` now carry a BEFORE trigger that
 * refuses a row whose session is not the school's active one, so the register
 * and the marks board are locked for every client rather than for the browser
 * alone. It is derived from `academic_sessions.is_active` and NOT from this
 * set — a list of page keys and a list of tables would drift — and it is a
 * backstop, not a replacement: `requirePage` still gives the web the honest
 * refusal sentence before a form is drawn, and the other locked modules here
 * (fees, admissions, students, promotion) have no trigger yet, because each
 * has legitimate cross-year write paths that need deciding one at a time.
 */
export function isYearLockedPage(page: PageKey): boolean {
  return YEAR_LOCKED_PAGES.has(page);
}

/**
 * The sentence shown when a write is refused because the year is closed.
 *
 * Only ever reached for a year that is BEHIND the active one now, so it can say
 * "closed" and mean it. A future year is no longer refused, and the wording that
 * used to describe next year as something to "switch back" from has gone with
 * the refusal.
 *
 * The undated case keeps a sentence of its own: the year is locked because its
 * position could not be worked out, and telling a school its records are closed
 * when the real problem is a missing date sends them to the wrong screen.
 */
export function readOnlyMessage(context: AcademicYearContext): string {
  const selected = context.selected?.name ?? 'That year';
  const active = context.active?.name;

  if (active && context.selected && !context.selected.start_date) {
    return (
      `${selected} has no start date, so it cannot be placed against ${active} and is ` +
      'read-only. Give it a start date under Settings → Academic Sessions.'
    );
  }

  return active
    ? `${selected} is a closed academic year, so its records are read-only. Switch to ${active} to make changes.`
    : `${selected} is not the current academic year, so its records are read-only.`;
}

/** Sidebar width preference, read on the server so the first paint is right. */
export async function getSidebarCollapsed(): Promise<boolean> {
  const cookieStore = await cookies();
  return cookieStore.get(SIDEBAR_COOKIE)?.value === '1';
}
