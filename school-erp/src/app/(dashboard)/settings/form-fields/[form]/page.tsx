import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { BoardPresetCard } from '@/features/admission/portal/board-preset-card';
import { resolveQuickAddKeys } from '@/features/admission/quick-add';
import { FormLayoutEditor } from '@/features/custom-fields/form-layout-editor';
import { getCustomFieldCatalog, getFormLayout } from '@/features/custom-fields/queries';
import { resolveLayout } from '@/features/custom-fields/layout';
import { schoolBoards } from '@/features/school/boards';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { FormKey } from '@/types/database';

export const metadata: Metadata = { title: 'Form fields' };

const FORMS = ['enquiry', 'application', 'student', 'staff', 'portal'] as const;

const LABELS: Record<FormKey, string> = {
  enquiry: 'Enquiry form',
  application: 'Admission application',
  student: 'Student record',
  staff: 'Staff record',
  portal: 'Online admission form',
};

function isFormKey(value: string): value is FormKey {
  return (FORMS as readonly string[]).includes(value);
}

export default async function FormFieldsPage({
  params,
}: {
  params: Promise<{ form: string }>;
}) {
  const { form } = await params;
  // An unknown key is a 404 rather than a default, so a mistyped link cannot
  // quietly arrange the wrong form.
  if (!isFormKey(form)) notFound();

  const session = await requirePage('settings');

  /**
   * The catalog rides along so a custom field can be edited and deleted where
   * it is arranged. Without it the arrange screen could show a question and
   * offer no way to change it — the trip to Settings → Custom fields was a
   * detour nobody could guess they needed.
   */
  const [layout, catalog] = await Promise.all([getFormLayout([form]), getCustomFieldCatalog()]);

  /**
   * What the public form's second step will actually ask (0250).
   *
   * Resolved here so the online form's settings screen can show the questions
   * and their order rather than leave the school to discover them by submitting
   * a test enquiry against their own live link.
   *
   * `applicationArranged` is the other half, and it has to be read from the
   * RAW layout rather than the resolved one (0498). `journey.tsx` serves the
   * Admission application as Step 2 only when the school has actually arranged
   * that form; a form nobody has touched resolves to the whole shipped
   * registry, so "it has fields on it" was true for every school and this
   * screen told every one of them their Step 2 sections were never asked. They
   * are asked — that is what the fix changed — and a settings screen that says
   * otherwise is worse than no settings screen.
   */
  const applicationLayout = form === 'portal' ? await getFormLayout(['application']) : null;
  const applicationPreview = applicationLayout ? resolveLayout('application', applicationLayout) : [];
  const applicationArranged =
    (applicationLayout?.groups?.length ?? 0) > 0 ||
    (applicationLayout?.builtins?.length ?? 0) > 0;

  /**
   * The counter's short form, read only where it exists (0246).
   *
   * Every other form passes nothing and draws no switch, so the staff record
   * does not pay a query to answer a question it cannot ask.
   */
  const quickAddKeys =
    form === 'enquiry'
      ? await (async () => {
          const supabase = await createClient();
          const { data } = await supabase
            .from('admission_settings')
            .select('quick_add_fields')
            .eq('school_id', session.schoolId)
            .maybeSingle();
          return resolveQuickAddKeys(data?.quick_add_fields);
        })()
      : [];

  const editable = canEdit({ role: session.role, permissions: session.permissions }, 'settings');

  return (
    <>
      <PageHeader
        title={LABELS[form]}
        description={
          form === 'portal'
            ? // The second sentence depends on where the second step actually
              // IS. Asserting "arranged on its own page" to a school whose
              // Step 2 is arranged right here sent them off to edit a form
              // their parents are not shown — and the card further down the
              // same page said the opposite.
              `The first step of the public form: what a stranger is asked before anything is submitted, under which headings and in what order. ${
                applicationArranged
                  ? 'The second step is your Admission application, the same form the office fills in. It is arranged on its own page.'
                  : 'The second step is arranged here too, out of the sections you mark Step 2.'
              }`
            : 'What this form asks, in what order, under which headings — and which answers it insists on. Default fields and your own custom ones are arranged together.'
        }
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Form fields', href: '/settings/form-fields' },
          { label: LABELS[form] },
        ]}
      />

      {/* Offered on the public form only. The staff's own screens are arranged
          by the people who use them every day, and have no board paperwork to
          remember on somebody else's behalf. */}
      {form === 'portal' && editable && (
        <div className="mb-4">
          <BoardPresetCard boards={schoolBoards(session.school)} />
        </div>
      )}

      <FormLayoutEditor
        form={form}
        layout={layout}
        quickAddKeys={quickAddKeys}
        catalog={catalog}
        applicationPreview={applicationPreview}
        applicationArranged={applicationArranged}
        canEdit={editable}
      />
    </>
  );
}
