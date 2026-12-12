import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import styles from '@/features/admission/setup/admission-setup.module.css';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { getTemplates } from '@/features/templates/queries';
import { TemplatesManager } from '@/features/templates/templates-manager';

export const metadata: Metadata = { title: 'Admission forms' };

export default async function AdmissionFormsPage() {
  const session = await requirePage('admission_forms');
  const { templates, classes, mappedClasses, numbering, library, schoolName } = await getTemplates('admission');

  return (
    <>
      <PageHeader
        title="Admission PDF forms"
        className={styles.heading}
        description="Design the printable application form, insert merge fields, and map each design to the classes it applies to."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Admission forms' }]}
      />
      <TemplatesManager
        library={library}
        schoolName={schoolName}
        kind="admission"
        templates={templates}
        classes={classes}
        mappedClasses={mappedClasses}
        numbering={numbering}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'admission_forms')}
      />
    </>
  );
}
