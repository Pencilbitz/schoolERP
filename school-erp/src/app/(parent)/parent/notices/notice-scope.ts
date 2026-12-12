import type { PortalChild } from '@/lib/auth/parent-session';

/**
 * WHOSE class the parent portal's notice board is about.
 *
 * ── The rule, written down because two clients disagreed about it ──────────
 * **The ACTIVE child's class, and only that class.** Not the union of the
 * classes the guardian's children sit in. A family with a child in LKG and a
 * child in Grade 5 has two boards, and the child switcher in the header is what
 * moves between them — exactly as it moves between two attendance registers and
 * two fee ledgers. Every other page in this portal is about one child; the board
 * is not the one place that quietly becomes about all of them.
 *
 * Two reasons it has to be this way round, rather than "show everything the
 * guardian may read":
 *
 *  * **A class notice is read as being about the child on the screen.** "Bring
 *    swimming kit on Thursday" over a greeting naming the Grade 5 child, when it
 *    was sent to LKG, is worse than not showing it: the family acts on it for the
 *    wrong child. The sibling's board is one tap away and correctly labelled.
 *  * **The board is cached per classroom.** `cachedNoticeBoard` keys its entry on
 *    (school, year, class, section) because that is what makes one read serve
 *    four hundred families — see `features/communication/portal-notices-cache.ts`.
 *    A board scoped to "this guardian's children" is per-guardian by
 *    construction and cannot be shared by anybody.
 *
 * ── Why this is not left to RLS ────────────────────────────────────────────
 * It used to be, and the comment on the page below still said so after it had
 * stopped being true. `notice_visible_to_me` — the SELECT policy on
 * `communications` — answers a DIFFERENT question: "may this login read this
 * row at all", and since 0319 its class arm is
 * `s.id = any (iam.guardian_student_ids())`, i.e. ANY child of this guardian.
 * That is the right answer for a permission check and the wrong one for a board:
 * it is a ceiling, not a scope. `portal_notice_board` (0450/0451) takes the class
 * and the section as arguments for precisely this reason, and this function is
 * the one place that decides what to hand it.
 *
 * So the narrowing lives HERE, in TypeScript, next to the session that knows
 * which child is active — and anything that draws this board (the notices page,
 * the home screen's recent-notices strip, or a second client such as the phone
 * app) narrows the same way by calling the same function instead of re-deciding.
 */
export interface NoticeBoardScope {
  /** The active child's class. Null on a preview login, or an enrolment with no class yet. */
  classId: string | null;
  /**
   * The active child's section, when they have one.
   *
   * It is a filter, not a requirement: `portal_notice_board` admits a class-wide
   * notice (`section_id is null`) to every section of the class, and narrows only
   * when the office aimed a notice at one section. A child with a class but no
   * section is a real state, so a null here must not silently empty the board.
   */
  sectionId: string | null;
}

/**
 * The board scope for the child the portal is currently pointed at.
 *
 * Takes the child rather than the whole session so that the one decision it
 * makes is visible in its signature: a function handed `session.children` could
 * fan out across siblings, and this one cannot.
 */
export function noticeBoardScopeForChild(
  child: Pick<PortalChild, 'class_id' | 'section_id'> | null | undefined,
): NoticeBoardScope {
  return {
    classId: child?.class_id ?? null,
    sectionId: child?.section_id ?? null,
  };
}
