import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { FormBuilder } from '../form-builder';
import { loadClassNames } from '../classes';

export const metadata: Metadata = { title: 'New form' };

export default async function NewParentFormPage() {
  const session = await requirePage('communication', 'edit');
  const classes = await loadClassNames();

  return (
    <>
      <PageHeader
        title="New form"
        description="Build the questions, then choose which children it goes to. Nothing reaches a family until you issue it."
        breadcrumbs={[
          { label: 'Communication', href: '/communication' },
          { label: 'Forms', href: '/communication/forms' },
          { label: 'New' },
        ]}
      />
      <FormBuilder
        form={null}
        questions={[]}
        classes={classes}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'communication')}
      />
    </>
  );
}
