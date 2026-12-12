import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ImmunizationDueReport } from '@/features/health/immunization-due-report';
import { ImmunizationScheduleManager } from '@/features/health/immunization-schedule-manager';
import { getImmunizationDue } from '@/features/health/queries';
import { describeScope, inClassScope, type HealthScope } from '@/features/health/scope';
import { createClient } from '@/lib/supabase/server';

/**
 * Due-and-overdue tracking, above the master it is checked against.
 *
 * In that order on purpose: the reader who opens this tab almost always wants
 * the children, and the schedule is the thing they edit twice a year. Putting
 * the master first meant scrolling past a settings table to reach the work.
 */
export async function HealthImmunizationsPanel({
  schoolId,
  scope,
  canEdit,
}: {
  schoolId: string;
  scope: HealthScope;
  canEdit: boolean;
}) {
  const supabase = await createClient();

  const [due, { data: schedule }] = await Promise.all([
    getImmunizationDue(schoolId),
    supabase.from('immunization_schedule').select('*').eq('school_id', schoolId).order('sort_order'),
  ]);

  const scopedDue = due.filter((row) => inClassScope(row.className, scope));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Immunisation Due Report</CardTitle>
          <p className="text-sm text-muted-foreground">
            Due or overdue within the next 60 days, for {describeScope(scope)}.
            Selecting children and sending reminders goes out through the school&rsquo;s usual
            messaging channels.
          </p>
        </CardHeader>
        <CardContent>
          <ImmunizationDueReport rows={scopedDue} canEdit={canEdit} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Immunisation Schedule</CardTitle>
          <p className="text-sm text-muted-foreground">
            The master list every vaccine record is checked against. Editing it changes what
            counts as due — not what is already on a child&rsquo;s file.
          </p>
        </CardHeader>
        <CardContent>
          <ImmunizationScheduleManager items={schedule ?? []} canEdit={canEdit} />
        </CardContent>
      </Card>
    </div>
  );
}
