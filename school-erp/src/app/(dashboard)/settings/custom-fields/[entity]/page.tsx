import { permanentRedirect } from 'next/navigation';

/**
 * The three per-entity screens — /custom-fields/student, /staff and /admission —
 * are now one page with filters. Bookmarks and links in older release notes
 * still point here, so each lands on the single page with its filter applied
 * rather than on a 404.
 *
 * `admission` maps to the enquiry form: under the old model an "admission field"
 * was one the enquiry form rendered.
 */
const FILTER: Record<string, string> = {
  student: 'stakeholder=student',
  staff: 'stakeholder=staff',
  admission: 'form=enquiry',
};

export default async function LegacyCustomFieldsPage({
  params,
}: {
  params: Promise<{ entity: string }>;
}) {
  const { entity } = await params;
  const filter = FILTER[entity];
  permanentRedirect(filter ? `/settings/custom-fields?${filter}` : '/settings/custom-fields');
}
