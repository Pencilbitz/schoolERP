import { redirect } from 'next/navigation';

/**
 * The old Optional Subjects screen, now a tab of `/settings/subjects`.
 *
 * ── Why it moved ──────────────────────────────────────────────────────────
 * It was the third stop in a three-stop errand — create the subject, mark it
 * optional against a class, then come here to say who takes it — and a school
 * that did the first two and not the third got no signal that anything was
 * outstanding. The subject looked configured from every angle, and the gap
 * only showed up as a marks grid offering a column to forty children when
 * twelve take the subject.
 *
 * One tab away from the switch that made it optional, with a roll count on
 * every row, that third stop is visible. The address survives as a redirect
 * because the nav and the exam masters page link to it by name, and because
 * deleting a route drifts `routes.generated.ts` — which `ci:back` fails on
 * without saying which address went.
 */
export default function ElectivesPage() {
  redirect('/settings/subjects?tab=electives');
}
