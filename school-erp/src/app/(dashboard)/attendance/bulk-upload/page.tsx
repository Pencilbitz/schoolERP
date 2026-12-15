import { CalendarDays } from '@/components/icons';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { UPLOAD_FRAME, UploadEmpty } from '@/components/shared/upload-kit';
import { currentMonth } from '@/features/attendance/register-data';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { canExport } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import { BulkUploadAttendance } from './bulk-upload-client';

export const metadata: Metadata = { title: 'Bulk upload attendance' };

/**
 * A month of the register, filled in off-screen and brought back.
 *
 * ── Why this is not a tab on the marking screen ─────────────────────────────
 * Marking is a daily act done in front of a class: one date, one column of
 * names, arranged to be finished in ninety seconds. This is an occasional act
 * done at a desk with a paper register or an old system's export beside you,
 * and it takes a download, a spreadsheet editor and a second sitting. Putting
 * them on one screen would mean the everyday job carries a control that is
 * wrong for it almost every day of the year.
 */
export default async function AttendanceBulkUploadPage() {
  const session = await requirePage('attendance');
  const year = await getAcademicYear();
  const supabase = await createClient();

  const active = year.selected;
  if (!active) {
    return (
      <div className="space-y-5">
        <PageHeader title="Bulk upload attendance" />
        <section className={UPLOAD_FRAME}>
          <UploadEmpty icon={CalendarDays} title="Create an academic session first">
            Attendance is filed against an academic year, a class and a date.
          </UploadEmpty>
        </section>
      </div>
    );
  }

  const [{ data: classes }, { data: sections }] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', active.id)
      .order('sort_order')
      .order('name'),
    supabase.from('sections').select('class_id, name').order('sort_order').order('name'),
  ]);

  const classNameById = new Map((classes ?? []).map((row) => [row.id, row.name]));
  const sectionsByClass: Record<string, string[]> = {};
  for (const row of sections ?? []) {
    const name = classNameById.get(row.class_id);
    if (!name) continue;
    (sectionsByClass[name] ??= []).push(row.name);
  }

  const access = { role: session.role, permissions: session.permissions };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Bulk upload attendance"
        description={`Download a month of ${active.name} as a grid, fill it in, and bring it back. Blank cells are left exactly as they are.`}
        breadcrumbs={[{ label: 'Attendance Register', href: '/attendance' }, { label: 'Bulk upload' }]}
      />

      <BulkUploadAttendance
        classes={(classes ?? []).map((row) => row.name)}
        sectionsByClass={sectionsByClass}
        month={currentMonth()}
        sessionName={active.name}
        canDownload={canExport(access, 'attendance')}
        canImport={await canEditNow(session, 'attendance')}
        readOnlyReason={year.isHistorical ? readOnlyMessage(year) : null}
      />
    </div>
  );
}
