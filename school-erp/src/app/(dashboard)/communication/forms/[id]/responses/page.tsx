import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { CheckCircle2, Clock, FileUp, Users } from '@/components/icons';
import { can } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { collectUploads, loadFormResponses } from '@/features/parent-forms/responses';
import { ResponsesTable } from './responses-table';

export const metadata: Metadata = { title: 'Responses' };

export default async function ParentFormResponsesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('communication');

  const bundle = await loadFormResponses(id);
  if (!bundle) notFound();

  const { form, questions, rows } = bundle;
  const replied = rows.filter((r) => r.status === 'submitted').length;
  const started = rows.filter((r) => r.status === 'draft').length;
  const fileCount = collectUploads(bundle).length;

  const canExport = can({ role: session.role, permissions: session.permissions }, 'communication', 'export');

  return (
    <>
      <PageHeader
        title={form.title}
        description="See one row for each child who got the form. Families who have not replied are on the list too. Use the list to see who needs a reminder."
        breadcrumbs={[
          { label: 'Communication', href: '/communication' },
          { label: 'Forms', href: '/communication/forms' },
          { label: 'Responses' },
        ]}
        actions={
          <Button variant="outline" asChild>
            <Link href={`/communication/forms/${id}`}>View the form</Link>
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
        <StatCard label="Issued to" value={rows.length} icon={Users} tone="primary" index={0} />
        <StatCard
          label="Replied"
          value={replied}
          hint={rows.length > 0 ? `${Math.round((replied / rows.length) * 100)}% of the list` : undefined}
          icon={CheckCircle2}
          tone="success"
          index={1}
        />
        <StatCard
          label="Started, not sent"
          value={started}
          hint="Half-filled on a phone"
          icon={Clock}
          tone="warning"
          index={2}
        />
        <StatCard label="Files uploaded" value={fileCount} icon={FileUp} tone="info" index={3} />
      </div>

      <ResponsesTable
        formId={id}
        questions={questions}
        rows={rows.map((row) => ({
          studentId: row.studentId,
          studentName: row.studentName,
          admissionNo: row.admissionNo,
          className: row.className,
          status: row.status,
          submittedAt: row.submittedAt,
          answers: Object.fromEntries(row.answers),
        }))}
        canExport={canExport}
        hasFiles={fileCount > 0}
      />
    </>
  );
}
