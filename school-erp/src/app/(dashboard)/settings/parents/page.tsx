import { redirect } from 'next/navigation';

/**
 * The parent desk moved into Account activation.
 *
 * It is the same directory, unchanged, rendered as that screen's Parents tab —
 * staff, students and parents were never three different jobs, only three
 * different username sources. The address stays alive rather than 404ing: it is
 * in bookmarks, in the settings catalogue that shipped before this, and in every
 * "one login per family" note written while it had its own page.
 */
export default function ParentsPage() {
  redirect('/settings/accounts?tab=parents');
}
