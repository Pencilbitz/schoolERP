import { redirect } from 'next/navigation';

/**
 * The old Class Subjects screen, now a tab of `/settings/subjects`.
 *
 * ── Why the route survives as a redirect ──────────────────────────────────
 * Four screens link here by name — Optional Subjects, the exam masters page,
 * the staff dashboard and the nav — and a school that has had this address
 * bookmarked since setup is exactly the school that would meet a 404 on it.
 * Deleting the route would also drift `routes.generated.ts`, which `ci:back`
 * fails on without saying which address went.
 *
 * So the address keeps meaning what it meant: the mapping between classes and
 * subjects. It is simply not its own page any more — it is the tab the merged
 * screen opens on when you arrive from here.
 */
export default function ClassSubjectsPage() {
  redirect('/settings/subjects?tab=mapping');
}
