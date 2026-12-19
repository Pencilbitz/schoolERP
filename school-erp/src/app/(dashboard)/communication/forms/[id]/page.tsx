import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { ParentFormQuestionRow, ParentFormRow } from '@/types/database';
import { FormBuilder } from '../form-builder';
import { loadClassNames } from '../classes';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Form' };

export default async function ParentFormBuilderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('communication');
  const supabase = await createClient();

  const [{ data: form }, { data: questions }, classes] = await Promise.all([
    supabase.from('parent_forms').select('*').eq('id', id).maybeSingle(),
    supabase.from('parent_form_questions').select('*').eq('form_id', id).order('position'),
    loadClassNames(),
  ]);

  if (!form) notFound();

  return (
    <>
      <PageHeader
        title={form.title || 'Untitled form'}
        description={
          form.status === 'draft'
            ? 'Nothing has gone out yet. Build the questions, then choose who it goes to.'
            : 'This form has been sent. You can still change its name, instructions and dates. The questions are locked.'
        }
        breadcrumbs={[
          { label: 'Communication', href: '/communication' },
          { label: 'Forms', href: '/communication/forms' },
          { label: form.title || 'Form' },
        ]}
        actions={
          form.status !== 'draft' ? (
            <Button variant="outline" asChild>
              <Link href={`/communication/forms/${id}/responses`}>Responses</Link>
            </Button>
          ) : undefined
        }
      />

      <FormBuilder
        form={form as ParentFormRow}
        questions={(questions ?? []) as ParentFormQuestionRow[]}
        classes={classes}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'communication')}
      />
    </>
  );
}
