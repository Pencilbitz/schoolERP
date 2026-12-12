import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { CommentFieldsManager } from './comment-fields-manager';

export const metadata: Metadata = { title: 'Report card commentary' };

/**
 * The commentary a school writes on its own report card (0367).
 *
 * ── Why this is a settings screen and not part of the designer ──────────────
 * Defining "Things I like" is a decision about what the school ASKS every
 * teacher, once a year. Putting it inside the card designer would tie the
 * question to one design — and a school printing a holistic card for the
 * primary years and a marks card for the seniors asks the same questions on
 * both, or on neither, but never "whichever design happens to be open".
 */
export default async function ReportCardCommentsPage() {
  const session = await requirePage('settings');
  const supabase = await createClient();

  const { data: fields } = await supabase
    .from('report_card_comment_fields')
    .select('*')
    .order('sort_order')
    .order('label');

  return (
    <>
      <PageHeader
        title="Report card commentary"
        description="The questions teachers answer about a child on the report card, such as Things I like or My favourite colours. Each one prints as $!cs_<key> on the design, and is answered under Exams, Remarks."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Report card commentary' },
        ]}
      />

      <CommentFieldsManager
        fields={fields ?? []}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'settings')}
      />
    </>
  );
}
