import type { Metadata } from 'next';

import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { escalationRuleSchema, type EscalationRule } from '@/features/discipline/schema';
import type { DisciplineSettingsRow } from '@/types/database';
import { DisciplineSettingsForm } from '@/features/discipline/settings-form';

export const metadata: Metadata = { title: 'Discipline settings' };

const DEFAULT_RULES: EscalationRule[] = [
  { count: 3, severity: 'moderate', window: 'term', escalate_to: 'principal_review' },
];

/**
 * Discipline — General.
 *
 * The escalation rules are stored as jsonb, so they are re-parsed here rather
 * than trusted: a rule written by an older shape of this screen should show as
 * a missing rule, not crash the page that a Principal uses to find out why a
 * case landed on their desk.
 */
export default async function DisciplineSettingsPage() {
  const session = await requirePage('discipline');
  const supabase = await createClient();

  const [{ data: settings }, { data: roles }] = await Promise.all([
    supabase
      .from('discipline_settings')
      .select('*')
      .eq('school_id', session.schoolId)
      .maybeSingle(),
    supabase.from('roles').select('id, name').order('name'),
  ]);

  const row = (settings ?? null) as DisciplineSettingsRow | null;
  const parsedRules = escalationRuleSchema.array().safeParse(row?.escalation_rules ?? DEFAULT_RULES);

  return (
    <>
      <PageHeader
        title="Discipline settings"
        description="Choose when the Principal should review a problem that keeps happening. Choose who gets a message when this happens."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Discipline' }]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/discipline/incident-types">Incident types</Link>
          </Button>
        }
      />

      <DisciplineSettingsForm
        settings={{
          escalation_rules: parsedRules.success ? parsedRules.data : DEFAULT_RULES,
          principal_review_role_id: row?.principal_review_role_id ?? null,
          notify_reporter_on_status_change: row?.notify_reporter_on_status_change ?? true,
          notify_on_escalation: row?.notify_on_escalation ?? true,
        }}
        roles={roles ?? []}
        canEdit={await canEditNow(session, 'discipline')}
      />
    </>
  );
}
