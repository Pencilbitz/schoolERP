import { AlertTriangle, TrendingUp, Users } from '@/components/icons';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatCard } from '@/components/shared/stat-card';
import { SeverityMix } from '@/features/discipline/charts';
import { ExportButtons } from '@/features/discipline/export-buttons';
import { queryRepeatOffenders } from '@/features/discipline/queries';
import { RepeatOffenderThreshold } from '@/features/discipline/repeat-offender-threshold';
import { RepeatOffendersTable } from '@/features/discipline/repeat-offenders-table';
import type { ReportColumn } from '@/features/discipline/report-shape';
import { formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

const COLUMNS: ReportColumn[] = [
  { key: 'rank', label: '#', format: 'number' },
  { key: 'name', label: 'Student' },
  { key: 'classSection', label: 'Class' },
  { key: 'total', label: 'Total', format: 'number', total: true },
  { key: 'minor', label: 'Minor', format: 'number', total: true },
  { key: 'moderate', label: 'Moderate', format: 'number', total: true },
  { key: 'major', label: 'Major', format: 'number', total: true },
];

/**
 * Students over the incident-count threshold.
 *
 * This was two pages — an operational list at `/discipline/repeat-offenders`
 * and a report at `/discipline/reports/repeat-offenders` — that ran the same
 * query and differed only in whether four stat tiles sat above the table. There
 * was never a reason to choose between them, so this is the report version, and
 * the list is gone.
 */
export async function OffendersPanel({
  schoolId,
  minCount,
  canExport,
  schoolName,
}: {
  schoolId: string;
  minCount: number;
  canExport: boolean;
  schoolName: string;
}) {
  const supabase = await createClient();
  const offenders = await queryRepeatOffenders(supabase, schoolId, minCount);

  const highest = offenders[0]?.total ?? 0;
  const majorInvolved = offenders.filter((offender) => offender.major > 0).length;

  // The mix across the flagged cohort, not the school: it answers "are our
  // repeat offenders repeating something serious, or repeating lateness?"
  const counts = offenders.reduce(
    (running, offender) => ({
      minor: running.minor + offender.minor,
      moderate: running.moderate + offender.moderate,
      major: running.major + offender.major,
    }),
    { minor: 0, moderate: 0, major: 0 },
  );

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
        <StatCard index={0} label="Repeat Offenders" value={formatNumber(offenders.length)} icon={Users} tone="primary" />
        <StatCard index={1} label="Highest Incident Count" value={formatNumber(highest)} icon={TrendingUp} tone="warning" />
        <StatCard
          index={2}
          label="With a Major Incident"
          value={formatNumber(majorInvolved)}
          icon={AlertTriangle}
          tone={majorInvolved > 0 ? 'destructive' : 'neutral'}
        />
      </section>

      {offenders.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">What They Are Repeating</CardTitle>
            <p className="text-sm text-muted-foreground">
              Every incident attached to a flagged student, by severity.
            </p>
          </CardHeader>
          <CardContent>
            <SeverityMix counts={counts} />
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <RepeatOffenderThreshold basePath="/discipline" min={minCount} />
          <p className="text-sm text-muted-foreground">
            {formatNumber(offenders.length)} student(s) at this threshold.
          </p>
        </div>

        {canExport && (
          <ExportButtons
            payload={{
              title: 'Discipline — Repeat Offenders',
              subtitle: `Students with ${minCount} or more incidents  ·  ${offenders.length} student(s)`,
              columns: COLUMNS,
              rows: offenders.map((offender, index) => ({
                rank: index + 1,
                name: offender.name,
                classSection: offender.classSection,
                total: offender.total,
                minor: offender.minor,
                moderate: offender.moderate,
                major: offender.major,
              })),
              caveats: [
                `Counts every incident a student is named on, including ones already closed. The threshold is ${minCount} or more.`,
                'Severity is the per-student override where one was recorded, otherwise the incident’s own severity.',
                'Not scoped by the class or date filters — a repeat offender is counted across their whole record.',
              ],
              filenameBase: 'discipline-repeat-offenders',
              schoolName,
            }}
          />
        )}
      </div>

      <RepeatOffendersTable offenders={offenders} />
    </div>
  );
}
