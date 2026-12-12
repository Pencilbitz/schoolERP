import { redirect } from 'next/navigation';

/**
 * Age criteria is a tab of Admission setup now.
 *
 * The route stays because links to it do: `age-criteria-editor` itself pointed
 * here, other settings screens name it, and a school that bookmarked it a year
 * ago has no way of knowing it moved. A redirect costs one hop and means every
 * one of those still lands on the editor rather than on a 404.
 */
export default function AgeCriteriaPage() {
  redirect('/settings/admission-setup?tab=age');
}
