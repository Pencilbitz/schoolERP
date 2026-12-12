import { LogOut, Mail } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { getStaffFormOptions } from '@/features/staff/queries';
import { RaiseStaffExitDialog } from '@/features/staff/raise-exit-dialog';
import { StaffForm } from '@/features/staff/staff-form';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();
  const { data } = await supabase
    .from('staff')
    .select('first_name, last_name')
    .eq('id', id)
    .maybeSingle();

  return { title: data ? fullName(data.first_name, data.last_name) : 'Staff' };
}

/**
 * One member of staff.
 *
 * The record used to be the form and nothing else — everything a school does
 * ABOUT somebody had to be started from a register that then asked which
 * person, having just been on their page. So the two acts that name a single
 * colleague are here: the letter they are asking for, and the resignation they
 * have handed in. The children's record has worked this way from the start.
 */
export default async function StaffDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('staff');
  const supabase = await createClient();

  const { data: staff } = await supabase.from('staff').select('*').eq('id', id).maybeSingle();
  if (!staff) notFound();

  const name = fullName(staff.first_name, staff.last_name);
  const canEdit = await canEditNow(session, 'staff');

  const [options, { data: exit }] = await Promise.all([
    getStaffFormOptions(),
    // The open resignation, if there is one. The partial unique index means at
    // most one, so this is a row rather than a list to reason about.
    supabase
      .from('staff_exits')
      .select('id, status, last_working_day')
      .eq('staff_id', id)
      .in('status', ['requested', 'approved'])
      .maybeSingle(),
  ]);

  return (
    <>
      <PageHeader
        title={name}
        description={[staff.designation, staff.department, staff.employee_no]
          .filter(Boolean)
          .join(' · ')}
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: name }]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href={`/staff/letters?staff=${staff.id}`}>
                <Mail className="size-4" aria-hidden />
                Letters
              </Link>
            </Button>
            {/* Withheld rather than shown and refused: somebody already serving
                notice has a resignation on file, and a second Raise would be
                turned away by the register's unique index. */}
            {canEdit && staff.status === 'active' && !exit && (
              <RaiseStaffExitDialog
                person={{
                  id: staff.id,
                  name,
                  employeeNo: staff.employee_no,
                  role: staff.designation,
                }}
              />
            )}
          </div>
        }
      />

      {exit && (
        /* Above the form, not inside it. Anybody about to edit this record —
           or to put them on next term's timetable — needs to know before they
           start rather than after they have finished. */
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/5 px-4 py-3 text-sm">
          <LogOut className="size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            <strong>This person is leaving.</strong>{' '}
            {exit.status === 'requested'
              ? 'The resignation is waiting for a decision.'
              : 'Agreed — they stay on the staff until somebody relieves them on their last day.'}
          </span>
          <Link href="/staff/exits" className="underline">
            Open the exit register
          </Link>
        </p>
      )}

      <StaffForm staff={staff} canEdit={canEdit} {...options} />
    </>
  );
}
