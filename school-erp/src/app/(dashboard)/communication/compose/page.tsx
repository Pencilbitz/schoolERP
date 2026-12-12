import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { loadAudienceCatalogue, loadHandoffPeople } from '@/features/communication/catalogue';
import { ComposeWizard } from '@/features/communication/compose-wizard';
import { parseComposeHandoff } from '@/features/communication/handoff';
import type { SegmentKind } from '@/features/communication/schema';
import { activeCommonSmsTemplates } from '@/features/platform/sms-templates/queries';
import { smsSenderPlan } from '@/lib/messaging/sms-sender';

export const metadata: Metadata = { title: 'New message' };

/**
 * The composer, as a page of its own.
 *
 * It used to be a dialog over the mailbox, and it had outgrown one: an
 * audience, a subject, a body, attachments and six delivery settings inside a
 * box that could not be taller than the viewport meant everything worth
 * reading was permanently half-scrolled. A page can put the reach figures in a
 * rail beside the words instead of underneath them, and the browser's own back
 * button becomes the way out.
 */
export default async function ComposeMessagePage({
  searchParams,
}: PageProps<'/communication/compose'>) {
  const session = await requirePage('communication');

  // Composing IS the write. A read-only visitor who followed a link here would
  // otherwise fill the whole form in before the send refused it.
  if (!canEdit({ role: session.role, permissions: session.permissions }, 'communication')) {
    redirect('/communication');
  }

  /**
   * Who another screen asked this composer to address.
   *
   * The admissions pipeline sends its ticked records here rather than making
   * the sender find them again in the picker — see `handoff.ts`. The ids are
   * the browser's word for what was ticked, so they are resolved to names HERE
   * and under this user's own session: an id from another school comes back
   * empty and never reaches the wizard, and the names on the chips are the
   * ones this school actually holds.
   */
  const params = await searchParams;
  const handoff = parseComposeHandoff(params);

  const [carriedPeople, { catalogue, templates }, sender, common] = await Promise.all([
    handoff ? loadHandoffPeople(handoff.kind, handoff.ids) : Promise.resolve([]),
    loadAudienceCatalogue(),
    smsSenderPlan(session.schoolId),
    activeCommonSmsTemplates(),
  ]);

  /*
   * The company's common wording (0638), offered only where it can carry: a
   * school sending on the company header. On its own header the operator would
   * refuse it, so it is left out rather than offered and then failed.
   */
  const commonTemplates = sender.onCompanyHeader ? common : [];

  // "Use" on the templates page sends one id. Only a template in the list
  // above is applied, so an id for something hidden or another school's opens
  // an empty composer.
  const template = Array.isArray(params.template) ? params.template[0] : params.template;

  return (
    <>
      <PageHeader
        title="New message"
        description="Pick who it goes to, write it, and send."
        breadcrumbs={[
          { label: 'SMS & Notices', href: '/communication' },
          { label: 'New message' },
        ]}
      />

      <ComposeWizard
        catalogue={catalogue}
        // The tenant an attachment is filed under, resolved server-side. The
        // browser cannot work it out: since 0343 the active school belongs to
        // the SESSION, not to the account, so there is nothing on the user to
        // read it from.
        schoolId={session.schoolId}
        // Only when something survived the lookup. A link whose records have
        // all since been deleted opens an ordinary empty composer rather than
        // a note about nought applicants.
        carried={
          handoff && carriedPeople.length > 0
            ? {
                kind: handoff.kind,
                people: carriedPeople,
                selected: handoff.selected,
                origin: originOf(handoff.kind),
              }
            : undefined
        }
        templates={[
          ...templates.map((row) => ({
            id: row.id,
            name: row.name,
            title: row.title,
            body: row.body,
            dlt_template_id: row.dlt_template_id,
          })),
          ...commonTemplates.map((row) => ({
            id: row.id,
            name: row.name,
            title: row.title,
            body: row.body,
            dlt_template_id: row.dlt_template_id,
            common: true,
          })),
        ]}
        initialTemplateId={template ?? null}
        smsHeader={sender.header}
      />
    </>
  );
}

/**
 * Where a handed-over selection was made, in the sender's words.
 *
 * Derived from the group rather than passed on the address: a caller-supplied
 * phrase would be text from a URL rendered into the page, and the honest
 * answer is short enough to keep here. Each group has exactly one screen that
 * hands people over.
 */
function originOf(kind: SegmentKind): string {
  switch (kind) {
    case 'applicants':
      return 'the admissions pipeline';
    case 'students':
      return 'the student list';
    case 'staff':
      return 'the staff list';
    case 'parents':
      return 'the parent list';
    default:
      return 'another screen';
  }
}
