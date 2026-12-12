import type { PageKey } from '@/lib/auth/permissions';

/**
 * The acts a school can route to a named approver.
 *
 * ── Why this list is short, and says so ────────────────────────────────────
 * One entry, because one flow enforces routing today. The obvious version of
 * this screen lists every act that sounds approvable — concessions, refunds,
 * fee waivers — and quietly stores a preference that nothing reads. A school
 * that names its head as the approver of refunds, and then watches a clerk
 * issue one, has been told something untrue by its own settings page.
 *
 * So the catalogue holds what is actually guarded. Adding the next one is a
 * guard in the database, a key in the `action_key` check, and a row here — in
 * that order, because the row is the promise and the guard is the keeping of
 * it.
 */
export interface ApprovalAction {
  key: 'student_exit' | 'staff_exit' | 'message_send';
  title: string;
  /** What the approver is agreeing to, in the words a school would use. */
  description: string;
  /**
   * The same act in one line, for the Settings hub tile.
   *
   * The description above is written for the card where the choice is made, and
   * has room to say what the approver will be shown at the moment they decide.
   * A tile in a grid beside thirty others has one line, and a paragraph in that
   * space is a paragraph nobody reads.
   */
  summary: string;
  /** The grant a candidate must hold, and the page the route is read on. */
  page: PageKey;
  /** What happens when nobody is named — stated on screen, never implied. */
  unrouted: string;
  /** Where the act is carried out, so the screen can point at it. */
  href: string;
}

export const APPROVAL_ACTIONS: ApprovalAction[] = [
  {
    key: 'student_exit',
    title: 'A student leaving',
    description:
      'Approval that a child may leave, which is needed before a transfer certificate can be issued. The approver sees what the family still owes at the moment they decide.',
    summary: 'Agreed before a transfer certificate can be issued',
    page: 'students',
    unrouted:
      'Anyone holding the approve permission on students may decide — which is how this has worked until now.',
    href: '/students/exits',
  },
  {
    key: 'staff_exit',
    title: 'A member of staff leaving',
    description:
      'Approve the resignation before the staff member can be relieved. Relieving a staff member removes them from the staff list, the timetable and the directory, so it needs an approval first.',
    summary: 'Approved before a staff member can be relieved',
    page: 'staff',
    unrouted:
      'Anyone holding the approve permission on staff may decide — which is how this has worked until now.',
    href: '/staff/exits',
  },
  {
    key: 'message_send',
    title: 'A message going out',
    description:
      'Review a campaign before it leaves the school. The approver sees the wording, who it is addressed to, and what it will cost, and can correct the text instead of sending it back for a small change.',
    summary: 'Read before a campaign leaves the building',
    page: 'communication',
    unrouted:
      'Anyone holding the approve permission on communication may decide, which is how this has worked until now.',
    href: '/communication/approvals',
  },
];

export const APPROVAL_ACTION_KEYS = APPROVAL_ACTIONS.map((action) => action.key);
